# Give Cursor long-term memory and shared project files

Cursor's agent can keep project knowledge outside the chat: connect it to Mirabase over MCP, and it reads files, decisions and memories from one Space and saves new ones there. For Mirabase Cloud, [add the server to Cursor in one click](https://cursor.com/en/install-mcp?name=mirabase&config=eyJ1cmwiOiJodHRwczovL2FwaS5taXJhYmFzZS5pby9tY3AifQ==), then open Customize in the sidebar, select MCPs, and sign in at `mirabase`. No key is needed.

Since 30 November 2026 the app is called Grok Build (formerly Cursor). It still reads `mcp.json` from the `.cursor` folders, so the steps are the same, and this page keeps the name Cursor.

## What you need

- Cursor with MCP servers enabled.
- A Mirabase Cloud account, or your own engine ([Quickstart](../quickstart.md)).

## Connect to Mirabase Cloud by hand

Put this in `~/.cursor/mcp.json` for every project, or in `.cursor/mcp.json` for one repository. Keep your other servers when you edit the file:

```json
{
  "mcpServers": {
    "mirabase": { "url": "https://api.mirabase.io/mcp" }
  }
}
```

Cursor's entry has no `type` field. Save the file, restart Cursor and sign in. On the approval page in the Mirabase console, select a Space and make sure that Write is ticked: without it, Cursor can search but not save. This address gives six tools, `mira_search` and `mira_save` among them; `https://api.mirabase.io/mcp/full` gives all of them.

## Connect to your own engine

A self-hosted engine has no sign-in, so the entry carries the agent's key as a variable. Issue the key in the `mirabase` checkout and start Cursor from the shell that has it:

```bash
./scripts/self-host.sh agent --starter --name cursor
. ~/.config/mirabase/agent-cursor.env
cursor .
```

```json
{
  "mcpServers": {
    "mirabase": {
      "url": "http://127.0.0.1:4010/mcp",
      "headers": { "Authorization": "Bearer ${env:AGENT_KEY}" }
    }
  }
}
```

`${env:NAME}` is Cursor's syntax. The file names the variable and never holds the key, so `.cursor/mcp.json` can be committed.

## Check that it works

On the Customize page, MCPs shows `mirabase` with its number of tools; "Needs Authentication" there means that the sign-in is still missing. Then use two chats:

1. "Save this to Mirabase as /notes/api-style.md: every endpoint returns snake_case JSON."
2. In a new chat: "Look in Mirabase. Which JSON style do our endpoints use?"

## Share the Space with another agent

[Claude Code](claude-code.md), [Codex](codex.md) and [VS Code](vscode.md) connect to the same Space, each with its own key or sign-in, and read what Cursor saved. Each file version names the connection that wrote it. Ask agents to send `if_match` when they edit a shared file: an edit based on an older version is then refused instead of overwriting the newer one ([Several agents in one Space](../api.md#several-agents-in-one-space)).

## Common mistakes

- **Opening Cursor from the Dock or the Start menu.** An app started there does not see what your shell exports, so `${env:AGENT_KEY}` is empty and the server answers `401`. Start it with `cursor .`.
- **Overwriting the file.** `mcp.json` holds all your servers. Merge the entry.
- **Expecting automatic saving.** Cursor runs no Mirabase hooks. It saves when you ask, or when your project rules tell it to.

## Questions

**Does this replace Cursor's rules?** No. Rules are instructions Cursor loads. Mirabase stores content: files with every version, search over them, and memories with their source.

**One Space or one per repository?** Either. `--space ext:<repository>` on the key command gives an agent a Space of its own.

**Can the agent be read-only?** Yes: add `--read-only` to the key command, or untick saving when you approve the sign-in.

All the details: [MCP, Cursor](../mcp.md#cursor).
