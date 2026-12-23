/**
 * Install links and config snippets for the Mirabase MCP server, one per client. None of them contains a key: each
 * reads it from an environment variable, so the links can be published on a web page as they are.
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
 *
 * Added 2026-12-18: `auth: "oauth"`, for a server that offers MCP sign-in (Mirabase Cloud). The entry is the address
 * alone, with no `Authorization` header: the host signs in through the browser, and the person chooses the Spaces and
 * permissions when approving. A sign-in at `/mcp` gets the lean set, so the full set is `/mcp/full` there. Hosts and
 * their sign-in, as documented that day: Claude Code (`/mcp`, Authenticate), Codex (`codex mcp login <name>`), Cursor,
 * Windsurf and VS Code (an entry with the address only). Claude Desktop connects through a custom connector instead of
 * its config file, and the entry for DeepSeek Harness takes a key only.
 *
 * Changed 2026-12-22, as documented that day:
 * - VS Code: its default agent reads `.mcp.json` in a repository and `~/.copilot/mcp-config.json` itself (`mcpServers`,
 *   `${NAME}` in header values), and its documentation names these two for a new server. From the editor's own files
 *   (`.vscode/mcp.json`, the user's `mcp.json`) it gets no entry that asks for the key with `${input:id}`, and from the
 *   user's file none that names a variable at all; the agent those files belong to is removed in February 2027
 *   (code.visualstudio.com/docs/agents/reference/mcp-configuration; microsoft/vscode, agentHostMcpServerSupport.ts).
 * - Windsurf is Devin Desktop since June 2026: `~/.config/devin/mcp_config.json`, with the address in `url`
 *   (docs.devin.ai/cli/extensibility/mcp/configuration).
 * - Codex sends the RFC 8707 resource by itself when it signs in (checked in the source of 0.136 to 0.179). With
 *   `oauth_resource` in the entry it sends it twice, and Mirabase Cloud refuses that sign-in, so the entry has none.
 *
 * Changed 2026-12-23:
 * - Cursor's Agents Window on macOS and Linux does not pass a variable whose name ends in `_TOKEN`, `_KEY` or `_SECRET`
 *   to MCP servers: `${env:MIRABASE_API_KEY}` is sent as it stands and the server answers 401. So Cursor's entry names
 *   `MIRABASE_AUTH`. A fix is announced for Cursor 3.37 (forum.cursor.com/t/179948/9).
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const DEFAULT_API_URL = "https://api.mirabase.io";
export const DEFAULT_MCP_URL = `${DEFAULT_API_URL}/mcp/lean`;
export const FULL_MCP_URL = `${DEFAULT_API_URL}/mcp`;
export const DEFAULT_KEY_ENV = "MIRABASE_API_KEY";
/** The variable Cursor's entry names by default. It holds the same key, under a name that Cursor passes on. */
export const CURSOR_KEY_ENV = "MIRABASE_AUTH";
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
  /** The environment variable that holds the key. Default `MIRABASE_API_KEY`, and `MIRABASE_AUTH` in Cursor's entry. */
  readonly keyEnv?: string | undefined;
  /**
   * `"key"` (the default) sends an API key in the `Authorization` header; `"oauth"` writes the address alone, and the
   * host signs in through the browser. Sign-in needs a server that offers it (Mirabase Cloud); a self-hosted engine
   * accepts keys only.
   */
  readonly auth?: Auth | undefined;
}

export type Auth = "key" | "oauth";
export const AUTHS: readonly Auth[] = ["key", "oauth"];

interface Resolved {
  readonly url: string;
  readonly name: string;
  readonly keyEnv: string;
  readonly oauth: boolean;
}

function resolve(options: McpLinkOptions = {}): Resolved {
  if (options.tools !== undefined && options.tools !== "lean" && options.tools !== "full") {
    throw new Error(`tools is "lean" or "full": ${String(options.tools)}`);
  }
  if (options.auth !== undefined && !AUTHS.includes(options.auth)) throw new Error(`auth is "key" or "oauth": ${String(options.auth)}`);
  const oauth = options.auth === "oauth";
  // A sign-in at /mcp gets the lean set, so the full set has its own path there.
  const full = oauth ? "/full" : "";
  const url = options.url ?? `${apiBase(options)}/mcp${options.tools === "full" ? full : "/lean"}`;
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
  return { url, name, keyEnv, oauth };
}

