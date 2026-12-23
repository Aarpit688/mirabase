# MCP setup for Claude Code and Cursor, with a prompt pack

Connects Claude Code, Cursor, VS Code or Claude Desktop to the Mirabase MCP server with the agent's own key, checks the
connection end to end, and gives you prompts that use it well ([prompts.md](prompts.md)).

## Run it

```sh
cd examples/mcp-setup
cp .env.example .env               # MIRABASE_API_URL and AGENT_KEY (hosted: https://api.mirabase.io)
pnpm start                         # writes the configs here, prints the setup commands, then runs the smoke test
```

`AGENT_KEY` holds the agent's own key, limited to one Space, never the root key: a client that reads
`MIRABASE_API_KEY` from a shell where the root key is loaded would get every permission. On a self-hosted server,
`./scripts/self-host.sh agent` issues one and writes it to `~/.config/mirabase/agent.env`; `docs/mcp.md`, "Give the agent
its own key", has the same steps by hand.

`pnpm configure` writes, for the URL in `.env`:

| File | For | Key |
| --- | --- | --- |
| `.mcp.json` | Claude Code and VS Code (1.142 or newer) in this folder | `${AGENT_KEY}` from your environment |
| `.cursor/mcp.json` | Cursor in this folder | `${env:AGENT_AUTH}`, a copy of `AGENT_KEY` (see below) |

and prints the `claude mcp add ... --scope user` command, the Cursor install link and the Claude Desktop config (all
from `@mirabase/mcp`; the hosted versions are in `integrations/mcp/hosts/`).

Then, in Claude Code: `export AGENT_KEY=...` (or `. ~/.config/mirabase/agent.env`), run `claude` in this folder, approve the `mirabase` server, and
try a prompt from [prompts.md](prompts.md).

For Cursor, also add `export AGENT_AUTH="$AGENT_KEY"` to your shell profile, below the line that sets `AGENT_KEY`. Cursor's
Agents Window on macOS and Linux does not pass a variable whose name ends in `_KEY` to MCP servers
([docs/mcp.md](../../docs/mcp.md#cursor)).

`pnpm smoke` talks to the server the way a client does: `initialize`, `tools/list`, `mira.files.write`,
`mira.files.read` (and a REST `HEAD` that must see the same version), and `mira.answer`, which must cite the file
(skipped when the key does not have `knowledge:answer`). It writes `/mcp-smoke/decision.md` in your default Space, so
the key must be able to write there. `MIRABASE_API_URL` must be https, or plain http on this machine (`localhost`,
`127.0.0.0/8` or `[::1]`), and a redirect is not followed, so `AGENT_KEY` never crosses a network unencrypted.

The smoke test does not start Claude Code, Cursor or VS Code (that would change their settings on your machine);
it checks the endpoint and key those configs point to.

Measured on the local stack: `pnpm e2e` 2.8 s. Against `pnpm dev:stack` the answer comes from the examples'
stub model, which is not a language model.
