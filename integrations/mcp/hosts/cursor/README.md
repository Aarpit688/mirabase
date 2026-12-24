# Mirabase in Cursor

Open the link in [`install-link.txt`](install-link.txt) to add the server in one click, or copy [`mcp.json`](mcp.json) to `~/.cursor/mcp.json` (every project) or `.cursor/mcp.json` (one repository). Get a key for the agent (Mirabase Cloud: in the console; a self-hosted server: as in [docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key)) and set it as `AGENT_KEY`. The config names a variable, `AGENT_AUTH`, so no key is written to a file. That variable is a copy of `AGENT_KEY`: add this line to your shell profile, below the line that sets `AGENT_KEY`:

```bash
export AGENT_AUTH="$AGENT_KEY"
```

The copy is there because Cursor's Agents Window on macOS and Linux does not pass a variable to MCP servers when its name ends in `_KEY`, `_TOKEN` or `_SECRET`, and the server then answers `401` ([Cursor's answer](https://forum.cursor.com/t/env-name-in-mcp-json-is-not-resolved-when-name-ends-in-token-or-key/179948/7)). From the version that has the fix, `AGENT_KEY` works again: Cursor [announced it for 3.37](https://forum.cursor.com/t/env-name-in-mcp-json-is-not-resolved-when-name-ends-in-token-or-key/179948/9), and we have not seen it yet.

What you need: Cursor (now Grok Build). On macOS and Linux it reads the variables your shell profile exports, also when you open it from the Dock; a variable set in one terminal only is there when you start Cursor from that terminal (`cursor .`). On Windows, set a user variable named `AGENT_AUTH` to the agent's key. Restart Cursor after a change. To check the connection, open Customize in the sidebar and select MCPs. A server from a repository's `.cursor/mcp.json` is off until you select Enable.

The config uses `/mcp/lean`, a short tool list for memory and files that costs the agent the fewest tokens per turn: `mira_search`, `mira_read`, `mira_save`, `mira_forget`, `mira_list_spaces` and `mira_history`. For every tool (branches, proposals, cited answers), change `/mcp/lean` to `/mcp`; its tools are named `mira.*`, the names the documentation, the plugin's skills and the Codex section use.

**Self-hosted server.** The files here point at Mirabase Cloud. For your own server, write them with its address, the variable that holds the agent's key and the tool list the documentation names: `node integrations/mcp/dist/cli.js write-configs <dir> --hosts cursor --api-url http://127.0.0.1:4010 --key-env AGENT_AUTH --tools full` ([build it first](../../README.md#install-into-the-hosts-on-this-machine)), or replace `https://api.mirabase.io/mcp/lean` by hand with your server's address and `/mcp`. A self-hosted server has no OAuth sign-in: issue the agent's key as in [docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key). The install link carries the Cloud address too; `node integrations/mcp/dist/cli.js links --api-url … --key-env AGENT_AUTH --tools full` prints one for your server.

Never commit a config with the key itself in it, only with the variable name, as these files do. If a key was committed or shared anyway, revoke it ([A key leaked](../../../../docs/troubleshooting.md#a-key-leaked)).

Format: `mcpServers.<name>` with `url` and `headers`; `${env:NAME}` is expanded in both (cursor.com/docs/mcp, which now leads to docs.grok.com, read 2026-12-22).
