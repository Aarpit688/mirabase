#!/usr/bin/env bash
# Operates a release of the Helm chart (deploy/helm/mirabase) with the kubectl context you already use:
#
#   ./scripts/self-host-k8s.sh doctor            # the release, its pods, configuration, Secrets (names only) and /ready
#   ./scripts/self-host-k8s.sh backup            # stop the engine, dump the main database and the storage volume, start it
#   ./scripts/self-host-k8s.sh restore DIR --yes # put a backup back, then rebuild the vector index
#   ./scripts/self-host-k8s.sh reindex           # rebuild the vector index from the main database
#
# Options: --release NAME (default mirabase), --namespace NS (default: the context's), --context NAME.
# backup: --online keeps the engine running (the dump is consistent, but files written meanwhile may lack originals).
# restore: --yes is required; --no-reindex skips the rebuild; --secrets first puts back the backup's two Secrets.
# reindex: --tenant ID (repeatable) instead of every tenant.
#
# The database is dumped and restored from a short-lived pod in the namespace (image MIRABASE_OPS_PG_IMAGE, default
# postgres:17; pin it by digest) that reads the release's migration Secret: the owner connection string never appears
# on a command line or in this script's output. The object store and the vector index are not copied: version or
# snapshot the bucket (the backup records its time), and rebuild the index with `reindex`. docs/operations.md explains
# each step.
set -euo pipefail

say() { printf '\033[1m[k8s]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[k8s]\033[0m %s\n' "$*" >&2; exit 1; }
ok() { printf '  \033[32mok\033[0m    %s\n' "$*"; }
warn() { printf '  \033[33mwarn\033[0m  %s\n' "$*"; }
bad() { printf '  \033[31mFAIL\033[0m  %s\n' "$*"; FAILED=1; }

ROOT=$(cd "$(dirname "$0")/.." && pwd)
RELEASE=${MIRABASE_RELEASE:-mirabase}
NAMESPACE=${MIRABASE_NAMESPACE:-}
CONTEXT=""
PG_IMAGE=${MIRABASE_OPS_PG_IMAGE:-postgres:17}
ONLINE=no YES=no REINDEX=yes PUT_SECRETS=no FAILED=0
COMMAND=${1:-}
[ $# -eq 0 ] || shift
ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --release) RELEASE=${2:?--release needs a name}; shift 2 ;;
    --namespace|-n) NAMESPACE=${2:?--namespace needs a name}; shift 2 ;;
    --context) CONTEXT=${2:?--context needs a name}; shift 2 ;;
    --online) ONLINE=yes; shift ;;
    --yes) YES=yes; shift ;;
    --no-reindex) REINDEX=no; shift ;;
    --secrets) PUT_SECRETS=yes; shift ;;
    *) ARGS+=("$1"); shift ;;
  esac
done
[[ $RELEASE =~ ^[a-z0-9]([-a-z0-9]*[a-z0-9])?$ ]] || die "--release: a Helm release name (lower-case letters, digits, hyphens)"

kc() {
  local flags=()
  [ -z "$CONTEXT" ] || flags+=(--context "$CONTEXT")
  [ -z "$NAMESPACE" ] || flags+=(--namespace "$NAMESPACE")
  kubectl ${flags[@]+"${flags[@]}"} "$@"
}

# The chart's object names (templates/_helpers.tpl, "mirabase.fullname").
if [[ $RELEASE == *mirabase* ]]; then FULL=$RELEASE; else FULL="$RELEASE-mirabase"; fi
FULL=${FULL:0:63}
FULL=${FULL%-}
API="$FULL-api"
WORKER="$FULL-worker"
SELECTOR="app.kubernetes.io/instance=$RELEASE"

need_tools() {
  command -v kubectl >/dev/null 2>&1 || die "kubectl is not installed"
  if [ -z "$NAMESPACE" ]; then
    NAMESPACE=$(kubectl ${CONTEXT:+--context "$CONTEXT"} config view --minify -o 'jsonpath={..namespace}' 2>/dev/null || true)
    NAMESPACE=${NAMESPACE:-default}
  fi
  kc get deployment "$API" >/dev/null 2>&1 || die "no Deployment $API in namespace $NAMESPACE: check --release, --namespace and --context"
}

