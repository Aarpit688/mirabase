import { execFile, execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";

import { checkKey, type Fetch, offersSignIn } from "../src/auth.js";
import {
  claudeCodeArgs,
  claudeCodeCommand,
  claudeCodeProjectConfig,
  claudeDesktopConfig,
  codexAddCommand,
  codexConfigToml,
  cursorInstallLink,
  connectorSteps,
  cursorServer,
  deepseekHarnessInsert,
  devinServer,
  installAssets,
  oauthInstallAssets,
  vscodeConfig,
  vscodeServer,
  vscodeWorkspaceConfig,
  windsurfServer,
} from "../src/index.js";
import { type InstallEnvironment, install } from "../src/install.js";
import { interactiveInstall, type Prompter, type Runner, type SecretInput, secretKeys } from "../src/interactive.js";

// Sign in with OAuth, or use an API key: what each host gets, and the installer's conversation. Every test works in a
// temporary home directory; the only server is a stand-in on loopback.

const KEY = "mb_test_secret_0123456789abcdef";
let home: string;
let cwd: string;
let environment: InstallEnvironment;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "mirabase-auth-home-"));
  cwd = mkdtempSync(join(tmpdir(), "mirabase-auth-cwd-"));
  environment = { home, platform: "darwin", env: {}, cwd };
});

const file = (...parts: string[]) => join(home, ...parts);
const json = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Record<string, any>;
function seed(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}
const VSCODE = ["Library", "Application Support", "Code", "User", "mcp.json"];
const DESKTOP = ["Library", "Application Support", "Claude", "claude_desktop_config.json"];

function tomlJson(path: string): unknown {
  try {
    return JSON.parse(execFileSync("python3", ["-c", "import sys,tomllib,json; print(json.dumps(tomllib.load(open(sys.argv[1],'rb'))))", path], { encoding: "utf8" }));
  } catch {
    return undefined; // no Python 3.11+ on this machine
  }
}

describe("snippets with sign-in", () => {
  const oauth = { auth: "oauth" as const };

  test("every entry is the address alone: no Authorization header anywhere", () => {
    expect(cursorServer(oauth)).toEqual({ url: "https://api.mirabase.io/mcp/lean" });
    expect(devinServer(oauth)).toEqual({ url: "https://api.mirabase.io/mcp/lean" });
    expect(windsurfServer(oauth)).toEqual({ serverUrl: "https://api.mirabase.io/mcp/lean" });
    expect(vscodeServer(oauth)).toEqual({ type: "http", url: "https://api.mirabase.io/mcp/lean" });
    expect(vscodeConfig(oauth)).toEqual({ mcpServers: { mirabase: { type: "http", url: "https://api.mirabase.io/mcp/lean" } } });
    expect(vscodeWorkspaceConfig(oauth)).toEqual({ inputs: [], servers: { mirabase: { type: "http", url: "https://api.mirabase.io/mcp/lean" } } });
    expect(claudeCodeProjectConfig(oauth)).toEqual({ mcpServers: { mirabase: { type: "http", url: "https://api.mirabase.io/mcp/lean" } } });
    expect(claudeCodeCommand({ ...oauth, scope: "user" })).toBe("claude mcp add --transport http --scope user mirabase https://api.mirabase.io/mcp/lean");
    expect(claudeCodeArgs({ ...oauth, scope: "user" })).toEqual(["claude", "mcp", "add", "--transport", "http", "--scope", "user", "mirabase", "https://api.mirabase.io/mcp/lean"]);
    expect(codexAddCommand(oauth)).toBe("codex mcp add mirabase --url https://api.mirabase.io/mcp/lean");
    const link = new URL(cursorInstallLink(oauth));
    expect(JSON.parse(Buffer.from(link.searchParams.get("config") ?? "", "base64").toString("utf8"))).toEqual({ url: "https://api.mirabase.io/mcp/lean" });
  });

  // Codex sends the resource by itself. With oauth_resource it sent it twice, and the server refused the sign-in.
  test("Codex gets the address alone, without oauth_resource", () => {
    expect(codexConfigToml(oauth)).toBe('[mcp_servers.mirabase]\nurl = "https://api.mirabase.io/mcp/lean"\n');
  });

  test("the connector steps name the pages Claude and ChatGPT have today", () => {
    const { url, claude, chatgpt } = connectorSteps();
    expect(claude[0]).toContain("https://claude.ai/customize/connectors");
    expect(claude[1]).toContain(url);
    expect(claude[1]).toContain("Continue");
    expect(chatgpt[0]).toContain("https://chatgpt.com/plugins");
    expect(chatgpt[1]).toContain(url);
    expect(chatgpt.join(" ")).not.toContain("Developer mode");
  });

  test("the full tool set is /mcp/full with sign-in and /mcp with a key", () => {
    expect(cursorServer({ ...oauth, tools: "full" }).url).toBe("https://api.mirabase.io/mcp/full");
    expect(cursorServer({ tools: "full" }).url).toBe("https://api.mirabase.io/mcp");
  });

  test("hosts that take a key only refuse sign-in instead of writing an entry that cannot work", () => {
    expect(() => claudeDesktopConfig(oauth)).toThrow(/API key only/u);
    expect(() => deepseekHarnessInsert(oauth)).toThrow(/API key only/u);
    expect(() => installAssets(oauth)).toThrow(/API key only/u);
    const assets = oauthInstallAssets();
    expect(JSON.stringify(assets)).not.toContain("Authorization");
    expect(assets.codex.login).toBe("codex mcp login mirabase");
    expect(assets.connector.url).toBe("https://api.mirabase.io/mcp/lean");
  });

  test("an unknown method is refused", () => {
    expect(() => cursorServer({ auth: "password" as "oauth" })).toThrow(/auth is/u);
  });
});

