#!/usr/bin/env bash
# Tries an all-in-one image (deploy/all-in-one/Dockerfile) the way the README runs it, and fails unless both modes work:
#
#   serve       `docker run`, then /health answers on 127.0.0.1 within the time limit, the key from `start.sh env`
#               writes a file, and search finds it
#   mcp-stdio   a second container answers an MCP `initialize` on standard output
#
# The embedding model is off (MIRABASE_EMBEDDING=hash): this checks the image, and the model's 610 MiB download
# depends on the network, not on Mirabase. So no release check runs the README's default command with the bundled
# Ollama model; docs/releasing.md (step 4) has it tried by hand before the README points at a new version. Each mode runs in a container of its own with an anonymous volume, removed
# at the end. Used by .github/workflows/release-image-all-in-one.yml on the built and on the published image:
#
#   deploy/all-in-one/smoke.sh <image> [seconds per mode, default 180]
set -euo pipefail

IMAGE=${1:?usage: deploy/all-in-one/smoke.sh <image> [seconds]}
LIMIT=${2:-180}
PORT=${MIRABASE_SMOKE_PORT:-4010}
NAME=mirabase-all-in-one-smoke-$$

cleanup() { docker rm -f -v "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

started=$(date +%s)
docker run -d --name "$NAME" -p "127.0.0.1:$PORT:4010" -e MIRABASE_EMBEDDING=hash "$IMAGE" >/dev/null
until curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; do
  if [ "$(( $(date +%s) - started ))" -ge "$LIMIT" ] || [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" != true ]; then
    echo "serve: /health did not answer on 127.0.0.1:$PORT within $LIMIT s" >&2
    docker logs --tail 80 "$NAME" >&2 || true
    exit 1
  fi
  sleep 2
done
echo "serve: /health answered after $(( $(date +%s) - started )) s"

# The key the README tells people to load. The URL it prints is the one inside the container: keep only the key. It
# is read as text, never run with eval: what the image under test prints must not run on the runner.
MIRABASE_API_KEY=$(docker exec "$NAME" /opt/mirabase/all-in-one/start.sh env 2>/dev/null \
  | sed -n 's/^\(export \)\{0,1\}MIRABASE_API_KEY=//p' | head -1 | tr -d "\"'") || true
test -n "${MIRABASE_API_KEY:-}" || { echo "serve: start.sh env printed no MIRABASE_API_KEY" >&2; exit 1; }
API="http://127.0.0.1:$PORT"
curl -fsS -X PUT "$API/v2/spaces/default/files?path=/notes/plan.md" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/markdown" \
  --data-binary 'We ship on Friday. Tina owns the launch.' >/dev/null
found=""
for _ in $(seq 1 30); do
  found=$(curl -fsS -X POST "$API/v2/retrieval/search" -H "Authorization: Bearer $MIRABASE_API_KEY" \
    -H "Content-Type: application/json" -d '{"query": "who owns the launch"}' | grep -o '"path":"/notes/plan.md"' | head -1 || true)
  [ -n "$found" ] && break
  sleep 2
done
[ -n "$found" ] || { echo "serve: search did not find /notes/plan.md" >&2; docker logs --tail 80 "$NAME" >&2 || true; exit 1; }
echo "serve: a written file is found by search"
# docker stop with Docker's documented default timeout of 10 s (given explicitly: some daemons use a shorter one), as the
# README runs it: start.sh stops the engine and PostgreSQL in order and
# exits 0 (137 here meant the shutdown was cut short and PostgreSQL ran crash recovery on the next start). Some files
# are written just before, so that the workers have jobs to hand back.
for n in 1 2 3 4 5 6 7 8; do
  curl -fsS -X PUT "$API/v2/spaces/default/files?path=/notes/stop-$n.md" \
    -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/markdown" --data-binary "Note $n before docker stop." >/dev/null
done
stop_started=$(date +%s)
docker stop -t 10 "$NAME" >/dev/null
code=$(docker inspect -f '{{.State.ExitCode}}' "$NAME")
[ "$code" = 0 ] || { echo "serve: docker stop -t 10 ended the container with status $code, expected 0" >&2; docker logs --tail 80 "$NAME" >&2 || true; exit 1; }
echo "serve: docker stop exits 0 after $(( $(date +%s) - stop_started )) s"
# The same with an engine that does not react to the stop signal (frozen here; on an overloaded machine it is only slow):
# start.sh must give up on it early enough for PostgreSQL to shut down cleanly.
docker start "$NAME" >/dev/null
started=$(date +%s)
until curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; do
  [ "$(( $(date +%s) - started ))" -lt "$LIMIT" ] || { echo "serve: /health did not answer after a restart" >&2; docker logs --tail 80 "$NAME" >&2 || true; exit 1; }
  sleep 2
done
# shellcheck disable=SC2016 # expanded by the shell in the container
docker exec "$NAME" sh -c 'for p in /proc/[0-9]*; do
  [ "$(tr "\\0" " " < "$p/cmdline" 2>/dev/null)" = "node /app/dist/starter/main.js serve " ] && kill -STOP "${p#/proc/}" && exit 0
done; exit 1' || { echo "serve: did not find the engine's process" >&2; exit 1; }
stop_started=$(date +%s)
docker stop -t 10 "$NAME" >/dev/null
code=$(docker inspect -f '{{.State.ExitCode}}' "$NAME")
last=$(docker cp "$NAME:/var/lib/mirabase/postgres/postgres.log" - | tar -xO | tail -1)
case "$code $last" in
  "0 "*"database system is shut down") ;;
  *) echo "serve: with a frozen engine, docker stop -t 10 ended with status $code and PostgreSQL's log with: $last" >&2; exit 1 ;;
esac
echo "serve: with a frozen engine, PostgreSQL still shuts down cleanly; docker stop took $(( $(date +%s) - stop_started )) s"
cleanup

# mcp-stdio: one `initialize` on standard input; standard input then closes, and the bridge exits after the reply.
started=$(date +%s)
reply=$(printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"mirabase-release-smoke","version":"0"}}}' \
  | timeout -k 15 "$LIMIT" docker run -i --rm --name "$NAME" -e MIRABASE_EMBEDDING=hash "$IMAGE" mcp-stdio 2>"${TMPDIR:-/tmp}/$NAME.log") || {
  code=$?
  if [ "$code" -eq 124 ] || [ "$code" -eq 137 ]; then
    echo "mcp-stdio: the container did not finish within $LIMIT s" >&2
  else
    echo "mcp-stdio: the container exited with status $code" >&2
  fi
  tail -80 "${TMPDIR:-/tmp}/$NAME.log" >&2 || true
  exit 1
}
if ! printf '%s\n' "$reply" | jq -e 'select(.id == 1) | .result.serverInfo.name | strings' >/dev/null 2>&1; then
  echo "mcp-stdio: no initialize result on standard output; it printed:" >&2
  printf '%s\n' "$reply" | head -c 2000 >&2
  tail -80 "${TMPDIR:-/tmp}/$NAME.log" >&2 || true
  exit 1
fi
rm -f "${TMPDIR:-/tmp}/$NAME.log"
echo "mcp-stdio: initialize answered after $(( $(date +%s) - started )) s"
