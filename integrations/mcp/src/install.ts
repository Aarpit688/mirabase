/**
 * Connects the agent hosts found on this machine to the Mirabase MCP server by editing their own config files.
 *
 * What it does and does not do:
 * - It reads and writes files under the home directory (or, with `project`, the current directory). It makes no
 *   network request and starts no other program: a host whose own CLI keeps its config (Claude Code) gets the
 *   command to run, as text and as an argument list a caller may run after asking.
 * - Two ways to sign in. With `auth: "oauth"` each entry is the address alone and the host signs in through the
 *   browser; `next` on each step says where. With a key (the default) no key is written anywhere: each entry names
 *   the `MIRABASE_API_KEY` environment variable (Cursor's names `MIRABASE_AUTH`, and its step says what to export), and
 *   Claude Desktop gets a placeholder to replace by hand. Only with `key` set is the key itself written into the files
 *   (never into project files and never into a reported snippet).
 * - Only the `mirabase` entry is touched. Everything else in a file is kept; a file that is changed is first copied
 *   to `<file>.mirabase-backup`. A file this code cannot read as plain JSON (comments, a syntax error) is left alone
 *   and the snippet to add by hand is reported instead. An entry of that name that is already there is replaced, or
 *   kept with `existing: "keep"`; `existing` on a step says there was one. For VS Code the entry has moved to another
 *   file, so the one an earlier version wrote is taken out of the old file. In Cursor's, only the variable's name changes,
 *   and an entry there that does not look like one written here is left alone.
 * - Running it again changes nothing.
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  claudeCodeArgs,
  claudeCodeCommand,
  claudeCodeProjectConfig,
  claudeDesktopConfig,
  codexConfigToml,
  codexLoginArgs,
  connectorSteps,
  CURSOR_KEY_ENV,
  cursorServer,
  DEEPSEEK_HARNESS_PATCH_FILE,
  DEFAULT_KEY_ENV,
  deepseekHarnessInsert,
  deepseekHarnessName,
  devinServer,
  HOSTS,
  type Host,
  type McpLinkOptions,
  mcpUrl,
  VSCODE_KEY_INPUT,
  vscodeConfig,
  windsurfServer,
} from "./index.js";

export interface InstallEnvironment {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** Only `APPDATA`, `LOCALAPPDATA`, `XDG_CONFIG_HOME`, `CODEX_HOME`, `COPILOT_HOME` and `DSH_HOME` are read. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Where project files go. */
  readonly cwd: string;
}

export interface InstallOptions extends McpLinkOptions {
  /** Limit to these hosts. Default: every host found. */
  readonly hosts?: readonly Host[] | undefined;
  /** Write project files in `cwd`: `.mcp.json`, `.cursor/mcp.json`, `.codex/config.toml` and `.devin/mcp_config.json`. */
  readonly project?: boolean | undefined;
  /** Report what would change and write nothing. */
  readonly dryRun?: boolean | undefined;
  /**
   * With a key: the key itself, written into each host's file in place of the variable. Plain text in those files, so
   * only on the person's explicit choice. Never in project files, never in a step's snippet.
   */
  readonly key?: string | undefined;
  /** An entry of the same name that is already there and differs: `"replace"` it (the default) or `"keep"` it. */
  readonly existing?: "replace" | "keep" | undefined;
}

export type StepStatus = "written" | "unchanged" | "would-write" | "manual" | "skipped";

export interface InstallStep {
  readonly host: Host;
  readonly status: StepStatus;
  /** The file concerned, when there is one. */
  readonly file?: string;
  /** What is left for the person to do, or why nothing was written. */
  readonly note?: string;
  /** For `manual`: the command to run or the snippet to add. */
  readonly snippet?: string;
  /** An entry of this name was already there and differs from the one this step writes. */
  readonly existing?: true;
  /** What this step does to that entry when it does not replace it, for the plan. */
  readonly change?: string;
  /** The entry holds a key the person put in, so the host reads no variable. */
  readonly holdsKey?: true;
  /** With sign-in: where the person signs in once the entry is there. */
  readonly next?: string;
  /**
   * For a host whose own CLI keeps its config: the commands that complete this step, as argument lists. With a key,
   * an argument may contain `$VAR` (the variable that holds the key), for the caller to fill in.
   */
  readonly commands?: readonly (readonly string[])[];
  /** With sign-in: a command that signs in, as an argument list. */
  readonly login?: readonly string[];
}

/** Hosts that can sign in with OAuth from the entry this installer writes (Claude Desktop uses a connector). */
export const OAUTH_HOSTS: readonly Host[] = ["claude-code", "codex", "cursor", "windsurf", "vscode", "claude-desktop"];

const NAMES: Record<Host, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  windsurf: "Devin Desktop (formerly Windsurf)",
  vscode: "VS Code",
  "claude-desktop": "Claude Desktop",
  "deepseek-harness": "DeepSeek Harness",
};

export function hostName(host: Host): string {
  return NAMES[host];
}

/** A host by the name a person types: its id, or `devin-desktop`, Windsurf's name since June 2026. */
export function findHost(name: string): Host | undefined {
  return name === "devin-desktop" ? "windsurf" : HOSTS.find((host) => host === name);
}

/** What to say when sign-in was chosen, or would be offered, for hosts outside `OAUTH_HOSTS`. */
export function keyOnlyNote(hosts: readonly Host[]): string {
  return `This installer sets up ${hosts.map(hostName).join(", ")} with an API key only.`;
}

