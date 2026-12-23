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
# restore: --yes is required; --no-reindex skips the rebuild; --secrets first puts back the backup's two Secrets, except
# the database connection strings (*_DATABASE_URL).
# reindex: --tenant ID (repeatable) instead of every tenant.
#
# The database is dumped and restored from a short-lived pod in the namespace (image MIRABASE_OPS_PG_IMAGE, default
# postgres:17-alpine; pin it by digest) that reads the release's migration Secret: its connection strings appear neither
# on a command line of your computer nor in the pod's spec or this script's output. The object store and the vector index
# are not copied: version or snapshot the bucket (the backup records its time), and rebuild the index with `reindex`.
# docs/operations.md explains each step.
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
PG_IMAGE=${MIRABASE_OPS_PG_IMAGE:-postgres:17-alpine}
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
BACKUP_ROLE='backup and restore need the connection string of a role that bypasses row-level security (docs/self-hosting.md, "Database roles")'

need_tools() {
  command -v kubectl >/dev/null 2>&1 || die "kubectl is not installed"
  if [ -z "$NAMESPACE" ]; then
    NAMESPACE=$(kubectl ${CONTEXT:+--context "$CONTEXT"} config view --minify -o 'jsonpath={..namespace}' 2>/dev/null || true)
    NAMESPACE=${NAMESPACE:-default}
  fi
  kc get deployment "$API" >/dev/null 2>&1 || die "no Deployment $API in namespace $NAMESPACE: check --release, --namespace and --context"
}

read_config() { kc get configmap "$FULL-config" -o "jsonpath={.data.$1}"; }
config_value() { read_config "$1" 2>/dev/null || true; }
# The Secret a Deployment's container reads (the chart's second envFrom entry), and the migration Secret.
runtime_secret() { kc get deployment "$API" -o 'jsonpath={.spec.template.spec.containers[0].envFrom[*].secretRef.name}' | awk '{print $NF}'; }
migration_secret() { kc get secret "$FULL-migration" >/dev/null 2>&1 && { echo "$FULL-migration"; return; }; echo "${MIRABASE_MIGRATION_SECRET:-}"; }
secret_keys() { kc get secret "$1" -o 'go-template={{range $k, $v := .data}}{{$k}}{{"\n"}}{{end}}' 2>/dev/null || true; }
secret_value() { kc get secret "$1" -o "jsonpath={.data.$2}" 2>/dev/null | base64 --decode 2>/dev/null || true; }
storage_claim() { kc get deployment "$API" -o 'jsonpath={.spec.template.spec.volumes[?(@.name=="storage")].persistentVolumeClaim.claimName}'; }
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
    local) claim=$(storage_claim 2>/dev/null || true); [ -n "$claim" ] && ok "originals are on the volume claim $claim" || bad "MIRABASE_OBJECT_STORE_DRIVER=local without a volume claim: set storage.persistence.enabled" ;;
  esac
  if [ "$store" = qdrant ]; then
    [ -n "$(config_value MIRABASE_QDRANT_URL)" ] && ok "the vector index address is set" || bad "MIRABASE_QDRANT_URL is empty"
  else ok "vectors are kept in the main database (MIRABASE_SEARCH_PROJECTION_STORE=${store:-off})"; fi
  [ "$(config_value MIRABASE_EMBEDDING)" = hash ] && warn "MIRABASE_EMBEDDING=hash: search ranks by shared words, not by meaning" || true
  [ -n "$(config_value LLM_BASE_URL)" ] || warn "no answer model (LLM_BASE_URL): answers return 503 and no memories are made"

  echo "Secrets (key names only)"
  secret=$(runtime_secret 2>/dev/null || true)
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
  keys=$(secret_keys "$secret")
  if grep -qx MIRABASE_MIGRATION_DATABASE_URL <<<"$keys"; then
    ok "$secret has MIRABASE_MIGRATION_DATABASE_URL (restore uses it)"
    if [ -n "$(secret_value "$secret" MIRABASE_BACKUP_DATABASE_URL)" ]; then ok "$secret has MIRABASE_BACKUP_DATABASE_URL (backup uses it)"
    else warn "$secret has no MIRABASE_BACKUP_DATABASE_URL: $BACKUP_ROLE"; fi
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

