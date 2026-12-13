# Use a local model

A local model is a language model served on your own hardware, by Ollama, LM Studio or any other OpenAI-compatible server (llama.cpp's `llama-server`, vLLM). A self-hosted engine uses it for answers, summaries and memories exactly as it uses a hosted provider: nothing else about the deployment changes, and no file leaves your machine for a model. This page covers connecting one, the settings that matter for it, and what goes wrong most often. [Models and what gets installed](models.md) lists every model role; [Configuration](configuration.md#models) has every setting.

## Connect a model server

One command finds the server, checks it and writes the settings:

```bash
./scripts/setup-models.sh --provider ollama       # Ollama on 127.0.0.1:11434, or at OLLAMA_HOST
./scripts/setup-models.sh --provider lmstudio     # LM Studio's server on 127.0.0.1:1234
```

Without `--provider` the script lists what it found (provider keys in your shell, an Ollama, an LM Studio server) and asks. `--llm-model NAME` picks the model. On Windows without WSL the engine's own command does the same: [Windows without WSL](configuration.md#windows-without-wsl), with `--provider ollama` or `--provider lmstudio`.

Before it writes anything, the script sends the server one prompt of about 6,000 tokens. A server that keeps less than that stops the setup with the instructions under [Context size](#context-size) and nothing changed. Then it writes these lines, restarts the engine and runs the usual check ([One command](configuration.md#one-command)):

| | `--provider ollama` | `--provider lmstudio` |
|---|---|---|
| Before you run it | Install [Ollama](https://ollama.com) and pull a chat model: `ollama pull qwen3:8b` | Install [LM Studio](https://lmstudio.ai), download a chat model and start the server: Developer, Start server, or `lms server start` |
| `LLM_BASE_URL` | `http://host.docker.internal:11434/v1` | `http://host.docker.internal:1234/v1` |
| `LLM_MODEL` | the largest chat model Ollama lists | the server's one chat model; with several, the one you name with `--llm-model` |
| `LLM_API_KEY` | `local` (the server checks no key) | `local` |
| [`LLM_MAX_INFLIGHT`](#how-many-requests-at-once) | `1` | `4` |
| Reasoning | `LLM_REASONING_EFFORT=none` for a model that thinks (`low` for gpt-oss) | `LLM_REASONING_EFFORT=none` when the model reasons and the server turns it off for that value; otherwise nothing, and the script says so |
| JSON mode | `LLM_JSON_RESPONSE_FORMAT=json_object` | not written: LM Studio does not take `json_object` |
| [Waits](#waits) | `LLM_IDLE_TIMEOUT_SECONDS=600`, `MIRABASE_DEVELOPER_ANSWER_DEADLINE_MS=120000` | the same |

For memories that are reliably well-formed JSON, use a model of 7-8B parameters or more.

Another OpenAI-compatible server takes `--provider custom --llm-base-url http://host.docker.internal:8000/v1 --llm-model NAME`; add the settings on this page to the settings file by hand ([Where to put settings](configuration.md#where-to-put-settings)).

The engine runs in a container, so the server's address is `http://host.docker.internal:<port>`, not `127.0.0.1`. On Docker Desktop that reaches a server listening on `127.0.0.1`. On Linux it does not: make Ollama listen on Docker's bridge address ([Model servers on this machine](self-hosting.md#docker-compose-one-machine)), and in LM Studio turn on Serve on Local Network in the server settings. Either one opens the server to more than this machine, so keep it behind a firewall.

## How many requests at once

`LLM_MAX_INFLIGHT` tells the engine how many requests the model server handles at the same time. A hosted provider handles as many as you send. A local server handles a fixed number and queues or refuses the rest, so the engine needs to know the number:

- **Unset** (the default): the engine does not hold requests back, and a file's extraction windows are sent one after another. This is right for a hosted provider.
- **Set**: the engine sends at most that many requests to the endpoint at a time and queues the rest itself. A long file's extraction windows are sent that many at a time, and the number of files distilled at once follows it (`MIRABASE_DISTILL_CONCURRENCY`, when set, still decides that). With a value of 2 or more, one slot is kept for answers and searches, so a large import does not make a person wait behind it.

Set it to what the server is configured for:

| Server | Its own setting | Default |
|---|---|---|
| Ollama | `OLLAMA_NUM_PARALLEL`, the requests one loaded model answers at once | 1 |
| LM Studio | Max Concurrent Predictions, chosen when the model is loaded | 4 |
| `llama-server` | `--parallel` | see its `--help` |
| vLLM | none: it batches the requests it gets | measure; leave `LLM_MAX_INFLIGHT` unset to start |

A value above the server's own number gains nothing: the extra requests wait in the server's queue, where the engine cannot put an answer ahead of an import. Each parallel request also needs its own context in the server's memory, so raising the server's number on a machine that is already full makes every request slower.

The setting exists per endpoint, like the other `LLM_*` settings: `LLM_DISTILL_MAX_INFLIGHT` for a separate distillation model, `LLM_ANSWER_MAX_INFLIGHT` for a separate answer model ([Generation models by role](providers.md#generation-models-by-role)). Two endpoints with the same address and model share one limit.

With `LLM_MAX_INFLIGHT=1` (the Ollama preset) the engine distills one file at a time, and other files wait their turn in the queue. The two enrichment workers (`MIRABASE_ENRICH_WORKERS`) are shared by summaries, classification and distillation, so with a slow model a summary can also take a worker for minutes. Files of different Spaces take turns, so a large import into one Space does not hold back the others. On a CPU, a 7-8B model writes a few words per second, and distilling a long file can take tens of minutes; check the speed with `./scripts/setup-models.sh --check --deep` before a large import, and use a smaller model, a GPU or a hosted model if it is too slow.

## Context size

A memory extraction is about 2,700 tokens of instructions and up to 6,000 characters of text, and an answer carries up to 4,000 tokens of context. Both servers load a model with 4,096 tokens by default on most machines and drop the start of a longer prompt, which is where the instructions are. Give the model **16384 tokens or more**:

- Ollama: [Ollama](configuration.md#ollama) lists the four ways (the app's settings, `OLLAMA_CONTEXT_LENGTH`, a Modelfile).
- LM Studio: My Models, the model's settings, Context Length; or `lms load <model> --context-length 16384`. Load the model again afterwards.

## Reasoning

A model that reasons before every reply spends most of a local machine's time on text the engine does not use. The presets turn it off where the server has a switch. Where it stays on:

- The engine drops a `<think>…</think>` block at the start of a reply, so reasoning that a server sends inline does not end up in an answer, a summary or a memory. A reply that opens the tag and never closes it is kept as it is.
- The reasoning still counts toward the output cap of the call. If summaries or memories come back empty, see [Reasoning models](configuration.md#reasoning-models).

## Waits

A local server sends nothing while it loads a model into memory and while it reads a long prompt. Two settings give it time:

| Setting | Default | The presets write | What it is |
|---|---|---|---|
| `LLM_IDLE_TIMEOUT_SECONDS` | 120 | 600 | How long the engine waits for the next piece of a reply before it gives the call up. From 10 to 1800. |
| `MIRABASE_DEVELOPER_ANSWER_DEADLINE_MS` | 20000 | 120000 | How long an answer may take in all before the API returns without one. |
| `MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS` | 1800 | not written | How long one file's memory distillation may take in all, including time its calls wait for a free model slot (`LLM_MAX_INFLIGHT`). A run that reaches it stops, frees its place for the next file, and is tried again later with the code `distill_deadline_exceeded`; the parts of a long conversation or a long file already distilled are kept. 0 turns the limit off; values above 2147483 (about 24.8 days) are capped there. |

An answer deadline you set in the settings file yourself stays: the presets do not write over it, and a later run of the script does not remove it.

To keep the first request after a pause from loading the model again, keep it in memory: `OLLAMA_KEEP_ALIVE=-1` for Ollama; in LM Studio, load the model yourself (a model loaded by the first request is unloaded again after its idle time).

## When something goes wrong

| What you see | Cause and fix |
|---|---|
| `cannot reach the model server at host.docker.internal:11434 (ECONNREFUSED): is it running, and does it listen on an address the engine can reach?` | The server is not running, or it listens on `127.0.0.1` only and the engine's container cannot reach that (Linux). See the last paragraph of [Connect a model server](#connect-a-model-server). |
| The setup stops with `kept only 4096 of the prompt's ~6,000 tokens` | The model's context is too small: [Context size](#context-size). |
| The engine log shows `llm.json_mode_refused` once | The server refused `response_format`. The engine sent the request again without it, the server accepted that, and the engine leaves the field out for that endpoint until it restarts. Nothing to do; to stop the first refused call, remove `LLM_JSON_RESPONSE_FORMAT`. |
| The engine log shows `extraction malformed` | The model wrapped its JSON in prose or cut it short. Use a model of 7-8B parameters or more. |
| An answer comes back `abstained` with `reason: "deadline_exceeded"` after 20 seconds | The answer deadline: [Waits](#waits). |
| Imports are slow and the machine is idle between calls | The server handles more requests than the engine sends: raise the server's parallel setting if memory allows, and set `LLM_MAX_INFLIGHT` to match. |
| One distillation stays `running` for a long time while others wait in `queued` | The model is too slow for the length of the file. After `MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS` (30 minutes) the run stops and the next file starts; `GET /v2/queue` shows the queue ([Queue operations](queue-operations.md)). Use a smaller or faster model, or raise the limit if the model is only a little too slow. |
| A distillation job fails with `distill_deadline_exceeded` | The same cause: the run took longer than `MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS`. It is tried again after a delay, up to the attempt limit; after that, reprocess the file once the model is faster. |
| Ollama returns 503 during a large import | Its queue is full because the engine sends more than it handles: set `LLM_MAX_INFLIGHT` to Ollama's `OLLAMA_NUM_PARALLEL`. |

`./scripts/setup-models.sh --check --deep` runs a real summary and a real memory extraction against the configured model and prints what failed.

Embeddings are separate from the language model: the bundled embedding model runs in its own container, and `./scripts/setup-models.sh --embedding ollama` uses one in Ollama instead ([Embeddings](models.md#embeddings)).
