# Give VS Code's agent mode memory across chats

VS Code's agent mode can use Mirabase as its memory: an MCP server that keeps files with their versions, searches them, and stores memories with their source. For Mirabase Cloud, [install the server in VS Code](https://insiders.vscode.dev/redirect/mcp/install?name=mirabase&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.mirabase.io%2Fmcp%22%7D) with one click. Then run "Chat: Open Customizations", select MCP Servers, open the menu next to `mirabase` and select Authenticate.

## What you need

- VS Code 1.142 or newer.
- A Mirabase Cloud account, or your own engine ([Quickstart](../quickstart.md)).

## Connect to Mirabase Cloud for one repository

Commit this as `.mcp.json` in the root of the repository, and everyone who opens it can connect with their own sign-in:

```json
{
  "mcpServers": {
    "mirabase": { "type": "http", "url": "https://api.mirabase.io/mcp" }
  }
}
```

Claude Code reads the same file, so one entry connects both. For all your projects, put the entry in `~/.copilot/mcp-config.json`. An older `.vscode/mcp.json`, which has `servers` instead of `mcpServers`, keeps working with a sign-in.

## Connect to your own engine

A self-hosted engine accepts API keys only. The entry names a variable, and VS Code fills it in from its environment, so the file stays free of keys. Put this in `.mcp.json` in the root of your repository:

```json
{
  "mcpServers": {
    "mirabase": {
      "type": "http",
      "url": "http://127.0.0.1:4010/mcp",
      "headers": { "Authorization": "Bearer ${AGENT_KEY}" }
    }
  }
}
```

Issue the key in the `mirabase` checkout, with the starter running, then quit VS Code and start it from the shell that has the key:

```bash
./scripts/self-host.sh agent --starter --name vscode
. ~/.config/mirabase/agent-vscode.env     # loads AGENT_KEY, the agent's own key
code <your project>
```

## Check that it works

Run "Chat: Open Customizations", choose MCP Servers and check that `mirabase` is running. On Mirabase Cloud, select Authenticate in its menu if VS Code has not asked you to sign in, and on the approval page select a Space and make sure that Write is ticked. Then, in agent mode:

1. "Save this to Mirabase as /notes/testing.md: integration tests need the local database running."
2. In a new chat: "Look in Mirabase. What do our integration tests need?"

## Share the Space with another agent

Teammates on [Cursor](cursor.md), [Claude Code](claude-code.md) or [Codex](codex.md) connect to the same Space. Give each agent its own key or sign-in: you can then see who wrote each version and revoke one without stopping the others ([See and change what an agent reaches](../mcp.md#see-and-change-what-an-agent-reaches)).

## Common mistakes

- **The wrong top-level name.** `.mcp.json` uses `mcpServers`; the older `.vscode/mcp.json` uses `servers`.
- **`${input:...}` for the key.** VS Code's Copilot sessions do not load a server whose key is asked for this way. Name a variable in `.mcp.json`, as above.
- **VS Code 1.141 or older.** It does not fill in `${AGENT_KEY}` in `.mcp.json`. Use `.vscode/mcp.json`, with `servers` in place of `mcpServers` and `${env:AGENT_KEY}` in place of `${AGENT_KEY}`.
- **A remote window (SSH, WSL, a dev container).** The agent runs on the remote machine: put `~/.copilot/mcp-config.json` and `AGENT_KEY` there.
- **The short tool list with instructions for the full one.** After a sign-in, `/mcp` gives six tools (`mira_search`, `mira_save` and others). Use `/mcp/full` for the `mira.*` tools.

## Questions

**Is the key saved in the repository?** No. The file holds the variable's name, never the key.

**Can I add the server from a terminal?** Yes, with the `code` command: `code --add-mcp '{"name":"mirabase","type":"http","url":"https://api.mirabase.io/mcp"}'`.

**Does it work without an account?** Yes, with your own engine. It is open source under Apache-2.0 and runs in Docker.

All the details: [MCP, VS Code](../mcp.md#vs-code).
