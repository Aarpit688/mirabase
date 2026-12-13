#!/usr/bin/env bash
# Sets up the models of a Mirabase deployment on this machine: finds what you already have, writes the settings, restarts
# the engine and checks each model with real calls. For the starter (compose.quickstart.yml; settings go to `.env`) and
# the one-machine stack (docker-compose.yml; settings go to `.self-host/engine.env`).
#
#   ./scripts/setup-models.sh                 # shows what it found and asks; with no terminal attached it wants --yes or --provider
#   ./scripts/setup-models.sh --yes           # no questions: the first provider found, with its preset
#   ./scripts/setup-models.sh --check         # change nothing; check what is configured now (add --deep for the
#                                             # summary and memory calls too)
#   ./scripts/setup-models.sh --provider deepseek --yes
#   ./scripts/setup-models.sh --provider ollama --llm-model qwen3:8b --embedding ollama --yes
#   ./scripts/setup-models.sh --provider lmstudio --llm-model qwen/qwen3-8b --yes
#   ./scripts/setup-models.sh --provider custom --llm-base-url https://llm.example/v1 --llm-model my-model --llm-api-key-env MY_KEY --yes
#   ./scripts/setup-models.sh --provider none      # no answer model: files, search and context packs only
#   ./scripts/setup-models.sh --provider stand-in  # the starter only: a stand-in that is NOT a language model (below)
#   ./scripts/setup-models.sh --list-presets  # the presets: id|key|other key|URL|protocol|model|settings|OCR|ASR|ASR model|verified
#
# No model is chosen for you. Until you choose one, files, versions, search and context packs work; answers return
# 503 answer_not_configured and no memories are extracted. Files stored before a model is connected are not lost to
# it: this script offers to extract their memories when it connects one.
#
# What it finds: a provider key in your shell (OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY or GOOGLE_API_KEY,
# DASHSCOPE_API_KEY, OPENROUTER_API_KEY, DEEPSEEK_API_KEY, GROQ_API_KEY, MISTRAL_API_KEY), an Ollama on this machine
# (127.0.0.1:11434, or OLLAMA_HOST) and an LM Studio server on this machine (127.0.0.1:1234). One key is enough: the same model answers, distils memories and writes summaries; where the
# provider can, it also reads text in images and scanned PDFs, and transcribes audio. Embeddings stay on the bundled
# local model unless you pass --embedding. That model runs on the CPU inside Docker (a few passages a second; on a Mac
# Docker cannot use the GPU), so a folder of a few hundred files takes tens of minutes to index. An embedding model in
# Ollama on this machine (--embedding ollama) or a provider's (--embedding openai, dashscope) is many times faster.
# The presets, with the settings each provider needs (such as less reasoning for summaries and memories), are in
# deploy/models/presets.json; docs/configuration.md, "Models", explains them. For a model server on this machine the
# script also writes how many requests it handles at once (LLM_MAX_INFLIGHT) and longer waits: docs/local-models.md.
#
# The stand-in (examples/stub-model) lets the whole loop run with no key and no model, for demos, examples and tests.
# It is NOT a language model: an answer is the best-matching sentence quoted back, and a memory is a sentence copied
# from the file. Do not import your own files on it.
#
# Options:
#   --stack starter|self-host   which deployment (default: the starter when it runs, else self-host when .self-host/ exists)
#   -p, --project-name NAME     the starter's Compose project, when it runs under another name than mirabase-quickstart
#                               (as `docker compose -p NAME`; COMPOSE_PROJECT_NAME in the shell or in .env works too)
#   --provider NAME             openai, anthropic, gemini, dashscope, openrouter, deepseek, groq, mistral, ollama, lmstudio,
#                               custom, none, stand-in
#   --llm-model NAME            instead of the preset's model (model names change; the check tells you)
#   --llm-base-url URL          the endpoint for `custom`; with a named provider, a gateway that speaks its protocol
#   --llm-protocol P            for `custom`: openai (default; any OpenAI-compatible API), anthropic or gemini
#   --llm-api-key-env VAR       the variable in your shell that holds the key (never pass a key as an argument)
#   --ocr auto|off              text in images through the provider's vision model (auto: when the provider has one)
#   --transcription auto|off    speech in audio and video (auto: when the provider has a transcription API)
#   --embedding bundled|hash|ollama|openai|dashscope   change the embedder; existing content is re-embedded in the background
#   --embedding-model NAME      for `--embedding ollama`: which of its embedding models (default: the first one it has)
#   --deep                      with --check: also a summary and a memory extraction (setup runs them after writing)
#   --no-restart                write the settings, do not restart or check
#   --no-rollback               keep the new settings even when a model fails its check (default: put the previous
#                               settings back and restart with them)
#   --yes                       ask nothing (without a terminal: required, unless --provider says what to write)
#
# Keys are copied from your shell into the settings file (mode 0600) and never printed. Each run replaces the model
# lines it wrote before (and any earlier lines setting the same variables); every other line stays.
#
# Nothing is written before the new models answer: with the engine running, the new settings are first checked from
# inside it (one embedding call and a short call to each model, with the settings passed to that one process only). A
# wrong key or model name stops there, with the settings file and the running engine untouched. After the write and
# the restart the full check runs; when it fails, the previous settings file is put back and the engine restarted with
# it (unless --no-rollback). The exit code is 0 only when every configured model passed.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
PRESETS="$ROOT/deploy/models/presets.json"
say() { printf '\033[1m[models]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[models]\033[0m %s\n' "$*" >&2; exit 1; }
# shellcheck source=lib/model-presets.sh
. "$ROOT/scripts/lib/model-presets.sh"
# shellcheck source=lib/docker-check.sh
. "$ROOT/scripts/lib/docker-check.sh"
# shellcheck source=lib/fetch-ports.sh
. "$ROOT/scripts/lib/fetch-ports.sh"
[ -f "$PRESETS" ] || die "missing $PRESETS (this checkout is incomplete)"

STACK="" PROVIDER="" LLM_MODEL_ARG="" LLM_BASE_ARG="" LLM_PROTOCOL_ARG="" KEY_ENV_ARG="" OCR=auto ASR=auto EMBEDDING="" EMBED_MODEL_ARG=""
RESTART=yes ASSUME_YES=no CHECK_ONLY=no DEEP=no ROLLBACK=yes
while [ $# -gt 0 ]; do
  case "$1" in
    --stack) STACK=${2:?}; shift 2 ;;
    -p|--project-name) export COMPOSE_PROJECT_NAME=${2:?}; shift 2 ;;
    --provider) PROVIDER=${2:?}; shift 2 ;;
    --llm-model) LLM_MODEL_ARG=${2:?}; shift 2 ;;
    --llm-base-url) LLM_BASE_ARG=${2:?}; shift 2 ;;
    --llm-protocol) LLM_PROTOCOL_ARG=${2:?}; shift 2 ;;
    --llm-api-key-env) KEY_ENV_ARG=${2:?}; shift 2 ;;
    --ocr) OCR=${2:?}; shift 2 ;;
    --transcription) ASR=${2:?}; shift 2 ;;
    --embedding) EMBEDDING=${2:?}; shift 2 ;;
    --embedding-model) EMBED_MODEL_ARG=${2:?}; shift 2 ;;
    --no-restart) RESTART=no; shift ;;
    --no-rollback) ROLLBACK=no; shift ;;
    --yes|-y) ASSUME_YES=yes; shift ;;
    --check) CHECK_ONLY=yes; shift ;;
    --deep) DEEP=yes; shift ;;
    --list-presets) preset_table "$PRESETS"; exit 0 ;;
    -h|--help) awk 'NR == 1 { next } !/^#/ { exit } { sub(/^# ?/, ""); print }' "$0"; exit 0 ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
done
if [ ! -t 0 ] && [ "$ASSUME_YES" = no ] && [ "$CHECK_ONLY" = no ]; then
  # Nobody to ask. Writing a key that happens to be in the environment and restarting the engine needs a decision.
  [ -n "$PROVIDER" ] || die "no terminal to ask on: pass --yes (takes the first provider found) or --provider NAME (see --help). Nothing was changed"
  ASSUME_YES=yes
