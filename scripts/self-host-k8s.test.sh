#!/usr/bin/env bash
# Run with bash scripts/self-host-k8s.test.sh. Only the disposable checkout and fake clients see these commands.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin" "$tmp/originals"
echo example > "$tmp/originals/note"
tar -czf "$tmp/storage.tgz" -C "$tmp/originals" .
# What `pg_restore --list` prints, and the lines a restore must use: not the administrator's objects.
cat > "$tmp/list" <<'LIST'
;
; Archive created at 2026-12-23 00:00:00 UTC
;
9; 2615 16390 SCHEMA - extensions postgres
2; 3079 16391 EXTENSION - pg_trgm
4100; 0 0 COMMENT - EXTENSION pg_trgm
4101; 0 0 ACL - SCHEMA public postgres
230; 1259 16500 TABLE public entries mirabase_owner
4102; 0 0 COMMENT public TABLE entries mirabase_owner
4103; 0 0 ACL public TABLE entries mirabase_owner
4000; 0 16500 TABLE DATA public entries mirabase_owner
3900; 6104 16600 PUBLICATION - cdc postgres
3901; 6106 16601 PUBLICATION TABLE public cdc entries postgres
3902; 3466 16602 EVENT TRIGGER - audit postgres
2500; 826 16700 DEFAULT ACL public DEFAULT PRIVILEGES FOR TABLES mirabase_owner
2501; 826 16701 DEFAULT ACL public DEFAULT PRIVILEGES FOR TABLES postgres
2502; 826 16702 DEFAULT ACL public DEFAULT PRIVILEGES FOR TABLES not_mirabase_owner
LIST
grep -v 'SCHEMA\|EXTENSION\|PUBLICATION\|EVENT TRIGGER\|TABLES postgres\|TABLES not_' "$tmp/list" > "$tmp/list.expected"
cat > "$tmp/bin/kubectl" <<'MOCK'
#!/usr/bin/env bash
set -eu
record() { echo "$1" >> "$TRACE"; }
encoded() { printf '%s ' "$1"; printf %s "$2" | base64; }
# The pod reads all its input and then says "done"; FAULT=broken-<step>: the connection breaks, and kubectl exits 0.
received() { cat >/dev/null; if [ "$FAULT" != "broken-$1" ]; then echo done; fi; }
case "$*" in
  *" exec -i "*'cat > /dev/null; [ "$status" != 0 ] || echo done; exit "$status"'*) ;;
  *" exec -i "*) record unread ;;
