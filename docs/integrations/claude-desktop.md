# Give Claude Desktop long-term memory

Claude Desktop can read and save files, notes and memories in Mirabase, so a conversation can build on earlier ones and on the work of your coding agents. For Mirabase Cloud there is nothing to install: open [claude.ai/customize/connectors](https://claude.ai/customize/connectors), select Add, then "Add custom connector", enter `https://api.mirabase.io/mcp` and select Continue. Keep the sign-in choice marked "Detected", select Add, then Connect, and approve the sign-in in the Mirabase console, with a Space selected and Write ticked: without Write, Claude can search but not save.

The same connector works in Claude on the web, because the dialog connects from Anthropic's servers and not from your computer.

## What you need

- Claude Desktop. The Free plan allows one custom connector; on Team and Enterprise plans an Owner adds it.
- A Mirabase Cloud account, or your own engine ([Quickstart](../quickstart.md)).
- For an engine on your own computer: Node.js 18 or newer, with `npx` on the `PATH` the app sees.

## Connect to an engine on your computer

The connector dialog cannot reach `http://127.0.0.1`. Use the configuration file, which starts a local program that forwards your requests:

| System | File |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | Open it from the app with Edit config, in Settings, Developer (in newer versions Settings, Desktop app, Extensions). Its folder changed in November 2026 |
| Linux | `~/.config/Claude/claude_desktop_config.json` |

```json
{
  "mcpServers": {
    "mirabase": {
      "command": "npx",
      "args": ["-y", "mcp-remote@0.16.6", "http://127.0.0.1:4010/mcp", "--header", "Authorization:${AUTH_HEADER}", "--allow-http"],
      "env": { "AUTH_HEADER": "Bearer <the agent's key>" }
    }
  }
}
```

1. In the `mirabase` checkout, run `./scripts/self-host.sh agent --starter --name claude-desktop`. The key is in `~/.config/mirabase/agent-claude-desktop.env`.
2. Merge the entry into the file and replace the placeholder with that key.
3. Restart Claude Desktop.

Claude Desktop does not read your shell's variables, so here the key sits in the file in plain text. Use the agent's key, never the root key, and make the file readable only by you (`chmod 600` on macOS and Linux). `mcp-remote` needs `--allow-http` only for an `http` address on another computer.

An engine served over `https` on port 443 at a public address can use the connector dialog instead, with the sign-in method "API key" and the address ending in `/mcp/lean`.

## Check that it works

Ask "Which Mirabase Spaces can you use?". Then:

1. "Save this to Mirabase as /notes/email-style.md: customer emails are signed with the first name only."
2. In a new conversation: "Look in Mirabase. How do we sign customer emails?"

## Share the Space with your coding agents

Draft a plan in conversation, save it as a file, and let [Claude Code](claude-code.md), [Codex](codex.md) or [Cursor](cursor.md) read the same file from the same Space. When the plan changes, each edit is a new version and every agent reads the current one.

## Common mistakes

- **The connector dialog with a local address.** It connects from Anthropic's servers and cannot reach your machine.
- **No restart.** Claude Desktop reads its configuration file when it starts.
- **The file in a synchronized folder or a backup others can read.** Revoke the key if it was ([Keep, revoke and replace the key](../mcp.md#keep-revoke-and-replace-the-key)).

## Questions

**Does this change Claude's own memory feature?** No. Mirabase is a separate store that you control and that other agents can reach too.

**What is `mcp-remote`?** A third-party npm package that forwards MCP requests with your header. The entry names an exact version, so `npx` does not pick up a newer one on its own.

**Which tools does Claude get?** With the connector at `/mcp`, six. Use `https://api.mirabase.io/mcp/full` for every tool.

All the details: [MCP, Claude Desktop](../mcp.md#claude-desktop) and [Hosted chat apps](../mcp.md#hosted-chat-apps).
