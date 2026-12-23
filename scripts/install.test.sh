#!/usr/bin/env bash
# Run with bash scripts/install.test.sh. Runs scripts/install.sh against a stand-in `docker` that fails if it is called:
# no container, no network, and nothing outside a temporary directory is touched. Checks --help and -h (also piped into
# `sh`), an unknown option, and that no file or directory is created; then, with a `docker` whose `up` fails, which
# Compose project the installer has `doctor` check.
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

# 5. When the starter does not start, `doctor` is told which starter to check, because another one may run on this
# machine; a project named in the shell or in the install's `.env` is left to self-host.sh, which reads both.
mkdir -p "$tmp/failing"
cat >"$tmp/failing/docker" <<'MOCK'
#!/usr/bin/env bash
case "$*" in
  "info --format {{.ServerVersion}}") echo 28.0.0 ;;
  "info --format {{.MemTotal}}") echo 16000000000 ;;
  "compose version --short") echo 2.40.0 ;;
  *" up "*) exit 1 ;;
esac
MOCK
printf '#!/bin/sh\nexit 7\n' >"$tmp/failing/curl" # nothing listens on the port
chmod +x "$tmp/failing/docker" "$tmp/failing/curl"
# failed_start <label> <arguments doctor must get> <line in .env, or ""> [NAME=VALUE]
failed_start() {
  rm -rf "${tmp:?}/install"
  mkdir -p "$tmp/install/scripts"
  : >"$tmp/install/compose.quickstart.yml"
  [ -z "$3" ] || printf '%s\n' "$3" >"$tmp/install/.env"
  # shellcheck disable=SC2016  # the $* is the stand-in's
  echo 'echo "$*" >doctor.args' >"$tmp/install/scripts/self-host.sh"
  RC=0
  env -u MIRABASE_PORT -u MIRABASE_VERSION -u COMPOSE_PROJECT_NAME HOME="$tmp/home" MIRABASE_DIR="$tmp/install" \
    PATH="$tmp/failing:$PATH" ${4:+"$4"} sh "$here/install.sh" </dev/null >"$tmp/stdout" 2>&1 || RC=$?
  [ "$RC" = 1 ] || fail "$1: exited $RC, expected 1: $(cat "$tmp/stdout")"
  got=$(cat "$tmp/install/doctor.args" 2>/dev/null || echo "not run")
  [ "$got" = "$2" ] || fail "$1: self-host.sh got '$got', expected '$2'"
}
failed_start "failed start" "doctor --starter -p mirabase-quickstart" ""
failed_start "failed start, project in the shell" "doctor --starter" "" COMPOSE_PROJECT_NAME=mine
failed_start "failed start, project in .env" "doctor --starter" "COMPOSE_PROJECT_NAME=mine"

if [ "$failures" -ne 0 ]; then echo "$failures check(s) failed" >&2; exit 1; fi
echo "install.test.sh: all checks passed"
