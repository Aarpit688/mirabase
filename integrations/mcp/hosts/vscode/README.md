# Mirabase in VS Code

Copy [`.mcp.json`](.mcp.json) to a repository's root, or merge it into `~/.copilot/mcp-config.json` for every project (`$COPILOT_HOME/mcp-config.json` if you set that variable). Claude Code reads the same `.mcp.json`, so one file in the repository serves both; GitHub Copilot CLI reads the same `~/.copilot/mcp-config.json`. Get a key for the agent (Mirabase Cloud: in the console; a self-hosted server: as in [docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key)) and set it as `AGENT_KEY`; the config names the variable, so no key is written to a file.

What you need: VS Code 1.142 or newer. On macOS and Linux it takes the variable from your login shell when it starts, so set it in your shell profile; on Windows, set a user variable. Then quit VS Code and open it again. In a remote window (SSH, WSL, a dev container) the agent runs on the remote machine: put `~/.copilot/mcp-config.json` and `AGENT_KEY` there. To check the connection, run "Chat: Open Customizations" and select MCP Servers.

**Sign in on Mirabase Cloud.** Leave out the `headers` block, and no key is needed. Run "Chat: Open Customizations", select MCP Servers, open the menu next to `mirabase` and select Authenticate ([docs/mcp.md](../../../../docs/mcp.md#sign-in-on-mirabase-cloud)).

**VS Code 1.141 or older** does not fill in `${AGENT_KEY}` in these files. Use `.vscode/mcp.json` in the repository, with `servers` in place of `mcpServers` and `${env:AGENT_KEY}` in place of `${AGENT_KEY}`.

The config uses `/mcp/lean`, a short tool list for memory and files that costs the agent the fewest tokens per turn: `mira_search`, `mira_read`, `mira_save`, `mira_forget`, `mira_list_spaces` and `mira_history`. For every tool (branches, proposals, cited answers), change `/mcp/lean` to `/mcp`; its tools are named `mira.*`, the names the documentation, the plugin's skills and the Codex section use.

**Self-hosted server.** The files here point at Mirabase Cloud. For your own server, write them with its address, the variable that holds the agent's key and the tool list the documentation names: `node integrations/mcp/dist/cli.js write-configs <dir> --api-url http://127.0.0.1:4010 --key-env AGENT_KEY --tools full` ([build it first](../../README.md#install-into-the-hosts-on-this-machine)), or replace `https://api.mirabase.io/mcp/lean` by hand with your server's address and `/mcp`. A self-hosted server has no OAuth sign-in: issue the agent's key as in [docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key).

Never commit a config with the key itself in it, only with the variable name, as these files do. If a key was committed or shared anyway, revoke it ([A key leaked](../../../../docs/troubleshooting.md#a-key-leaked)).

Format: `mcpServers.<name>` with `"type": "http"`, `url` and `headers`; `${NAME}` is expanded in header values (code.visualstudio.com, MCP configuration reference, read 2026-12-22). Do not ask for the key with `${input:…}` in `.vscode/mcp.json` or in your user `mcp.json`: VS Code's default agent does not load a server that does.