fi
case "$LLM_PROTOCOL_ARG" in
  ""|openai|anthropic|gemini) ;;
  *) die "--llm-protocol must be openai, anthropic or gemini" ;;
esac
[ -z "$LLM_PROTOCOL_ARG" ] || [ "$PROVIDER" = custom ] || die "--llm-protocol goes with --provider custom (a named provider's protocol is in its preset)"

# Before anything asks Compose what runs: when this user cannot reach Docker (not installed, not running, no permission
# on its socket), `docker compose ps` prints nothing and the stack would look stopped.
docker_daemon_check || die "$DOCKER_ADVICE"
docker_compose_check || die "$DOCKER_ADVICE"

STARTER_ELSEWHERE=""
if [ -z "${COMPOSE_PROJECT_NAME:-}" ] && ! grep -Eq '^[[:space:]]*COMPOSE_PROJECT_NAME[[:space:]]*=[[:space:]]*[^[:space:]]' "$ROOT/.env" 2>/dev/null; then
  # No project named (-p, the shell, .env) and nothing running under the default name: the one Mirabase project that
  # runs from this checkout, as self-host.sh does. With several, -p decides. A starter started from another directory
  # is not used: this script writes this checkout's settings and restarts the stack with this checkout's files, which
  # would recreate that checkout's stack with them; when the starter is the stack to set up, it stops and asks for -p.
  running_stack_project() {
    local file=$1 name=$2 found
    [ -z "$(cd "$ROOT" && docker compose -f "$file" ps -q engine 2>/dev/null </dev/null)" ] || return 0
    found=$(compose_running_projects "$file" "$ROOT")
    [ -n "$found" ] || [ "$name" != starter ] || STARTER_ELSEWHERE=$(compose_running_projects "$file")
    [ -n "$found" ] || return 0
    if [ "$(printf '%s\n' "$found" | wc -l | tr -d ' ')" -gt 1 ]; then
      say "several Mirabase projects run: $(printf '%s' "$found" | tr '\n' ' ' | sed 's/ $//; s/ /, /g'). Pass -p NAME to pick one"
      return 0
    fi
    export COMPOSE_PROJECT_NAME=$found
    say "using Compose project '$found', the one Mirabase $name running (-p NAME for another)"
  }
  case "$STACK" in
    starter) running_stack_project compose.quickstart.yml starter ;;
    self-host) running_stack_project docker-compose.yml self-host ;;
    *) running_stack_project compose.quickstart.yml starter
       if [ -z "${COMPOSE_PROJECT_NAME:-}" ] && [ -f "$ROOT/.self-host/engine.env" ]; then
         running_stack_project docker-compose.yml self-host
         # Its engine would also answer the starter's check below, under the same project name.
         [ -z "${COMPOSE_PROJECT_NAME:-}" ] || STACK=self-host
       fi ;;
  esac
fi
if [ -z "$STACK" ]; then
  # A checkout can hold both: the one whose engine runs wins, then the one-machine stack if it was ever initialised.
  if [ -n "$(cd "$ROOT" && docker compose -f compose.quickstart.yml ps -q engine 2>/dev/null)" ]; then STACK=starter
  elif [ -f "$ROOT/.self-host/engine.env" ]; then STACK=self-host
  else STACK=starter; fi
fi
if [ "$STACK" = starter ] && [ -z "${COMPOSE_PROJECT_NAME:-}" ] && [ -n "$STARTER_ELSEWHERE" ]; then
  die "no starter runs from this checkout; one started from another directory runs as \
$(printf '%s' "$STARTER_ELSEWHERE" | tr '\n' ' ' | sed 's/ $//; s/ /, /g'). This script writes this checkout's settings and \
restarts the stack with this checkout's files, so it does not pick that one: run it in the checkout that started it, or \
pass -p NAME"
fi
case "$STACK" in
  starter) FILE="$ROOT/.env"; FILE_NAME=".env"; COMPOSE=(docker compose -f compose.quickstart.yml) ;;
  self-host)
    FILE="$ROOT/.self-host/engine.env"; FILE_NAME=".self-host/engine.env"; COMPOSE=(docker compose)
    [ -f "$FILE" ] || die "no .self-host/engine.env yet; run './scripts/self-host.sh up' first"
    ;;
  *) die "--stack must be starter or self-host" ;;
esac
compose() { (cd "$ROOT" && "${COMPOSE[@]}" "$@"); }

# The published API port: the shell's MIRABASE_PORT, else `.env` at the repository root (Compose reads both, in that
# order). Models are not affected by it, but this is where someone who just changed the port looks next.
API_PORT=${MIRABASE_PORT:-}
if [ -z "$API_PORT" ] && [ -f "$ROOT/.env" ]; then
  API_PORT=$(sed -n 's/^[[:space:]]*MIRABASE_PORT[[:space:]]*=[[:space:]]*//p' "$ROOT/.env" | tail -n 1 | tr -d "\"'\r")
fi
if [ -z "$API_PORT" ]; then
  # Neither sets it, but the running engine may publish another port (the stack was started with MIRABASE_PORT in
  # another shell): keep that one, so the restart below does not move the API back to 4010.
  RUNNING_ENGINE=$(compose ps -q engine 2>/dev/null </dev/null | head -n 1) || RUNNING_ENGINE=""
  if [ -n "$RUNNING_ENGINE" ]; then
    RUNNING_PORT=$(docker port "$RUNNING_ENGINE" 4010/tcp 2>/dev/null </dev/null | sed -n 's/.*:\([0-9][0-9]*\)$/\1/p' | head -n 1) || RUNNING_PORT=""
    if [ -n "$RUNNING_PORT" ] && [ "$RUNNING_PORT" != 4010 ]; then
      export MIRABASE_PORT=$RUNNING_PORT; API_PORT=$RUNNING_PORT
      say "keeping API port $RUNNING_PORT, which the running engine publishes (MIRABASE_PORT is not set in this shell or in .env)"
    fi
  fi
fi
if [ -n "$API_PORT" ] && fetch_blocked_port "$API_PORT"; then say "warning: $(fetch_blocked_port_advice "$API_PORT" MIRABASE_PORT)"; fi

engine_running() {
  # engine_running: 0 when the engine container runs. When Compose itself fails, says why instead of "not running".
  local out error
  if out=$(compose ps -q engine 2>/dev/null); then [ -n "$out" ]; return; fi
  error=$(compose ps -q engine 2>&1 >/dev/null | head -n 1) || true
  die "'${COMPOSE[*]} ps' failed: ${error:-no message}"
}

CHECK_LOG=""
trap '[ -z "$CHECK_LOG" ] || rm -f "$CHECK_LOG"' EXIT
check() {
  # check [--deep]. The output is kept to point at the likely cause of what failed.
  local deep=${1:-} rc=0
  engine_running || die "the engine is not running; start the stack first ($([ "$STACK" = starter ] && echo "docker compose -f compose.quickstart.yml up -d --wait" || echo "./scripts/self-host.sh up"))"
  if [ -n "$deep" ]; then
    say "checking from the engine: one embedding call, a short call to each model, then a summary and a memory \
extraction of a 6,000-character sample (up to a few minutes)"
  else
    say "checking from the engine (one embedding call, a short call to each model)"
  fi
  CHECK_LOG=$(mktemp "${TMPDIR:-/tmp}/mirabase-models.XXXXXX")
  compose exec -T engine node dist/ops/models-check-cli.js ${deep:+"$deep"} | tee "$CHECK_LOG" || rc=$?
  # A table without a failed row never excuses a failed command, and the reverse: a `failed` row is a failure even if
  # the command's status was lost on the way (an older engine image, a broken pipe).
  if [ "$rc" -eq 0 ] && grep -qE '^[a-z-]+[[:space:]]+failed([[:space:]]|$)' "$CHECK_LOG"; then rc=1; fi
  if [ "$rc" -ne 0 ]; then
    echo
    check_advice
  fi
  if grep -qE 'output cap|empty completion|reasons before answering|extraction malformed' "$CHECK_LOG"; then
    say "the model spends its output on reasoning: docs/configuration.md, \"Reasoning models\", has the settings that \
turn it down for summaries and memories"
  fi
  return "$rc"
}
check_advice() {
  # What a failed row usually means, from the output kept in $CHECK_LOG.
  say "a model failed its check. The reason is on its line: a wrong model name or key shows as the provider's status \
(401, 404), and unsupported_parameter names the setting the model refuses. Run this again with --llm-model or after \
fixing the key; '${COMPOSE[*]} logs engine' has the details"
  # One grep: under pipefail, `grep … | grep -q` can fail when -q exits early and the first grep gets SIGPIPE.
  if grep -qiE 'dashscope.*status 401|status 401.*dashscope' "$CHECK_LOG"; then
    say "a 401 from DashScope usually means a key from the mainland-China (Beijing) region: the dashscope preset \
calls the Singapore region only. docs/configuration.md, \"DashScope keys from mainland China\", has the setup for such a key"
  fi
}
if [ "$CHECK_ONLY" = yes ]; then
  if [ "$DEEP" = yes ]; then check --deep; else check; fi
  exit $?
