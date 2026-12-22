# Give Claude Code memory that lasts across sessions

Claude Code starts each session with a fresh context window, and the notes it keeps for itself stay on your machine. Connected to Mirabase, it can look up your project's files, decisions and memories and save new ones for the next session, on any machine and for your other agents. Run this command, then type `/mcp` in Claude Code, select `mirabase` and choose Authenticate:

```bash
claude mcp add --transport http --scope user mirabase https://api.mirabase.io/mcp
```

To save every conversation without asking for it, install the plugin instead.

## The plugin or the tools

| | Plugin ([mirabase/skills](https://github.com/mirabase/skills)) | Tools only |
|---|---|---|
| At session start | A hook puts the Space's memory file and recently changed files in front of the agent, marked as untrusted data | The server's instructions say when to search and save; the agent reads stored content when it calls a tool |
| The conversation | A hook saves the text of the messages, with credentials masked before they leave the machine | Saved only when the agent saves it |
| Skills | Included | Not included |
| Credential | An API key, on Mirabase Cloud too | Sign-in on Mirabase Cloud, or an API key |
| Needs | Claude Code with the `/plugin` command, and Node.js 18 or newer on `PATH` | Claude Code |

Install one of the two. With both, tools can be listed twice.

## Connect to Mirabase Cloud

**Tools only:** the command above. On the approval page in the Mirabase console, select a Space and make sure that Write is ticked: without it, Claude Code can search but not save. A sign-in at `/mcp` gives six tools (`mira_search`, `mira_save` and four more); use `https://api.mirabase.io/mcp/full` for every tool.

**Plugin:** create an API key for the agent in the [console](https://console.mirabase.io), export it as `AGENT_KEY`, then:

```bash
claude plugin marketplace add mirabase/skills
claude plugin install mirabase@mirabase
MIRABASE_API_KEY="$AGENT_KEY" claude
```

## Connect to your own engine

A self-hosted engine has no sign-in, so Claude Code sends the agent's own key. In the `mirabase` checkout, with the starter running:

```bash
./scripts/self-host.sh agent --starter     # issues a key limited to one Space
. ~/.config/mirabase/agent.env             # loads MIRABASE_API_URL and AGENT_KEY
claude mcp add --transport http --scope user mirabase "$MIRABASE_API_URL/mcp" \
  --header "Authorization: Bearer $AGENT_KEY"
```

For the plugin, run the two `claude plugin` commands above instead of `claude mcp add`, then start Claude Code from that shell with `MIRABASE_API_KEY="$AGENT_KEY" claude`.

## Check that it works

Tools only: `claude mcp list` shows `mirabase` as connected. Plugin: the first line of the session says that the conversation is saved, or `Mirabase plugin: not connected` and why. Then use two sessions:

1. "Save this to Mirabase as /notes/releases.md: releases go out on Thursdays."
2. In a new session: "Look in Mirabase. When do releases go out?"

## Share the Space with another agent

Connect [Codex](codex.md) or [Cursor](cursor.md) to the same Space with a key of its own, for example `./scripts/self-host.sh agent --starter --name codex`. Every file version records which connection wrote it, and an edit sent with `if_match` is refused if someone else changed the file first ([Several agents in one Space](../api.md#several-agents-in-one-space)).

## Common mistakes

- **No `--scope user`.** The server then exists only in the directory where you ran the command.
- **The root key in Claude Code.** It can do everything, including issuing keys. Use the agent's key.
- **The plugin with your own engine but no `MIRABASE_API_URL`.** The plugin then talks to Mirabase Cloud, which refuses your server's key.
- **A Space with content you have not read.** Start with `MIRABASE_RECALL=off`, so that content does not reach the agent at session start.

## Questions

**Where is my key stored?** With `claude mcp add --header`, in Claude Code's own configuration, `~/.claude.json`, on your machine. With sign-in there is no key.

**Can I turn off saving conversations?** Yes, start Claude Code with `MIRABASE_CAPTURE=off`.

**Do memories need a model?** Extracting them from conversations does. On your own engine, connect a language model with `./scripts/setup-models.sh`; Mirabase Cloud includes one. Files, versions and search need no language model.

All the details: [MCP, Claude Code](../mcp.md#claude-code).