config_value() { kc get configmap "$FULL-config" -o "jsonpath={.data.$1}" 2>/dev/null || true; }
# The Secret a Deployment's container reads (the chart's second envFrom entry), and the migration Secret.
runtime_secret() { kc get deployment "$API" -o 'jsonpath={.spec.template.spec.containers[0].envFrom[*].secretRef.name}' 2>/dev/null | awk '{print $NF}'; }
migration_secret() { kc get secret "$FULL-migration" >/dev/null 2>&1 && { echo "$FULL-migration"; return; }; echo "${MIRABASE_MIGRATION_SECRET:-}"; }
secret_keys() { kc get secret "$1" -o 'go-template={{range $k, $v := .data}}{{$k}}{{"\n"}}{{end}}' 2>/dev/null || true; }
secret_value() { kc get secret "$1" -o "jsonpath={.data.$2}" 2>/dev/null | base64 --decode 2>/dev/null || true; }
storage_claim() { kc get deployment "$API" -o 'jsonpath={.spec.template.spec.volumes[?(@.name=="storage")].persistentVolumeClaim.claimName}' 2>/dev/null || true; }
replicas_of() { kc get deployment "$1" -o 'jsonpath={.spec.replicas}'; }

# ---- doctor -----------------------------------------------------------------------------------------------------------

