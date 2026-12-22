# Give Codex memory that lasts across sessions

Codex's own memories are off by default and stay in files on one machine. Connect Codex to Mirabase over MCP and it can look up your project's files, decisions and memories, and save new ones, in every session, in every repository and on every machine you connect. On Mirabase Cloud, one command does it:

```bash
codex mcp add mirabase --url https://api.mirabase.io/mcp
```

Codex writes the server's address to `~/.codex/config.toml` and opens your browser, where you select a Space and make sure that Write is ticked: without it, Codex can search but not save. If the sign-in did not finish, run `codex mcp login mirabase`.

## What you need

- The Codex CLI with `codex mcp add --url` (checked on codex-cli 0.166.0).
- A Mirabase Cloud account, or your own engine ([Quickstart](../quickstart.md)).

## Connect to your own engine

A self-hosted engine has no sign-in: Codex sends the agent's own key. In the `mirabase` checkout, with the starter running:

```bash
./scripts/self-host.sh agent --starter --name codex     # issues a key limited to one Space
. ~/.config/mirabase/agent-codex.env                    # loads MIRABASE_API_URL and AGENT_KEY
codex mcp add mirabase --url "$MIRABASE_API_URL/mcp" --bearer-token-env-var AGENT_KEY
```

Codex keeps the name of the variable, not the key:

```toml
[mcp_servers.mirabase]
url = "http://127.0.0.1:4010/mcp"
bearer_token_env_var = "AGENT_KEY"
```

## Tell Codex when to read and save

Mirabase's MCP server already tells Codex when to search and when to save; the skills add what to call for each task, in which order, and what to ask you first. Codex reads Agent Skills from `~/.agents/skills/` (every project) and `.agents/skills/` (one repository): copy the skill folders of [mirabase/skills](https://github.com/mirabase/skills) there, or paste its [Codex section](https://github.com/mirabase/skills/blob/main/codex/AGENTS.md) into your project's `AGENTS.md`. Both name the full tool list, `mira.*`: with a key that is `/mcp`, after a sign-in it is `/mcp/full` (use `https://api.mirabase.io/mcp/full` in the command at the top; it needs Codex 0.136 or newer).

The hooks of the Claude Code plugin do not run in Codex on their own, so the skill tells Codex to save the conversation itself. In a checkout set up with `mirabase-team` from the same repository, `assign --codex` adds the hooks: conversations are saved and one session hands over to the next.

## Check that it works

Start Codex and type `/mcp`: `mirabase` is among the active servers. (`codex mcp list` says `enabled` for every entry, even before the sign-in or with a wrong key.) Then use two sessions:

1. "Save this to Mirabase as /notes/releases.md: releases go out on Thursdays."
2. In a new session: "Look in Mirabase. When do releases go out?"

## Share the Space with Claude Code

Give [Claude Code](claude-code.md) its own key for the same Space (`./scripts/self-host.sh agent --starter --name claude`), or approve the same Space when it signs in. What one saves, the other finds. Each file version names the connection that wrote it, and `if_match` stops an edit based on an outdated version ([Several agents in one Space](../api.md#several-agents-in-one-space)).

## Common mistakes

- **Starting Codex from another shell.** With a key, Codex reads `AGENT_KEY` from its environment. Load `agent-codex.env` in the shell that starts Codex.
- **An `oauth_resource` line in `~/.codex/config.toml`.** The Mirabase installer of 0.11.5 to 0.11.8 wrote it. Codex sends the server's address on its own, so the address is sent twice and the sign-in is refused. Delete the line, then run `codex mcp login mirabase`.
- **Skills on the short tool list.** `/mcp/lean` has six tools with other names (`mira_search`, `mira_save`), so instructions written for `mira.*` do not match them.
- **A read-only key.** Reading works, saving does not.

## Questions

**Does Mirabase call a model for Codex?** No. Codex answers with its own model. Mirabase needs a language model to extract memories, summarize files and write cited answers; files, versions and search work without one.

**Is this the same as Codex's `AGENTS.md`?** No. `AGENTS.md` is a file in one repository that Codex reads at the start. Mirabase holds files with versions, search and memories that several agents and machines reach.

**Can I see what Codex wrote?** Yes: the file's history lists each version with its writer, in the console or with `mira.files.history`.

All the details: [MCP, Codex](../mcp.md#codex).