HELPER="" HELPERS=0
# helper_start <migration Secret> <volume claim or "">: a pod with the PostgreSQL tools, and the claim at /data.
helper_start() {
  local secret=$1 claim=$2 volumes="" mounts="" env="" trust="" added=" storage " ca name path
  HELPERS=$((HELPERS + 1))
  HELPER="$FULL-ops-$(date -u +%H%M%S)-$HELPERS"
  if [ -n "$claim" ]; then
    volumes='{"name": "storage", "persistentVolumeClaim": {"claimName": "'"$claim"'"}}'
    mounts='{"name": "storage", "mountPath": "/data"}'
  fi
  # For a URL that asks to verify the server's certificate, the pod trusts what the engine trusts: the public authorities
  # and the file in NODE_EXTRA_CA_CERTS, from the volume that holds it (values.yaml, `extraVolumes`). For other URLs
  # PGSSLROOTCERT stays unset: with it, libpq verifies for `sslmode=require` too.
  if grep -q 'sslmode=verify-' <<<"$(secret_value "$secret" MIRABASE_MIGRATION_DATABASE_URL) $(secret_value "$secret" MIRABASE_BACKUP_DATABASE_URL)"; then
    ca=$(kc get deployment "$API" -o 'jsonpath={.spec.template.spec.containers[0].env[?(@.name=="NODE_EXTRA_CA_CERTS")].value}')
    while read -r name path; do
      [[ $name != storage && $ca = "$path"* ]] || continue
      # One volume can be mounted at several paths, but a pod lists it once.
      [[ $added = *" $name "* ]] || volumes+="${volumes:+, }$(kc get deployment "$API" -o 'jsonpath={.spec.template.spec.volumes[?(@.name=="'"$name"'")]}')"
      added+="$name "
      mounts+="${mounts:+, }$(kc get deployment "$API" -o 'jsonpath={.spec.template.spec.containers[0].volumeMounts[?(@.mountPath=="'"$path"'")]}')"
    done < <(kc get deployment "$API" -o 'jsonpath={range .spec.template.spec.containers[0].volumeMounts[*]}{.name} {.mountPath}{"\n"}{end}')
    env=' "env": [{"name": "PGSSLROOTCERT", "value": "/tmp/ca.pem"}],'
    trust="cat /etc/ssl/cert.pem $ca > /tmp/ca.pem; "
  fi
  # One line, so that the pod spec reads as one argument in logs. The pod runs as a non-root user with no service account
  # token and every capability dropped; it reads the migration Secret as environment variables and does nothing else.
  local spec='{"apiVersion": "v1", "spec": {"enableServiceLinks": false, "automountServiceAccountToken": false,'
  spec+=' "securityContext": {"runAsNonRoot": true, "runAsUser": 1000, "runAsGroup": 1000, "fsGroup": 1000, "seccompProfile": {"type": "RuntimeDefault"}},'
  spec+=' "containers": [{"name": "ops", "image": "'"$PG_IMAGE"'", "command": ["sh", "-c", "'"$trust"'exec sleep 86400"],'
  spec+=' "securityContext": {"allowPrivilegeEscalation": false, "capabilities": {"drop": ["ALL"]}},'
  spec+="$env"' "envFrom": [{"secretRef": {"name": "'"$secret"'"}}], "volumeMounts": ['"$mounts"']}], "volumes": ['"$volumes"']}}'
  kc run "$HELPER" --restart=Never --image="$PG_IMAGE" --labels="app.kubernetes.io/instance=$RELEASE-ops" --overrides="$spec" >/dev/null
  kc wait --for=condition=Ready "pod/$HELPER" --timeout=5m >/dev/null || die "the helper pod $HELPER did not start: kubectl describe pod $HELPER --namespace $NAMESPACE"
}
# Waits until the pod is gone: when the connection breaks, a command in it goes on, and could still replace the data.
helper_stop() {
  local pod=$HELPER
  HELPER=""
  [ -z "$pod" ] || kc delete pod "$pod" --ignore-not-found --grace-period=1 --timeout=60s >/dev/null 2>&1 \
    || warn "could not delete the pod $pod: before you go on, delete it by hand and wait until it is gone" >&2
}

