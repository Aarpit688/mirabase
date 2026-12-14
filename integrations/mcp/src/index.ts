/**
 * Install links and config snippets for the Mirabase MCP server, one per client. None of them contains a key: each
 * reads it from an environment variable (or, in VS Code, asks for it once and stores it as a secret), so the links
 * can be published on a web page as they are.
 *
 * Formats, as documented on 2026-11-17:
 * - Cursor: `cursor://anysphere.cursor-deeplink/mcp/install?name=<name>&config=<base64 of the server's JSON>`, the
 *   server object without the `mcpServers` wrapper; `${env:NAME}` is expanded in `url` and `headers`
 *   (cursor.com/docs/context/mcp/install-links, cursor.com/docs/context/mcp).
 * - VS Code: `vscode:mcp/install?<URL-encoded JSON of { name, ...server }>` (`vscode-insiders:` for Insiders), and
 *   `code --add-mcp '<same JSON>'`; `${env:NAME}` and `${input:id}` in the editor-managed format
 *   (code.visualstudio.com/api/extension-guides/ai/mcp, code.visualstudio.com/docs/copilot/reference/mcp-configuration).
 * - Claude Code: `claude mcp add --transport http <name> <url> --header "…"`, or `.mcp.json` with `"type": "http"`
 *   and `${VAR}` expansion (code.claude.com/docs/en/mcp).
 * - Claude Desktop: its config file starts local (stdio) servers, so a remote server with a static key goes through
 *   `mcp-remote` (npm), which forwards `--header`.
 *
 * Added 2026-11-26, as documented that day:
 * - Codex: `[mcp_servers.<name>]` in `~/.codex/config.toml` with `url` and `bearer_token_env_var` (the name of the
 *   variable, not `${…}`), or `codex mcp add <name> --url <url> --bearer-token-env-var <VAR>`.
 * - Windsurf: `mcpServers.<name>` with `serverUrl` and `headers`; `${env:NAME}` is expanded in both.
 *
 * Added 2026-12-14, as documented in deepseek-ai/deepseek-harness for dsh 0.3.0:
 * - DeepSeek Harness (`dsh`): a Cordis patch (YAML) whose `insert` item is one `@deepseek-ai/dsh-mcp-client` entry
 *   with `transport: streamable-http`, `url` and `headers`; a `!!js` scalar is evaluated when the entry starts, so
 *   `process.env.NAME` reads the key (packages/mcp/mcp-client/README.md). It is passed with
 *   `dsh <profile> --patch <file>` or kept in `$DSH_HOME/cordis.patch.yml` for every profile
 *   (docs/user/guide/mcp-memory.md).
 *
 * The default endpoint is `/mcp/lean` (a handful of tools for memory and files, which costs an agent the fewest
 * tokens per turn); `tools: "full"` is `/mcp`, the whole list.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const DEFAULT_API_URL = "https://api.mirabase.io";
export const DEFAULT_MCP_URL = `${DEFAULT_API_URL}/mcp/lean`;
export const FULL_MCP_URL = `${DEFAULT_API_URL}/mcp`;
export const DEFAULT_KEY_ENV = "MIRABASE_API_KEY";
/** Pinned so a config keeps working the same way; check npm for newer releases. */
export const MCP_REMOTE_VERSION = "0.16.6";

export interface McpLinkOptions {
  /** The MCP endpoint itself, when you want to spell it out: it overrides `apiUrl` and `tools`. */
  readonly url?: string | undefined;
  /** The API's address. Default `https://api.mirabase.io`; a local stack is `http://127.0.0.1:4379`. */
  readonly apiUrl?: string | undefined;
  /** `"lean"` (the default) is `/mcp/lean`, the short tool list; `"full"` is `/mcp`, every tool. */
  readonly tools?: "lean" | "full" | undefined;
  /** The server's name in the client. Default `mirabase`. */
  readonly name?: string | undefined;
  /** The environment variable that holds the key. Default `MIRABASE_API_KEY`. */
  readonly keyEnv?: string | undefined;
}

interface Resolved {
  readonly url: string;
  readonly name: string;
  readonly keyEnv: string;
}