doctor() {
  local desired ready store driver secret keys key status claim
  echo "Tools and cluster"
  ok "kubectl $(kubectl version --client -o 'jsonpath={.clientVersion.gitVersion}' 2>/dev/null || echo installed)"
  if command -v helm >/dev/null 2>&1; then
    status=$(helm ${CONTEXT:+--kube-context "$CONTEXT"} status "$RELEASE" --namespace "$NAMESPACE" -o json 2>/dev/null | sed -n 's/.*"status":"\([a-z-]*\)".*/\1/p' | head -n 1 || true)
    case "$status" in deployed) ok "Helm release $RELEASE is deployed" ;; "") warn "helm cannot see the release $RELEASE in $NAMESPACE" ;; *) bad "Helm release $RELEASE is $status: helm history $RELEASE --namespace $NAMESPACE" ;; esac
  else warn "helm is not installed: the release itself is not checked"; fi

  echo "Workloads"
  for deployment in "$API" "$WORKER"; do
    desired=$(replicas_of "$deployment") || { bad "could not read the replica count for $deployment"; continue; }
    ready=$(kc get deployment "$deployment" -o 'jsonpath={.status.readyReplicas}' 2>/dev/null || true)
    ready=${ready:-0}
    if [ "$desired" = 0 ]; then warn "$deployment is scaled to 0"
    elif [ "$ready" -ge "$desired" ]; then ok "$deployment: $ready of $desired ready"
    else bad "$deployment: $ready of $desired ready: kubectl describe deployment $deployment --namespace $NAMESPACE"; fi
  done
  while read -r pod reason restarts; do
    [ -n "$pod" ] || continue
    case "$reason" in CrashLoopBackOff|ImagePullBackOff|ErrImagePull|CreateContainerConfigError) bad "$pod: $reason: kubectl logs $pod --namespace $NAMESPACE --previous" ;; esac
    if [ "${restarts:-0}" -gt 5 ] 2>/dev/null; then warn "$pod restarted $restarts times"; fi
  done < <(kc get pods -l "$SELECTOR" -o 'go-template={{range .items}}{{.metadata.name}} {{range .status.containerStatuses}}{{if .state.waiting}}{{.state.waiting.reason}}{{else}}-{{end}} {{.restartCount}}{{end}}{{"\n"}}{{end}}' 2>/dev/null)
  if kc get jobs -l "$SELECTOR,app.kubernetes.io/component=migrate" -o 'jsonpath={.items[*].status.failed}' 2>/dev/null | grep -q '[1-9]'; then
    bad "a migration Job failed: kubectl logs job/<name> --namespace $NAMESPACE (kubectl get jobs -l $SELECTOR)"
  else ok "no failed migration Job"; fi

  echo "Configuration (values are not printed)"
  [ "$(config_value MIRABASE_DEVELOPER_API)" = on ] && ok "the developer API is on" || bad "MIRABASE_DEVELOPER_API is not on in $FULL-config"
  [ -n "$(config_value MIRABASE_PUBLIC_BASE_URL)" ] && ok "publicBaseUrl is set" || warn "publicBaseUrl is not set: /llms.txt and error links are relative"
  driver=$(config_value MIRABASE_OBJECT_STORE_DRIVER)
  store=$(config_value MIRABASE_SEARCH_PROJECTION_STORE)
  case "${driver:-s3}" in
    s3) for key in MIRABASE_OBJECT_STORE_ENDPOINT MIRABASE_OBJECT_STORE_BUCKET; do [ -n "$(config_value "$key")" ] && ok "$key is set" || bad "$key is empty: the object store is not configured"; done ;;
    local) claim=$(storage_claim); [ -n "$claim" ] && ok "originals are on the volume claim $claim" || bad "MIRABASE_OBJECT_STORE_DRIVER=local without a volume claim: set storage.persistence.enabled" ;;
  esac
  if [ "$store" = qdrant ]; then
    [ -n "$(config_value MIRABASE_QDRANT_URL)" ] && ok "the vector index address is set" || bad "MIRABASE_QDRANT_URL is empty"
  else ok "vectors are kept in the main database (MIRABASE_SEARCH_PROJECTION_STORE=${store:-off})"; fi
  [ "$(config_value MIRABASE_EMBEDDING)" = hash ] && warn "MIRABASE_EMBEDDING=hash: search ranks by shared words, not by meaning" || true
  [ -n "$(config_value LLM_BASE_URL)" ] || warn "no answer model (LLM_BASE_URL): answers return 503 and no memories are made"

  echo "Secrets (key names only)"
  secret=$(runtime_secret)
  if [ -z "$secret" ] || ! kc get secret "$secret" >/dev/null 2>&1; then bad "the runtime Secret ${secret:-?} does not exist"
  else
    keys=$(secret_keys "$secret")
    for key in MIRABASE_DATABASE_URL MIRABASE_API_KEY MIRABASE_OBJECT_STORE_KEY_SECRET MIRABASE_ACCOUNT_MEMORY_KEY_SECRET \
      $([ "$store" = qdrant ] && echo MIRABASE_QDRANT_API_KEY) \
      $([ "${driver:-s3}" = s3 ] && echo MIRABASE_OBJECT_STORE_ACCESS_KEY_ID MIRABASE_OBJECT_STORE_SECRET_ACCESS_KEY); do
      if grep -qx "$key" <<<"$keys"; then ok "$secret has $key"; else bad "$secret has no $key"; fi
    done
    grep -qx MIRABASE_JOB_NOTIFY_DATABASE_URL <<<"$keys" || warn "$secret has no MIRABASE_JOB_NOTIFY_DATABASE_URL: workers poll for jobs"
  fi
  secret=$(migration_secret)
  if [ -n "$secret" ] && grep -qx MIRABASE_MIGRATION_DATABASE_URL <<<"$(secret_keys "$secret")"; then ok "$secret has MIRABASE_MIGRATION_DATABASE_URL (backup and restore use it)"
  else warn "no migration Secret found ($FULL-migration, or set MIRABASE_MIGRATION_SECRET): backup and restore need it"; fi

  echo "API"
  # /ready answers 200 only when the engine is ready (503 otherwise), and kubectl get --raw fails on anything but 2xx.
  if status=$(kc get --raw "/api/v1/namespaces/$NAMESPACE/services/$FULL:http/proxy/ready" 2>&1); then status=ready; fi
  case "$status" in
    ready) ok "/ready answers through the Service $FULL" ;;
    *forbidden*|*Forbidden*) warn "your account may not use the Service proxy: kubectl port-forward svc/$FULL 4010:80, then curl http://127.0.0.1:4010/ready" ;;
    *) bad "/ready through the Service $FULL: $(printf '%s' "$status" | head -c 200)" ;;
  esac
  echo
  if [ "$FAILED" -eq 0 ]; then echo "No failures."; else echo "Fix the lines marked FAIL."; return 1; fi
}