fi

# ---- providers --------------------------------------------------------------------------------------------------------

PROVIDERS=$(preset_lines "$PRESETS" | while IFS= read -r line; do preset_field "$line" id; echo; done | paste -sd' ' -)
CHECKED_AT=$(preset_checked_at "$PRESETS")
preset() {
  # preset <id> <field>: one field of a provider's preset.
  local line
  line=$(preset_line "$PRESETS" "$1") || return 1
  preset_field "$line" "$2"
}

key_env_of() {
  # The variable that holds this provider's key in the caller's shell, if any is set.
  local name
  name=$(preset "$1" key_env)
  if [ -z "${!name:-}" ]; then name=$(preset "$1" alt_key_env); fi
  [ -n "$name" ] && [ -n "${!name:-}" ] && echo "$name"
}

# Ollama listens on 127.0.0.1 unless OLLAMA_HOST says otherwise; on Linux the containers reach it only on another
# address (docs/self-hosting.md, "Model servers on this machine"), so that one is asked too.
OLLAMA_MODELS="" OLLAMA_ALL="" OLLAMA_EMBED_MODELS="" OLLAMA_AT=""
ollama_addresses() {
  echo "127.0.0.1:11434"
  local host=${OLLAMA_HOST:-}
  host=${host#http://}; host=${host%/}
  case "$host" in ""|0.0.0.0*|127.0.0.1*|localhost*|*//*) ;; *:*) echo "$host" ;; *) echo "$host:11434" ;; esac
}
ollama_names() { echo "$OLLAMA_MODELS" | cut -d' ' -f2-; }
# ollama_resolve <name> <names, one per line>: the name as Ollama lists it. A name without a tag means ':latest', as it
# does for 'ollama run' ('qwen2.5' is 'qwen2.5:latest'); a registry port ('host:5000/model') is not a tag.
ollama_resolve() {
  if printf '%s\n' "$2" | grep -Fqx -- "$1"; then echo "$1"; return 0; fi
  case "${1##*/}" in *:*) return 1 ;; esac
  printf '%s\n' "$2" | grep -Fqx -- "$1:latest" || return 1
  echo "$1:latest"
}
ollama_list() {
  echo "$OLLAMA_MODELS" | awk '{ name = $0; sub(/^[0-9]+ /, "", name)
    if ($1 >= 1000) printf "%s (%.1fB) ", name, $1 / 1000; else if ($1 > 0) printf "%s (%dM) ", name, $1; else printf "%s ", name }'
}
if command -v curl >/dev/null 2>&1; then
  for address in $(ollama_addresses); do
    tags=$(curl -s --max-time 2 "http://$address/api/tags" 2>/dev/null || true)
    OLLAMA_MODELS=$(ollama_chat_models "$tags")
    # Every model by name, and the ones that embed: `--embedding ollama` uses one of those.
    OLLAMA_ALL=$(printf '%s' "$tags" | tr ',' '\n' | sed -n 's/.*"name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' || true)
    OLLAMA_EMBED_MODELS=$(echo "$OLLAMA_ALL" | grep -iE 'embed|bge-|minilm|e5-' || true)
    if [ -n "$OLLAMA_ALL" ]; then OLLAMA_AT=$address; break; fi
  done
fi

# LM Studio's server (Developer, Start server; or `lms server start`) listens on port 1234.
LMSTUDIO_MODELS="" LMSTUDIO_AT="127.0.0.1:1234"
if command -v curl >/dev/null 2>&1; then
  LMSTUDIO_MODELS=$(lmstudio_chat_models "$(curl -s --max-time 2 "http://$LMSTUDIO_AT/v1/models" 2>/dev/null || true)")
fi
lmstudio_list() { echo "$LMSTUDIO_MODELS" | tr '\n' ' '; }
# lmstudio_chat <json body>: one chat completion, not streamed.
lmstudio_chat() {
  curl -s --max-time "${2:-600}" -H 'Content-Type: application/json' --data-binary "$1" "http://$LMSTUDIO_AT/v1/chat/completions" || true
}
# The same question as for Ollama, asked through the OpenAI-compatible API: LM Studio loads a model with 4,096 tokens
# of context unless told otherwise, and a memory extraction needs more.
lmstudio_context_check() {
  local model=$1 reply counted error
  say "checking LM Studio's context size with one prompt of about 6,000 tokens (loading $model can take a few minutes)"
  reply=$({
    printf '{"model": "%s", "stream": false, "max_tokens": 1, "messages": [{"role": "user", "content": "%s' "$model" "$RANDOM$RANDOM"
    for _ in $(seq 1 450); do printf ' the quick brown fox jumps over the lazy dog near the river bank.'; done
    printf '"}]}'
  } | curl -s --max-time 600 -H 'Content-Type: application/json' --data-binary @- "http://$LMSTUDIO_AT/v1/chat/completions" || true)
  counted=$(printf '%s' "$reply" | sed -nE 's/.*"prompt_tokens":[[:space:]]*([0-9]+).*/\1/p')
  error=$(printf '%s' "$reply" | sed -nE 's/.*"message":[[:space:]]*"([^"]{0,200}).*/\1/p')
  [ -n "$error" ] || error=$(printf '%s' "$reply" | sed -nE 's/.*"error":[[:space:]]*"([^"]{0,200}).*/\1/p')
  if [ -n "$counted" ] && [ "$counted" -ge 5000 ]; then
    say "LM Studio kept the whole prompt ($counted tokens)"
    return 0
  fi
  case "$counted:$error" in
    :) die "LM Studio did not answer the context check within 10 minutes. Nothing was changed" ;;
    :*[Cc]ontext*|:*[Ll]ength*|[0-9]*) ;;
    *) die "LM Studio refused the context check: $error. Nothing was changed" ;;
  esac
  die "LM Studio kept only ${counted:-part} of the prompt's ~6,000 tokens: the model is loaded with a context too small \
for a memory extraction. Load it with a context of 16384 tokens or more, then run this again. Nothing was changed.
  LM Studio app: My Models, the model's settings, Context Length: 16384 or more, then load the model again
  lms: lms unload $model, then lms load $model --context-length 16384
(docs/local-models.md)"
}
# Prints "none" when the model reasons before it replies and LM Studio turns that off for reasoning_effort "none"; a
# model that keeps reasoning, or a server that refuses the field, gets nothing written and a line saying so.
lmstudio_effort() {
  local model=$1 ask reply
  ask='"stream": false, "max_tokens": 64, "messages": [{"role": "user", "content": "Reply with the single word ok."}]'
  reply=$(lmstudio_chat "{\"model\": \"$model\", $ask}" 300)
  openai_reply_reasons "$reply" || return 0
  reply=$(lmstudio_chat "{\"model\": \"$model\", \"reasoning_effort\": \"none\", $ask}" 300)
  if [[ $reply == *'"choices"'* ]] && ! openai_reply_reasons "$reply"; then echo none; return 0; fi
  say "$model reasons before every reply and LM Studio did not turn that off: summaries and memories take longer. \
The engine drops the reasoning from replies. To turn it off, use the model's own switch in LM Studio" >&2
}

