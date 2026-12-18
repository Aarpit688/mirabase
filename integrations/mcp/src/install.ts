/**
 * Connects the agent hosts found on this machine to the Mirabase MCP server by editing their own config files.
 *
 * What it does and does not do:
 * - It reads and writes files under the home directory (or, with `project`, the current directory). It makes no
 *   network request and starts no other program: a host whose own CLI keeps its config (Claude Code) gets the
 *   command to run, as text and as an argument list a caller may run after asking.
 * - Two ways to sign in. With `auth: "oauth"` each entry is the address alone and the host signs in through the
 *   browser; `next` on each step says where. With a key (the default) no key is written anywhere: each entry names
 *   the `MIRABASE_API_KEY` environment variable, VS Code asks for the key once, and Claude Desktop gets a placeholder
 *   to replace by hand. Only with `key` set is the key itself written into the files (never into project files and
 *   never into a reported snippet).
 * - Only the `mirabase` entry is touched. Everything else in a file is kept; a file that is changed is first copied
 *   to `<file>.mirabase-backup`. A file this code cannot read as plain JSON (comments, a syntax error) is left alone
 *   and the snippet to add by hand is reported instead. An entry of that name that is already there is replaced, or
 *   kept with `existing: "keep"`; `existing` on a step says there was one.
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
  cursorServer,
  DEEPSEEK_HARNESS_PATCH_FILE,
  deepseekHarnessInsert,
  deepseekHarnessName,
  HOSTS,
  type Host,
  type McpLinkOptions,
  mcpUrl,
  vscodeWorkspaceConfig,
  windsurfServer,
} from "./index.js";

export interface InstallEnvironment {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** Only `APPDATA`, `XDG_CONFIG_HOME`, `CODEX_HOME` and `DSH_HOME` are read. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Where project files go. */
  readonly cwd: string;
}

