#!/usr/bin/env bash
# Run with bash scripts/self-host.test.sh. Runs a copy of scripts/self-host.sh against a stand-in `docker` and `curl`
# in a temporary directory: no container, no network, and nothing outside it is touched. Checks what `agent` says about
# the stack it chose, the message for a refused key, which stack and key `doctor` checks, and who owns a backup.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/home" "$tmp/checkout/scripts"
cp "$here/self-host.sh" "$tmp/checkout/scripts/"
cp -R "$here/lib" "$tmp/checkout/scripts/lib"
checkout="$tmp/checkout"
cd "$checkout"
pwd_real=$(pwd -P)

# The stand-in Docker. The state is in files next to it:
#   running  one line per running project: <project> <host port> <working directory> <compose file>
#   accepts  one line per key the server on a port accepts: <port> <key>
# The starter of project P reports the key "key-P".
cat >"$tmp/bin/docker" <<'MOCK'
#!/usr/bin/env bash
state=$(dirname "$0")/state
project=${COMPOSE_PROJECT_NAME:-}
args=("$@")
has() { local a; for a in "${args[@]}"; do [ "$a" = "$1" ] && return 0; done; return 1; }
case "$1" in
  info) case "$*" in *MemTotal*) echo 8000000000 ;; *) echo 27.0.0 ;; esac ;;
  version) echo 27.0.0 ;;
  compose)
    shift
    [ "${1:-}" = version ] && { echo 2.30.0; exit 0; }
    default=mirabase
    has -f && default=mirabase-quickstart
    project=${project:-$default}
    if has ps && has engine; then
      grep -q "^$project " "$state/running" && echo "id-$project"
      exit 0
    fi
    if has exec; then
      port=$(awk -v p="$project" '$1 == p { print $2 }' "$state/running")
      [ -n "$port" ] || exit 1
      printf "export MIRABASE_API_URL='http://127.0.0.1:%s'\nexport MIRABASE_API_KEY='key-%s'\n" "$port" "$project"
      exit 0
    fi
    if has ps; then echo "engine running 0 healthy"; exit 0; fi
    echo "docker $*" >> "$state/trace"
    ;;
  ps)
    if has -q; then
      for a in "${args[@]}"; do case "$a" in label=com.docker.compose.project=*) p=${a#label=com.docker.compose.project=}; grep -q "^$p " "$state/running" && echo "id-$p" ;; esac; done
      exit 0
    fi
    while read -r p port dir file; do printf '%s\t%s\t%s\n' "$p" "/x/$file" "$dir"; done < "$state/running"
    ;;
  port)
    p=${2#id-}
    awk -v p="$p" '$1 == p { print "0.0.0.0:" $2 }' "$state/running"
    ;;
  volume) exit 0 ;;
  run) echo "run $*" >> "$state/trace" ;;
  *) exit 0 ;;
esac
MOCK
cat >"$tmp/bin/curl" <<'MOCK'
#!/usr/bin/env bash
state=$(dirname "$0")/state
url=""; for a in "$@"; do url=$a; done
key=""
case " $* " in *"--config -"*) key=$(sed -n 's/.*Bearer \(.*\)".*/\1/p') ;; esac
port=${url#http://127.0.0.1:}; port=${port%%/*}
if grep -qx "$port $key" "$state/accepts"; then code=200; body='{"id":"col_1","token":"tok"}'; else code=401; body='{"error":"unauthorized"}'; fi
case " $* " in
  *"-o /dev/null"*) printf '%s' "$code" ;;
  *) printf '%s\n%s' "$body" "$code" ;;
esac
MOCK
chmod +x "$tmp/bin/docker" "$tmp/bin/curl"
mkdir "$tmp/bin/state"
state="$tmp/bin/state"