# Ollama answers OpenAI-style calls with the server's context size, 4,096 tokens by default on machines with less
# than 24 GiB of GPU memory, and drops the start of a longer prompt without an error: for a memory extraction that is
# the instructions. One prompt of about 6,000 tokens shows whether the server keeps all of it.
ollama_context_check() {
  local model=$1 reply evaluated error
  say "checking Ollama's context size with one prompt of about 6,000 tokens (loading $model can take a few minutes)"
  # A new start on every run: Ollama does not count the tokens it still has cached from an earlier call.
  reply=$({
    printf '{"model": "%s", "stream": false, "options": {"num_predict": 1}, "messages": [{"role": "user", "content": "%s' \
      "$model" "$RANDOM$RANDOM"
    for _ in $(seq 1 450); do printf ' the quick brown fox jumps over the lazy dog near the river bank.'; done
    printf '"}]}'
  } | curl -s --max-time 600 -H 'Content-Type: application/json' --data-binary @- "http://$OLLAMA_AT/api/chat" || true)
  evaluated=$(printf '%s' "$reply" | sed -nE 's/.*"prompt_eval_count":[[:space:]]*([0-9]+).*/\1/p')
  error=$(printf '%s' "$reply" | sed -nE 's/.*"error":[[:space:]]*"([^"]{0,200}).*/\1/p')
  if [ -n "$evaluated" ] && [ "$evaluated" -ge 5000 ]; then
    say "Ollama kept the whole prompt ($evaluated tokens)"
    return 0
  fi
  case "$evaluated:$error" in
    :) die "Ollama did not answer the context check within 10 minutes. Nothing was changed" ;;
    :*[Cc]ontext*|:*[Ll]ength*|[0-9]*) ;;
    *) die "Ollama refused the context check: $error. Nothing was changed" ;;
  esac
  die "Ollama kept only ${evaluated:-part} of the prompt's ~6,000 tokens: its context is too small for a memory \
extraction, and it drops the start of a longer prompt (the instructions) without an error. Give the server a context \
of 16384 tokens or more, then run this again. Nothing was changed.
  Ollama app (macOS, Windows): Settings, Context length: 16k or more
  Linux service: sudo systemctl edit ollama, add the two lines [Service] and Environment=\"OLLAMA_CONTEXT_LENGTH=16384\",
    then sudo systemctl restart ollama
  ollama serve started by hand: OLLAMA_CONTEXT_LENGTH=16384 ollama serve
  One model only: a Modelfile with 'FROM $model' and 'PARAMETER num_ctx 16384', then
    ollama create $model-16k -f Modelfile, and run this again with --llm-model $model-16k
(docs/self-hosting.md, \"Model servers on this machine\")"
}

