# Mirabase in goose

Merge the `mirabase` entry of [`config.yaml`](config.yaml) into `extensions` in goose's own `config.yaml`:
`~/.config/goose/config.yaml` on macOS and Linux, `%APPDATA%\Block\goose\config\config.yaml` on Windows. goose calls
MCP servers extensions. Keep your other settings and extensions when you merge. Get a key for the agent (Mirabase
Cloud: in the console; a self-hosted server: as in
[docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key)), export it as `AGENT_KEY` in the shell that starts
goose, and start a new session.

goose expands `$AGENT_KEY` in the header, so the file names the variable and never holds the key. It does so only for
the names listed in `env_keys`: keep that entry. If the variable is not set, goose looks for `AGENT_KEY` in its own
secret store (the system keyring, or a plain-text `secrets.yaml` when goose uses file storage); if it is in neither
place, goose starts with a warning and without Mirabase.

The config uses `/mcp/lean`, a short tool list for memory and files that costs the agent the fewest tokens per
turn: `mira_search`, `mira_read`, `mira_save`, `mira_forget`, `mira_list_spaces` and `mira_history`. For every
tool (branches, proposals, cited answers), change `/mcp/lean` to `/mcp`; its tools are named `mira.*`, the names
the documentation, the plugin's skills and the Codex section use. goose replaces the dots and adds a short hash:
`mira.files.read` is shown as `mira_files_read_<hash>`.

**Which key to give it.** goose runs tools without asking first by default (`GOOSE_MODE: auto`). Give it a key of its
own, limited to one Space, and a read-only one if it should only search. To confirm tool calls yourself, set
`GOOSE_MODE` to `approve`, or to `smart_approve` to be asked only for the riskier ones.

**Self-hosted server.** The file here points at Mirabase Cloud. For your own server, replace
`https://api.mirabase.io/mcp/lean` with your server's address and `/mcp/lean` or `/mcp`; on the starter that is
`http://127.0.0.1:4010/mcp/lean`. Keep `env_keys` and the `Authorization` header.

Never commit a config with the key itself in it, only with the variable name, as this file does. If a key was
committed or shared anyway, revoke it ([A key leaked](../../../../docs/troubleshooting.md#a-key-leaked)).

Format: `extensions.<name>` with `type: streamable_http`, `uri`, `headers` and `env_keys` (goose
`documentation/docs/guides/config-files.md` and `documentation/docs/getting-started/using-extensions.md`, read
2026-12-22).