failures=0
fail() { echo "FAIL: $*" >&2; failures=$((failures + 1)); }
# run <command line…>: runs the copied script with the stand-ins; sets OUT and RC.
run() {
  RC=0
  OUT=$(cd "$checkout" && env -u COMPOSE_PROJECT_NAME -u MIRABASE_PORT HOME="$tmp/home" PATH="$tmp/bin:$PATH" bash scripts/self-host.sh "$@" 2>&1) || RC=$?
}
expect() { # expect <label> <text that OUT contains>
  case "$OUT" in *"$2"*) ;; *) fail "$1: expected '$2' in:"; echo "$OUT" >&2 ;; esac
}
refuse() { # refuse <label> <text that OUT must not contain>
  case "$OUT" in *"$2"*) fail "$1: did not expect '$2' in:"; echo "$OUT" >&2 ;; *) ;; esac
}
reset() { : >"$state/running"; : >"$state/accepts"; : >"$state/trace"; rm -rf "$tmp/home/.config"; }

# 1. The default starter is the only one running: it is used, and the output says which, where and why.
reset
echo "mirabase-quickstart 4640 $pwd_real compose.quickstart.yml" >>"$state/running"
echo "4640 key-mirabase-quickstart" >>"$state/accepts"
run agent --starter
[ "$RC" = 0 ] || fail "1: agent --starter exited $RC: $OUT"
expect 1 "Compose project 'mirabase-quickstart' (the default name"
expect 1 "at http://127.0.0.1:4640"

# 2. Two starters run and none is named: nothing is chosen; both are listed and -p is asked for.
reset
{ echo "mirabase-quickstart 4640 $pwd_real compose.quickstart.yml"; echo "other 4650 /elsewhere compose.quickstart.yml"; } >>"$state/running"
echo "4640 key-mirabase-quickstart" >>"$state/accepts"
run agent --starter
[ "$RC" != 0 ] || fail "2: agent --starter chose between two stacks"
expect 2 "2 Mirabase Compose projects run (mirabase-quickstart, other)"
expect 2 "-p NAME"
[ ! -e "$tmp/home/.config/mirabase/agent.env" ] || fail "2: a key file was written"

# 3. The default is down, one starter from this checkout runs and another elsewhere: still two, so nothing is chosen.
reset
{ echo "mine 4660 $pwd_real compose.quickstart.yml"; echo "other 4650 /elsewhere compose.quickstart.yml"; } >>"$state/running"
run agent --starter
[ "$RC" != 0 ] || fail "3: agent --starter chose between two stacks"
expect 3 "mine, other"

# 4. Only one runs, under another name than the default: used, with the port it publishes, and the reason is named.
reset
echo "mine 4660 $pwd_real compose.quickstart.yml" >>"$state/running"
echo "4660 key-mine" >>"$state/accepts"
run agent --starter
[ "$RC" = 0 ] || fail "4: agent --starter exited $RC: $OUT"
expect 4 "Compose project 'mine' (the only Mirabase project running; nothing runs under the default name"
expect 4 "http://127.0.0.1:4660 (the port that project publishes)"

# 5. The key is refused by the server on the port: the message names the server, the project and -p.
reset
echo "mine 4660 $pwd_real compose.quickstart.yml" >>"$state/running"
echo "4999 key-other" >>"$state/accepts"
run agent --starter -p mine --port 4999
[ "$RC" != 0 ] || fail "5: a refused key succeeded"
expect 5 "the root key of the starter's Compose project 'mine' was refused by http://127.0.0.1:4999 (HTTP 401)"
expect 5 "-p NAME"
refuse 5 "no Space named"

# 6. A key that works still reaches the Space step with -p and --port.
reset
echo "mine 4660 $pwd_real compose.quickstart.yml" >>"$state/running"
echo "4999 key-mine" >>"$state/accepts"
run agent --starter -p mine --port 4999
[ "$RC" = 0 ] || fail "6: agent exited $RC: $OUT"
expect 6 "(named with -p), at http://127.0.0.1:4999 (--port)"

