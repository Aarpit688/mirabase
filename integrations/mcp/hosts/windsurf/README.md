# Mirabase in Devin Desktop (formerly Windsurf)

Merge [`mcp_config.json`](mcp_config.json) into `~/.config/devin/mcp_config.json` (Windows: `%APPDATA%\devin\mcp_config.json`), or into `.devin/mcp_config.json` in a repository. Then open Customize in the Agents window, select MCPs, then This computer, and refresh the list. Get a key for the agent (Mirabase Cloud: in the console; a self-hosted server: as in [docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key)) and export it as `AGENT_KEY` in the shell that starts Devin Desktop; the config names the variable, so no key is written to a file.

If the server answers `401`, check that you started the app from a shell where `AGENT_KEY` is set. If you did, the app does not fill in the variable: its documentation names `${env:NAME}` in `headers` only for its JetBrains plugin. Then write the key itself into a file that stays on your computer: the one in your home folder, or `.devin/mcp_config.local.json` in a repository, which must not be committed. Make that file readable only by you (`chmod 600`). On Mirabase Cloud you can leave out `headers` and select Authenticate next to `mirabase` instead ([docs/mcp.md](../../../../docs/mcp.md#sign-in-on-mirabase-cloud)).

Older Windsurf versions read `~/.codeium/windsurf/mcp_config.json`, with `serverUrl` in place of `url`.

The config uses `/mcp/lean`, a short tool list for memory and files that costs the agent the fewest tokens per turn: `mira_search`, `mira_read`, `mira_save`, `mira_forget`, `mira_list_spaces` and `mira_history`. For every tool (branches, proposals, cited answers), change `/mcp/lean` to `/mcp`; its tools are named `mira.*`, the names the documentation, the plugin's skills and the Codex section use.

**Self-hosted server.** The files here point at Mirabase Cloud. For your own server, write them with its address, the variable that holds the agent's key and the tool list the documentation names: `node integrations/mcp/dist/cli.js write-configs <dir> --api-url http://127.0.0.1:4010 --key-env AGENT_KEY --tools full` ([build it first](../../README.md#install-into-the-hosts-on-this-machine)), or replace `https://api.mirabase.io/mcp/lean` by hand with your server's address and `/mcp`. A self-hosted server has no OAuth sign-in: issue the agent's key as in [docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key).

Never commit a config with the key itself in it, only with the variable name, as these files do. If a key was committed or shared anyway, revoke it ([A key leaked](../../../../docs/troubleshooting.md#a-key-leaked)).

Format: `mcpServers.<name>` with `url` and `headers` (docs.devin.ai, Devin Local customizations and MCP configuration, read 2026-12-22).
