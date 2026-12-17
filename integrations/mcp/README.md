# @mirabase/mcp

Connects agent hosts to the Mirabase MCP server: an installer that edits the hosts' own config files, plus one-click
install links and copy-paste configs for Claude Code, Codex, Cursor, Windsurf, VS Code, Claude Desktop and DeepSeek
Harness (`dsh`). No link
or snippet contains a key: each names an environment variable that holds the agent's key (VS Code asks once and
keeps it as a secret; Claude Desktop takes a placeholder you replace), so they can be published as they are. The
files under `hosts/` and the documentation name it `AGENT_KEY`, so that a shell where the root key is loaded as
`MIRABASE_API_KEY` does not hand that key to an agent. The installer and the functions below default to
`MIRABASE_API_KEY`; pass `--key-env AGENT_KEY` (`keyEnv: "AGENT_KEY"` in code) to match.

Status: `0.11.4`, released with the SDKs under the same version. Apache-2.0.

## Install into the hosts on this machine

```sh
npx @mirabase/mcp install          # Node.js 22 or newer; shows the plan, asks, then writes
```

From this checkout (Node.js 24 and pnpm; `integrations/` is a pnpm workspace of its own, and this installs only what
this package needs):

```sh
cd integrations
pnpm install --filter "@mirabase/mcp..."
pnpm --filter @mirabase/mcp build
cd ..
node integrations/mcp/dist/cli.js install
```

- It looks for each host's config folder under your home directory and adds a `mirabase` entry to the ones it finds.
  `--host <name>` (repeatable) names hosts yourself, `--project` writes the repository files (`.mcp.json`,
  `.cursor/mcp.json`, `.vscode/mcp.json`, `.codex/config.toml`) in the current directory instead.
- It makes no network request, starts no other program and writes no key. Only the `mirabase` entry is touched; a
  file it changes is first copied to `<file>.mirabase-backup`; a file it cannot read as plain JSON is left alone and
  the snippet to add by hand is printed. Running it again changes nothing.
- `--dry-run` prints the plan only. Without a terminal to ask on, nothing is written unless you pass `--yes`.
- Claude Code keeps its user-level servers in a state file it rewrites itself, so for Claude Code the installer
  prints the `claude mcp add` command (or use `--project`).
- DeepSeek Harness has no config file per project: the installer adds the entry to `~/.dsh/cordis.patch.yml`
  (`$DSH_HOME`), the patch layer every dsh profile reads, between two marker comments; running it again replaces only
  that block. A file it cannot extend safely (not a YAML list of patches, or a `mirabase` entry added by hand) is left
  alone and the item to add is printed.
- `--tools full` points at `/mcp` (every tool, named `mira.*`) instead of `/mcp/lean`; `--api-url` names another
  server and `--key-env` the variable that holds the key.

**For a self-hosted server**, pass its address, the variable that holds the agent's key, and the full tool list (the
one the documentation and the plugin's skills name). The starter and every server run from the image listen on
`http://127.0.0.1:4010`; the source stack on `http://127.0.0.1:4379`:

```sh
node integrations/mcp/dist/cli.js install --api-url http://127.0.0.1:4010 --key-env AGENT_KEY --tools full
```

