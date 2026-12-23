#!/usr/bin/env bash
# Runs the one-machine stack (docker-compose.yml) and keeps what it reads in `.self-host/` (gitignored, mode 0700):
#
#   ./scripts/self-host.sh up            # all of it: init, start the stack, create the first tenant and save its root key
#   ./scripts/self-host.sh models        # choose an answer model and the other models, write them, check them live
#   ./scripts/self-host.sh doctor        # what is installed, running, configured and reachable (--deep: also a
#                                        # summary and a memory extraction by the configured model)
#   ./scripts/self-host.sh backup        # database, originals, vector index and .self-host/ into backup/<name>
#   ./scripts/self-host.sh restore DIR   # restore a backup without a confirmation prompt
#   ./scripts/self-host.sh reindex       # rebuild the vector index from the main database (after a lost or restored index)
#   ./scripts/self-host.sh init          # only write .self-host/: secrets, certificates, database roles (idempotent)
#   ./scripts/self-host.sh upgrade-env   # add the optional layers Mirabase Cloud runs to an engine.env written before
#                                        # they were defaults (`up` does this too); a line you set is never changed
#   ./scripts/self-host.sh rotate-certs  # a new certificate for the object store and the vector index
#   ./scripts/self-host.sh env           # print the files and the variables they set (values hidden)
#   eval "$(./scripts/self-host.sh client-env)"   # load MIRABASE_API_URL and the root key into this shell
#   ./scripts/self-host.sh console       # open the console in the browser (`mirabase web`, with the root key)
#   ./scripts/self-host.sh agent         # connect an agent: its own key, limited to one Space, kept in
#                                        # ~/.config/mirabase/; prints the MCP lines for the clients
#                                        # (--name NAME, --space SPACE, --read-only)
#
# `doctor`, `backup`, `restore`, `console` and `agent` take `--starter` to act on the starter (compose.quickstart.yml)
# instead. Every command also takes these two options (setup-models.sh reads the same project name and port):
#   -p, --project-name NAME   the Compose project, when the stack runs under another name than mirabase (the starter:
#                             mirabase-quickstart); as `docker compose -p NAME`, and COMPOSE_PROJECT_NAME in the shell
#                             or in .env works too. When no name is set and nothing runs under the default one,
#                             `doctor`, `models`, `reindex` and the starter's `agent` and `console` use the one
#                             Mirabase project that runs from this checkout (a starter from another directory: only
#                             `doctor`, `agent` and `console`). The starter's `agent` and `console` say which project,
#                             address and key they use. When several starters run and none is named, `doctor`, `agent`
#                             and `console` with --starter list them and ask for -p
#   --port PORT               the API port published on this machine, as MIRABASE_PORT in the shell or in .env; `agent`
#                             and `console` then use http://127.0.0.1:PORT
#
# `init` never overwrites an existing file: the secrets must stay the same for the life of the data. In particular
# MIRABASE_OBJECT_STORE_KEY_SECRET derives object names, so a new one would orphan every stored file. Model settings
# are at the end of `.self-host/engine.env`; `models` writes them, and docs/configuration.md explains each.
# The additions to an existing engine.env, by `up` and `upgrade-env`: optional layers the file does not name, and a
# key ring for showing API keys again (MIRABASE_API_KEY_SEAL_KEYS) when the file does not name it.
# The one file rewritten on every run is `.self-host/embed.env`: a copy of engine.env's two embedding settings.
#
# Settings read from `.env` at the repository root (Compose reads that file on every command, and so does this script):
# MIRABASE_PORT (the API, 4010) and MIRABASE_OBJECTS_PORT (the object store, 8333; before the first `init`);
# MIRABASE_DOMAIN and MIRABASE_OBJECTS_DOMAIN to serve both through the TLS proxy (before the first `init`);
# MIRABASE_IMAGE, the engine image (unset: the Compose file's default; docs/self-hosting.md, "The engine image").
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
DIR="$ROOT/.self-host"

say() { printf '\033[1m[self-host]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[self-host]\033[0m %s\n' "$*" >&2; exit 1; }
# shellcheck source=lib/docker-check.sh
. "$ROOT/scripts/lib/docker-check.sh"
# shellcheck source=lib/fetch-ports.sh
. "$ROOT/scripts/lib/fetch-ports.sh"

secret() {
  # secret [bytes]: hex from openssl, checked: a failing `openssl rand` must not leave an empty secret in a file.
  local bytes=${1:-24} value
  value=$(openssl rand -hex "$bytes") || die "openssl rand failed; no secret was written"
  [ "${#value}" -eq $((bytes * 2)) ] || die "openssl rand returned ${#value} characters instead of $((bytes * 2)); no secret was written"
  printf '%s' "$value"
}

