# Battle Training MCP + Mirabase Memory Example

Connects a coding agent to the [battle.training](https://battle.training) Streamable HTTP MCP server (`https://api.battle.training/mcp`) and stores post-match tactical lessons in a Mirabase Space over MCP.

## What it shows

1. **Streamable HTTP MCP client (`arena-client.mjs`)**: zero-dependency Node.js ESM client supporting both `application/json` and `text/event-stream` (SSE) MCP responses.
2. **Live ratings**: `--live` compares the first rated competitor on the public ladder with `house-starter`. If the starter is missing from the ladder, the demo looks up its active version with `get_bot`. It prints the comparison even without Mirabase credentials. If either rating is unavailable, it stops before writing a note.
3. **Deterministic offline tests (`arena-client.test.mjs`)**: spins up local mock Streamable HTTP MCP servers on `127.0.0.1` so `node --test` runs keyless with zero external network calls.

## Run

```bash
# Run offline unit tests (no API keys required)
(cd examples/battle-training-mcp && pnpm test)
# Or directly with Node:
node --test examples/battle-training-mcp/arena-client.test.mjs

# Read live ratings from https://api.battle.training/mcp
node examples/battle-training-mcp/demo.mjs --live

# Optional: set MIRABASE_API_URL and AGENT_KEY in the copy to save the note
cp examples/battle-training-mcp/.env.example examples/battle-training-mcp/.env
node --env-file-if-exists=examples/battle-training-mcp/.env examples/battle-training-mcp/demo.mjs --live
```

`MIRABASE_API_URL` must be https, or plain http on this machine (`localhost`, `127.0.0.0/8` or `[::1]`), and a redirect is not followed, so `AGENT_KEY` and the note never cross a network unencrypted. If the agent may only propose changes to the file and the write becomes a proposal, the demo prints `"saved":false,"reason":"proposal"` with the proposal's id: the file stays unchanged until a reviewer approves it.
