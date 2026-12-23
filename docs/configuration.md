# Configuration

The settings most deployments change. The engine is configured with environment variables. [environment-variables.md](environment-variables.md) lists every variable with its default, generated from the source; `.env.example` has the same settings in `.env` form: the model settings first, the variables the Compose files read for themselves (images, memory limits, ports) last, and neither the Mirabase Cloud settings nor the ones this build ignores. This page covers the ones most deployments set.

The reference marks every variable **Required** (必需: an API deployment does not start, or a core feature fails, without it), **Common** (常用: what most deployments set: models, storage, the vector index, processes, limits) or **Advanced** (高级: tuning, optional features and special cases; leave it unset unless a page tells you to). Its first table lists the required and common ones. A new variable without a tier fails `node scripts/quality/env-reference.mjs --check`.

## Where to put settings

| Stack | Put settings in | Then run |
|---|---|---|
| The starter (`compose.quickstart.yml`, port 4010) | `.env` next to `compose.quickstart.yml` | `docker compose -f compose.quickstart.yml up -d --wait` |
| The one-machine Compose stack (`docker-compose.yml`, port 4010) | `.self-host/engine.env` | `docker compose up -d --wait` |
| The source stack (`pnpm dev:stack`, port 4379) | `.env.dev` at the repository root | `pnpm dev:stack` |
| Your own deployment | An env file (`docker run --env-file`), your process manager, or a Kubernetes Secret and the chart's `config` | Restart the engine processes |