from_dotenv() {
  # from_dotenv <name>: takes the variable from `.env` at the repository root, as Compose does, unless it is set already.
  local name=$1 value
  [ -z "${!name:-}" ] && [ -f "$ROOT/.env" ] || return 0
  value=$(sed -n "s/^[[:space:]]*${name}[[:space:]]*=[[:space:]]*//p" "$ROOT/.env" | tail -n 1)
  value=${value%\"}; value=${value#\"}; value=${value%\'}; value=${value#\'}
  [ -z "$value" ] || export "$name=$value"
}
dotenv_value() {
  # dotenv_value <name>: what `.env` at the repository root sets the variable to, whatever the shell says.
  [ -f "$ROOT/.env" ] || return 0
  sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" "$ROOT/.env" | tail -n 1 | tr -d "\"'\r"
}
# Where the API port comes from: a port exported in the shell wins over `.env`, as it does for Compose. `doctor` says so
# when the two differ, because the next `docker compose up` from a shell without the variable moves the API.
SHELL_PORT=${MIRABASE_PORT:-}
DOTENV_PORT=$(dotenv_value MIRABASE_PORT)
# The same for the Compose project, which names the volumes, the database's included. A name left in the shell by
# another stack (the starter's mirabase-quickstart, say) points this one at that stack's database, whose passwords
# differ: `migrate` then fails with 28P01. `up` and `doctor` say where the name comes from; -p sets PROJECT_FROM=flag.
SHELL_PROJECT=${COMPOSE_PROJECT_NAME:-}
DOTENV_PROJECT=$(dotenv_value COMPOSE_PROJECT_NAME)
PROJECT_FROM=""
for name in MIRABASE_PORT MIRABASE_OBJECTS_PORT MIRABASE_TENANT MIRABASE_IMAGE COMPOSE_PROJECT_NAME MIRABASE_DOMAIN \
  MIRABASE_OBJECTS_DOMAIN MIRABASE_EMBEDDING MIRABASE_CURL_IMAGE MIRABASE_EMBED_MODEL_URL; do from_dotenv "$name"; done
API_PORT=${MIRABASE_PORT:-4010}
OBJECTS_PORT=${MIRABASE_OBJECTS_PORT:-8333}
if [ -n "${MIRABASE_DOMAIN:-}" ]; then
  # The second name serves uploads and downloads of large files: signed URLs carry the host name in the signature.
  export MIRABASE_OBJECTS_DOMAIN="${MIRABASE_OBJECTS_DOMAIN:-objects.$MIRABASE_DOMAIN}"
fi

STACK=self-host
compose() {
  if [ "$STACK" = starter ]; then (cd "$ROOT" && docker compose -f compose.quickstart.yml "$@")
  elif [ -n "${MIRABASE_DOMAIN:-}" ]; then (cd "$ROOT" && docker compose --profile tls "$@")
  else (cd "$ROOT" && docker compose "$@"); fi
}

engine_image() {
  # The engine image the stack starts: MIRABASE_IMAGE, or the default on the image line of its Compose file.
  if [ -n "${MIRABASE_IMAGE:-}" ]; then echo "$MIRABASE_IMAGE"; return; fi
  local file=docker-compose.yml
  [ "$STACK" = starter ] && file=compose.quickstart.yml
  # shellcheck disable=SC2016  # a literal ${MIRABASE_IMAGE:-...} in the Compose file
  local image=""
  [ -f "$ROOT/$file" ] && image=$(sed -n 's/^ *image: \${MIRABASE_IMAGE:-\([^}]*\)}.*/\1/p' "$ROOT/$file" | head -n 1)
  echo "${image:-mirabase-engine:local}"
}

write_once() {
  # write_once <file>: writes standard input to the file unless it exists.
  local file=$1
  if [ -e "$file" ]; then cat >/dev/null; return; fi
  (umask 077 && cat >"$file")
  say "wrote ${file#"$ROOT"/}"
}

objects_key() {
  # The object store's signing key (SeaweedFS `jwt.filer_signing.key`) in .self-host/objects.env, unless the file
  # exists. The admin services on the S3 gateway's gRPC port, 18333 (identities and policies), then refuse every caller
  # without a token signed with it. Compose needs the file for every command on the stack, so `backup` and `restore`
  # also write it, for a stack set up before it. The key is assigned first: a failing `openssl rand` inside the
  # here-document would not stop the script, and would write an empty key.
  [ ! -e "$DIR/objects.env" ] || return 0
  local signing_key
  signing_key=$(secret 32)
  write_once "$DIR/objects.env" <<ENV
WEED_JWT_FILER_SIGNING_KEY=$signing_key
ENV
}

# ---- certificates -----------------------------------------------------------------------------------------------------
#
# The object store and the vector index serve TLS inside the Compose network, and the object store also on loopback for
# signed URLs. `.self-host/ca/` holds a private authority that can sign only the names below (name constraints) and is
# never mounted into a container; `.self-host/certs/` holds what containers read: the authority's certificate
# (`ca.crt`, what the engine and clients trust) and one server certificate with its key.
CERT_NAMES="DNS:objects,DNS:qdrant,DNS:localhost,IP:127.0.0.1"
CA_DAYS=1825
LEAF_DAYS=825

openssl_checked() {
  # Runs openssl and shows its error output when it fails (`set -e` alone would end the script without a word).
  local log
  log=$(mktemp)
  if ! openssl "$@" >"$log" 2>&1; then
    cat "$log" >&2; rm -f "$log"
    die "openssl $1 failed (above). This script needs OpenSSL 1.1.1 or later, or LibreSSL 3.1 or later ('openssl version')"
  fi
  rm -f "$log"
}

make_ca() {
  mkdir -p "$DIR/ca" "$DIR/certs"
  chmod 700 "$DIR/ca"
  cat >"$DIR/ca/ca.cnf" <<CNF
[req]
distinguished_name = dn
x509_extensions = v3_ca
prompt = no
[dn]
CN = mirabase-self-host-ca
[v3_ca]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
nameConstraints = critical,permitted;DNS:objects,permitted;DNS:qdrant,permitted;DNS:localhost,permitted;IP:127.0.0.1/255.255.255.255
CNF
  (umask 077 && openssl_checked req -x509 -nodes -newkey rsa:2048 -days "$CA_DAYS" -config "$DIR/ca/ca.cnf" \
    -keyout "$DIR/ca/ca.key" -out "$DIR/certs/ca.crt")
  chmod 600 "$DIR/ca/ca.key"
  chmod 644 "$DIR/certs/ca.crt"
  say "wrote .self-host/ca/ (a private authority limited to this stack's names; its key stays on this machine) and .self-host/certs/ca.crt"
}

make_leaf() {
  cat >"$DIR/ca/leaf.cnf" <<CNF
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = $CERT_NAMES
CNF
  (umask 077 && openssl_checked req -nodes -newkey rsa:2048 -subj "/CN=mirabase-self-host" \
    -keyout "$DIR/certs/private.key" -out "$DIR/ca/leaf.csr")
  openssl_checked x509 -req -in "$DIR/ca/leaf.csr" -CA "$DIR/certs/ca.crt" -CAkey "$DIR/ca/ca.key" -CAcreateserial \
    -days "$LEAF_DAYS" -sha256 -extfile "$DIR/ca/leaf.cnf" -out "$DIR/certs/public.crt"
  rm -f "$DIR/ca/leaf.csr"
  # The object store and the vector index run as root in their containers and read the server key through the mount;
  # nobody else on this machine needs it. The authority's key they never see.
  chmod 600 "$DIR/certs/private.key"
  chmod 644 "$DIR/certs/public.crt"
  say "wrote .self-host/certs/public.crt (server certificate, $LEAF_DAYS days; 'up' renews it in its last 30 days)"
}

certs() {
  if [ -f "$DIR/certs/public.crt" ] && [ ! -f "$DIR/certs/ca.crt" ]; then
    die ".self-host/certs/ is from an earlier version of this script (one self-signed certificate whose key the \
containers hold). Run './scripts/self-host.sh rotate-certs --authority' once: it replaces it with a private authority \
and a server certificate, and points the engine at the new file"
  fi
  if ! [ -f "$DIR/certs/ca.crt" ] || ! [ -f "$DIR/ca/ca.key" ]; then
    make_ca
    AUTHORITY_RENEWED=yes
  elif ! authority_valid_for 30; then
    # Not replaced here: every client that trusts ca.crt has to be given the new one.
    say "WARNING: the private authority (.self-host/certs/ca.crt) expires within 30 days, and its certificates with it. \
Run './scripts/self-host.sh rotate-certs --authority' and give clients the new ca.crt"
  fi
  if [ ! -f "$DIR/certs/public.crt" ] || ! openssl x509 -checkend $((30 * 86400)) -noout -in "$DIR/certs/public.crt" >/dev/null 2>&1; then
    make_leaf
    CERT_RENEWED=yes
  fi
}

authority_valid_for() {
  # authority_valid_for <days>: a server certificate is only as good as the authority that signed it.
  openssl x509 -checkend $(($1 * 86400)) -noout -in "$DIR/certs/ca.crt" >/dev/null 2>&1
}

cert_readers() {
  # cert_readers <authority renewed: yes|no>: the services to recreate. The object store and the vector index serve
  # the server certificate; the engine (NODE_EXTRA_CA_CERTS, read when the process starts) and the TLS proxy hold the
  # authority's certificate, and a container keeps the file it was started with.
  local services="objects qdrant"
  if [ "$1" = yes ]; then
    services="$services engine"
    [ -z "${MIRABASE_DOMAIN:-}" ] || services="$services proxy"
  fi
  echo "$services"
}

rotate_certs() {
  command -v openssl >/dev/null 2>&1 || die "openssl is required"
  [ -d "$DIR" ] || die "no .self-host/ yet; run './scripts/self-host.sh init' first"
  local authority=no
  if [ "${1:-}" = --authority ]; then
    authority=yes
    rm -f "$DIR/certs/public.crt" "$DIR/certs/private.key" "$DIR/certs/ca.crt" "$DIR/ca/ca.key" "$DIR/ca/ca.srl"
    make_ca
    # Engines configured by an earlier version of this script trusted the server certificate itself.
    if [ -f "$DIR/engine.env" ] && grep -q '^NODE_EXTRA_CA_CERTS=/certs/public.crt$' "$DIR/engine.env"; then
      sed -i.bak 's|^NODE_EXTRA_CA_CERTS=/certs/public.crt$|NODE_EXTRA_CA_CERTS=/certs/ca.crt|' "$DIR/engine.env" && rm -f "$DIR/engine.env.bak"
    fi
    say "clients that trusted the old certificate must now trust .self-host/certs/ca.crt"
  else
    [ -f "$DIR/ca/ca.key" ] || die "no authority key in .self-host/ca/; run 'rotate-certs --authority'"
    authority_valid_for 30 || die "the private authority expires within 30 days, so a new server certificate would \
not help. Run 'rotate-certs --authority' (clients must then trust the new .self-host/certs/ca.crt)"
  fi
  make_leaf
  local profile=""
  [ -z "${MIRABASE_DOMAIN:-}" ] || profile=" --profile tls"
  say "restart the services that read it: docker compose$profile up -d --force-recreate $(cert_readers "$authority") && docker compose$profile up -d --wait"
}

# ---- the optional layers ----------------------------------------------------------------------------------------------

# The optional layers Mirabase Cloud runs that need no model of their own. `init` writes them into a new engine.env.
CLOUD_LAYERS="MIRABASE_KNOWLEDGE_MAP MIRABASE_MEMORY_LINKING MIRABASE_MEMORY_PROFILE MIRABASE_EXPERIENCE MIRABASE_MEMORY_EVIDENCE MIRABASE_MEMORY_DREAMING"

cloud_layers() {
  # Appends each layer that engine.env does not name, as `on`, and says which. A line that names one is the operator's
  # and stays as it is, whatever its value, and so does one that is commented out. Running it again adds nothing.
  local file="$DIR/engine.env" name added=""
  [ -f "$file" ] || return 0
  for name in $CLOUD_LAYERS; do
    grep -Eq "^[[:space:]]*#?[[:space:]]*(export[[:space:]]+)?$name=" "$file" || added="$added $name"
  done
  [ -n "$added" ] || return 0
  {
    # A file whose last line has no line break: the first new line must not join it.
    [ -z "$(tail -c 1 "$file")" ] || echo
    echo
    echo "# Optional layers that Mirabase Cloud runs, added by scripts/self-host.sh. Set one to \`off\` to turn it off"
    echo "# (docs/configuration.md, \"Optional layers\")."
    for name in $added; do echo "$name=on"; done
  } >>"$file"
  chmod 600 "$file"
  say "added to .self-host/engine.env, as on Mirabase Cloud (set one to off to turn it off):"
  for name in $added; do echo "  $name=on"; done
}

key_reveal_ring() {
  # Appends a key ring that lets an administrator show an API key again (docs/mcp.md, "Show a key again") unless
  # engine.env names MIRABASE_API_KEY_SEAL_KEYS, set, empty or commented out: that line is the operator's. With
  # MIRABASE_KEY_REVEAL=off (in the shell or .env) the line is written commented out, so the feature stays off and later
  # runs add nothing. Keys issued before the ring existed cannot be shown again; rotating one gives one that can.
  local file="$DIR/engine.env" ring
  [ -f "$file" ] || return 0
  grep -Eq "^[[:space:]]*#?[[:space:]]*(export[[:space:]]+)?MIRABASE_API_KEY_SEAL_KEYS=" "$file" && return 0
  from_dotenv MIRABASE_KEY_REVEAL
  if [ "${MIRABASE_KEY_REVEAL:-on}" = off ]; then
    ring=""
  else
    ring=$(openssl rand -base64 32) || die "openssl rand failed; no key ring was written"
    [ "${#ring}" -eq 44 ] || die "openssl rand returned ${#ring} characters instead of 44; no key ring was written"
  fi
  {
    [ -z "$(tail -c 1 "$file")" ] || echo
    echo
    echo "# Seals each new API key so that an administrator can show it again (docs/mcp.md, \"Show a key again\"); added by"
    echo "# scripts/self-host.sh. A secret: whoever holds it and the database can read the keys. Comment it out, or leave it"
    echo "# empty, to show keys only once."
    if [ -n "$ring" ]; then echo "MIRABASE_API_KEY_SEAL_KEYS=k1:$ring"; else echo "# MIRABASE_API_KEY_SEAL_KEYS="; fi
  } >>"$file"
  chmod 600 "$file"
  if [ -n "$ring" ]; then say "added to .self-host/engine.env: a key ring for showing API keys again (MIRABASE_API_KEY_SEAL_KEYS)"; fi
}

upgrade_env() {
  [ -f "$DIR/engine.env" ] || die "no .self-host/engine.env yet; run './scripts/self-host.sh up' first"
  local before
  before=$(cksum <"$DIR/engine.env")
  cloud_layers
  key_reveal_ring
  if [ "$before" = "$(cksum <"$DIR/engine.env")" ]; then
    say "nothing to add: .self-host/engine.env names every optional layer and the key ring already"
  else
    say "apply it with: ./scripts/self-host.sh up"
  fi
}

# ---- init -------------------------------------------------------------------------------------------------------------

init() {
  command -v openssl >/dev/null 2>&1 || die "openssl is required"
  mkdir -p "$DIR/certs" "$DIR/initdb"
  chmod 700 "$DIR"
  certs
  # Also for files written by an earlier version of this script.
  chmod 600 "$DIR/certs/private.key"

  # Generated together, so the files agree with each other; kept in one place and reused on later runs.
  if [ ! -f "$DIR/secrets.env" ]; then
    local owner runtime s3 qdrant operator objects memory admin
    owner=$(secret); runtime=$(secret); s3=$(secret); qdrant=$(secret); operator=$(secret)
    objects=$(secret 32); memory=$(secret 32); admin=$(secret)
    (umask 077 && cat >"$DIR/secrets.env" <<ENV
OWNER_PASSWORD=$owner
RUNTIME_PASSWORD=$runtime
S3_ACCESS_KEY=mirabase
S3_SECRET_KEY=$s3
QDRANT_API_KEY=$qdrant
OPERATOR_KEY=$operator
OBJECT_KEY_SECRET=$objects
MEMORY_KEY_SECRET=$memory
ADMIN_PASSWORD=$admin
ENV
    )
    say "wrote .self-host/secrets.env"
  fi
  if ! grep -q '^ADMIN_PASSWORD=' "$DIR/secrets.env"; then
    local admin_password
    admin_password=$(secret)
    echo "ADMIN_PASSWORD=$admin_password" >>"$DIR/secrets.env"
  fi
  set -a; . "$DIR/secrets.env"; set +a
  local name value
  for name in OWNER_PASSWORD RUNTIME_PASSWORD S3_SECRET_KEY QDRANT_API_KEY OPERATOR_KEY OBJECT_KEY_SECRET MEMORY_KEY_SECRET ADMIN_PASSWORD; do
    value=${!name:-}
    [ "${#value}" -ge 32 ] || die ".self-host/secrets.env has no usable $name (an interrupted first run?). If no data \
was written yet, delete .self-host/ and run this again"
  done

  # The container's superuser is for administration only. Migrations and the tenant bootstrap run as mirabase_owner,
  # which owns the public schema but is no superuser, as a managed database would have it. The two role passwords are
  # in this file (0600, read by Compose on the host), not in the init script the container reads.
  write_once "$DIR/postgres.env" <<ENV
POSTGRES_USER=postgres
POSTGRES_PASSWORD=$ADMIN_PASSWORD
POSTGRES_DB=mirabase
MIRABASE_OWNER_PASSWORD=$OWNER_PASSWORD
MIRABASE_RUNTIME_PASSWORD=$RUNTIME_PASSWORD
ENV

  # Runs once, on an empty data directory, as the superuser. The engine refuses to serve as a superuser or a role
  # that bypasses row-level security; migrations run as the owner and grant the runtime role what it needs. pg_trgm is
  # created here in a schema of its own: created by the owner, its routines would belong to the superuser, and
  # migrations refuse a schema holding objects of another owner. No secret in it: the passwords come from postgres.env.
  if [ -e "$DIR/initdb/01-roles.sql" ]; then
    say "kept .self-host/initdb/01-roles.sql from an earlier init (it holds the role passwords: keep it private)"
  else
    write_once "$DIR/initdb/01-roles.sh" <<'SH'
#!/usr/bin/env bash
# Written by scripts/self-host.sh. Creates the owner and runtime roles; the passwords come from the environment.
set -euo pipefail
# psql reads them itself (\getenv): on its command line they would show in the container's process list.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv owner_password MIRABASE_OWNER_PASSWORD
\getenv runtime_password MIRABASE_RUNTIME_PASSWORD
CREATE ROLE mirabase_owner LOGIN PASSWORD :'owner_password' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE ROLE mirabase_runtime LOGIN PASSWORD :'runtime_password' NOSUPERUSER NOBYPASSRLS;
CREATE SCHEMA extensions;
CREATE EXTENSION pg_trgm SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO mirabase_owner, mirabase_runtime;
ALTER ROLE mirabase_owner SET search_path = public, extensions;
ALTER ROLE mirabase_runtime SET search_path = public, extensions;
GRANT CONNECT ON DATABASE mirabase TO mirabase_owner, mirabase_runtime;
ALTER SCHEMA public OWNER TO mirabase_owner;
SQL
SH
    # The container runs it as its own user: readable and executable, and it holds nothing secret.
    chmod 755 "$DIR/initdb/01-roles.sh"
  fi

  write_once "$DIR/qdrant.env" <<ENV
QDRANT__SERVICE__API_KEY=$QDRANT_API_KEY
ENV

  write_once "$DIR/s3.json" <<JSON
{
  "identities": [
    {
      "name": "mirabase",
      "credentials": [{ "accessKey": "$S3_ACCESS_KEY", "secretKey": "$S3_SECRET_KEY" }],
      "actions": ["Admin", "Read", "Write", "List", "Tagging"]
    }
  ]
}
JSON
  # Read by the object store, which runs as root in its container.
  chmod 600 "$DIR/s3.json"

  objects_key

  write_once "$DIR/bucket.env" <<ENV
S3_ACCESS_KEY=$S3_ACCESS_KEY
S3_SECRET_KEY=$S3_SECRET_KEY
S3_BUCKET=mirabase
ENV

  # The engine wants `sslmode` spelled out for a database that is not on loopback. Here PostgreSQL is reachable only on
  # the Compose network of this machine, so the connection is plain; for a database elsewhere use `sslmode=verify-full`.
  # Owner credentials: read only by the migrate and bootstrap commands, never by the long-running engine.
  write_once "$DIR/admin.env" <<ENV
MIRABASE_MIGRATION_DATABASE_URL=postgres://mirabase_owner:$OWNER_PASSWORD@postgres:5432/mirabase?sslmode=disable
MIRABASE_DEVELOPER_BOOTSTRAP_DATABASE_URL=postgres://mirabase_owner:$OWNER_PASSWORD@postgres:5432/mirabase?sslmode=disable
ENV

  # Where clients reach the API and the object store. With MIRABASE_DOMAIN both go through the TLS proxy; without it
  # the object store's port on this machine's loopback, with the authority in .self-host/certs/ca.crt.
  local public_lines="MIRABASE_OBJECT_STORE_PUBLIC_ENDPOINT=https://localhost:$OBJECTS_PORT"
  if [ -n "${MIRABASE_DOMAIN:-}" ]; then
    public_lines="MIRABASE_PUBLIC_BASE_URL=https://$MIRABASE_DOMAIN
MIRABASE_OBJECT_STORE_PUBLIC_ENDPOINT=https://$MIRABASE_OBJECTS_DOMAIN"
  fi
  local embedding_lines
  if [ "${MIRABASE_EMBEDDING:-local}" = hash ]; then
    embedding_lines="MIRABASE_EMBEDDING=hash"
  else
    embedding_lines="MIRABASE_EMBEDDING=local
MIRABASE_EMBED_URL=http://embeddings:8080/v1
MIRABASE_EMBED_MODEL=qwen3-embedding-0.6b
MIRABASE_EMBED_BATCH_LIMIT=8
MIRABASE_EMBED_MAX_INFLIGHT=2"
  fi

  write_once "$DIR/engine.env" <<ENV
# Written once by scripts/self-host.sh; yours to edit afterwards. Reference: docs/configuration.md
MIRABASE_DEVELOPER_API=on
# The operator secret that protects /metrics. NOT a client API key: /v2 and /mcp refuse it. Clients use the tenant's
# root key (.self-host/root-key.json; \`./scripts/self-host.sh client-env\`), which has the same variable name on their side.
MIRABASE_API_KEY=$OPERATOR_KEY
MIRABASE_DATABASE_URL=postgres://mirabase_runtime:$RUNTIME_PASSWORD@postgres:5432/mirabase?sslmode=disable
MIRABASE_JOB_NOTIFY_DATABASE_URL=postgres://mirabase_runtime:$RUNTIME_PASSWORD@postgres:5432/mirabase?sslmode=disable
MIRABASE_ACCOUNT_MEMORY_KEY_SECRET=$MEMORY_KEY_SECRET
MIRABASE_OBJECT_STORE_DRIVER=s3
MIRABASE_OBJECT_STORE_ENDPOINT=https://objects:8333
# Clients get upload and download URLs signed for the address below (and, with a domain, reach the API at
# MIRABASE_PUBLIC_BASE_URL). See docs/self-hosting.md, "Large files and signed URLs".
$public_lines
MIRABASE_OBJECT_STORE_REGION=us-east-1
MIRABASE_OBJECT_STORE_BUCKET=mirabase
MIRABASE_OBJECT_STORE_ACCESS_KEY_ID=$S3_ACCESS_KEY
MIRABASE_OBJECT_STORE_SECRET_ACCESS_KEY=$S3_SECRET_KEY
MIRABASE_OBJECT_STORE_FORCE_PATH_STYLE=true
MIRABASE_OBJECT_STORE_KEY_SECRET=$OBJECT_KEY_SECRET
MIRABASE_CAPTURE_ORIGIN_STORE=object
MIRABASE_SEARCH_PROJECTION_STORE=qdrant
MIRABASE_QDRANT_URL=https://qdrant:6333
MIRABASE_QDRANT_API_KEY=$QDRANT_API_KEY
MIRABASE_QDRANT_COLLECTION=mirabase
MIRABASE_QDRANT_CENTROID_COLLECTION=mirabase_centroid
MIRABASE_ORPHAN_UPLOAD_CLEANUP_INTERVAL_SECONDS=3600
MIRABASE_ORPHAN_UPLOAD_CLEANUP_BATCH_SIZE=100
MIRABASE_IDEMPOTENCY_SWEEP_BATCH_SIZE=100
MIRABASE_WORKERS=2
MIRABASE_DB_POOL_SIZE=16
# No storage or monthly-write quota on your own deployment; set a positive number to add one (docs/configuration.md).
MIRABASE_DEVELOPER_TENANT_STORAGE_BYTES=0
MIRABASE_DEVELOPER_SPACE_STORAGE_BYTES=0
MIRABASE_DEVELOPER_TENANT_WRITES_PER_MONTH=0
MIRABASE_DEVELOPER_SPACE_WRITES_PER_MONTH=0
NODE_EXTRA_CA_CERTS=/certs/ca.crt
# The summary and memory distillation start this many seconds after a write (see docs/configuration.md, "Models");
# a conversation's memories appear about half a minute after it is stored.
MIRABASE_AUTO_SUMMARIZE_DELAY_SECONDS=10
MIRABASE_AUTO_DISTILL_DELAY_SECONDS=30

# The optional layers Mirabase Cloud runs, on here too. None needs a model of its own: memory dreaming consolidates
# without a model call (its model-judged stage, MIRABASE_MEMORY_DREAM_D4, stays off), MIRABASE_MEMORY_EVIDENCE has the
# chat model, once you configure one, read a long conversation window by window, and the rest make no model call. Set
# one to \`off\` to turn it off (docs/configuration.md, "Optional layers"). One more layer calls the chat model and is
# added by \`./scripts/self-host.sh models\` once a model has passed its check: MIRABASE_KNOWLEDGE_TOPICS.
MIRABASE_KNOWLEDGE_MAP=on
MIRABASE_MEMORY_LINKING=on
MIRABASE_MEMORY_PROFILE=on
MIRABASE_EXPERIENCE=on
MIRABASE_MEMORY_EVIDENCE=on
MIRABASE_MEMORY_DREAMING=on

# With the knowledge map enabled, "shadow" extracts typed facts and "on" also serves entity cards in context.
MIRABASE_KNOWLEDGE_ONTOLOGY=off

# Models. \`./scripts/self-host.sh models\` writes this part and checks it live; docs/configuration.md explains it.
#
# Embeddings: the bundled model (the \`embeddings\` service: Qwen3-Embedding-0.6B on the CPU, 1024 dimensions), so
# search ranks by meaning with no key. MIRABASE_EMBEDDING=hash is the offline choice (ranks by shared words).
# Changing the embedder re-embeds everything in the background. A model of another size than 1024 also needs
# MIRABASE_EMBED_DIM and NEW vector collections: change MIRABASE_QDRANT_COLLECTION and
# MIRABASE_QDRANT_CENTROID_COLLECTION above to new names, or the engine refuses to start on the existing ones.
$embedding_lines
# No answer model yet: answers return 503 answer_not_configured, and no memories or summaries are made, until
# LLM_BASE_URL, LLM_MODEL and LLM_API_KEY are set here (then: docker compose up -d --wait).
ENV

  # The one-shot that fetches the bundled model runs as root with a route to the internet, so it gets a file of its
  # own with the two settings it reads, not engine.env with every secret. Rewritten from engine.env on every run.
  (umask 077 && { grep -E '^(MIRABASE_EMBEDDING|MIRABASE_EMBED_URL)=' "$DIR/engine.env" || true; } >"$DIR/embed.env")

  [ "${1:-}" = quiet ] && return
  cat <<OUT

Ready. Next:

  docker compose up -d --wait                                           # pulls the engine image the first time
  docker compose run --rm bootstrap --tenant my-org --key-name admin    # prints a root API key once
  curl -s http://127.0.0.1:$API_PORT/ready
OUT
}

# ---- prerequisites ----------------------------------------------------------------------------------------------------

# Compose 2.24 reads an optional env_file (the starter's `.env`); Docker Engine 20.10 knows `host-gateway`.
MIN_COMPOSE=$DOCKER_MIN_COMPOSE
MIN_ENGINE="20.10.0"

version_at_least() { docker_version_at_least "$@"; }

preflight() {
  # Not installed, not running, no permission on the socket, no Compose plugin: each has its own fix
  # (scripts/lib/docker-check.sh).
  docker_daemon_check || die "$DOCKER_ADVICE"
  docker_compose_check "$MIN_COMPOSE" || die "$DOCKER_ADVICE"
  command -v curl >/dev/null 2>&1 || die "curl is required"
}

port_free_or_ours() {
  # port_free_or_ours <port> <service> <variable>: fails when something other than this stack's <service> listens on
  # 127.0.0.1:<port>, before Compose stops halfway with "port is already allocated".
  local port=$1 service=$2 variable=$3 rc=0
  [ -z "$(compose ps -q "$service" 2>/dev/null)" ] || return 0
  curl -s --noproxy '*' -o /dev/null --max-time 2 "http://127.0.0.1:$port/" || rc=$?
  [ "$rc" -eq 7 ] && return 0   # 7: nothing listens there
  local who="" hint="put $variable=<free port> in .env at the repository root and run 'up' again"
  [ "$variable" = MIRABASE_PORT ] && who=" (the starter? 'docker compose -f compose.quickstart.yml down' stops it)"
  [ "$variable" = MIRABASE_OBJECTS_PORT ] && [ -f "$DIR/engine.env" ] && hint="$hint; also change the port in \
MIRABASE_OBJECT_STORE_PUBLIC_ENDPOINT in .self-host/engine.env"
  die "port $port on 127.0.0.1 is already in use$who. Stop what uses it, or $hint"
}

root_token() {
  sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$1" | head -n 1
}

api_status() {
  # api_status <path> <token>: the HTTP status of a GET with the key. The key goes to curl on standard input, not on
  # its command line, where other users of the machine could read it.
  printf 'header = "Authorization: Bearer %s"\n' "$2" \
    | curl -s --noproxy '*' -o /dev/null -w '%{http_code}' --max-time 10 --config - "http://127.0.0.1:$API_PORT$1" || true
}

models_table() {
  # models_table [--deep]. The engine checks its own models, from its own network: one embedding call and a short call
  # to each generation endpoint (--deep: also a summary and a memory extraction of a sample). Only its table is passed
  # on (it exits non-zero when a model fails); when the command itself could not run, one line says so instead of an
  # error text that would read like a result.
  local table
  table=$(compose exec -T engine node dist/ops/models-check-cli.js "$@" 2>/dev/null) || true
  if [ -n "$table" ]; then echo "$table"; else printf '%-14s%-9s%s\n' check failed "the model check did not run: 'docker compose exec engine node dist/ops/models-check-cli.js' shows why"; fi
}

# ---- up ---------------------------------------------------------------------------------------------------------------

up() {
  preflight
  cd "$ROOT"
  # Before `init`, which writes the object store's port into .self-host/engine.env.
  port_free_or_ours "$API_PORT" engine MIRABASE_PORT
  port_free_or_ours "$OBJECTS_PORT" objects MIRABASE_OBJECTS_PORT
  if fetch_blocked_port "$API_PORT"; then say "warning: $(fetch_blocked_port_advice "$API_PORT" MIRABASE_PORT)"; fi
  CERT_RENEWED=no AUTHORITY_RENEWED=no
  init quiet
  # An engine.env written before the optional layers were defaults gets the ones it does not name.
  cloud_layers
  key_reveal_ring
  local image
  image=$(engine_image)
  # An image built here records the commit it is built from, so that its banner and `doctor` tell it from a release
  # (a release says the same version number); Compose cannot read git.
  # Only for an image built here, and only when $ROOT is itself the top of a git checkout (a tarball or an install
  # copy inside some other repository must not record that repository's commit).
  if [ "$image" = mirabase-engine:local ] && [ -z "${MIRABASE_SOURCE_REVISION:-}" ] && command -v git >/dev/null 2>&1 \
    && [ "$(git -C "$ROOT" rev-parse --show-toplevel 2>/dev/null </dev/null)" = "$(cd "$ROOT" && pwd -P)" ]; then
    MIRABASE_SOURCE_REVISION=$(git -C "$ROOT" rev-parse HEAD 2>/dev/null </dev/null) || MIRABASE_SOURCE_REVISION=""
    export MIRABASE_SOURCE_REVISION
  fi
  if docker image inspect "$image" >/dev/null 2>&1; then
    say "starting the stack"
  elif [ "$image" = mirabase-engine:local ]; then
    say "starting the stack; first it builds the engine image from this checkout (once; about 6 to 15 minutes depending on the machine and the network; needs about 12 GB of free disk)"
  else
    say "starting the stack; the first start pulls the published engine image (about 600 MB to download: a minute on a fast connection, longer on a slow one)"
  fi
  if grep -q '^MIRABASE_EMBED_URL=http://embeddings:8080' "$DIR/engine.env" && [ -z "$(compose ps -q embeddings 2>/dev/null)" ]; then
    say "the first start also downloads the embedding model (610 MiB, once): 'docker compose logs -f embed-model' shows the progress"
  fi
  # A renewed certificate is read only when the services that hold it start.
  # shellcheck disable=SC2046  # a list of service names
  [ "$CERT_RENEWED" = no ] || [ -z "$(compose ps -q objects 2>/dev/null)" ] || compose up -d --force-recreate $(cert_readers "$AUTHORITY_RENEWED")
  if [ "$PROJECT_FROM" = shell ]; then
    say "Compose project '$(project)', from COMPOSE_PROJECT_NAME in this shell: its volumes are used ('unset COMPOSE_PROJECT_NAME' or -p NAME for another)"
  fi
  if ! compose up -d --wait; then
    migrate_password_refused && die "the stack did not start: $(project_password_hint)"
    die "the stack did not start. Read the lines above first (a build error, or a port \
that is already allocated); if the engine started but never became ready, 'docker compose logs migrate engine' says \
why, and './scripts/self-host.sh doctor' checks the rest, the network between the containers included"
  fi
  local keyfile="$DIR/root-key.json" tenant=${MIRABASE_TENANT:-my-org}
  if [ ! -s "$keyfile" ]; then
    say "creating tenant '$tenant' and its root API key"
    if ! (umask 077 && compose run --rm -T bootstrap --tenant "$tenant" --key-name admin >"$keyfile.tmp"); then
      rm -f "$keyfile.tmp"
      die "bootstrap failed. If the tenant was created earlier, use the root key printed then; it cannot be shown again"
    fi
    mv "$keyfile.tmp" "$keyfile"
    say "saved the root API key in .self-host/root-key.json (only you can read it; keep it with your backups)"
  fi
  # A key file left from a stack whose volumes were deleted (`down -v`) names a key the new database never issued.
  local status
  status=$(api_status /v2/whoami "$(root_token "$keyfile")")
  [ "$status" != "401" ] || die "the key in .self-host/root-key.json is not known to this database (were the volumes \
deleted with 'down -v'?). Move .self-host/root-key.json aside and run 'up' again to create a new tenant and key"
  write_client_env "$keyfile"
  local address="http://127.0.0.1:$API_PORT"
  [ -z "${MIRABASE_DOMAIN:-}" ] || address="$address, and at https://$MIRABASE_DOMAIN once DNS for it and for $MIRABASE_OBJECTS_DOMAIN points here"
  cat <<OUT

Mirabase is running at $address. Models:

$(models_table | sed 's/^/  /')

  off or failed? ./scripts/self-host.sh models   finds the provider keys in your shell or a local Ollama, writes the
  settings to .self-host/engine.env and checks them. By hand: add LLM_BASE_URL, LLM_MODEL and LLM_API_KEY there
  (docs/configuration.md, "Models"), then: docker compose up -d --wait

Load the address and the root key into your shell:

  eval "\$(./scripts/self-host.sh client-env)"

Every shell, service and agent that talks to this deployment needs MIRABASE_API_URL. Without it the SDKs and the CLI
send requests, and the key, to Mirabase Cloud (https://api.mirabase.io), which refuses the key with 401.

Give each agent its own, narrower key: docs/mcp.md, "Give the agent its own key".

Console: ./scripts/self-host.sh console
OUT
}

# ---- console ----------------------------------------------------------------------------------------------------------

console() {
  # The console of Mirabase Cloud for this deployment, in the browser: `mirabase web --open` serves it on 127.0.0.1:4011
  # with the address and the root key (from .self-host/client.env, or from the starter's engine with --starter). The key
  # goes to the CLI in its environment only: never on a command line, where other users of the machine could read it,
  # never printed, and never in the browser.
  if [ "$STACK" != starter ] && [ ! -s "$DIR/client.env" ]; then
    die "no root key yet; run './scripts/self-host.sh up' first"
  fi
  if ! command -v mirabase >/dev/null 2>&1; then
    cat >&2 <<'OUT'
The console is served by the mirabase CLI, which is not installed. Install it with one of:

  brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase
  npm install -g @mirabase/cli

Then run this again.
OUT
    exit 1
  fi
  load_root_key
  [ -n "${MIRABASE_API_URL:-}" ] && [ -n "${MIRABASE_API_KEY:-}" ] || die "no address or no key to read; run './scripts/self-host.sh up' again"
  export MIRABASE_API_URL MIRABASE_API_KEY
  announce_target
  say "opening the console for $MIRABASE_API_URL (this machine only; stop it with Ctrl-C)"
  exec mirabase web --open "$@"
}

write_client_env() {
  # write_client_env <root key file>: .self-host/client.env holds the address and the root key for clients on this
  # machine; `client-env` prints it as export lines. Rewritten on every `up`, so a changed MIRABASE_PORT or a key saved
  # into root-key.json after a rotation is picked up.
  local token
  token=$(root_token "$1")
  [ -n "$token" ] || die "no key token in ${1#"$ROOT"/}"
  (umask 077 && printf 'MIRABASE_API_URL=http://127.0.0.1:%s\nMIRABASE_API_KEY=%s\n' "$API_PORT" "$token" >"$DIR/client.env")
}

client_env() {
  [ -s "$DIR/client.env" ] || die "no .self-host/client.env yet; run './scripts/self-host.sh up' first"
  sed -e '/^$/d' -e "s/^\([A-Z_]*\)=\(.*\)$/export \1='\2'/" "$DIR/client.env"
}

print_env() {
  [ -d "$DIR" ] || die "no .self-host/ yet; run './scripts/self-host.sh init' first"
  for file in postgres.env qdrant.env objects.env bucket.env admin.env engine.env; do
    [ -f "$DIR/$file" ] || continue
    echo "# .self-host/$file"
    sed -E -e '/^#/d' -e '/^$/d' -e 's/=.*$/=…/' "$DIR/$file"
  done
}

# ---- console and agents -------------------------------------------------------------------------------------------

root_env() {
  # The export lines that load the address and the root key: from the starter's engine, or from .self-host/client.env.
  if [ "$STACK" = starter ]; then
    compose exec -T engine node dist/starter/main.js env 2>/dev/null </dev/null
  else
    client_env
  fi
}

load_root_key() {
  local lines
  lines=$(root_env) || lines=""
  case "$lines" in
    *MIRABASE_API_KEY=*) eval "$lines" ;;
    *) die "no root key to read: is the $([ "$STACK" = starter ] && echo starter || echo stack) running? \
'./scripts/self-host.sh doctor$([ "$STACK" = starter ] && echo " --starter")$OPTIONS_TEXT' says what is wrong" ;;
  esac
  # --port names the published port: it wins over the address the stack reports.
  [ -z "$PORT_ARG" ] || MIRABASE_API_URL="http://127.0.0.1:$PORT_ARG"
}

