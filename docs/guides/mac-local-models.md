# Guide: a personal Mac with local models

One person, one Mac, nothing sent to a hosted model. The engine runs in Docker, the models run on the Mac.

| | |
|---|---|
| Deployment | The one-machine Compose stack (`./scripts/self-host.sh up`); the starter is fine for trying it |
| Models | Embeddings: the bundled model in a container. Answers and memories: Ollama or LM Studio on the Mac |
| Machine | Apple silicon, 16 GB of memory or more (8 GB for Docker, the rest for the model), 30 GB of free disk |
| Network | Everything on `127.0.0.1`; no domain, no TLS |

## Set it up

1. Install Docker Desktop and give it at least 8 GB of memory (Settings, Resources).
2. Install Ollama and pull a chat model of 7-8B parameters or more, for example `ollama pull qwen3:8b`. Give it a
   context of 16384 tokens or more ([Use a local model](../local-models.md#context-size)).
3. Start the stack and connect the model:

   ```bash
   git clone --branch v0.11.8 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
   ./scripts/self-host.sh up
   ./scripts/self-host.sh models --provider ollama
   eval "$(./scripts/self-host.sh client-env)"
   ```

   `models` sends the model one long prompt before it writes anything, sets `LLM_MAX_INFLIGHT=1` (Ollama answers one
   request at a time) and the longer waits a local model needs, and restarts the engine.
4. Connect your agent: [MCP](../mcp.md#connect-a-client). Give it its own key, not the root key.

## Settings that matter here

All in `.self-host/engine.env`; [Environment variables](../environment-variables.md) marks each one 必需
(required), 常用 (common) or 高级 (advanced).

| Setting | Value | Why |
|---|---|---|
| `LLM_BASE_URL` | `http://host.docker.internal:11434/v1` | The engine runs in a container; the Mac is `host.docker.internal` from there |
| `LLM_MAX_INFLIGHT` | `1` (Ollama), `4` (LM Studio) | A local server queues or refuses requests beyond what it handles |
| `MIRABASE_WORKERS` | `2` | Fewer parallel jobs leave the Mac responsive during a large import |
| `MIRABASE_ENGINE_MEMORY` (in `.env`) | `3g` | The default `4g` is more than one person needs |

A large import makes the model busy for a while: every file is summarised and distilled. Search by meaning works as
soon as a file is indexed; memories follow. `GET /v2/queue` shows how far it is.

## Keep it safe

- **Back up weekly** and before every upgrade: `./scripts/self-host.sh backup`, then copy `backup/` to another disk.
  It contains every secret of the deployment: Time Machine is fine, a shared folder is not.
- **Check it** after a macOS or Docker update: `./scripts/self-host.sh doctor`.
- Docker Desktop stops when you log out; the stack starts again with Docker (`restart: unless-stopped`).

## When something goes wrong

| Symptom | Cause | Fix |
|---|---|---|
| Answers return `503 answer_not_configured` | No model connected | `./scripts/self-host.sh models --provider ollama` |
| Memories never appear, files say `processed` | The model's context is too small, or it times out | [Use a local model](../local-models.md#when-something-goes-wrong) |
| The Mac is slow during an import | Workers and the model compete | Lower `MIRABASE_WORKERS`; the import continues in the background |