- Both Compose stacks pass every variable in their file to the engine. `./scripts/setup-models.sh` writes the model settings there for you ([Models](#models)).
- The source stack writes its own complete configuration to `.dev-stack/engine.env` on every start and does not read `.env`.
- The engine itself does not load any file: when you run it yourself, pass the variables through your process manager, `docker run --env-file`, or `set -a; . ./.env; set +a`.
- In the starter and the one-machine Compose stack the engine runs in a container, where `127.0.0.1` is the container itself. A model server on your machine is `http://host.docker.internal:<port>` from there. The source stack runs the engine on the host, so `127.0.0.1` works.

> **`MIRABASE_API_KEY` on the server is not a tenant API key.** In the engine's environment it is the operator secret that protects `/metrics`; `/v2` and `/mcp` do not accept it. Clients use the same variable name for a tenant API key: the root key printed when a tenant is opened, or a narrower key issued with `POST /v2/api-keys`. Do not give the operator secret to clients, and do not put a tenant key in the server's environment.

## Required for the developer API

| Variable | Purpose |
|---|---|
| `MIRABASE_DEVELOPER_API=on` | Enables `/v2` and `/mcp`. The open-source server requires it; the operations endpoints (`/health`, `/ready`, `/metrics`, `/.well-known/mirabase`) are always served. |
| `MIRABASE_API_KEY` | In the engine's environment: the operator secret that protects `/metrics`. Not a tenant API key (see the note above). |
| `MIRABASE_DATABASE_URL` | Runtime connection to PostgreSQL, as a role without superuser or `BYPASSRLS`. |
| `MIRABASE_MIGRATION_DATABASE_URL` | Owner connection used by `migrate` only; API and worker processes do not need it. |
| `MIRABASE_DEVELOPER_BOOTSTRAP_DATABASE_URL` | Owner connection used by `developer-bootstrap-cli` only, to create a tenant and its root key. |
| `MIRABASE_JOB_NOTIFY_DATABASE_URL` | Optional: a direct (not pooled) connection for `LISTEN/NOTIFY` wake-ups; without it workers poll. |
| `MIRABASE_OBJECT_STORE_*` | `_DRIVER=s3` for an S3-compatible store (`_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_FORCE_PATH_STYLE`), or `_DRIVER=local` with `_LOCAL_DIR` for a directory on one machine (the starter). Both need `_KEY_SECRET` (keep it stable: it derives object names). |
| `MIRABASE_SEARCH_PROJECTION_STORE`, `MIRABASE_QDRANT_*`, `MIRABASE_PG_DENSE_*` | `qdrant` with `MIRABASE_QDRANT_URL` for indexed dense retrieval (`_API_KEY`, `_COLLECTION` and `_CENTROID_COLLECTION` are required when `NODE_ENV=production`; elsewhere the collection names have defaults). `pg` with `MIRABASE_PG_DENSE_SEARCH=on` for exact dense retrieval inside the engine, up to `MIRABASE_PG_DENSE_MAX_POINTS` chunks per search scope (the starter); without that switch `pg` retrieval is lexical only. `off` for lexical-only retrieval without a vector index. New Qdrant collections keep an int8 copy of the vectors in RAM and the original vectors on disk, and searches always rescore with the originals. `MIRABASE_QDRANT_QUANTIZATION=off` creates new collections with the old all-in-RAM layout but does not change existing ones: to go back on a quantized collection, first send `PATCH /collections/{name}` with `{"vectors": {"dense": {"quantization_config": "Disabled"}}}` (`node dist/ops/qdrant-storage-cli.js` prints it under `off`). A collection created before quantization is left as it is and each engine process logs `search_projection.collection_storage_outdated` once; convert it in place, while it keeps serving, with `node dist/ops/qdrant-storage-cli.js --apply --wait` in the engine image (recommended), or let the engine do it with `MIRABASE_QDRANT_STORAGE_MIGRATION=apply`. |
| `MIRABASE_ORPHAN_UPLOAD_CLEANUP_INTERVAL_SECONDS`, `MIRABASE_ORPHAN_UPLOAD_CLEANUP_BATCH_SIZE`, `MIRABASE_IDEMPOTENCY_SWEEP_BATCH_SIZE` | Required in processes that run workers (the default role does). |
| `MIRABASE_ACCOUNT_MEMORY_KEY_SECRET` | Fingerprints forgotten and corrected memories, so that distillation does not bring them back. Required when `NODE_ENV=production`; without it, forgetting or correcting a distilled memory returns `503`. `pnpm dev:stack` and `scripts/self-host.sh` generate one. |
| `MIRABASE_CAPTURE_ORIGIN_STORE` | Where the originals of texts, URLs and conversations go: `l0` (local disk under `MIRABASE_STORAGE_ROOT`, the default) or `object` (the object store). Use `object` in containers, whose disks are not kept; with `l0`, include that directory in your [backups](self-hosting.md#backups). |

`scripts/dev/stack.sh` shows a complete working set.

## Public address

`MIRABASE_PUBLIC_BASE_URL` is the URL clients use to reach this deployment's API, such as `https://kb.example.com`. `/llms.txt` names it, and every error's `remediation.doc_url` points at it. The engine never takes it from the request. Without it, those links are relative (`/llms.txt`). With the `local` object-store driver it is required: signed upload and download URLs point back at the engine at this address (the starter sets `http://127.0.0.1:4010`). Set it when you serve the API on a domain, for example behind the one-machine Compose stack's TLS proxy; the Helm chart sets it from `publicBaseUrl`, and the AWS template from `PublicBaseUrl` or the load balancer's address.

## Models

Mirabase uses up to five kinds of model. Two matter for most deployments; the starter and the one-machine Compose stack run the first one for you.

| Model | What it does | With nothing configured | Simplest way to turn it on |
|---|---|---|---|
| Embeddings | Search by meaning | **Works.** The starter and the one-machine stack run Qwen3-Embedding-0.6B on this machine's CPU (Apache-2.0, 1024 dimensions, 100+ languages including Chinese and English). No key. | Nothing to do. |
| LLM | Answers with citations, memories distilled from files and conversations, summaries | Answers return `503 answer_not_configured` and no memories are made, on the starter and on the one-machine stack alike. Files, versions and search work either way. | One provider key or a local Ollama, then `./scripts/setup-models.sh`. |
| OCR | Text in images and scanned PDFs | Those files are stored; their text is not extracted. PDFs and Office files with a text layer need no model. | Turned on by the same command when the provider has a vision model. |
| Transcription | Speech in audio and video | Those files are stored; their speech is not transcribed. | Turned on by the same command when the provider has a transcription API. |
| Reranker | Reorders the top results with a cross-encoder | Results are ordered by fused text and vector scores, which is the default everywhere. | Optional: see [Reranking](#reranking). |

### One command

```bash
export OPENAI_API_KEY=...          # or another provider below; skip this line for a local Ollama
./scripts/setup-models.sh          # the starter or the one-machine stack, whichever runs here
```

It looks for a provider key in your shell and for an Ollama or an LM Studio server on this machine, shows what it will configure and asks before writing; with no terminal attached it changes nothing unless you pass `--yes` or `--provider`. Then it writes the settings to the file in [the table above](#where-to-put-settings) (mode 0600; the key is never printed), restarts the engine and checks every model from inside the engine: a short call to each generation endpoint with the settings its step sends, then a summary and a memory extraction of a 6,000-character sample. The lines look like this (the figures vary):

```text
embeddings    ok       local:qwen3-embedding-0.6b, 1024 dimensions, 44 ms
llm           ok       deepseek-flash at api.deepseek.com (openai); for answers; max_tokens 2048, finish stop
llm           ok       deepseek-flash at api.deepseek.com (openai); for distillation, summaries; max_tokens 8192, finish stop
deep-summary  ok       deepseek-flash at api.deepseek.com (openai): summary of a 5,941-character sample: finish stop, 1,214 characters, 6.1 s
deep-distill  ok       deepseek-flash at api.deepseek.com (openai): memories from a 5,941-character sample: 9 memories (finish stop, 2,870 characters, 11.4 s), sample quote found, accuracy untested
reranker      off      none: results are ordered by the fused text and vector scores
ocr           off      none: images and scanned PDFs are stored, their text is not extracted
transcription off      none: audio and video are stored, their speech is not transcribed
```

With the Developer API enabled, `deep-distill` uses the first window of the sample document and the file extraction
prompt. A parsed response with no memory citing the sample event and a matching quote gets a warning. One matching
quote shows the model can return a citation. Check the facts, relation direction and dates separately on your own data.

Each `llm` line names what the endpoint is used for and the output cap it is sent with (a `for planning` line appears only when `MIRABASE_CONTEXT_PLANNER` is on, [Models](models.md#the-context-planner)). `failed` shows the provider's reason (a wrong model name or key is a 404 or 401 on that line, a setting the model refuses is `unsupported_parameter` with its name); `warn` means the model reasons at length even for a one-line reply, which can leave summaries and memories empty (see [Reasoning models](#reasoning-models)). `./scripts/setup-models.sh --check` runs the short calls alone and `--check --deep` adds the sample; `./scripts/self-host.sh doctor` includes the check and `doctor --deep` the sample. The script does not leave settings that failed in place. With the engine running it first checks the new settings from inside the engine without writing them: a wrong key, model name or address stops there, and `.env` (or `.self-host/engine.env`) and the running engine are untouched. After the write and the restart it runs the full check; when a model fails that, it puts the previous settings file back, restarts the engine with it and exits with a status other than 0 (`--no-rollback` keeps the new settings anyway, for a model you want despite a failed check). The exit status is 0 only when every configured model passed; in a pipeline such as `./scripts/setup-models.sh --yes | tee log`, read it with `set -o pipefail` or `${PIPESTATUS[0]}`, because the shell reports the last command's. For scripts and agents: `--yes` asks nothing and takes the first provider found, `--provider` names one, and every choice has a flag (`--help` lists them).

The presets are in `deploy/models/presets.json` (`./scripts/setup-models.sh --list-presets` prints them); their model names were checked on 2026-12-09 against each provider's public model, pricing and deprecation pages ([which ones](releasing.md#model-presets)). The maintainers have not yet run every preset with a live key, so the check after setup is what tells you yours works. Each preset also writes the settings its provider needs so that summaries and memories do not come back empty:

| What it finds | Answers, memories, summaries | Settings it adds | OCR | Transcription |
|---|---|---|---|---|
| `OPENAI_API_KEY` | `gpt-6-luna` | `LLM_REASONING_EFFORT=low`, `LLM_JSON_RESPONSE_FORMAT=json_object` | the same model | `whisper-1` |
| `ANTHROPIC_API_KEY` | `claude-haiku-4-5` | none | the same model | no |
| `GEMINI_API_KEY` or `GOOGLE_API_KEY` | `gemini-3.5-flash-lite` | none: Gemini 3 models always reason a little, see [Reasoning models](#reasoning-models) | the same model | no |
| `DASHSCOPE_API_KEY` (Singapore region; for a mainland-China key see [below](#dashscope-keys-from-mainland-china)) | `qwen3.7-flash` | `MIRABASE_SIDE_LLM_ENABLE_THINKING=off`, `LLM_JSON_RESPONSE_FORMAT=json_object` | DashScope's OCR model | DashScope's transcription model |
| `OPENROUTER_API_KEY` | `openai/gpt-6-luna` | `LLM_EXTRA_BODY={"reasoning":{"effort":"low"}}` | the same model | no |
| `MISTRAL_API_KEY` | `mistral-small-latest` | none | the same model | no |
| `GROQ_API_KEY` | `openai/gpt-oss-120b` | `LLM_REASONING_EFFORT=low`, `LLM_JSON_RESPONSE_FORMAT=json_object` | no | `whisper-large-v3-turbo` |
| `DEEPSEEK_API_KEY` | `deepseek-flash` | `LLM_REASONING_EFFORT=low`, `LLM_JSON_RESPONSE_FORMAT=json_object` | no | no |
| Ollama on `127.0.0.1:11434` (or at `OLLAMA_HOST`; on Linux see [Model servers on this machine](self-hosting.md#docker-compose-one-machine)) | the largest chat model it lists; it first checks that the server keeps a prompt of about 6,000 tokens ([Ollama](#ollama)) | `LLM_REASONING_EFFORT=none` for a model that thinks (`low` for gpt-oss), `LLM_JSON_RESPONSE_FORMAT=json_object`, `LLM_MAX_INFLIGHT=1` and longer waits ([Use a local model](local-models.md)) | no | no |
| LM Studio's server on `127.0.0.1:1234` (`--provider lmstudio`) | its one chat model, or the one named with `--llm-model`; the same context check | `LLM_REASONING_EFFORT=none` for a model that reasons when the server turns it off, `LLM_MAX_INFLIGHT=4` and longer waits ([Use a local model](local-models.md)) | no | no |
| Anything OpenAI-compatible | `--provider custom --llm-base-url URL --llm-model NAME --llm-api-key-env VAR` (`--llm-protocol anthropic` or `gemini` for an endpoint that speaks those APIs) | none | no | no |

Model names change; `--llm-model NAME` picks another, and the check tells you at once whether the provider accepts it. `--llm-base-url` with a named provider points its preset at a gateway that speaks the same API. The defaults are each provider's small general model: every file you write costs one or two calls for its summary and memories, and every answer one call. A real model in the starter also gets the 10 and 30 second delays described below instead of 0 and 0. OpenAI's deprecations page gives `whisper-1` a shutdown date of 2027-02-26: before then, set `MIRABASE_ASR_MODEL` to the replacement it names. Memories the starter's stand-in model made stay as they are (one per sentence of each file); a new model distils only text you write or change from then on. To start over, `docker compose -f compose.quickstart.yml down -v` deletes the starter's files and its key.

#### DashScope keys from mainland China

The `dashscope` preset, DashScope embeddings and DashScope's OCR and transcription call only the Singapore (international) region, and a key from the mainland-China (Beijing) region gets `401` there. With such a key, point the preset at the mainland endpoint and leave OCR and transcription off:

```bash
./scripts/setup-models.sh --provider dashscope --llm-base-url https://dashscope.aliyuncs.com/compatible-mode/v1 \
  --ocr off --transcription off
```

Embeddings go through the OpenAI-compatible lines below (`MIRABASE_EMBEDDING=local`, `MIRABASE_EMBED_URL=https://dashscope.aliyuncs.com/compatible-mode/v1`, `MIRABASE_EMBED_MODEL=text-embedding-v4`, `MIRABASE_EMBED_API_KEY`, and `MIRABASE_EMBED_BATCH_LIMIT=10`, the most that endpoint takes per call). Text in images works the same way through `openai-cli.js ocr` with a Qwen vision model in `MIRABASE_OCR_MODEL` ([OCR and transcription](#ocr-and-transcription)); DashScope's transcription has no mainland route here.

#### Windows without WSL

Without WSL, the starter's Compose commands and its demo run from PowerShell as written, and the model setup below runs in a container. The quickstart's clone line, its `eval` line and the `curl` examples are Bash, as are `scripts/install.sh` and the other scripts. In PowerShell, clone on two lines (Windows PowerShell 5.1 has no `&&`), start the starter, load its address and key into the session and run the demo:

```powershell
git clone --branch v0.11.8 --depth 1 https://github.com/mirabase/mirabase.git
cd mirabase
docker compose -f compose.quickstart.yml up -d --wait
docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env |
  ForEach-Object { if ($_ -match "^export (\w+)='(.*)'$") { Set-Item "env:$($Matches[1])" $Matches[2] } }
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

The `env` command sets `$env:MIRABASE_API_URL` and `$env:MIRABASE_API_KEY` for this session, which the SDK examples read. It is the root key: do not start coding agents from this session ([give each agent its own key](mcp.md#give-the-agent-its-own-key)). To run the `curl` examples, use WSL or Git Bash, or in PowerShell call `curl.exe` (in Windows PowerShell 5.1, `curl` is `Invoke-WebRequest`) with `$env:MIRABASE_API_URL` and `$env:MIRABASE_API_KEY` in place of `$MIRABASE_API_URL` and `$MIRABASE_API_KEY`, a backtick in place of the `\` at the end of a line, and a JSON body read from a file (`--data '@body.json'`): Windows PowerShell 5.1 drops the double quotes inside an argument it passes to `curl.exe`.

`setup-models.sh` needs Bash. Without WSL, the engine's image runs the same setup with the same presets. In PowerShell, in the checkout, with the starter's image built (the first `up` builds it):

```powershell
$env:DEEPSEEK_API_KEY = "..."      # the key of the provider you name below
docker compose -f compose.quickstart.yml run --rm --no-deps -v "${PWD}:/work" -e DEEPSEEK_API_KEY engine `
  node dist/ops/models-setup-cli.js --provider deepseek --env-path /work/.env
docker compose -f compose.quickstart.yml up -d --wait
docker compose -f compose.quickstart.yml exec engine node dist/ops/models-check-cli.js --deep
```

It writes the same block of `.env` as the script (the key is never printed) and names the same command for the files stored before the model was connected, then checks the new settings with a short call to each model and a summary and a memory extraction of a sample; the `up` applies them. `--provider ollama` uses an Ollama on this machine and checks its context first ([Ollama](#ollama)); `--provider lmstudio` does the same for an LM Studio server ([Use a local model](local-models.md)); without `--provider` it takes the first preset whose key variable reached the container with `-e`. `--provider stand-in` (no key, no `-e`) connects the starter's stand-in, which is not a language model: it is for the demo and the examples, as with the script. Other options: `--llm-model`, `--llm-base-url`, `--llm-api-key-env`, `--ocr off`, `--transcription off`; it leaves the embedder as it is. On Linux the same command needs `--user "$(id -u):$(id -g)"` after `run`, so that the container may write the mounted `.env`, but there `./scripts/setup-models.sh` is simpler. Native Windows: one outside report for the starter; not run by maintainers or in CI.

In the `models-check-cli.js` command, replace `--deep` with `--help` or `-h` to see the options without calling any model.
Unknown arguments also stop the check before any model call and return exit code 1.

### By hand

**LLM** (answers, memory distillation, summaries). Put these lines where [the table above](#where-to-put-settings) says and run the command next to it:

```dotenv
LLM_BASE_URL=https://api.example.com/v1
LLM_MODEL=your-model
LLM_API_KEY=...
LLM_PROTOCOL=openai                   # or anthropic, gemini
```

`LLM_FALLBACK_*` configures a second endpoint used when the first fails. [Generation models by role](providers.md#generation-models-by-role) gives answers, distillation and summaries their own models. With a model that reasons by default (DeepSeek, Qwen3, gpt-5 and later, gpt-oss, Gemini 3, thinking models on Ollama), add the settings in [Reasoning models](#reasoning-models), or summaries and memories may come back empty.

**Embeddings.** The bundled model is these lines (the one-machine stack has them in `.self-host/engine.env`; the starter sets them in `compose.quickstart.yml`):

```dotenv
MIRABASE_EMBEDDING=local
MIRABASE_EMBED_URL=http://embeddings:8080/v1
MIRABASE_EMBED_MODEL=qwen3-embedding-0.6b
```

The `embeddings` service runs it with llama.cpp. The first start downloads the model once (610 MiB, checked against a pinned SHA-256) into the `models` volume; it uses about 1.5 GiB of memory and embeds about 2,000 tokens per second with 4 threads on an Apple M-series laptop, and a few hundred on many desktops, WSL 2 machines and small VMs (one chunk at a time): a 200 KB text file can take a few minutes to become searchable. For a bulk import, choose a hosted embedder (`./scripts/setup-models.sh --embedding openai`) or a GPU ([Choosing models](#choosing-models)) before you load the data. It comes from Hugging Face; when Hugging Face fails, or stays under 500 KiB/s for a minute, the download continues from ModelScope. If neither is reachable where you are, `MIRABASE_EMBED_MODEL_URL` in `.env` names another copy of the same file; the checksum is checked either way. On the one-machine stack, after you change these lines by hand, apply them with `./scripts/self-host.sh up` rather than `docker compose up`: it also tells the download step which embedder is configured. On a machine without the memory for it, `MIRABASE_EMBEDDING=hash` is the offline choice: nothing is downloaded, and search ranks by shared words rather than by meaning (the source stack, `pnpm dev:stack`, starts this way).

Any other OpenAI-compatible `/embeddings` endpoint works, hosted or local (`./scripts/setup-models.sh --embedding openai` or `dashscope` writes the first two below):

```dotenv
MIRABASE_EMBEDDING=local
MIRABASE_EMBED_URL=http://host.docker.internal:8000/v1   # a server on your machine, seen from the engine's container
MIRABASE_EMBED_MODEL=your-embedding-model
MIRABASE_EMBED_API_KEY=...            # if the endpoint needs one
```

> **Choose the embedding model before you load real data.** Vectors from two models cannot be compared, so after a change the workers re-embed everything in the background, and search by meaning misses old files until they finish. `GET /v2/spaces/{space_id}/processing` shows how far that is: while passages of the Space wait, it carries `reembedding` with the Entries (`pending`) and passages still to embed, and the field is gone when the Space is done (the Entries stay `ready` and searchable by words throughout, so `counts` does not change). The engine log has one line at the end, `reembedded N stale chunks`. A model with **another vector size** (not 1024) also needs `MIRABASE_EMBED_DIM` and, on the one-machine stack, new names in `MIRABASE_QDRANT_COLLECTION` and `MIRABASE_QDRANT_CENTROID_COLLECTION`: the engine refuses to start against a collection of the old size. [Changing the embedding model](providers.md#embedding) has the steps.

The engine probes the endpoint at startup; if the vectors do not have the configured size, it keeps serving reads but rejects writes with `503` until the configuration is fixed.

**When memories appear.** Memories are distilled from a file or a conversation in the background, after it is searchable.
The summary and distillation start `MIRABASE_AUTO_SUMMARIZE_DELAY_SECONDS` and `MIRABASE_AUTO_DISTILL_DELAY_SECONDS`
after the write; both are counted from the write.
Writes that arrive while a step waits are folded into one model call. The source stack, the one-machine Compose stack
(`scripts/self-host.sh`) and the hosted service use 10 and 30 seconds, so a conversation's memories appear about
half a minute after it is stored, plus the model's time. So does the starter (with the stand-in, which costs nothing,
`./scripts/setup-models.sh --provider stand-in` sets both to 0). Without these variables the engine waits 90 and 120 seconds (about two minutes), which suits
an editor that saves every few seconds. A write's status (`GET /v2/versions/{version_id}/status`, or
`processing.wait` in the SDKs) reaches `processed` once distillation has ended.

**Memories next to the passages they came from.** With `MIRABASE_MEMORY_EVIDENCE=on`, a search hit or context item
carries the memory extracted from its passage (`memory`), with the value that replaced it when a later sentence did, and
conversations are distilled window by window. It is one of the [optional layers](#optional-layers) that the starter,
the one-machine Compose stack, the Helm chart and the AWS template turn on, as Mirabase Cloud does. The engine itself
and the source stack leave it off. Distilling a long conversation window by window makes more model calls; to go back,
set `MIRABASE_MEMORY_EVIDENCE=off` in the stack's settings (the table above) and restart.

**Overlapping windows.** When two windows report the same fact for the same start time, the engine combines their
sources. It ignores differences in case, whitespace and a final full stop. It keeps signs and symbols so that
`+15%` and `-15%`, or `C++` and `C#`, keep separate evidence and relations.

**When a memory applies.** A memory written without `applies_when` gets its cues from the same model after it is
published (`MIRABASE_AUTO_CUES`, on by default; it starts `MIRABASE_AUTO_CUES_DELAY_SECONDS` after the publish, 15 by
default). Cues the writer gives are kept as they are, and no model is asked. A write's status does not wait for this
step.

Every model and tool sits behind a typed port with built-in adapters (OpenAI-compatible, TEI and others); anything else can be added as a plugin module. See [Providers and plugins](providers.md).

### Reasoning models

Many current models reason before they answer: DeepSeek, Qwen3, OpenAI's gpt-5 and later models, gpt-oss, Gemini 3, and the thinking models on Ollama. The reasoning counts toward the output cap of each call. On this server an answer that inherits `LLM_*` is capped at 2048 tokens (`MIRABASE_DEVELOPER_ANSWER_MAX_TOKENS`, `openai` protocol), and summaries and memories at 8192 (`MIRABASE_SIDE_LLM_MAX_TOKENS`, which goes up to 32768). A model that spends the cap on reasoning returns no text: the engine log shows `empty completion (finish_reason=length, reasoning_chars=…)` and the summary or the memories are missing. The presets turn reasoning down already. `./scripts/setup-models.sh --check --deep` shows whether a configuration holds on a real summary and memory extraction.

| Provider | Less reasoning |
|---|---|
| DeepSeek | `LLM_REASONING_EFFORT=low`; or turn it off for summaries and memories only with `MIRABASE_SIDE_LLM_EXTRA_BODY={"thinking":{"type":"disabled"}}` |
| DashScope (Qwen3) | `MIRABASE_SIDE_LLM_ENABLE_THINKING=off`: DashScope's own `enable_thinking` field, which other providers ignore or refuse |
| OpenAI, gpt-5 and later | `LLM_REASONING_EFFORT=low`. Each model's page at OpenAI lists the values it takes (`gpt-6-luna`: `none`, `low`, `medium` and higher, not `minimal`). Leave `LLM_TEMPERATURE` unset: OpenAI's reasoning models do not all accept it |
| OpenRouter | `LLM_EXTRA_BODY={"reasoning":{"effort":"low"}}` (OpenRouter's own field, for any model it routes) |
| Groq, gpt-oss | `LLM_REASONING_EFFORT=low`: gpt-oss cannot turn reasoning off |
| Gemini 3 | No setting: reasoning cannot be turned off, and the `gemini` protocol sends no field for it. If summaries come back empty, raise `MIRABASE_SIDE_LLM_MAX_TOKENS` or put a model that does not reason in `LLM_*` |
| Ollama | `LLM_REASONING_EFFORT=none` for a model that thinks (`low` for gpt-oss) |
| LM Studio | `LLM_REASONING_EFFORT=none` where the server turns reasoning off for it (the setup checks); the engine drops a `<think>` block at the start of a reply either way |
| Any other | `{prefix}EXTRA_BODY` merges a JSON object into the request body (it may not set `model`, `messages` or `stream`), for a provider's own switch; `{prefix}MAX_TOKENS_FIELD=max_completion_tokens` for a gateway in front of OpenAI's reasoning models |

`LLM_JSON_RESPONSE_FORMAT=json_object` (`openai` protocol, where the provider accepts it) makes the memory extraction reply in parseable JSON; without it a model can wrap the JSON in prose, and the engine log shows `extraction malformed: <reason>`. The most robust setup gives summaries and memories a configuration without reasoning and keeps reasoning for answers, in their own group ([Generation models by role](providers.md#generation-models-by-role)):

```dotenv
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_MODEL=deepseek-flash
LLM_API_KEY=...
LLM_JSON_RESPONSE_FORMAT=json_object                            # memories come back as JSON
MIRABASE_SIDE_LLM_EXTRA_BODY='{"thinking":{"type":"disabled"}}'   # no reasoning for summaries and memories
LLM_ANSWER_BASE_URL=https://api.deepseek.com/v1                 # answers keep some reasoning, with room for it
LLM_ANSWER_MODEL=deepseek-flash
LLM_ANSWER_API_KEY=...
LLM_ANSWER_REASONING_EFFORT=low
LLM_ANSWER_MAX_TOKENS=8192
```

[Environment variables](environment-variables.md) lists each of these per group (`LLM_`, `LLM_ANSWER_`, `LLM_DISTILL_` and their fallbacks).

### Ollama

Ollama gives OpenAI-style calls the server's context size, 4,096 tokens by default on a machine with less than 24 GiB of GPU memory, and drops the start of a longer prompt without an error. A memory extraction (about 2,700 tokens of instructions and up to 6,000 characters of text) and an answer (up to 4,000 tokens of context) do not fit, and what gets dropped is the instructions. Give the server a context of **16384 tokens or more**, one of these ways:

- the Ollama app (macOS, Windows): Settings, Context length, 16k or more;
- the Linux service: `sudo systemctl edit ollama`, add `[Service]` and `Environment="OLLAMA_CONTEXT_LENGTH=16384"`, then `sudo systemctl restart ollama`;
- `ollama serve` started by hand: `OLLAMA_CONTEXT_LENGTH=16384 ollama serve`;
- one model only: a Modelfile with `FROM qwen3:8b` and `PARAMETER num_ctx 16384`, then `ollama create qwen3-16k -f Modelfile`, and use `qwen3-16k`.

`./scripts/setup-models.sh --provider ollama` sends one prompt of about 6,000 tokens first and stops, with these instructions and nothing changed, when the server keeps less. It picks the largest chat model Ollama lists; for memories that are reliably well-formed JSON, use a model of 7-8B parameters or more (the script warns below 7B). `qwen3:8b` is a good start: it thinks before every reply by default, so the script writes `LLM_REASONING_EFFORT=none` for it and for every model whose `ollama show` lists thinking, and `LLM_JSON_RESPONSE_FORMAT=json_object` for all. It also writes `LLM_MAX_INFLIGHT=1`, the number of requests Ollama answers at once by default, and longer waits; [Use a local model](local-models.md) explains both and when to raise the first.

### Choosing models

What to run where. None of these rows has been run end to end by the maintainers; the one figure that was taken is the bundled embedder's speed on an Apple M-series laptop.

| Machine | Answers, summaries, memories | Embeddings | Reranker, OCR, transcription | Checked |
|---|---|---|---|---|
| Laptop, CPU only | A hosted API (below): a local chat model on the CPU takes tens of seconds per reply | The bundled Qwen3-Embedding-0.6B (1024 dimensions), a few hundred tokens per second on many CPUs | Hosted, or none | The embedder: on the CPUs above. The rest: untested |
| Mac with Apple Silicon | Ollama with a 7-8B model or larger (`qwen3:8b`), context 16384 | `llama-server` run natively, which Docker cannot do on a Mac's GPU (below) | Hosted, or none | The embedder speed: on an M-series laptop. The rest: untested |
| Linux or Windows with an NVIDIA GPU | Ollama with a 7-8B model or larger, context 16384 | The bundled model on the GPU: `compose.gpu.yml` (below) | Local recipes (below) | Untested |
| Any machine, hosted API | A preset from the table above | The bundled model, or `--embedding openai` (1024 dimensions) for bulk imports | The provider's, where the preset has them | Presets: model names checked against the providers' lists, not run with a live key |
| Air-gapped | Ollama or any OpenAI-compatible server on the network | The bundled model (copy the file once with `MIRABASE_EMBED_MODEL_URL`) | Local recipes (below) | Untested |

**Embeddings on a Mac's GPU.** Docker on a Mac cannot use Metal, so run the same model natively with llama.cpp (`brew install llama.cpp`), under the same alias so nothing is re-embedded:

```bash
llama-server --model Qwen3-Embedding-0.6B-Q8_0.gguf --alias qwen3-embedding-0.6b --embeddings --pooling last \
  --ctx-size 8192 --parallel 4 --port 8080
```

Then set `MIRABASE_EMBED_URL=http://host.docker.internal:8080/v1` where [the table above](#where-to-put-settings) says. The engine still labels the vectors `local:qwen3-embedding-0.6b`, so the existing ones stay valid. The GGUF file is the one in the `models` volume, or the same file from [Qwen3-Embedding-0.6B-GGUF](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF).

**Embeddings on an NVIDIA GPU.** `docker compose -f compose.quickstart.yml -f compose.gpu.yml up -d --wait` runs the starter's embedder with llama.cpp's CUDA image, every layer on the GPU and four requests at a time, and raises `MIRABASE_EMBED_BATCH_LIMIT` to 32 and `MIRABASE_EMBED_MAX_INFLIGHT` to 4. It needs the NVIDIA Container Toolkit (Linux) or Docker Desktop with WSL 2 (Windows). Untested.

**Local reranker, OCR and transcription** (each untested):

- Reranker: Text Embeddings Inference with a `BAAI/bge-reranker-v2-m3` model, then `MIRABASE_RERANK=tei` and `MIRABASE_RERANK_URL`. The score floor `MIRABASE_RERANK_MIN_SCORE` (0.1) suits the hosted rerankers: set it from your own results, or to `off`.
- OCR: an Ollama vision model (for example `qwen2.5vl:7b`) through `MIRABASE_OCR_CMD=node /app/dist/recognition/openai-cli.js ocr {input}`, with `MIRABASE_OCR_BASE_URL=http://host.docker.internal:11434/v1` and `MIRABASE_OCR_MODEL`.
- Transcription: any server with an OpenAI-compatible `/audio/transcriptions` endpoint (for example a faster-whisper server) through `MIRABASE_WHISPER_CMD=node /app/dist/recognition/openai-cli.js asr {input}`, with `MIRABASE_ASR_BASE_URL` and `MIRABASE_ASR_MODEL`.

### Reranking

`MIRABASE_RERANK=openai` or `tei` with `MIRABASE_RERANK_URL` for a self-hosted or OpenAI-compatible reranker; `jina` or `dashscope` for those hosted APIs; `none` to turn it off. Without a reranker, results are ordered by fused lexical and dense scores.

### OCR and transcription

Images and audio are recognized by commands that the engine runs in its own environment (inside the container, when you use the image): `MIRABASE_OCR_CMD` and `MIRABASE_WHISPER_CMD`, with `{input}` replaced by the file path. The image ships two, and `setup-models.sh` picks between them. `openai-cli.js` refuses a plain `http://` base URL to a host outside this machine and its private network when it has an API key to send: use `https://` there.

| Command | Works with | Settings |
|---|---|---|
| `node /app/dist/recognition/openai-cli.js ocr {input}` | Any OpenAI-compatible chat endpoint whose model reads images | `MIRABASE_OCR_BASE_URL`, `MIRABASE_OCR_MODEL`, `MIRABASE_OCR_API_KEY`; each defaults to the `LLM_*` value |
| `node /app/dist/recognition/openai-cli.js asr {input}` | Any OpenAI-compatible `/audio/transcriptions` endpoint | `MIRABASE_ASR_BASE_URL`, `MIRABASE_ASR_API_KEY` (default: the `LLM_*` values), `MIRABASE_ASR_MODEL` (default `whisper-1`) |
| `node /app/dist/recognition/dashscope-cli.js ocr {input}` and `asr {input}` | DashScope, Singapore region | `DASHSCOPE_API_KEY` |

The image has ffmpeg and poppler, which these commands use to decode images, split long audio and render PDF pages. Your own command works too: it prints JSON on standard output in the shapes defined in `apps/mirabase-engine/src/adapters/recognition-schemas/`, exits 75 when the provider rate-limits and 65 when the file can never be recognized.

### Typed knowledge

Set `MIRABASE_DEVELOPER_API=on` and `MIRABASE_KNOWLEDGE_MAP=on` on both the API and the worker. Set
`MIRABASE_KNOWLEDGE_ONTOLOGY` to the same mode on both and restart them.

| Mode | Extract on processing | Offer entity cards to the context compiler |
| --- | --- | --- |
| `off` (default) | No | No |
| `shadow` | Yes | No |
| `on` | Yes | Yes, within the caller's scope |

To try it in `on` mode, write this text to a project file such as `/contracts/purchase.md` and let the
worker finish processing it. Use a key that can read that file.

```text
合同编号：CY-001
合同名称：采购合同
到期日：2026-06-30
续签负责人：张伟
```

Send this body to `POST /v2/retrieval/context`. Look for `selected_by: "knowledge_entity"` and the
source version in the returned items. The regular passage search can also return the file in all three modes.

```json
{"task":"采购合同 CY-001 什么时候到期？谁负责续签？","tier":"standard","render":"compact"}
```

The built-in extractor recognizes explicit English and Chinese fields and a limited set of full sentences
such as "Alice Chen reports to Bob Li." Separate field records with a blank line. Contracts, dates, amounts,
parties, owners, employees, reporting lines and departments are supported. A recognized field must pass the
type and identity checks. Use ISO calendar dates or timestamps with a time zone for validity bounds.
The validator accepts years 0001–9999 both as written and in UTC, offsets up to ±15:59, and precision
through milliseconds. It rejects finer nonzero fractions so that card reads preserve the original window.
Unverified claims keep their source spans and versions. Check them against the original before acting.

For example, `Employee: Alice Chen | Manager: Bob Li` and `Alice Chen reports to Bob Li.` produce the
same directed reporting relationship. A contract's execution contact (`经办人`), renewal owner and
unspecified owner carry different responsibility categories. Keep the category when evaluating a relation.
The regression suite compares literal subject, predicate and object across 60 synthetic development cases
and checks the evidence spans. Run it with the command below. Its score measures those patterns only.
It cannot estimate accuracy on a new customer's records.

```sh
pnpm --filter @mirabase/engine exec vitest run --config vitest.unit.config.ts src/ontology/extract
```

For a separate evaluation, save a UTF-8 JSON array like this in `cases.json` outside version control.
Label every directed relation in scope, with empty lists for negative examples. The four predicates are
`reports_to`, `member_of`, `part_of` and `responsible_for`. Use the exact entity display names. This
comparison does not score qualifiers, dates, entity resolution across records or evidence spans.

```json
[
  {"lang":"en","text":"Lee Chan reports to Ava Song.","triples":[["Lee Chan","reports_to","Ava Song"]],"predicted":[]},
  {"lang":"zh","text":"周明不负责合同 A-2。","triples":[],"predicted":[]}
]
```

Run the first two commands to score the current build. To compare another extractor, record its outputs
in each row's `predicted` array and use the last command. Both modes run locally and report micro precision,
recall and F1 overall and by language. Counts use unique directed triples per document. A zero denominator
returns `null`. Freeze the labels before comparing systems and reserve fresh documents for final testing.

```sh
pnpm --filter @mirabase/engine build
node scripts/quality/ontology-relations.mjs cases.json
node scripts/quality/ontology-relations.mjs cases.json --recorded
```

- The worker processes project files, notes and web documents. Private memory, task records and documents
  excluded from memory processing do not supply typed facts. Manual and other extractors' records are left intact.
- This extractor makes no model calls. It skips ambiguous records and code fences. It declines a document over
  131,072 UTF-16 code units, a non-code line over 512 units or more than 256 recognized fields. Free-form prose
  outside the supported patterns may yield no cards. The full document remains available to ordinary search.
- Switching modes does not backfill or erase stored records. To process an older entry, use the existing
  `POST /v2/entries/{entry_id}/reprocess` operation. This creates a new version and runs normal processing,
  including any configured model calls and their costs. To stop serving and extracting cards, switch to `off`.

## Optional layers

Seven parts of Mirabase are switches of the deployment. The engine leaves each off unless its variable is `on`. A
self-hosted install turns them on as Mirabase Cloud runs them, so the API, the MCP tools and the console show the same
things in both: the first six from the first start, because they need no model of their own, and the last once a
chat model has passed its check.

| Variable | What it adds | Model calls | Self-hosted default |
|---|---|---|---|
| `MIRABASE_KNOWLEDGE_MAP` | The knowledge layer: a map of what a Space holds, knowledge items with their evidence, table aggregates, the source dossier | None | `on` |
| `MIRABASE_MEMORY_LINKING` | Relations between memories: related memories and the memory graph | None | `on` |
| `MIRABASE_MEMORY_PROFILE` | The profile of a Space, a view of its memories | None | `on` |
| `MIRABASE_EXPERIENCE` | Task records: the steps an agent took, kept as versioned files | None | `on` |
| `MIRABASE_MEMORY_EVIDENCE` | Search hits and context items carry the memory extracted from their passage; conversations are distilled window by window | No new kind of call; more calls to the chat model on long conversations | `on` |
| `MIRABASE_MEMORY_DREAMING` | Memory dreaming: background consolidation that checks the quotes of extracted memories and reports unused ones | None. Its model-judged stage, the only one that proposes merges and corrections for review, is a separate switch, `MIRABASE_MEMORY_DREAM_D4`, which stays off ([Models](models.md)) | `on` |
| `MIRABASE_KNOWLEDGE_TOPICS` | Topics in the knowledge map | Yes, one short call per new or changed topic | `on` after `models` has checked a chat model |

Where the defaults are set, and how to change one:

| Deployment | The first six | Turn one off |
|---|---|---|
| Starter (`compose.quickstart.yml`) | On in the Compose file | `MIRABASE_KNOWLEDGE_MAP=off` in `.env`, then `docker compose -f compose.quickstart.yml up -d --wait` |
| One-machine stack (`scripts/self-host.sh`) | Written to `.self-host/engine.env` by the first `up` | Set the line to `off`, then `./scripts/self-host.sh up` |
| Kubernetes (Helm chart) | `config` in `values.yaml` | `--set config.MIRABASE_KNOWLEDGE_MAP=off`, or the same key in your values file |
| AWS template | The parameters `KnowledgeMap`, `MemoryLinking`, `MemoryProfile`, `Experience`, `MemoryEvidence`, `MemoryDreaming` | Set the parameter to `off` |

`./scripts/self-host.sh models` and `./scripts/setup-models.sh` add `MIRABASE_KNOWLEDGE_TOPICS=on` to the settings
file after a real chat model has answered the check, and restart the engine once more. With the stand-in, with no
model, or when the check fails, it is not added; a line that already names it, set or commented out, is left as it is
and the setup says so. On Kubernetes and AWS, add the variable yourself once the deployment has a chat model.

**An install from before these defaults.** `.self-host/engine.env` is written once and is yours afterwards, so an
existing install does not change by itself. The next `./scripts/self-host.sh up` appends the layers the file does not
name and prints each line it added; `./scripts/self-host.sh upgrade-env` does only that, without starting anything. A
line that names a layer is never changed, whatever its value, and a line you commented out is not added back. Run
`./scripts/self-host.sh models` again to add the layer that calls the chat model.

`GET /.well-known/mirabase` lists what a deployment runs in `features` (`experience`, `key_reveal`, `knowledge_map`,
`knowledge_topics`, `memory_dreaming`, `memory_linking`, `memory_profile`); the console reads that list to decide which
pages and panels to show. Task records have no page of their own: they are files in `/.mirabase/tasks/`. The Knowledge
page is always listed and, with the layer off, names the setting to change.

## Processes

| Variable | Purpose |
|---|---|
| `MIRABASE_ROLE` | `all` (default), or a comma-separated subset of `ingest` (write routes), `retriever` (read routes) and `worker` (background jobs). `ingest,retriever` runs the HTTP API without workers. |
| `MIRABASE_WORKERS` | Worker loops for text and indexing jobs, per process (1–16, default 4). Two more groups handle images and audio (`MIRABASE_MEDIA_WORKERS`) and memory and summaries (`MIRABASE_ENRICH_WORKERS`); each defaults to 2, or to 1 when the pool cannot hold 2. The database pool (`MIRABASE_DB_POOL_SIZE`, default 10) must hold the loops of all three groups plus 4; startup fails otherwise. With the default pool of 10 and 4 workers, the media and memory groups start at 1 each; set `MIRABASE_DB_POOL_SIZE` to 12 or more for 2. |
| `MIRABASE_HOST`, `MIRABASE_PORT` | Listen address (default `127.0.0.1:4010`) |
| `MIRABASE_LOG_LEVEL` | `info` by default; logs are JSON and redact secrets |

## Limits

The engine protects itself with per-key request rates, concurrency slots and per-tenant quotas. You set them with the `MIRABASE_DEVELOPER_*` variables; [Environment variables](environment-variables.md) lists each one with its default. The ones you are most likely to change:

| Variable | Default | Limits |
|---|---|---|
| `MIRABASE_DEVELOPER_READ_RPM`, `MIRABASE_DEVELOPER_WRITE_RPM` | 1200, 120 | Requests per minute per key |
| `MIRABASE_DEVELOPER_TENANT_STORAGE_BYTES` | no limit | Stored bytes per tenant |
| `MIRABASE_DEVELOPER_SPACE_STORAGE_BYTES` | no limit | Stored bytes per Space |
| `MIRABASE_DEVELOPER_TENANT_WRITES_PER_MONTH` | no limit | Writes per tenant per calendar month |
| `MIRABASE_DEVELOPER_SPACE_WRITES_PER_MONTH` | no limit | Writes per Space per calendar month |
| `MIRABASE_DEVELOPER_TENANT_SPACES` | 10,000 | Spaces per tenant |

Rate limits are counted per process by default. With `MIRABASE_DEVELOPER_SHARED_LIMITS=on` (the Helm chart's and the AWS template's default), API replicas share them through the database and fall back to per-process counting on a database error.
The four storage and monthly-write quotas have no limit unless you set one (a positive integer; `0` also means no limit), whether the variable is unset or set to `0`; every deployment file in this repository (the starter, `scripts/self-host.sh`, the Helm chart and the AWS template) also sets them to `0` explicitly. Usage is still counted (`GET /v2/usage` reports it), a figure without a limit has no `limit` field, and `GET /v2/limits` leaves that limit out. The other defaults are safety limits for the deployment itself. Every other limit must be a positive integer, and a malformed value stops startup instead of falling back to the default.