root_key_source() {
  # Where the root key of this run comes from, in words.
  if [ "$STACK" = starter ]; then echo "read from its engine"; else echo "from .self-host/root-key.json"; fi
}

announce_target() {
  # Says which stack a command that uses the root key connected to, and why, so that a wrong guess is seen at once.
  local why port_why=""
  if [ "$STACK" = starter ]; then
    case "$PROJECT_FROM" in
      flag) why="named with -p" ;;
      shell) why="from COMPOSE_PROJECT_NAME in this shell" ;;
      dotenv) why="from COMPOSE_PROJECT_NAME in .env" ;;
      running) why="the only Mirabase project running; nothing runs under the default name" ;;
      *) why="the default name; no other Mirabase project is running" ;;
    esac
    if [ "$PORT_FROM" = running ]; then port_why="the port that project publishes"
    elif [ -n "$PORT_ARG" ]; then port_why="--port"
    else port_why="the address the starter reports"; fi
    say "using the starter's Compose project '$(project)' ($why), at $MIRABASE_API_URL ($port_why); the root key is read from its engine. -p NAME for another"
  else
    say "using the stack of this checkout at $MIRABASE_API_URL, with the root key from .self-host/client.env (written by 'up')"
  fi
}

key_refused_die() {
  # The root key was answered with 401: names the server and where the key is from.
  local from="the root key in .self-host/client.env"
  [ "$STACK" != starter ] || from="the root key of the starter's Compose project '$(project)'"
  die "$from was refused by $MIRABASE_API_URL (HTTP 401): the key and that address belong to different stacks, or the \
database was recreated. Run './scripts/self-host.sh doctor$([ "$STACK" = starter ] && echo " --starter")$OPTIONS_TEXT' to see which \
key and port are used; name the stack with -p NAME (and its port with --port PORT) when several run"
}