/** The API's address without a trailing `/`: `apiUrl`, else the origin of `url`, else Mirabase Cloud. */
export function apiBase(options: McpLinkOptions = {}): string {
  let base = options.apiUrl ?? (options.url === undefined ? DEFAULT_API_URL : new URL(options.url).origin);
  while (base.endsWith("/")) base = base.slice(0, -1);
  return base;
}

/** The MCP address these options point at. */
export function mcpUrl(options?: McpLinkOptions): string {
  return resolve(options).url;
}

function keyOnly(host: string, options?: McpLinkOptions): void {
  if (options?.auth === "oauth") throw new Error(`${host} connects with an API key only; for sign-in, see the connector steps.`);
}

/** A word for a POSIX shell: as it is when it is plain, otherwise in single quotes. */
function shellWord(value: string): string {
  return /^[A-Za-z0-9_./:%+=,~@-]+$/u.test(value) ? value : `'${value.replaceAll("'", `'"'"'`)}'`;
}

/** Cursor's `mcp.json` entry (also the payload of its install link). Without `keyEnv` it names `CURSOR_KEY_ENV`. */
export function cursorServer(options?: McpLinkOptions): { url: string; headers?: { Authorization: string } } {
  const { url, keyEnv, oauth } = resolve({ ...options, keyEnv: options?.keyEnv ?? CURSOR_KEY_ENV });
  return oauth ? { url } : { url, headers: { Authorization: `Bearer \${env:${keyEnv}}` } };
}