nothing_found() {
  cat <<OUT
No provider key in this shell, no Ollama with a chat model on 127.0.0.1:11434 (or at OLLAMA_HOST) and no LM Studio
server with a chat model on 127.0.0.1:1234. Either
  export OPENAI_API_KEY=…      (or ANTHROPIC_API_KEY, GEMINI_API_KEY, DASHSCOPE_API_KEY, OPENROUTER_API_KEY,
                                DEEPSEEK_API_KEY, GROQ_API_KEY, MISTRAL_API_KEY) and run this again,
  or install Ollama (https://ollama.com), 'ollama pull qwen3:8b', and run this again,
  or start LM Studio's server with a chat model downloaded (Developer, Start server), and run this again,
  or name any OpenAI-compatible endpoint: --provider custom --llm-base-url URL --llm-model NAME --llm-api-key-env VAR
OUT
  if [ "$STACK" = starter ]; then
    cat <<OUT

Without a model the starter stores, versions and searches files and builds context packs; answers return
503 answer_not_configured and no memories are extracted. Files you store now get their memories when you connect a
model later (this script offers it).
OUT
  fi
}

FOUND=()
for name in $PROVIDERS; do
  if key_env_of "$name" >/dev/null; then FOUND+=("$name"); fi
done
[ -z "$OLLAMA_MODELS" ] || FOUND+=("ollama")
[ -z "$LMSTUDIO_MODELS" ] || FOUND+=("lmstudio")

if [ -z "$PROVIDER" ]; then
  echo "Models for the $STACK deployment (settings file: $FILE_NAME)"
  echo
  if [ ${#FOUND[@]} -eq 0 ] && { [ "$ASSUME_YES" = yes ] || [ "$STACK" != starter ]; }; then
    nothing_found
    printf '\nNothing was changed. Current state:\n'
    check || true
    exit 1
  fi
  if [ ${#FOUND[@]} -eq 0 ]; then
    nothing_found
    echo
    echo "For now:"
  else
    echo "Found:"
  fi
  i=1
  # ${a[@]+"${a[@]}"}: bash 3.2 (macOS) treats an empty array as unset under `set -u`.
  for name in ${FOUND[@]+"${FOUND[@]}"}; do
    if [ "$name" = ollama ]; then echo "  $i) ollama on this machine: $(ollama_list)"
    elif [ "$name" = lmstudio ]; then echo "  $i) lmstudio on this machine: $(lmstudio_list)"
    else echo "  $i) $name ($(key_env_of "$name") is set; model $(preset "$name" model))"; fi
    i=$((i + 1))
  done
  CHOICES=(${FOUND[@]+"${FOUND[@]}"})
  if [ "$STACK" = starter ]; then
    # Never chosen silently: no model, or the stand-in, is something a person picks knowing what it is.
    echo "  $i) no answer model for now: files, search and context packs work; no answers, no memories"
    CHOICES+=("none"); i=$((i + 1))
    echo "  $i) the stand-in, for a demo of the whole loop with no key: NOT a language model (answers quote the"
    echo "     best-matching sentence; memories are sentences copied from the file). Not for your own files"
    CHOICES+=("stand-in")
  fi
  PROVIDER=${CHOICES[0]}
  if [ "$ASSUME_YES" = no ] && [ ${#CHOICES[@]} -gt 1 ]; then
    printf 'Which one answers, distils memories and writes summaries? [1] '
    read -r choice
    choice=${choice:-1}
    case "$choice" in ''|*[!0-9]*) die "not a number: $choice" ;; esac
    [ "$choice" -ge 1 ] && [ "$choice" -le ${#CHOICES[@]} ] || die "no such choice: $choice"
    PROVIDER=${CHOICES[$((choice - 1))]}
  fi
  if [ "$ASSUME_YES" = no ] && [ -z "$EMBEDDING" ] && [ -n "$OLLAMA_EMBED_MODELS" ]; then
    # Asked only when there is a faster embedder on this machine already. The bundled model runs on the CPU inside
    # Docker; Ollama runs on the host and uses its GPU (on a Mac, the only way to one).
    echo
    echo "Embeddings (what search by meaning runs on):"
    echo "  1) keep what is configured now (the bundled model unless you changed it: CPU inside Docker, a few passages a second)"
    echo "  2) $(echo "$OLLAMA_EMBED_MODELS" | head -n 1) in Ollama on this machine: many times faster on a GPU or Apple silicon;"
    echo "     files already stored are embedded again in the background"
    printf 'Which one? [1] '
    read -r choice
    case "${choice:-1}" in 1) ;; 2) EMBEDDING=ollama ;; *) die "no such choice: $choice" ;; esac
  fi
  echo
fi

# ---- what to write ----------------------------------------------------------------------------------------------------

# PRESET_SETTINGS: NAME=value pairs written as they are; PRESET_NOTE: where the preset's model names come from.
LLM_BASE="" LLM_PROTOCOL=openai LLM_MODEL="" KEY_ENV="" OCR_BASE="-" ASR_BASE="-" ASR_MODEL="-" PRESET_SETTINGS="" PRESET_NOTE=""
case "$PROVIDER" in
  none) ;;
  stand-in)
    [ "$STACK" = starter ] || die "the stand-in is part of the starter only (compose.quickstart.yml); it is not a language model"
    LLM_BASE="http://stub-model:4414/v1"; LLM_MODEL="stub-answer"
    ;;
  ollama)
    [ -n "$OLLAMA_MODELS" ] || die "no Ollama answers on 127.0.0.1:11434 or at OLLAMA_HOST (or it has no chat model: 'ollama pull qwen3:8b')"
    LLM_BASE="http://host.docker.internal:${OLLAMA_AT##*:}/v1"
    LLM_MODEL=${LLM_MODEL_ARG:-$(ollama_names | head -n 1)}
    if [ -z "$LLM_MODEL_ARG" ] && [ "$ASSUME_YES" = no ] && [ "$(ollama_names | wc -l)" -gt 1 ]; then
      printf 'Which Ollama model? It has %s[%s] ' "$(ollama_list)" "$LLM_MODEL"
      read -r choice
      LLM_MODEL=${choice:-$LLM_MODEL}
    fi
    resolved=$(ollama_resolve "$LLM_MODEL" "$(ollama_names)") || die "Ollama has no model named $LLM_MODEL (it has: $(ollama_list))"
    LLM_MODEL=$resolved
    millions=$(echo "$OLLAMA_MODELS" | awk -v m="$LLM_MODEL" '{ name = $0; sub(/^[0-9]+ /, "", name) } name == m { print $1 }')
    if [ "${millions:-0}" -gt 0 ] && [ "$millions" -lt 7000 ]; then
      say "$LLM_MODEL is smaller than 7B parameters: answers work, but memories often come back malformed. \
A 7-8B model or larger extracts them reliably"
    fi
    # A model that thinks before every reply spends the output cap of summaries and memories on it; JSON mode keeps
    # the extraction parseable on small models.
    effort=$(ollama_effort "$LLM_MODEL" "$(curl -s --max-time 10 -d "{\"model\": \"$LLM_MODEL\"}" "http://$OLLAMA_AT/api/show" 2>/dev/null || true)")
    PRESET_SETTINGS="${effort:+LLM_REASONING_EFFORT=$effort }LLM_JSON_RESPONSE_FORMAT=json_object LLM_MAX_INFLIGHT=$OLLAMA_MAX_INFLIGHT $LOCAL_SERVER_SETTINGS"
    # This shell reached Ollama at $OLLAMA_AT; the engine runs in a container and reaches this machine by another
    # address. On Linux, Ollama's default (127.0.0.1 only) refuses it, so ask from the engine before writing anything.
    if [ -n "$(compose ps -q engine 2>/dev/null)" ] && ! compose exec -T engine node -e \
      "fetch('$LLM_BASE'.replace(/v1\$/, 'api/tags'), { signal: AbortSignal.timeout(4000) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" >/dev/null 2>&1; then
      die "Ollama answers this shell at $OLLAMA_AT, but the engine's container cannot reach it at ${LLM_BASE%/v1}. \
On Linux, Ollama listens on 127.0.0.1 only: make it listen on Docker's bridge address as well \
(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}' prints it, usually 172.17.0.1) by setting \
OLLAMA_HOST=<that address> for the Ollama service, restart Ollama, and run this again with OLLAMA_HOST set the same \
way. Do not use 0.0.0.0 without a firewall: it opens Ollama to your network. Nothing was changed \
(docs/self-hosting.md, \"Model servers on this machine\")"
    fi
    ollama_context_check "$LLM_MODEL"
    ;;
  lmstudio)
    [ -n "$LMSTUDIO_MODELS" ] || die "no LM Studio server answers on 127.0.0.1:1234 (or it has no chat model). In LM Studio, download a model and start the server (Developer, Start server; or 'lms server start')"
    LLM_BASE="http://host.docker.internal:${LMSTUDIO_AT##*:}/v1"
    LLM_MODEL=${LLM_MODEL_ARG:-}
    if [ -z "$LLM_MODEL" ] && [ "$(echo "$LMSTUDIO_MODELS" | wc -l)" -eq 1 ]; then LLM_MODEL=$LMSTUDIO_MODELS; fi
    if [ -z "$LLM_MODEL" ] && [ "$ASSUME_YES" = no ]; then
      printf 'Which LM Studio model? It has %s' "$(lmstudio_list)"
      read -r LLM_MODEL || true
    fi
    # The reply lists no sizes, so there is no largest model to default to: with several, one is named.
    [ -n "$LLM_MODEL" ] || die "LM Studio has several chat models ($(lmstudio_list | sed 's/ $//')): name one with --llm-model"
    printf '%s\n' "$LMSTUDIO_MODELS" | grep -Fqx -- "$LLM_MODEL" || die "LM Studio has no model named $LLM_MODEL (it has: $(lmstudio_list | sed 's/ $//'))"
    # As for Ollama: the engine's container reaches this machine by another address than this shell does.
    if [ -n "$(compose ps -q engine 2>/dev/null)" ] && ! compose exec -T engine node -e \
      "fetch('$LLM_BASE/models', { signal: AbortSignal.timeout(4000) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" >/dev/null 2>&1; then
      die "LM Studio answers this shell at $LMSTUDIO_AT, but the engine's container cannot reach it at ${LLM_BASE%/v1}. \
On Linux, LM Studio's server listens on 127.0.0.1 only: turn on 'Serve on Local Network' in its server settings \
(behind a firewall: it opens the server to your network), and run this again. Nothing was changed (docs/local-models.md)"
    fi
    lmstudio_context_check "$LLM_MODEL"
    # No LLM_JSON_RESPONSE_FORMAT: LM Studio takes json_schema or text, not json_object.
    effort=$(lmstudio_effort "$LLM_MODEL")
    PRESET_SETTINGS="${effort:+LLM_REASONING_EFFORT=$effort }LLM_MAX_INFLIGHT=$LMSTUDIO_MAX_INFLIGHT $LOCAL_SERVER_SETTINGS"
    ;;
  custom)
    [ -n "$LLM_BASE_ARG" ] && [ -n "$LLM_MODEL_ARG" ] || die "--provider custom needs --llm-base-url and --llm-model (and --llm-api-key-env when the endpoint wants a key)"
    LLM_BASE=$LLM_BASE_ARG; LLM_MODEL=$LLM_MODEL_ARG; KEY_ENV=$KEY_ENV_ARG; LLM_PROTOCOL=${LLM_PROTOCOL_ARG:-openai}
    ;;
  *)
    preset "$PROVIDER" id >/dev/null || die "unknown provider $PROVIDER (one of: $PROVIDERS ollama lmstudio custom none stand-in)"
    LLM_BASE=${LLM_BASE_ARG:-$(preset "$PROVIDER" base_url)}
    LLM_PROTOCOL=$(preset "$PROVIDER" protocol)
    LLM_MODEL=${LLM_MODEL_ARG:-$(preset "$PROVIDER" model)}
    OCR_BASE=$(preset "$PROVIDER" ocr); ASR_BASE=$(preset "$PROVIDER" asr); ASR_MODEL=$(preset "$PROVIDER" asr_model)
    PRESET_SETTINGS=$(preset "$PROVIDER" settings)
    verified=$(preset "$PROVIDER" verified_at)
    PRESET_NOTE="model names checked $CHECKED_AT; ${verified:+run with a live key on $verified}"
    PRESET_NOTE=${PRESET_NOTE%; }
    [ -n "$verified" ] || PRESET_NOTE="$PRESET_NOTE; not yet run by the maintainers with a live key"
    KEY_ENV=${KEY_ENV_ARG:-$(key_env_of "$PROVIDER" || true)}
    [ -n "$KEY_ENV" ] || die "no key for $PROVIDER in this shell: export $(preset "$PROVIDER" key_env)=… first (or name the variable with --llm-api-key-env)"
    ;;
esac
KEY=""
if [ -n "$KEY_ENV" ]; then
  KEY=${!KEY_ENV:-}
  [ -n "$KEY" ] || die "the variable $KEY_ENV is empty in this shell"
fi
[ "$OCR" = auto ] || OCR_BASE="-"
[ "$ASR" = auto ] || ASR_BASE="-"

