# Mirabase in Cline

Cline runs in the editor and in the terminal. Since Cline 4.0.0 both read the same settings file,
`~/.cline/data/settings/cline_mcp_settings.json` (the extension moves settings from older locations there);
`CLINE_MCP_SETTINGS_PATH` points the CLI at another file. The extension's MCP panel (the MCP Servers icon, the Configure
tab, then Configure MCP Servers) opens that file too.

Merge the `mirabase` entry of [`cline_mcp_settings.json`](cline_mcp_settings.json) under `mcpServers`, keeping your
other servers.

`"type": "streamableHttp"` matters: without `type`, Cline falls back to the legacy SSE transport.

**The key.** Get a key for the agent (Mirabase Cloud: in the console; a self-hosted server: as in
[docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key)) and give Cline a key of its own, limited to one Space,
and a read-only one if it should only search.

- **The extension** expands `${env:AGENT_KEY}` in the URL and in header values (from 3.43.0), so the file here names the
  variable and never holds the key: export `AGENT_KEY` in the shell that starts Cline. A variable that is not set is
  left as it is, and the server then answers `401`.
- **The `cline` CLI** does not expand it: it sends `Bearer ${env:AGENT_KEY}` as it stands and gets a `401` as well. Put
  the key itself in the file for the CLI, and keep that key limited to a single Space, because the CLI runs tools
  without asking (below). An entry with the key in it works for both.

The config uses `/mcp/lean`, a short tool list for memory and files that costs the agent the fewest tokens per turn:
`mira_search`, `mira_read`, `mira_save`, `mira_forget`, `mira_list_spaces` and `mira_history`. For every tool (branches,
proposals, cited answers), change `/mcp/lean` to `/mcp`; its tools are named `mira.*`, the names the documentation, the
plugin's skills and the Codex section use.

**Mirabase Cloud.** The file here points at Mirabase Cloud: keep `https://api.mirabase.io/mcp/lean`, or use
`https://api.mirabase.io/mcp` for every tool, and the `Authorization` header with the agent's key.

**Self-hosted server.** Replace `https://api.mirabase.io/mcp/lean` with your server's address and `/mcp/lean` or
`/mcp`; on the starter that is `http://127.0.0.1:4010/mcp/lean`. Keep the `Authorization` header. A self-hosted server
has no OAuth sign-in: issue the agent's key as in
[docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key).

**From the CLI.** One command adds the server:

```sh
cline mcp add mirabase http://127.0.0.1:4010/mcp --transport http --header "Authorization: Bearer $AGENT_KEY" --yes
```

`--yes` is required: without it Cline only opens a wizard. The double quotes matter here: the shell expands
`$AGENT_KEY`, and the CLI saves the header it is given (it cannot expand it later), so the key itself lands in the
file. `cline "<prompt>"` runs tools without asking, even with an empty `autoApprove`; pass `--auto-approve false` to
make it ask first.

Never commit a config with the key itself in it, only with the variable name, as this file does. If a key was
committed or shared anyway, revoke it ([A key leaked](../../../../docs/troubleshooting.md#a-key-leaked)).

Format: `mcpServers.<name>` with `type: streamableHttp`, `url` and `headers`; the extension expands `${env:VAR}` in
`env`, `headers`, `url` and `args` from Cline 3.43.0 (Cline MCP documentation and
[cline/cline#3129](https://github.com/cline/cline/issues/3129), read 2026-12-23).