/** `cursor://anysphere.cursor-deeplink/mcp/install?…`: opens Cursor's install dialog. */
export function cursorInstallLink(options?: McpLinkOptions): string {
  const { name } = resolve(options);
  const config = Buffer.from(JSON.stringify(cursorServer(options)), "utf8").toString("base64");
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(name)}&config=${encodeURIComponent(config)}`;
}

/** VS Code's server entry in the editor's own format (`servers`). The key comes from the environment. */
export function vscodeServer(options?: McpLinkOptions): { type: "http"; url: string; headers?: { Authorization: string } } {
  const { url, keyEnv, oauth } = resolve(options);
  return oauth ? { type: "http", url } : { type: "http", url, headers: { Authorization: `Bearer \${env:${keyEnv}}` } };
}

/**
 * `vscode:mcp/install?…` (or `vscode-insiders:`): opens VS Code's server details page to install it. For sign-in. With
 * a key, use `vscodeConfig`: the link writes the entry into the user's own `mcp.json`, and VS Code's default agent
 * does not load an entry from there that names a variable.
 */
export function vscodeInstallLink(options?: McpLinkOptions & { readonly insiders?: boolean | undefined }): string {
  const { name } = resolve(options);
  const scheme = options?.insiders === true ? "vscode-insiders" : "vscode";
  return `${scheme}:mcp/install?${encodeURIComponent(JSON.stringify({ name, ...vscodeServer(options) }))}`;
}

/** `code --add-mcp '…'`, for a terminal. For sign-in, like the link: it writes the same entry into the same file. */
export function vscodeAddCommand(options?: McpLinkOptions): string {
  const { name } = resolve(options);
  return `code --add-mcp ${shellWord(JSON.stringify({ name, ...vscodeServer(options) }))}`;
}

/**
 * The prompt for the key that earlier versions declared in `inputs`. VS Code's default agent does not load an entry
 * that asks for its key, so nothing here writes it any more; the installer removes it.
 */
export const VSCODE_KEY_INPUT = { type: "promptString", id: "mirabase-api-key", description: "Mirabase API key", password: true } as const;

/**
 * `.vscode/mcp.json` for a repository, the editor's own format. VS Code 1.141 and older need it for an entry with a
 * key; newer versions read `vscodeConfig`.
 */
export function vscodeWorkspaceConfig(options?: McpLinkOptions): {
  inputs: (typeof VSCODE_KEY_INPUT)[];
  servers: Record<string, { type: "http"; url: string; headers?: { Authorization: string } }>;
} {
  return { inputs: [], servers: { [resolve(options).name]: vscodeServer(options) } };
}

/**
 * The file VS Code 1.142 and newer read themselves: `.mcp.json` in a repository, or `~/.copilot/mcp-config.json` for
 * every project. It is the entry Claude Code takes, so one `.mcp.json` serves both.
 */
export function vscodeConfig(options?: McpLinkOptions): ReturnType<typeof claudeCodeProjectConfig> {
  return claudeCodeProjectConfig(options);
}

type ClaudeCodeOptions = McpLinkOptions & { readonly scope?: "local" | "project" | "user" };

/**
 * `claude mcp add` as an argument list. With a key, the header holds `$VAR` as text: a shell (or whoever runs it)
 * fills in the key.
 */
export function claudeCodeArgs(options?: ClaudeCodeOptions): string[] {
  const { url, name, keyEnv, oauth } = resolve(options);
  const scope = options?.scope === undefined ? [] : ["--scope", options.scope];
  return ["claude", "mcp", "add", "--transport", "http", ...scope, name, url, ...(oauth ? [] : ["--header", `Authorization: Bearer $${keyEnv}`])];
}

/** The `claude mcp add` command. The shell fills in the key when you run it; with sign-in there is no key. */
export function claudeCodeCommand(options?: ClaudeCodeOptions): string {
  const { url, name, keyEnv, oauth } = resolve(options);
  const scope = options?.scope === undefined ? "" : ` --scope ${options.scope}`;
  const header = oauth ? "" : ` --header "Authorization: Bearer \$${keyEnv}"`;
  return `claude mcp add --transport http${scope} ${name} ${shellWord(url)}${header}`;
}

/** `.mcp.json` for a repository: Claude Code expands `${MIRABASE_API_KEY}` from each person's environment. */
export function claudeCodeProjectConfig(options?: McpLinkOptions): {
  mcpServers: Record<string, { type: "http"; url: string; headers?: { Authorization: string } }>;
} {
  const { url, name, keyEnv, oauth } = resolve(options);
  if (oauth) return { mcpServers: { [name]: { type: "http", url } } };
  return { mcpServers: { [name]: { type: "http", url, headers: { Authorization: `Bearer \${${keyEnv}}` } } } };
}

/**
 * `claude_desktop_config.json`: Claude Desktop starts `mcp-remote`, which connects to the server with the key.
 * Replace the placeholder with your key; the file stays on your machine. On macOS it is
 * `~/Library/Application Support/Claude/claude_desktop_config.json`; on Windows, Claude Desktop shows where it is (Edit
 * config, in its settings). `mcp-remote` needs `--allow-http` for an `http` address, except on `localhost` or `127.0.0.1`.
 */
export function claudeDesktopConfig(options?: McpLinkOptions) {
  keyOnly("Claude Desktop's config file", options);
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
 * variable named in `bearer_token_env_var`; it has no `${…}` syntax. With sign-in the table has the address alone, and
 * `codex mcp login <name>` signs in.
 */
export function codexConfigToml(options?: McpLinkOptions): string {
  const { url, name, keyEnv, oauth } = resolve(options);
  const key = /^[A-Za-z0-9_-]+$/u.test(name) ? name : tomlString(name);
  const auth = oauth ? "" : `bearer_token_env_var = ${tomlString(keyEnv)}\n`;
  return `[mcp_servers.${key}]\nurl = ${tomlString(url)}\n${auth}`;
}

/** `codex mcp add …`, for a terminal. It writes the same table, and with sign-in opens the browser at once. */
export function codexAddCommand(options?: McpLinkOptions): string {
  const { url, name, keyEnv, oauth } = resolve(options);
  return `codex mcp add ${name} --url ${shellWord(url)}${oauth ? "" : ` --bearer-token-env-var ${keyEnv}`}`;
}

/** `codex mcp login <name>`: signs in through the browser and keeps the token in Codex's own store. */
export function codexLoginArgs(options?: McpLinkOptions): string[] {
  return ["codex", "mcp", "login", resolve(options).name];
}

/**
 * The entry for Devin Desktop, Windsurf's name since June 2026: `mcp_config.json` in `~/.config/devin/`, or in a
 * repository's `.devin/`. Its documentation names `${env:NAME}` in `headers` of this file only for its JetBrains plugin.
 */
export function devinServer(options?: McpLinkOptions): { url: string; headers?: { Authorization: string } } {
  return cursorServer({ ...options, keyEnv: options?.keyEnv ?? DEFAULT_KEY_ENV });
}

/** The same entry for the file older Windsurf versions read, `~/.codeium/windsurf/mcp_config.json`: `serverUrl`. */
export function windsurfServer(options?: McpLinkOptions): { serverUrl: string; headers?: { Authorization: string } } {
  const { url, keyEnv, oauth } = resolve(options);
  return oauth ? { serverUrl: url } : { serverUrl: url, headers: { Authorization: `Bearer \${env:${keyEnv}}` } };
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
  keyOnly("DeepSeek Harness", options);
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
    "# (`npx @mirabase/mcp install --host deepseek-harness --auth key` or `mirabase connect deepseek-harness` merges it there).",
    `# No key is written here: dsh reads ${keyEnv} from the environment it starts in, or from $DSH_HOME/.env.`,
    deepseekHarnessInsert(options),
  ].join("\n");
}

