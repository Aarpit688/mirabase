# Battle Training MCP + Mirabase Memory Example

Connects a coding agent to the [battle.training](https://battle.training) Streamable HTTP MCP server (`https://api.battle.training/mcp`) and stores post-match tactical lessons in a Mirabase Space over MCP.

## What it shows

1. **Streamable HTTP MCP client (`arena-client.mjs`)**: zero-dependency Node.js ESM client supporting both `application/json` and `text/event-stream` (SSE) MCP responses.
2. **Tactical telemetry & reflection**: inspects `battle.training` tools, fetches leaderboard snapshots, computes match strategy briefs, and persists structured lessons to Mirabase (`MIRABASE_API_URL` + `AGENT_KEY`).
3. **Deterministic offline tests (`arena-client.test.mjs`)**: spins up local mock Streamable HTTP MCP servers on `127.0.0.1` so `node --test` runs keyless with zero external network calls.

## Run

```bash
# Run offline unit tests (no API keys required)
(cd examples/battle-training-mcp && pnpm test)
# Or directly with Node:
node --test examples/battle-training-mcp/arena-client.test.mjs

# Run live discovery against https://api.battle.training/mcp
node examples/battle-training-mcp/demo.mjs --live

# Optional: persist lesson summary into your Mirabase Space
cp examples/battle-training-mcp/.env.example examples/battle-training-mcp/.env
node --env-file-if-exists=examples/battle-training-mcp/.env examples/battle-training-mcp/demo.mjs --live
```