# 7. A backup belongs to the user who ran it: the archives are handed over inside the helper container.
reset
mkdir -p "$checkout/.self-host"
echo "mirabase-quickstart 4640 $pwd_real compose.quickstart.yml" >>"$state/running"
run backup --starter
[ "$RC" = 0 ] || fail "7: backup exited $RC: $OUT"
owner="$(id -u):$(id -g)"
grep -q "chown \"\$2\" \"/backup/\$1.tgz\" sh pgdata $owner" "$state/trace" || { fail "7: no chown to $owner in the helper's command:"; cat "$state/trace" >&2; }
[ "$(ls -ldn "$checkout/backup" | awk '{print $3}')" = "$(id -u)" ] || fail "7: backup/ is not owned by the invoking user"

# 8. `doctor` names the project and the source of the key it checked, and says what a 401 means.
reset
echo "mine 4660 $pwd_real compose.quickstart.yml" >>"$state/running"
echo "4660 key-someone-else" >>"$state/accepts"
run doctor --starter -p mine
expect 8 "GET /v2/whoami with the root key of Compose project 'mine' (read from its engine) answers 401: port 4010 refused that key"
echo "4010 key-mine" >>"$state/accepts"
run doctor --starter -p mine
expect 8 "the root key of Compose project 'mine' (read from its engine) is accepted by port 4010"

# 8b. Two starters run and none is named: `doctor` lists them and asks for -p, as `agent` does; with -p it checks that one.
reset
{ echo "mirabase-quickstart 4640 $pwd_real compose.quickstart.yml"; echo "other 4650 /elsewhere compose.quickstart.yml"; } >>"$state/running"
echo "4650 key-other" >>"$state/accepts"
run doctor --starter
[ "$RC" != 0 ] || fail "8b: doctor --starter chose between two stacks"
expect 8b "2 Mirabase Compose projects run (mirabase-quickstart, other)"
expect 8b "scripts/self-host.sh doctor --starter -p NAME"
refuse 8b "GET /v2/whoami"
run doctor --starter -p other --port 4650
expect 8b "the root key of Compose project 'other' (read from its engine) is accepted by port 4650"

# 8c. One starter runs under another name than the default: `doctor` checks it without -p, at the port it publishes.
reset
echo "mine 4660 $pwd_real compose.quickstart.yml" >>"$state/running"
echo "4660 key-mine" >>"$state/accepts"
run doctor --starter
expect 8c "the root key of Compose project 'mine' (read from its engine) is accepted by port 4660"

# 9. `upgrade-env` adds a key ring for showing API keys again once, keeps a line the operator wrote, and with
# MIRABASE_KEY_REVEAL=off writes it commented out.
reset
mkdir -p "$checkout/.self-host"
printf 'MIRABASE_DEVELOPER_API=on' >"$checkout/.self-host/engine.env"
run upgrade-env
[ "$RC" = 0 ] || fail "9: upgrade-env exited $RC: $OUT"
grep -Eq '^MIRABASE_DEVELOPER_API=on$' "$checkout/.self-host/engine.env" || fail "9: the last line of engine.env was joined"
grep -Eq '^MIRABASE_API_KEY_SEAL_KEYS=k1:[A-Za-z0-9+/]{43}=$' "$checkout/.self-host/engine.env" || fail "9: no key ring in engine.env"
before=$(cksum <"$checkout/.self-host/engine.env")
run upgrade-env
[ "$before" = "$(cksum <"$checkout/.self-host/engine.env")" ] || fail "9: a second upgrade-env changed engine.env"
printf 'MIRABASE_DEVELOPER_API=on\n' >"$checkout/.self-host/engine.env"
MIRABASE_KEY_REVEAL=off run upgrade-env
grep -Eq '^# MIRABASE_API_KEY_SEAL_KEYS=$' "$checkout/.self-host/engine.env" || fail "9: MIRABASE_KEY_REVEAL=off did not write the line commented out"
grep -Eq '^MIRABASE_API_KEY_SEAL_KEYS=' "$checkout/.self-host/engine.env" && fail "9: MIRABASE_KEY_REVEAL=off still wrote a key ring"

if [ "$failures" -ne 0 ]; then echo "$failures check(s) failed" >&2; exit 1; fi
echo "self-host.test.sh: all checks passed"
