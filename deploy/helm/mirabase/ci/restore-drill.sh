#!/usr/bin/env bash
# Backs up and restores the release of the kind smoke test (.github/workflows/helm-kind.yml) with
# scripts/self-host-k8s.sh: takes a backup, deletes every original, changes one file and writes another, restores, and then
# reads the first file as it was and does not find the second. Not for a release with data you want to keep.
#
#   deploy/helm/mirabase/ci/restore-drill.sh ROOT_KEY_JSON     # what the first-tenant command of the install notes prints
set -euo pipefail
key=$(jq -er .key.token "$1")
cd "$(dirname "$0")/../../../.."
files=http://127.0.0.1:4010/v2/spaces/default/files
# The PostgreSQL image that the cluster has already.
MIRABASE_OPS_PG_IMAGE=$(kubectl get deployment postgres -o 'jsonpath={.spec.template.spec.containers[0].image}')
export MIRABASE_OPS_PG_IMAGE

# call <curl arguments>: one request, through a port forward of its own, because the engine's pods come and go.
call() {
  local forward status=0
  kubectl port-forward service/mirabase 4010:80 >/dev/null 2>&1 &
  forward=$!
  curl -sS --fail-with-body --retry 30 --retry-connrefused --retry-delay 1 -H "Authorization: Bearer $key" "$@" || status=$?
  kill "$forward" 2>/dev/null || fail "the port forward ended: is port 4010 in use?"
  wait "$forward" 2>/dev/null || true
  return "$status"
}
write() { call -X PUT "$files?path=$1" -H "Content-Type: text/markdown" --data-binary "$2" >/dev/null; }
fail() { echo "$*" >&2; exit 1; }

write /drill/before.md "Written before the backup."
# More than the connection to a pod buffers (about 200 KB), and more than ten files.
for n in $(seq 12); do write "/drill/large-$n.md" "$(head -c 60000 /dev/urandom | base64)"; done
refused=$(./scripts/self-host-k8s.sh backup 2>&1) && fail "the backup did not ask for a role that bypasses row-level security"
grep -q "role that bypasses row-level security" <<<"$refused" || fail "the backup failed for another reason: $refused"

# docs/self-hosting.md, "Database roles".
kubectl exec -i deployment/postgres -- psql -v ON_ERROR_STOP=1 -U postgres -d mirabase <<'SQL'
CREATE ROLE mirabase_backup LOGIN PASSWORD 'ci-backup' NOSUPERUSER BYPASSRLS;
GRANT pg_read_all_data TO mirabase_backup;
SQL
kubectl patch secret mirabase-migration -p \
  '{"stringData": {"MIRABASE_BACKUP_DATABASE_URL": "postgres://mirabase_backup:ci-backup@postgres:5432/mirabase?sslmode=disable"}}'
./scripts/self-host-k8s.sh backup
backup=$(find backup -path '*/mirabase-k8s-2*/COMPLETE' | sort | tail -n 1)

kubectl rollout status deployment/mirabase-api --timeout=5m
kubectl exec deployment/mirabase-api -- find /var/lib/mirabase -mindepth 1 -delete
# The volume holds the originals and the database what each path means, so this one needs the database to be restored.
write /drill/before.md "Changed after the backup."
write /drill/after.md "Written after the backup."
./scripts/self-host-k8s.sh restore "$(dirname "$backup")" --yes

url=$(call "$files/content-url?path=/drill/before.md" | jq -er .url)
call "$url" | grep -qx "Written before the backup." || fail "the restored file cannot be read"
if call "$files?path=/drill/after.md" >/dev/null; then fail "a file written after the backup is still there"; fi
echo "the drill passed: $(dirname "$backup")"