/**
 * How to add the server as a custom connector in Claude (web, desktop and mobile share the list) and in ChatGPT. The
 * connector connects from the provider's servers, so it needs a public `https` address.
 */
export function connectorSteps(options?: McpLinkOptions): { url: string; claude: string[]; chatgpt: string[] } {
  const { url } = resolve(options);
  return {
    url,
    claude: [
      "Open https://claude.ai/customize/connectors, select Add, then Add custom connector.",
      `Enter the URL ${url} (and the name Mirabase if it asks for one), then select Continue.`,
      "Keep the sign-in choice marked Detected, then select Add.",
      "Select Connect and approve the connection in the browser.",
    ],
    chatgpt: [
      "Open https://chatgpt.com/plugins, select the plus button, then Add custom MCP server.",
      `Enter the name Mirabase and, under Connection, the URL ${url}; choose OAuth as the authentication.`,
      "Select I understand and want to continue, then Create as a plugin. Approve the connection when the Mirabase page opens.",
      "Install the plugin, start a new conversation, type @ and select Mirabase.",
    ],
  };
}

/**
 * The links and snippets for sign-in (`auth: "oauth"`): the address alone, no key. Claude Desktop and the chat apps
 * get connector steps; DeepSeek Harness takes a key only and is left out.
 */
export function oauthInstallAssets(options?: McpLinkOptions) {
  const signIn = { ...options, auth: "oauth" as const };
  return {
    cursor: { link: cursorInstallLink(signIn), config: { mcpServers: { [resolve(signIn).name]: cursorServer(signIn) } } },
    vscode: {
      link: vscodeInstallLink(signIn),
      insidersLink: vscodeInstallLink({ ...signIn, insiders: true }),
      command: vscodeAddCommand(signIn),
      workspaceConfig: vscodeWorkspaceConfig(signIn),
      config: vscodeConfig(signIn),
    },
    claudeCode: { command: claudeCodeCommand({ ...signIn, scope: "user" }), projectConfig: claudeCodeProjectConfig(signIn), next: "/mcp, then Authenticate" },
    codex: { configToml: codexConfigToml(signIn), login: codexLoginArgs(signIn).join(" ") },
    windsurf: { config: { mcpServers: { [resolve(signIn).name]: devinServer(signIn) } } },
    connector: connectorSteps(signIn),
  };
}

/** Every link and snippet at once, for a quick-start page. With `auth: "oauth"`, see `oauthInstallAssets`. */
export function installAssets(options?: McpLinkOptions) {
  keyOnly("installAssets", options);
  return {
    cursor: { link: cursorInstallLink(options), config: { mcpServers: { [resolve(options).name]: cursorServer(options) } } },
    vscode: {
      link: vscodeInstallLink(options),
      insidersLink: vscodeInstallLink({ ...options, insiders: true }),
      command: vscodeAddCommand(options),
      workspaceConfig: vscodeWorkspaceConfig(options),
      config: vscodeConfig(options),
    },
    claudeCode: { command: claudeCodeCommand(options), projectConfig: claudeCodeProjectConfig(options) },
    claudeDesktop: { config: claudeDesktopConfig(options) },
    codex: { command: codexAddCommand(options), configToml: codexConfigToml(options) },
    windsurf: { config: { mcpServers: { [resolve(options).name]: devinServer(options) } } },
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
    vscode: { ".mcp.json": json(assets.vscode.config) },
    "claude-desktop": { "claude_desktop_config.json": json(assets.claudeDesktop.config) },
    "deepseek-harness": { "mirabase.cordis.yml": assets.deepseekHarness.patch },
  };
}

/** Writes the files of every host, or of `hosts` only, under `dir/<host>/`. */
export function writeConfigs(dir: string, options?: McpLinkOptions, hosts: readonly Host[] = HOSTS): void {
  const all = hostFiles(options);
  for (const host of hosts) {
    mkdirSync(join(dir, host), { recursive: true });
    for (const [file, text] of Object.entries(all[host])) writeFileSync(join(dir, host, file), text);
  }
}
