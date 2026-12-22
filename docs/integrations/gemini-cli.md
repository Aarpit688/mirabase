# Give Gemini CLI memory that lasts across sessions

Gemini CLI can save what it learns to Mirabase and look it up in the next session, from any project. For Mirabase Cloud, merge this into `~/.gemini/settings.json`, restart Gemini CLI and approve the sign-in in your browser: select a Space and make sure that Write is ticked, or Gemini CLI can search but not save. No key is needed:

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

Without the `oauth` line, start the sign-in inside Gemini CLI with `/mcp auth mirabase`.

## What you need

- Gemini CLI, in a folder you have trusted. It connects MCP servers only in a trusted folder, and asks the first time you start it in one.
- An account that Gemini CLI still serves. Free, Google AI Pro and Google AI Ultra accounts moved to Antigravity CLI in June 2026 ([MCP, Gemini CLI](../mcp.md#gemini-cli)).
- A Mirabase Cloud account, or your own engine ([Quickstart](../quickstart.md)).

## Which file to edit

| File | Applies to |
|---|---|
| `~/.gemini/settings.json` | Every project |
| `.gemini/settings.json` in a repository | That project |

Keep the settings and servers already in the file. The `npx @mirabase/mcp` installer does not write Gemini CLI's configuration, so this step is by hand.

## Connect to your own engine

A self-hosted engine has no sign-in. Issue the agent's key in the `mirabase` checkout and start Gemini CLI from the shell that has it:

```bash
./scripts/self-host.sh agent --starter --name gemini
. ~/.config/mirabase/agent-gemini.env
gemini
```

```json
{
  "mcpServers": {
    "mirabase": {
      "httpUrl": "http://127.0.0.1:4010/mcp",
      "headers": { "Authorization": "Bearer $AGENT_KEY" }
    }
  }
}
```

`httpUrl` is Gemini CLI's field for a streamable HTTP server. It expands `$AGENT_KEY` in the header, so the file holds the variable's name and never the key.

## Check that it works

Run `/mcp` inside Gemini CLI. When the server is connected, it lists the Mirabase tools. Then use two sessions:

1. "Save this to Mirabase as /notes/fixtures.md: test fixtures are generated, do not edit them by hand."
2. In a new session: "Look in Mirabase. May I edit the test fixtures?"

## Share the Space with another agent

[Claude Code](claude-code.md), [Codex](codex.md) and [Cursor](cursor.md) can connect to the same Space, each with its own key or sign-in. What Gemini CLI saves is a file with versions, so another agent can read the current text, see who wrote it, and compare it with what stood there before.

## Common mistakes

- **`url` instead of `httpUrl`.** Use `httpUrl` for this server.
- **An untrusted folder.** Gemini CLI connects no MCP server there, from either file.
- **No restart after an edit.** Restart Gemini CLI, then run `/mcp`.
- **The variable set in another shell.** Load the key in the shell that starts Gemini CLI.

## Questions

**Which tools does it get?** After a sign-in at `/mcp`, the six short ones (`mira_search`, `mira_read`, `mira_save`, `mira_forget`, `mira_list_spaces`, `mira_history`). For every tool, named `mira.*`, sign in at `https://api.mirabase.io/mcp/full`. With a key, `/mcp` lists every tool the key may call.

**Does Gemini CLI save conversations on its own?** No. No Mirabase hook runs there; it saves when you ask, or when your instructions tell it to.

**Does Mirabase use my Gemini key?** Not through this connection: Gemini CLI answers with its own model and key, and Mirabase supplies the files and memories it works from. Your own engine uses a Gemini key only when Gemini is its model provider.

All the details: [MCP, Gemini CLI](../mcp.md#gemini-cli).
