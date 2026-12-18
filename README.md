<p align="center"><img src="docs/assets/brand/mirabase-banner-dark.webp" alt="Mirabase" width="600"></p>

**Mirabase is everything you need to give your agents better context: one open-source engine for versioned files, a knowledge base, long-term memory, and the Context Compiler—coherent across your agent network.** Claude Code, Codex and other clients share a Space over MCP or the REST API, each with its own permissions.

[Try it locally](#run-it-in-one-container) · [Connect an agent](#connect-your-agent-or-your-code) · [Deploy on a server](#deploy) · [See how we measure it](docs/benchmarks.md)

<p align="center"><img alt="The Mirabase console's memory graph: the whole map, then the pointer moves to the memory 'The Tern launch is on March 18.' and its three source files light up, the view zooms in around it, its card opens listing those sources, and the view zooms back out to the whole map." src="docs/assets/films/console-graph.gif" width="820"></p>
<p align="center"><sub>The interactive memory graph in the console (<code>mirabase web</code>), tracing each distilled memory back to the source files that support it. Sample data from a fictional team.</sub></p>

<!-- badges:start -->
<p align="center">
  <a href="https://github.com/mirabase/mirabase/releases/latest"><img src="https://img.shields.io/github/v/release/mirabase/mirabase" alt="Latest release"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/ci.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL · main"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mirabase/mirabase"><img src="https://api.scorecard.dev/projects/github.com/mirabase/mirabase/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache-2.0"></a>
  <a href="https://github.com/mirabase/mirabase"><img src="https://img.shields.io/github/stars/mirabase/mirabase" alt="GitHub stars"></a>
</p>

<details><summary>Install packages, connect an agent, check builds and join the community</summary>

<p align="center">
  <strong>CLI, SDKs and API</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/v/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli"></a>
  <a href="https://github.com/mirabase/homebrew-tap"><img src="https://img.shields.io/badge/Homebrew-CLI-FBB040.svg" alt="Homebrew mirabase/tap/mirabase"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/v/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/v/mirabase?label=PyPI%20SDK" alt="PyPI mirabase"></a>
  <a href="https://pkg.go.dev/github.com/mirabase/mirabase/sdk-go"><img src="https://pkg.go.dev/badge/github.com/mirabase/mirabase/sdk-go.svg" alt="Go SDK · pkg.go.dev"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/schema/tsp-output/developer/openapi.public.yaml"><img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539.svg" alt="OpenAPI 3.1"></a>
</p>

<p align="center">
  <strong>Downloads and image pulls</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/dm/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli downloads per month"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/dm/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk downloads per month"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/dm/mirabase?label=PyPI%20SDK" alt="PyPI mirabase downloads per month"></a>
  <a href="https://github.com/mirabase/mirabase/releases"><img src="https://img.shields.io/github/downloads/mirabase/mirabase/total?label=GitHub%20releases" alt="GitHub release asset downloads"></a>
  <a href="https://hub.docker.com/r/mirabase/mirabase-engine"><img src="https://img.shields.io/docker/pulls/mirabase/mirabase-engine?label=Docker%20Hub" alt="Docker Hub pulls · mirabase/mirabase-engine"></a>
</p>

<p align="center">
  <strong>Deployment and release verification</strong><br>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/mirabase-engine"><img src="https://img.shields.io/badge/GHCR-engine-2563EB.svg" alt="ghcr.io/mirabase/mirabase-engine"></a>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/charts%2Fmirabase"><img src="https://img.shields.io/badge/Helm-OCI%20chart-0F1689.svg" alt="oci://ghcr.io/mirabase/charts/mirabase"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md#verify-a-release"><img src="https://img.shields.io/badge/Sigstore-verify-246BCE.svg" alt="Verify release signatures"></a>
  <a href="https://www.npmjs.com/package/@mirabase/migrate"><img src="https://img.shields.io/npm/v/@mirabase/migrate?label=npm%20migrate" alt="npm @mirabase/migrate"></a>
</p>

<p align="center">
  <strong>TypeScript integrations on npm</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/langchain"><img src="https://img.shields.io/npm/v/@mirabase/langchain?label=LangChain" alt="npm @mirabase/langchain"></a>
  <a href="https://www.npmjs.com/package/@mirabase/langgraph"><img src="https://img.shields.io/npm/v/@mirabase/langgraph?label=LangGraph" alt="npm @mirabase/langgraph"></a>
  <a href="https://www.npmjs.com/package/@mirabase/mastra"><img src="https://img.shields.io/npm/v/@mirabase/mastra?label=Mastra" alt="npm @mirabase/mastra"></a>
  <a href="https://www.npmjs.com/package/@mirabase/openai-agents"><img src="https://img.shields.io/npm/v/@mirabase/openai-agents?label=OpenAI%20Agents" alt="npm @mirabase/openai-agents"></a>
  <a href="https://www.npmjs.com/package/@mirabase/vercel-ai"><img src="https://img.shields.io/npm/v/@mirabase/vercel-ai?label=Vercel%20AI%20SDK" alt="npm @mirabase/vercel-ai"></a>
</p>

<p align="center">
  <strong>Python integrations on PyPI</strong><br>
  <a href="https://pypi.org/project/mirabase-langchain/"><img src="https://img.shields.io/pypi/v/mirabase-langchain?label=LangChain" alt="PyPI mirabase-langchain"></a>
  <a href="https://pypi.org/project/mirabase-langgraph/"><img src="https://img.shields.io/pypi/v/mirabase-langgraph?label=LangGraph" alt="PyPI mirabase-langgraph"></a>
  <a href="https://pypi.org/project/mirabase-crewai/"><img src="https://img.shields.io/pypi/v/mirabase-crewai?label=CrewAI" alt="PyPI mirabase-crewai"></a>
  <a href="https://pypi.org/project/mirabase-llamaindex/"><img src="https://img.shields.io/pypi/v/mirabase-llamaindex?label=LlamaIndex" alt="PyPI mirabase-llamaindex"></a>
  <a href="https://pypi.org/project/mirabase-openai-agents/"><img src="https://img.shields.io/pypi/v/mirabase-openai-agents?label=OpenAI%20Agents" alt="PyPI mirabase-openai-agents"></a>
</p>

<p align="center">
  <strong>MCP servers and agent tools</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/mcp"><img src="https://img.shields.io/npm/v/@mirabase/mcp?label=npm%20MCP" alt="npm @mirabase/mcp"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/server.json"><img src="https://img.shields.io/badge/MCP-server.json-30363D.svg" alt="MCP · io.github.mirabase/mirabase"></a>
  <a href="https://github.com/mirabase/skills"><img src="https://img.shields.io/badge/agent%20skills-mirabase%2Fskills-111111.svg" alt="Agent skills: mirabase/skills"></a>
  <a href="https://glama.ai/mcp/servers/mirabase/mirabase"><img src="https://glama.ai/mcp/servers/mirabase/mirabase/badges/score.svg" alt="Mirabase MCP server – quality and maintenance score on Glama"></a>
  <a href="https://mcptry.com/servers/io.github.mirabase/mirabase"><img src="https://mcptry.com/badge/io.github.mirabase/mirabase" alt="mcptry"></a>
  <a href="https://www.tensorblock.co/mcp/servers/github-mirabase-mirabase-9d96dd51"><img src="https://mcp-index.tensorblock.co/v1/servers/github-mirabase-mirabase-9d96dd51/badge.svg" alt="TensorBlock MCP Index"></a>
</p>

<p align="center">
  <strong>Connect to Mirabase Cloud</strong><br>
  <a href="https://cursor.com/en/install-mcp?name=mirabase&amp;config=eyJ1cmwiOiJodHRwczovL2FwaS5taXJhYmFzZS5pby9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Add Mirabase to Cursor"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=mirabase&amp;config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A//api.mirabase.io/mcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP_server-0098FF?logo=visualstudiocode&amp;logoColor=white" alt="Install Mirabase in VS Code"></a>
</p>

<p align="center">
  <strong>Builds and contributions</strong><br>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml/badge.svg?branch=main" alt="Image cold build · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml/badge.svg?branch=main" alt="Helm chart on kind · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml/badge.svg?branch=main" alt="Homebrew · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/dco.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/dco.yml/badge.svg?event=pull_request" alt="DCO · pull requests"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/CONTRIBUTING.md#commits"><img src="https://img.shields.io/badge/DCO-git%20commit%20--s-238636.svg" alt="Developer Certificate of Origin · git commit -s"></a>
</p>

<p align="center">
  <strong>Community</strong><br>
  <a href="https://github.com/mirabase/mirabase/graphs/contributors"><img src="https://img.shields.io/github/contributors/mirabase/mirabase" alt="Contributors"></a>
  <a href="https://github.com/mirabase/mirabase/forks"><img src="https://img.shields.io/github/forks/mirabase/mirabase" alt="GitHub forks"></a>
  <a href="https://github.com/mirabase/mirabase/issues"><img src="https://img.shields.io/github/issues/mirabase/mirabase" alt="GitHub issues"></a>
  <a href="https://github.com/mirabase/mirabase/pulls"><img src="https://img.shields.io/github/issues-pr/mirabase/mirabase" alt="GitHub pull requests"></a>
  <a href="https://github.com/mirabase/mirabase/discussions"><img src="https://img.shields.io/github/discussions/mirabase/mirabase" alt="Discussions"></a>
  <a href="https://news.ycombinator.com/item?id=50849359"><img src="https://img.shields.io/badge/Hacker%20News-discuss-FF6600?logo=ycombinator&amp;logoColor=white" alt="Discuss on Hacker News"></a>
  <a href="https://deepwiki.com/mirabase/mirabase"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki"></a>
</p>

</details>
<!-- badges:end -->

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a></p>

<p align="center"><a href="https://mirabase.io">Website</a> · <a href="https://mirabase.io/developers">Docs</a> · <a href="https://mirabase.io/roadmap">Roadmap</a> · <a href="https://mirabase.io/roadmap/overview">Engineering Overview</a></p>

Suppose your team changes the release date in `launch.md` from Friday to Monday. The next agent can search the latest version, inspect the diff and call `POST /v2/retrieval/context` for cited passages within a token budget. Connect a language model to extract memories in the background, each linked to the source version and sentence.

In a [LoCoMo evaluation](#benchmarks) with Claude Haiku, the Context Compiler reduced average input per question from 31,299 to 5,510 tokens. Accuracy went from 86.10% to 82.92% on the same 1,540 non-adversarial questions.

**The problem: split systems and drifting context.** Files, search indexes, memory stores, and each agent's notes are kept apart. When a source file changes, the memories built from it are not updated, and agents in the same network act on different facts. Mirabase ties one context layer to the source: files, knowledge, and memory are built on the same data, and memories update in the background after files change, once a language model is connected, so Claude Code, Codex, and any other MCP client read and write the same Space. When you switch agents or hand work over, the next one starts from the same files, knowledge, and memory.

- **File system.** Agents write files and conversations over REST or MCP; every change is a version you can diff and revert.
- **Knowledge base.** Every version is parsed and indexed, so search by meaning works at once.
- **Long-term memory.** Memories extracted from files and conversations cite the version and sentence they came from, and follow the file when it changes. Memories you write directly can carry sources.
- **Context Compiler.** One call returns the passages and memories a task needs, with their sources, within a token budget: in a LoCoMo test, 82% fewer input tokens than full-context, at 96% of its accuracy ([Benchmarks](#benchmarks)).

<img alt="Film: a blue word between 'Memory and' and 'for agents.' cycles through files, versions, branches, permissions, Spaces and knowledge, then settles on more. The architecture diagram then lights up one part at a time under four captions: Files first (File system), Indexed history (Knowledge base), Cited memory (Long-term memory) and Compiled to fit (Context Compiler). An arrow back to 'Your agent or app' shows the compiler returning one context pack per task within a token budget, with every item cited. It ends on 'Optimal context for your agents.' and mirabase.io." src="docs/assets/films/00-layers-compiler.gif" width="820">

## Quickstart

Where do you want to start?

- **In your AI tool, nothing to install.** Connect Claude, ChatGPT, Cursor, Claude Code or Codex to Mirabase Cloud: [pick your tool](docs/mcp.md#pick-your-ai-tool). For Cursor or VS Code, one click adds it: [Cursor](https://cursor.com/en/install-mcp?name=mirabase&config=eyJ1cmwiOiJodHRwczovL2FwaS5taXJhYmFzZS5pby9tY3AifQ==), [VS Code](https://insiders.vscode.dev/redirect/mcp/install?name=mirabase&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.mirabase.io%2Fmcp%22%7D).
- **In code, with a Cloud key.** Use the [REST API or an SDK](docs/sdks.md).
- **On your own machine.** Run it yourself, below.

To try a write, version history and search without a model key, [run one Docker container](#run-it-in-one-container). To set up a coding assistant, [let your agent install the starter](#let-your-agent-set-it-up).

**Coming from Mem0, Zep, Letta or Hindsight?** [Bring your data with one command](#migrate).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/quickstart-flow-en-dark.svg">
  <img alt="Where should Mirabase run? On your machine (Docker) → Local starter: Let Claude Code or Codex set it up for you / Run the installer → Set up a model for memories and answers (provider key or Ollama) → Connect an agent over MCP, or use the SDK, CLI or REST API. No server to run → Mirabase Cloud: Sign in at console.mirabase.io and create an API key → Connect an agent over MCP, or use the SDK, CLI or REST API." src="docs/assets/quickstart-flow-en-light.svg" width="560">
</picture>

| | Self-host | Mirabase Cloud |
| --- | --- | --- |
| How to start | [Let your agent set it up](#let-your-agent-set-it-up), or [run the installer](#run-the-installer) | [Sign in with GitHub or email](https://console.mirabase.io) and create an API key ([details](#use-mirabase-cloud)) |
| Needs | Docker with 6 GiB of memory and 12 GB of free disk | A GitHub account or an email address |
| Models | Search works at once. Memories and answers need a model you set up: a provider key or Ollama | Included |
| API address | `http://127.0.0.1:4010` | `https://api.mirabase.io` |
| Good for | Full data control: from the local Docker quickstart to one-machine, Kubernetes and AWS production deployments ([Deploy](#deploy)) | Using Mirabase without running a server |

### Let your agent set it up

Open your coding agent in an empty directory and paste this prompt. Any agent that can run shell commands works: Claude Code, Codex, Cursor, Gemini CLI and others.

```text
Run git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git, change
into the new mirabase directory and
read AGENTS.md. Set up Mirabase on this machine as its section "If you were asked to set
Mirabase up for someone" describes: check the prerequisites, start the starter stack with
Docker Compose, run the demo, and load the API URL and key.
Then ask me which MCP client I use and whether the agent may only read or also write.
Following docs/mcp.md, create a dedicated API key with that access for the default Space
and connect my client to the local MCP server with it. Install the official skills from
mirabase/skills for that client as well, unless I ask for tools only; with a read-only
key, turn conversation saving off. Then check that the client lists the server.
Never put the root key into a client configuration, and do not print keys in full.
Explain each step; if a command fails, stop and explain why.
```

The agent creates a separate, limited key for your MCP client. The client shows Mirabase only after it restarts: quit and reopen it, or start a new session.

<a id="migrate"></a>
### Coming from Mem0, Zep, Letta or Hindsight?

Bring your data with you. One command reads the export on your disk and shows exactly what will be imported; add `--apply` to write it. It never calls the other service, needs none of its credentials, and can be run again without writing anything twice.

```bash
npx @mirabase/migrate mem0 memories.json           # every memory, under its user or agent
npx @mirabase/migrate zep thread.json edges.json   # conversations with their times, and the facts that still hold
npx @mirabase/migrate letta agent.af               # memory blocks as files, the conversation, archival passages
npx @mirabase/migrate hindsight bank.zip           # the original text of every document, under its bank
```

In Mirabase your data is more than a list of memories. Documents and conversations become versioned files, and every memory extracted from them cites the file version and sentence it came from and follows the file when it changes. Needs Node.js 22 or later; the Hindsight reader ships with the next release. See [what each source keeps and how to resume an import](integrations/migrate/), or the [docs](https://mirabase.io/developers/integrations).

### Run the installer

```bash
curl -fsSL https://raw.githubusercontent.com/mirabase/mirabase/main/scripts/install.sh | sh
```

The installer downloads the latest release into `./mirabase`, pulls the published engine image and starts the starter: the engine, the database and a small embedding model. It does not use `sudo`. When it finds a provider key or Ollama it asks which model to use; otherwise it chooses none. To read the script first, open [`scripts/install.sh`](scripts/install.sh).

It ends by printing the lines to run next. They load the API URL and key into your shell, then run the demo (a write, an edit, the diff and a search):

```bash
cd mirabase
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

The first start pulls the engine image (about 600 MB to download: a minute on a fast connection, longer on a slow one) and downloads a small embedding model once (610 MiB) at the same time, so search ranks by meaning without a key. Later starts take seconds. Before it downloads anything, the installer checks Docker, the port and the free disk; if the start fails, it runs `./scripts/self-host.sh doctor --starter`, which names the cause and the fix. Run the installer again after a fix: what is downloaded is kept.

The engine image is also on Docker Hub as [`mirabase/mirabase-engine`](https://hub.docker.com/r/mirabase/mirabase-engine), but only for the releases whose notes say "Also on Docker Hub", so it can be a release behind ghcr.io. To run the starter with the latest version there, run this in the `mirabase` directory:

```bash
echo 'MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4' >> .env
docker compose -f compose.quickstart.yml up -d --wait
```

Then connect an agent and open the console, from the `mirabase` directory:

```bash
./scripts/self-host.sh agent --starter     # the agent's own key for one Space, and the MCP lines for your client
./scripts/self-host.sh console --starter   # the console in your browser (needs the CLI, below)
```

`agent` keeps the key in `~/.config/mirabase/agent.env`, readable only by you, and never prints it. `--read-only` issues a key that only reads, `--space ext:<repository>` gives the agent a Space of its own, and `--name` connects another agent. The console lists each agent with its Space and its key.

> [!IMPORTANT]
> **No language model is chosen for you.** The starter (set up by your agent or by the installer) stores and versions files and searches them by meaning with its small local embedding model. Answers return `503 answer_not_configured`, and no memories are extracted, until you export a provider key or run Ollama and then run `./scripts/setup-models.sh` (**Set up a model for memories and answers**, below).
>
> **The quickstart stack runs on `127.0.0.1` for local evaluation.** Its database passwords are fixed and it speaks plain HTTP. For production, with automatic TLS (set `MIRABASE_DOMAIN` in `.env` before the first `up`), generated secrets, a vector index and an object store, run `./scripts/self-host.sh up` ([Deploy](#deploy)). `MIRABASE_API_KEY` from the `env` line is the root key: never give it to an agent, and do not start coding agents from that shell.

### Run it in one container

To try Mirabase with one command, the [`mirabase/mirabase`](https://hub.docker.com/r/mirabase/mirabase) image runs the engine, PostgreSQL and a small embedding model in one container:

```bash
docker run -d --name mirabase -p 127.0.0.1:4010:4010 -v mirabase-data:/var/lib/mirabase mirabase/mirabase:0.11.3
docker logs -f mirabase                                               # wait for "Mirabase is ready", then Ctrl-C
docker exec mirabase node /app/dist/starter/main.js demo
```

`0.11.3` is the newest all-in-one image on Docker Hub: release 0.11.4 came without one. A release that publishes the image says so in its notes (“All-in-one image”), and this line moves to that version then.

The first start downloads the embedding model (610 MiB) into the volume. The demo writes and edits `/demo/launch.md`. Look for the edited version and “We ship the Quokka release on Monday.” in step 4. Skipping memories and answers is expected until you connect a language model.

Stop it with `docker stop -t 90 mirabase`. A clean shutdown can take about 30 seconds; Docker's default of 10 seconds kills the container (exit code 137), and PostgreSQL then recovers the database from its log at the next start. `--stop-timeout 90` on `docker run` sets the same wait for every `docker stop`, and 90 is safe whatever the image's shutdown time. The data volume stays.

Use this image for local trials. To add a model, [pass the model settings on docker run](docs/self-hosting.md#the-all-in-one-image) and reuse the same volume. The `setup-models.sh` hint in the 0.11.3 demo is for Compose only. If you need the SDK or CLI, load the root key in a separate administration shell. Keep it out of agent configurations.

```bash
eval "$(docker exec mirabase /opt/mirabase/all-in-one/start.sh env)"
```

### Use Mirabase Cloud

[Mirabase Cloud](https://mirabase.io/?utm_source=github&utm_medium=readme&utm_campaign=oss) runs the same engine and API as a hosted service. Sign in at [console.mirabase.io](https://console.mirabase.io) with GitHub or with a code sent to your email, and create an API key. MCP clients connect to `https://api.mirabase.io/mcp`; see [Mirabase Cloud](#mirabase-cloud).

### Connect your agent or your code

The clients work with a self-hosted engine and with Mirabase Cloud. They connect to Mirabase Cloud unless you set your engine's address:

| Client | Command | Needs |
| --- | --- | --- |
| Self-hosted MCP | `npx @mirabase/mcp install --api-url "${MIRABASE_API_URL:?}" --key-env AGENT_KEY --dry-run` | Node.js 22+. [Issue a dedicated agent key](docs/mcp.md#give-the-agent-its-own-key), check the preview address, then remove `--dry-run` |
| Mirabase Cloud MCP | `npx @mirabase/mcp install` | Node.js 22+. Asks which agents to connect and whether they sign in with OAuth or use an API key ([details](docs/mcp.md#all-clients-on-this-machine)) |
| SDK | `npm install @mirabase/sdk` · `pip install mirabase` | `MIRABASE_API_KEY`, plus `MIRABASE_API_URL` for your own engine ([Use from code](#use-from-code)) |
| CLI | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` · `npm install -g @mirabase/cli` | macOS or Linux; `MIRABASE_API_KEY`, plus `MIRABASE_API_URL` for your own engine ([CLI](docs/sdks.md#cli)) |

To browse files, versions and memories in your browser, install the CLI and run `./scripts/self-host.sh console` in the checkout of a one-machine stack (`--starter` for the starter), or `mirabase web --open` in the shell where you loaded the API URL and key ([the console](docs/sdks.md#the-console)).

<details><summary>Set up a model for memories and answers</summary>

Export one provider key (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, …) or run Ollama, then run `./scripts/setup-models.sh`. It lists what it found, asks which one to use, writes `.env`, restarts the engine and checks each model with a live call ([Configuration](docs/configuration.md#models)).

To see the whole loop without a model, `./scripts/setup-models.sh --provider stand-in` connects a stand-in that quotes sentences back. It is not a language model: use it for the demo and the examples, not for your own files.

Files stored before a model was connected have no memories yet (and files processed by the stand-in keep its copied sentences). When `./scripts/setup-models.sh` connects a real model it says how many such files there are and offers to extract their memories (`docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js redistill`: one model call per file, in the background).

The DashScope preset calls the Singapore (international) region only, and a key from the mainland-China (Beijing) region gets `401` there: [Configuration](docs/configuration.md#dashscope-keys-from-mainland-china) has the setup for such a key.

Which models Mirabase uses, which are optional, and what gets installed where: [Models and what gets installed](docs/models.md).

</details>

<details><summary>Connect an MCP client after the installer, or by hand</summary>

[Let your agent set it up](#let-your-agent-set-it-up) does this for you. After the installer, open your coding agent in the `mirabase` directory and paste this prompt:

```text
Read step 4 of the section "If you were asked to set Mirabase up for someone" in AGENTS.md,
and docs/mcp.md. Ask me which MCP client I use and whether the agent may only read or also
write, then create a dedicated API key with that access and connect the client to the
local MCP server with it. Never put the root key into a client configuration, and do not
print keys in full.
```

In one command: `./scripts/self-host.sh agent --starter` (above). To do it by hand: the engine serves an MCP endpoint at `$MIRABASE_API_URL/mcp`. Never put the root key in a long-lived client; it has full tenant privileges and can issue keys. Give each agent its own key scoped to the Spaces and folders it needs: with the root key, create an agent principal, issue a key whose `actor_id` is that principal and whose `allowed_space_ids` lists its Spaces, and make the agent a member of each Space. Access is set by `grant_capabilities` on both the principal and the key: `knowledge:read` with the `viewer` role to read only, `knowledge:write` with the `editor` role to write, `knowledge:answer` for answers, and `memory:confirm` for the plugin and project memory. [docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key) has the commands. On Mirabase Cloud, create the agent's key in the console. With the agent's key in `AGENT_KEY`, add the server to your client:

**Claude Code**

```bash
claude mcp add --transport http --scope user mirabase "$MIRABASE_API_URL/mcp" \
  --header "Authorization: Bearer $AGENT_KEY"
```

Without `--scope user`, the server is available only in the directory where you ran the command.

**Codex** stores the environment variable name, not the key, so export `AGENT_KEY` in the shell where you start Codex. To keep the key for later shells, save it as [docs/mcp.md](docs/mcp.md#keep-revoke-and-replace-the-key) describes and run `. ~/.config/mirabase/agent.env` before you start Codex:

```bash
codex mcp add mirabase --url "$MIRABASE_API_URL/mcp" --bearer-token-env-var AGENT_KEY
```

For memory across sessions in Claude Code, the [mirabase/skills](https://github.com/mirabase/skills) plugin saves conversations; use it in place of the `claude mcp add` line above, not together with it ([setup](docs/mcp.md#claude-code)). The same repository has an `AGENTS.md` section for Codex.

- **Load fewer tools:** `/mcp?toolsets=core,memory` lists only the core and memory tools, cutting the tool definitions an agent loads per connection by about 40% ([Benchmarks](docs/benchmarks.md#mcp-tool-definition-tokens)).
- **Other clients:** [docs/mcp.md](docs/mcp.md#connect-a-client) has the steps for Cursor, Claude Desktop and other clients, and what each one needs installed.
- **Sign-in or API key:** Mirabase Cloud supports OAuth sign-in for MCP clients, so a client that takes only a URL, such as claude.ai or ChatGPT, connects and you approve it in the console. A self-hosted engine accepts API keys only, sent in the `Authorization` header ([hosted chat apps](docs/mcp.md#hosted-chat-apps)).

</details>

<details><summary>What the starter needs</summary>

- `curl` and `tar` for the installer, or Git to start from a clone
- Docker Engine 20.10 or later with Compose 2.24 or later (Docker Desktop, OrbStack or Colima on macOS; `docker-ce` with `docker-compose-plugin` on Linux), with 6 GiB of memory and 12 GB of free disk
- A Bash-compatible shell (on Windows, use WSL 2 with Docker Desktop integration, and clone inside WSL with WSL's own `git`: [What you need](docs/self-hosting.md#what-you-need)). Without WSL, the starter runs from PowerShell, but the `git clone`, `eval` and `curl` lines in this README are Bash: [Windows without WSL](docs/configuration.md#windows-without-wsl) says what to run instead
- `jq` for the key commands in [docs/mcp.md](docs/mcp.md)
- No model API key and no local Node.js installation are required to run it: the starter runs in Docker with a small local embedding model, so files, versions and search work at once. Answers and memory extraction need a language model that you choose (see the note above; the examples under [Use from code](#use-from-code) need Node.js 24 with pnpm, Python or Go). [What you need](docs/self-hosting.md#what-you-need) has the full list, and `./scripts/self-host.sh doctor --starter` checks it

</details>

<details><summary>Start from a clone instead of the installer</summary>

Or start from a clone: clone the release, start the engine and database, load the API URL and key into your shell, and run the demo:

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
docker compose -f compose.quickstart.yml up -d --wait
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

The clone is of the release tag, so the starter pulls that release's published image. To change the code, clone `main` instead (leave out `--branch` and `--depth`). `main` usually names the published image of the latest release as well; while a new release is being published, it names that release's image before the image exists, and Compose then builds the engine from the checkout. To run the engine built from your checkout, set `MIRABASE_IMAGE=mirabase-engine:local` and add `--build` to the `up` line. The build takes about 6 to 15 minutes, depending on the machine and the network, and needs 12 GB of disk and 6 GiB of memory. To pull the image from Docker Hub instead, set `MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4` (as shown above), or a later version if [Docker Hub lists one](https://hub.docker.com/r/mirabase/mirabase-engine/tags).

</details>

<details><summary>What the demo shows</summary>

The demo shows a write, an edit, the diff and a search; with a model it goes on to extracted memories and a cited answer:

<img alt="Terminal recording: the demo writes a file, edits it with If-Match, shows both versions, lists the memories extracted from the edited version and answers a question with a citation to that version." src="docs/assets/demo.gif" width="820">

<sub>The demo edits "Friday" to "Monday" in a file; both the extracted memories and the answer cite the edited version. Recorded with <code>docs/assets/record-demo.sh</code> using the starter with the stand-in chosen as its model (<code>./scripts/setup-models.sh --provider stand-in</code>), at twice normal speed.</sub>

```text
1. Write /demo/launch.md
   version ver_9b70…
2. Edit "on Friday" to "on Monday" with If-Match: "ver_9b70…"
   version ver_b1d0…
3. History of /demo/launch.md: 2 versions in total, newest first: ver_b1d0…, ver_9b70…
   -We ship the Quokka release on Friday.
   +We ship the Quokka release on Monday.
4. Search: When do we ship the Quokka release?
   /demo/launch.md @ ver_b1d0… (the edited version)
   "We ship the Quokka release on Monday."
5. Memories extracted from the file
   skipped: no language model is connected, so nothing extracts memories. Connect one (a provider key in your
   shell, or Ollama on this machine): ./scripts/setup-models.sh
6. Answer: When do we ship the Quokka release?
   skipped: no language model is connected (the API answers 503 answer_not_configured). The same command
   connects one.
```

Step 4 finds the edited sentence and cites the new version (`ver_b1d0…`). After `./scripts/setup-models.sh`, step 5 lists the memories extracted from that version, each with the sentence it came from, and step 6 answers with a citation to the same version.

</details>

<details><summary>Logs, port conflicts and stopping the starter</summary>

If a command fails, check the engine logs with `docker compose -f compose.quickstart.yml logs engine`. If `up` stops with `port is already allocated`, another program holds port 4010: add `MIRABASE_PORT=4020` to a `.env` file next to `compose.quickstart.yml` and run `up` again. After changing `MIRABASE_PORT`, run the `eval` line again: it prints the address with the new port. [docs/troubleshooting.md](docs/troubleshooting.md) lists more errors and their fixes, including a first start that seems to hang.

Stop the starter with `docker compose -f compose.quickstart.yml down` (add `-v` to delete its data and key).

</details>

## See it work

<details name="graph-layout" open>
<summary>Spiral</summary>

<img alt="The Mirabase console's memory graph: the whole map, then the pointer moves to the memory 'The Tern launch is on March 18.' and its three source files light up, the view zooms in around it, its card opens listing those sources, and the view zooms back out to the whole map." src="docs/assets/films/console-graph.gif" width="820">

</details>
<details name="graph-layout">
<summary>Ribbon</summary>

<img alt="The Mirabase console's memory graph in the Ribbon layout: the whole map, then the pointer moves to the memory 'The Tern launch is on March 18.' and its three source files light up, the view zooms in around it, its card opens listing those sources, and the view zooms back out to the whole map." src="docs/assets/films/console-graph-ribbon.gif" width="820">

</details>
<details name="graph-layout">
<summary>Grid</summary>

<img alt="The Mirabase console's memory graph in the Grid layout: the whole map, then the pointer moves to the memory 'The Tern launch is on March 18.' and its three source files light up, the view zooms in around it, its card opens listing those sources, and the view zooms back out to the whole map." src="docs/assets/films/console-graph-grid.gif" width="820">

</details>

<sub>The interactive memory graph in the console (`mirabase web`), tracing each distilled memory back to the source files that support it. Sample data from a fictional team.</sub>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/token-chart-dark.svg">
  <img alt="Bar chart of input tokens per question on LoCoMo, Claude Haiku answering: whole conversation in the prompt, 31,299 tokens at 86.10% accuracy; Mirabase context (deep tier, 4,000-token budget), 5,510 tokens at 82.92% accuracy." src="docs/assets/token-chart-light.svg" width="820">
</picture>

<sub>LoCoMo, Claude Haiku answering. Mirabase context: deep tier, 4,000-token budget. Input tokens count the full answer prompt. Settings and caveats: [Benchmarks](#benchmarks).</sub>

## Contents

- **Get started**
  - [Quickstart](#quickstart)
    - [Let your agent set it up](#let-your-agent-set-it-up)
    - [Run the installer](#run-the-installer)
    - [Run it in one container](#run-it-in-one-container)
    - [Use Mirabase Cloud](#use-mirabase-cloud)
    - [Connect your agent or your code](#connect-your-agent-or-your-code)
  - [See it work](#see-it-work)
  - [Use from code](#use-from-code)
  - [Other starting points](#other-starting-points)
- **Learn**
  - [How it works](#how-it-works)
    - [File system](#1-file-system)
    - [Knowledge base](#2-knowledge-base)
    - [Long-term memory](#3-long-term-memory)
    - [Context Compiler](#context-compiler)
    - [Why files are the core](#why-files-are-the-core)
  - [Share a Space across agents](#share-a-space-across-agents)
  - [Why Mirabase](#why-mirabase)
  - [Benchmarks](#benchmarks)
- **Deploy and extend**
  - [Deploy](#deploy)
  - [Mirabase Cloud](#mirabase-cloud)
  - [Integrations](#integrations)
  - [Extending Mirabase](#extending-mirabase)
- **Get involved**
  - [Roadmap and feature requests](#roadmap-and-feature-requests)
  - [Contributing](#contributing)
  - [Community](#community)
  - [License](#license)
- **More**
  - [Docs](docs/README.md)
  - [Roadmap](ROADMAP.md)
  - [Engineering Overview](https://mirabase.io/roadmap/overview)

> [!NOTE]
> **For AI agents:** this README is not the API reference. To set Mirabase up, follow [AGENTS.md, "If you were asked to set Mirabase up for someone"](AGENTS.md#if-you-were-asked-to-set-mirabase-up-for-someone). To call the API, read `GET /llms.txt` on the running engine first, and `GET /v2/openapi.yaml` only for exact field schemas ([The full API](#use-from-code)).

## Use from code

| Language | Install | Guide |
| --- | --- | --- |
| TypeScript | `npm install @mirabase/sdk` | [TypeScript SDK](docs/sdks.md#typescript) |
| Python | `pip install mirabase` | [Python SDK](docs/sdks.md#python) |
| Go | `go get github.com/mirabase/mirabase/sdk-go@v0.11.5` | [Go SDK](docs/sdks.md#go) |
| CLI (macOS, Linux) | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` or `npm install -g @mirabase/cli` | [CLI](docs/sdks.md#cli) |

On Debian, Ubuntu or Homebrew Python, `pip install` outside a virtual environment is refused (PEP 668): install inside one, `python3 -m venv .venv && . .venv/bin/activate && pip install mirabase`.

The clients read the address and key from `MIRABASE_API_URL` and `MIRABASE_API_KEY`, which the `eval` line in the [Quickstart](#quickstart) loads for the starter. Without `MIRABASE_API_URL` they connect to Mirabase Cloud, which needs a Mirabase Cloud key.

<details><summary>TypeScript</summary>

```ts
import { Mirabase } from "@mirabase/sdk";

const mb = new Mirabase(); // reads MIRABASE_API_URL and MIRABASE_API_KEY

await mb.files.write(
  "/notes/plan.md",
  "# Plan\n\nWe ship on Friday. Tina owns the launch.\n",
  { waitSeconds: 10 },
);
const pack = await mb.context("when do we ship, and who owns it?", {
  budget_tokens: 2000,
  render: "compact",
});
console.log(pack.rendered?.text); // passages and memories, within 2,000 tokens
```

The SDK is ESM only and the snippet uses top-level `await`: save it in a file whose name ends in `.mjs` (`.mts` for TypeScript), or in a project whose `package.json` has `"type": "module"`, and run it with Node.js 20.3 or newer. As a `.js` or `.ts` file in a CommonJS project it fails with `Cannot use import statement outside a module`.

</details>

<details><summary>Python</summary>

```python
from mirabase import Mirabase

mb = Mirabase()  # reads MIRABASE_API_URL and MIRABASE_API_KEY

mb.files.write(
    "/notes/plan.md",
    "# Plan\n\nWe ship on Friday. Tina owns the launch.\n",
    wait_seconds=10,
)
pack = mb.context(
    "when do we ship, and who owns it?",
    budget_tokens=2000,
    render="compact",
)
print(pack["rendered"]["text"])  # passages and memories, within 2,000 tokens
```

</details>

<details><summary>Call the REST API with curl</summary>

With the API URL and key loaded, write a file and search for it:

```bash
curl -fsS -X PUT "$MIRABASE_API_URL/v2/spaces/default/files?path=/notes/plan.md" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/markdown" \
  --data-binary 'We ship on Friday. Tina owns the launch.'

curl -fsS -X POST "$MIRABASE_API_URL/v2/retrieval/search" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"query": "who owns the launch"}'

curl -fsS -X POST "$MIRABASE_API_URL/v2/retrieval/context" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"task": "when do we ship, and who owns the launch?", "budget_tokens": 2000}'
```

The search response returns `/notes/plan.md` with the `version_id` from the write. The last call is the Context Compiler: it takes `task` (search takes `query`) and returns one pack for that task within `budget_tokens`, with `rendered.text` ready to put into a prompt and `items` that cite the file and version.

</details>

<details><summary>The full API</summary>

The examples above show a few calls. For every other operation (memories, answers, branches, keys), its request body and its errors, use these sources rather than this page:

| Source | What it has |
| --- | --- |
| `GET /llms.txt` on a running engine | The guide for agents; read it first. Each operation by purpose, the rules for keys and capabilities, idempotency, forgetting and restoring, branches, and the MCP tool names with the `?toolsets=` syntax |
| `GET /v2/openapi.yaml` on a running engine, or [`schema/tsp-output/developer/openapi.public.yaml`](schema/tsp-output/developer/openapi.public.yaml) | The OpenAPI 3.1 document of the developer API under `/v2`, for exact field schemas. It is about 2 MB (51,000 lines): do not read it whole. Find an operation with `grep -n '^  /v2/memories' schema/tsp-output/developer/openapi.public.yaml` or `grep -n 'operationId: Branches_merge'` on the same file, and read that block |
| [docs/api.md](docs/api.md) | Which paths and OpenAPI tags cover each resource (files, branches, retrieval, memories, keys), then authentication, errors, conditional writes, retries, pagination |
| [docs/mcp.md](docs/mcp.md) | Agent keys, client setup, the tool list |
| [AGENTS.md](AGENTS.md) | The setup procedure for coding agents, and this repository's layout, commands and rules |

On the starter, the API is on `http://127.0.0.1:4010` (`MIRABASE_PORT` changes it), so the first two are `$MIRABASE_API_URL/llms.txt` and `$MIRABASE_API_URL/v2/openapi.yaml`.

Request bodies differ by operation: search takes `query`, the Context Compiler takes `task`, and answers take `question`. Answers need the `knowledge:answer` capability and a model. Merging a branch requires an `Idempotency-Key` header and a `message` in the body ([docs/api.md](docs/api.md#concurrency-and-retries)). `DELETE /v2/memories/{memory_id}` forgets a memory in a way that can be undone: `POST /v2/memories/{memory_id}/restore` brings it back within 30 days by default. `DELETE /v2/memories/{memory_id}?mode=erase` erases it for good. Check field names in the OpenAPI document rather than guessing them from another operation.

</details>

## Other starting points

| You want to | Start with |
| --- | --- |
| Make your first calls from TypeScript, Python or curl | [docs/quickstart.md](docs/quickstart.md): write a file, find it with a search, get an answer that cites it, connect an agent over MCP |
| Follow a longer walk-through | [docs/walkthrough.md](docs/walkthrough.md): write a file, edit it safely, read its history, work on a branch, search, ask a question |
| Run it on your own infrastructure | [Self-hosting](docs/self-hosting.md) |
| Move from Mem0, Zep, Letta or Hindsight | [One command per source](#migrate) with [@mirabase/migrate](integrations/migrate/): it imports the export on your disk and keeps memories, conversations and original documents |
| Move between Mirabase Cloud and your own server | Files move with a Space export and import; memories and version history do not ([what moves](docs/editions.md#moving-data-between-deployments)) |

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/layers-dark.svg">
  <img alt="The three layers of a Space and the Context Compiler: an agent writes files and conversations; they are stored as versioned files, parsed and indexed into knowledge, and turned into memories that cite a file version and a sentence; the Context Compiler draws on all three and returns one cited context pack per task within a token budget." src="docs/assets/layers-light.svg" width="680">
</picture>

A Space keeps three layers over the same data, each built on the one before. The Context Compiler reads across all three and returns one cited pack per task.

### 1. File system

<img alt="Film: three agents share a Space, each with its own key and role. The coder writes code directly, the researcher's edit to the plan waits for approval, every change lands in the change feed, and a file is reverted to an earlier version." src="docs/assets/films/01-file-system.gif" width="820">

Agents write files by path. Every change creates an immutable version, and a Space also has branches and trash.

<details><summary>What the film shows</summary>

In the film, three agents share a Space, each with its own key and role. The coder writes code directly, the researcher's edit to the plan waits for approval, every change lands in the change feed, and a file goes back to an earlier version.

</details>

### 2. Knowledge base

<img alt="Film: the optional knowledge map groups a Space's facts by topic, links files that name the same people and companies, marks a duplicate and a superseded contract, sums a table column without a model, and returns a fact citing launch.md at version 2." src="docs/assets/films/02-knowledge-base.gif" width="820">

Each version, tables included, is parsed, chunked, and indexed for full-text and vector search.

<details><summary>What the film shows</summary>

In the film, the optional knowledge map (off by default) groups a Space's facts by topic, links files that name the same people and companies, marks a duplicate file and a superseded contract, and sums a table column without a model.

</details>

### 3. Long-term memory

<img alt="Film: chat lines become memories that quote their source. After a move from Berlin to Lisbon, the Berlin memory stays in history and reads return Lisbon; a request to forget a phone number hides it with an undo; a new session uses the saved preferences." src="docs/assets/films/03-memory.gif" width="820">

Facts from files and conversations become memories, each citing a file version and a sentence.

<details><summary>What the film shows</summary>

In the film, chat lines become memories that quote their source. After a move from Berlin to Lisbon, the Berlin memory stays in history and reads return Lisbon; forgetting a phone number hides it, and that can be undone; a new session uses the saved preferences.

</details>

### Context Compiler

<img alt="Film: a task has more context than its 4,000-token budget, and POST /v2/retrieval/context compiles a cited context pack within it. On LoCoMo with Claude Haiku answering, 5,510 input tokens per question instead of 31,299 for the whole conversation, at 82.92% accuracy against 86.10%." src="docs/assets/films/04-context-compiler.gif" width="820">

One call returns a cited pack for a task, drawn from all three layers, rechecked for the caller's access and fit to a token budget.

<details><summary>What the film shows</summary>

In the film, a task has more context than its 4,000-token budget, and `POST /v2/retrieval/context` compiles a pack within it. The measured token savings are under [Benchmarks](#benchmarks).

</details>

### Why files are the core

<img alt="Film: launch.md is written at version 1 and is searchable right away; facts and memories are extracted, each citing version 1. Editing Friday to Monday moves the unchanged memory to version 2 and replaces the Friday one, so the answer to when we ship is Monday, citing launch.md at version 2." src="docs/assets/films/05-files-to-memory.gif" width="820">

Mirabase treats source files as the single source of truth and derives versions, search passages and memories from them.

<details><summary>What happens to memories when you edit, delete or purge a file</summary>

When "Friday" becomes "Monday" in `launch.md`, memories citing unchanged sentences move to the new version at once; memories tied to the edited sentence are re-extracted and replaced in a single transaction, or retired after a grace period (6 hours by default) if no update arrives. Deleting a file hides its memories, restoring it brings them back, and purging removes them unless another source still supports them.

</details>

<details><summary>Under the hood</summary>

- **One engine process with roles.** A single Node.js engine (`apps/mirabase-engine`) serves `/v2`, `/mcp`, and background jobs; `MIRABASE_ROLE` selects any combination of `ingest` (writes), `retriever` (reads) and `worker` (background jobs), or all three when unset.
- **PostgreSQL for state and jobs.** PostgreSQL stores files, versions, chunks, memories, and the job queue, with row-level security between tenants and no separate message broker.
- **Originals and vectors.** Original files live in an object store or a local directory; dense vectors live in a vector index or, in the starter, PostgreSQL.
- **Models as HTTP endpoints.** Embedding, reranking, and chat models are optional and connect over HTTP.
- **Rechecked before return.** Search candidates are verified against PostgreSQL for caller access and current version before being returned.

For the memory lifecycle (write to forgetting), request path, repository layout, and extension recipes, see [docs/architecture.md](docs/architecture.md) (or [AGENTS.md](AGENTS.md) for coding agents).

</details>

## Share a Space across agents

Each agent can have its own key and a viewer or editor role, and works on the same files, knowledge and memory as the others.

- **The same data for every client.** Claude Code, Codex, Cursor and any other MCP client connect to the same Space at `/mcp`; the SDKs and the REST API reach the same data.
- **Check before overwriting.** Read a file to get its `etag` (`mira.files.read` over MCP) and send it as `If-Match` (`if_match` in MCP) when you write. If another version was written in the meantime, the write fails with `412 precondition_failed` and nothing is overwritten.
  A Space owner can turn on `require_if_match_for_agents`: an agent that overwrites an existing file without `If-Match` then gets `428 precondition_required` and is told to reread and retry.
- **See who changed what.** A new version records its writer: the connection it came through (an MCP connection, a delegation or a key) and the name of that connection's key at the time, such as "Claude" or "Cursor". The name is always a key's name, never what a client says about itself, so a person writing in a session or a delegation has none. An approved proposal keeps the name of the connection that proposed it. Anyone who can read the Space sees the name in the versions list and the receipt of a file write (`written_by`), and in `mira_history` and `mira_save` over `/mcp/lean`; key and client details are shown to tenant admins only. Lineage and the source dossier do not show it yet. Versions written before writers were recorded show `written_by: null`, "writer not recorded".
  A file write (`PUT` or `PATCH files`, or `mira_save`) can carry a one-line `message` and the version it was based on (`If-Match`, or `base_version_id`, which is recorded but not enforced); a write whose base was not the latest version is flagged `stale_base`. These writes also record the lines they added and removed for text files of up to 1 MiB; uploads, reverts and entry writes record no line counts, nor does a change too scattered to count.
  The change feed lists changes, and activity (`mira.activity` over MCP) groups recent changes by principal, not by connection: agents connected as the same person appear as that person. Both take `actor_id`, `exclude_actor` and `session_id` filters and show the principal's display name (`actor_display_name` in the change feed). Without `session_id`, activity also counts the writes refused with 412 or 428 (a lower bound).
- **Carry context into a session.** With the Claude Code plugin, a session starts with what Mirabase remembers and what changed in the last three days, and its conversation is saved to the Space.
  In a checkout set up with the plugin's `mirabase-team` script, Claude Code and Codex sessions also write a handoff (task, last note, files edited, uncommitted changes, open items) when they stop, compact or end, and the next session starts with the previous handoff and other agents' recent ones.
  There, each session takes an edit lease on the files it changes: by default, the first change to a file that another session is editing is stopped before anything is written, and the agent is told to ask the user. Leases apply only to agents that run the hooks, not to people.

<details><summary>Client differences</summary>

`npx @mirabase/mcp install` writes the configuration for Claude Code, Codex, Cursor, Windsurf, VS Code, Claude Desktop and DeepSeek Harness (since 0.11.5). By default the plugin's hooks run only in Claude Code. Without them, Codex connects over MCP and reads a section in `AGENTS.md`, and its conversations are not saved. Cursor and other MCP-only clients get the tools without hooks, so they have no handoffs or edit leases.

`mirabase-team init` creates one agent per role (lead, worker, reviewer, reader), each with its own key and display name; the worker changes other agents' files through proposals, and the reader only reads. `assign --codex` gives a Codex checkout the same hooks: its handoffs and edit leases work, and its conversations are saved to the Space like Claude Code's. The commands are in [mirabase/skills](https://github.com/mirabase/skills#several-agents-on-one-project).

</details>

Setup: [docs/mcp.md](docs/mcp.md#connect-a-client). Rules for several agents in one Space: [docs/api.md](docs/api.md#several-agents-in-one-space).

## Why Mirabase

Mirabase takes the place of a memory service, file storage and a RAG pipeline wired together ([how it compares](https://mirabase.io/compare)).

<details><summary>Five reasons to choose Mirabase</summary>

- **Files with history.** Every change creates an immutable version you can list, diff, and revert, alongside branches, snapshots, and trash. Mirabase parses text, Markdown, PDF, Office documents, and web pages, plus images and audio when you configure OCR and transcription.
- **Memories you can check and correct.** Memories extracted from files and conversations cite the version and sentence they came from, and follow the file when it changes; memories you write directly can carry sources. Memories distilled from files, texts or web pages that an agent writes through an MCP tool start as candidates, outside retrieval; someone with `memory:confirm` confirms them for retrieval or rejects them. When a fact changes ("moved to Lisbon" after "lives in Berlin"), the old memory stays in history with `replaced_by`, and reads return the current value first. You can correct a memory, forget it (by default you can restore it within 30 days), or erase it for good.
- **A view for people and one for agents.** In the console (Mirabase Cloud, or `mirabase web` on your machine), people browse files and versions, memories with their sources, and what an agent receives for a question. Agents get a context pack within a token budget; each item cites a file version and is rechecked for the caller's access. A File Card tells an agent what a file holds before it reads the file. `POST /v2/retrieval/answer` cites file versions and returns `status: "abstained"` when no stored content supports an answer.
- **Self-hosted, with backup and export.** The engine is Apache-2.0 and sends no usage telemetry. Run it on one machine or on your own cluster with the same image. On the starter and the one-machine stack, `./scripts/self-host.sh backup` and `restore` copy every data volume (add `--starter` on the starter), so memories and version history are included. A Space export packages the latest version of each file (up to 10,000 files) as a tar; memories, version history, and texts and conversations added through `ingest` stay behind.
- **Open and modular.** Models, embeddings, the reranker, OCR and transcription sit behind typed ports: use any OpenAI-compatible endpoint or Ollama, or add a plugin. Dense search runs in a vector index, or inside the main database for small deployments; files go to an object store or a local disk; and the SDKs, CLI and framework integrations are in this repository. See [Extending Mirabase](docs/architecture.md#extending-mirabase).

</details>

## Benchmarks

Mirabase gives an agent what a task needs in fewer tokens. On LoCoMo, its context uses 82% fewer input tokens than the whole conversation and keeps 96% of the accuracy. On a held-out project set, one context-pack call per question answered all 22 questions with less than half the tokens of default search. Settings and methodology notes for every result: [docs/benchmarks.md](docs/benchmarks.md).

### Input tokens on LoCoMo

| Setup (LoCoMo, 1,540 questions, Claude Haiku answering) | Accuracy | Input tokens per question |
| --- | --- | --- |
| Whole conversation in the prompt | 86.10% | 31,299 |
| Mirabase context (deep tier, 4,000-token budget) | 82.92% | 5,510 |

Self-run: the Mirabase arm on this repository's `/v2` API (2026-12-02), the whole-conversation arm on 2026-11-13, with the same questions, answer prompt, answering model and judge (Claude Haiku 5.5, 3 judge runs). Input tokens include the full answer prompt: instructions, question, and context. LoCoMo has no held-out split; the 446 adversarial questions are excluded, as the EverOS framework does. The chart is in [See it work](#see-it-work).

### Context pack on a held-out project set

| Method (22 held-out questions over a synthetic project corpus) | Correct | Total tokens |
| --- | --- | --- |
| Mirabase context pack, one call per question | 22 / 22 | 8,829 |
| Default search (top 20 passages) | 18 / 22 | 18,856 |

With the knowledge layer on, context packs used another 18% fewer tokens with no question lost. Self-run on 2026-12-02 with a build of this repository; Claude Haiku 5.5 extracts, answers and judges; embeddings and reranking were word-based stand-ins; the evaluation code is not in this repository yet. Reading the relevant files whole also answered 22 of 22 with fewer tokens, but it needs the list of files in advance and made 52 calls instead of 22 ([details](docs/benchmarks.md#layered-evaluation-files-knowledge-memory-context-and-handoff)).

### Accuracy compared with MemOS and Mem0 on LoCoMo

| System (LoCoMo, 1,540 questions) | Accuracy | Run by |
| --- | --- | --- |
| Mirabase (older v1 API, self-run) | 82.21% | Mirabase, 2026-09 |
| MemOS | 80.76% | EverMemOS paper (arXiv 2601.02163, Table 1) |
| Mem0 | 64.20% | EverMemOS paper (arXiv 2601.02163, Table 1) |

All three ran in the EverOS evaluation framework with the same answering model, gpt-4.1-mini, and were judged by gpt-4o-mini (for MemOS and Mem0, averaged with two additional judge models, as the paper reports). Mirabase ran on the older v1 API, not the `/v2` API in this repository. LoCoMo has no held-out split ([methodology notes](docs/benchmarks.md#locomo-everos-framework)).

## Deploy

**Do I need to install PostgreSQL and Qdrant?** Both Docker setups start the services they need. The AWS template runs in your own account. [Mirabase Cloud](docs/editions.md) manages storage for you.

| Deployment | PostgreSQL | Vector search | Original files |
| --- | --- | --- | --- |
| [One container](#run-it-in-one-container) or [Compose starter](compose.quickstart.yml) | Included locally | The engine scores vectors stored in PostgreSQL. Qdrant is optional for larger deployments. | Local volume |
| [Full one-machine Compose](docker-compose.yml) | Local container | Qdrant on the same host | Local SeaweedFS |
| [Self-hosted on AWS](docs/self-hosting.md#aws) | The template creates RDS | PostgreSQL by default, or supply an existing Qdrant endpoint via `VectorIndexUrl` | S3 |
| [Kubernetes](docs/self-hosting.md#kubernetes) | Bring your own | Bring Qdrant by default, or use PostgreSQL with the minimal values | S3-compatible store or persistent volume |

For production, run the one-machine stack: the engine with its database, vector index and object store, set up by one script. Free port 4010 first. Use `docker stop -t 90 mirabase` for the single container or `docker compose -f compose.quickstart.yml down` for the starter. Both keep the data volume. From a clone, or from the `mirabase` directory you already have (then skip the first line):

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
./scripts/self-host.sh up
./scripts/self-host.sh models
eval "$(./scripts/self-host.sh client-env)"
mirabase web --open
```

1. `./scripts/self-host.sh up` generates the secrets, starts the stack and saves the root key. The first start downloads the engine image and a 610 MiB embedding model. For a domain with automatic HTTPS, put `MIRABASE_DOMAIN` in `.env` before this first `up` (see Production below).
2. `./scripts/self-host.sh models` sets up a model for memories and answers: export a provider key (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, …) or start Ollama first. It asks before it changes anything; search by meaning works without it.
3. `eval "$(./scripts/self-host.sh client-env)"` loads the API address and the root key into this shell, for the CLI and the SDKs. The root key can do everything: use this shell to manage Mirabase, and give each agent its own key (see Production below).
4. `mirabase web --open` serves the console at `http://127.0.0.1:4011` on the machine where you run it and opens it in your browser: files and their versions, memories and their sources, what an agent receives for a question, the connected agents with their Spaces, keys, members and the processing queue. Install the CLI first: `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` or `npm install -g @mirabase/cli`. With the engine on a server, run it on your own computer with the server's API URL and a key.

Only trying it? The starter in the [Quickstart](#quickstart) takes one command. `./scripts/self-host.sh doctor` checks the prerequisites, containers and models at any time ([Self-hosting](docs/self-hosting.md#docker-compose-one-machine)).

<details><summary>Production: a domain with TLS, keys, backups and upgrades</summary>

- **A domain with automatic certificates:** point the name at this machine, open ports 80 and 443, and put `MIRABASE_DOMAIN` in `.env` before the first `up`; a bundled proxy obtains the certificates ([how](docs/self-hosting.md#docker-compose-one-machine)).
- **A key per agent:** never give the root key to an agent; issue each one a key limited to its Spaces ([docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key), [Keys](docs/self-hosting.md#keys)).
- **Backups and upgrades:** `./scripts/self-host.sh backup` and `restore` (on the starter and the one-machine stack; on Kubernetes and AWS, use your provider's snapshots); to upgrade, back up, update the checkout and run `docker compose up -d --wait` ([Backups](docs/self-hosting.md#backups), [Upgrading](docs/self-hosting.md#upgrading)).
- **Sizing and scaling:** [Sizing](docs/self-hosting.md#sizing), [Scaling](docs/self-hosting.md#scaling).

</details>

<details><summary>Kubernetes and AWS: compare the four deployment options</summary>

All four deployment options use the same image and migrations, differing only in drivers and replica counts. On a single machine, `./scripts/self-host.sh up` sets up and starts the full Docker Compose stack in one command. The Compose files, the Helm chart and the AWS template start the published engine image by default; you can also run an image [built from this checkout](docs/self-hosting.md#build-the-image).

| | Starter | One machine | Kubernetes | AWS |
|---|---|---|---|---|
| For | Trying it out and development | A small team, an internal tool | A company with a platform team | A team that wants its own cloud account |
| Runs | Engine, database and a small embedding model; originals on a local volume; search inside the database | Engine, database, vector index, object store, optional TLS proxy | API and worker replicas; your managed database and storage | Fargate services, a managed database, object storage, a load balancer |
| Start | [One command, or three from a clone](#quickstart) | [`./scripts/self-host.sh up`](docs/self-hosting.md#docker-compose-one-machine) (or step by step: `init`, `docker compose up -d --wait`, then `docker compose run --rm -T bootstrap`) | [Two Secrets, then `helm install`](docs/self-hosting.md#kubernetes) | [Deploy the stack, then three one-time tasks](docs/self-hosting.md#aws) |
| Models | A small local embedding model; the answer model you choose with `./scripts/setup-models.sh` | A small local embedding model; a chat model you add with `./scripts/self-host.sh models` | Endpoints you name in `config`; word-based search until then | Endpoints you name as stack parameters; word-based search until then |
| Limits | One process; dense search up to about 50,000 chunks per search scope, text-only search beyond | One machine; add worker processes | API and workers scale independently | Same as Kubernetes with `VectorIndexUrl`; without it, the Starter dense-search limit applies (about 50,000 chunks per scope) |
| Guide | [Starter](docs/self-hosting.md#starter) | [Docker Compose](docs/self-hosting.md#docker-compose-one-machine) | [Kubernetes](docs/self-hosting.md#kubernetes) | [AWS](docs/self-hosting.md#aws) |

</details>

<details><summary>Platform support</summary>

| Platform | Starter and Compose | Notes |
|---|---|---|
| macOS, Apple silicon and Intel | Yes | Docker Desktop, OrbStack or Colima. The CLI installs with Homebrew or npm and is built for both. Maintainers run the starter and Compose on Apple silicon |
| Linux x86-64 and arm64 | Yes | Signed multi-arch engine images (amd64 and arm64) with an SBOM. CI runs the quickstart on x86-64 for every change, and on both x86-64 and arm64 for every release |
| Windows 11 | Through WSL 2 | WSL 2 with Docker Desktop's WSL integration; the CLI runs in WSL 2 and has no native Windows build yet ([docs/sdks.md](docs/sdks.md#cli)). The starter also runs from PowerShell ([docs/configuration.md](docs/configuration.md#windows-without-wsl)) |
| Kubernetes 1.28 or later | Helm chart | Official Helm chart, published as an OCI artifact with each release. CI validates the rendered manifests against Kubernetes 1.28 schemas and installs the chart on a kind cluster, opens a tenant, writes and searches. The maintainers have also run it on a live Kubernetes cluster |

</details>

## Mirabase Cloud

Mirabase Cloud runs the same engine and API as a hosted service at [mirabase.io](https://mirabase.io). Sign in at [console.mirabase.io](https://console.mirabase.io) with GitHub or with a code sent to your email, and create an API key; the API is at `https://api.mirabase.io`, and MCP clients connect to `https://api.mirabase.io/mcp`.

<details><summary>Default address, telemetry and moving data</summary>

- The SDKs, the CLI and the MCP installer connect to `https://api.mirabase.io` unless you give them another address.
- The engine sends no usage telemetry. A self-hosted deployment is not a trial: it has no storage or monthly-write quota unless you set one. [docs/editions.md](docs/editions.md) covers the differences between self-hosting and the hosted service.
- Code moves between the two unchanged. Data moves as files only, through a Space export and import ([what moves](docs/editions.md#moving-data-between-deployments)).

</details>

## Integrations

MCP for coding agents, SDKs for TypeScript, Python and Go, a CLI, and adapters for agent frameworks in TypeScript and Python.

<details><summary>Clients, SDKs, frameworks and examples</summary>

| Category | Included |
|---|---|
| Agent clients | MCP server at `/mcp`; configs and an installer for Claude Code, Codex, Cursor, Windsurf, VS Code, Claude Desktop and DeepSeek Harness (since 0.11.5) ([integrations/mcp](integrations/mcp/)); an agent plugin with skills and hooks ([mirabase/skills](https://github.com/mirabase/skills)) |
| SDKs | TypeScript (`@mirabase/sdk`), Python (`mirabase`), Go, and a Go CLI that mounts and syncs a Space ([docs/sdks.md](docs/sdks.md#cli)) |
| TypeScript frameworks | Vercel AI SDK, LangChain.js, LangGraph.js, OpenAI Agents SDK, Mastra |
| Python frameworks | LangChain, LangGraph, LlamaIndex, OpenAI Agents SDK, CrewAI, Google ADK |
| Examples | Chat with your files, branch review, per-user memory, a research assistant, memory for a coding agent ([examples](examples/README.md)) |

See [docs/sdks.md](docs/sdks.md) to build the SDKs and CLI from this checkout, and [integrations/README.md](integrations/README.md) for framework adapters.

</details>

<details><summary>Install the CLI</summary>

The `mirabase` CLI mounts and syncs a Space, and `mirabase web` serves the console on your machine ([docs/sdks.md](docs/sdks.md#cli)). `mirabase sync` and a mount write to a branch, not to main: the changes appear on main, and in search on main, after you merge that branch with `mirabase branch merge`. Install the CLI with Homebrew or npm, on macOS and Linux:

```bash
brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase
npm install -g @mirabase/cli
```

Or download the archive for your platform from the [GitHub releases page](https://github.com/mirabase/mirabase/releases).

</details>

## Extending Mirabase

Extend Mirabase through the API, the MCP server, skills, the change feed and webhooks, or a plugin: a model provider, a file parser or a processing hook. To work on the code itself, or to add a skill, a model provider, an MCP tool, a file parser or a processing hook, start with [docs/develop.md](docs/develop.md).

<details><summary>Extension points and recipes</summary>

Mirabase can be extended through the HTTP API (`/v2`, described by `GET /v2/openapi.yaml` and, for agents, `GET /llms.txt`), the MCP server (`/mcp`, with toolsets and a smaller surface at `/mcp/lean`), skills stored in a Space, the Claude Code plugin ([mirabase/skills](https://github.com/mirabase/skills), set up in [docs/mcp.md](docs/mcp.md#claude-code)), the change feed and webhooks, model provider plugins ([docs/providers.md](docs/providers.md)), and plugins that add file parsers and processing hooks. [docs/architecture.md](docs/architecture.md#extending-mirabase) has the recipes and lists what is not extensible yet.

</details>

## Roadmap and feature requests

The [Engineering Overview](https://mirabase.io/roadmap/overview) maps each component to its code, its guide and what is planned for it. Tell us what to build next. The public roadmap at [mirabase.io/roadmap](https://mirabase.io/roadmap) shows what is in progress and what is planned; voting opens there soon. Until then, upvote or start an idea in [Discussions > Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas). [docs/roadmap.md](docs/roadmap.md) lists the directions already decided.

<details><summary>Request a feature or propose a change</summary>

- **Request a feature:** open a [feature request](https://github.com/mirabase/mirabase/issues/new?template=feature_request.yml). Describe the problem you are trying to solve first, then what you would like Mirabase to do.
- **Still an open question?** Start a discussion in [Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas).
- Changes to the public API or the data model go through the `rfc` process in [GOVERNANCE.md](GOVERNANCE.md).

</details>

## Contributing

Pull requests are welcome: start with [CONTRIBUTING.md](CONTRIBUTING.md).

<details><summary>How contributions are reviewed, and where to start</summary>

Pull requests are welcome. For now an approved pull request is applied by a maintainer and closed with the label `landed`, with you credited as co-author ([why](CONTRIBUTING.md#how-approved-pull-requests-reach-main-for-now)). Read [CONTRIBUTING.md](CONTRIBUTING.md) for [where help is most wanted](CONTRIBUTING.md#where-help-is-most-wanted), what we do not accept, setup, tests to run, and how changes are reviewed; [triage.md](docs/community/triage.md) says how quickly issues and pull requests get an answer. If you use Claude Code or Codex, it reads [AGENTS.md](AGENTS.md): tell it what you want to build, and it starts with this repository's layout, commands, and rules.

</details>

## Community

- Questions, ideas and show-and-tell: [Discussions](https://github.com/mirabase/mirabase/discussions)
- Bugs and feature requests: [Issues](https://github.com/mirabase/mirabase/issues)
- Security reports: [SECURITY.md](SECURITY.md), never a public issue; what stored content can do to an agent: [docs/security-model.md](docs/security-model.md)
- Design tokens, components and the style guide of mirabase.io and the console: [mirabase/design-system](https://github.com/mirabase/design-system)
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Governance](GOVERNANCE.md)
- If Mirabase is useful to you, star the repository: it helps other people find it

<a href="https://star-history.com/#mirabase/mirabase&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date&theme=dark">
    <img alt="Star history of mirabase/mirabase: GitHub stars over time" src="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date" width="600">
  </picture>
</a>

## License

[Apache License 2.0](LICENSE). See also [NOTICE](NOTICE). The license does not cover the Mirabase name and logo: see [TRADEMARKS.md](TRADEMARKS.md).
