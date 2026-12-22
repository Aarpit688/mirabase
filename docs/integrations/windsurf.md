# Give Windsurf (now Devin Desktop) persistent memory over MCP

Windsurf has been called Devin Desktop since June 2026, and Devin Local has replaced Cascade as its agent. The agent can keep what it learns about a project in Mirabase and read it back in a later session, or let another agent read it. For Mirabase Cloud, run the installer, open the Customize page in the Agents window, select MCPs, then This computer, and select Authenticate next to `mirabase`:

```bash
npx @mirabase/mcp install --auth oauth --hosts windsurf --yes
```

## What you need

- Devin Desktop (Windsurf before June 2026), and Node.js 22 or newer for `npx`.
- A Mirabase Cloud account, or your own engine ([Quickstart](../quickstart.md)).

## Connect to Mirabase Cloud by hand

On the Customize page, under MCPs, This computer, open the config file: `~/.config/devin/mcp_config.json`, or `%APPDATA%\devin\mcp_config.json` on Windows (older Windsurf builds: `~/.codeium/windsurf/mcp_config.json`). For one repository, use `.devin/mcp_config.json` in its root. Merge this entry and refresh the list:

```json
{
  "mcpServers": {
    "mirabase": { "url": "https://api.mirabase.io/mcp" }
  }
}
```

The address goes in `url`; an older Windsurf calls it `serverUrl`. On the approval page in the Mirabase console, select a Space and make sure that Write is ticked: without it, the agent can search but not save.

## Connect to your own engine

A self-hosted engine has no sign-in, so the app sends the agent's key. The entry names a variable for the app to fill in from its own environment. If the server answers `401`, check that you started the app from a shell where the key is set. If you did, the app does not fill in the variable: its documentation names `${env:NAME}` in `headers` only for its JetBrains plugin. Then write the key itself into the file in your home folder, or into `.devin/mcp_config.local.json` in a repository, which must not be committed, and make that file readable only by you (`chmod 600`). The app's Command Palette installs the `devin-desktop` command if your shell does not have it yet. Issue the key and start the app:

```bash
./scripts/self-host.sh agent --starter --name windsurf    # in the mirabase checkout
. ~/.config/mirabase/agent-windsurf.env                   # loads AGENT_KEY
devin-desktop <your project>                              # start the app from this shell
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

## Check that it works

After a refresh, This computer lists `mirabase`; "Needs authentication" there means that you still have to sign in. Then use two conversations:

1. "Save this to Mirabase as /notes/deploy.md: staging deploys from the release branch."
2. In a new conversation: "Look in Mirabase. Which branch does staging deploy from?"

## Share the Space with another agent

Connect [Claude Code](claude-code.md), [Codex](codex.md) or [Cursor](cursor.md) to the same Space, each with its own key or sign-in. A note the agent saves is a file with a version history, so the next agent sees the current text, can compare it with the previous version, and sees which connection wrote it.

## Common mistakes

- **The app did not fill in the variable.** The server then answers `401`. Start the app from the shell where you loaded the key. If that does not help, write the key itself into a file that stays on your computer, as above.
- **No refresh.** The list shows a new server after you refresh it.
- **Expecting automatic saving.** No Mirabase hook runs there; the agent saves when you ask it to.

## Questions

**Which tools does the agent get?** After a sign-in at `/mcp`, six: search, read, save, forget, list Spaces and history. `/mcp/full` gives every tool. With an API key, `/mcp` already lists every tool the key may call.

**Can I keep Windsurf to one project's files?** Yes. Select only that Space when you approve the sign-in, or issue the key with `--space ext:<repository>`.

**How do I disconnect it?** Revoke its connection or its key in the console. Its next request is refused with `401`, and the other agents keep working.

All the details: [MCP, Devin Desktop](../mcp.md#devin-desktop).
