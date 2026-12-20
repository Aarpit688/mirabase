# Mirabase in Gemini CLI

Merge [`settings.json`](settings.json) into Gemini CLI's `settings.json`: `~/.gemini/settings.json` for every
project, or `.gemini/settings.json` in a repository for that project only. Gemini CLI connects MCP servers, from either file, only in a trusted folder (it asks the first time you start it
in a folder), and reads the project `.gemini/settings.json` only there. Keep your other settings and servers when you merge. Get a key for the agent (Mirabase Cloud: in the console; a self-hosted server: as in
[docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key)) and export it as `AGENT_KEY` in the shell that
starts Gemini CLI; Gemini CLI expands `$AGENT_KEY` in the header, so no key is written to a file. Restart Gemini
CLI, then run `/mcp` inside it to check the connection: it lists the Mirabase tools when the server is connected.

The config uses `/mcp/lean`, a short tool list for memory and files that costs the agent the fewest tokens per
turn: `mira_search`, `mira_read`, `mira_save`, `mira_forget`, `mira_list_spaces` and `mira_history`. For every
tool (branches, proposals, cited answers), change `/mcp/lean` to `/mcp`; its tools are named `mira.*`, the names
the documentation, the plugin's skills and the Codex section use.

**Sign in on Mirabase Cloud.** Gemini CLI also supports OAuth for remote servers, so on Mirabase Cloud the
address alone is enough, with no header and no key:

```json
{
  "mcpServers": {
    "mirabase": {
      "httpUrl": "https://api.mirabase.io/mcp",
      "oauth": { "enabled": true }
    }
  }
}
```

With `"oauth": { "enabled": true }` Gemini CLI starts the sign-in by itself; without it, run `/mcp auth mirabase`
inside Gemini CLI. Either way you approve the connection in the Mirabase console, choosing the Spaces and
permissions for it. A client that signs in at `/mcp` gets the lean tool set; for every tool (`mira.*`) sign in at
`https://api.mirabase.io/mcp/full` instead. See
[Sign in on Mirabase Cloud](../../../../docs/mcp.md#sign-in-on-mirabase-cloud).

**Self-hosted server.** The files here point at Mirabase Cloud. For your own server, replace
`https://api.mirabase.io/mcp/lean` with your server's address and `/mcp` — on the starter that is
`http://127.0.0.1:4010/mcp` — and keep the `Authorization` header. A self-hosted server has no OAuth sign-in:
issue the agent's key as in [docs/mcp.md](../../../../docs/mcp.md#give-the-agent-its-own-key).

Never commit a config with the key itself in it, only with the variable name, as these files do. If a key was
committed or shared anyway, revoke it ([A key leaked](../../../../docs/troubleshooting.md#a-key-leaked)).

Format: `mcpServers.<name>` with `httpUrl` for a streamable HTTP server and `headers`; `$VAR` and `${VAR}` are
expanded in the header values (Gemini CLI `docs/reference/configuration.md` for the `$VAR` rule and
`docs/tools/mcp-server.md` for the entry format, read 2026-12-18).
