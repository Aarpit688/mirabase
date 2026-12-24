#!/bin/sh
# Entry point of the all-in-one image (deploy/all-in-one/Dockerfile): PostgreSQL, the embedding model and the engine in
# one container, for trying Mirabase out with a single `docker run`. Not for production: there the database and the
# model run as their own services (compose.quickstart.yml, deploy/helm).
#
#   start.sh serve       (default) PostgreSQL, the embedding model and the engine on port 4010
#   start.sh mcp-stdio   the same engine, with the MCP server on standard input and output instead of a port, for MCP
#                        clients and directories that start a local process. Every log goes to standard error.
#   start.sh env         print `export MIRABASE_API_URL=… MIRABASE_API_KEY=…` for the running container
#
# Everything is kept under $MIRABASE_STORAGE_ROOT (/var/lib/mirabase, the image's volume): the database, the files,
# the model and the database passwords, which are generated on the first start.
#
# Started as root (the default), it runs PostgreSQL as `postgres` and everything else as `node`. Started as another
# user (`docker run --user 1000`, or a platform that never runs containers as root), every process runs as that user,
# which must be able to write $MIRABASE_STORAGE_ROOT; the image's volume belongs to `node` (1000).
set -eu

DATA=${MIRABASE_STORAGE_ROOT:-/var/lib/mirabase}
HERE=/opt/mirabase/all-in-one
PGROOT=$DATA/postgres
PGDATA=$PGROOT/data
STATE=$DATA/all-in-one
MODE=${1:-serve}

log() { echo "mirabase: $*" >&2; }

# run_as USER COMMAND…: as USER when started as root, else as the current user.
# exec_as USER COMMAND…: the same, replacing the calling (sub)shell. Background processes start as `( exec_as … ) &`,
# so that `$!` is the process itself and a TERM sent to it reaches it (a function run with `&` is a subshell of its own).
# mkdirs OWNER MODE DIR…: creates the folders, owned by OWNER when started as root.
if [ "$(id -u)" = 0 ]; then
  run_as() { u=$1; shift; su-exec "$u" "$@"; }
  exec_as() { u=$1; shift; exec su-exec "$u" "$@"; }
  mkdirs() { o=$1; m=$2; shift 2; install -d -o "$o" -g "$o" -m "$m" "$@"; }
else
  run_as() { shift; "$@"; }
  exec_as() { shift; exec "$@"; }
  mkdirs() { m=$2; shift 2; install -d -m "$m" "$@"; }
fi

# The starter prints this image's commands (docker exec … start.sh env) instead of the Compose quickstart's. Set before
# `env`, which runs in its own `docker exec` and does not see what the serving process exported.
export MIRABASE_STARTER_FORM=all-in-one

case "$MODE" in
  serve | mcp-stdio) ;;
  env)
    [ "$(id -u)" = 0 ] && exec su-exec node node /app/dist/starter/main.js env
    exec node /app/dist/starter/main.js env
    ;;
  *) log "unknown command \"$MODE\"; expected serve, mcp-stdio or env"; exit 2 ;;
esac

# 0711: the engine (node) owns the volume; PostgreSQL (postgres) may pass through it to its own folder only.
mkdirs node 0711 "$DATA"
mkdirs postgres 0700 "$PGROOT"
mkdirs root 0700 "$STATE"
# PostgreSQL's socket folder: the usual one as root, one in the volume otherwise (/run is root's).
if [ "$(id -u)" = 0 ]; then PGSOCKET=/run/postgresql; else PGSOCKET=$PGROOT/run; fi
mkdirs postgres 0755 "$PGSOCKET"
export PGHOST="$PGSOCKET"

# Database passwords: random, written once, readable only by the user that started the container.
if [ ! -s "$STATE/db.env" ]; then
  (
    umask 077
    echo "OWNER_PASSWORD=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    echo "RUNTIME_PASSWORD=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  ) > "$STATE/db.env"
  chmod 0600 "$STATE/db.env"
fi
# shellcheck disable=SC1091 # written above, on the first start
. "$STATE/db.env"

# wait_at_most SECONDS PID: waits for a child and returns its status; kills it when it has not exited by then. Without
# the limit one slow or frozen child would use up the time `docker stop` gives, and PostgreSQL would be killed.
wait_at_most() {
  ( sleep "$1"; kill -KILL "$2" 2> /dev/null ) &
  killer_pid=$!
  wait_status=0
  wait "$2" 2> /dev/null || wait_status=$?
  kill -TERM "$killer_pid" 2> /dev/null || true
  return "$wait_status"
}
# How long the engine may take after a TERM: its own drain time (the longer of the two settings) and 3 s to close. With
# the image's 2 s that is 5 s, half of what `docker stop` gives; the rest is PostgreSQL's. Jobs of an engine that was
# killed run again once their lease expires.
engine_limit() {
  limit=0
  # Unquoted, so that spaces around a value are dropped, as the engine drops them; expr, because $(( )) reads 08 as octal.
  # shellcheck disable=SC2086
  for seconds in ${MIRABASE_WORKER_DRAIN_SECONDS:-} ${MIRABASE_HTTP_DRAIN_SECONDS:-}; do
    case "$seconds" in *[!0-9]*) continue ;; esac
    [ "$seconds" -le "$limit" ] || limit=$seconds
  done
  # shellcheck disable=SC2003
  expr "$limit" + 3
}