CLI_INSTALL="'brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase' or 'npm install -g @mirabase/cli'"

api_json() {
  # api_json <method> <path> [body]: a request with the root key. Sets RESPONSE to the body and API_STATUS to the HTTP
  # status, and fails unless that is 2xx. The key goes to curl on standard input, not on its command line.
  local method=$1 path=$2 body=${3:-} out
  out=$(printf 'header = "Authorization: Bearer %s"\n' "$MIRABASE_API_KEY" \
    | curl -s --noproxy '*' -X "$method" ${body:+-H "Content-Type: application/json" -d "$body"} -w '\n%{http_code}' --max-time 30 \
      --config - "$MIRABASE_API_URL$path") || out=$'\n000'
  API_STATUS=${out##*$'\n'}
  RESPONSE=${out%$'\n'*}
  [ "${API_STATUS:0:1}" = 2 ]
}

json_field() { printf '%s' "$RESPONSE" | jq -er ".$1"; }

abandon_agent() {
  # abandon_agent <agent id> [key id]: after a later step failed, revoke the agent's key and take its capabilities away
  # with the root key, so nothing half made can act, and say what is left. An agent is never deleted; the console lists
  # it with no capabilities.
  local agent_id=$1 key_id=${2:-}
  if [ -n "$key_id" ]; then
    if api_json DELETE "/v2/api-keys/$key_id"; then
      say "revoked the key $key_id issued for it"
    else
      say "could not revoke the key $key_id (HTTP $API_STATUS): revoke it in the console (Keys)"
    fi
  fi
  if api_json PATCH "/v2/principals/$agent_id" '{"grant_capabilities": []}'; then
    say "the agent $agent_id is left with no capabilities; it cannot act"
  else
    say "could not clear the capabilities of the agent $agent_id (HTTP $API_STATUS): clear them in the console (Agents)"
  fi
}

agent() {
  # agent [--name NAME] [--space SPACE] [--read-only]: the recipe of docs/mcp.md, "Give the agent its own key", in one
  # command. An agent principal, a key limited to the Space, a membership; the key goes to a file only you can read and
  # is never printed.
  local name="coding-agent" space="default" access="write" i=0 arg
  while [ "$i" -lt "${#ARGS[@]}" ]; do
    arg=${ARGS[$i]}
    case "$arg" in
      --name) i=$((i + 1)); name=${ARGS[$i]:-} ;;
      --space) i=$((i + 1)); space=${ARGS[$i]:-} ;;
      --read-only) access="read" ;;
      *) die "usage: scripts/self-host.sh agent [--starter] [-p NAME] [--port PORT] [--name NAME] [--space SPACE] [--read-only]" ;;
    esac
    i=$((i + 1))
  done
  printf '%s' "$name" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' \
    || die "--name takes letters, digits, '.', '_' and '-' (at most 64), not '$name'"
  # The Space goes into URL paths unencoded: default, a Space id (col_...) or ext:NAME, in characters a path keeps as is.
  [ "${#space}" -le 260 ] && printf '%s' "$space" | grep -Eq '^(default|col_[A-Za-z0-9_-]+|ext:[A-Za-z0-9._-]+)$' \
    || die "--space takes default, a Space id (col_...) or ext:NAME with letters, digits, '.', '_' and '-', not '$space'"
  command -v jq >/dev/null 2>&1 || die "this command reads the API's answers with jq, which is not installed \
(macOS: 'brew install jq'; Debian and Ubuntu: 'sudo apt-get install jq')"
  local dir_cfg="$HOME/.config/mirabase" file
  file="$dir_cfg/agent.env"
  [ "$name" = coding-agent ] || file="$dir_cfg/agent-$name.env"
  [ ! -e "$file" ] || die "$file already exists: it holds the key of an agent connected before. Connect another \
agent with --name, or delete the file (and revoke its key in the console, Keys) to issue a new one"
  load_root_key
  announce_target

  local caps member access_text space_id agent_id token key_id
  if [ "$access" = read ]; then
    caps='["knowledge:read"]' member='{"role": "viewer"}' access_text="read only"
  else
    caps='["knowledge:read", "knowledge:write", "memory:confirm"]'
    member='{"role": "editor", "write_mode": "direct"}' access_text="read and write"
  fi
  # A Space of its own for a repository (`ext:<name>`) is created here with the root key: the agent's key cannot.
  case "$space" in
    ext:*)
      api_json PUT "/v2/spaces/$space" || {
        [ "$API_STATUS" != 401 ] || key_refused_die
        die "cannot create the Space $space (HTTP $API_STATUS)"
      } ;;
  esac
  if ! api_json GET "/v2/spaces/$space" || ! space_id=$(json_field id); then
    [ "$API_STATUS" != 401 ] || key_refused_die
    die "there is no Space named '$space' (HTTP $API_STATUS): create it in the console (Spaces), or name one of its own \
for a repository, such as ext:my-repo"
  fi
  if ! api_json POST /v2/principals '{"kind": "agent", "grant_capabilities": '"$caps"'}' || ! agent_id=$(json_field id); then
    die "creating the agent failed (HTTP $API_STATUS)"
  fi
  if ! api_json POST /v2/api-keys '{"actor_id": "'"$agent_id"'", "name": "'"$name"'", "grant_capabilities": '"$caps"', "allowed_space_ids": ["'"$space_id"'"]}' \
    || ! token=$(json_field token); then
    say "issuing the agent's key failed (HTTP $API_STATUS)"
    abandon_agent "$agent_id" "$(json_field id 2>/dev/null || true)"
    die "nothing was written; run this again"
  fi
  key_id=$(json_field id) || key_id=""
  if ! api_json PUT "/v2/spaces/$space_id/members/$agent_id" "$member"; then
    say "adding the agent to the Space failed (HTTP $API_STATUS)"
    abandon_agent "$agent_id" "$key_id"
    die "nothing was written; run this again"
  fi
  mkdir -p "$dir_cfg"
  (
    umask 077
    {
      printf "export MIRABASE_API_URL='%s'\n" "$MIRABASE_API_URL"
      printf "export AGENT_KEY='%s'\n" "$token"
      [ "$access" = write ] || printf 'export MIRABASE_CAPTURE=off\n'
    } >"$file"
  ) || die "cannot write $file"
  cat <<OUT

