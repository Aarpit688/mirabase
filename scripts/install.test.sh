#!/usr/bin/env bash
# Run with bash scripts/install.test.sh. Runs scripts/install.sh against a stand-in `docker` that fails if it is called:
# no container, no network, and nothing outside a temporary directory is touched. Checks --help and -h (also piped into
# `sh`), an unknown option, and that no file or directory is created.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/home" "$tmp/work"

# The stand-in Docker: records the call and fails.
cat >"$tmp/bin/docker" <<'MOCK'
#!/usr/bin/env bash
echo "docker $*" >> "$(dirname "$0")/docker.called"
exit 1
MOCK
chmod +x "$tmp/bin/docker"

failures=0
fail() { echo "FAIL: $*" >&2; failures=$((failures + 1)); }
# run <label> <expected exit code> <command…>: runs in a fresh working directory and home with the stand-in docker first
# on PATH; sets OUT and ERR, and fails if docker ran or anything was created.
run() {
  label=$1 want=$2
  shift 2
  rm -rf "${tmp:?}/work" "${tmp:?}/home" "${tmp:?}/bin/docker.called"
  mkdir -p "$tmp/work" "$tmp/home"
  RC=0
  OUT=$(cd "$tmp/work" && env -u MIRABASE_DIR -u MIRABASE_PORT HOME="$tmp/home" PATH="$tmp/bin:$PATH" "$@" 2>"$tmp/stderr") || RC=$?
  ERR=$(cat "$tmp/stderr")
  [ "$RC" = "$want" ] || fail "$label: exited $RC, expected $want: $OUT$ERR"
  [ ! -e "$tmp/bin/docker.called" ] || fail "$label: ran docker: $(cat "$tmp/bin/docker.called")"
  [ -z "$(ls -A "$tmp/work")" ] || fail "$label: created in the working directory: $(ls -A "$tmp/work")"
  [ -z "$(ls -A "$tmp/home")" ] || fail "$label: created in HOME: $(ls -A "$tmp/home")"
}
expect() { # expect <label> <text that OUT contains>
  case "$OUT" in *"$2"*) ;; *) fail "$1: expected '$2' in: $OUT" ;; esac
}

# 1. --help prints the usage on standard output and exits 0.
run "--help" 0 sh "$here/install.sh" --help
expect "--help" "Usage: sh install.sh"
expect "--help" "MIRABASE_DIR"
expect "--help" "MIRABASE_SETUP_MODELS=no"
expect "--help" "MIRABASE_INSTALL_SKILLS=yes"
expect "--help" "curl -fsSL"
[ -z "$ERR" ] || fail "--help: wrote to stderr: $ERR"

# 2. -h is the same.
run "-h" 0 sh "$here/install.sh" -h
expect "-h" "Usage: sh install.sh"

# 3. Piped into `sh`, the usage is in the script itself, not read back from $0.
run "piped --help" 0 sh -c 'sh -s -- --help < "$1"' sh "$here/install.sh"
expect "piped --help" "Usage: sh install.sh"
expect "piped --help" "MIRABASE_INSTALL_SKILLS=no"
[ -z "$ERR" ] || fail "piped --help: wrote to stderr: $ERR"

# 4. Any other argument prints unknown option and the usage on standard error and exits 2.
run "unknown option" 2 sh "$here/install.sh" --nope
case "$ERR" in *"unknown option: --nope"*) ;; *) fail "unknown option: expected 'unknown option: --nope' in stderr: $ERR" ;; esac
case "$ERR" in *"Usage: sh install.sh"*) ;; *) fail "unknown option: expected usage in stderr: $ERR" ;; esac
[ -z "$OUT" ] || fail "unknown option: wrote to stdout: $OUT"

if [ "$failures" -ne 0 ]; then echo "$failures check(s) failed" >&2; exit 1; fi
echo "install.test.sh: all checks passed"