function resolve(options: McpLinkOptions = {}): Resolved {
  if (options.tools !== undefined && options.tools !== "lean" && options.tools !== "full") {
    throw new Error(`tools is "lean" or "full": ${String(options.tools)}`);
  }
  let base = options.apiUrl ?? DEFAULT_API_URL;
  while (base.endsWith("/")) base = base.slice(0, -1);
  const url = options.url ?? `${base}/mcp${options.tools === "full" ? "" : "/lean"}`;
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) {
    throw new Error(`The MCP URL must be https (or http on this machine): ${url}`);
  }
  // A user name or password in the URL would be copied into every config; the key goes in the header.
  if (parsed.username !== "" || parsed.password !== "") throw new Error(`Put no user name or password in the MCP URL: ${parsed.host}`);
  const keyEnv = options.keyEnv ?? DEFAULT_KEY_ENV;
  if (!/^[A-Z_][A-Z0-9_]*$/u.test(keyEnv)) throw new Error(`Not an environment variable name: ${keyEnv}`);
  const name = options.name ?? "mirabase";
  if (!/^[A-Za-z0-9_.-]{1,64}$/u.test(name)) throw new Error(`Use letters, digits, '.', '_' or '-' in the name: ${name}`);
  return { url, name, keyEnv };
}

/** A word for a POSIX shell: as it is when it is plain, otherwise in single quotes. */
function shellWord(value: string): string {
  return /^[A-Za-z0-9_./:%+=,~@-]+$/u.test(value) ? value : `'${value.replaceAll("'", `'"'"'`)}'`;
}

/** Cursor's `mcp.json` entry (also the payload of its install link). */
export function cursorServer(options?: McpLinkOptions) {
  const { url, keyEnv } = resolve(options);
  return { url, headers: { Authorization: `Bearer \${env:${keyEnv}}` } };
}