/** For a machine where nothing this installer sets up was found. */
export const OTHER_HOSTS_NOTE = "For Gemini CLI and goose, copy the entry from https://github.com/mirabase/mirabase/tree/main/integrations/mcp/hosts.";

function configHome(environment: InstallEnvironment): string {
  const { home, platform, env } = environment;
  if (platform === "darwin") return join(home, "Library", "Application Support");
  if (platform === "win32") return env.APPDATA ?? join(home, "AppData", "Roaming");
  return env.XDG_CONFIG_HOME ?? join(home, ".config");
}

/** The user-level files of each host: the first is the one written when none exists yet. */
export function userFiles(environment: InstallEnvironment): Record<Host, readonly string[]> {
  const { home, platform, env } = environment;
  const config = configHome(environment);
  // Devin Desktop has its own file under the config home, and imports the one Windsurf kept under ~/.codeium.
  const devin = platform === "win32" ? join(config, "devin") : join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "devin");
  return {
    "claude-code": [join(home, ".claude.json")],
    codex: [join(env.CODEX_HOME ?? join(home, ".codex"), "config.toml")],
    cursor: [join(home, ".cursor", "mcp.json")],
    windsurf: [join(devin, "mcp_config.json"), join(home, ".codeium", "windsurf", "mcp_config.json")],
    // The editor's own file, which says that VS Code is here. The entry goes into another one, see `copilotFile`.
    vscode: [join(config, "Code", "User", "mcp.json")],
    "claude-desktop": [join(config, "Claude", "claude_desktop_config.json")],
    // The home patch layer, read by every dsh profile.
    "deepseek-harness": [join(env.DSH_HOME ?? join(home, ".dsh"), DEEPSEEK_HARNESS_PATCH_FILE)],
  };
}

/** The file VS Code's default agent reads itself, for every project. GitHub Copilot CLI reads it too. */
function copilotFile({ home, env }: InstallEnvironment): string {
  return join(env.COPILOT_HOME ?? join(home, ".copilot"), "mcp-config.json");
}

/**
 * Devin Desktop's data folder, which is there once the app has run. The folder of Windsurf under `~/.codeium` stays in
 * use after the update, so it does not say which of the two is here.
 */
function devinData(environment: InstallEnvironment): string {
  return join(configHome(environment), "Devin");
}

/**
 * Whether Claude Desktop keeps its data in `%LOCALAPPDATA%\Claude-Data`, as it does on Windows since version 5.1231.0
 * (November 2026). It no longer reads its file under `%APPDATA%` then, and the folder inside has no fixed name.
 */