# ---- the helper pod ---------------------------------------------------------------------------------------------------

HELPER=""
helper_start() {
  local secret=$1 claim=$2 volumes="" mounts=""
  HELPER="$FULL-ops-$(date -u +%H%M%S)"
  if [ -n "$claim" ]; then
    volumes=', "volumes": [{"name": "storage", "persistentVolumeClaim": {"claimName": "'"$claim"'"}}]'
    mounts=', "volumeMounts": [{"name": "storage", "mountPath": "/data"}]'
  fi
  # One line, so that the pod spec reads as one argument in logs. The pod runs as a non-root user with no service account
  # token and every capability dropped; it reads the migration Secret as environment variables and does nothing else.
  local spec='{"apiVersion": "v1", "spec": {"enableServiceLinks": false, "automountServiceAccountToken": false,'
  spec+=' "securityContext": {"runAsNonRoot": true, "runAsUser": 1000, "runAsGroup": 1000, "fsGroup": 1000, "seccompProfile": {"type": "RuntimeDefault"}},'
  spec+=' "containers": [{"name": "ops", "image": "'"$PG_IMAGE"'", "command": ["sleep", "7200"],'
  spec+=' "securityContext": {"allowPrivilegeEscalation": false, "capabilities": {"drop": ["ALL"]}},'
  spec+=' "envFrom": [{"secretRef": {"name": "'"$secret"'"}}]'"$mounts"'}]'"$volumes"'}}'
  kc run "$HELPER" --restart=Never --image="$PG_IMAGE" --labels="app.kubernetes.io/instance=$RELEASE-ops" --overrides="$spec" >/dev/null
  kc wait --for=condition=Ready "pod/$HELPER" --timeout=5m >/dev/null || die "the helper pod $HELPER did not start: kubectl describe pod $HELPER --namespace $NAMESPACE"
}
helper_stop() { [ -z "$HELPER" ] || kc delete pod "$HELPER" --wait=false >/dev/null 2>&1 || true; HELPER=""; }