describe("install with sign-in", () => {
  test("each host's file gets the address alone, and each step says where to sign in", () => {
    mkdirSync(file(".cursor"));
    mkdirSync(file(".codex"));
    mkdirSync(file(".codeium", "windsurf"), { recursive: true });
    mkdirSync(file(...VSCODE.slice(0, -1)), { recursive: true });
    const steps = install(environment, { auth: "oauth" });
    expect(steps.map((step) => [step.host, step.status])).toEqual([
      ["codex", "written"],
      ["cursor", "written"],
      ["windsurf", "written"],
      ["vscode", "written"],
    ]);
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase).toEqual({ url: "https://api.mirabase.io/mcp/lean" });
    expect(json(file(".codeium", "windsurf", "mcp_config.json")).mcpServers.mirabase).toEqual({ serverUrl: "https://api.mirabase.io/mcp/lean" });
    expect(json(file(".copilot", "mcp-config.json")).mcpServers.mirabase).toEqual({ type: "http", url: "https://api.mirabase.io/mcp/lean" });
    const codex = steps[0];
    expect(codex?.login).toEqual(["codex", "mcp", "login", "mirabase"]);
    expect(codex?.next).toContain("codex mcp login mirabase");
    expect(steps.every((step) => step.next !== undefined)).toBe(true);
    const parsed = tomlJson(file(".codex", "config.toml"));
    if (parsed !== undefined) {
      expect(parsed).toEqual({ mcp_servers: { mirabase: { url: "https://api.mirabase.io/mcp/lean" } } });
    }
    expect(install(environment, { auth: "oauth" }).map((step) => step.status)).toEqual(["unchanged", "unchanged", "unchanged", "unchanged"]);
  });

  test("switching from a key to sign-in replaces the entry, keeps other servers and says so", () => {
    seed(file(".cursor", "mcp.json"), JSON.stringify({ mcpServers: { other: { url: "https://x" }, mirabase: cursorServer() } }));
    seed(file(".codex", "config.toml"), `model = "m"\n\n${codexConfigToml()}`);
    const plan = install(environment, { auth: "oauth", hosts: ["cursor", "codex"], dryRun: true });
    expect(plan.map((step) => [step.status, step.existing])).toEqual([
      ["would-write", true],
      ["would-write", true],
    ]);
    install(environment, { auth: "oauth", hosts: ["cursor", "codex"] });
    expect(json(file(".cursor", "mcp.json")).mcpServers).toEqual({ other: { url: "https://x" }, mirabase: { url: "https://api.mirabase.io/mcp/lean" } });
    const toml = readFileSync(file(".codex", "config.toml"), "utf8");
    expect(toml).toBe(`model = "m"\n\n${codexConfigToml({ auth: "oauth" })}`);
  });

  test("Codex: a sign-in entry from an earlier version loses its oauth_resource, and nothing else in the file changes", () => {
    const path = file(".codex", "config.toml");
    const line = 'oauth_resource = "https://api.mirabase.io/mcp/lean"\n';
    const before = `[mcp_servers.mirabase]\nurl = "https://api.mirabase.io/mcp/lean"\n${line}# slow network\ntool_timeout_sec = 120\n\n[mcp_servers.mirabase.tools.mira_search]\napproval_mode = "approve"\n\n# work\n[mcp_servers.zed]\ncommand = "z"\n`;
    seed(path, before);
    const [keep] = install(environment, { auth: "oauth", existing: "keep" });
    expect(keep).toMatchObject({ status: "skipped", existing: true });
    expect(keep?.note).toContain("Its oauth_resource line makes the sign-in fail.");
    const [step] = install(environment, { auth: "oauth" });
    expect(step).toMatchObject({ host: "codex", status: "written", existing: true });
    expect(step?.change).toContain("removes its oauth_resource line");
    expect(readFileSync(path, "utf8")).toBe(before.replace(line, ""));
    expect(install(environment, { auth: "oauth" })[0]?.status).toBe("unchanged");
    // An entry with a key, or for another address, needs more than that: the table is replaced.
    const url = 'url = "https://api.mirabase.io/mcp/lean"\n';
    for (const entry of [`${url}bearer_token_env_var = "MIRABASE_API_KEY"\n`, `${url}\n[mcp_servers.mirabase.http_headers]\nAuthorization = "Bearer x"\n`, `url = "https://old.example/mcp"\n${line}`]) {
      seed(path, `[mcp_servers.mirabase]\n${entry}`);
      install(environment, { auth: "oauth" });
      expect(readFileSync(path, "utf8")).toBe(codexConfigToml({ auth: "oauth" }));
    }
  });

  test("the sign-in hints name the pages these applications have today", () => {
    const next = Object.fromEntries(install(environment, { auth: "oauth", hosts: ["cursor", "windsurf", "vscode"], dryRun: true }).map((step) => [step.host, step.next ?? ""]));
    expect(next.cursor).toContain("Customize in the sidebar, select MCPs, then Sign In next to mirabase");
    expect(next.windsurf).toContain("In Devin Desktop, open Customize in the Agents window, select MCPs, then This computer, and select Authenticate");
    expect(next.vscode).toContain("Chat: Open Customizations, select MCP Servers, open the menu next to mirabase and select Authenticate");
  });

  test("existing: keep leaves an entry that is there as it is", () => {
    const before = JSON.stringify({ mcpServers: { mirabase: cursorServer() } });
    seed(file(".cursor", "mcp.json"), before);
    const [step] = install(environment, { auth: "oauth", existing: "keep" });
    expect(step).toMatchObject({ host: "cursor", status: "skipped", existing: true });
    expect(readFileSync(file(".cursor", "mcp.json"), "utf8")).toBe(before);
  });

  test("Claude Code: the command to run, removing a different entry first; nothing to do when it matches", () => {
    seed(file(".claude.json"), JSON.stringify({ mcpServers: { mirabase: { type: "http", url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer x" } } } }));
    const [step] = install(environment, { auth: "oauth" });
    expect(step).toMatchObject({ host: "claude-code", status: "manual", existing: true });
    expect(step?.commands).toEqual([
      ["claude", "mcp", "remove", "--scope", "user", "mirabase"],
      ["claude", "mcp", "add", "--transport", "http", "--scope", "user", "mirabase", "https://api.mirabase.io/mcp/lean"],
    ]);
    expect(step?.next).toContain("/mcp");
    seed(file(".claude.json"), JSON.stringify({ mcpServers: { mirabase: { type: "http", url: "https://api.mirabase.io/mcp/lean" } } }));
    expect(install(environment, { auth: "oauth" })[0]?.status).toBe("unchanged");
    expect(install(environment, { auth: "oauth", existing: "keep", tools: "full" })[0]?.status).toBe("skipped");
    // With a key, an entry that is there is always offered for replacement: the key in it cannot be compared.
    seed(file(".claude.json"), JSON.stringify({ mcpServers: { mirabase: { type: "http", url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer old" } } } }));
    expect(install(environment)[0]).toMatchObject({ status: "manual", existing: true });
  });

  test("Claude Desktop gets the connector steps and its file is not touched; DeepSeek Harness is skipped", () => {
    seed(file(...DESKTOP), "{}");
    mkdirSync(file(".dsh"));
    const steps = install(environment, { auth: "oauth" });
    expect(steps.map((step) => [step.host, step.status])).toEqual([
      ["claude-desktop", "manual"],
      ["deepseek-harness", "skipped"],
    ]);
    expect(steps[0]?.next).toContain("Add custom connector");
    expect(steps[1]?.note).toContain("--auth key");
    expect(readFileSync(file(...DESKTOP), "utf8")).toBe("{}");
    expect(existsSync(file(".dsh", "cordis.patch.yml"))).toBe(false);
  });

  test("--project writes the repository files without a header", () => {
    install(environment, { auth: "oauth", project: true, hosts: ["claude-code", "codex", "cursor", "vscode"] });
    expect(json(join(cwd, ".mcp.json")).mcpServers.mirabase).toEqual({ type: "http", url: "https://api.mirabase.io/mcp/lean" });
    expect(json(join(cwd, ".cursor", "mcp.json")).mcpServers.mirabase).toEqual({ url: "https://api.mirabase.io/mcp/lean" });
    expect(readFileSync(join(cwd, ".codex", "config.toml"), "utf8")).toBe('[mcp_servers.mirabase]\nurl = "https://api.mirabase.io/mcp/lean"\n');
    expect(existsSync(join(cwd, ".vscode"))).toBe(false);
  });
});

describe("install with the key written into the files", () => {
  test("each file holds the key; no step's snippet or note does", () => {
    mkdirSync(file(".cursor"));
    mkdirSync(file(".codex"));
    mkdirSync(file(".codeium", "windsurf"), { recursive: true });
    mkdirSync(file(".dsh"));
    seed(file(...DESKTOP), "{}");
    seed(file(...VSCODE), "{}");
    seed(file(".claude.json"), "{}");
    const steps = install(environment, { key: KEY });
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(json(file(".codeium", "windsurf", "mcp_config.json")).mcpServers.mirabase.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(json(file(...DESKTOP)).mcpServers.mirabase.env.AUTH_HEADER).toBe(`Bearer ${KEY}`);
    expect(readFileSync(file(".dsh", "cordis.patch.yml"), "utf8")).toContain(`Authorization: "Bearer ${KEY}"`);
    // VS Code: in the file its default agent reads, for the owner only.
    expect(json(file(".copilot", "mcp-config.json")).mcpServers.mirabase).toEqual({ type: "http", url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: `Bearer ${KEY}` } });
    if (process.platform !== "win32") expect(statSync(file(".copilot", "mcp-config.json")).mode & 0o777).toBe(0o600);
    expect(readFileSync(file(...VSCODE), "utf8")).toBe("{}");
    const parsed = tomlJson(file(".codex", "config.toml"));
    if (parsed !== undefined) {
      expect(parsed).toEqual({ mcp_servers: { mirabase: { url: "https://api.mirabase.io/mcp/lean", http_headers: { Authorization: `Bearer ${KEY}` } } } });
    }
    // Claude Code: the command keeps `$VAR` for the caller to fill in.
    expect(steps.find((step) => step.host === "claude-code")?.commands?.[0]).toContain("Authorization: Bearer $MIRABASE_API_KEY");
    expect(JSON.stringify(steps)).not.toContain(KEY);
  });

  test.skipIf(process.platform === "win32")("a file that gets the key, and its backup, are readable by their owner only", () => {
    seed(file(".cursor", "mcp.json"), '{"mcpServers":{"mirabase":{"url":"https://old.example.com/mcp","headers":{"Authorization":"Bearer old"}}}}');
    chmodSync(file(".cursor", "mcp.json"), 0o644);
    install(environment, { key: KEY, hosts: ["cursor"] });
    expect(statSync(file(".cursor", "mcp.json")).mode & 0o777).toBe(0o600);
    expect(statSync(file(".cursor", "mcp.json.mirabase-backup")).mode & 0o777).toBe(0o600);
    // Without the key the mode of the file is kept.
    seed(file(".codex", "config.toml"), "");
    chmodSync(file(".codex", "config.toml"), 0o644);
    install(environment, { hosts: ["codex"] });
    expect(statSync(file(".codex", "config.toml")).mode & 0o777).toBe(0o644);
  });

  test("a file it cannot edit gets the snippet with the variable, not the key", () => {
    seed(file(".cursor", "mcp.json"), "{ // mine\n}");
    const [step] = install(environment, { key: KEY });
    expect(step?.status).toBe("manual");
    expect(step?.snippet).toContain("${env:MIRABASE_AUTH}");
    expect(step?.note).toContain('export MIRABASE_AUTH="$MIRABASE_API_KEY"');
    expect(JSON.stringify(step)).not.toContain(KEY);
  });

  test("never into project files, never with sign-in, and only something that looks like a key", () => {
    expect(() => install(environment, { key: KEY, project: true, hosts: ["cursor"] })).toThrow(/project files/u);
    expect(() => install(environment, { key: KEY, project: true, hosts: ["vscode"] })).toThrow(/project files/u);
    expect(() => install(environment, { key: KEY, auth: "oauth", hosts: ["cursor"] })).toThrow(/not used with sign-in/u);
    expect(() => install(environment, { key: "has space in it", hosts: ["cursor"] })).toThrow(/API key/u);
    expect(existsSync(join(cwd, ".cursor"))).toBe(false);
    expect(existsSync(join(cwd, ".mcp.json"))).toBe(false);
  });
});

describe("the key check and the sign-in probe", () => {
  const answer = (status: number, body: unknown = {}): Fetch => async () => ({ status, json: async () => body });

  test("whoami: accepted, refused, unreachable", async () => {
    const seen: { url: string; auth: string | undefined }[] = [];
    const fetcher: Fetch = async (url, init) => {
      seen.push({ url, auth: init?.headers?.Authorization });
      return { status: 200, json: async () => ({ key_name: "laptop-agent", display_name: "Ada", key: { prefix: "mb_live_ab", allowed_space_ids: ["default"] } }) };
    };
    expect(await checkKey({ apiUrl: "http://127.0.0.1:4010/" }, KEY, fetcher)).toMatchObject({ ok: true, keyName: "laptop-agent", prefix: "mb_live_ab", spaces: ["default"] });
    expect(seen).toEqual([{ url: "http://127.0.0.1:4010/v2/whoami", auth: `Bearer ${KEY}` }]);
    expect(await checkKey({}, KEY, answer(401))).toMatchObject({ ok: false, reason: "refused" });
    expect(await checkKey({}, KEY, answer(503))).toMatchObject({ ok: false, reason: "unreachable" });
    const failed = await checkKey({}, KEY, async () => {
      throw new Error("connect ECONNREFUSED");
    });
    expect(failed).toMatchObject({ ok: false, reason: "unreachable" });
    expect(JSON.stringify(failed)).not.toContain(KEY);
  });

  test("whoami: the key never goes over plain http to another machine, nor follows a redirect", async () => {
    const seen: (string | undefined)[] = [];
    const fetcher: Fetch = async (_url, init) => {
      seen.push(init?.redirect);
      return { status: 200, json: async () => ({ key_name: "agent\u001b]0;title\u0007", key: { allowed_space_ids: ["a\u001b[2J"] } }) };
    };
    await expect(checkKey({ apiUrl: "http://api.example.com" }, KEY, fetcher)).rejects.toThrow(/https/u);
    await expect(checkKey({ url: "https://api.example.com/mcp", apiUrl: "http://api.example.com" }, KEY, fetcher)).rejects.toThrow(/https/u);
    expect(seen).toEqual([]);
    // Names from the server reach the terminal without control characters.
    expect(await checkKey({ apiUrl: "https://api.example.com" }, KEY, fetcher)).toMatchObject({ ok: true, keyName: "agent]0;title", spaces: ["a[2J"] });
    expect(seen).toEqual(["error"]);
  });

  test("Mirabase Cloud offers sign-in without asking; another server is asked for its metadata", async () => {
    const seen: string[] = [];
    expect(await offersSignIn({}, async (url) => (seen.push(url), { status: 404, json: async () => ({}) }))).toBe(true);
    expect(seen).toEqual([]);
    expect(await offersSignIn({ apiUrl: "http://127.0.0.1:4010" }, async (url) => (seen.push(url), { status: 404, json: async () => ({}) }))).toBe(false);
    expect(seen).toEqual(["http://127.0.0.1:4010/.well-known/oauth-protected-resource/mcp/lean"]);
    expect(await offersSignIn({ apiUrl: "https://mcp.example.com" }, answer(200, { authorization_servers: ["https://mcp.example.com"] }))).toBe(true);
  });
});

/** A terminal that answers from a script and records everything shown. */
function scripted(answers: string[], secrets: string[] = []) {
  const shown: string[] = [];
  const questions: string[] = [];
  const prompter: Prompter = {
    ask: async (question) => {
      questions.push(question);
      shown.push(question);
      const next = answers.shift();
      if (next === undefined) throw new Error(`No scripted answer for: ${question}`);
      return next;
    },
    secret: async (question) => {
      shown.push(question);
      const next = secrets.shift();
      if (next === undefined) throw new Error(`No scripted secret for: ${question}`);
      return next;
    },
    print: (text) => shown.push(text),
  };
  return { prompter, shown, questions, text: () => shown.join("\n") };
}

function fakeRunner(available: string[] = []) {
  const ran: string[][] = [];
  const runner: Runner = { has: (command) => available.includes(command), run: async (argv) => (ran.push([...argv]), 0) };
  return { runner, ran };
}

const accepts: Fetch = async (_url, init) =>
  init?.headers?.Authorization === `Bearer ${KEY}`
    ? { status: 200, json: async () => ({ key_name: "laptop-agent", key: { prefix: "mb_test_se" } }) }
    : { status: 401, json: async () => ({}) };

describe("the conversation", () => {
  test("OAuth: found hosts preselected, the files written, Codex signs in from here", async () => {
    mkdirSync(file(".cursor"));
    mkdirSync(file(".codex"));
    // Enter: the found hosts. Enter: OAuth. y: write. Enter: sign in to Codex now.
    const terminal = scripted(["", "", "", ""]);
    const { runner, ran } = fakeRunner(["codex"]);
    expect(await interactiveInstall({ environment, options: {}, prompter: terminal.prompter, runner })).toBe(0);
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase).toEqual({ url: "https://api.mirabase.io/mcp/lean" });
    expect(ran).toEqual([["codex", "mcp", "login", "mirabase"]]);
    const text = terminal.text();
    expect(text).toContain("[x] Codex");
    expect(text).toContain("[ ] Claude Code");
    expect(text).toContain("Sign in with OAuth (browser)");
    expect(text).toContain("Cursor: In Cursor, open Customize");
    // Codex signed in here, so it is not in the list of what is left.
    expect(text).not.toContain("Codex: Run codex mcp login");
    expect(text).toContain("choose the Spaces and permissions");
    expect(text).toContain("Claude (web, desktop and mobile) and ChatGPT connect with the address https://api.mirabase.io/mcp/lean:");
  });

  test("API key: typed hidden, checked, never shown; the variable is named, not the key", async () => {
    // 3: Cursor. 2: API key. Enter: from the variable. Enter: write.
    const terminal = scripted(["3", "2", "", ""], [KEY]);
    const { runner } = fakeRunner();
    expect(await interactiveInstall({ environment, options: {}, prompter: terminal.prompter, runner, fetcher: accepts })).toBe(0);
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.headers.Authorization).toBe("Bearer ${env:MIRABASE_AUTH}");
    const text = terminal.text();
    expect(text).toContain("The server accepted the key (laptop-agent; prefix mb_test_se; all Spaces).");
    expect(text).toContain("From the environment variable MIRABASE_AUTH, a copy of MIRABASE_API_KEY (no file holds the key)");
    expect(text).toContain("The configuration names MIRABASE_AUTH, a copy of MIRABASE_API_KEY. Set MIRABASE_API_KEY to this key in the environment");
    expect(text).toContain('\n    Cursor reads the key from MIRABASE_AUTH. Add this line to your shell profile, ');
    expect(text).toContain('\n      export MIRABASE_AUTH="$MIRABASE_API_KEY"\n    Then quit Cursor');
    expect(text).toContain("MIRABASE_API_KEY is not set in this shell. Set MIRABASE_API_KEY in the environment");
    expect(text).not.toContain(KEY);
  });

  test("Cursor's entry from an earlier version: one question, and the person may keep it", async () => {
    const before = `${JSON.stringify({ mcpServers: { mirabase: { url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer ${env:MIRABASE_API_KEY}" } } } }, null, 2)}\n`;
    seed(file(".cursor", "mcp.json"), before);
    const env = { MIRABASE_API_KEY: KEY };
    // Enter: from the variable. n: do not update.
    const kept = scripted(["", "n"]);
    const options = { auth: "key", hosts: ["cursor"] } as const;
    expect(await interactiveInstall({ environment: { ...environment, env }, options, prompter: kept.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(0);
    expect(kept.text()).toContain(`will update (names MIRABASE_AUTH in place of MIRABASE_API_KEY)  ${file(".cursor", "mcp.json")}`);
    expect(kept.questions.at(-1)).toContain("Cursor already has an entry named mirabase. Update it?");
    expect(readFileSync(file(".cursor", "mcp.json"), "utf8")).toBe(before);
    // Enter: from the variable. Enter: update. Enter: write.
    const updated = scripted(["", "", ""]);
    expect(await interactiveInstall({ environment: { ...environment, env }, options, prompter: updated.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(0);
    expect(readFileSync(file(".cursor", "mcp.json"), "utf8")).toBe(before.replace("MIRABASE_API_KEY", "MIRABASE_AUTH"));
    // Cursor's own step says where the variable goes; the line for the other applications would name another one.
    expect(updated.text()).not.toContain("Start each application from an environment");
  });

  test("an entry in Cursor's file that does not look like ours: no question about it, and it stays", async () => {
    const before = '{"mcpServers":{"mirabase":{"command":"node","args":["mine.js"]}}}';
    seed(file(".cursor", "mcp.json"), before);
    // Enter: from the variable. Nothing is left to ask.
    const terminal = scripted([""], [KEY]);
    expect(await interactiveInstall({ environment, options: { auth: "key", hosts: ["cursor"] }, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(0);
    expect(terminal.text()).toContain(`Cursor: manual step  ${file(".cursor", "mcp.json")}\n    This file already has a mirabase entry that does not look like one written here, so it was left as it is.`);
    expect(readFileSync(file(".cursor", "mcp.json"), "utf8")).toBe(before);
  });

  test("Cursor beside another application: each sentence says which variable is whose", async () => {
    // Enter: from the variable. Enter: write.
    const terminal = scripted(["", ""], [KEY]);
    await interactiveInstall({ environment, options: { auth: "key", hosts: ["codex", "cursor"] }, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts });
    expect(terminal.text()).toContain("From the environment variable MIRABASE_API_KEY, or its copy MIRABASE_AUTH for Cursor (no file holds the key)");
    expect(readFileSync(file(".codex", "config.toml"), "utf8")).toContain('bearer_token_env_var = "MIRABASE_API_KEY"');
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.headers.Authorization).toBe("Bearer ${env:MIRABASE_AUTH}");
  });

  test("API key written into the files only after the warning and an explicit yes", async () => {
    // cursor, key, 2: into the files, y: confirm, Enter: write.
    const terminal = scripted(["cursor", "2", "2", "y", ""], [KEY]);
    expect(await interactiveInstall({ environment, options: {}, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(0);
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(terminal.text()).toContain("plain text");
    expect(terminal.text()).not.toContain(KEY);

    // Declining the warning keeps the variable (and the entry that is there now is replaced, after asking).
    const again = scripted(["cursor", "2", "2", "n", "", ""], [KEY]);
    await interactiveInstall({ environment, options: {}, prompter: again.prompter, runner: fakeRunner().runner, fetcher: accepts });
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.headers.Authorization).toBe("Bearer ${env:MIRABASE_AUTH}");
  });

  test("a refused key is asked again; three refusals write nothing", async () => {
    const terminal = scripted(["3", "2", "", ""], ["mb_wrong_key_1", KEY]);
    expect(await interactiveInstall({ environment, options: {}, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(0);
    expect(terminal.text()).toContain("The server refused this key (401).");
    expect(existsSync(file(".cursor", "mcp.json"))).toBe(true);

    const refused = scripted(["3", "2"], ["mb_wrong_key_1", "mb_wrong_key_2", "mb_wrong_key_3"]);
    const other = mkdtempSync(join(tmpdir(), "mirabase-auth-home-"));
    expect(await interactiveInstall({ environment: { ...environment, home: other }, options: {}, prompter: refused.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(1);
    expect(existsSync(join(other, ".cursor", "mcp.json"))).toBe(false);
  });

  test("the key in the variable is used without asking for it", async () => {
    const terminal = scripted(["3", "2", "", ""]);
    const env = { MIRABASE_API_KEY: KEY };
    expect(await interactiveInstall({ environment: { ...environment, env }, options: {}, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(0);
    expect(terminal.text()).toContain("Using the key in MIRABASE_API_KEY.");
    expect(terminal.text()).not.toContain(KEY);
  });

  test("an entry that is there: the person chooses replace or keep, per application", async () => {
    const cursorBefore = JSON.stringify({ mcpServers: { mirabase: { url: "https://old.example/mcp" } } });
    seed(file(".cursor", "mcp.json"), cursorBefore);
    seed(file(".codex", "config.toml"), '[mcp_servers.mirabase]\nurl = "https://old.example/mcp"\n');
    // Enter: found hosts. Enter: OAuth. Replace Codex: Enter (yes). Replace Cursor: n. Write: Enter. Sign in: n.
    const terminal = scripted(["", "", "", "n", "", "n"]);
    await interactiveInstall({ environment, options: {}, prompter: terminal.prompter, runner: fakeRunner(["codex"]).runner });
    expect(readFileSync(file(".cursor", "mcp.json"), "utf8")).toBe(cursorBefore);
    expect(readFileSync(file(".codex", "config.toml"), "utf8")).toBe('[mcp_servers.mirabase]\nurl = "https://api.mirabase.io/mcp/lean"\n');
    expect(terminal.text()).toContain("Cursor: kept the current entry");
  });

  test("VS Code's entry from an earlier version: one question, then one entry in the new file", async () => {
    seed(file(...VSCODE), JSON.stringify({ servers: { mirabase: { type: "http", url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer ${input:mirabase-api-key}" } } }, inputs: [{ type: "promptString", id: "mirabase-api-key", password: true }] }));
    // vscode, key. Enter: from the variable. Enter: replace. Enter: write.
    const terminal = scripted(["vscode", "2", "", "", ""], [KEY]);
    expect(await interactiveInstall({ environment, options: {}, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(0);
    expect(terminal.questions.filter((question) => question.includes("VS Code already has an entry named mirabase. Update it?"))).toHaveLength(1);
    expect(terminal.text()).toContain(`will update (removes the mirabase entry)  ${file(...VSCODE)}`);
    expect(json(file(...VSCODE))).toEqual({ servers: {} });
    expect(json(file(".copilot", "mcp-config.json")).mcpServers.mirabase.headers.Authorization).toBe("Bearer ${MIRABASE_API_KEY}");
  });

  test("a repository file two applications share is asked about once", async () => {
    const before = JSON.stringify({ mcpServers: { mirabase: { type: "http", url: "https://old.example/mcp" } } });
    seed(join(cwd, ".mcp.json"), before);
    // Replace: n. Both keep the entry, and nothing is left to write.
    const terminal = scripted(["n"], [KEY]);
    await interactiveInstall({ environment, options: { project: true, auth: "key", hosts: ["claude-code", "vscode"] }, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts });
    expect(terminal.questions.filter((question) => question.includes("Replace it?"))).toHaveLength(1);
    expect(readFileSync(join(cwd, ".mcp.json"), "utf8")).toBe(before);
  });

  // The question's default is sign-in, which DeepSeek Harness cannot do: nothing was written, with exit code 0.
  test("DeepSeek Harness alone: the key without asking for a sign-in method, and --auth oauth stops", async () => {
    // Enter: from the variable. Enter: write.
    const terminal = scripted(["", ""], [KEY]);
    expect(await interactiveInstall({ environment, options: { hosts: ["deepseek-harness"] }, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(0);
    expect(terminal.text()).toContain("This installer sets up DeepSeek Harness with an API key only.");
    expect(terminal.text()).not.toContain("Sign-in method:");
    expect(readFileSync(file(".dsh", "cordis.patch.yml"), "utf8")).toContain("process.env.MIRABASE_API_KEY");

    const other = mkdtempSync(join(tmpdir(), "mirabase-auth-home-"));
    const refused = scripted([]);
    expect(await interactiveInstall({ environment: { ...environment, home: other }, options: { hosts: ["deepseek-harness"], auth: "oauth" }, prompter: refused.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(2);
    expect(refused.text()).toContain("--auth key");
    expect(existsSync(join(other, ".dsh"))).toBe(false);
  });

  test("a named key variable makes the key the default answer", async () => {
    // Enter: the default method. Enter: from the variable. Enter: write.
    const terminal = scripted(["", "", ""], [KEY]);
    await interactiveInstall({ environment, options: { hosts: ["cursor"], keyEnv: "CURSOR_KEY" }, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts });
    expect(terminal.text()).toContain("Sign-in method:");
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.headers.Authorization).toBe("Bearer ${env:CURSOR_KEY}");
    // The name is the person's, so it stays; the step says why Cursor may not see it.
    expect(terminal.text()).toContain("does not pass CURSOR_KEY to MCP servers");
    expect(terminal.text()).toContain('\n      export CURSOR_AUTH="$CURSOR_KEY"\n    Then open a new shell and run this again with --hosts cursor --key-env CURSOR_AUTH.');
  });

  test("Claude Desktop alone: asked only whether to write the key, and never told to set a variable it does not read", async () => {
    seed(file(...DESKTOP), "{}");
    // y: write the key into the file. Enter: write.
    const terminal = scripted(["y", ""], [KEY]);
    await interactiveInstall({ environment, options: { hosts: ["claude-desktop"], auth: "key" }, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts });
    expect(json(file(...DESKTOP)).mcpServers.mirabase.env.AUTH_HEADER).toBe(`Bearer ${KEY}`);
    expect(terminal.text()).not.toContain(KEY);

    const declined = scripted(["n"], [KEY]);
    await interactiveInstall({ environment, options: { hosts: ["claude-desktop"], auth: "key" }, prompter: declined.prompter, runner: fakeRunner().runner, fetcher: accepts });
    expect(declined.text()).not.toContain("Where the applications read the key");
    expect(declined.text()).not.toContain("is not set in this shell");
    expect(declined.text()).not.toContain("The configuration names");
  });

  test("Devin Desktop with a key the person put in: kept, and no line asks for the variable", async () => {
    seed(file(".config", "devin", "mcp_config.json"), `${JSON.stringify({ mcpServers: { mirabase: { url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer mine" } } } }, null, 2)}\n`);
    // Enter: from the variable.
    const terminal = scripted([""], [KEY]);
    expect(await interactiveInstall({ environment, options: { auth: "key", hosts: ["windsurf"] }, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: accepts })).toBe(0);
    expect(terminal.text()).toContain("already set");
    expect(terminal.text()).toContain("The key in this file is kept.");
    expect(terminal.text()).not.toContain("is not set in this shell");
  });

  test("Claude Code: the command runs after asking, with the key filled in only in what is run", async () => {
    seed(file(".claude.json"), "{}");
    const terminal = scripted(["1", "2", ""]);
    const { runner, ran } = fakeRunner(["claude"]);
    await interactiveInstall({ environment: { ...environment, env: { MIRABASE_API_KEY: KEY } }, options: {}, prompter: terminal.prompter, runner, fetcher: accepts });
    expect(ran).toEqual([["claude", "mcp", "add", "--transport", "http", "--scope", "user", "mirabase", "https://api.mirabase.io/mcp/lean", "--header", `Authorization: Bearer ${KEY}`]]);
    expect(terminal.text()).toContain("The key is passed on its command line, and Claude Code keeps it in ~/.claude.json");
    expect(terminal.text()).not.toContain(KEY);
  });

  test("Claude Code: once it has a typed key, no line asks for the variable; on Windows the command is left to the person", async () => {
    seed(file(".claude.json"), "{}");
    const added = scripted(["", ""], [KEY]);
    await interactiveInstall({ environment, options: { hosts: ["claude-code"], auth: "key" }, prompter: added.prompter, runner: fakeRunner(["claude"]).runner, fetcher: accepts });
    expect(added.text()).toContain("Claude Code: added.");
    expect(added.text()).not.toContain("is not set in this shell");

    const windows = scripted([], [KEY]);
    await interactiveInstall({ environment: { ...environment, platform: "win32" }, options: { hosts: ["claude-code"], auth: "key" }, prompter: windows.prompter, runner: fakeRunner().runner, fetcher: accepts });
    expect(windows.text()).toContain("does not start claude on Windows");
    expect(windows.text()).toContain("MIRABASE_API_KEY is not set in this shell");
  });

  test("a self-hosted server: no sign-in offered; --auth oauth is refused", async () => {
    const noMetadata: Fetch = async (url, init) => (url.includes("/.well-known/") ? { status: 404, json: async () => ({}) } : accepts(url, init));
    const terminal = scripted(["3", "", ""], [KEY]);
    await interactiveInstall({ environment, options: { apiUrl: "http://127.0.0.1:4010" }, prompter: terminal.prompter, runner: fakeRunner().runner, fetcher: noMetadata });
    expect(terminal.text()).toContain("This server accepts API keys only.");
    expect(terminal.text()).not.toContain("Sign in with OAuth");
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.url).toBe("http://127.0.0.1:4010/mcp/lean");

    const refused = scripted([]);
    expect(await interactiveInstall({ environment, options: { apiUrl: "http://127.0.0.1:4010", auth: "oauth", hosts: ["cursor"] }, prompter: refused.prompter, runner: fakeRunner().runner, fetcher: noMetadata })).toBe(2);
  });

  test("host numbers are checked, and a dry run writes nothing", async () => {
    const terminal = scripted(["9", "3,4", ""]);
    expect(await interactiveInstall({ environment, options: { dryRun: true }, prompter: terminal.prompter, runner: fakeRunner().runner })).toBe(0);
    expect(terminal.text()).toContain("Enter numbers from 1 to 7");
    expect(terminal.text()).toContain("Dry run: nothing was written.");
    expect(existsSync(file(".cursor"))).toBe(false);
  });

  test("a dry run shows the plan without asking about entries that are already there", async () => {
    seed(file(".codex", "config.toml"), '[mcp_servers.mirabase]\nurl = "https://old.example/mcp"\n');
    const before = readFileSync(file(".codex", "config.toml"), "utf8");
    // Only the sign-in method is asked: the hosts come from the command line.
    const terminal = scripted([""]);
    expect(await interactiveInstall({ environment, options: { dryRun: true, hosts: ["codex"] }, prompter: terminal.prompter, runner: fakeRunner().runner })).toBe(0);
    expect(terminal.text()).toContain("(replaces the current entry)");
    expect(terminal.questions.some((question) => question.includes("Replace it?"))).toBe(false);
    expect(readFileSync(file(".codex", "config.toml"), "utf8")).toBe(before);
  });
});

describe("the hidden key prompt", () => {
  const typed = (...chunks: string[]) => {
    const state: SecretInput = { value: "", escape: "none" };
    const events = chunks.map((chunk) => secretKeys(state, chunk));
    return { value: state.value, events };
  };

  test("arrow keys, function keys and paste markers leave nothing in the answer", () => {
    expect(typed("mb_", "\u001b[A", "\u001b[D", "\u001bOP", "\u001b[15~", "key").value).toBe("mb_key");
    expect(typed("\u001b[200~mb_pasted\u001b[201~").value).toBe("mb_pasted");
    expect(typed("\u009b1;5Cmb_x").value).toBe("mb_x");
  });

  test("a lone Escape does not swallow the next key; editing keys and the ends work", () => {
    expect(typed("ab", "\u001b", "c").value).toBe("abc");
    expect(typed("abc\u007f\bd").value).toBe("ad");
    expect(typed("wrong\u0015right").value).toBe("right");
    expect(typed("a\u0007\u0085b").value).toBe("ab");
    expect(typed("abc", "\r").events).toEqual(["more", "enter"]);
    expect(typed("abc\u0003").events).toEqual(["cancel"]);
  });
});

describe("the command without a terminal", () => {
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  let server: Server;
  let apiUrl: string;
  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === "/v2/whoami" && request.headers.authorization === `Bearer ${KEY}`) {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ key_name: "ci-agent", key: { prefix: "mb_test_se" } }));
      } else response.writeHead(request.url === "/v2/whoami" ? 401 : 404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    apiUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  // Asynchronous, so the stand-in server above can answer while the command runs.
  const run = (args: string[], env: Record<string, string> = {}) =>
    new Promise<{ code: number; out: string }>((resolve) => {
      execFile(process.execPath, [cli, ...args], { encoding: "utf8", cwd, env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, ...env } }, (error, stdout, stderr) => {
        resolve({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, out: `${stdout}${stderr}` });
      });
    });

  test("without --auth: as before, plus how to choose", async () => {
    mkdirSync(file(".cursor"));
    const { out } = await run(["install", "--yes"]);
    expect(out).toContain("Sign-in method: the entries name MIRABASE_AUTH, a copy of MIRABASE_API_KEY. Choose with --auth oauth");
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.headers.Authorization).toBe("Bearer ${env:MIRABASE_AUTH}");
    expect((await run(["install", "--hosts", "codex", "--yes"])).out).toContain("Sign-in method: the entries name MIRABASE_API_KEY. Choose");
  });

  test("a name Cursor does not pass on: only for other applications do the last lines say to start them with it", async () => {
    const env = { AGENT_KEY: KEY, AGENT_AUTH: KEY };
    const start = (keyEnv: string) => `Start each application from an environment where ${keyEnv} is set`;
    const alone = await run(["install", "--hosts", "cursor", "--key-env", "AGENT_KEY", "--yes"], env);
    expect(alone.out).toContain("run this again with --hosts cursor --key-env AGENT_AUTH.");
    expect(alone.out).not.toContain("Start each application from");
    expect((await run(["install", "--hosts", "cursor", "--key-env", "AGENT_AUTH", "--yes"], env)).out).toContain(start("AGENT_AUTH"));
    expect((await run(["install", "--hosts", "codex,cursor", "--key-env", "AGENT_KEY", "--yes"], env)).out).toContain(start("AGENT_KEY"));
  });

  test("--auth oauth --hosts a,b writes the address alone", async () => {
    const { code, out } = await run(["install", "--auth", "oauth", "--hosts", "cursor,vscode", "--yes"]);
    expect(code).toBe(0);
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase).toEqual({ url: "https://api.mirabase.io/mcp/lean" });
    expect(json(file(".copilot", "mcp-config.json")).mcpServers.mirabase).toEqual({ type: "http", url: "https://api.mirabase.io/mcp/lean" });
    expect(out).toContain("Sign in:");
  });

  test("a step that is only a sign-in is not called something shown above", async () => {
    const desktop = await run(["install", "--auth", "oauth", "--hosts", "claude-desktop", "--yes"]);
    expect(desktop.out).toContain("Claude Desktop: Open https://claude.ai/customize/connectors");
    expect(desktop.out).not.toContain("Still to do by hand");
    expect((await run(["install", "--auth", "oauth", "--hosts", "claude-code,claude-desktop", "--yes"])).out).toContain("Still to do by hand, as shown above: Claude Code.");
  });

  test("--auth key checks the key first: a refused key writes nothing, an accepted one is named, never shown", async () => {
    const refused = await run(["install", "--auth", "key", "--hosts", "cursor", "--api-url", apiUrl, "--yes"], { MIRABASE_API_KEY: "mb_wrong_key_1" });
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("refused");
    expect(existsSync(file(".cursor", "mcp.json"))).toBe(false);
    const accepted = await run(["install", "--auth=key", "--hosts=cursor", "--api-url", apiUrl, "--yes", "--write-key"], { MIRABASE_API_KEY: KEY });
    expect(accepted.code).toBe(0);
    expect(accepted.out).toContain("The server accepted the key (ci-agent");
    expect(accepted.out).not.toContain(KEY);
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.headers.Authorization).toBe(`Bearer ${KEY}`);
  });

  test("--auth key with the key's variable empty stops with status 1 and writes nothing; --no-verify writes for a key set later", async () => {
    mkdirSync(file(".cursor"));
    for (const env of [{}, { MIRABASE_API_KEY: "" }]) {
      const empty = await run(["install", "--auth", "key", "--hosts", "cursor", "--api-url", apiUrl, "--yes"], env);
      expect(empty.code).toBe(1);
      expect(empty.out).toContain("MIRABASE_API_KEY is not set");
      expect(empty.out).toContain("--no-verify");
      expect(empty.out).not.toContain("Usage:");
      expect(existsSync(file(".cursor", "mcp.json"))).toBe(false);
    }
    const named = await run(["install", "--auth", "key", "--key-env", "AGENT_KEY", "--hosts", "cursor", "--yes"], { MIRABASE_API_KEY: KEY });
    expect(named.code).toBe(1);
    expect(named.out).toContain("AGENT_KEY is not set");
    expect(existsSync(file(".cursor", "mcp.json"))).toBe(false);
    const later = await run(["install", "--auth", "key", "--hosts", "cursor", "--api-url", apiUrl, "--yes", "--no-verify"]);
    expect(later.code).toBe(0);
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.headers.Authorization).toBe("Bearer ${env:MIRABASE_AUTH}");
  });

  test("--keep-existing, --write-key without a key, an unknown host or method, and sign-in on a server without it", async () => {
    const before = JSON.stringify({ mcpServers: { mirabase: { url: "https://old.example/mcp" } } });
    seed(file(".cursor", "mcp.json"), before);
    expect((await run(["install", "--auth", "oauth", "--keep-existing", "--yes"])).out).toContain("Cursor: skipped");
    expect(readFileSync(file(".cursor", "mcp.json"), "utf8")).toBe(before);
    expect((await run(["install", "--auth", "key", "--write-key", "--yes"])).code).toBe(2);
    expect((await run(["install", "--hosts", "cursor,emacs"])).out).toContain("Unknown host: emacs");
    expect((await run(["install", "--auth", "password"])).out).toContain("--auth is oauth or key");
    const selfHosted = await run(["install", "--auth", "oauth", "--api-url", apiUrl, "--yes"]);
    expect(selfHosted.code).toBe(2);
    expect(selfHosted.out).toContain("does not offer sign-in");
  });

  test("a host that takes a key only: --auth oauth stops with a message, and --auth key writes it", async () => {
    const refused = await run(["install", "--host", "deepseek-harness", "--auth", "oauth", "--yes"]);
    expect(refused.code).toBe(2);
    expect(refused.out).toContain("This installer sets up DeepSeek Harness with an API key only. Use --auth key.");
    expect(existsSync(file(".dsh"))).toBe(false);
    const written = await run(["install", "--host", "deepseek-harness", "--auth", "key", "--key-env", "AGENT_KEY", "--api-url", apiUrl, "--yes"], { AGENT_KEY: KEY });
    expect(written.code).toBe(0);
    expect(readFileSync(file(".dsh", "cordis.patch.yml"), "utf8")).toContain("process.env.AGENT_KEY");
  });

  test("--host devin-desktop is windsurf, and a step left to the person is named at the end", async () => {
    const { code, out } = await run(["install", "--host", "devin-desktop", "--hosts", "claude-code", "--yes"]);
    expect(code).toBe(0);
    expect(out).toContain("Devin Desktop (formerly Windsurf): updated");
    expect(out).toContain("Still to do by hand, as shown above: Claude Code.");
    expect(out).toContain("claude mcp add");
  });

  test("links with a key says which VS Code entry to use, beside the JSON", async () => {
    const { out } = await run(["links"]);
    expect(out).toContain("use vscode.config");
    const signIn = await run(["links", "--auth", "oauth"]);
    expect(signIn.out).not.toContain("use vscode.config");
  });

  test("links and write-configs say what to set for Cursor; write-configs takes --hosts", async () => {
    expect((await run(["links"])).out).toContain('  export MIRABASE_AUTH="$MIRABASE_API_KEY"');
    expect((await run(["links", "--key-env", "AGENT_KEY"])).out).toContain("does not pass AGENT_KEY to MCP servers");
    expect((await run(["links", "--auth", "oauth"])).out).not.toContain("export");
    const out = join(cwd, "configs");
    const chosen = await run(["write-configs", out, "--hosts", "cursor", "--key-env", "AGENT_AUTH"]);
    expect(chosen.out).toBe(`wrote ${out}\n`);
    expect(readdirSync(out)).toEqual(["cursor"]);
    expect(json(join(out, "cursor", "mcp.json")).mcpServers.mirabase.headers.Authorization).toBe("Bearer ${env:AGENT_AUTH}");
    expect((await run(["write-configs", out, "--hosts", "codex", "--key-env", "AGENT_KEY"])).out).toBe(`wrote ${out}\n`);
    expect((await run(["write-configs", out, "--key-env", "AGENT_KEY"])).out).toContain("does not pass AGENT_KEY to MCP servers");
    expect(readdirSync(out)).toHaveLength(7);
  });

  test("links --auth oauth prints the sign-in snippets", async () => {
    const { out } = await run(["links", "--auth", "oauth"]);
    const assets = JSON.parse(out) as { codex: { login: string } };
    expect(assets.codex.login).toBe("codex mcp login mirabase");
    expect(out).not.toContain("Authorization");
  });
});