# Without WebSockets (older clusters, some proxies), kubectl exits 0 when the connection to the pod breaks, whatever the
# command did or still does. So in both directions the pod says "done" once its command has succeeded.
#
# to_pod <shell command> [argument...]: runs it in the helper pod with this script's input. The pod reads that input to
# its end, also when the command does not need all of it: kubectl never returns while some of it is left.
to_pod() {
  local command=$1
  shift
  [ "$(kc exec -i "$HELPER" -- sh -c "$command"'
status=$?; cat > /dev/null; [ "$status" != 0 ] || echo done; exit "$status"' sh "$@")" = "done" ]
}
# from_pod <file> <shell command>: writes what the command prints to the file, without the "done" that ends it.
from_pod() {
  kc exec "$HELPER" -- sh -c "$2 && printf done" > "$1" || return
  [ "$(tail -c 4 "$1" | LC_ALL=C tr -d '\0')" = "done" ] || { echo "the connection to the pod $HELPER broke" >&2; return 1; }
  dd if=/dev/null of="$1" bs=1 seek="$(($(wc -c < "$1") - 4))" 2>/dev/null   # copies nothing and ends the file there
}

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

# check_backup_role: before the engine stops. Row-level security is on for every table with tenant data, for the tables'
# owner too, and pg_dump refuses to dump a table that hides rows from its role. It also locks every table first, which
# needs the right to read it: a dump without rows shows within a second whether the role has that.
check_backup_role() {
  local secret bypasses
  secret=$(migration_secret)
  [ -n "$secret" ] || die "no migration Secret: name it with MIRABASE_MIGRATION_SECRET=<name> (it must hold MIRABASE_MIGRATION_DATABASE_URL)"
  helper_start "$secret" ""
  # shellcheck disable=SC2016  # expanded in the pod, from its Secret
  bypasses=$(kc exec "$HELPER" -- sh -c 'psql --no-psqlrc --no-password --tuples-only --no-align --dbname="${MIRABASE_BACKUP_DATABASE_URL:-$MIRABASE_MIGRATION_DATABASE_URL}" --command="SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user"') \
    || die "could not connect to the main database (above); nothing was stopped or changed"
  [ "$bypasses" = t ] || die "$BACKUP_ROLE: add it to the Secret $secret as MIRABASE_BACKUP_DATABASE_URL. Nothing was stopped or changed"
  # shellcheck disable=SC2016  # expanded in the pod, from its Secret
  kc exec "$HELPER" -- sh -c 'pg_dump --schema-only --no-password --dbname="${MIRABASE_BACKUP_DATABASE_URL:-$MIRABASE_MIGRATION_DATABASE_URL}" > /dev/null' \
    || die "could not read the structure of every table (above). If a permission is missing, GRANT pg_read_all_data to the role for backups (docs/self-hosting.md, \"Database roles\"). Nothing was stopped or changed"
  helper_stop
}

# save_backup <dir>: what `backup` writes, with the engine already stopped or not.
save_backup() {
  local dest=$1 secret runtime claim name key value image driver bucket index
  secret=$(migration_secret)
  runtime=$(runtime_secret) && [ -n "$runtime" ] || die "could not read which Secret $API uses (above)"
  claim=$(storage_claim) || die "could not read whether $API has a storage volume (above)"
  mkdir -p "$dest/secrets"
  chmod 700 "$dest" "$dest/secrets"
  helper_start "$secret" "$claim"
  say "dumping the main database"
  # shellcheck disable=SC2016  # expanded in the pod, from its Secret
  from_pod "$dest/database.dump" 'pg_dump --format=custom --no-password --dbname="${MIRABASE_BACKUP_DATABASE_URL:-$MIRABASE_MIGRATION_DATABASE_URL}"' \
    || die "pg_dump failed (above); nothing was changed"
  if [ -n "$claim" ]; then
    say "copying the storage volume $claim"
    from_pod "$dest/storage.tgz" 'tar czf - -C /data .' || die "copying the storage volume failed (above)"
  fi
  helper_stop
  for name in "$runtime" "$secret"; do
    mkdir -p "$dest/secrets/$name"
    chmod 700 "$dest/secrets/$name"
    # In one request, so that a backup never misses a key or holds an empty one because a request failed.
    kc get secret "$name" -o 'go-template={{range $key, $value := .data}}{{$key}} {{$value}}{{"\n"}}{{end}}' \
      | (umask 077; while read -r key value; do base64 --decode <<<"$value" > "$dest/secrets/$name/$key" || exit 1; done) \
      || die "could not save the Secret $name (above)"
  done
  if command -v helm >/dev/null 2>&1; then
    (umask 077; helm ${CONTEXT:+--kube-context "$CONTEXT"} get values "$RELEASE" --namespace "$NAMESPACE" > "$dest/values.yaml") \
      || { rm -f "$dest/values.yaml"; warn "helm could not read the values of $RELEASE (above): the backup has no values.yaml. A restore does not need it, but keep your values file" >&2; }
  fi
  image=$(kc get deployment "$API" -o 'jsonpath={.spec.template.spec.containers[0].image}') && driver=$(read_config MIRABASE_OBJECT_STORE_DRIVER) \
    && bucket=$(read_config MIRABASE_OBJECT_STORE_BUCKET) && index=$(read_config MIRABASE_SEARCH_PROJECTION_STORE) \
    || die "could not read the image and configuration of $RELEASE (above)"
  {
    echo "release=$RELEASE"
    echo "namespace=$NAMESPACE"
    echo "taken_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "online=$ONLINE"
    echo "image=$image"
    echo "object_store_driver=$driver"
    echo "object_store_bucket=$bucket"
    echo "vector_index=$index"
    echo "storage_claim=$claim"
  } > "$dest/backup.env"
  touch "$dest/COMPLETE"
}

backup() {
  local dest
  need_tools
  check_backup_role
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

# An awk program for `pg_restore --list` that leaves out the database administrator's objects: schemas, extensions,
# publications and event triggers, with their comments and grants, and the default privileges of roles other than OWNER,
# the migration role. pg_dump includes them, but that role cannot drop or replace them, so they stay as they are.
OWN_ENTRIES='/^[0-9]+; [0-9]+ [0-9]+ ((COMMENT|ACL) - )?(SCHEMA|EXTENSION|PUBLICATION|EVENT TRIGGER) / { next }
/^[0-9]+; [0-9]+ [0-9]+ DEFAULT ACL / && substr($0, length($0) - length(ENVIRON["OWNER"])) != " " ENVIRON["OWNER"] { next }
{ print }'

# put_back_secrets <backup> <current>: the backup's Secrets replace the current ones, which the before-restore backup
# <current> holds by then. The connection strings stay: they name the database this restore writes to, and the backup's
# may name another one, or have a password that has changed since. A Secret that this release does not read is left alone:
# it may belong to another release in the namespace, and no copy of it was made.
put_back_secrets() {
  local src=$1 current=$2 name file files managed
  for name in "$src"/secrets/*/; do
    name=$(basename "$name")
    [ -d "$current/secrets/$name" ] || { say "leaving out the backup's Secret $name: this release does not read a Secret of that name"; continue; }
    say "putting back the Secret $name from the backup, except the database connection strings"
    files=()
    for file in "$src/secrets/$name"/*; do [[ ! -f $file || $file = *_DATABASE_URL ]] || files+=(--from-file="$file"); done
    for file in "$current/secrets/$name"/*_DATABASE_URL; do [ ! -f "$file" ] || files+=(--from-file="$file"); done
    kc create secret generic "$name" ${files[@]+"${files[@]}"} --dry-run=client -o yaml | kc apply -f - >/dev/null
    managed=$(kc get secret "$name" -o 'jsonpath={.metadata.labels.app\.kubernetes\.io/managed-by}' 2>/dev/null || true)
    if [ "$managed" = Helm ]; then
      say "the chart writes $name from secret.values / migrationSecret.values: put the backup's values there too, or the next helm upgrade puts the old ones back"
    fi
  done
}

# check_data_keys <backup>: object names and memory fingerprints derive from these two, so restored data is unreadable
# with other values.
check_data_keys() {
  local src=$1 secret key file
  secret=$(runtime_secret)
  for key in MIRABASE_OBJECT_STORE_KEY_SECRET MIRABASE_ACCOUNT_MEMORY_KEY_SECRET; do
    # The Secret can have another name in the release the backup was taken from.
    for file in "$src"/secrets/*/"$key"; do
      [ -f "$file" ] || continue
      [ "$(cat "$file")" = "$(secret_value "$secret" "$key")" ] || die "$key in the Secret $secret differs from the backup's, so the restored data could not be read: set the backup's value there, or run again with --secrets to put back the backup's Secrets"
    done
  done
}

restore() {
  local src=${ARGS[0]:-} runtime claim image before archive=""
  [ -n "$src" ] || die "usage: scripts/self-host-k8s.sh restore <backup directory> --yes"
  [ -f "$src/COMPLETE" ] && [ -s "$src/database.dump" ] || die "$src is not a complete backup (no COMPLETE file or no database.dump)"
  [ "$YES" = yes ] || die "restore replaces the main database$([ -f "$src/storage.tgz" ] && echo " and the storage volume") of $RELEASE in ${NAMESPACE:-the current namespace}; add --yes to go on"
  need_tools
  runtime=$(runtime_secret) && [ -n "$runtime" ] || die "could not read which Secret $API uses (above)"
  if [ "$PUT_SECRETS" = no ]; then
    check_data_keys "$src"
  elif [ ! -d "$src/secrets/$runtime" ]; then
    die "--secrets: the backup has no Secret named $runtime, which $API reads. Put the backup's values there by hand and restore without --secrets"
  fi
  claim=$(storage_claim) || die "could not read whether $API has a storage volume (above)"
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
  check_backup_role
  stop_engine
  # Before anything is replaced, the Secrets included: with --secrets, this is the only copy of the current ones.
  before="$ROOT/backup/$RELEASE-k8s-before-restore-$(date -u +%Y%m%dT%H%M%SZ)"
  say "saving the current data first: ${before#"$ROOT"/}"
  save_backup "$before"
  if [ "$PUT_SECRETS" = yes ]; then
    RESTORE_POINT=${before#"$ROOT"/}
    put_back_secrets "$src" "$before"
    check_data_keys "$src"
  fi
  helper_start "$(migration_secret)" "$claim"
  say "restoring the main database"
  # Written in the pod: pg_restore silently leaves out what is not in the list, so it must not lose lines on the way.
  # shellcheck disable=SC2016  # expanded in the pod, from its Secret
  to_pod 'pg_restore --list > /tmp/dump.list \
    && OWNER=$(psql --no-psqlrc --no-password --tuples-only --no-align --dbname="$MIRABASE_MIGRATION_DATABASE_URL" --command="SELECT current_user") \
    && export OWNER && awk "$1" /tmp/dump.list > /tmp/restore.list && grep -q " TABLE DATA " /tmp/restore.list' "$OWN_ENTRIES" < "$src/database.dump" \
    || die "could not list what the dump holds (above)"
  # The migration grants the runtime role its usual privileges on every table created later. A restored table would have
  # them on top of its own, and the engine refuses to start: clear the default; the dump sets it again as its last step.
  # All or nothing, because the engine starts again when this step fails.
  # shellcheck disable=SC2016  # expanded in the pod, from its Secret
  to_pod 'psql --no-psqlrc --no-password --quiet --set=ON_ERROR_STOP=1 --dbname="$MIRABASE_MIGRATION_DATABASE_URL"' <<'SQL' \
    || die "could not prepare the main database for the restore (above)"
BEGIN;
SELECT DISTINCT format('ALTER DEFAULT PRIVILEGES %s REVOKE ALL ON %s FROM %s', 'IN SCHEMA ' || nullif(d.defaclnamespace, 0)::regnamespace,
  CASE d.defaclobjtype WHEN 'r' THEN 'TABLES' WHEN 'S' THEN 'SEQUENCES' WHEN 'f' THEN 'FUNCTIONS' WHEN 'n' THEN 'SCHEMAS' ELSE 'TYPES' END, a.grantee::regrole)
FROM pg_default_acl AS d, aclexplode(d.defaclacl) AS a
WHERE d.defaclrole = quote_ident(current_user)::regrole AND a.grantee NOT IN (0, d.defaclrole) \gexec
COMMIT;
SQL
  # The connection can break after the commit. Leave writes stopped until all replacements have succeeded.
  RESTORE_POINT=${before#"$ROOT"/}
  # shellcheck disable=SC2016  # expanded in the pod, from its Secret
  to_pod 'pg_restore --use-list=/tmp/restore.list --clean --if-exists --single-transaction --exit-on-error --no-password --dbname="$MIRABASE_MIGRATION_DATABASE_URL"' < "$src/database.dump" \
    || die "pg_restore did not report success (above)"
  if [ -n "$archive" ]; then
    say "restoring the storage volume $claim"
    # Unpacked in a directory of its own, then moved up: the archive holds the volume's root directory too, which belongs
    # to root on most clusters, and tar fails when it cannot set that directory's mode and time.
    # shellcheck disable=SC2016  # expanded in the pod
    to_pod 'cd /data && find . -mindepth 1 -delete && new=$(mktemp -d ./.restore.XXXXXX) && tar xzf - -C "$new" \
      && find "$new" -mindepth 1 -maxdepth 1 -exec mv {} . \; && rmdir "$new"' < "$archive" \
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
  -h|--help|"") sed -n '2,/^set /p' "$0" | sed -n 's/^# \{0,1\}//p' ;;
  *) die "usage: scripts/self-host-k8s.sh [doctor|backup|restore|reindex] [--release NAME] [--namespace NS]" ;;
esac