# A setting the operator set in the file themselves stays theirs: it is not written, shown or checked with the
# preset's value (lib/model-presets.sh, USER_TUNABLE_LOCAL_SETTINGS).
OWN_SETTINGS=$(own_local_settings "$FILE")
if [ -n "$OWN_SETTINGS" ]; then
  kept=""
  for pair in $PRESET_SETTINGS; do
    case $'\n'"$OWN_SETTINGS"$'\n' in *$'\n'"${pair%%=*}"$'\n'*) ;; *) kept="$kept $pair" ;; esac
  done
  PRESET_SETTINGS=${kept# }
fi

# The settings any preset writes are managed too, so a switch of provider does not leave the last one's behind.
# MIRABASE_DEVELOPER_ANSWER_DEADLINE_MS is not on the list: only the line an earlier run wrote for a local server is
# removed (without_local_server_lines, at the write below).
MANAGED="LLM_BASE_URL LLM_MODEL LLM_API_KEY LLM_PROTOCOL MIRABASE_OCR_CMD MIRABASE_OCR_BASE_URL MIRABASE_OCR_MODEL \
MIRABASE_OCR_API_KEY MIRABASE_WHISPER_CMD MIRABASE_ASR_BASE_URL MIRABASE_ASR_MODEL MIRABASE_ASR_API_KEY \
LLM_REASONING_EFFORT LLM_JSON_RESPONSE_FORMAT LLM_EXTRA_BODY MIRABASE_SIDE_LLM_ENABLE_THINKING \
LLM_MAX_INFLIGHT LLM_IDLE_TIMEOUT_SECONDS"
for pair in $(preset_lines "$PRESETS" | while IFS= read -r line; do preset_field "$line" settings; echo; done); do
  MANAGED="$MANAGED ${pair%%=*}"
done
# Not named LINES: with a terminal attached bash sets that variable to the window's height after each command.
SETTINGS=()
# The same settings as NAME=value with nothing quoted, for the check that runs before the file is written.
RAW=()
add() {
  # add <name> <value>: one line of the settings file, read by Compose. A plain value is written as it is. Anything
  # else is quoted: unquoted, Compose would substitute `$NAME` and cut the value at ` #`.
  local value=$2
  RAW+=("$1=$2")
  case "$value" in
    *$'\n'*) die "the value of $1 has a line break and cannot be written to an env file" ;;
    *[!A-Za-z0-9_./:@%+=,{}\ -]*)
      case "$value" in
        *\'*)
          value=${value//\\/\\\\}; value=${value//\"/\\\"}; value=${value//\$/\\\$}
          SETTINGS+=("$1=\"$value\"") ;;
        *) SETTINGS+=("$1='$value'") ;;
      esac ;;
    *) SETTINGS+=("$1=$value") ;;
  esac
}
OCR_NOTE="off (images and scanned PDFs are stored; their text is not extracted)"
ASR_NOTE="off (audio and video are stored; their speech is not transcribed)"
if [ "$PROVIDER" != none ]; then
  add LLM_BASE_URL "$LLM_BASE"
  add LLM_MODEL "$LLM_MODEL"
  if [ "$PROVIDER" = stand-in ]; then add LLM_API_KEY stub-not-a-secret; else add LLM_API_KEY "${KEY:-local}"; fi
  [ "$LLM_PROTOCOL" = openai ] || add LLM_PROTOCOL "$LLM_PROTOCOL"
  for pair in $PRESET_SETTINGS; do add "${pair%%=*}" "${pair#*=}"; done
  case "$OCR_BASE" in
    -) ;;
    dashscope)
      add MIRABASE_OCR_CMD "node /app/dist/recognition/dashscope-cli.js ocr {input}"
      OCR_NOTE="DashScope's OCR model (Singapore region)" ;;
    =)
      add MIRABASE_OCR_CMD "node /app/dist/recognition/openai-cli.js ocr {input}"
      OCR_NOTE="$LLM_MODEL reads images and scanned PDF pages" ;;
    *)
      add MIRABASE_OCR_CMD "node /app/dist/recognition/openai-cli.js ocr {input}"
      add MIRABASE_OCR_BASE_URL "$OCR_BASE"
      OCR_NOTE="$LLM_MODEL reads images and scanned PDF pages (through the provider's OpenAI-compatible API)" ;;
  esac
  case "$ASR_BASE" in
    -) ;;
    dashscope)
      add MIRABASE_WHISPER_CMD "node /app/dist/recognition/dashscope-cli.js asr {input}"
      ASR_NOTE="DashScope's transcription model (Singapore region)" ;;
    *)
      add MIRABASE_WHISPER_CMD "node /app/dist/recognition/openai-cli.js asr {input}"
      add MIRABASE_ASR_MODEL "$ASR_MODEL"
      [ "$ASR_BASE" = "$LLM_BASE" ] || add MIRABASE_ASR_BASE_URL "$ASR_BASE"
      ASR_NOTE="$ASR_MODEL" ;;
  esac
  [ "$PROVIDER" != dashscope ] || { add DASHSCOPE_API_KEY "$KEY"; MANAGED="$MANAGED DASHSCOPE_API_KEY"; }
  if [ "$PROVIDER" = stand-in ]; then
    # The stand-in costs nothing, so background steps run at once.
    add MIRABASE_AUTO_SUMMARIZE_DELAY_SECONDS 0
    add MIRABASE_AUTO_DISTILL_DELAY_SECONDS 0
  elif [ "$STACK" = starter ]; then
    # A real model is paid per call, so background steps wait for a file to settle (the Compose file's defaults).
    add MIRABASE_AUTO_SUMMARIZE_DELAY_SECONDS 10
    add MIRABASE_AUTO_DISTILL_DELAY_SECONDS 30
  fi
fi
[ "$STACK" != starter ] || MANAGED="$MANAGED MIRABASE_AUTO_SUMMARIZE_DELAY_SECONDS MIRABASE_AUTO_DISTILL_DELAY_SECONDS"