/** `cursor://anysphere.cursor-deeplink/mcp/install?…`: opens Cursor's install dialog. */
export function cursorInstallLink(options?: McpLinkOptions): string {
  const { name } = resolve(options);
  const config = Buffer.from(JSON.stringify(cursorServer(options)), "utf8").toString("base64");
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(name)}&config=${encodeURIComponent(config)}`;
}

/** VS Code's server entry (editor-managed format). The key comes from the environment. */
export function vscodeServer(options?: McpLinkOptions) {
  const { url, keyEnv } = resolve(options);
  return { type: "http" as const, url, headers: { Authorization: `Bearer \${env:${keyEnv}}` } };
}

/** `vscode:mcp/install?…` (or `vscode-insiders:`): opens VS Code's server details page to install it. */
export function vscodeInstallLink(options?: McpLinkOptions & { readonly insiders?: boolean | undefined }): string {
  const { name } = resolve(options);
  const scheme = options?.insiders === true ? "vscode-insiders" : "vscode";
  return `${scheme}:mcp/install?${encodeURIComponent(JSON.stringify({ name, ...vscodeServer(options) }))}`;
}

/** `code --add-mcp '…'`, for a terminal. */
export function vscodeAddCommand(options?: McpLinkOptions): string {
  const { name } = resolve(options);
  return `code --add-mcp ${shellWord(JSON.stringify({ name, ...vscodeServer(options) }))}`;
}

/** `.vscode/mcp.json` for a repository: VS Code asks for the key once and keeps it as a secret. */
export function vscodeWorkspaceConfig(options?: McpLinkOptions) {
  const { url, name } = resolve(options);
  return {
    inputs: [{ type: "promptString", id: "mirabase-api-key", description: "Mirabase API key", password: true }],
    servers: { [name]: { type: "http", url, headers: { Authorization: "Bearer ${input:mirabase-api-key}" } } },
  };
}

/** The `claude mcp add` command. The shell fills in the key when you run it. */
export function claudeCodeCommand(options?: McpLinkOptions & { readonly scope?: "local" | "project" | "user" }): string {
  const { url, name, keyEnv } = resolve(options);
  const scope = options?.scope === undefined ? "" : ` --scope ${options.scope}`;
  return `claude mcp add --transport http${scope} ${name} ${shellWord(url)} --header "Authorization: Bearer \$${keyEnv}"`;
}

/** `.mcp.json` for a repository: Claude Code expands `${MIRABASE_API_KEY}` from each person's environment. */
export function claudeCodeProjectConfig(options?: McpLinkOptions) {
  const { url, name, keyEnv } = resolve(options);
  return { mcpServers: { [name]: { type: "http", url, headers: { Authorization: `Bearer \${${keyEnv}}` } } } };
}

/**
 * `claude_desktop_config.json`: Claude Desktop starts `mcp-remote`, which connects to the server with the key.
 * Replace the placeholder with your key; the file stays on your machine. On macOS it is
 * `~/Library/Application Support/Claude/claude_desktop_config.json`, on Windows `%APPDATA%\Claude\claude_desktop_config.json`.
 */
export function claudeDesktopConfig(options?: McpLinkOptions) {
  const { url, name } = resolve(options);
  const local = new URL(url).protocol === "http:";
  return {
    mcpServers: {
      [name]: {
        command: "npx",
        args: ["-y", `mcp-remote@${MCP_REMOTE_VERSION}`, url, "--header", "Authorization:${AUTH_HEADER}", ...(local ? ["--allow-http"] : [])],
        env: { AUTH_HEADER: "Bearer <your Mirabase API key>" },
      },
    },
  };
}

/** A TOML basic string. Names and URLs here are already limited to characters that need no more than this. */
function tomlString(value: string): string {
  return JSON.stringify(value);
}

/**
 * The table for `~/.codex/config.toml` (or a trusted project's `.codex/config.toml`). Codex reads the key from the
 * variable named in `bearer_token_env_var`; it has no `${…}` syntax.
 */
export function codexConfigToml(options?: McpLinkOptions): string {
  const { url, name, keyEnv } = resolve(options);
  const key = /^[A-Za-z0-9_-]+$/u.test(name) ? name : tomlString(name);
  return `[mcp_servers.${key}]\nurl = ${tomlString(url)}\nbearer_token_env_var = ${tomlString(keyEnv)}\n`;
}

/** `codex mcp add …`, for a terminal. It writes the same table. */
export function codexAddCommand(options?: McpLinkOptions): string {
  const { url, name, keyEnv } = resolve(options);
  return `codex mcp add ${name} --url ${shellWord(url)} --bearer-token-env-var ${keyEnv}`;
}

/** Windsurf's `mcp_config.json` entry. Cascade's "Open MCP config file" opens the file it reads. */
export function windsurfServer(options?: McpLinkOptions) {
  const { url, keyEnv } = resolve(options);
  return { serverUrl: url, headers: { Authorization: `Bearer \${env:${keyEnv}}` } };
}

/** The patch layer a `dsh` home or profile reads (`$DSH_HOME/cordis.patch.yml`, `$DSH_HOME/profiles/<name>/…`). */
export const DEEPSEEK_HARNESS_PATCH_FILE = "cordis.patch.yml";

/**
 * The server's name in DeepSeek Harness. dsh takes `[A-Za-z0-9_-]{1,32}`, fewer names than the other hosts, so a `.`
 * becomes `_` and the name is cut to 32 characters, as dsh itself does with tool names.
 */
export function deepseekHarnessName(name = "mirabase"): string {
  return name.replaceAll(".", "_").slice(0, 32);
}

/**
 * The `- insert:` item of a Cordis patch that adds the server to DeepSeek Harness (`dsh`): one
 * `@deepseek-ai/dsh-mcp-client` entry over Streamable HTTP. The header is a `!!js` expression that dsh evaluates when
 * the entry starts, so the key comes from the environment dsh starts in (its `.env` files included) and is never in
 * the file. `${credential:NAME}` templates would also read dsh's credential store, but the headless profile runs
 * without that store and refuses them, so the entry would not start there.
 */
export function deepseekHarnessInsert(options?: McpLinkOptions): string {
  const { url, keyEnv } = resolve(options);
  const name = deepseekHarnessName(options?.name);
  // JSON strings are YAML double-quoted scalars (U+2028 and U+2029 escaped, as the Go CLI writes them); the name and
  // the variable need no quoting. An unset variable sends "Bearer " (refused with 401) rather than "Bearer undefined".
  return [
    "- insert:",
    `    - id: ${name}`,
    '      name: "@deepseek-ai/dsh-mcp-client"',
    "      config:",
    `        serverName: ${name}`,
    "        transport: streamable-http",
    `        url: ${JSON.stringify(url).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029")}`,
    "        headers:",
    `          Authorization: !!js '\`Bearer \${process.env.${keyEnv} ?? ""}\`'`,
    "",
  ].join("\n");
}