Connected the agent '$name' to the Space '$space' ($access_text). Its own key is in $file (readable only by you);
the console lists the agent, its Space and its key (Keys, Spaces).

Load the key in a new shell, then add the server to your client:

  . $file
  claude mcp add --transport http --scope user mirabase "\$MIRABASE_API_URL/mcp" --header "Authorization: Bearer \$AGENT_KEY"
  codex mcp add mirabase --url "\$MIRABASE_API_URL/mcp" --bearer-token-env-var AGENT_KEY
  npx @mirabase/mcp install --api-url "\$MIRABASE_API_URL" --key-env AGENT_KEY --tools full   # every client on this machine

The client lists Mirabase after it restarts. docs/mcp.md has the steps for other clients (Cursor needs its key under
a second name) and the official skills.
OUT
}

# ---- doctor -----------------------------------------------------------------------------------------------------------

DOCTOR_FAILED=0
ok() { printf '  \033[32mok\033[0m    %s\n' "$*"; }
warn() { printf '  \033[33mwarn\033[0m  %s\n' "$*"; }
bad() { printf '  \033[31mFAIL\033[0m  %s\n' "$*"; DOCTOR_FAILED=1; }

# human_kb <kibibytes>: "740 MiB" below a gibibyte, "12 GB" above (whole numbers; 0 GB hid a nearly full disk).
human_kb() { if [ "$1" -lt 1048576 ]; then echo "$(($1 / 1024)) MiB"; else echo "$(($1 / 1048576)) GB"; fi; }

# disk_checks: free space where the repository is and, when it is another file system on this host (Linux), where
# Docker keeps images and volumes (`docker info`'s DockerRootDir; Docker Desktop, OrbStack and Colima keep it in their
# virtual machine). The database and the model live there and PostgreSQL stops when that disk fills, so less than
# 1 GiB fails; less than the stack needs next (the first build, the first pull, or room for data) is a warning.
disk_checks() {
  local image need_kb need_text ok_note free_kb root_dir place seen=""
  image=$(engine_image)
  if docker image inspect "$image" >/dev/null 2>&1; then
    need_kb=4194304 ok_note="; the engine image is here"
    need_text="leave about 4 GB for the data, the embedding model (0.6 GB) and backups"
  elif [ "$image" != mirabase-engine:local ]; then
    need_kb=5242880 ok_note="; the first start pulls the published engine image"
    need_text="the first start pulls about 4 GB of images and the embedding model"
  else
    need_kb=12582912 ok_note=" for the first build (needs about 12 GB)"
    need_text="the first build needs about 12 GB"
  fi
  root_dir=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null </dev/null || true)
  for place in "$ROOT" "$root_dir"; do
    [ -n "$place" ] && [ -d "$place" ] || continue
    local line device
    line=$(df -Pk "$place" 2>/dev/null | awk 'NR==2 {print $1, $4}') || continue
    device=${line% *} free_kb=${line##* }
    case "$free_kb" in '' | *[!0-9]*) continue ;; esac
    case " $seen " in *" $device "*) continue ;; esac
    seen="$seen $device"
    local where="here"
    [ "$place" = "$ROOT" ] || where="in $place, where Docker keeps images and volumes"
    if [ "$free_kb" -lt 1048576 ]; then
      bad "$(human_kb "$free_kb") of disk free $where: PostgreSQL stops when the disk fills. Free some space ('docker system df' shows what Docker holds; 'docker image prune' removes unused images)"
    elif [ "$free_kb" -lt "$need_kb" ]; then
      warn "$(human_kb "$free_kb") of disk free $where; $need_text"
    else
      ok "$(human_kb "$free_kb") of disk free $where$ok_note"
    fi
  done
}

# GNU stat first: given BSD's `-f` it prints a description of the file system and then fails, which would leave two
# answers. BSD stat (macOS) refuses `-c` without printing anything.
mode_of() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1" 2>/dev/null; }

private_file() {
  # private_file <path under .self-host>: must not be readable by group or others.
  local file="$DIR/$1" mode
  [ -e "$file" ] || return 0
  mode=$(mode_of "$file")
  case "$mode" in *00) ok ".self-host/$1 is private (mode $mode)" ;; *) bad ".self-host/$1 has mode $mode: chmod go-rwx .self-host/$1" ;; esac
}

project_source() {
  # Which setting the Compose project of this run comes from; a warning when it is only in the shell.
  case "$PROJECT_FROM" in
    flag) ok "Compose project $(project) (-p)" ;;
    shell)
      if [ -n "$DOTENV_PROJECT" ] && [ "$DOTENV_PROJECT" != "$SHELL_PROJECT" ]; then
        warn "Compose project $(project), from COMPOSE_PROJECT_NAME exported in this shell; .env says $DOTENV_PROJECT. \
Its volumes, the database's included, are the ones used: 'unset COMPOSE_PROJECT_NAME' to use .env"
      elif [ -z "$DOTENV_PROJECT" ]; then
        warn "Compose project $(project), from COMPOSE_PROJECT_NAME exported in this shell (another stack may have left \
it there). Its volumes, the database's included, are the ones used: 'unset COMPOSE_PROJECT_NAME' for the default, \
or pass -p NAME"
      else ok "Compose project $(project) (COMPOSE_PROJECT_NAME in .env)"; fi
      ;;
    dotenv) ok "Compose project $(project) (COMPOSE_PROJECT_NAME in .env)" ;;
    running) ok "Compose project $(project) (the only Mirabase project running from this checkout; nothing runs under the default name, -p NAME for another)" ;;
    *) ok "Compose project $(project) (the default)" ;;
  esac
}