EMBED_NOTE="unchanged"
EMBED_MANAGED="MIRABASE_EMBEDDING MIRABASE_EMBED_URL MIRABASE_EMBED_MODEL MIRABASE_EMBED_API_KEY MIRABASE_EMBED_DIM MIRABASE_EMBED_BATCH_LIMIT MIRABASE_EMBED_MAX_INFLIGHT MIRABASE_EMBED_SEND_DIMENSIONS"
case "$EMBEDDING" in
  "") EMBED_MANAGED="" ;;
  bundled)
    EMBED_NOTE="the bundled local model (Qwen3-Embedding-0.6B, 1024 dimensions)"
    if [ "$STACK" = self-host ]; then
      add MIRABASE_EMBEDDING local; add MIRABASE_EMBED_URL http://embeddings:8080/v1; add MIRABASE_EMBED_MODEL qwen3-embedding-0.6b
      add MIRABASE_EMBED_BATCH_LIMIT 8; add MIRABASE_EMBED_MAX_INFLIGHT 2
    fi ;;
  hash)
    EMBED_NOTE="offline (hash): search ranks by shared words, not by meaning"
    add MIRABASE_EMBEDDING hash ;;
  openai)
    [ -n "${OPENAI_API_KEY:-}" ] || die "--embedding openai needs OPENAI_API_KEY in this shell"
    EMBED_NOTE="OpenAI text-embedding-3-small at 1024 dimensions"
    add MIRABASE_EMBEDDING openai; add MIRABASE_EMBED_URL https://api.openai.com/v1; add MIRABASE_EMBED_MODEL text-embedding-3-small
    add MIRABASE_EMBED_API_KEY "$OPENAI_API_KEY" ;;
  dashscope)
    [ -n "${DASHSCOPE_API_KEY:-}" ] || die "--embedding dashscope needs DASHSCOPE_API_KEY in this shell"
    EMBED_NOTE="DashScope text-embedding-v4 (Singapore region), 1024 dimensions"
    add MIRABASE_EMBEDDING dashscope
    [ "$PROVIDER" = dashscope ] || { add DASHSCOPE_API_KEY "$DASHSCOPE_API_KEY"; MANAGED="$MANAGED DASHSCOPE_API_KEY"; } ;;
  ollama)
    [ -n "$OLLAMA_AT" ] || die "--embedding ollama: no Ollama answers on 127.0.0.1:11434 or at OLLAMA_HOST"
    [ -n "$OLLAMA_EMBED_MODELS" ] || [ -n "$EMBED_MODEL_ARG" ] \
      || die "--embedding ollama: Ollama has no embedding model. Pull one first, for example 'ollama pull qwen3-embedding:0.6b' (the bundled model's own weights) or 'ollama pull bge-m3'"
    EMBED_MODEL=${EMBED_MODEL_ARG:-$(echo "$OLLAMA_EMBED_MODELS" | head -n 1)}
    resolved=$(ollama_resolve "$EMBED_MODEL" "$OLLAMA_ALL") \
      || die "Ollama has no model named $EMBED_MODEL (embedding models it has: $(echo "$OLLAMA_EMBED_MODELS" | tr '\n' ' '))"
    EMBED_MODEL=$resolved
    # One real call from this shell: it proves the model embeds, and its answer is the only reliable source of the
    # dimension count (the engine refuses vectors of another size than it was told).
    EMBED_DIM=$(curl -s --max-time 120 "http://$OLLAMA_AT/v1/embeddings" -H 'Content-Type: application/json' \
      -d "{\"model\": \"$EMBED_MODEL\", \"input\": [\"dimension probe\"]}" 2>/dev/null \
      | tr -d ' \n' | sed -n 's/.*"embedding":\[\([^]]*\)\].*/\1/p' | tr ',' '\n' | grep -c . || true)
    case "$EMBED_DIM" in ''|0|*[!0-9]*) die "--embedding ollama: $EMBED_MODEL at $OLLAMA_AT did not return a vector (is it an embedding model?)" ;; esac
    [ "$EMBED_DIM" -ge 8 ] && [ "$EMBED_DIM" -le 4096 ] || die "--embedding ollama: $EMBED_MODEL returns $EMBED_DIM dimensions; the engine takes 8 to 4096"
    EMBED_NOTE="$EMBED_MODEL in Ollama on this machine, $EMBED_DIM dimensions"
    add MIRABASE_EMBEDDING local; add MIRABASE_EMBED_URL "http://host.docker.internal:${OLLAMA_AT##*:}/v1"; add MIRABASE_EMBED_MODEL "$EMBED_MODEL"
    add MIRABASE_EMBED_DIM "$EMBED_DIM"; add MIRABASE_EMBED_BATCH_LIMIT 32; add MIRABASE_EMBED_MAX_INFLIGHT 2 ;;
  *) die "--embedding must be bundled, hash, ollama, openai or dashscope" ;;
esac

cat <<OUT
Plan for the $STACK deployment:
  answers, memories, summaries   $(if [ "$PROVIDER" = none ]; then echo "none (answers return 503 answer_not_configured; no memories are extracted)"; elif [ "$PROVIDER" = stand-in ]; then echo "the stand-in (demo only; NOT a language model)"; else echo "$LLM_MODEL at ${LLM_BASE#*://} ($PROVIDER${KEY_ENV:+, key from \$$KEY_ENV})"; fi)
  text in images (OCR)           $OCR_NOTE
  transcription                  $ASR_NOTE
  embeddings                     $EMBED_NOTE
  reranker                       unchanged (none by default; docs/configuration.md, "Reranking")
OUT
[ -z "$PRESET_SETTINGS" ] || echo "  settings                       $PRESET_SETTINGS"
[ -z "$PRESET_NOTE" ] || echo "  preset                         $PRESET_NOTE"
if [ -n "$EMBEDDING" ]; then
  echo "  Changing the embedder re-embeds existing content in the background; search by meaning finds old files again when it is done."
  echo "  Progress: GET /v2/spaces/{space_id}/processing carries 'reembedding' (entries and passages still to embed) until it is."
fi
# A starter's first real model: the files stored until now were stored with no model, or distilled by the stand-in,
# and are not distilled again by themselves. The engine's models-setup-cli.js prints the same words in the same cases
# (apps/mirabase-engine/src/ops/models-setup.ts, earlierFilesNote); after the check below, this script also counts the
# files and offers to queue them.
if [ "$STACK" = starter ] && [ "$PROVIDER" != none ] && [ "$PROVIDER" != stand-in ]; then
  previous=$( { sed -nE 's/^[[:space:]]*LLM_MODEL=//p' "$FILE" 2>/dev/null || true; } | tail -n 1 | tr -d "\"'\r")
  case "$previous" in
    ""|stub-answer) cat <<'OUT'
  Files stored before a real model was connected have no memories from one: stored with no model they have none, and
  the stand-in's are sentences copied from the file. Once the engine runs with the new model, this queues those files
  for it (one model call per file, in the background):
    docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js redistill
OUT
    ;;
  esac
fi
if [ "$ASSUME_YES" = no ]; then
  printf 'Write this to %s and restart the engine? [Y/n] ' "$FILE_NAME"
  read -r answer
  case "${answer:-y}" in y|Y|yes) ;; *) echo "Nothing was changed."; exit 0 ;; esac
fi

# ---- check before writing ---------------------------------------------------------------------------------------------
#
# The new settings are tried from inside the running engine, in one process that gets them on standard input (never on
# a command line, where other users of the machine could read the key) and runs the engine's own model check with
# them. The settings file and the running engine are not touched: a wrong key, model name or address stops here.
# shellcheck disable=SC2016  # JavaScript, not shell: nothing in it is for the shell to expand
PRECHECK_JS='
const chunks = []
for await (const chunk of process.stdin) chunks.push(chunk)
const [unset, ...pairs] = Buffer.concat(chunks).toString("utf8").split("\0")
for (const name of unset.split(" ")) if (name !== "") delete process.env[name]
for (const pair of pairs) {
  const at = pair.indexOf("=")
  if (at > 0) process.env[pair.slice(0, at)] = pair.slice(at + 1)
}
await import(new URL("dist/ops/models-check-cli.js", `file://${process.cwd()}/`).href)
'
precheck() {
  local rc=0 unset="$MANAGED"
  # The starter's bundled embedder is the Compose file's default, not a line of `.env`: leave the engine's own values.
  if [ -n "$EMBEDDING" ] && ! { [ "$STACK" = starter ] && [ "$EMBEDDING" = bundled ]; }; then unset="$unset $EMBED_MANAGED"; fi
  say "checking the new settings from the engine before writing them (one embedding call, a short call to each model)"
  CHECK_LOG=$(mktemp "${TMPDIR:-/tmp}/mirabase-models.XXXXXX")
  { printf '%s\0' "$unset"; printf '%s\0' ${RAW[@]+"${RAW[@]}"}; } \
    | compose exec -T engine node --input-type=module -e "$PRECHECK_JS" | tee "$CHECK_LOG" || rc=$?
  if [ "$rc" -eq 0 ] && grep -qE '^[a-z-]+[[:space:]]+failed([[:space:]]|$)' "$CHECK_LOG"; then rc=1; fi
  if [ "$rc" -eq 0 ]; then rm -f "$CHECK_LOG"; CHECK_LOG=""; echo; return 0; fi
  echo
  check_advice
  if [ "$ROLLBACK" = no ]; then
    say "a model failed with the new settings; writing them anyway (--no-rollback)"
    return 0
  fi
  die "a model failed with the new settings (its line above says why). Nothing was changed: $FILE_NAME and the running \
engine are as they were. Fix the key or the model name and run this again; --no-rollback writes the settings anyway"
}
# Only with something to check and an engine to check it from. A stopped stack is checked after it starts, below.
if [ "$RESTART" = yes ] && [ "$PROVIDER" != none ] && [ "$PROVIDER" != stand-in ] || { [ "$RESTART" = yes ] && [ -n "$EMBEDDING" ] && [ "$EMBEDDING" != bundled ]; }; then
  if [ -n "$(compose ps -q engine 2>/dev/null)" ]; then precheck; fi
fi