/** A Cordis patch file for `dsh <profile> --patch <file>`: the insert item, with a note on where the key comes from. */
export function deepseekHarnessPatch(options?: McpLinkOptions): string {
  const { keyEnv } = resolve(options);
  return [
    "# Mirabase for DeepSeek Harness (dsh): one MCP server entry, as a Cordis patch.",
    "# Use it with `dsh <profile> --patch <this file>`, or keep it for every profile in $DSH_HOME/cordis.patch.yml",
    "# (`npx @mirabase/mcp install --host deepseek-harness` or `mirabase connect deepseek-harness` merges it there).",
    `# No key is written here: dsh reads ${keyEnv} from the environment it starts in, or from $DSH_HOME/.env.`,
    deepseekHarnessInsert(options),
  ].join("\n");
}

/** Every link and snippet at once, for a quick-start page. */
export function installAssets(options?: McpLinkOptions) {
  return {
    cursor: { link: cursorInstallLink(options), config: { mcpServers: { [resolve(options).name]: cursorServer(options) } } },
    vscode: {
      link: vscodeInstallLink(options),
      insidersLink: vscodeInstallLink({ ...options, insiders: true }),
      command: vscodeAddCommand(options),
      workspaceConfig: vscodeWorkspaceConfig(options),
    },
    claudeCode: { command: claudeCodeCommand(options), projectConfig: claudeCodeProjectConfig(options) },
    claudeDesktop: { config: claudeDesktopConfig(options) },
    codex: { command: codexAddCommand(options), configToml: codexConfigToml(options) },
    windsurf: { config: { mcpServers: { [resolve(options).name]: windsurfServer(options) } } },
    deepseekHarness: { patch: deepseekHarnessPatch(options) },
  };
}

/** The hosts there is a folder for under `hosts/`. */
export const HOSTS = ["claude-code", "codex", "cursor", "windsurf", "vscode", "claude-desktop", "deepseek-harness"] as const;
export type Host = (typeof HOSTS)[number];

/** The generated files of each host, by file name. The package ships them in `hosts/<host>/`, beside a README. */
export function hostFiles(options?: McpLinkOptions): Record<Host, Record<string, string>> {
  const assets = installAssets(options);
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  const script = (command: string) => `#!/bin/sh\n${command}\n`;
  return {
    "claude-code": { ".mcp.json": json(assets.claudeCode.projectConfig), "add.sh": script(assets.claudeCode.command) },
    codex: { "config.toml": assets.codex.configToml, "add.sh": script(assets.codex.command) },
    cursor: { "mcp.json": json(assets.cursor.config), "install-link.txt": `${assets.cursor.link}\n` },
    windsurf: { "mcp_config.json": json(assets.windsurf.config) },
    vscode: {
      "mcp.json": json(assets.vscode.workspaceConfig),
      "install-link.txt": `${assets.vscode.link}\n`,
      "add.sh": script(assets.vscode.command),
    },
    "claude-desktop": { "claude_desktop_config.json": json(assets.claudeDesktop.config) },
    "deepseek-harness": { "mirabase.cordis.yml": assets.deepseekHarness.patch },
  };
}

/** Writes every host's files under `dir/<host>/`. */
export function writeConfigs(dir: string, options?: McpLinkOptions): void {
  for (const [host, files] of Object.entries(hostFiles(options))) {
    mkdirSync(join(dir, host), { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, host, file), text);
  }
}