migrate_password_refused() {
  # Whether the last `migrate` was refused by the database with a wrong password (SQLSTATE 28P01).
  compose logs --no-color migrate 2>/dev/null | grep -Eq '28P01|password authentication failed'
}

project_password_hint() {
  local name
  name=$(project)
  printf '%s' "the database refused the migration's password (28P01). The stack runs as Compose project '$name'"
  case "$PROJECT_FROM" in
    shell) printf '%s' ", from COMPOSE_PROJECT_NAME in this shell: that project's database volume was made with other passwords. \
Run 'unset COMPOSE_PROJECT_NAME' (or pass -p with the project this checkout's stack uses) and run 'up' again" ;;
    *) printf '%s' ": its database volume was made with other passwords than .self-host/ holds (a .self-host/ from \
another setup, or a volume of another stack under this name). Restore the matching .self-host/, or pass -p with this \
stack's own project" ;;
  esac
}

port_source() {
  # Which setting the API port of this run comes from, and a warning when the shell and `.env` disagree.
  if [ -n "$SHELL_PORT" ] && [ -n "$DOTENV_PORT" ] && [ "$SHELL_PORT" != "$DOTENV_PORT" ]; then
    warn "checking port $API_PORT, from MIRABASE_PORT exported in this shell; .env says $DOTENV_PORT. The shell wins here and \
for Compose, but only in a shell that has it: 'unset MIRABASE_PORT' to use .env, or put $SHELL_PORT in .env"
  elif [ -n "$SHELL_PORT" ] && [ -z "$DOTENV_PORT" ]; then
    warn "checking port $API_PORT, from MIRABASE_PORT exported in this shell; .env does not set it, so a \
'docker compose up' from another shell moves the API back to 4010. Put MIRABASE_PORT=$SHELL_PORT in .env to keep it"
  elif [ -n "$DOTENV_PORT" ]; then ok "port $API_PORT (MIRABASE_PORT in .env)"
  elif [ "$PORT_FROM" = running ]; then ok "port $API_PORT (published by the running Compose project $(project))"
  else ok "port $API_PORT (the default; MIRABASE_PORT is not set)"; fi
}