# After a real model is connected, the engine counts the files that wait for it (below, after the check).
REAL_MODEL=no
if [ "$STACK" = starter ] && [ "$PROVIDER" != none ] && [ "$PROVIDER" != stand-in ]; then REAL_MODEL=yes; fi

# ---- write ------------------------------------------------------------------------------------------------------------
#
# Earlier assignments of the variables this run manages are removed, then the new block is appended; every other line
# of the file is kept as it is.
umask 077
# The file as it is now, kept until the new settings pass their check: a failed check puts it back.
BACKUP="" HAD_FILE=no EMBED_BACKUP="" LAYERS_BACKUP=""
if [ -f "$FILE" ]; then
  HAD_FILE=yes
  BACKUP=$(mktemp "$FILE.previous.XXXXXX")
  cp -p "$FILE" "$BACKUP"
fi
if [ "$STACK" = self-host ] && [ -f "$ROOT/.self-host/embed.env" ]; then
  EMBED_BACKUP=$(mktemp "$ROOT/.self-host/embed.env.previous.XXXXXX")
  cp -p "$ROOT/.self-host/embed.env" "$EMBED_BACKUP"
fi
PENDING=no
restore_settings() {
  # Puts the settings file back as it was before this run. Idempotent.
  [ "$PENDING" = yes ] || return 0
  PENDING=no
  if [ "$HAD_FILE" = yes ]; then mv -f "$BACKUP" "$FILE"; else rm -f "$FILE"; fi
  [ -z "$EMBED_BACKUP" ] || mv -f "$EMBED_BACKUP" "$ROOT/.self-host/embed.env"
  BACKUP="" EMBED_BACKUP=""
}
finish() {
  # On any exit. Interrupted between the write and the end of the check: the previous file comes back, so that a
  # setting nobody saw pass does not stay. The engine may still run with the new one until the next `up`.
  local rc=$?
  [ -z "$CHECK_LOG" ] || rm -f "$CHECK_LOG"
  if [ "$PENDING" = yes ] && [ "$ROLLBACK" = yes ]; then
    restore_settings
    say "stopped before the new settings passed their check: $FILE_NAME is as it was before. Apply it with: ${COMPOSE[*]} up -d --wait" >&2
    [ "$rc" -ne 0 ] || rc=1
  fi
  [ -z "$BACKUP" ] || rm -f "$BACKUP"
  [ -z "$EMBED_BACKUP" ] || rm -f "$EMBED_BACKUP"
  [ -z "$LAYERS_BACKUP" ] || rm -f "$LAYERS_BACKUP"
  exit "$rc"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
touch "$FILE"
tmp=$(mktemp "$FILE.XXXXXX")
pattern=$(echo "$MANAGED $EMBED_MANAGED" | tr -s ' ' '\n' | sed '/^$/d' | paste -sd'|' -)
without_local_server_lines "$FILE" | grep -Ev "^[[:space:]]*($pattern)=|^# Models, written by scripts/setup-models.sh" >"$tmp" || true
if [ ${#SETTINGS[@]} -gt 0 ]; then
  {
    echo "# Models, written by scripts/setup-models.sh ($PROVIDER${PRESET_NOTE:+ preset: $PRESET_NOTE}). Run it again to change them."
    printf '%s\n' "${SETTINGS[@]}"
  } >>"$tmp"
fi
chmod 600 "$tmp"
mv "$tmp" "$FILE"
if [ "$STACK" = self-host ]; then
  # The one-shot that fetches the bundled model reads these two settings from a file of its own (no secret in it).
  grep -E '^(MIRABASE_EMBEDDING|MIRABASE_EMBED_URL)=' "$FILE" >"$ROOT/.self-host/embed.env" || true
fi
say "wrote $FILE_NAME (mode 0600; the key is in it, keep it out of version control)"

if [ "$RESTART" = no ]; then
  say "not restarted (--no-restart). Apply with: ${COMPOSE[*]} up -d --wait"
  exit 0
fi
PENDING=yes
engine_running || say "the stack is not running; starting it"
say "restarting what changed"
rc=0
compose up -d --wait || rc=$?
if [ "$rc" -ne 0 ]; then
  say "the stack did not start with the new settings ('${COMPOSE[*]} logs engine' says why)"
else
  echo
  check --deep || rc=$?
fi
if [ "$rc" -ne 0 ] && [ "$ROLLBACK" = yes ]; then
  # A setting that failed must not stay in effect: a wrong key would keep answering 502 until someone notices.
  echo
  say "putting the previous settings back and restarting with them"
  restore_settings
  if compose up -d --wait; then
    say "restored: $FILE_NAME is as it was before this run, and the engine runs with it. \
(--no-rollback keeps settings that fail the check)"
  else
    say "restored $FILE_NAME, but the stack did not start with it either: '${COMPOSE[*]} logs engine' says why"
  fi
  exit "$rc"
fi
if [ "$rc" -ne 0 ]; then say "the new settings stay in $FILE_NAME although a model failed its check (--no-rollback)"; fi
PENDING=no

# ---- the layers that call the chat model ------------------------------------------------------------------------------
#
# Knowledge topics run on Mirabase Cloud and call the chat model, so they are turned on only here: after a real chat
# model has passed the check above. (Memory dreaming makes no model call by itself and is on from the first start.) A
# line of the file that names one, set or commented out, is the operator's and stays as it is. When the engine does not
# start with them, the file goes back to the checked settings.
if [ "$rc" -eq 0 ] && [ "$PROVIDER" != none ] && [ "$PROVIDER" != stand-in ]; then
  added=""
  kept=""
  # A list of one today; more knowledge-layer names join it.
  # shellcheck disable=SC2043
  for name in MIRABASE_KNOWLEDGE_TOPICS; do
    if grep -Eq "^[[:space:]]*#?[[:space:]]*(export[[:space:]]+)?$name=" "$FILE"; then kept="$kept $name"; else added="$added $name"; fi
  done
  if [ -n "$kept" ]; then
    say "left as set in $FILE_NAME (a line names it, set or commented out):$kept"
  fi
  if [ -n "$added" ]; then
    LAYERS_BACKUP=$(mktemp "$FILE.checked.XXXXXX")
    cp -p "$FILE" "$LAYERS_BACKUP"
    {
      echo "# Layers that call the chat model, as on Mirabase Cloud; added by scripts/setup-models.sh after the model passed"
      echo "# its check. Set one to off to turn it off (docs/configuration.md, \"Optional layers\")."
      for name in $added; do echo "$name=on"; done
    } >>"$FILE"
    echo
    say "$LLM_MODEL passed its check: turning on what calls it, as on Mirabase Cloud (set one to off in $FILE_NAME to turn it off):"
    for name in $added; do echo "  $name=on"; done
    if compose up -d --wait; then
      rm -f "$LAYERS_BACKUP"
    else
      mv -f "$LAYERS_BACKUP" "$FILE"
      say "the engine did not start with them; $FILE_NAME is back to the checked settings. Restarting with those"
      compose up -d --wait || rc=$?
    fi
  fi
fi
if [ "$rc" -eq 0 ] && [ "$REAL_MODEL" = yes ]; then
  REDISTILL=(compose exec -T engine node dist/starter/main.js redistill)
  pending=$("${REDISTILL[@]}" --dry-run 2>/dev/null || true)
  case "$pending" in
    *"wait for a model"*)
      echo
      say "${pending%% Without --dry-run*}"
      echo "  To have $LLM_MODEL extract their memories (one model call per file, in the background):"
      echo "    ${COMPOSE[*]} exec engine node dist/starter/main.js redistill"
      if [ "$ASSUME_YES" = no ]; then
        printf 'Do that now? [Y/n] '
        read -r answer
        case "${answer:-y}" in y|Y|yes) "${REDISTILL[@]}" || rc=$? ;; *) echo "Not now. The command above does it later." ;; esac
      fi
      ;;
  esac
fi
if [ "$PROVIDER" = stand-in ]; then
  echo
  say "the stand-in is NOT a language model: answers are quoted sentences and memories are sentences copied from the"
  echo "  file. Use it for the demo and the examples; choose a real model (run this again) before importing your own files."
fi
exit "$rc"
