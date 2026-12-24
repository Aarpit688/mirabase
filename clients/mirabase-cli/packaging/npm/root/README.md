# @mirabase/cli

[Website](https://mirabase.io) · [Documentation](https://mirabase.io/developers/cli) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase) ·
[Skills for agents](https://mirabase.io/developers/skills) · [Use case: coding agent memory](https://mirabase.io/use-cases/coding-agent-memory)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

This package is the `mirabase` command line for macOS and Linux: read a Space from a terminal, sync it with a local
directory or mount it as a folder, work on branches, save a git repository into a Space, open the console and connect
your coding agent, on your machine or in a CI job.

## Start

Create an API key in the [console](https://console.mirabase.io) (the free plan needs no card), then:

```sh
npm install -g @mirabase/cli                      # or: npx @mirabase/cli version
export MIRABASE_API_KEY=mb_live_...
mirabase ls / --space default                     # the files on main
mirabase pull ./space --space default             # download them; run again to get only what changed
mirabase sync ./notes --space default --once      # pull, push local changes to a branch, exit
```

`sync` and `mount` push to a branch, which they open unless you pass `--branch`: `main` changes only when you merge it
(`mirabase branch merge <branch> --message "..." --space default`). Every file you change keeps its earlier versions, and
what is on `main` is searchable by every agent and person with access to the Space.

For an engine you [run yourself](https://mirabase.io/developers/self-hosting), set `MIRABASE_API_URL` to its address and
use a key it issued.

## Commands

| Command | Does |
| --- | --- |
| `mirabase mount <dir> --space <id>` | Mounts the Space as a folder (FUSE), on a branch of its own unless you name one; `mirabase unmount <dir>` ends it |
| `mirabase sync <dir> --space <id>` | Pulls, watches and pushes a directory, without FUSE; `--once` for one round |
| `mirabase ls [path] --space <id>` | Lists a folder of the Space on main; `-R` for everything below it. A read-only key is enough |
| `mirabase cat <path> --space <id>` | Prints a file; `--text` prints the parsed text, `--offset` and `--max-chars` a part of it |
| `mirabase pull <dir> --space <id>` | Downloads the Space into a folder and, on later runs, only what changed. Keeps files you edited unless `--force`; deletes nothing |
| `mirabase connect <host>` | Adds the Mirabase MCP server to Codex, Cursor, VS Code, Devin Desktop (formerly Windsurf), Claude Desktop or DeepSeek Harness (since 0.11.5); for Claude Code, prints the command to run, or writes `.mcp.json` with `--project`. Writes no key |
| `mirabase web` | Starts the Mirabase console for the server at `MIRABASE_API_URL`, on this machine only: files and versions, memories, context, agents and keys, usage |
| `mirabase drain [dir]` | Waits until every local write is uploaded (exit 0 all uploaded, 1 a write was refused or a path could not be synced, 2 timed out, 3 overwritten) |
| `mirabase branch ...` | `create`, `list`, `get`, `rename`, `extend`, `diff`, `checkpoint`, `checkpoints`, `rollback`, `merge`, `abandon` |
| `mirabase git save\|restore\|worktree` | Saves a git repository into a Space and restores it |
| `mirabase completion bash\|zsh\|fish` | Prints a shell completion script, for example `eval "$(mirabase completion bash)"` |
| `mirabase version` | Prints the version |

`MIRABASE_API_URL` points the CLI at another deployment, such as a self-hosted one; `MIRABASE_SPACE` sets a default
Space and `MIRABASE_STATE_DIR` where the CLI keeps its local state.

## The console on your machine

`mirabase web` serves the Mirabase console at `http://127.0.0.1:4011` and prints the address; `--open` also opens it in
the browser, and `--addr` picks another port. Browse files with their versions and differences, see each memory with the
file it came from, try what an agent receives for a question, and connect agents with keys of their own. The pages it
offers follow what the key may do.

- It listens on a loopback address only (`127.0.0.1`, `::1` or `localhost`) and refuses any other `--addr`. Only the
  page it serves can call it: other sites and other hostnames are refused.
- It reads `MIRABASE_API_KEY` and `MIRABASE_API_URL` when it starts. The key stays in the memory of that process: it
  is sent to the engine, never to the browser, and never written to disk.
- Stop it with Ctrl-C in the terminal where it runs.

## How it installs

The CLI is a native binary. npm installs exactly one platform package next to this one, picked by `os` and `cpu`:

| Platform | Package |
| --- | --- |
| macOS, Apple silicon | `@mirabase/cli-darwin-arm64` |
| macOS, Intel | `@mirabase/cli-darwin-x64` |
| Linux, arm64 | `@mirabase/cli-linux-arm64` |
| Linux, x64 | `@mirabase/cli-linux-x64` |

The `mirabase` command in this package only finds that binary and runs it. If you install with `--omit=optional`
(or `--no-optional`), or reuse a lockfile made on another platform, the binary is missing and the command says
which package to add. To use a binary you built yourself, set `MIRABASE_CLI_BINARY` to its path.

Mounting needs FUSE: `fuse3` on Linux, macFUSE on macOS (FUSE-T is not supported, and mounting has not been tested on
macOS yet); `sync` does not.

Native Windows is not supported yet. On Windows, install and run the CLI inside WSL 2:
`npm install -g @mirabase/cli` in the WSL shell installs the Linux binary, `mirabase sync` needs nothing more,
and `mirabase mount` needs `fuse3` in the WSL distribution (not tested). To connect agents on Windows itself, use
`npx @mirabase/mcp install`.

## Licence

Apache-2.0. The binaries also contain third-party code under BSD-3-Clause; the notices are in
`THIRD_PARTY_LICENSES` in each platform package.
