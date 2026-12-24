# shellcheck shell=sh
# Sourced by start.sh: runs the bundled embedding model, the same file as the starter's (Qwen3-Embedding-0.6B, Q8_0,
# pinned by SHA-256; deploy/embeddings/fetch-model.sh downloads it once into the volume), served by Ollama on 127.0.0.1.
MODEL_FILE=Qwen3-Embedding-0.6B-Q8_0.gguf
MODEL_SOURCES="https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/370f27d7550e0def9b39c1f16d3fbaa13aa67728/Qwen3-Embedding-0.6B-Q8_0.gguf https://modelscope.cn/models/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/a6804f0dece24ece939f52ffa3316fd650ca1839/Qwen3-Embedding-0.6B-Q8_0.gguf"
MODEL_SHA256=06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439
MODEL_BYTES=639150592
EMBED_ALIAS=qwen3-embedding-0.6b
OLLAMA_ADDRESS=127.0.0.1:11434

start_bundled_embeddings() {
  mkdirs node 0750 "$DATA/models" "$DATA/ollama"
  # In the background, so that a TERM during the download stops it instead of waiting for it.
  (
    exec_as node env MODEL_DIR="$DATA/models" MODEL_FILE="$MODEL_FILE" MODEL_SOURCES="$MODEL_SOURCES" \
      MODEL_SHA256="$MODEL_SHA256" MODEL_BYTES="$MODEL_BYTES" MODEL_URL="${MIRABASE_EMBED_MODEL_URL:-}" FETCH_ALWAYS=1 \
      sh "$HERE/fetch-model.sh"
  ) >&2 &
  # shellcheck disable=SC2034 # read by start.sh, which sources this file
  fetch_pid=$!
  wait "$fetch_pid" || {
    fetch_pid=""
    log "could not download the embedding model; set MIRABASE_EMBED_MODEL_URL to a copy you can reach, MIRABASE_EMBED_URL to your own model server, or MIRABASE_EMBEDDING=hash to run without one"
    exit 1
  }
  fetch_pid=""
  # The variables go after su-exec (through env): su-exec resets HOME to the user's own.
  ( exec_as node env OLLAMA_HOST="$OLLAMA_ADDRESS" OLLAMA_MODELS="$DATA/ollama" HOME="$DATA/ollama" ollama serve ) \
    > "$DATA/ollama.log" 2>&1 &
  # shellcheck disable=SC2034 # read by start.sh, which sources this file
  ollama_pid=$!
  i=0
  until run_as node env OLLAMA_HOST="$OLLAMA_ADDRESS" ollama list > /dev/null 2>&1; do
    i=$((i + 1))
    [ "$i" -ge 60 ] && { log "the embedding model server did not start (see $DATA/ollama.log)"; exit 1; }
    sleep 1
  done
  if ! run_as node env OLLAMA_HOST="$OLLAMA_ADDRESS" ollama show "$EMBED_ALIAS" > /dev/null 2>&1; then
    # shellcheck disable=SC2016 # expanded by the inner shell
    run_as node sh -c 'printf "FROM %s\n" "$1" > "$2"' sh "$DATA/models/$MODEL_FILE" "$DATA/ollama/Modelfile"
    # Copies the model file, which can take longer than `docker stop` waits: in the background, like the download.
    ( exec_as node env OLLAMA_HOST="$OLLAMA_ADDRESS" HOME="$DATA/ollama" ollama create "$EMBED_ALIAS" -f "$DATA/ollama/Modelfile" ) \
      > /dev/null 2>&1 &
    # shellcheck disable=SC2034 # read by start.sh, which sources this file
    fetch_pid=$!
    wait "$fetch_pid" || { fetch_pid=""; log "could not load the embedding model into Ollama (see $DATA/ollama.log)"; exit 1; }
    fetch_pid=""
  fi
  export MIRABASE_EMBEDDING=local
  export MIRABASE_EMBED_URL=http://$OLLAMA_ADDRESS/v1
  export MIRABASE_EMBED_MODEL=$EMBED_ALIAS
}