export interface InstallOptions extends McpLinkOptions {
  /** Limit to these hosts. Default: every host found. */
  readonly hosts?: readonly Host[] | undefined;
  /** Write project files (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.codex/config.toml`) in `cwd`. */
  readonly project?: boolean | undefined;
  /** Report what would change and write nothing. */
  readonly dryRun?: boolean | undefined;
  /**
   * With a key: the key itself, written into each host's file in place of the variable (VS Code still asks for it and
   * keeps it as a secret). Plain text in those files, so only on the person's explicit choice. Never in project files,
   * never in a step's snippet.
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
  windsurf: "Windsurf",
  vscode: "VS Code",
  "claude-desktop": "Claude Desktop",
  "deepseek-harness": "DeepSeek Harness",
};

export function hostName(host: Host): string {
  return NAMES[host];
}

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
  // Windsurf reads a build-specific file under ~/.codeium and, in current builds, a shared one under the config home.
  const shared = platform === "win32" ? join(config, "devin") : join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "devin");
  return {
    "claude-code": [join(home, ".claude.json")],
    codex: [join(env.CODEX_HOME ?? join(home, ".codex"), "config.toml")],
    cursor: [join(home, ".cursor", "mcp.json")],
    windsurf: [join(home, ".codeium", "windsurf", "mcp_config.json"), join(shared, "mcp_config.json")],
    vscode: [join(config, "Code", "User", "mcp.json")],
    "claude-desktop": [join(config, "Claude", "claude_desktop_config.json")],
    // The home patch layer, read by every dsh profile.
    "deepseek-harness": [join(env.DSH_HOME ?? join(home, ".dsh"), DEEPSEEK_HARNESS_PATCH_FILE)],
  };
}

/** A host is taken as installed when its config file or its own config folder exists. */
export function detectHosts(environment: InstallEnvironment): Host[] {
  const files = userFiles(environment);
  return HOSTS.filter((host) => {
    // Claude Code's file sits directly in the home directory, so its folder says nothing; ~/.claude is its own.
    if (host === "claude-code") return existsSync(files[host][0] as string) || existsSync(join(environment.home, ".claude"));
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
 * `config.toml` with the `[mcp_servers.<name>]` table set to `table`. Edited as text: the table's lines (and those
 * of its sub-tables) are replaced where they stand, or the table is added at the end; nothing else is re-written, so
 * comments and formatting stay.
 */
export function editToml(text: string | undefined, name: string, table: string): string {
  const header = `[mcp_servers.${name}]`;
  const lines = (text ?? "").split("\n");
  const isHeader = (line: string) => /^\s*\[/u.test(line);
  const own = (line: string) => {
    const trimmed = line.trim();
    return trimmed === header || trimmed.startsWith(`[mcp_servers.${name}.`);
  };
  const start = lines.findIndex((line) => line.trim() === header);
  if (start < 0) {
    let body = text ?? "";
    while (body.endsWith("\n")) body = body.slice(0, -1);
    return body === "" ? table : `${body}\n\n${table}`;
  }
  let end = start + 1;
  while (end < lines.length && (!isHeader(lines[end] ?? "") || own(lines[end] ?? ""))) end += 1;
  // Blank lines before the next table belong to the layout, not to the table being replaced.
  let kept = end;
  while (kept > start + 1 && (lines[kept - 1] ?? "").trim() === "") kept -= 1;
  const after = lines.slice(kept);
  const next = [...lines.slice(0, start), ...table.replace(/\n$/u, "").split("\n"), ...after];
  const out = next.join("\n");
  return out.endsWith("\n") ? out : `${out}\n`;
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

/** `secret`: the text holds a key, so the file (and its backup, which may hold an older one) is readable by its owner only. */
function write(file: string, text: string, before: string | undefined, secret = false): void {
  mkdirSync(dirname(file), { recursive: true });
  const backup = `${file}.mirabase-backup`;
  if (before !== undefined) {
    copyFileSync(file, backup);
    if (secret) chmodSync(backup, statSync(backup).mode & 0o600);
  }
  // Written beside the file and moved into place, so a host reading it never sees half a file.
  const temporary = `${file}.mirabase-${String(process.pid)}.tmp`;
  const mode = before === undefined ? 0o600 : statSync(file).mode & (secret ? 0o600 : 0o777);
  writeFileSync(temporary, text, { mode });
  renameSync(temporary, file);
}

/** What a step says beyond its status: a note, the sign-in hint, whether an entry was there. */
interface Extra {
  readonly note?: string | undefined;
  readonly next?: string | undefined;
  readonly existing?: boolean | undefined;
  readonly login?: readonly string[] | undefined;
}

function extra({ note, next, existing, login }: Extra = {}): Partial<InstallStep> {
  return {
    ...(note === undefined ? {} : { note }),
    ...(existing === true ? { existing: true as const } : {}),
    ...(next === undefined ? {} : { next }),
    ...(login === undefined ? {} : { login }),
  };
}

const KEPT = "An entry with this name is already there; it was kept as it is.";

function apply(host: Host, file: string, next: string | undefined, snippet: string, options: InstallOptions, more: Extra = {}): InstallStep {
  const before = read(file);
  if (next === undefined) {
    return { host, status: "manual", file, snippet, ...extra({ ...more, note: "This file is not plain JSON (comments or a syntax error), so it was left as it is. Add the entry manually." }) };
  }
  if (before === next) return { host, status: "unchanged", file, ...extra({ ...more, existing: false }) };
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
  more: Extra & { readonly shown?: unknown; readonly edit?: (root: Json) => void } = {},
): InstallStep {
  const name = options.name ?? "mirabase";
  const text = read(file);
  const current = currentEntry(text, section, name);
  const next = editJson(text, (root) => {
    setEntry(root, section, name, entry);
    more.edit?.(root);
  });
  // The snippet is shown to the person: it never carries the key itself.
  const snippet = JSON.stringify({ [section]: { [name]: more.shown ?? entry } }, null, 2);
  return apply(host, file, next, snippet, options, { ...more, existing: current !== undefined && !sameJson(current, entry) });
}

/** The header value to write: the key itself when the person chose that, otherwise the host's reference to the variable. */
function withKey<T extends { headers?: { Authorization: string } }>(entry: T, options: InstallOptions): T {
  if (options.key === undefined || entry.headers === undefined) return entry;
  return { ...entry, headers: { ...entry.headers, Authorization: `Bearer ${options.key}` } };
}

function vscodeStep(file: string, options: InstallOptions): InstallStep {
  const config = vscodeWorkspaceConfig(options);
  const name = options.name ?? "mirabase";
  const input = config.inputs[0];
  const oauth = options.auth === "oauth";
  return jsonStep("vscode", file, "servers", config.servers[name], options, {
    ...(oauth ? { next: SIGN_IN.vscode(name) } : { note: "VS Code asks for the key the first time the server starts, and keeps it as a secret." }),
    edit: (root) => {
      if (input === undefined) return;
      const inputs = Array.isArray(root.inputs) ? (root.inputs as unknown[]) : [];
      if (!inputs.some((item) => isObject(item) && item.id === input.id)) inputs.push(input);
      root.inputs = inputs;
    },
  });
}

/** Where each host signs in once its entry is there. */
const SIGN_IN = {
  "claude-code": (name: string) => `Start Claude Code, run /mcp, select ${name}, then select Authenticate.`,
  codex: (name: string) => `Run codex mcp login ${name} to sign in.`,
  cursor: (name: string) => `In Cursor, open Settings, Tools & MCP, and select Connect next to ${name}.`,
  windsurf: (name: string) => `In Windsurf, open the MCP servers of Cascade and select Authenticate next to ${name}.`,
  vscode: (name: string) => `In VS Code, run MCP: List Servers, select ${name}, then Start Server, and allow the sign-in.`,
} as const;

/** What the browser shows once a host starts the sign-in. */
export const CONSENT_NOTE =
  "Each sign-in opens the Mirabase console in the browser: choose the Spaces and permissions for that agent, then approve.";

const DESKTOP_NOTE =
  "Claude Desktop does not read your shell's environment: open the file and replace the placeholder in AUTH_HEADER with your key, then restart Claude Desktop.";

function desktopStep(file: string, options: InstallOptions): InstallStep {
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
      next: `Open Customize, Connectors, select Add custom connector with the URL ${url}, then select Connect.`,
    };
  }
  const entry = claudeDesktopConfig(options).mcpServers[name] as { env: { AUTH_HEADER: string } } & Json;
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
  const next = editToml(text, name, table);
  const there = text !== undefined && text.split("\n").some((line) => line.trim() === `[mcp_servers.${name}]`);
  return apply("codex", file, next, shown, options, { ...more, existing: there && next !== text });
}

const DSH_NOTE = "dsh reads the key from the environment it starts in (or $DSH_HOME/.env). Every profile picks the server up when it next starts.";

function deepseekHarnessStep(file: string, options: InstallOptions): InstallStep {
  if (options.auth === "oauth") {
    return { host: "deepseek-harness", status: "skipped", note: "DeepSeek Harness connects with an API key only. Run again with --auth key --host deepseek-harness." };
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

function userSteps(host: Host, environment: InstallEnvironment, options: InstallOptions): InstallStep[] {
  const files = userFiles(environment)[host];
  const first = files[0] as string;
  const name = options.name ?? "mirabase";
  const oauth = options.auth === "oauth";
  switch (host) {
    case "claude-code":
      return [claudeCodeUserStep(first, options)];
    case "codex":
      return [codexStep(first, options)];
    case "cursor": {
      const entry = cursorServer(options);
      return [jsonStep(host, first, "mcpServers", withKey(entry, options), options, { shown: entry, ...(oauth ? { next: SIGN_IN.cursor(name) } : {}) })];
    }
    case "windsurf": {
      // Every location that exists is written; with none, the first.
      const present = files.filter((file) => existsSync(file) || existsSync(dirname(file)));
      const entry = windsurfServer(options);
      return (present.length > 0 ? present : [first]).map((file) =>
        jsonStep(host, file, "mcpServers", withKey(entry, options), options, { shown: entry, ...(oauth ? { next: SIGN_IN.windsurf(name) } : {}) }),
      );
    }
    case "vscode":
      return [vscodeStep(first, options)];
    case "claude-desktop":
      return [desktopStep(first, options)];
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
      return [jsonStep(host, join(cwd, ".mcp.json"), "mcpServers", claudeCodeProjectConfig(options).mcpServers[name], options, next(SIGN_IN["claude-code"](name)))];
    case "codex":
      return [{ ...codexStep(join(cwd, ".codex", "config.toml"), options), note: "Codex reads a project's .codex/config.toml only in a project you have marked as trusted." }];
    case "cursor":
      return [jsonStep(host, join(cwd, ".cursor", "mcp.json"), "mcpServers", cursorServer(options), options, next(SIGN_IN.cursor(name)))];
    case "vscode":
      return [vscodeStep(join(cwd, ".vscode", "mcp.json"), options)];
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
