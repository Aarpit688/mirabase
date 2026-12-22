# Models and what gets installed

This page answers three questions for a self-hosted Mirabase: what runs on your machine, which models the engine uses
and for what, and what you need to set up yourself. [Configuration](configuration.md#models) has the setup command and
every setting; [Providers and plugins](providers.md) has the adapters.

In short: **install Docker, and choose one language model.** Everything else either runs in a container that the
Compose file starts for you (the database, the embedding model, the vector index and the object store) or is optional.

## Minimum and recommended

| | To try it | For your own files |
|---|---|---|
| Stack | The starter (`compose.quickstart.yml`) | The one-machine stack (`./scripts/self-host.sh up`) |
| Embeddings | The bundled Qwen3-Embedding-0.6B on the CPU: nothing to do | The bundled model for a few hundred files. For a larger import, a faster embedder chosen before you import: Ollama on the same Mac (`--embedding ollama`), a GPU (`compose.gpu.yml`) or a hosted one (`--embedding openai`) |
| Language model (answers, memories, summaries) | None: files, versions, search and context packs work, answers return `503 answer_not_configured`. Or the stand-in (`--provider stand-in`), which is not a language model, to see the whole loop | One provider key or Ollama, then `./scripts/setup-models.sh`. The presets use each provider's small, cheap model |
| Text in images and scanned PDFs | Off | On when the provider's model reads images (OpenAI, Anthropic, Gemini, DashScope, OpenRouter, Mistral presets) |
| Speech in audio and video | Off | On with the OpenAI, Groq or DashScope preset, or any OpenAI-compatible transcription server |
| Reranker | Off | Optional |
| What you install | Docker, Git, `curl`, `bash` | The same, plus `openssl` |

## What runs on your machine

You install Docker (Engine 20.10 or newer with Compose 2.24 or newer: Docker Desktop, OrbStack or Colima on macOS,
`docker-ce` with `docker-compose-plugin` on Linux), Git, `curl` and `bash`; the one-machine stack also uses `openssl`.
Nothing else goes on the host: no Node.js, Python, PostgreSQL, Qdrant or model runtime. `jq` is optional (the
documentation's examples use it). Node.js 24, Python 3.11 or Go are needed only to use the SDKs from your own code.
[What you need](self-hosting.md#what-you-need) has memory and disk figures, and
`./scripts/self-host.sh doctor` (add `--starter` for the starter) checks them.

Each Compose file starts these containers. Images are pinned by digest in the Compose files; `MIRABASE_*_IMAGE` in `.env`
replaces one.

| Container | Starter | One-machine stack | Image | Memory limit |
|---|---|---|---|---|
| Engine (API and workers) | yes | yes | `ghcr.io/mirabase/mirabase-engine`, the published image of the release | 4 GiB (`MIRABASE_ENGINE_MEMORY`) |
| PostgreSQL, the main database | yes | yes | `postgres:17-alpine`. The `vector` extension is not used | 2 GiB (`MIRABASE_PG_MEMORY`) |
| Vector index | **no**: vectors stay in PostgreSQL and the engine searches them exactly, up to 50,000 chunks per query (`MIRABASE_PG_DENSE_MAX_POINTS`) | Qdrant 1.20.4 | `qdrant/qdrant:v1.20.4` | 2 GiB (`MIRABASE_QDRANT_MEMORY`) |
| Object store for originals | **no**: a directory on the engine's volume | SeaweedFS 4.58, S3-compatible | `chrislusf/seaweedfs:4.58` | 1 GiB (`MIRABASE_OBJECTS_MEMORY`) |
| Embedding model server | yes | yes | llama.cpp's server image (`ghcr.io/ggml-org/llama.cpp:server`) | 2 GiB (`MIRABASE_EMBED_MEMORY`) |
| Embedding model download (runs once and exits) | yes | yes | `curlimages/curl:8.24.0` | |
| Stand-in model (idle unless you choose it) | yes | no | the engine image | 512 MiB |
| TLS proxy (only with `MIRABASE_DOMAIN`) | no | optional | `caddy:2.11.9-alpine` | 256 MiB |

The engine image contains what parsing needs, so nothing is installed for it on the host: Node.js 24.24, ffmpeg 8.0
(audio and video), poppler 25.12 (rendering scanned PDF pages), LibreOffice 25.8 (Writer, Calc and Impress filters, for
legacy Office, RTF and OpenDocument files) and Noto CJK fonts. PDFs and Office files that have a text layer are parsed
without any model.

The first start pulls the engine image (about 600 MB to download: a minute on a fast connection, longer on a slow one; later starts reuse it) and
downloads the embedding model once: 610 MiB, checked against a
pinned SHA-256, from Hugging Face or, when that fails or is slow, ModelScope. Nothing is downloaded after that.
[Self-hosting](self-hosting.md) compares the stacks and covers Kubernetes and AWS, where you bring your own database,
vector index, object store and model endpoints.

## Every model the engine uses

| Role | Needed? | Without it | Settings | Starter and one-machine default |
|---|---|---|---|---|
| [Embeddings](#embeddings) | Yes (a stack always has one) | With `MIRABASE_EMBEDDING=hash`, search ranks by shared words only | `MIRABASE_EMBEDDING`, `MIRABASE_EMBED_*` | The bundled Qwen3-Embedding-0.6B |
| [Answers](#answers) | For `POST /v2/retrieval/answer` | `503 answer_not_configured`; search and context still work | `LLM_*`, or `LLM_ANSWER_*` for its own model | None |
| [Memories and summaries](#memories-and-summaries) | For memories | No memories are extracted from files or conversations, no file summaries | `LLM_*`, or `LLM_DISTILL_*` for memories; `MIRABASE_SIDE_LLM_*` | None |
| [Text in images](#text-in-images-and-scanned-pdfs) | Optional | Images and scanned PDFs are stored and readable, their text is not searchable | `MIRABASE_OCR_CMD`, `MIRABASE_OCR_*` | Off |
| [Transcription](#audio-and-video) | Optional | Audio and video are stored and readable, their speech is not searchable | `MIRABASE_WHISPER_CMD`, `MIRABASE_ASR_*` | Off |
| [Reranker](#reranker) | Optional | Results are ordered by fused text and vector ranks; scores are not relevance | `MIRABASE_RERANK`, `MIRABASE_RERANK_*` | Off |
| [Context planner](#the-context-planner) | Optional | Context and answer requests are routed by fixed rules | `MIRABASE_CONTEXT_PLANNER`, `LLM_PLAN_*` | Off |

`./scripts/setup-models.sh` sets the language model, text in images and transcription together from one provider key
or Ollama, and leaves the embeddings as they are unless you pass `--embedding`. The presets are in
`deploy/models/presets.json`; [Configuration](configuration.md#one-command) lists them.

### Embeddings

Every chunk of every file is embedded once, and every search, context and answer request embeds its query. The vectors
are what "search by meaning" uses.

- **Default.** Both stacks run [Qwen3-Embedding-0.6B](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF) (Apache-2.0,
  1024 dimensions, more than 100 languages, the Q8_0 GGUF file) in the `embeddings` container with llama.cpp on the CPU.
  It needs no key and takes about 1.5 GiB of memory. On an Apple M-series laptop it embeds about 2,000 tokens per
  second; many desktops, WSL 2 machines and small VMs do a few hundred, so a folder of a few hundred files takes tens of
  minutes to become searchable by meaning (each file is searchable by its words at once).
- **Faster, on your machine.** Docker on a Mac cannot use the GPU. Ollama on the Mac itself can: `ollama pull` an
  embedding model, then `./scripts/setup-models.sh --embedding ollama`. Or run the same Qwen3 file with a native
  `llama-server`, which keeps the existing vectors ([Choosing models](configuration.md#choosing-models)). On Linux or
  Windows with an NVIDIA GPU, add `-f compose.gpu.yml` (untested).
- **Hosted.** `--embedding openai` (`text-embedding-3-small` at 1024 dimensions, needs `OPENAI_API_KEY`) or
  `--embedding dashscope` (`text-embedding-v4`, 1024 dimensions, Singapore region), or any OpenAI-compatible
  `/embeddings` endpoint through `MIRABASE_EMBED_URL`, `MIRABASE_EMBED_MODEL` and `MIRABASE_EMBED_API_KEY`. TEI and
  plugins are in [Providers and plugins](providers.md#embedding).
- **None.** `MIRABASE_EMBEDDING=hash` downloads nothing and saves the 1.5 GiB; search then ranks by shared words.

**Choose before you load real data.** Vectors from two models are never compared: after a change the engine re-embeds
everything in the background, and search by meaning misses older files until it is done. A model that is not 1024
dimensions also needs `MIRABASE_EMBED_DIM` and, on the one-machine stack, new Qdrant collection names
([Changing the embedding model](providers.md#embedding)).

### Answers

`POST /v2/retrieval/answer` sends the question and the cited evidence to a language model and returns its answer with
citations, or `status: "abstained"` when the stored content does not support one. It is one model call per answer.

The model is `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` and `LLM_PROTOCOL` (`openai` for any OpenAI-compatible API,
`anthropic` or `gemini`), with `LLM_FALLBACK_*` as a second endpoint. `LLM_ANSWER_*` gives answers a model of their own.
On an `openai`-protocol endpoint an answer that inherits `LLM_*` is capped at 2,048 output tokens
(`MIRABASE_DEVELOPER_ANSWER_MAX_TOKENS`); a model that reasons spends part of that cap on reasoning
([Reasoning models](configuration.md#reasoning-models)).

### Memories and summaries

These are the background steps after a write, sometimes called the side stages. They run in the background and never
hold up a write or a search.

- **Memory distillation** reads each new or changed file, and each stored conversation, and extracts short statements
  that cite the file version and sentence they came from. It starts 30 seconds after the write on both stacks
  (`MIRABASE_AUTO_DISTILL_DELAY_SECONDS`) and is one model call per file version, more for a long file. It uses
  `LLM_DISTILL_*` when set, otherwise `LLM_*`.
- **Summaries** give each file the short summary on its card (`GET .../files/card`). They start 10 seconds after the
  write (`MIRABASE_AUTO_SUMMARIZE_DELAY_SECONDS`) and always use `LLM_*`. A file under about 70 tokens is summarized
  by its own text, without a call.

`MIRABASE_SIDE_LLM_MAX_TOKENS` (8,192 by default), `MIRABASE_SIDE_LLM_ENABLE_THINKING` and `MIRABASE_SIDE_LLM_EXTRA_BODY`
apply to these steps only, so you can turn reasoning off for them and keep it for answers. Memory extraction needs a
model that reliably returns JSON: `LLM_JSON_RESPONSE_FORMAT=json_object` where the provider accepts it, and 7 to 8
billion parameters or more for a local model. A reply that does not parse is retried later (the engine log shows
`distill.provider_failed` with `extraction invalid`).

Without a model nothing is lost: files stored meanwhile get their memories when you connect one
(`setup-models.sh` offers it, or `dist/starter/main.js redistill` on the starter). Changing the model later does not redo
memories of text that has not changed.

### Text in images and scanned PDFs

Images, and the pages of PDFs without a text layer, are sent to an OCR command that the engine runs inside its
container: `MIRABASE_OCR_CMD`. The image ships two.

| Command | Model | Settings |
|---|---|---|
| `node /app/dist/recognition/openai-cli.js ocr {input}` | Any OpenAI-compatible chat model that reads images: the OpenAI, Anthropic, Gemini, OpenRouter and Mistral presets use their answer model; locally, an Ollama vision model such as `qwen2.5vl:7b` | `MIRABASE_OCR_BASE_URL`, `MIRABASE_OCR_MODEL`, `MIRABASE_OCR_API_KEY`, each defaulting to the `LLM_*` value |
| `node /app/dist/recognition/dashscope-cli.js ocr {input}` | DashScope's `qwen-vl-ocr-2025-11-20` (Singapore region) | `DASHSCOPE_API_KEY` |

A scanned PDF is rendered page by page with poppler, 8 pages per call and at most 200 pages per document
(`MIRABASE_OCR_PAGES_PER_SLICE`, `MIRABASE_OCR_MAX_TOTAL_PAGES`). Without OCR such files are stored and readable, and
their processing ends `failed` with `not_configured`; after you turn OCR on, `POST /v2/entries/{entry_id}/reprocess`
processes them again ([Queue operations](queue-operations.md)). The models check reports OCR as `on` without calling it;
`--check --deep` sends it one small generated image with known text and reports `ok` when the text comes back, `warn`
when part of it does, and `failed` otherwise. When OCR is not configured the row says `not configured`.

### Audio and video

Speech is transcribed by `MIRABASE_WHISPER_CMD`, which ffmpeg in the image feeds with the audio track, split into
pieces for long recordings.

| Command | Model | Settings |
|---|---|---|
| `node /app/dist/recognition/openai-cli.js asr {input}` | Any OpenAI-compatible `/audio/transcriptions` endpoint: OpenAI's `whisper-1` (OpenAI lists its shutdown for 2027-02-26), Groq's `whisper-large-v3-turbo`, or a local faster-whisper server | `MIRABASE_ASR_BASE_URL`, `MIRABASE_ASR_API_KEY` (default: the `LLM_*` values), `MIRABASE_ASR_MODEL` (default `whisper-1`) |
| `node /app/dist/recognition/dashscope-cli.js asr {input}` | DashScope's `qwen-audio-3.0-asr-flash` (Singapore region) | `DASHSCOPE_API_KEY` |

The Anthropic, Gemini, OpenRouter, Mistral, DeepSeek and Ollama presets have no transcription. Without it, audio and
video are stored and end `failed` with `not_configured`, like images without OCR.

### Reranker

A reranker reorders the top results with a cross-encoder. Without one, results are ordered by the fused full-text and
vector ranks: `score` is a fusion score, not calibrated relevance, so do not use it as a threshold (`min_score` is not
applied). That is the default on both stacks and nothing is degraded, so responses do not say `partial: true` for it;
with a reranker configured, `partial: true` reports a rerank that failed, timed out or was skipped. To add one: `MIRABASE_RERANK=jina` with `JINA_API_KEY`, `dashscope` (`qwen3-rerank`), or
`tei` or `openai` with `MIRABASE_RERANK_URL` for a self-hosted server such as Text Embeddings Inference with
`BAAI/bge-reranker-v2-m3` ([Reranking](configuration.md#reranking)). `setup-models.sh` does not set one.

A context or answer request reranks the whole task and, for a task with several parts, each clause or planned need
against its own query, concurrently. In a context request these calls share one deadline,
`MIRABASE_CONTEXT_RERANK_BUDGET_MS` (800 ms with Jina or DashScope unless set, twice that at `deep`; no limit with a
self-hosted reranker unless set). Past it the pack keeps the fused order with `partial: true` and
`rerank:budget_exceeded` in `route.rules_fired`. With a fallback reranker, set `MIRABASE_RERANK_FAILOVER_AFTER_MS`
below that budget, or context requests give up before the fallback answers.

### The context planner

`POST /v2/retrieval/context` and `/answer` decide which sources to draw on (memories, files, knowledge, recent changes)
and how to share the token budget. By default fixed rules decide (`MIRABASE_CONTEXT_PLANNER=off`). With `deep` (only at
the `deep` tier) or `on` (at `standard` and `deep`), a short model call plans the request first: at most 400 output
tokens and 1.5 seconds (`MIRABASE_CONTEXT_PLANNER_TIMEOUT_MS`), after which the fixed rules take over. It uses
`LLM_PLAN_*` when set, otherwise the memory distillation model. It adds one call per request, so leave it off unless
you measure a gain on your own questions.

### Other model calls

These use the memory distillation model (`LLM_DISTILL_*`, otherwise `LLM_*`) and cost nothing until they have work:

- **Cues for memories you write directly** (`POST /v2/memories` without `applies_when`): one short call per memory,
  15 seconds after it is published. On by default; `MIRABASE_AUTO_CUES=off` turns it off. Memories extracted from files
  do not use it.
- **Knowledge topics** (`MIRABASE_KNOWLEDGE_TOPICS=on`; the model setup turns it on once a chat model has passed its check): one naming call per new or changed topic.
- **Memory dreaming, model-judged stage** (`MIRABASE_MEMORY_DREAM_D4=on`, off by default; needs
  `MIRABASE_MEMORY_DREAMING=on`, which a self-hosted install turns on): a judge that proposes merges and corrections for
  review. Dreaming without it makes no model call.

## Cost and speed

- Per file you write: one call for its memories and one for its summary (none for a very short file), and one call
  per image or slice of 8 scanned pages when OCR is on. Writes that arrive while a step waits are folded into one call.
- Per answer: one call. Search and context packs need no language model.
- `MIRABASE_LLM_BACKGROUND_RPM` caps the background calls per minute (answers are not counted).
- The presets choose each provider's small general model. As a rough figure, on 2026-12-09 `claude-haiku-4-5` summarized
  a 5,941-character sample in 4 seconds and extracted 24 memories from it in 39 seconds.
- A local model server answers a fixed number of requests at once; tell the engine the number with
  `LLM_MAX_INFLIGHT` ([Use a local model](local-models.md)).
- A local chat model on a CPU takes tens of seconds per reply. Use a hosted API on a laptop without a GPU, or Ollama
  with a 7 to 8 billion parameter model and a context of 16,384 tokens or more ([Ollama](configuration.md#ollama)).

## Checking what is configured

```bash
./scripts/setup-models.sh --check          # one embedding call and a short call to each model
./scripts/setup-models.sh --check --deep   # also a summary and a memory extraction of a sample, and OCR of a test image
```

The engine's start banner (`docker compose -f compose.quickstart.yml logs engine`) names the embedder and the
reranker, and `GET /v2/spaces/{space_id}/processing` shows what is queued, running, done and failed.