doctor() {
  local running=no version free_kb mem_bytes service state health token status
  local logs="docker compose logs"
  [ "$STACK" != starter ] || logs="docker compose -f compose.quickstart.yml logs"
  echo "Prerequisites"
  if ! docker_daemon_check; then
    bad "$DOCKER_ADVICE"
    # The Compose plugin needs no daemon: report it too, so one run names everything to install.
    [ "$DOCKER_PROBLEM" = missing ] || docker_compose_check "$MIN_COMPOSE" || bad "$DOCKER_ADVICE"
    echo; echo "Fix the lines marked FAIL."; return 1
  fi
  version=$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo 0)
  if version_at_least "$version" "$MIN_ENGINE"; then ok "Docker Engine $version"; else bad "Docker Engine $version is older than $MIN_ENGINE (host.docker.internal needs it)"; fi
  if docker_compose_check "$MIN_COMPOSE"; then ok "Docker Compose $DOCKER_COMPOSE_VERSION"; else bad "$DOCKER_ADVICE"; fi
  ok "$(uname -s) $(uname -m)$(case "$(uname -m)" in (x86_64|amd64|arm64|aarch64) ;; (*) echo ' (not tested: the images are built for amd64 and arm64)' ;; esac)"
  for tool in curl $([ "$STACK" = starter ] || echo openssl); do
    if command -v "$tool" >/dev/null 2>&1; then ok "$tool is installed"; else bad "$tool is not installed"; fi
  done
  if command -v jq >/dev/null 2>&1; then ok "jq is installed (the documentation's examples use it; the scripts do not)"; else warn "jq is not installed: the scripts work without it, the examples in the documentation print JSON with it"; fi
  mem_bytes=$(docker info --format '{{.MemTotal}}' 2>/dev/null || echo 0)
  # The documentation asks for 6 GiB (Docker reports a little less than what it was given); 4 GiB is enough without
  # the bundled embedding model.
  if [ "$mem_bytes" -ge 5800000000 ]; then ok "Docker has $((mem_bytes / 1073741824)) GiB of memory"
  elif [ "$mem_bytes" -ge 3800000000 ]; then warn "Docker has $((mem_bytes / 1048576)) MiB of memory: enough with MIRABASE_EMBEDDING=hash or a hosted embedder; with the bundled embedding model give it 6 GiB (8 GiB when you upload Office files and PDFs in bulk)"
  else warn "Docker has $((mem_bytes / 1048576)) MiB of memory; 4 GiB is the minimum, 6 GiB with the bundled embedding model"; fi
  disk_checks

  if [ "$STACK" = self-host ]; then
    echo "Files"
    if [ ! -d "$DIR" ]; then warn "no .self-host/ yet: run './scripts/self-host.sh up'"; else
      case "$(mode_of "$DIR")" in 700) ok ".self-host/ is private" ;; *) bad ".self-host/ has mode $(mode_of "$DIR"): chmod 700 .self-host" ;; esac
      for file in root-key.json client.env secrets.env engine.env admin.env postgres.env bucket.env qdrant.env objects.env s3.json ca/ca.key certs/private.key; do private_file "$file"; done
      # The key is what makes the admin services on the S3 gateway's gRPC port refuse unsigned calls (`init`, objects.env).
      if grep -Eq '^WEED_JWT_FILER_SIGNING_KEY=[0-9a-f]{64}$' "$DIR/objects.env" 2>/dev/null; then ok "the object store has its signing key (.self-host/objects.env)"
      else bad "the object store has no signing key in .self-host/objects.env: move that file aside if it exists, run './scripts/self-host.sh up', then check again"; fi
      if [ -f "$DIR/certs/public.crt" ] && command -v openssl >/dev/null 2>&1; then
        if [ ! -f "$DIR/certs/ca.crt" ]; then bad "the certificate is from an earlier version of this script: ./scripts/self-host.sh rotate-certs --authority"
        elif ! authority_valid_for 30; then bad "the private authority expires within 30 days: ./scripts/self-host.sh rotate-certs --authority, then give clients the new .self-host/certs/ca.crt"
        elif openssl x509 -checkend $((30 * 86400)) -noout -in "$DIR/certs/public.crt" >/dev/null 2>&1; then ok "the server certificate is valid for more than 30 days"
        else warn "the server certificate expires within 30 days: './scripts/self-host.sh up' renews it"; fi
      fi
    fi
  fi

  echo "API port"
  port_source
  if fetch_blocked_port "$API_PORT"; then warn "$(fetch_blocked_port_advice "$API_PORT" MIRABASE_PORT)"; fi
  echo "Compose project"
  project_source

  echo "Services"
  if [ "$STACK" = self-host ] && [ ! -f "$DIR/engine.env" ]; then
    warn "the stack is not set up yet"
  else
    local code
    while read -r service state code health; do
      [ -n "$service" ] || continue
      running=yes
      case "$state/$health" in
        running/healthy|running/) ok "$service is running${health:+ and healthy}" ;;
        exited/*)
          case "$service/$code" in
            bucket/0|migrate/0|embed-model/0|bootstrap/0) ok "$service finished" ;;
            embed-model/*) bad "embed-model, the download of the embedding model, failed (exit $code): '$logs embed-model' says why. \
Starting again continues the partial file; a mirror of the file in MIRABASE_EMBED_MODEL_URL in .env, or MIRABASE_EMBEDDING=hash \
(no model, search by shared words), avoids the download (docs/troubleshooting.md)" ;;
            migrate/*) if migrate_password_refused; then bad "migrate failed (exit $code): $(project_password_hint)"
              else bad "migrate failed (exit $code): $logs migrate"; fi ;;
            bucket/*|bootstrap/*) bad "$service failed (exit $code): $logs $service" ;;
            *) bad "$service has exited (exit $code): $logs $service" ;;
          esac
          ;;
        created/*) warn "$service has not started: it waits for the services it depends on (above)" ;;
        *) bad "$service is $state ${health}: $logs $service" ;;
      esac
    done < <(compose ps -a --format '{{.Service}} {{.State}} {{.ExitCode}} {{.Health}}' 2>/dev/null)
    [ "$running" = yes ] || warn "nothing is running: start it with $([ "$STACK" = starter ] && echo "'docker compose -f compose.quickstart.yml up -d --wait'" || echo "'./scripts/self-host.sh up'")"
  fi
  # Also after an `up` that failed: its containers are there, and a blocked network is a common reason it failed.
  if [ "$running" = yes ]; then echo "Container network"; container_network; fi
  if [ "$running" = no ]; then
    for service in "$API_PORT:the API (MIRABASE_PORT)" "$OBJECTS_PORT:the object store (MIRABASE_OBJECTS_PORT)"; do
      [ "$STACK" = self-host ] || [ "${service%%:*}" = "$API_PORT" ] || continue
      status=0; curl -s --noproxy '*' -o /dev/null --max-time 2 "http://127.0.0.1:${service%%:*}/" || status=$?
      if [ "$status" -eq 7 ]; then ok "port ${service%%:*} is free for ${service#*:}"; else bad "port ${service%%:*} is in use; ${service#*:} needs it"; fi
    done
  else
    status=$(curl -s --noproxy '*' -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$API_PORT/ready" || true)
    if [ "$status" = 200 ]; then ok "http://127.0.0.1:$API_PORT/ready answers 200"; else bad "http://127.0.0.1:$API_PORT/ready answers ${status:-nothing}: $logs engine"; fi
    token=""
    if [ "$STACK" = starter ]; then
      token=$(compose exec -T engine node dist/starter/main.js env 2>/dev/null | sed -n "s/^export MIRABASE_API_KEY='\(.*\)'$/\1/p")
    elif [ -s "$DIR/root-key.json" ]; then token=$(root_token "$DIR/root-key.json"); fi
    if [ -n "$token" ]; then
      status=$(api_status /v2/whoami "$token")
      if [ "$status" = 200 ]; then ok "the root key of Compose project '$(project)' ($(root_key_source)) is accepted by port $API_PORT (GET /v2/whoami)"
      elif [ "$status" = 401 ]; then
        bad "GET /v2/whoami with the root key of Compose project '$(project)' ($(root_key_source)) answers 401: port $API_PORT refused \
that key. The key and the port belong to different stacks, or the database was recreated. Name the stack whose key it is with \
-p NAME, and its port with --port PORT"
      else bad "GET /v2/whoami with the root key of Compose project '$(project)' ($(root_key_source)) answers $status"; fi
    else warn "no root key found to check with (Compose project '$(project)')"; fi
    if [ "$DOCTOR_DEEP" = yes ]; then
      echo "Models (checked from the engine: one embedding call, a short call to each model, a summary and a memory extraction)"
    else
      echo "Models (checked from the engine: one embedding call, a short call to each model; --deep adds a summary and a memory extraction)"
    fi
    while IFS= read -r line; do
      # The second column is the status (ops/models-check.ts); a line that is no row of that table is not a pass.
      case "$(echo "$line" | awk '{print $2}')" in
        ok|on|standin|offline) ok "$line" ;;
        off|warn) warn "$line" ;;
        "") ;;
        *) bad "$line" ;;
      esac
    done < <(if [ "$DOCTOR_DEEP" = yes ]; then models_table --deep; else models_table; fi)
    echo "Console and agents"
    client_checks
  fi
  echo
  if [ "$DOCTOR_FAILED" -eq 0 ]; then echo "No failures."; else echo "Fix the lines marked FAIL."; return 1; fi
}

env_file_value() {
  # env_file_value <file> <name>: the last value a shell file sets for <name>, with or without `export` and quotes, as
  # `agent` writes it and as docs/mcp.md writes it by hand.
  sed -n -E "s/^[[:space:]]*(export[[:space:]]+)?$2=//p" "$1" | tail -n 1 | tr -d '\r' \
    | sed -E -e "s/^'(.*)'[[:space:]]*\$/\\1/" -e 's/^"(.*)"[[:space:]]*$/\1/' -e 's/[[:space:]]+$//'
}

agent_file_check() {
  # agent_file_check <file> <" --starter" or "">: the key an agent file holds is accepted by this server, and private.
  local file=$1 starter=$2 url key status
  url=$(env_file_value "$file" MIRABASE_API_URL)
  url=${url%/}
  key=$(env_file_value "$file" AGENT_KEY)
  if [ -z "$key" ]; then
    warn "$file holds no AGENT_KEY line: delete it and run './scripts/self-host.sh agent$starter'"
  elif [ "$url" != "http://127.0.0.1:$API_PORT" ]; then
    warn "$file is for ${url:-another server}, not http://127.0.0.1:$API_PORT: an agent started with it does not reach this one"
  else
    status=$(api_status /v2/whoami "$key")
    case "$status" in
      200) ok "the agent's key in $file is accepted" ;;
      401) bad "the agent's key in $file is refused (revoked, or issued by a database that was deleted): delete the file and run './scripts/self-host.sh agent$starter'" ;;
      *) warn "checking the agent's key in $file answered ${status:-nothing}" ;;
    esac
  fi
  [ "$(mode_of "$file")" = 600 ] || bad "$file has mode $(mode_of "$file"): chmod 600 $file"
}

client_checks() {
  # The console (`mirabase web`, from the CLI) and the agent's own key that `agent` and the installer keep.
  local starter="" cli file
  [ "$STACK" = starter ] && starter=" --starter"
  if cli=$(command -v mirabase 2>/dev/null); then
    ok "the mirabase CLI is installed ($cli): './scripts/self-host.sh console$starter' opens the console"
  else
    warn "the mirabase CLI is not installed; it serves the console: $CLI_INSTALL"
  fi
  local found=no
  for file in "$HOME/.config/mirabase/agent.env" "$HOME"/.config/mirabase/agent-*.env; do
    [ -f "$file" ] || continue
    found=yes
    agent_file_check "$file" "$starter"
  done
  [ "$found" = yes ] || warn "no agent is connected from this machine yet: './scripts/self-host.sh agent$starter' issues its own key, limited to one Space, and prints the MCP lines"
}

# ---- container network --------------------------------------------------------------------------------------------
#
# A host firewall can drop what containers send while the host itself is fine (scripts/lib/docker-check.sh, "container
# network"). curl runs in throwaway containers: on a new network, to the first source of the embedding model, and on
# the database's network, to postgres:5432. The verdict compares them with the same request from this machine.

# The image of the stack's one-shots (embed-model, bucket), so nothing new is downloaded. self-host-script.test.mjs
# checks that this default matches the Compose files.
CURL_IMAGE=${MIRABASE_CURL_IMAGE:-curlimages/curl:8.24.0@sha256:7e4453d5b75226300a567e6b7b865d8c0da503d1550bbf5cd57849d69c8d9d4c}

network_probe() {
  # network_probe <network> <url>: curl's exit code in a throwaway container on <network> (125 to 127: Docker's own).
  local rc=0
  docker run --rm --network "$1" --entrypoint curl "$CURL_IMAGE" -s -o /dev/null --connect-timeout 5 --max-time 10 "$2" \
    >/dev/null 2>&1 </dev/null || rc=$?
  echo "$rc"
}

detail() { printf '        %s\n' "$*"; }

firewall_details() {
  if [ "$(docker_platform)" = macos ]; then
    detail "Docker runs in a VM here: restart Docker Desktop, OrbStack or Colima; a VPN or a proxy on this Mac can also block it"
  else
    detail "check the FORWARD chain: sudo iptables -S FORWARD; sudo iptables-legacy -S FORWARD; sudo iptables-nft -S FORWARD"
    detail "(a policy of DROP in the table Docker does not write to, iptables-legacy next to nftables, drops container traffic)"
    detail "and the firewall: sudo firewall-cmd --get-active-zones (firewalld); sudo ufw status verbose (ufw)"
  fi
  detail "docs/troubleshooting.md, \"Containers cannot reach each other or the internet\", has the fixes"
}

container_network() {
  local url origin host_rc=0 out_rc=- inner_rc=- postgres net temp checked=""
  url=${MIRABASE_EMBED_MODEL_URL:-https://huggingface.co/}
  origin=$(printf '%s' "$url" | sed -E 's#^([A-Za-z]+://[^/]+).*#\1/#')
  curl -s -o /dev/null --connect-timeout 5 --max-time 10 "$origin" </dev/null || host_rc=$?
  temp="mirabase-doctor-$$"
  if docker network create "$temp" >/dev/null 2>&1 </dev/null; then
    out_rc=$(network_probe "$temp" "$origin")
    docker network rm "$temp" >/dev/null 2>&1 </dev/null || true
  fi
  postgres=$(compose ps -q postgres 2>/dev/null | head -n 1) || postgres=""
  if [ -n "$postgres" ]; then
    net=$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}' "$postgres" 2>/dev/null </dev/null | awk '{print $1}') || net=""
    [ -z "$net" ] || inner_rc=$(network_probe "$net" http://postgres:5432/)
  fi
  case "$(container_network_verdict "$host_rc" "$out_rc" "$inner_rc")" in
    ok)
      [ "$inner_rc" = - ] || checked="each other (postgres:5432)"
      [ "$out_rc" = - ] || [ "$(probe_outcome "$out_rc")" != reached ] || checked="${checked:+$checked and }the internet ($origin)"
      ok "containers reach $checked"
      ;;
    dropped-between-containers)
      bad "a container on the database's network ($net) got no answer from postgres:5432 within 5 seconds: traffic between containers is dropped, so the engine cannot reach its database (its log says 'timeout expired', Compose says 'engine is unhealthy')"
      firewall_details
      ;;
    refused-between-containers)
      bad "a container on the database's network ($net) was refused at postgres:5432 (curl exit $inner_rc): PostgreSQL is not listening ('docker compose logs postgres'), or a firewall rule rejects traffic between containers"
      firewall_details
      ;;
    dropped-outbound)
      bad "containers cannot reach $origin although this machine can (curl exit $out_rc): what containers send is dropped, so the embedding model download ('embed-model') fails"
      firewall_details
      if [ -n "${HTTPS_PROXY:-${https_proxy:-}}" ]; then detail "this shell uses a proxy (HTTPS_PROXY); containers get one only from 'proxies' in ~/.docker/config.json"; fi
      ;;
    container-dns)
      bad "containers cannot resolve the name in $origin although this machine can: set DNS servers Docker can reach ('dns' in /etc/docker/daemon.json), or allow container traffic as below"
      firewall_details
      ;;
    offline)
      warn "this machine cannot reach $origin either (curl exit $host_rc): the first start downloads the embedding model from there; put a mirror in MIRABASE_EMBED_MODEL_URL (docs/troubleshooting.md), or use MIRABASE_EMBEDDING=hash or a hosted embedder"
      ;;
    *)
      warn "the container network check did not run: Docker could not start $CURL_IMAGE"
      ;;
  esac
}

# ---- backup and restore -----------------------------------------------------------------------------------------------
#
# The volumes are copied while the stack is stopped, so the database, the originals and the vector index are from the
# same moment. The embedding model's volume is left out: it is downloaded again.

project() { if [ "$STACK" = starter ]; then echo "${COMPOSE_PROJECT_NAME:-mirabase-quickstart}"; else echo "${COMPOSE_PROJECT_NAME:-mirabase}"; fi; }
volumes() { if [ "$STACK" = starter ]; then echo "pgdata storage"; else echo "pgdata objects qdrant storage"; fi; }
# Mounts every data volume, so it is pinned by digest like the images of the stack.
HELPER_IMAGE=${MIRABASE_HELPER_IMAGE:-alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2}

backup() {
  preflight
  local name v dest owner
  name=$(project)
  for v in $(volumes); do docker volume inspect "${name}_$v" >/dev/null 2>&1 || die "volume ${name}_$v does not exist: nothing to back up"; done
  # A stack set up before the object store had a signing key: Compose cannot stop or start it without the file.
  [ "$STACK" = starter ] || objects_key
  dest="$ROOT/backup/$name-$(date -u +%Y%m%dT%H%M%SZ)"
  # Everything in the backup belongs to the user who ran this, not to root: under `sudo` it is that user (SUDO_UID), and
  # the helper container, which runs as root, hands its archives over before it exits.
  owner="$(id -u):$(id -g)"
  if [ "$(id -u)" = 0 ] && [ -n "${SUDO_UID:-}" ]; then owner="$SUDO_UID:${SUDO_GID:-$SUDO_UID}"; fi
  mkdir -p "$dest" && chmod 700 "$ROOT/backup" "$dest"
  chown "$owner" "$ROOT/backup" "$dest" 2>/dev/null || true
  say "stopping the stack while the volumes are copied"
  compose stop
  # Started again also when a copy fails.
  trap 'compose up -d --wait' EXIT
  for v in $(volumes); do
    docker run --rm -v "${name}_$v":/data:ro -v "$dest":/backup "$HELPER_IMAGE" \
      sh -c 'tar czf "/backup/$1.tgz" -C /data . && chown "$2" "/backup/$1.tgz"' sh "$v" "$owner"
    say "copied $v"
  done
  [ "$STACK" = starter ] || cp -a "$DIR" "$dest/self-host"
  touch "$dest/COMPLETE"
  chown -R "$owner" "$dest" 2>/dev/null || true
  say "backup complete: ${dest#"$ROOT"/} (it holds your secrets$([ "$STACK" = starter ] || echo " and the root key"): keep it private)"
}

# What a restore replaces is first copied, whole, into volumes named <volume>-before-restore. The empty volume
# <project>_before-restore-complete is created after the last copy: only with it are the copies known to be whole, and
# only then is anything in the live volumes deleted.
restore_marker() { echo "$(project)_before-restore-complete"; }

drop_restore_copies() {
  local name v
  name=$(project)
  docker volume rm "$(restore_marker)" >/dev/null 2>&1 || true
  for v in $(volumes); do docker volume rm "${name}_$v-before-restore" >/dev/null 2>&1 || true; done
}

restore() {
  preflight
  local src=${1:-} name v existing=no leftover=no
  [ -n "$src" ] || die "usage: scripts/self-host.sh restore <backup directory> | --discard-previous | --undo"
  name=$(project)
  if [ "$src" = --discard-previous ]; then
    drop_restore_copies
    say "removed the copies kept by the last restore"; return
  fi
  if [ "$src" = --undo ]; then
    docker volume inspect "$(restore_marker)" >/dev/null 2>&1 || die "no complete copy from a restore to go back to \
(a restore that stopped while it was still copying changed nothing: the data is as it was)"
    compose down
    for v in $(volumes); do
      docker run --rm -v "${name}_$v":/data -v "${name}_$v-before-restore":/from:ro "$HELPER_IMAGE" sh -c "find /data -mindepth 1 -delete && cp -a /from/. /data/" \
        || die "putting $v back failed (above); the copies are untouched: free some disk and run 'restore --undo' again"
    done
    compose up -d --wait
    say "the data from before the restore is back ('restore --discard-previous' removes the copies)"; return
  fi
  [ -f "$src/COMPLETE" ] || die "$src is not a complete backup (no COMPLETE file)"
  src=$(cd "$src" && pwd)
  for v in $(volumes); do
    tar -tzf "$src/$v.tgz" >/dev/null || die "$src/$v.tgz cannot be read to the end"
    if docker volume inspect "${name}_$v" >/dev/null 2>&1; then existing=yes; fi
    if docker volume inspect "${name}_$v-before-restore" >/dev/null 2>&1; then leftover=yes; fi
  done
  if docker volume inspect "$(restore_marker)" >/dev/null 2>&1; then
    die "the copies kept by an earlier restore (<volume>-before-restore) still exist. If that restore finished and you \
checked its result, 'restore --discard-previous' removes them; then run this again. If it failed or you want the data \
from before it, 'restore --undo' puts that data back first"
  elif [ "$leftover" = yes ]; then
    say "removing incomplete copies left by a restore that stopped before it changed anything"
    drop_restore_copies
  fi
  if [ "$STACK" = self-host ]; then
    if [ ! -e "$DIR" ]; then
      cp -a "$src/self-host" "$DIR"
      say "restored .self-host/ from the backup"
    elif ! cmp -s "$DIR/secrets.env" "$src/self-host/secrets.env"; then
      die ".self-host/ here has other secrets than the backup, so it could not read the restored data. Move it aside \
(mv .self-host .self-host.aside) and run this again: the backup's copy is restored with the data"
    elif ! cmp -s "$DIR/root-key.json" "$src/self-host/root-key.json" 2>/dev/null; then
      say "note: .self-host/root-key.json differs from the backup's; the restored database knows the keys it had then ($src/self-host/root-key.json)"
    fi
    objects_key
  fi
  if [ "$existing" = yes ]; then
    say "stopping the stack; the current data is kept in <volume>-before-restore until you run 'restore --discard-previous'"
    compose down
    # Every copy before the first deletion: a restore that fails halfway can then be undone as a whole.
    for v in $(volumes); do
      docker volume create "${name}_$v-before-restore" >/dev/null
      if ! docker run --rm -v "${name}_$v":/from:ro -v "${name}_$v-before-restore":/to "$HELPER_IMAGE" cp -a /from/. /to/; then
        drop_restore_copies
        die "copying $v aside failed (above; is the disk full?). Nothing was changed: the data is as it was. Start it again with: $([ "$STACK" = starter ] && echo "docker compose -f compose.quickstart.yml up -d --wait" || echo "./scripts/self-host.sh up")"
      fi
    done
    docker volume create "$(restore_marker)" >/dev/null
  else
    compose create >/dev/null   # creates the empty volumes without starting anything
  fi
  for v in $(volumes); do
    docker run --rm -v "${name}_$v":/data -v "$src":/backup:ro "$HELPER_IMAGE" sh -c "find /data -mindepth 1 -delete && tar xzf /backup/$v.tgz -C /data" \
      || die "restoring $v failed (above), so the volumes now hold a mix of old and new data. $([ "$existing" = yes ] \
        && echo "The data from before is whole in the kept copies: 'restore --undo' puts it back; do not run 'restore --discard-previous' before that" \
        || echo "There was no data here before: free some disk and run the restore again")"
    say "restored $v"
  done
  compose up -d --wait
  say "restored and started. Check it with 'doctor' and a file you know; then 'restore --discard-previous' removes the \
kept copies, and 'restore --undo' puts the previous data back"
}

# ---- rebuild the vector index ----------------------------------------------------------------------------------------
#
# The vector index holds only derived data: the main database knows every chunk and its vector version. `reindex` runs
# the engine's reconcile command (dist/ops/reconcile-projection-cli.js) in the running engine container: it compares
# the two and queues one repair job per missing, stale or extra point, for every tenant. The engine's workers then fill
# the index; search keeps working meanwhile and ranks by shared words where vectors are missing. Arguments go to the
# command: `--tenant <id>` (repeatable) instead of every tenant.

reindex() {
  [ "$STACK" = self-host ] || die "the starter keeps its vectors in the main database: there is no separate index to rebuild"
  [ -f "$DIR/engine.env" ] || die "the stack is not set up yet: run './scripts/self-host.sh up'"
  compose ps --status running --services 2>/dev/null | grep -qx engine || die "the engine is not running: start the stack with './scripts/self-host.sh up', then run this again"
  local args=("$@")
  [ ${#args[@]} -gt 0 ] || args=(--all)
  compose exec -T engine test -f dist/ops/reconcile-projection-cli.js \
    || die "this engine image has no reconcile command (dist/ops/reconcile-projection-cli.js): it comes with engine releases after 0.11.3; upgrade, then run this again"
  say "queueing repair jobs for the vector index (${args[*]})"
  compose exec -T engine node dist/ops/reconcile-projection-cli.js "${args[@]}" \
    || die "the reconcile command failed (above); fix the cause and run it again: it is safe to repeat"
  say "the workers now fill the index: GET /v2/queue shows the projection jobs left (docs/queue-operations.md)"
}

# ---- commands ---------------------------------------------------------------------------------------------------------

COMMAND=${1:-}
[ $# -eq 0 ] || shift
ARGS=()
DOCTOR_DEEP=no
PORT_ARG=""
OPTIONS_TEXT=""   # -p and --port as given, for the commands this script suggests
while [ $# -gt 0 ]; do
  case "$1" in
    --starter) STACK=starter; shift ;;
    -p|--project-name)
      [ -n "${2:-}" ] || die "$1 takes the Compose project's name"
      export COMPOSE_PROJECT_NAME=$2; PROJECT_FROM=flag; OPTIONS_TEXT="$OPTIONS_TEXT -p $2"; shift 2 ;;
    --port)
      case "${2:-}" in ''|*[!0-9]*) die "--port takes a port number, not '${2:-}'" ;; esac
      [ "$2" -ge 1 ] && [ "$2" -le 65535 ] || die "--port takes a port number from 1 to 65535, not '$2'"
      PORT_ARG=$2; export MIRABASE_PORT=$2; SHELL_PORT=$2; API_PORT=$2; OPTIONS_TEXT="$OPTIONS_TEXT --port $2"; shift 2 ;;
    *)
      if [ "$COMMAND" = doctor ] && [ "$1" = --deep ]; then DOCTOR_DEEP=yes
      else ARGS+=("$1"); fi
      shift ;;
  esac
done

if [ -z "$PROJECT_FROM" ]; then
  if [ -n "$SHELL_PROJECT" ]; then PROJECT_FROM=shell
  elif [ -n "$DOTENV_PROJECT" ]; then PROJECT_FROM=dotenv
  else PROJECT_FROM=default; fi
fi

# With no project named anywhere (-p, COMPOSE_PROJECT_NAME in the shell or in .env) and nothing running under the
# default name, the commands that act on a running stack use the one Mirabase project Docker reports as running, from
# this checkout. A starter started from another directory is used only by the commands that read from it (`doctor`,
# `agent`, `console`): `models` writes this checkout's settings and recreates the stack with this checkout's files, so
# for it such a starter stops the command with a -p hint. With several, nothing is chosen and the command says to pass -p.
PORT_FROM=""
running_project() {
  local file=docker-compose.yml found count port elsewhere all all_count default_up=no
  command -v docker >/dev/null 2>&1 || return 0
  [ "$STACK" = starter ] && file=compose.quickstart.yml
  # Every Mirabase project running, from any directory, the default one included: the starter's `agent`, `console` and
  # `doctor` take the root key of one stack and so must not guess between several.
  all=$(compose_running_projects "$file")
  if [ -n "$(compose ps -q engine 2>/dev/null </dev/null)" ]; then
    default_up=yes
    all=$(printf '%s\n%s\n' "$(project)" "$all" | sed '/^$/d' | sort -u)
  fi
  all_count=$(printf '%s' "$all" | grep -c . || true)
  if [ "$all_count" -gt 1 ]; then
    case "$COMMAND/$STACK" in
      agent/* | console/* | doctor/starter)
        die "$all_count Mirabase Compose projects run ($(printf '%s' "$all" | tr '\n' ' ' | sed 's/ $//; s/ /, /g')) and none is named, so \
the root key to use is not clear. Name one: scripts/self-host.sh $COMMAND$([ "$STACK" = starter ] && echo " --starter") -p NAME" ;;
    esac
  fi
  if [ "$default_up" = yes ]; then
    [ "$all_count" -le 1 ] || [ "$COMMAND" = doctor ] \
      || say "$all_count Mirabase Compose projects run ($(printf '%s' "$all" | tr '\n' ' ' | sed 's/ $//; s/ /, /g')); using '$(project)', the default name (-p NAME for another)"
    return 0
  fi
  found=$(compose_running_projects "$file" "$ROOT")
  if [ -z "$found" ] && [ "$STACK" = starter ]; then
    elsewhere=$(compose_running_projects "$file")
    if [ -n "$elsewhere" ] && [ "$COMMAND" = models ]; then
      die "nothing runs as Compose project '$(project)' from this checkout; a Mirabase starter started from another \
directory runs as $(printf '%s' "$elsewhere" | tr '\n' ' ' | sed 's/ $//; s/ /, /g'). 'models' writes this checkout's settings and \
restarts the stack with this checkout's files, so it does not pick that one: run it in the checkout that started it, \
or pass -p NAME"
    fi
    found=$elsewhere
  fi
  [ -n "$found" ] || return 0
  count=$(printf '%s\n' "$found" | wc -l | tr -d ' ')
  if [ "$count" -gt 1 ]; then
    say "nothing runs as Compose project '$(project)', and $count Mirabase projects do: $(printf '%s' "$found" | tr '\n' ' ' | sed 's/ $//; s/ /, /g'). Pass -p NAME to pick one"
    return 0
  fi
  export COMPOSE_PROJECT_NAME=$found
  PROJECT_FROM=running
  OPTIONS_TEXT="$OPTIONS_TEXT -p $found"
  # The port it publishes, unless one is named (--port, MIRABASE_PORT in the shell or in .env).
  if [ -z "$PORT_ARG" ] && [ -z "$SHELL_PORT" ] && [ -z "$DOTENV_PORT" ]; then
    port=$(compose_published_port "$found" 4010)
    if [ -n "$port" ] && [ "$port" != "$API_PORT" ]; then
      PORT_ARG=$port; export MIRABASE_PORT=$port; API_PORT=$port; PORT_FROM=running; OPTIONS_TEXT="$OPTIONS_TEXT --port $port"
    fi
  fi
  case "$COMMAND" in doctor | agent | console) ;; *)
    say "using Compose project '$found', the only Mirabase project running from this checkout$([ "$PORT_FROM" != running ] || echo " (API port $API_PORT)") (-p NAME for another)" ;;
  esac
}
# `agent` and `console` on the one-machine stack read .self-host/client.env and ask Compose nothing.
if [ "$PROJECT_FROM" = default ]; then
  case "$COMMAND/$STACK" in agent/starter|console/starter|doctor/*|models/*|reindex/self-host) running_project ;; esac
fi

case "$COMMAND" in
  up) up ;;
  init) init ;;
  models) exec "$ROOT/scripts/setup-models.sh" --stack "$STACK" ${ARGS[@]+"${ARGS[@]}"} ;;
  doctor) doctor ;;
  backup) backup ;;
  restore) restore ${ARGS[@]+"${ARGS[@]}"} ;;
  reindex) reindex ${ARGS[@]+"${ARGS[@]}"} ;;
  rotate-certs) rotate_certs ${ARGS[@]+"${ARGS[@]}"} ;;
  env) print_env ;;
  client-env) client_env ;;
  console) console ${ARGS[@]+"${ARGS[@]}"} ;;
  agent) agent ;;
  upgrade-env) upgrade_env ;;
  -h|--help|"") sed -n '2,44p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "usage: scripts/self-host.sh [up|console|agent|models|doctor|backup|restore|reindex|init|upgrade-env|rotate-certs|env|client-env]" ;;
esac
