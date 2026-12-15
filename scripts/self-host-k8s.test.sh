#!/usr/bin/env bash
# Run with bash scripts/self-host-k8s.test.sh. Only the disposable checkout and fake clients see these commands.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin" "$tmp/originals"
echo example > "$tmp/originals/note"
tar -czf "$tmp/storage.tgz" -C "$tmp/originals" .
cat > "$tmp/bin/kubectl" <<'MOCK'
#!/usr/bin/env bash
set -eu
record() { echo "$1" >> "$TRACE"; }
case "$*" in
  *"get deployment mirabase-api "*"spec.replicas"*) [ "$FAULT" != replicas ]; echo 2 ;;
  *"get deployment mirabase-worker "*"spec.replicas"*) echo 3 ;;
  *"persistentVolumeClaim.claimName"*) if [ "$FAULT" != remote ]; then echo storage; fi ;;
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
  *"pg_dump --format"*) record dump; echo database ;;
  *"tar czf"*) record copy; cat "$ARCHIVE" ;;
  *"delete pod"*) record cleanup ;;
  *"create secret generic"*) echo secret ;;
  *"apply -f -"*) cat >/dev/null; record apply; [ "$FAULT" != secrets ] ;;
  *"pg_restore --list"*)
    cat >/dev/null
    record list
    case "$FAULT" in unreadable|postsecret) exit 1 ;; esac
    echo table ;;
  *"cat > /tmp/restore.list"*) cat >/dev/null ;;
  *"pg_restore --use-list"*)
    cat >/dev/null
    record database
    if [ "$FAULT" = vanished ]; then mv sample/storage.tgz removed.tgz; fi
    [ "$FAULT" != database ] ;;
  *"tar xzf"*) cat >/dev/null; record extract; [ "$FAULT" != storage ] ;;
esac
MOCK
printf '#!/usr/bin/env bash\nexit 0\n' > "$tmp/bin/helm"
chmod +x "$tmp/bin/"*
check() {
  local fault=$1 expected=$2 steps=$3 dir="$tmp/$1-$4" rc=0
  shift 3
  mkdir -p "$dir/scripts" "$dir/sample/secrets/mirabase-env"
  cp "$(dirname "$0")/self-host-k8s.sh" "$dir/scripts/"
  touch "$dir/sample/COMPLETE" "$dir/sample/backup.env" "$dir/trace"
  echo database > "$dir/sample/database.dump"
  if [ "$fault" != remote ]; then cp "$tmp/storage.tgz" "$dir/sample/storage.tgz"; fi
  if [ "$fault" = corrupt ]; then echo invalid > "$dir/sample/storage.tgz"; fi
  if [ "$fault" = missing ]; then
    echo storage_claim=storage > "$dir/sample/backup.env"
    mv "$dir/sample/storage.tgz" "$dir/removed.tgz"
  fi
  (cd "$dir" && env -i PATH="$tmp/bin:/usr/bin:/bin" KUBECONFIG="$tmp/no-cluster" FAULT="$fault" \
    TRACE="$dir/trace" ARCHIVE="$tmp/storage.tgz" bash scripts/self-host-k8s.sh "$@" -n fixture) > "$dir/output" 2>&1 || rc=$?
  local actual
  actual=$(paste -sd ' ' "$dir/trace")
  if [ "$rc" != "$expected" ] || [ "$actual" != "$steps" ]; then
    cat "$dir/output" >&2
    echo "$fault $1 got $rc ($actual), expected $expected ($steps)" >&2
    exit 1
  fi
  if [[ "$steps" = *dump* ]]; then
    test -f "$dir"/backup/*/COMPLETE
  else
    test -z "$(find "$dir" -path '*/backup/*/COMPLETE')"
  fi
  case "$fault" in
    storage|database|secrets|postsecret|vanished)
      grep -q 'remain stopped.*backup/mirabase-k8s-before-restore-.*API 2, workers 3' "$dir/output" ;;
  esac
  case "$fault" in
    secrets|postsecret) grep -q -- '--yes --no-reindex --secrets' "$dir/output" ;;
  esac
  echo "passed $fault $1"
}
stop='--replicas=0 wait'
start='--replicas=2 --replicas=3'
saved="$stop dump copy cleanup"
check replicas 1 '' backup
check lingering 1 "$stop $start" backup
check replacement 1 "$stop $start" backup
check lingering 1 "$stop $start" restore sample --yes
check unknown 1 "$stop $start" backup
check gone 0 "$saved $start" backup
check online 0 'dump copy cleanup' backup --online
check unconfirmed 1 '' restore sample
check corrupt 1 '' restore sample --yes
check missing 1 '' restore sample --yes
check unreadable 1 "$saved list cleanup $start" restore sample --yes
check secrets 1 "$saved apply" restore sample --yes --secrets
check postsecret 1 "$saved apply list cleanup" restore sample --yes --secrets
check database 1 "$saved list database cleanup" restore sample --yes
check storage 1 "$saved list database extract cleanup" restore sample --yes
check vanished 1 "$saved list database cleanup" restore sample --yes
check normal 0 "$saved list database extract cleanup $start" restore sample --yes
check remote 0 "$stop dump cleanup list database cleanup $start" restore sample --yes