esac
case "$*" in
  *"get deployment mirabase-api "*"spec.replicas"*) [ "$FAULT" != replicas ]; echo 2 ;;
  *"get deployment mirabase-worker "*"spec.replicas"*) echo 3 ;;
  *"envFrom[*].secretRef.name"*) [ "$FAULT" != unnamed ]; echo ' mirabase-env' ;;
  *'get secret mirabase-env -o go-template={{range $key, $value := .data}}'*)
    encoded MIRABASE_DATABASE_URL current-url
    if [ "$FAULT" = unreadablesecret ]; then exit 1; fi
    encoded MIRABASE_OBJECT_STORE_KEY_SECRET current-key ;;
  *'get secret mirabase-migration -o go-template={{range $key, $value := .data}}'*) encoded MIRABASE_MIGRATION_DATABASE_URL owner-url ;;
  *'get secret mirabase-env '*"{.data.MIRABASE_OBJECT_STORE_KEY_SECRET}") printf current-key | base64 ;;
  *"get configmap mirabase-config"*) [ "$FAULT" != unreadableconfig ] ;;
  *"persistentVolumeClaim.claimName"*) [ "$FAULT" != unclaimed ]; if [ "$FAULT" != remote ]; then echo storage; fi ;;
  *"{.data.MIRABASE_BACKUP_DATABASE_URL}")
    case "$FAULT" in private|public|twice) printf 'postgres://backup@db/mirabase?sslmode=verify-full' | base64 ;; esac ;;
  *'NODE_EXTRA_CA_CERTS'*) case "$FAULT" in private|twice) printf /etc/mirabase/ca/ca.crt ;; esac ;;
  *'{.name} {.mountPath}'*) printf '%s\n' 'storage /var/lib/mirabase' 'cache /var/cache' 'ca /etc/mirabase/ca'
    if [ "$FAULT" = twice ]; then echo 'ca /etc/mirabase'; fi ;;
  *'volumes[?(@.name=="ca")]}') printf '{"configMap":{"name":"my-ca"},"name":"ca"}' ;;
  *'volumeMounts[?(@.mountPath=="/etc/mirabase/ca")]}') printf '{"mountPath":"/etc/mirabase/ca","name":"ca"}' ;;
  *'volumeMounts[?(@.mountPath=="/etc/mirabase")]}') printf '{"mountPath":"/etc/mirabase","name":"ca"}' ;;
  *" run mirabase-ops-"*) printf '%s\n' "${!#}" | sed 's/^--overrides=//' >> "$TRACE.pods" ;;
  *"psql --no-psqlrc --no-password --quiet"*'="$MIRABASE_MIGRATION_DATABASE_URL"'*)
    record defaults
    if [ "$FAULT" = defaults ]; then exit 1; fi
    cat > "$TRACE.sql"
    received defaults < /dev/null ;;
  *"psql --no-psqlrc --no-password --tuples-only"*'="${MIRABASE_BACKUP_DATABASE_URL:-$MIRABASE_MIGRATION_DATABASE_URL}"'*)
    record role
    case "$FAULT" in owner) echo f ;; unreachable) exit 1 ;; *) echo t ;; esac ;;
  *"scale deployment"*) record "${!#}" ;;
  *"wait --for=delete"*)
    record wait
    case "$FAULT" in lingering|gone|unknown) exit 1 ;; esac ;;
  *"get pods -l app.kubernetes.io/instance=mirabase,app.kubernetes.io/component in (api,worker)"*)
    case "$FAULT" in
      lingering|replacement) echo 1 ;;
      unknown) echo 0; exit 1 ;;
      *) echo 0 ;;
    esac ;;
  *"pg_dump --schema-only"*'="${MIRABASE_BACKUP_DATABASE_URL:-$MIRABASE_MIGRATION_DATABASE_URL}" > /dev/null'*)
    record tables
    [ "$FAULT" != unreadabletable ] ;;
  *"pg_dump --format=custom"*'="${MIRABASE_BACKUP_DATABASE_URL:-$MIRABASE_MIGRATION_DATABASE_URL}"'*' && printf done'*)
    record dump
    echo database
    if [ "$FAULT" != broken-dump ]; then printf done; fi ;;
  *"tar czf - -C /data . && printf done"*)
    record copy
    cat "$ARCHIVE"
    if [ "$FAULT" != broken-copy ]; then printf done; fi ;;
  *"delete pod"*)
    record cleanup
    case "$*" in *"--wait=false"*) exit 1 ;; esac
    [ "$FAULT" != stuck ] ;;
  *"create secret generic"*)
    for arg in "$@"; do
      case "$arg" in --from-file=*) file=${arg#*=}; echo "$6 ${file##*/} $(cat "$file")" >> "$TRACE.secrets" ;; esac
    done
    echo secret ;;
  *"apply -f -"*) cat >/dev/null; record apply; [ "$FAULT" != secrets ] ;;
  *'pg_restore --list > /tmp/dump.list '*'awk "$1" /tmp/dump.list > /tmp/restore.list && grep -q " TABLE DATA " /tmp/restore.list'*)
    record list
    case "$FAULT" in unreadable|postsecret) cat >/dev/null; exit 1 ;; esac
    OWNER=mirabase_owner awk "${!#}" "$LIST" > "$TRACE.list"
    received list ;;
  *"pg_restore --use-list=/tmp/restore.list --clean --if-exists --single-transaction --exit-on-error"*)
    record database
    if [ "$FAULT" = vanished ]; then mv sample/storage.tgz removed.tgz; fi
    if [ "$FAULT" = database ]; then cat >/dev/null; exit 1; fi
    received database ;;
  *'tar xzf - -C "$new"'*)
    record extract
    if [ "$FAULT" = storage ]; then cat >/dev/null; exit 1; fi
    received extract ;;
  *" exec -i "*) cat >/dev/null; record unknown ;;
  *" exec "*) record unknown ;;
