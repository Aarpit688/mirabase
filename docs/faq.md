# Frequently asked questions

Short answers to what people ask first, each with the page that has the detail. Terms are defined in the [Glossary](glossary.md).

## What Mirabase is

### What is Mirabase?

Mirabase is everything you need to give your agents better context: an open-source context system for AI agents, where they share versioned files, a knowledge base, long-term memory, and the Context Compiler. Agents write files and conversations over REST or MCP. Mirabase versions every write, parses and indexes the content for search, extracts memories that cite the file version and sentence they came from, and compiles the context a task needs within a token budget. See [Concepts](concepts.md).

### How is Mirabase different from a memory layer for agents?

Services that only store memories keep short facts. Mirabase keeps the source too: it extracts memories from versioned files and conversations, each memory cites the file version and sentence it came from, and it follows the file when the file changes. [mirabase.io/compare](https://mirabase.io/compare) compares it with other memory systems, capability by capability, with a link to each vendor's documentation.

### Is Mirabase a vector database or a RAG framework?

Neither. It uses full-text and vector search internally, but what it stores and returns are files with versions, passages, memories with sources, and a context pack for a task. A Space has three layers over the same data: versioned files, extracted knowledge and memory with provenance. The context compiler reads across all three. See [Architecture](architecture.md).

### What happens to a memory when its source file changes?

Memories tied to sentences that did not change move to the new version immediately. Background jobs re-distill the changed text and replace the memories that came from it. Deleting a file hides its memories, restoring the file brings them back, and purging removes them unless another source still supports them. See [Architecture](architecture.md).

### Can a memory be forgotten, and can that be undone?

Yes. Forgetting a memory hides it immediately, and by default you can restore it within 30 days. Erasing one is permanent.

## Running it

### Is Mirabase open source?

Yes. The engine, the TypeScript, Python and Go SDKs, the CLI and the framework integrations are under the [Apache License 2.0](../LICENSE). The license does not cover the Mirabase name and logo; see [TRADEMARKS.md](../.github/TRADEMARKS.md).

### Can I self-host Mirabase?

Yes, in four ways that use the same image and migrations: a starter for trying it out, Docker Compose on one machine, Kubernetes with a Helm chart, and an AWS template. A self-hosted deployment has no storage or monthly-write quota unless you set one. See [Self-hosting](self-hosting.md).

### What do I need to try it?

Git and Docker with Compose, 6 GiB of memory and 12 GB of free disk. No model API key and no local Node.js are needed: the starter runs a small local embedding model, and files, versions and search work at once. Answers and memories need a language model that you choose with `./scripts/setup-models.sh`. See the [Quickstart](quickstart.md).

### Does Mirabase need a model API key?

Not to run. Storing, versioning and searching files work without one. On the starter and the one-machine stack search ranks by meaning with a small local embedding model; the Helm chart and the AWS template rank by shared words until you name an embedding endpoint. Extracting memories and writing answers need a chat model, and none is chosen for you: until you connect one, answers return `503 answer_not_configured` and no memories are made. To connect one, export one provider key or run Ollama and run `./scripts/setup-models.sh`. To see the flow without a model, `./scripts/setup-models.sh --provider stand-in` connects a stand-in that quotes sentences back; it is not a language model. See [Configuration](configuration.md#models).

### What does Mirabase run on?

One engine process (Node.js) that serves the API, the MCP server and the background jobs, and PostgreSQL for files, versions, chunks, memories and the job queue. Original files live in an object store or a local directory, and dense vectors in a vector index or, in the starter, in PostgreSQL. There is no separate message broker. See [Architecture](architecture.md).

### Does the engine send telemetry?

No. The engine does not send usage data to us or to anyone else. See [Open source and Mirabase Cloud](editions.md).

### What is the difference between this repository and Mirabase Cloud?

This repository is the complete engine. Mirabase Cloud is the hosted service at [mirabase.io](https://mirabase.io): it runs the same engine and API and adds sign-in, teams and billing, and runs scaling, backups and upgrades for you. The console is in both: a self-hosted engine has it on your machine with `mirabase web`. See [Open source and Mirabase Cloud](editions.md).

### Can I move between Mirabase Cloud and a self-hosted engine?

Your code can: both run the same API, so only the address and the key change. Your files can: export each Space as an archive and import it on the other side. The archive format is the same everywhere. The [steps](self-hosting.md#from-the-starter-to-the-one-machine-stack) are written for moving from the starter to the one-machine stack; for Mirabase Cloud, use its address and a key issued there. Memories, texts and conversations added through `ingest`, and version history do not move; the destination distills the imported files again. [Open source and Mirabase Cloud](editions.md#moving-data-between-deployments) lists what moves and what stays behind.

## Connecting agents and code

### Does Mirabase have an MCP server?

Yes. The engine serves an MCP server at `/mcp`, with toolsets to list fewer tools and a smaller set of six tools at `/mcp/lean`. There are configurations and an installer for Claude Code, Codex, Cursor, Devin Desktop (formerly Windsurf), VS Code, Claude Desktop and DeepSeek Harness (since 0.11.5). See [MCP](mcp.md).

### How do I give Claude Code or Codex memory across sessions?

Run Mirabase, create a key for the agent, and install the Claude Code plugin from [mirabase/skills](https://github.com/mirabase/skills), which also has an `AGENTS.md` section for Codex. The agent then reads context before a task and saves files and decisions for later sessions. See [MCP: Claude Code](mcp.md#claude-code) and [Give the agent its own key](mcp.md#give-the-agent-its-own-key).

### Which SDKs are there?

TypeScript (`@mirabase/sdk`), Python (`mirabase`) and Go, plus a Go CLI that mounts and syncs a Space. All of them use the `/v2` REST API. See [SDKs and CLI](sdks.md).

### Which agent frameworks are supported?

In TypeScript: the Vercel AI SDK, LangChain.js, LangGraph.js, the OpenAI Agents SDK and Mastra. In Python: LangChain, LangGraph, LlamaIndex, the OpenAI Agents SDK, CrewAI and Google ADK (not on PyPI yet). Strands Agents connects over MCP, without a package. For Open Multi-Agent (TypeScript) there is a store in one file that you copy. See [Framework integrations](integrations.md).

### Can I move from Mem0, Zep, Letta, Hindsight or another memory system?

Yes: one command, for Mem0, Zep, Graphiti, Letta, Hindsight, MemOS, LangGraph stores, Supermemory, Cognee and ChatGPT or Claude exports, and for anything else in a documented JSON Lines format. [`@mirabase/migrate`](../integrations/migrate/) reads the export on your disk, never contacts the other service, detects its format, prints what it will write, and imports it when you pass `--apply`. Running it again adds only what is new and corrects memories edited in the source (rows that carry an id).

### Which file types can agents store?

Agents write files by path, and every write keeps a version. Mirabase parses text, Markdown, PDF, Office documents and web pages for search and memory, plus images and audio when you configure OCR and transcription.

### Can a stored document or web page take over my agent?

It can try: text in a file, a saved page or a conversation can contain instructions, and a model may follow text it reads. Mirabase labels everything it returns as reference material, not instructions, keeps who wrote each memory, and enforces what each key may do on the server, whatever the agent is talked into. Give agents that read content you do not control a read-only key, or one without `memory:confirm`, so that what they write waits for review. [Security model](security-model.md) has the details and the recommended setup.

## Status

### How does Mirabase score on benchmarks?

[Benchmarks](benchmarks.md) has the published numbers with their settings and caveats: answer accuracy on a long-conversation memory benchmark, and the input tokens a compiled context uses compared with putting the whole conversation in the prompt. [Measuring quality](measuring.md) has the rules new runs follow.

### Is Mirabase production-ready?

Yes. Mirabase Cloud runs this engine in production, and teams outside Mirabase, including consumer AI platforms with hundreds of thousands of daily active users, have run it in multi-agent workflows. The engine enforces row-level security, forced on every tenant table in PostgreSQL; a scoped key and directory roots for each agent; conditional writes (`If-Match`); idempotency keys that replay a write for 24 hours; search that keeps reading the previous version of a file while the new one is indexed; and an audit log of governance and access events kept for 365 days. While the version is 0.x, [Versioning and compatibility](versioning.md) gives the deprecation and compatibility rules.