Issue that key first ([docs/mcp.md](../../docs/mcp.md#give-the-agent-its-own-key), or `./scripts/self-host.sh agent`
in the server's checkout): a self-hosted server has no OAuth sign-in, so every host connects to it with a key in the
`Authorization` header. Mirabase Cloud
also lets a host that supports MCP sign-in connect without a key
([docs/mcp.md](../../docs/mcp.md#sign-in-on-mirabase-cloud)).

## Copy-paste configs

One folder per host under [`hosts/`](hosts/), each with a short README. A test keeps the files in step with the code
and sends each one's handshake to a stand-in MCP server.

| Host | Files | What you need | Checked against |
| --- | --- | --- | --- |
| [Claude Code](hosts/claude-code/) | `add.sh`, `.mcp.json` | Claude Code | code.claude.com/docs/en/mcp |
| [Codex](hosts/codex/) | `add.sh`, `config.toml` | Codex CLI with `codex mcp add --url` | Codex configuration reference; `codex mcp list` (codex-cli 0.166.0) reads the file |
| [Cursor](hosts/cursor/) | `install-link.txt`, `mcp.json` | Cursor, started from a shell that has the key variable | cursor.com/docs/context/mcp and /install-links |
| [Windsurf](hosts/windsurf/) | `mcp_config.json` | Windsurf, started from a shell that has the key variable | Windsurf Cascade MCP documentation |
| [VS Code](hosts/vscode/) | `install-link.txt`, `add.sh`, `mcp.json` | VS Code with MCP servers (agent mode) | VS Code MCP configuration reference |
| [DeepSeek Harness](hosts/deepseek-harness/) (since 0.11.5) | `mirabase.cordis.yml` | DeepSeek Harness (`dsh`), started from a shell that has the key variable (or with it in `~/.dsh/.env`) | dsh's MCP client README and memory-server guide, plus `dsh --dump-config` and a headless session on the [tested dsh version](../../docs/mcp.md#deepseek-harness) |
| [Claude Desktop](hosts/claude-desktop/) | `claude_desktop_config.json` | Claude Desktop, and Node.js for `npx`, which downloads `mcp-remote` from npm on first start | the `mcp-remote` README (pinned to 0.16.6) |
| Claude on the web ([claude.ai](https://claude.ai/customize/connectors)) | None: add a custom connector with the address; sign in on Mirabase Cloud, or use the key for a self-hosted server ([docs/mcp.md](../../docs/mcp.md#hosted-chat-apps)) | Mirabase Cloud, or a server on a public `https` address: the connector connects from Anthropic's servers | claude.com/docs/connectors/custom/add-unlisted (read, not yet tried end to end) |

The installer itself needs Node.js 22 or newer; building it from this checkout needs Node.js 24 and pnpm. The files
under `hosts/` point at Mirabase Cloud; each README says how to point them at a self-hosted server.

Formats were read on 2026-11-17 (Cursor links, VS Code, Claude Desktop), 2026-11-26 (all six) and 2026-12-14
(DeepSeek Harness).

**Lean by default.** The configs use `https://api.mirabase.io/mcp/lean`: a short list of tools for memory and files,
which costs an agent the fewest tokens per turn. Its six tools have their own names (`mira_search`, `mira_read`,
`mira_save`, `mira_forget`, `mira_list_spaces`, `mira_history`). `/mcp` is the full list (branches, proposals, cited
answers, more), named `mira.*`: the names the documentation, the plugin's skills and its Codex section use, so pass
`--tools full` when you follow those. `/mcp?toolsets=core,history` lists chosen groups. Before 2026-11-26 this package generated `/mcp`; configs that
point there keep working.

## In code

```ts
import { installAssets } from "@mirabase/mcp";

const assets = installAssets();                        // or { tools: "full" }, { apiUrl: "http://127.0.0.1:4010" }
console.log(assets.cursor.link);                       // cursor://anysphere.cursor-deeplink/mcp/install?...
console.log(assets.vscode.link);                       // vscode:mcp/install?...
console.log(assets.claudeCode.command);                // claude mcp add --transport http mirabase ...
console.log(assets.codex.configToml);                  // [mcp_servers.mirabase] ...
console.log(assets.deepseekHarness.patch);            // a Cordis patch: - insert: [@deepseek-ai/dsh-mcp-client]
```

`mirabase-mcp links` prints the same as JSON, and `mirabase-mcp write-configs <dir>` writes the `hosts/` files.

Notes:

- A web page can link `vscode:` and `cursor://` URLs directly. GitHub Markdown does not render `vscode:` links; the
  `https://vscode.dev/redirect/mcp/install?...` wrapper some projects use is not in VS Code's docs, so it is not
  generated here.
- Whether VS Code expands `${env:…}` inside `headers` of a server added by link is not stated in its docs (the
  variable syntax is). The workspace file with an input is the documented way to keep the key out of files.
- Claude Desktop's config file starts local programs only, so the entry runs `mcp-remote`, which forwards the header.
- The VS Code user-level path the installer writes (`<config>/Code/User/mcp.json`) is where the "MCP: Open User
  Configuration" command opens the file; VS Code's docs name the command, not the path.

## Test

```sh
pnpm --dir integrations --filter @mirabase/mcp test
```