esac
MOCK
printf '#!/usr/bin/env bash\nexit 0\n' > "$tmp/bin/helm"
chmod +x "$tmp/bin/"*
check() {
  local fault=$1 expected=$2 steps=$3 dir="$tmp/$1-$4" rc=0
  shift 3
  mkdir -p "$dir/scripts" "$dir/sample/secrets/mirabase-env"
  cp "$(dirname "$0")/self-host-k8s.sh" "$dir/scripts/"
  case "$fault" in
    connections)
      echo backup-url > "$dir/sample/secrets/mirabase-env/MIRABASE_DATABASE_URL"
      printf current-key > "$dir/sample/secrets/mirabase-env/MIRABASE_OBJECT_STORE_KEY_SECRET"
      printf old > "$dir/sample/secrets/mirabase-env/LLM_API_KEY"
      mkdir "$dir/sample/secrets/another-release"
      echo its-url > "$dir/sample/secrets/another-release/MIRABASE_MIGRATION_DATABASE_URL" ;;
    otherkey|othername)
      mv "$dir/sample/secrets/mirabase-env" "$dir/sample/secrets/old-env"
      printf old-key > "$dir/sample/secrets/old-env/MIRABASE_OBJECT_STORE_KEY_SECRET" ;;
  esac
  touch "$dir/sample/COMPLETE" "$dir/sample/backup.env" "$dir/trace"
  echo database > "$dir/sample/database.dump"
  if [ "$fault" != remote ]; then cp "$tmp/storage.tgz" "$dir/sample/storage.tgz"; fi
  if [ "$fault" = corrupt ]; then echo invalid > "$dir/sample/storage.tgz"; fi
  if [ "$fault" = missing ]; then
    echo storage_claim=storage > "$dir/sample/backup.env"
    mv "$dir/sample/storage.tgz" "$dir/removed.tgz"
  fi
  (cd "$dir" && env -i PATH="$tmp/bin:/usr/bin:/bin" KUBECONFIG="$tmp/no-cluster" FAULT="$fault" \
    TRACE="$dir/trace" ARCHIVE="$tmp/storage.tgz" LIST="$tmp/list" bash scripts/self-host-k8s.sh "$@" -n fixture) > "$dir/output" 2>&1 || rc=$?
  local actual
  actual=$(paste -sd ' ' "$dir/trace")
  if [ "$rc" != "$expected" ] || [ "$actual" != "$steps" ]; then
    cat "$dir/output" >&2
    echo "$fault $1 got $rc ($actual), expected $expected ($steps)" >&2
    exit 1
  fi
  if [[ "$steps" = *dump* && $fault != broken-dump && $fault != broken-copy && $fault != unreadable[cs]* ]]; then
    test -f "$dir"/backup/*/COMPLETE
    [ "$(cat "$dir"/backup/*/database.dump)" = database ]
    if [ "$fault" != remote ]; then cmp "$tmp/storage.tgz" "$dir"/backup/*/storage.tgz; fi
    [ "$(cat "$dir"/backup/*/secrets/mirabase-env/MIRABASE_OBJECT_STORE_KEY_SECRET)" = current-key ]
  else
    test -z "$(find "$dir" -path '*/backup/*/COMPLETE')"
  fi
  case "$fault" in
    storage|database|secrets|postsecret|vanished|broken-database|broken-extract)
      grep -q 'remain stopped.*backup/mirabase-k8s-before-restore-.*API 2, workers 3' "$dir/output" ;;
  esac
  if [ "$fault" != stuck ] && grep -q 'could not delete the pod' "$dir/output"; then cat "$dir/output" >&2; exit 1; fi
  case "$fault" in
    secrets|postsecret) grep -q -- '--yes --no-reindex --secrets' "$dir/output" ;;
  esac
  echo "passed $fault $1"
}
refused='role cleanup'
role='role tables cleanup'
stop="$role --replicas=0 wait"
start='--replicas=2 --replicas=3'
saved="$stop dump copy cleanup"
check owner 1 "$refused" backup
check owner 1 "$refused" restore sample --yes
check unreachable 1 "$refused" backup
check unreadabletable 1 "$role" backup
check replicas 1 "$role" backup
check lingering 1 "$stop $start" backup
check replacement 1 "$stop $start" backup
check lingering 1 "$stop $start" restore sample --yes
check unknown 1 "$stop $start" backup
check gone 0 "$saved $start" backup
check online 0 "$role dump copy cleanup" backup --online
check unconfirmed 1 '' restore sample
check corrupt 1 '' restore sample --yes
check missing 1 '' restore sample --yes
check unreadable 1 "$saved list cleanup $start" restore sample --yes
check secrets 1 "$saved apply" restore sample --yes --secrets
check postsecret 1 "$saved apply list cleanup" restore sample --yes --secrets
check defaults 1 "$saved list defaults cleanup $start" restore sample --yes
check database 1 "$saved list defaults database cleanup" restore sample --yes
check storage 1 "$saved list defaults database extract cleanup" restore sample --yes
check vanished 1 "$saved list defaults database cleanup" restore sample --yes
check normal 0 "$saved list defaults database extract cleanup $start" restore sample --yes
cmp "$tmp/list.expected" "$tmp/normal-restore/trace.list"
[ "$(sed -n '1p;$p' "$tmp/normal-restore/trace.sql" | paste -sd ' ' -)" = 'BEGIN; COMMIT;' ]
# A connection that breaks while kubectl exits 0, and parts of the release that cannot be read.
check broken-dump 1 "$stop dump cleanup $start" backup
check broken-copy 1 "$saved $start" backup
check broken-dump 1 "$stop dump cleanup $start" restore sample --yes
check broken-list 1 "$saved list cleanup $start" restore sample --yes
check broken-defaults 1 "$saved list defaults cleanup $start" restore sample --yes
check broken-database 1 "$saved list defaults database cleanup" restore sample --yes
check broken-extract 1 "$saved list defaults database extract cleanup" restore sample --yes
check stuck 0 "$saved $start" backup
grep -q 'could not delete the pod mirabase-ops-' "$tmp/stuck-backup/output"
check unnamed 1 "$stop $start" backup
check unnamed 1 '' restore sample --yes
check unclaimed 1 "$stop $start" backup
check unclaimed 1 '' restore sample --yes
check unreadablesecret 1 "$saved $start" backup
check unreadableconfig 1 "$saved $start" backup
# --secrets: the connection strings and the Secrets of other releases stay as they are.
check otherkey 1 '' restore sample --yes
check othername 1 '' restore sample --yes --secrets
check connections 0 "$saved apply list defaults database extract cleanup $start" restore sample --yes --secrets
[ "$(sort "$tmp/connections-restore/trace.secrets")" = 'mirabase-env LLM_API_KEY old
mirabase-env MIRABASE_DATABASE_URL current-url
mirabase-env MIRABASE_OBJECT_STORE_KEY_SECRET current-key' ] || { cat "$tmp/connections-restore/trace.secrets" >&2; exit 1; }
check twice 0 "$saved $start" backup
check private 0 "$saved $start" backup
check public 0 "$saved $start" backup
# The helper pods of a backup, for the check and for the dump: what they trust and mount.
pods() {
  local actual
  actual=$(jq -r '.spec | [.containers[0].env[0].value // "-", (.containers[0].command[2] | sub("exec sleep.*"; "")),
    (.containers[0].volumeMounts | map(.name + ":" + .mountPath) | join(",")), (.volumes | map(.name) | join(","))] | join("|")' "$tmp/$1/trace.pods")
  [ "$actual" = "$2"$'\n'"$3" ] || { printf '%s: the helper pods are\n%s\n' "$1" "$actual" >&2; exit 1; }
  echo "passed the pods of $1"
}
pods gone-backup '-|||' '-||storage:/data|storage'
pods public-backup '/tmp/ca.pem|cat /etc/ssl/cert.pem  > /tmp/ca.pem; ||' \
  '/tmp/ca.pem|cat /etc/ssl/cert.pem  > /tmp/ca.pem; |storage:/data|storage'
pods private-backup '/tmp/ca.pem|cat /etc/ssl/cert.pem /etc/mirabase/ca/ca.crt > /tmp/ca.pem; |ca:/etc/mirabase/ca|ca' \
  '/tmp/ca.pem|cat /etc/ssl/cert.pem /etc/mirabase/ca/ca.crt > /tmp/ca.pem; |storage:/data,ca:/etc/mirabase/ca|storage,ca'
pods twice-backup '/tmp/ca.pem|cat /etc/ssl/cert.pem /etc/mirabase/ca/ca.crt > /tmp/ca.pem; |ca:/etc/mirabase/ca,ca:/etc/mirabase|ca' \
  '/tmp/ca.pem|cat /etc/ssl/cert.pem /etc/mirabase/ca/ca.crt > /tmp/ca.pem; |storage:/data,ca:/etc/mirabase/ca,ca:/etc/mirabase|storage,ca'
check remote 0 "$stop dump cleanup list defaults database cleanup $start" restore sample --yes