SCALED=""
RESTORE_POINT=""
stop_engine() {
  local api worker pods selector="$SELECTOR,app.kubernetes.io/component in (api,worker)"
  api=$(replicas_of "$API"); worker=$(replicas_of "$WORKER")
  [[ $api =~ ^[0-9]+$ && $worker =~ ^[0-9]+$ ]] || die "could not read the engine replica counts"
  SCALED="$api $worker"
  say "stopping the engine (API $api, workers $worker)"
  kc scale deployment "$API" "$WORKER" --replicas=0 >/dev/null
  # The pods may disappear between a timeout and this last check. Require an explicit zero, even after a successful wait.
  kc wait --for=delete pod -l "$selector" --timeout=5m >/dev/null 2>&1 || say "checking for remaining API and worker pods"
  pods=$(kc get pods -l "$selector" -o 'go-template={{len .items}}') || die "could not verify that the engine stopped"
  [ "$pods" = 0 ] || die "expected zero API and worker pods, found ${pods:-an unknown number}"
}
start_engine() {
  [ -n "$SCALED" ] || return 0
  local api=${SCALED% *} worker=${SCALED#* }
  SCALED=""
  kc scale deployment "$API" --replicas="$api" >/dev/null || say "could not scale $API back to $api: do it by hand"
  kc scale deployment "$WORKER" --replicas="$worker" >/dev/null || say "could not scale $WORKER back to $worker: do it by hand"
  say "started the engine again (API $api, workers $worker)"
}
cleanup() {
  helper_stop
  if [ -n "$RESTORE_POINT" ]; then
    local options="--yes --no-reindex"
    [ "$PUT_SECRETS" = no ] || options+=" --secrets"
    warn "Restore interrupted. $API and $WORKER remain stopped. Restore $RESTORE_POINT with $options \
before scaling back to API ${SCALED% *}, workers ${SCALED#* }. See docs/operations.md." >&2
  else
    start_engine
  fi
}
trap cleanup EXIT

# ---- backup -----------------------------------------------------------------------------------------------------------

# save_backup <dir>: what `backup` writes, with the engine already stopped or not.
save_backup() {
  local dest=$1 secret claim name key
  secret=$(migration_secret)
  [ -n "$secret" ] || die "no migration Secret: name it with MIRABASE_MIGRATION_SECRET=<name> (it must hold MIRABASE_MIGRATION_DATABASE_URL)"
  claim=$(storage_claim)
  mkdir -p "$dest/secrets"
  chmod 700 "$dest" "$dest/secrets"
  helper_start "$secret" "$claim"
  say "dumping the main database"
  # shellcheck disable=SC2016  # expanded in the pod, from its Secret
  kc exec "$HELPER" -- sh -c 'pg_dump --format=custom --no-password --dbname="$MIRABASE_MIGRATION_DATABASE_URL"' > "$dest/database.dump" \
    || die "pg_dump failed (above); nothing was changed"
  [ -s "$dest/database.dump" ] || die "the database dump is empty"
  if [ -n "$claim" ]; then
    say "copying the storage volume $claim"
    kc exec "$HELPER" -- tar czf - -C /data . > "$dest/storage.tgz" || die "copying the storage volume failed (above)"
  fi
  helper_stop
  for name in $(runtime_secret) "$secret"; do
    mkdir -p "$dest/secrets/$name"
    chmod 700 "$dest/secrets/$name"
    for key in $(secret_keys "$name"); do (umask 077; secret_value "$name" "$key" > "$dest/secrets/$name/$key"); done
  done
  if command -v helm >/dev/null 2>&1; then
    (umask 077; helm ${CONTEXT:+--kube-context "$CONTEXT"} get values "$RELEASE" --namespace "$NAMESPACE" > "$dest/values.yaml" 2>/dev/null) || true
  fi
  {
    echo "release=$RELEASE"
    echo "namespace=$NAMESPACE"
    echo "taken_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "online=$ONLINE"
    echo "image=$(kc get deployment "$API" -o 'jsonpath={.spec.template.spec.containers[0].image}' 2>/dev/null)"
    echo "object_store_driver=$(config_value MIRABASE_OBJECT_STORE_DRIVER)"
    echo "object_store_bucket=$(config_value MIRABASE_OBJECT_STORE_BUCKET)"
    echo "vector_index=$(config_value MIRABASE_SEARCH_PROJECTION_STORE)"
    echo "storage_claim=$claim"
  } > "$dest/backup.env"
  touch "$dest/COMPLETE"
}

backup() {
  local dest
  need_tools
  dest="$ROOT/backup/$RELEASE-k8s-$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$ROOT/backup"
  chmod 700 "$ROOT/backup"
  if [ "$ONLINE" = no ]; then stop_engine; else say "--online: the engine keeps running"; fi
  save_backup "$dest"
  start_engine
  say "backup complete: ${dest#"$ROOT"/} (it holds the deployment's secrets: keep it private)"
  if [ "$(config_value MIRABASE_OBJECT_STORE_DRIVER)" != local ]; then
    say "the object store was not copied: keep bucket versioning on, or snapshot the bucket now; restore it to $(sed -n 's/^taken_at=//p' "$dest/backup.env")"
  fi
}

# ---- restore ----------------------------------------------------------------------------------------------------------

# The database administrator's objects in a dump: the `extensions` schema and the pg_trgm extension (docs/self-hosting.md,
# "Database roles"), with their comments and grants. pg_dump includes them, but the migration role does not own them,
# so `pg_restore --clean` could not drop them; they are left out of the restore list and stay as they are.
ADMIN_ENTRIES='^[0-9]+; [0-9]+ [0-9]+ (SCHEMA|EXTENSION) |^[0-9]+; [0-9]+ [0-9]+ (COMMENT|ACL) - (SCHEMA|EXTENSION) '

# put_back_secrets <backup>: the backup's Secrets replace the current ones (the current ones are in the before-restore
# backup by then).
put_back_secrets() {
  local src=$1 name managed
  for name in "$src"/secrets/*/; do
    name=$(basename "$name")
    say "putting back the Secret $name from the backup"
    kc create secret generic "$name" --from-file="$src/secrets/$name/" --dry-run=client -o yaml | kc apply -f - >/dev/null
    managed=$(kc get secret "$name" -o 'jsonpath={.metadata.labels.app\.kubernetes\.io/managed-by}' 2>/dev/null || true)
    if [ "$managed" = Helm ]; then
      say "the chart writes $name from secret.values / migrationSecret.values: put the backup's values there too, or the next helm upgrade puts the old ones back"
    fi
  done
}

# check_data_keys <backup>: object names and memory fingerprints derive from these two, so restored data is unreadable
# with other values.
check_data_keys() {
  local src=$1 secret key saved current
  secret=$(runtime_secret)
  for key in MIRABASE_OBJECT_STORE_KEY_SECRET MIRABASE_ACCOUNT_MEMORY_KEY_SECRET; do
    [ -f "$src/secrets/$secret/$key" ] || continue
    saved=$(cat "$src/secrets/$secret/$key"); current=$(secret_value "$secret" "$key")
    [ "$saved" = "$current" ] || die "$key in the Secret $secret differs from the backup's, so the restored data could not be read: run again with --secrets to put back the backup's Secrets"
  done
}

restore() {
  local src=${ARGS[0]:-} claim image list before archive=""
  [ -n "$src" ] || die "usage: scripts/self-host-k8s.sh restore <backup directory> --yes"
  [ -f "$src/COMPLETE" ] && [ -s "$src/database.dump" ] || die "$src is not a complete backup (no COMPLETE file or no database.dump)"
  [ "$YES" = yes ] || die "restore replaces the main database$([ -f "$src/storage.tgz" ] && echo " and the storage volume") of $RELEASE in ${NAMESPACE:-the current namespace}; add --yes to go on"
  need_tools
  [ "$PUT_SECRETS" = yes ] || check_data_keys "$src"
  claim=$(storage_claim)
  if [ -f "$src/storage.tgz" ]; then
    [ -n "$claim" ] || die "the backup has a storage volume, but $API mounts no volume claim"
    archive="$src/storage.tgz"
    tar -tzf "$archive" >/dev/null || die "$archive cannot be read to the end"
  elif grep -q '^storage_claim=.' "$src/backup.env"; then
    die "$src/storage.tgz is missing for the backup's storage claim"
  fi
  image=$(kc get deployment "$API" -o 'jsonpath={.spec.template.spec.containers[0].image}' 2>/dev/null || true)
  if [ -n "$image" ] && [ "$image" != "$(sed -n 's/^image=//p' "$src/backup.env")" ]; then
    say "the release runs $image; the backup was taken with $(sed -n 's/^image=//p' "$src/backup.env"): restore into the same version, then upgrade as usual"
  fi
  stop_engine
  # Before anything is replaced, the Secrets included: with --secrets, this is the only copy of the current ones.
  before="$ROOT/backup/$RELEASE-k8s-before-restore-$(date -u +%Y%m%dT%H%M%SZ)"
  say "saving the current data first: ${before#"$ROOT"/}"
  save_backup "$before"
  if [ "$PUT_SECRETS" = yes ]; then
    RESTORE_POINT=${before#"$ROOT"/}
    put_back_secrets "$src"
    check_data_keys "$src"
  fi
  helper_start "$(migration_secret)" "$claim"
  say "restoring the main database"
  list=$(kc exec -i "$HELPER" -- pg_restore --list < "$src/database.dump") || die "pg_restore cannot read the dump (above)"
  { printf '%s\n' "$list" | grep -Ev "$ADMIN_ENTRIES" || true; } | kc exec -i "$HELPER" -- sh -c 'cat > /tmp/restore.list' \
    || die "could not hand the restore list to the helper pod (above)"
  # A failed exec can lose the reply after commit. Leave writes stopped until all replacements have succeeded.
  RESTORE_POINT=${before#"$ROOT"/}
  # shellcheck disable=SC2016  # expanded in the pod, from its Secret
  kc exec -i "$HELPER" -- sh -c 'pg_restore --use-list=/tmp/restore.list --clean --if-exists --single-transaction --exit-on-error --no-password --dbname="$MIRABASE_MIGRATION_DATABASE_URL"' < "$src/database.dump" \
    || die "pg_restore did not report success (above)"
  if [ -n "$archive" ]; then
    say "restoring the storage volume $claim"
    kc exec -i "$HELPER" -- sh -c 'find /data -mindepth 1 -delete && tar xzf - -C /data' < "$archive" \
      || die "restoring the storage volume failed (above)"
  fi
  helper_stop
  RESTORE_POINT=""
  start_engine
  kc rollout status deployment "$API" --timeout=10m >/dev/null && kc rollout status deployment "$WORKER" --timeout=10m >/dev/null \
    || die "the engine did not become ready after the restore: ./scripts/self-host-k8s.sh doctor"
  say "restored from $src. Restore the bucket to $(sed -n 's/^taken_at=//p' "$src/backup.env") if it is versioned; check with 'doctor' and a file you know"
  if [ "$REINDEX" = yes ] && [ "$(config_value MIRABASE_SEARCH_PROJECTION_STORE)" = qdrant ]; then
    ARGS=()
    # In a subshell, so that a failed rebuild does not read as a failed restore: the database is already back.
    ( reindex_now ) || say "the restore is complete, but the vector index was not rebuilt: run './scripts/self-host-k8s.sh reindex' when the cause above is fixed"
  fi
}

# ---- reindex ----------------------------------------------------------------------------------------------------------

reindex_now() {
  local args=(${ARGS[@]+"${ARGS[@]}"})
  [ ${#args[@]} -gt 0 ] || args=(--all)
  [ "$(config_value MIRABASE_SEARCH_PROJECTION_STORE)" = qdrant ] || die "this release keeps its vectors in the main database (MIRABASE_SEARCH_PROJECTION_STORE is not qdrant): there is no separate index to rebuild"
  [ "$(kc get deployment "$WORKER" -o 'jsonpath={.status.readyReplicas}' 2>/dev/null || true)" != "" ] || die "no worker is ready: the repair jobs need running workers (kubectl get deployment $WORKER)"
  kc exec "deployment/$WORKER" -c worker -- test -f dist/ops/reconcile-projection-cli.js \
    || die "the engine image of $WORKER has no reconcile command (dist/ops/reconcile-projection-cli.js): it comes with engine releases after 0.11.3; upgrade, then run this again"
  say "queueing repair jobs for the vector index (${args[*]})"
  kc exec "deployment/$WORKER" -c worker -- node dist/ops/reconcile-projection-cli.js "${args[@]}" \
    || die "the reconcile command failed (above); it is safe to run again"
  say "the workers now fill the index: GET /v2/queue shows the projection jobs left"
}

reindex() { need_tools; reindex_now; }

case "$COMMAND" in
  doctor) need_tools; doctor ;;
  backup) backup ;;
  restore) restore ;;
  reindex) reindex ;;
  -h|--help|"") sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "usage: scripts/self-host-k8s.sh [doctor|backup|restore|reindex] [--release NAME] [--namespace NS]" ;;
esac