function claudeDataMoved({ home, platform, env }: InstallEnvironment): boolean {
  return platform === "win32" && existsSync(join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Claude-Data"));
}

/** A host is taken as installed when its config file or its own config folder exists. */
export function detectHosts(environment: InstallEnvironment): Host[] {
  const files = userFiles(environment);
  return HOSTS.filter((host) => {
    // Claude Code's file sits directly in the home directory, so its folder says nothing; ~/.claude is its own.
    if (host === "claude-code") return existsSync(files[host][0] as string) || existsSync(join(environment.home, ".claude"));
    if (host === "claude-desktop" && claudeDataMoved(environment)) return true;
    if (host === "windsurf" && existsSync(devinData(environment))) return true;
    return files[host].some((file) => existsSync(file) || existsSync(dirname(file)));
  });
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function indentOf(text: string): string | number {
  const match = /^\{\r?\n([ \t]+)"/u.exec(text);
  return match?.[1] ?? 2;
}

/** The file with `change` applied, or undefined when it is not a JSON object this code may rewrite. */
function editJson(text: string | undefined, change: (root: Json) => void): string | undefined {
  let root: unknown = {};
  if (text !== undefined && text.trim() !== "") {
    try {
      root = JSON.parse(text);
    } catch {
      return undefined;
    }
  }
  if (!isObject(root)) return undefined;
  change(root);
  return `${JSON.stringify(root, null, text === undefined ? 2 : indentOf(text))}\n`;
}

function setEntry(root: Json, section: string, name: string, entry: unknown): void {
  const existing = root[section];
  const servers: Json = isObject(existing) ? existing : {};
  if (!sameJson(servers[name], entry)) servers[name] = entry;
  root[section] = servers;
}

/**
 * A table header without its spaces, its comment and the quotes around a plain name: `[mcp_servers."x"] # note` is
 * `[mcp_servers.x]`. `[mcp_servers."x.y"]` keeps its quotes: that is a server named `x.y`, not a sub-table of `x`.
 */
function bareHeader(line: string): string {
  if (!/^\s*\[[^\]]*\]\s*(?:#.*)?$/u.test(line)) return line.trim();
  return line.slice(0, line.indexOf("]") + 1).replace(/(["'])([\w-]+)\1/gu, "$2").replace(/\s/gu, "");
}

/**
 * `config.toml` with the `[mcp_servers.<name>]` table set to `table`. Edited as text: the table's lines (and those
 * of its sub-tables) are replaced where they stand, or the table is added at the end; nothing else is re-written, so
 * comments and formatting stay.
 */
export function editToml(text: string | undefined, name: string, table: string): string {
  const header = `[mcp_servers.${name}]`;
  const lines = (text ?? "").split("\n");
  const isHeader = (line: string) => /^\s*\[/u.test(line);
  const own = (line: string) => {
    const bare = bareHeader(line);
    return bare === header || bare.startsWith(`[mcp_servers.${name}.`);
  };
  const start = lines.findIndex((line) => bareHeader(line) === header);
  if (start < 0) {
    let body = text ?? "";
    while (body.endsWith("\n")) body = body.slice(0, -1);
    return body === "" ? table : `${body}\n\n${table}`;
  }
  let end = start + 1;
  while (end < lines.length && (!isHeader(lines[end] ?? "") || own(lines[end] ?? ""))) end += 1;
  // Blank lines and comments before the next table belong to that table, not to the one being replaced.
  let kept = end;
  while (kept > start + 1 && /^\s*(?:#.*)?$/u.test(lines[kept - 1] ?? "")) kept -= 1;
  const after = lines.slice(kept);
  const next = [...lines.slice(0, start), ...table.replace(/\n$/u, "").split("\n"), ...after];
  const out = next.join("\n");
  return out.endsWith("\n") ? out : `${out}\n`;
}

/**
 * `config.toml` without the `oauth_resource` line that versions 0.11.5 to 0.11.8 wrote for sign-in, or undefined when
 * the table needs more than that: another address, or a key to take out. The person's own settings in the table stay.
 */
function withoutOauthResource(text: string, name: string, url: string): string | undefined {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => bareHeader(line) === `[mcp_servers.${name}]`);
  const after = lines.findIndex((line, index) => index > start && /^\s*\[/u.test(line));
  const end = after < 0 ? lines.length : after;
  const table = lines.slice(start + 1, end);
  const sameUrl = table.some((line) => /^\s*url\s*=\s*"([^"\\]*)"\s*(?:#.*)?$/u.exec(line)?.[1] === url);
  const keyed =
    table.some((line) => /^\s*(?:bearer_token_env_var|http_headers|env_http_headers)\s*=/u.test(line)) ||
    lines.some((line) => /^\[mcp_servers\.(.+)\.(?:env_)?http_headers\]$/u.exec(bareHeader(line))?.[1] === name);
  if (start < 0 || !sameUrl || keyed) return undefined;
  return [...lines.slice(0, start + 1), ...table.filter((line) => !/^\s*oauth_resource\s*=/u.test(line)), ...lines.slice(end)].join("\n");
}

/** The comment lines around the block the installer owns in a dsh patch file. */
export function cordisMarkers(name: string): { begin: string; end: string } {
  return { begin: `# >>> ${name}: Mirabase MCP server (written by the Mirabase installer, which replaces this block)`, end: `# <<< ${name}` };
}

/**
 * A dsh patch file (`cordis.patch.yml`: a YAML list of patches) with the installer's block set to `insert`, or
 * undefined when it cannot be done safely as text. Edited as text, like `config.toml`: the block between the two
 * marker comments is replaced where it stands, or added at the end; the rest of the file, comments included, is kept.
 * Left alone: a file that is not a block list starting at the first column, a block whose end marker is missing, and
 * an entry with this id outside the block (one added by hand: a second would be a duplicate).
 */
export function editCordisPatch(text: string | undefined, name: string, insert: string): string | undefined {
  const { begin, end } = cordisMarkers(name);
  const block = `${begin}\n${insert.replace(/\n$/u, "")}\n${end}`;
  const lines = (text ?? "").split("\n");
  const start = lines.findIndex((line) => line.trimEnd() === begin);
  const stop = start < 0 ? -1 : lines.findIndex((line, index) => index > start && line.trimEnd() === end);
  if (start >= 0 && stop < 0) return undefined;
  const outside = start < 0 ? lines : [...lines.slice(0, start), ...lines.slice(stop + 1)];
  // The id is read with a fixed pattern and compared as a string, so no character of the name acts as a pattern.
  if (outside.some((line) => /^\s*(?:-\s+)?id:\s*["']?([^"'\s#]+)["']?\s*(?:#.*)?$/u.exec(line)?.[1] === name)) return undefined;
  const content = outside.filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
  if (content.length > 0 && !/^-(\s|$)/u.test(content[0] as string)) return undefined;
  if (start >= 0) {
    const out = [...lines.slice(0, start), block, ...lines.slice(stop + 1)].join("\n");
    return out.endsWith("\n") ? out : `${out}\n`;
  }
  let body = text ?? "";
  while (body.endsWith("\n")) body = body.slice(0, -1);
  return body.trim() === "" ? `${block}\n` : `${body}\n\n${block}\n`;
}

function read(file: string): string | undefined {
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

/**
 * The backup is readable by its owner only, since the text it keeps may hold a key. `secret`: the new text holds one, so
 * the file becomes private too.
 */
function write(file: string, text: string, before: string | undefined, secret = false): void {
  mkdirSync(dirname(file), { recursive: true });
  const backup = `${file}.mirabase-backup`;
  if (before !== undefined) {
    copyFileSync(file, backup);
    chmodSync(backup, statSync(backup).mode & 0o600);
  }
  // Written beside the file and moved into place, so a host reading it never sees half a file.
  const temporary = `${file}.mirabase-${String(process.pid)}.tmp`;
  const mode = before === undefined ? 0o600 : statSync(file).mode & (secret ? 0o600 : 0o777);
  writeFileSync(temporary, text, { mode });
  renameSync(temporary, file);
}

/** What a step says beyond its status: a note, the sign-in hint, whether an entry was there and what happens to it. */
interface Extra {
  readonly note?: string | undefined;
  readonly next?: string | undefined;
  readonly existing?: boolean | undefined;
  readonly change?: string | undefined;
  readonly holdsKey?: boolean | undefined;
  readonly login?: readonly string[] | undefined;
}

function extra({ note, next, existing, change, holdsKey, login }: Extra = {}): Partial<InstallStep> {
  return {
    ...(note === undefined ? {} : { note }),
    ...(existing === true ? { existing: true as const } : {}),
    ...(change === undefined ? {} : { change }),
    ...(holdsKey === true ? { holdsKey: true as const } : {}),
    ...(next === undefined ? {} : { next }),
    ...(login === undefined ? {} : { login }),
  };
}

const KEPT = "An entry with this name is already there; it was kept as it is.";
const notOurs = (name: string) =>
  `This file already has a ${name} entry that does not look like one written here, so it was left as it is. Replace it with the entry below, or add the entry below under another name.`;

function apply(host: Host, file: string, next: string | undefined, snippet: string, options: InstallOptions, more: Extra = {}): InstallStep {
  const before = read(file);
  if (next === undefined) {
    return { host, status: "manual", file, snippet, ...extra({ ...more, note: "This file is not plain JSON (comments or a syntax error), so it was left as it is. Add the entry manually." }) };
  }
  if (before === next) return { host, status: "unchanged", file, ...extra({ ...more, existing: false, change: undefined }) };
  if (more.existing === true && options.existing === "keep") return { host, status: "skipped", file, note: KEPT, existing: true };
  if (options.dryRun === true) return { host, status: "would-write", file, ...extra(more) };
  write(file, next, before, options.key !== undefined);
  return { host, status: "written", file, ...extra(more) };
}

/** The current entry `name` in `section` of a JSON file, or undefined. */
function currentEntry(text: string | undefined, section: string, name: string): unknown {
  if (text === undefined) return undefined;
  try {
    const root: unknown = JSON.parse(text);
    const servers = isObject(root) ? root[section] : undefined;
    return isObject(servers) ? servers[name] : undefined;
  } catch {
    return undefined;
  }
}

function jsonStep(
  host: Host,
  file: string,
  section: string,
  entry: unknown,
  options: InstallOptions,
  more: Extra & { readonly shown?: unknown } = {},
): InstallStep {
  const name = options.name ?? "mirabase";
  const text = read(file);
  const current = currentEntry(text, section, name);
  const next = editJson(text, (root) => setEntry(root, section, name, entry));
  // The snippet is shown to the person: it never carries the key itself.
  const snippet = JSON.stringify({ [section]: { [name]: more.shown ?? entry } }, null, 2);
  return apply(host, file, next, snippet, options, { ...more, existing: current !== undefined && !sameJson(current, entry) });
}

interface Keyed {
  headers?: { Authorization: string };
}

/** The header value to write: the key itself when the person chose that, otherwise the host's reference to the variable. */
function withKey<T extends Keyed>(entry: T, options: InstallOptions): T {
  if (options.key === undefined || entry.headers === undefined) return entry;
  return { ...entry, headers: { ...entry.headers, Authorization: `Bearer ${options.key}` } };
}

/** The `Authorization` value of an entry that holds the key itself and names no variable. */
function writtenKey(entry: unknown): string | undefined {
  const headers = isObject(entry) ? entry.headers : undefined;
  const value = isObject(headers) ? headers.Authorization : undefined;
  return typeof value === "string" && /^Bearer\s+[^\s$]+$/iu.test(value) ? value : undefined;
}

/** Takes out the prompt for the key that earlier versions declared in VS Code's file, unless a server still uses it. */
function dropKeyInput(root: Json): void {
  if (!Array.isArray(root.inputs) || JSON.stringify(root.servers ?? {}).includes(`\${input:${VSCODE_KEY_INPUT.id}}`)) return;
  const inputs = (root.inputs as unknown[]).filter((item) => !(isObject(item) && item.id === VSCODE_KEY_INPUT.id));
  if (inputs.length === root.inputs.length) return;
  if (inputs.length > 0) root.inputs = inputs;
  else delete root.inputs;
}

/**
 * VS Code's default agent reads `file` itself and fills in `${NAME}` there; `reads` says who else does. The editor's own
 * file (`editor`) is the older agent's. From there the default agent gets no entry that asks for its key, from the
 * user's one none that names a variable, and VS Code says of the others that they need an update to keep working. So an
 * entry that an earlier version of this installer wrote into `editor` is taken out: the older agent reads both files and
 * would list the server twice.
 */
function vscodeSteps(file: string, editor: string, options: InstallOptions, reads: string): InstallStep[] {
  const name = options.name ?? "mirabase";
  const oauth = options.auth === "oauth";
  const before = read(editor);
  const left = currentEntry(before, "servers", name);
  if (left !== undefined && options.existing === "keep") {
    const text = JSON.stringify(left);
    const loaded = !text.includes("${input:") && (options.project === true || !text.includes("${"));
    return [{ host: "vscode", status: "skipped", file: editor, note: loaded ? KEPT : `${KEPT} VS Code's default agent does not load it.`, existing: true }];
  }
  const entry = vscodeConfig(options).mcpServers[name] as Keyed;
  const step = jsonStep("vscode", file, "mcpServers", withKey(entry, options), options, {
    shown: entry,
    note: oauth || options.key !== undefined ? reads : `${reads} ${vscodeVariable(options)}`,
    ...(oauth ? { next: SIGN_IN.vscode(name) } : {}),
  });
  // Without the new entry in place, the old one stays.
  if (before === undefined || step.status === "manual" || step.status === "skipped") return [step];
  if (left === undefined) {
    // A file with comments cannot be edited here; if it names the server, the person takes that entry out.
    if (editJson(before, () => {}) !== undefined || !before.includes(JSON.stringify(name))) return [step];
    return [step, { host: "vscode", status: "manual", file: editor, note: `This file is not plain JSON (comments or a syntax error), so it was left as it is. If it has a ${name} entry, delete it: VS Code uses the one in ${file}.` }];
  }
  const next = editJson(before, (root) => {
    delete (root.servers as Json)[name];
    dropKeyInput(root);
  });
  const backup = writtenKey(left) === undefined ? "" : ` The backup, ${editor}.mirabase-backup, still has the key that was in it.`;
  return [
    step,
    apply("vscode", editor, next, "", { ...options, key: undefined }, {
      note: `The ${name} entry here is removed: VS Code uses the one in ${file}.${backup}`,
      change: `removes the ${name} entry`,
      // One question per host about replacing: the step above asks it when its own file has an entry.
      existing: step.existing !== true,
    }),
  ];
}

/** Where each host signs in once its entry is there. */
const SIGN_IN = {
  "claude-code": (name: string) => `Start Claude Code, run /mcp, select ${name}, then select Authenticate.`,
  codex: (name: string) => `Run codex mcp login ${name} to sign in (Codex 0.136 or newer).`,
  cursor: (name: string) =>
    `In Cursor, open Customize in the sidebar, select MCPs, then Sign In next to ${name}. Before Cursor 3.9: Settings, Tools & MCP, Connect.`,
  windsurf: (name: string) =>
    `In Devin Desktop, open Customize in the Agents window, select MCPs, then This computer, and select Authenticate next to ${name}. In an older Windsurf, do it in Cascade's list of MCP servers.`,
  vscode: (name: string) =>
    `In VS Code, run Chat: Open Customizations, select MCP Servers, open the menu next to ${name} and select Authenticate.`,
} as const;

/** What the browser shows once a host starts the sign-in. */
export const CONSENT_NOTE =
  "Each sign-in opens the Mirabase console in the browser: choose the Spaces and permissions for that agent, then approve.";

const DESKTOP_NOTE =
  "Claude Desktop does not read your shell's environment: open the file and replace the placeholder in AUTH_HEADER with your key, then restart Claude Desktop.";

const DESKTOP_MOVED_NOTE =
  "On Windows, Claude Desktop now keeps its file in a folder this installer cannot name. In Claude Desktop, choose Edit config in Settings, Developer (newer versions: Settings, Desktop app, Extensions) to find it. Quit Claude Desktop, add this entry, replace the placeholder in AUTH_HEADER with your key, and open it again.";

function desktopStep(file: string, options: InstallOptions, moved: boolean): InstallStep {
  const name = options.name ?? "mirabase";
  if (options.auth === "oauth") {
    // Its config file starts local programs only: sign-in goes through a custom connector, set up in the app and
    // shared with claude.ai.
    const { url } = connectorSteps(options);
    const there = currentEntry(read(file), "mcpServers", name) !== undefined;
    return {
      host: "claude-desktop",
      status: "manual",
      note: there
        ? `Claude Desktop signs in through a custom connector, not its config file. Once the connector works, remove the ${name} entry from ${file}, or the tools are listed twice.`
        : "Claude Desktop signs in through a custom connector, not its config file.",
      next: `Open https://claude.ai/customize/connectors, select Add, then Add custom connector. Enter the URL ${url}, select Continue, then Add, then Connect.`,
    };
  }
  const entry = claudeDesktopConfig(options).mcpServers[name] as { env: { AUTH_HEADER: string } } & Json;
  if (moved) return { host: "claude-desktop", status: "manual", note: DESKTOP_MOVED_NOTE, snippet: JSON.stringify({ mcpServers: { [name]: entry } }, null, 2) };
  // A key the person already put in is theirs: it is kept, and the rest of the entry is brought up to date.
  const before = read(file);
  let kept: string | undefined;
  const current = currentEntry(before, "mcpServers", name);
  const env = isObject(current) ? current.env : undefined;
  const header = isObject(env) ? env.AUTH_HEADER : undefined;
  if (typeof header === "string" && header !== entry.env.AUTH_HEADER) kept = header;
  const value = options.key === undefined ? kept : `Bearer ${options.key}`;
  const merged = value === undefined ? entry : { ...entry, env: { ...entry.env, AUTH_HEADER: value } };
  return jsonStep("claude-desktop", file, "mcpServers", merged, options, {
    shown: entry,
    ...(value === undefined ? { note: DESKTOP_NOTE } : { note: "Restart Claude Desktop so it reads the new configuration." }),
  });
}

function codexStep(file: string, options: InstallOptions): InstallStep {
  const name = options.name ?? "mirabase";
  const shown = codexConfigToml(options);
  const oauth = options.auth === "oauth";
  const more: Extra = oauth ? { next: SIGN_IN.codex(name), login: codexLoginArgs(options) } : {};
  if (!/^[A-Za-z0-9_-]+$/u.test(name)) {
    return { host: "codex", status: "manual", file, snippet: shown, ...extra({ ...more, note: "Add this table to the file manually: the name needs quoting." }) };
  }
  // With the key itself, Codex sends it as a static header instead of reading a variable.
  const table =
    options.key === undefined || oauth
      ? shown
      : `[mcp_servers.${name}]\nurl = ${JSON.stringify(mcpUrl(options))}\nhttp_headers = { Authorization = ${JSON.stringify(`Bearer ${options.key}`)} }\n`;
  const text = read(file);
  const there = text !== undefined && text.split("\n").some((line) => bareHeader(line) === `[mcp_servers.${name}]`);
  const repaired = oauth && there ? withoutOauthResource(text, name, mcpUrl(options)) : undefined;
  const next = repaired ?? editToml(text, name, table);
  const change = repaired === undefined ? undefined : "removes its oauth_resource line, which makes the sign-in fail";
  const step = apply("codex", file, next, shown, options, { ...more, existing: there && next !== text, change });
  return step.status === "skipped" && change !== undefined ? { ...step, note: `${KEPT} Its oauth_resource line makes the sign-in fail.` } : step;
}

const DSH_NOTE = "dsh reads the key from the environment it starts in (or $DSH_HOME/.env). Every profile picks the server up when it next starts.";

function deepseekHarnessStep(file: string, options: InstallOptions): InstallStep {
  if (options.auth === "oauth") {
    return { host: "deepseek-harness", status: "skipped", note: `${keyOnlyNote(["deepseek-harness"])} Run again with --auth key --host deepseek-harness.` };
  }
  const name = deepseekHarnessName(options.name);
  const shown = deepseekHarnessInsert(options);
  const insert =
    options.key === undefined
      ? shown
      : shown.replace(/^( {10}Authorization: ).*$/mu, (_, start: string) => `${start}${JSON.stringify(`Bearer ${options.key ?? ""}`)}`);
  const text = read(file);
  const next = editCordisPatch(text, name, insert);
  if (next === undefined) {
    return {
      host: "deepseek-harness",
      status: "manual",
      file,
      snippet: shown,
      note: `This file is not a YAML list of patches this installer can extend, or it already has a ${name} entry it did not write, so it was left as it is. Add this item to it by hand.`,
    };
  }
  const there = text !== undefined && text.split("\n").some((line) => line.trimEnd() === cordisMarkers(name).begin);
  return apply("deepseek-harness", file, next, shown, options, { note: options.key === undefined ? DSH_NOTE : undefined, existing: there && next !== text });
}

/**
 * Claude Code keeps its user-level servers in a state file it rewrites itself (`~/.claude.json`), so that file is only
 * read, to see whether an entry is there; the step is the `claude mcp add` command. An entry that differs is removed
 * first, because `claude mcp add` refuses a name that is taken.
 */
function claudeCodeUserStep(file: string, options: InstallOptions): InstallStep {
  const name = options.name ?? "mirabase";
  const oauth = options.auth === "oauth";
  const current = currentEntry(read(file), "mcpServers", name);
  const headers = isObject(current) && isObject(current.headers) ? current.headers : {};
  const keyed = Object.keys(headers).some((header) => header.toLowerCase() === "authorization");
  // With a key the file holds the key itself, which cannot be compared: an entry that is there is offered for
  // replacement, so a new key can take the place of the old one.
  const same = oauth && isObject(current) && current.url === mcpUrl(options) && !keyed;
  const more: Extra = oauth ? { next: SIGN_IN["claude-code"](name) } : {};
  if (same) return { host: "claude-code", status: "unchanged", file, ...extra(more) };
  if (current !== undefined && options.existing === "keep") return { host: "claude-code", status: "skipped", file, note: KEPT, existing: true };
  const add = claudeCodeArgs({ ...options, scope: "user" });
  const remove = ["claude", "mcp", "remove", "--scope", "user", name];
  const commands = current === undefined ? [add] : [remove, add];
  const snippet = [...(current === undefined ? [] : [remove.join(" ")]), claudeCodeCommand({ ...options, scope: "user" })].join("\n");
  const note = oauth
    ? "Run this once, or use --project to write .mcp.json here."
    : "Run this once (your shell fills in the key, which Claude Code keeps in ~/.claude.json), or use --project to write .mcp.json here.";
  return { host: "claude-code", status: "manual", snippet, commands, ...extra({ ...more, note, existing: current !== undefined }) };
}

/** The variable the entries of these hosts name, for a sentence: Cursor's is a copy unless the person chose a name. */
export function namedVariable(hosts: readonly Host[], { keyEnv }: McpLinkOptions): string {
  if (keyEnv !== undefined || !hosts.includes("cursor")) return keyEnv ?? DEFAULT_KEY_ENV;
  const others = hosts.some((host) => host !== "cursor" && host !== "claude-desktop");
  return others ? `${DEFAULT_KEY_ENV}, or its copy ${CURSOR_KEY_ENV} for Cursor` : `${CURSOR_KEY_ENV}, a copy of ${DEFAULT_KEY_ENV}`;
}

/** The endings of the variable names that Cursor does not pass on, in any case. */
const CURSOR_HIDDEN = /_(?:TOKEN|KEY|SECRET)$/iu;

/** The name for a copy of this variable that Cursor passes on. */
function cursorCopy(variable: string): string {
  return variable === DEFAULT_KEY_ENV ? CURSOR_KEY_ENV : variable.replace(CURSOR_HIDDEN, "_AUTH");
}

/** Why Cursor does not see this variable, or undefined when it passes it on. */
function cursorHides(variable: string): string | undefined {
  const ending = CURSOR_HIDDEN.exec(variable)?.[0];
  if (ending === undefined) return undefined;
  return `Cursor's Agents Window on macOS and Linux does not pass ${variable} to MCP servers, because the name ends in ${ending}: the server then answers 401. A fix is announced for Cursor 3.37: https://forum.cursor.com/t/179948/9`;
}

/**
 * What the person sets so that Cursor finds the key, when its entry names `named`: the copy of a variable that Cursor
 * does not pass on, or such a variable itself, because the person chose it. Undefined when Cursor passes it on.
 */
export function cursorKeyNote({ keyEnv }: McpLinkOptions, named = keyEnv ?? CURSOR_KEY_ENV): string | undefined {
  const from = keyEnv ?? DEFAULT_KEY_ENV;
  const hidden = cursorHides(from);
  if (hidden === undefined) return undefined;
  const copy = cursorCopy(from);
  const add = `this line to your shell profile, below the line that sets ${from} (on Windows, set ${copy} as a user variable with the same value)`;
  const line = `  export ${copy}="$${from}"`;
  if (named === from) return `${hidden}\nUntil then, add ${add}:\n${line}\nThen open a new shell and run this again with --hosts cursor --key-env ${copy}.`;
  return `Cursor reads the key from ${copy}. Add ${add}:\n${line}\nThen quit Cursor and open it again. Opened from the Dock or a menu, it does not see a variable that is set only in this shell.\n${hidden}`;
}

/** The variable that an entry of Cursor's names, when that is all its `Authorization` header holds. */
function cursorVariable(entry: unknown): string | undefined {
  const headers = isObject(entry) ? entry.headers : undefined;
  const value = isObject(headers) ? headers.Authorization : undefined;
  return typeof value === "string" ? /^Bearer \$\{env:(\w+)\}$/u.exec(value)?.[1] : undefined;
}

/** Whether an entry looks like one written here: `url` is this address, or ends as every address built here does. */
function looksOurs(entry: unknown, address: string): boolean {
  const url = isObject(entry) ? entry.url : undefined;
  return typeof url === "string" && (url === address || /\/mcp(?:\/(?:lean|full))?\/?$/u.test(url));
}

/**
 * Cursor's entry. When the one that is there is for the same address and names a variable, only that name changes and
 * the person's settings in it stay: earlier versions named `MIRABASE_API_KEY`, which Cursor does not pass on. An entry
 * that does not look like one written here, such as one that starts a command, may be somebody else's and stays as it is.
 */
function cursorStep(file: string, options: InstallOptions, about?: string): InstallStep {
  const name = options.name ?? "mirabase";
  const oauth = options.auth === "oauth";
  const current = currentEntry(read(file), "mcpServers", name);
  const named = cursorVariable(current);
  // A name the person chose is written as it is, unless the entry already names its copy, as `cursorKeyNote` asks.
  const from = options.keyEnv ?? DEFAULT_KEY_ENV;
  const copy = cursorCopy(from);
  const keyEnv = options.keyEnv === undefined || named === copy ? copy : from;
  const shown = cursorServer({ ...options, keyEnv });
  const same = named !== undefined && !oauth && options.key === undefined && isObject(current) && current.url === shown.url;
  const entry = same ? { ...current, headers: { ...(current.headers as Json), ...shown.headers } } : withKey(shown, options);
  const theirs = current !== undefined && options.existing !== "keep" && !looksOurs(current, shown.url);
  const next = oauth ? { next: SIGN_IN.cursor(name) } : {};
  const step: InstallStep = theirs
    ? { host: "cursor", status: "manual", file, snippet: JSON.stringify({ mcpServers: { [name]: shown } }, null, 2), note: notOurs(name), ...next }
    : jsonStep("cursor", file, "mcpServers", entry, options, {
        shown,
        note: about,
        ...(same && named !== keyEnv ? { change: `names ${keyEnv} in place of ${named}` } : {}),
        ...next,
      });
  // The snippet for a file that is left alone names the variable, also when the key itself was to be written.
  const reads = !oauth && (options.key === undefined || step.status === "manual");
  const hint = step.status === "skipped" ? named && cursorHides(named) : reads ? cursorKeyNote(options, keyEnv) : undefined;
  return hint === undefined ? step : { ...step, note: step.note === undefined ? hint : `${step.note}\n${hint}` };
}

/** When VS Code sees a variable: on macOS and Linux it asks the login shell once, when it starts. */
function vscodeVariable({ keyEnv = DEFAULT_KEY_ENV }: InstallOptions): string {
  return `It takes ${keyEnv} from your login shell when it starts (on Windows, from your user variables): set it there, then quit VS Code and open it again.`;
}

/** With sign-in, where to sign in. With a variable, what to do if the app does not fill it in: its docs do not say. */
function devinHints(options: InstallOptions): Extra {
  if (options.auth === "oauth") return { next: SIGN_IN.windsurf(options.name ?? "mirabase") };
  if (options.key !== undefined) return {};
  const keyEnv = options.keyEnv ?? DEFAULT_KEY_ENV;
  const instead =
    options.project === true
      ? "add the server to your own configuration instead (without --project)"
      : `write the key itself in place of \${env:${keyEnv}} and keep this file readable only by you`;
  return { note: `If the server answers 401, start Devin Desktop from a shell where ${keyEnv} is set. If that does not help, ${instead}.` };
}

/** One of Devin Desktop's user files. A key for this server that the person put in, as `devinHints` says, is kept. */
function devinStep(file: string, entry: Keyed, options: InstallOptions): InstallStep {
  const current = currentEntry(read(file), "mcpServers", options.name ?? "mirabase");
  const server = new URL("/", mcpUrl(options)).href;
  const sameServer = isObject(current) && [current.url, current.serverUrl].some((url) => typeof url === "string" && url.startsWith(server));
  const kept = entry.headers === undefined || options.key !== undefined || !sameServer ? undefined : writtenKey(current);
  if (kept === undefined) return jsonStep("windsurf", file, "mcpServers", withKey(entry, options), options, { shown: entry, ...devinHints(options) });
  return jsonStep("windsurf", file, "mcpServers", { ...entry, headers: { Authorization: kept } }, options, {
    shown: entry,
    note: "The key in this file is kept. Restart Devin Desktop so it reads the new configuration.",
    holdsKey: true,
  });
}

function userSteps(host: Host, environment: InstallEnvironment, options: InstallOptions): InstallStep[] {
  const files = userFiles(environment)[host];
  const first = files[0] as string;
  const name = options.name ?? "mirabase";
  switch (host) {
    case "claude-code":
      return [claudeCodeUserStep(first, options)];
    case "codex":
      return [codexStep(first, options)];
    case "cursor":
      return [cursorStep(first, options)];
    case "windsurf": {
      // Every location that is there is written; with none, the first. An older Windsurf alone gets no folder of Devin
      // Desktop's: on Windows that is the app's data folder, and with one there the app does not offer to copy the
      // person's settings from Windsurf.
      const here = existsSync(devinData(environment));
      const present = files.filter((file) => existsSync(file) || existsSync(dirname(file)) || (here && file === first));
      return (present.length > 0 ? present : [first]).map((file) => devinStep(file, file === first ? devinServer(options) : windsurfServer(options), options));
    }
    case "vscode":
      return vscodeSteps(copilotFile(environment), first, options, "VS Code 1.142 or newer reads this file, and so does GitHub Copilot CLI.");
    case "claude-desktop":
      return [desktopStep(first, options, claudeDataMoved(environment))];
    case "deepseek-harness":
      return [deepseekHarnessStep(first, options)];
    default:
      return [{ host, status: "skipped", note: `No user-level config is known for ${name}.` }];
  }
}

function projectSteps(host: Host, environment: InstallEnvironment, options: InstallOptions): InstallStep[] {
  const { cwd } = environment;
  const name = options.name ?? "mirabase";
  const next = (sign: string) => (options.auth === "oauth" ? { next: sign } : {});
  switch (host) {
    case "claude-code":
      return [
        jsonStep(host, join(cwd, ".mcp.json"), "mcpServers", claudeCodeProjectConfig(options).mcpServers[name], options, {
          ...next(SIGN_IN["claude-code"](name)),
          note: "Claude Code uses a repository's server only after you start claude in this folder, trust it and approve the server.",
        }),
      ];
    case "codex":
      return [{ ...codexStep(join(cwd, ".codex", "config.toml"), options), note: "Codex reads a project's .codex/config.toml only in a project you have marked as trusted." }];
    case "cursor":
      return [cursorStep(join(cwd, ".cursor", "mcp.json"), options, "Cursor keeps a repository's server off until you select Enable.")];
    case "windsurf":
      return [jsonStep(host, join(cwd, ".devin", "mcp_config.json"), "mcpServers", devinServer(options), options, devinHints(options))];
    case "vscode":
      return vscodeSteps(join(cwd, ".mcp.json"), join(cwd, ".vscode", "mcp.json"), options, "VS Code 1.142 or newer reads this file, and so does Claude Code.");
    default:
      return [{ host, status: "skipped", note: `${NAMES[host]} has no project-level MCP file.` }];
  }
}

/** Plans (and, unless `dryRun`, makes) the changes. Throws only for options that make no sense, never half-way. */
export function install(environment: InstallEnvironment, options: InstallOptions = {}): InstallStep[] {
  // Checked before anything is written.
  codexConfigToml(options);
  if (options.key !== undefined) {
    if (options.auth === "oauth") throw new Error("A key is not used with sign-in (auth oauth).");
    if (options.project === true) throw new Error("The key is not written into project files, which are often shared. Use the variable instead.");
    // Printable ASCII without spaces: what keys are made of, and safe in JSON, TOML and YAML strings as they are.
    if (!/^[\x21-\x7e]{8,512}$/u.test(options.key)) throw new Error("This does not look like an API key.");
  }
  for (const host of options.hosts ?? []) {
    if (!HOSTS.includes(host)) throw new Error(`Unknown host: ${String(host)}. Known: ${HOSTS.join(", ")}.`);
  }
  const hosts = options.hosts ?? detectHosts(environment);
  const steps = options.project === true ? projectSteps : userSteps;
  return hosts.flatMap((host) => steps(host, environment, options));
}
