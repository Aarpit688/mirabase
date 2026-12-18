---
site: self-hosting
description: "Run the open-source engine (Apache-2.0) on your own machine or servers: start it, choose a deployment, connect a model, and point the SDKs, the CLI, and agents at it."
---

# Run Mirabase yourself

The Mirabase engine is open source under Apache-2.0, at [github.com/mirabase/mirabase](https://github.com/mirabase/mirabase). Mirabase Cloud runs the same engine and API, and the examples on the other pages of these docs use its address, `https://api.mirabase.io`. This page covers what differs on your own server; the repository's docs have the detail.

<a id="before"></a>
## What you need

- Git.
- Docker Engine 20.10 or later with Compose 2.24 or later (Docker Desktop, OrbStack, or Colima on macOS; `docker-ce` with `docker-compose-plugin` on Linux), with 6 GiB of memory and 12 GB of free disk.
- A Bash-compatible shell. On Windows, use WSL 2 with Docker Desktop integration: there is one outside report for the starter, and it is not run by maintainers or in CI (see the platform table under [Deploy](../README.md#deploy) in the README).
- `curl`, and `jq` for the commands that create keys.
- No model API key: the starter brings a small local embedding model and chooses no answer model. `./scripts/self-host.sh doctor --starter` checks the list above; the full list is in [What you need](self-hosting.md#what-you-need).

<a id="start"></a>
## Start the starter

Clone the repository, start the engine and the database, and load the API address and key into your shell:

<!-- code: Start and run the demo -->

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
docker compose -f compose.quickstart.yml up -d --wait
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"

# A write, an edit, the diff, and a search; with a model connected, also memories and a cited answer:
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

- The first start pulls the published engine image (about 600 MB to download: a minute on a fast connection, longer on a slow one) and downloads the embedding model once (610 MiB); later starts take seconds. To run the engine built from your checkout, set `MIRABASE_IMAGE=mirabase-engine:local` and add `--build` to the `up` line; the build takes 6 to 15 minutes. The repository's install script replaces the clone and the start with one command: see the [README](../README.md#quickstart).
- The `eval` line sets `MIRABASE_API_URL` (`http://127.0.0.1:4010`) and `MIRABASE_API_KEY`. That key is the root key: it can do everything, including issuing keys, so keep it to your own shell.
- The starter is for trying Mirabase, not for real data: it uses fixed database passwords and plain HTTP, and listens on `127.0.0.1` only. See [Starter](self-hosting.md#starter).

<a id="console"></a>
## Connect an agent and open the console

From the checkout, give an agent its own key and open the console in your browser:

<!-- code: Connect an agent and open the console -->

```bash
./scripts/self-host.sh agent --starter     # the agent's own key for one Space, and the MCP lines for your client
./scripts/self-host.sh console --starter   # the console at http://127.0.0.1:4011 (needs the CLI, below)
```

- `agent` creates a principal for the agent, makes it a member of one Space, and issues it a key limited to that Space. It keeps the key in `~/.config/mirabase/agent.env`, readable only by you, and never prints it. `--read-only` issues a key that only reads, `--space ext:<repository>` gives the agent a Space of its own, and `--name` connects another agent. On the one-machine stack, leave out `--starter`.
- `console` runs `mirabase web --open` with the deployment's address and root key. Install the CLI first: `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` or `npm install -g @mirabase/cli`. Anywhere else, `mirabase web --open` in a shell where `MIRABASE_API_URL` and `MIRABASE_API_KEY` are set opens the same console.
- The local console has the control pages of Mirabase Cloud: **Connected agents** (each agent with its Spaces, its role and write mode in each, and its keys; make an agent read-only, require review of its writes, add or remove a Space, disconnect it, or connect a new one), **API keys** (what each key may do, and the Spaces and metadata scope it is limited to), **Spaces** with their access, **Members** and **Reviews**, as well as Files, Knowledge, Memory, Context, Usage, Request logs and Processing. Only sign-in and billing stay on Mirabase Cloud. See [The console](sdks.md#the-console) and [See and change what an agent reaches](mcp.md#see-and-change-what-an-agent-reaches).
- The pages follow the key the console holds. With the root key every page is listed; with an agent's key, or a key limited to some Spaces, the console leaves out the pages that issue keys or change access, because the engine would refuse those requests.

<a id="deploy"></a>
## Choose a deployment

<!-- table: Deployments -->
| Deployment | What it is for | Guide |
| --- | --- | --- |
| Starter (`compose.quickstart.yml`) | Trying it on one machine, with no key | [Starter](self-hosting.md#starter) |
| Docker Compose (one machine) | A real deployment on one server: PostgreSQL, Qdrant, SeaweedFS (S3-compatible), an embedding model, and the engine | [Docker Compose](self-hosting.md#docker-compose-one-machine) |
| Kubernetes (Helm chart) | Running on a cluster | [Kubernetes](self-hosting.md#kubernetes) |
| AWS | Your own AWS account, from the repository's template | [AWS](self-hosting.md#aws) |

<a id="models"></a>
## Connect a model

Search by meaning needs no key: the starter and the one-machine stack run a small embedding model (Qwen3-Embedding-0.6B, 1024 dimensions) on the CPU. Answers with citations, memories, and summaries need a language model. Until you connect one, an answer returns 503 `answer_not_configured` and no memories are made, on the starter and on the one-machine stack alike. Files, versions, and search work either way.

<!-- code: Set up models with one command -->

```bash
export OPENAI_API_KEY=...   # or ANTHROPIC_API_KEY, GEMINI_API_KEY, DASHSCOPE_API_KEY, OPENROUTER_API_KEY,
                            # MISTRAL_API_KEY, GROQ_API_KEY, DEEPSEEK_API_KEY; skip this line for Ollama or LM Studio
./scripts/setup-models.sh   # writes the settings, restarts the engine, and checks each model with a live call
```

- `./scripts/setup-models.sh` looks for a provider key in your shell, or an Ollama or LM Studio server on this machine, shows what it will write and asks first, then restarts the engine and calls each model once. `--check` runs the check alone.
- A model on your own hardware: `./scripts/setup-models.sh --provider ollama` or `--provider lmstudio`. The script also sets `LLM_MAX_INFLIGHT`, the number of requests the model server handles at once. See [Use a local model](local-models.md).
- Any other OpenAI-compatible service: `./scripts/setup-models.sh --provider custom --llm-base-url URL --llm-model NAME --llm-api-key-env VAR`, or set `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, and `LLM_PROTOCOL` (`openai`, `anthropic`, or `gemini`) by hand. See [Models](configuration.md#models).
- Built-in adapters cover OpenAI-compatible services (including Ollama and llama.cpp), Anthropic, Gemini, TEI, DashScope, and Jina. Only a service none of them covers needs a [provider plugin](https://mirabase.io/developers/build#provider-plugins); see [docs/providers.md](providers.md).
- The DashScope preset calls only the Singapore (international) region. With a key for the mainland China region, point the preset at the mainland endpoint and leave OCR and transcription off: `./scripts/setup-models.sh --provider dashscope --llm-base-url https://dashscope.aliyuncs.com/compatible-mode/v1 --ocr off --transcription off`. See [DashScope keys from mainland China](configuration.md#dashscope-keys-from-mainland-china).
- Choose the embedding model before you load real data. After a change the workers re-embed everything in the background, and search by meaning misses old files until they finish. A model with another vector size (not 1024) also needs `MIRABASE_EMBED_DIM`; see [Changing the embedding model](providers.md#embedding).
- Changing the language model does not redo existing memories: the new model is used for files you write or change from then on, and reprocessing a file whose text did not change keeps its memories. That includes memories made by the stand-in (`./scripts/setup-models.sh --provider stand-in`), one per sentence of each file. To start over on the starter, run `docker compose -f compose.quickstart.yml down -v && docker compose -f compose.quickstart.yml up -d --wait`, which deletes its files and its key.

<a id="reasoning"></a>
### Models that reason before answering

A model that reasons by default can spend its output on reasoning and return no text; background steps such as summaries and memories then log `empty completion` and retry. Turn reasoning down for them: `LLM_REASONING_EFFORT=low` (or `none`) on `openai`-protocol services that accept `reasoning_effort`, or `MIRABASE_SIDE_LLM_ENABLE_THINKING=off` on DashScope. Or give the background steps a model that does not reason, in `LLM_*`, and keep the reasoning model for answers, in `LLM_ANSWER_*`. See [Generation models by role](providers.md#generation-models-by-role).

<a id="clients"></a>
## Point clients at your server

The SDKs, the CLI, the MCP installer, and the Claude Code plugin connect to Mirabase Cloud by default. Give them your server's address with `MIRABASE_API_URL`: `http://127.0.0.1:4010` for the starter, the one-machine stack, and the container image.

<!-- code: Connect to a self-hosted engine -->

```bash
export MIRABASE_API_URL="http://127.0.0.1:4010"
export MIRABASE_API_KEY="$AGENT_KEY"   # an agent key your server issued, not the root key

mirabase ls / --space default                                          # the CLI
npx @mirabase/mcp install --api-url "$MIRABASE_API_URL" --key-env AGENT_KEY   # MCP in your agent hosts (Node.js 22 or newer)
```

- Give each agent its own key from your server, limited to what it needs, never the root key. [Give the agent its own key](mcp.md#give-the-agent-its-own-key) has the commands; [Set up an Agent](https://mirabase.io/developers/permissions#agents) has the same calls.
- A self-hosted engine accepts API keys only. MCP clients send the key in a header; the open-source engine does not offer MCP sign-in (OAuth).
- The examples in these docs use `https://api.mirabase.io`; replace it with your server's address. A running server describes its own API at `GET /v2/openapi.yaml`, which can be newer than this reference. See [Versions](https://mirabase.io/developers/conventions#versioning).
- Sign-up, sign-in, and billing exist only on Mirabase Cloud; a self-hosted server answers those operations with `404`. The console runs on your machine with `mirabase web` ([Connect an agent and open the console](#console)). See [editions.md](editions.md).

<a id="move"></a>
## Move between Mirabase Cloud and your server

A Space export moves files between the two, both ways: each file at its path, latest version. See [Export and import](https://mirabase.io/developers/sync#export). Conversations and text added through ingest, memories, version history, and file metadata stay behind, and memories are distilled again from the imported files.

> [!NOTE]
> Going from the starter to the one-machine stack on one machine is also an export and an import; see [From the starter to the one-machine stack](self-hosting.md#from-the-starter-to-the-one-machine-stack).

<a id="next"></a>
## Next steps

- [docs/self-hosting.md](self-hosting.md) in the repository: deployments, backups, upgrades, and scaling.
- [Command-line tool (CLI)](https://mirabase.io/developers/cli): install the `mirabase` command and point it at your server.
- [Connect an Agent (MCP)](https://mirabase.io/developers/agents): MCP client configuration.