# Stops what has started, in order: the engine (and waits for it, up to engine_limit), then PostgreSQL. The model server
# is told to stop just before PostgreSQL and waited for only after it: it holds nothing that a kill could damage. Every
# step tolerates failure: under `set -e` a nonzero `wait` (143 after TERM) or a `kill` of a process that already exited
# would otherwise end the script here and skip the clean PostgreSQL shutdown. A nonzero engine status other than the TERM
# it was just sent is kept in `status`.
engine_pid=""
ollama_pid=""
fetch_pid=""
pg_started=0
stopping=0
stop() {
  if [ -n "$fetch_pid" ]; then
    kill -TERM "$fetch_pid" 2> /dev/null || true
    wait "$fetch_pid" 2> /dev/null || true
    fetch_pid=""
  fi
  if [ -n "$engine_pid" ]; then
    kill -TERM "$engine_pid" 2> /dev/null || true
    engine_status=0
    wait_at_most "$(engine_limit)" "$engine_pid" || engine_status=$?
    engine_pid=""
    # During a TERM or INT the engine's own status says nothing about a failure (Ctrl-C under `docker run -it` also
    # reaches it directly and it may exit 130).
    if [ "$stopping" = 0 ]; then
      case "$engine_status" in 0 | 127 | 143) ;; *) status=${status:-$engine_status} ;; esac
    fi
  fi
  if [ -n "$ollama_pid" ]; then
    kill -TERM "$ollama_pid" 2> /dev/null || true
  fi
  if [ "$pg_started" = 1 ]; then
    run_as postgres pg_ctl -D "$PGDATA" -m fast -w stop > /dev/null 2>&1 || true
    pg_started=0
  fi
  if [ -n "$ollama_pid" ]; then
    wait_at_most 1 "$ollama_pid" || true
    ollama_pid=""
  fi
}
# A TERM or INT (docker stop, Ctrl-C) stops everything and exits with the status recorded so far, 0 if none. Any other
# exit (an error under `set -e`, an explicit `exit 1`) still stops PostgreSQL cleanly; `stop` is safe to run twice.
trap 'stopping=1; stop; exit "${status:-0}"' TERM INT
trap 'stop' EXIT

# PostgreSQL, on 127.0.0.1 only. The roles are the starter's (deploy/quickstart/initdb/01-roles.sh): the engine refuses
# to run as a superuser.
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  run_as postgres initdb -D "$PGDATA" -U postgres -E UTF8 --locale=C --auth-local=trust --auth-host=scram-sha-256 \
    > "$PGROOT/init.log" 2>&1 || { log "could not create the database:"; cat "$PGROOT/init.log" >&2; exit 1; }
fi
pg_started=1
run_as postgres pg_ctl -D "$PGDATA" -l "$PGROOT/postgres.log" -w -t 60 \
  -o "-c listen_addresses=127.0.0.1 -c port=5432 -c unix_socket_directories=$PGSOCKET" start > /dev/null \
  || { log "PostgreSQL did not start:"; tail -20 "$PGROOT/postgres.log" >&2; pg_started=0; exit 1; }
