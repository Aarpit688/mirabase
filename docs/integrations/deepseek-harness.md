# Give DeepSeek Harness long-term memory

DeepSeek Harness (`dsh`) connects to a memory server through a Cordis patch. The Mirabase installer writes that patch for you, and every `dsh` profile then has files, search and memory that outlive the session. With the agent's key exported as `AGENT_KEY`:

```bash
npx @mirabase/mcp install --host deepseek-harness --auth key --key-env AGENT_KEY --tools full --yes
```

## What you need

- DeepSeek Harness: `npm install -g @deepseek-ai/dsh` (checked on 0.3.0-rc.2, which needs Node.js 24.22.3 or a later 24, or 26.13.1 or newer).
- `@mirabase/mcp` 0.11.5 or newer; it runs on the same Node.js. The Mirabase CLI does the same: `mirabase connect deepseek-harness --key-env AGENT_KEY --tools full`.
- An API key for the agent: the entry the installer writes uses a key, on Mirabase Cloud too.

## Get the key

- **Mirabase Cloud:** create it in the [console](https://console.mirabase.io).
- **Your own engine:** in the `mirabase` checkout, `./scripts/self-host.sh agent --starter --name dsh`, then `. ~/.config/mirabase/agent-dsh.env`. Add `--api-url "$MIRABASE_API_URL"` to the install command.

## What the installer writes

It adds one `@deepseek-ai/dsh-mcp-client` entry to `~/.dsh/cordis.patch.yml` (`$DSH_HOME/cordis.patch.yml`), between two marker comments, and replaces only that block when you run it again. If the file holds something it cannot edit safely, it leaves the file alone and prints the entry for you to merge.

The entry holds the variable's name, not the key. Start `dsh` from a shell where `AGENT_KEY` is exported, or put the line `AGENT_KEY=<the agent's key>` in `~/.dsh/.env` and run `chmod 600 ~/.dsh/.env`.

## Tell the agent when to save

`dsh` reads Agent Skills from `~/.agents/skills/`, the folder Codex reads too, and from `~/.dsh/skills/`. Copy the skill folders of [mirabase/skills](https://github.com/mirabase/skills) there. It also reads `AGENTS.md` in the project, so the [Codex section](https://github.com/mirabase/skills/blob/main/codex/AGENTS.md) works here as well.

The hooks of the Claude Code plugin do not run in `dsh`. The skill tells the agent to save the conversation itself, which needs a key that can write.

## Check that it works

`dsh --profile headless --dump-config` shows the composed entry without starting a session. Then use two sessions:

1. "Save this to Mirabase as /notes/logging.md: log lines are JSON, one object per line."
2. In a new session: "Look in Mirabase. What format are our log lines?"

## Share the Space with another agent

Connect [Codex](codex.md) or [Claude Code](claude-code.md) to the same Space with a key of its own. Codex and `dsh` can share one skills folder, `~/.agents/skills/`, and both then follow the same rules for what to read and save.

## Common mistakes

- **An older installer.** 0.11.4 and earlier do not list this client.
- **No key when `dsh` starts.** The server answers `401`, and `dsh` starts without the Mirabase tools.
- **Looking for a project file.** `dsh` has no configuration per project; the entry applies to every profile.

## Questions

**Why do the tool names look different?** `dsh` allows only letters, digits, `_` and `-` in a tool name. It shows a tool as `mcp__mirabase__<tool>`, with dots replaced and a short hash added. The agent calls the tool all the same.

**Can I try it without changing my settings?** Yes. Write the file with `npx @mirabase/mcp write-configs <dir> --key-env AGENT_KEY --tools full` and pass `<dir>/deepseek-harness/mirabase.cordis.yml` to one run with `--patch` ([the commands](../mcp.md#deepseek-harness)).

**Can I sign in instead of using a key?** Not with the entry the installer writes: it uses a key, which works in every profile. Clients such as [Codex](codex.md) and [Cursor](cursor.md) can sign in to Mirabase Cloud.

All the details: [MCP, DeepSeek Harness](../mcp.md#deepseek-harness).