# The database and roles are set up once; $PGROOT/setup-done records that it finished. A volume without the marker (a
# first start that stopped partway, or one made before the marker existed) is inspected. The setup counts as complete
# when the last step of 01-roles.sh took effect; otherwise the database is made again, but only when PostgreSQL
# positively reports that it holds no tables. Any query that fails, or a database with tables, stops the start without
# touching anything.
pgq() { run_as postgres psql -X -U postgres -d "$1" -tAq -v ON_ERROR_STOP=1 -c "$2"; }
if [ ! -e "$PGROOT/setup-done" ]; then
  inspect_failed() { log "could not inspect the database in $PGDATA; not changing it"; exit 1; }
  have_db=$(pgq postgres "SELECT count(*) FROM pg_database WHERE datname = 'mirabase'") || inspect_failed
  case "$have_db" in 0 | 1) ;; *) inspect_failed ;; esac
  complete=0
  if [ "$have_db" = 1 ]; then
    complete=$(pgq mirabase "SELECT count(*) FROM pg_namespace n JOIN pg_roles o ON o.oid = n.nspowner
      WHERE n.nspname = 'public' AND o.rolname = 'mirabase_owner'
        AND EXISTS (SELECT FROM pg_roles WHERE rolname = 'mirabase_runtime')") || inspect_failed
    if [ "$complete" != 1 ]; then
      tables=$(pgq mirabase "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')") \
        || inspect_failed
      if [ "$tables" != 0 ]; then
        log "the database in $PGDATA holds tables but its setup looks incomplete; not changing it"
        exit 1
      fi
    fi
  fi
  if [ "$complete" != 1 ]; then
    run_as postgres psql -X -U postgres -d postgres -q -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" \
      -c "DROP DATABASE IF EXISTS mirabase" -c "DROP ROLE IF EXISTS mirabase_runtime" -c "DROP ROLE IF EXISTS mirabase_owner" > /dev/null
    run_as postgres createdb -U postgres mirabase
    run_as postgres env POSTGRES_USER=postgres POSTGRES_DB=mirabase \
      MIRABASE_OWNER_PASSWORD="$OWNER_PASSWORD" MIRABASE_RUNTIME_PASSWORD="$RUNTIME_PASSWORD" \
      sh "$HERE/01-roles.sh" > /dev/null
    log "created the database in $PGDATA"
  fi
  run_as postgres touch "$PGROOT/setup-done"
fi

DB="127.0.0.1:5432/mirabase?sslmode=disable"
export MIRABASE_DEVELOPER_API=on
export MIRABASE_DATABASE_URL="postgres://mirabase_runtime:$RUNTIME_PASSWORD@$DB"
export MIRABASE_JOB_NOTIFY_DATABASE_URL="$MIRABASE_DATABASE_URL"
export MIRABASE_MIGRATION_DATABASE_URL="postgres://mirabase_owner:$OWNER_PASSWORD@$DB"

# The quickstart's settings (compose.quickstart.yml, service `engine`); any of them can be overridden with `docker run -e`.
set_default() { eval "[ -n \"\${$1:-}\" ] || $1=\$2"; export "${1?}"; }
set_default MIRABASE_PORT 4010
set_default MIRABASE_PUBLIC_BASE_URL "http://127.0.0.1:$MIRABASE_PORT"
set_default MIRABASE_OBJECT_STORE_DRIVER local
set_default MIRABASE_OBJECT_STORE_LOCAL_DIR "$DATA/objects"
set_default MIRABASE_CAPTURE_ORIGIN_STORE object
set_default MIRABASE_SEARCH_PROJECTION_STORE pg
set_default MIRABASE_PG_DENSE_SEARCH on
set_default MIRABASE_EMBED_BATCH_LIMIT 8
set_default MIRABASE_EMBED_MAX_INFLIGHT 2
set_default MIRABASE_QUERY_EMBED_WAIT_MS 2500
set_default MIRABASE_ORPHAN_UPLOAD_CLEANUP_INTERVAL_SECONDS 3600
set_default MIRABASE_ORPHAN_UPLOAD_CLEANUP_BATCH_SIZE 100
set_default MIRABASE_IDEMPOTENCY_SWEEP_BATCH_SIZE 100
set_default MIRABASE_WORKERS 2
set_default MIRABASE_DB_POOL_SIZE 12
set_default MIRABASE_MEMORY_EVIDENCE on
set_default MIRABASE_KNOWLEDGE_MAP on
set_default MIRABASE_MEMORY_LINKING on
set_default MIRABASE_MEMORY_PROFILE on
set_default MIRABASE_EXPERIENCE on
set_default MIRABASE_MEMORY_DREAMING on
# `docker stop` kills the container when it has not exited within its timeout (10 s by default, 5 s on some Docker
# versions): exit 137, and PostgreSQL left to crash recovery. The engine's own default of 25 s for running jobs to finish
# after the TERM is longer than that. The jobs it hands back go on the queue without using up an attempt and run again at
# the next start; 2 s leaves the rest for closing the engine, the model server and PostgreSQL.
set_default MIRABASE_WORKER_DRAIN_SECONDS 2

# The embedding model. By default the image runs one itself (Ollama, on 127.0.0.1); MIRABASE_EMBED_URL or another
# MIRABASE_EMBEDDING uses yours instead, and `hash` uses none (word matches only, for checks and demos).
if [ "${MIRABASE_EMBEDDING:-local}" = local ] && [ -z "${MIRABASE_EMBED_URL:-}" ]; then
  . "$HERE/embeddings.sh"
  start_bundled_embeddings
fi

if [ "$MODE" = serve ]; then
  ( exec_as node node /app/dist/starter/main.js serve ) &
  engine_pid=$!
  "$HERE/notice.sh" &
  wait "$engine_pid" || status=$?
  engine_pid=""
  stop
  exit "${status:-0}"
fi

# mcp-stdio: the engine's own output goes to standard error, so that standard output carries MCP messages only.
( exec_as node node /app/dist/starter/main.js serve ) 1>&2 &
engine_pid=$!
i=0
until node -e "fetch('http://127.0.0.1:${MIRABASE_PORT:-4010}/ready', { signal: AbortSignal.timeout(2000) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"; do
  i=$((i + 1))
  if [ "$i" -ge 180 ] || ! kill -0 "$engine_pid" 2> /dev/null; then
    log "the engine did not become ready"
    stop
    exit 1
  fi
  sleep 1
done
# The bridge runs in the background so that a TERM reaches the trap while it runs (a foreground command would hold the
# trap until it returned). An asynchronous command's standard input is /dev/null before its own redirections apply, so
# the real one goes through descriptor 3.
exec 3<&0
( exec 0<&3 3<&-; exec_as node node "$HERE/mcp-stdio-bridge.mjs" ) &
bridge_pid=$!
exec 3<&-
wait "$bridge_pid" || status=$?
stop
exit "${status:-0}"
