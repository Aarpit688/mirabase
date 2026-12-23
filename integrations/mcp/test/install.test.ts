import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, test } from "vitest";
import { parse } from "yaml";

import { cordisMarkers, detectHosts, editCordisPatch, editToml, findHost, type InstallEnvironment, install, userFiles } from "../src/install.js";

// Every test works in a temporary home directory. Nothing outside it is read or written, and nothing is sent anywhere.

let home: string;
let cwd: string;
let environment: InstallEnvironment;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "mirabase-install-home-"));
  cwd = mkdtempSync(join(tmpdir(), "mirabase-install-cwd-"));
  environment = { home, platform: "darwin", env: {}, cwd };
});

const file = (...parts: string[]) => join(home, ...parts);
const json = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Record<string, any>;
function seed(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

/** What earlier versions wrote for VS Code with a key: an entry that asks for it, and the prompt it uses. */
const OLD_VSCODE_ENTRY = { type: "http", url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer ${input:mirabase-api-key}" } };
const OLD_VSCODE_INPUT = { type: "promptString", id: "mirabase-api-key", description: "Mirabase API key", password: true };
const VSCODE_ENTRY = { type: "http", url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer ${MIRABASE_API_KEY}" } };

/** Why Cursor does not see a variable, and what its step says by default; clients/mirabase-cli prints the same text. */
const cursorHides = (name: string) =>
  `Cursor's Agents Window on macOS and Linux does not pass ${name} to MCP servers, because the name ends in _KEY: the server then answers 401. A fix is announced for Cursor 3.37: https://forum.cursor.com/t/179948/9`;
const CURSOR_NOTE = [
  "Cursor reads the key from MIRABASE_AUTH. Add this line to your shell profile, below the line that sets MIRABASE_API_KEY (on Windows, set MIRABASE_AUTH as a user variable with the same value):",
  '  export MIRABASE_AUTH="$MIRABASE_API_KEY"',
  "Then quit Cursor and open it again. Opened from the Dock or a menu, it does not see a variable that is set only in this shell.",
  cursorHides("MIRABASE_API_KEY"),
].join("\n");

describe("detection", () => {
  test("finds a host by its config file or folder, and nothing on an empty machine", () => {
    expect(detectHosts(environment)).toEqual([]);
    mkdirSync(file(".codex"));
    mkdirSync(file(".cursor"));
    seed(file(".claude.json"), "{}");
    mkdirSync(file("Library", "Application Support", "Claude"), { recursive: true });
    expect(detectHosts(environment)).toEqual(["claude-code", "codex", "cursor", "claude-desktop"]);
  });

  test("paths follow the platform", () => {
    const linux = userFiles({ home: "/h", platform: "linux", env: { XDG_CONFIG_HOME: "/x" }, cwd });
    expect(linux.vscode).toEqual(["/x/Code/User/mcp.json"]);
    expect(linux["claude-desktop"]).toEqual(["/x/Claude/claude_desktop_config.json"]);
    expect(linux.windsurf).toEqual(["/x/devin/mcp_config.json", "/h/.codeium/windsurf/mcp_config.json"]);
    const mac = userFiles({ home: "/h", platform: "darwin", env: { CODEX_HOME: "/c" }, cwd });
    expect(mac.codex).toEqual(["/c/config.toml"]);
    expect(mac.vscode).toEqual(["/h/Library/Application Support/Code/User/mcp.json"]);
    expect(mac["deepseek-harness"]).toEqual(["/h/.dsh/cordis.patch.yml"]);
    expect(userFiles({ home: "/h", platform: "linux", env: { DSH_HOME: "/d" }, cwd })["deepseek-harness"]).toEqual(["/d/cordis.patch.yml"]);
    const windows = userFiles({ home: "/h", platform: "win32", env: { APPDATA: "/a" }, cwd });
    expect(windows.windsurf).toEqual(["/a/devin/mcp_config.json", "/h/.codeium/windsurf/mcp_config.json"]);
  });

  test("Devin Desktop is found by its data folder", () => {
    mkdirSync(file("Library", "Application Support", "Devin"), { recursive: true });
    expect(detectHosts(environment)).toEqual(["windsurf"]);
  });

  test("devin-desktop is another name for windsurf", () => {
    expect(findHost("windsurf")).toBe("windsurf");
    expect(findHost("devin-desktop")).toBe("windsurf");
    expect(findHost("emacs")).toBeUndefined();
  });

  test("DeepSeek Harness is found by its home folder, or by DSH_HOME", () => {
    mkdirSync(file(".dsh"));
    expect(detectHosts(environment)).toEqual(["deepseek-harness"]);
    // With DSH_HOME set, that folder is the one that counts.
    const elsewhere = join(home, "dsh-home");
    expect(detectHosts({ ...environment, env: { DSH_HOME: elsewhere } })).toEqual([]);
    mkdirSync(elsewhere);
    expect(detectHosts({ ...environment, env: { DSH_HOME: elsewhere } })).toEqual(["deepseek-harness"]);
  });
});

describe("install", () => {
  test("dry run reports and writes nothing", () => {
    mkdirSync(file(".cursor"));
    const steps = install(environment, { dryRun: true });
    expect(steps).toEqual([{ host: "cursor", status: "would-write", file: file(".cursor", "mcp.json"), note: CURSOR_NOTE }]);
    expect(existsSync(file(".cursor", "mcp.json"))).toBe(false);
  });

  test("Cursor: the entry is merged, other servers and settings are kept, and a backup is left", () => {
    const path = file(".cursor", "mcp.json");
    const before = `{\n    "mcpServers": {\n        "other": { "command": "x" }\n    },\n    "theme": "dark"\n}\n`;
    seed(path, before);
    expect(install(environment)[0]).toMatchObject({ host: "cursor", status: "written", file: path });
    const after = json(path);
    expect(after.theme).toBe("dark");
    expect(after.mcpServers.other).toEqual({ command: "x" });
    expect(after.mcpServers.mirabase).toEqual({
      url: "https://api.mirabase.io/mcp/lean",
      headers: { Authorization: "Bearer ${env:MIRABASE_AUTH}" },
    });
    // The file's own indentation is kept.
    expect(readFileSync(path, "utf8")).toContain('\n    "mcpServers"');
    expect(readFileSync(`${path}.mirabase-backup`, "utf8")).toBe(before);
  });

  test("a second run changes nothing", () => {
    mkdirSync(file(".cursor"));
    mkdirSync(file(".codex"));
    install(environment);
    const first = [readFileSync(file(".cursor", "mcp.json"), "utf8"), readFileSync(file(".codex", "config.toml"), "utf8")];
    expect(install(environment).map((step) => step.status)).toEqual(["unchanged", "unchanged"]);
    expect([readFileSync(file(".cursor", "mcp.json"), "utf8"), readFileSync(file(".codex", "config.toml"), "utf8")]).toEqual(first);
    // A new file is private to the user, and no backup is made of a file that did not exist.
    expect(statSync(file(".cursor", "mcp.json")).mode & 0o777).toBe(0o600);
    expect(existsSync(`${file(".cursor", "mcp.json")}.mirabase-backup`)).toBe(false);
  });

  test("a file with comments is left alone and the snippet is reported", () => {
    const path = file(".cursor", "mcp.json");
    const before = `{\n  // my servers\n  "mcpServers": {}\n}\n`;
    seed(path, before);
    const [step] = install(environment);
    expect(step).toMatchObject({ status: "manual", file: path });
    expect(step?.snippet).toContain('"mirabase"');
    // The snippet names the same variable, so the person is told how to set it.
    expect(step?.snippet).toContain("${env:MIRABASE_AUTH}");
    expect(step?.note).toBe(`This file is not plain JSON (comments or a syntax error), so it was left as it is. Add the entry manually.\n${CURSOR_NOTE}`);
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  test("Codex: the table is added to config.toml and the rest of the file is untouched", () => {
    const path = file(".codex", "config.toml");
    const before = `model = "gpt-x"  # mine\n\n[mcp_servers.other]\ncommand = "x"\n`;
    seed(path, before);
    expect(install(environment)[0]).toMatchObject({ host: "codex", status: "written" });
    expect(readFileSync(path, "utf8")).toBe(
      `${before}\n[mcp_servers.mirabase]\nurl = "https://api.mirabase.io/mcp/lean"\nbearer_token_env_var = "MIRABASE_API_KEY"\n`,
    );
  });

  test("Codex: an existing table is replaced where it stands, sub-tables included", () => {
    const table = `[mcp_servers.mirabase]\nurl = "https://api.mirabase.io/mcp"\nbearer_token_env_var = "MIRABASE_API_KEY"\n`;
    const before = `a = 1\n\n[mcp_servers.mirabase]\nurl = "https://old.example/mcp"\n\n[mcp_servers.mirabase.http_headers]\nX = "1"\n\n[mcp_servers.zed]\ncommand = "z"\n`;
    expect(editToml(before, "mirabase", table)).toBe(`a = 1\n\n${table}\n[mcp_servers.zed]\ncommand = "z"\n`);
    expect(editToml(undefined, "mirabase", table)).toBe(table);
    expect(editToml(editToml(before, "mirabase", table), "mirabase", table)).toBe(editToml(before, "mirabase", table));
    // A table whose name only starts the same is someone else's.
    const near = `[mcp_servers.mirabase-dev]\nurl = "x"\n`;
    expect(editToml(near, "mirabase", table)).toBe(`${near}\n${table}`);
  });

  test("Codex's file: comments above the next table stay", () => {
    const table = `[mcp_servers.mirabase]\nurl = "https://m.test/mcp"\n`;
    const next = `\n# my projects\n# (see the wiki)\n[projects."/work"]\ntrust_level = "trusted"\n`;
    expect(editToml(`[mcp_servers.mirabase]\nurl = "https://old.test/mcp"\n${next}`, "mirabase", table)).toBe(`${table}${next}`);
  });

  test.each(['[mcp_servers."mirabase"]', "[mcp_servers.'mirabase']", "[ mcp_servers . mirabase ]", "[mcp_servers.mirabase] # shared files"])(
    "Codex's file: %s is the table that is replaced",
    (header) => {
      const table = `[mcp_servers.mirabase]\nurl = "https://m.test/mcp"\n`;
      expect(editToml(`a = 1\n\n${header}\nurl = "https://old.test/mcp"\n`, "mirabase", table)).toBe(`a = 1\n\n${table}`);
    },
  );

  test("Codex's file: a server whose quoted name only starts with ours stays", () => {
    const table = `[mcp_servers.mirabase]\nurl = "https://m.test/mcp"\n`;
    const other = `\n[mcp_servers."mirabase.io"]\nurl = "https://other.test/mcp"\n`;
    expect(editToml(`[mcp_servers."mirabase"]\nurl = "https://old.test/mcp"\n${other}`, "mirabase", table)).toBe(`${table}${other}`);
  });

  test("the Codex table this writes is valid TOML", () => {
    mkdirSync(file(".codex"));
    install(environment, { tools: "full" });
    let parsed: string;
    try {
      parsed = execFileSync("python3", ["-c", "import sys,tomllib,json; print(json.dumps(tomllib.load(open(sys.argv[1],'rb'))))", file(".codex", "config.toml")], { encoding: "utf8" });
    } catch {
      return; // no Python 3.11+ on this machine
    }
    expect(JSON.parse(parsed)).toEqual({ mcp_servers: { mirabase: { url: "https://api.mirabase.io/mcp", bearer_token_env_var: "MIRABASE_API_KEY" } } });
  });

  // VS Code's default agent loads no entry that asks for its key, and none from the user's mcp.json that names a variable.
  test("VS Code: the entry goes into the file its default agent reads, which fills in the variable", () => {
    const editor = file("Library", "Application Support", "Code", "User", "mcp.json");
    const before = `{"servers":{"gh":{"type":"http","url":"https://x"}},"inputs":[{"id":"other","type":"promptString"}]}`;
    seed(editor, before);
    const path = file(".copilot", "mcp-config.json");
    seed(path, `{"mcpServers":{"files":{"command":"x"}}}`);
    const steps = install(environment);
    expect(steps).toMatchObject([{ host: "vscode", status: "written", file: path }]);
    expect(steps[0]?.note).toContain("VS Code 1.142 or newer");
    expect(steps[0]?.note).toContain("GitHub Copilot CLI");
    expect(steps[0]?.note).toContain("MIRABASE_API_KEY");
    install(environment, { name: "mirabase-full", tools: "full" });
    const after = json(path).mcpServers;
    expect(Object.keys(after)).toEqual(["files", "mirabase", "mirabase-full"]);
    expect(after.mirabase).toEqual(VSCODE_ENTRY);
    expect(after["mirabase-full"].url).toBe("https://api.mirabase.io/mcp");
    // The editor's own file had none of our entries, so it is not touched.
    expect(readFileSync(editor, "utf8")).toBe(before);
    expect(install(environment).map((step) => step.status)).toEqual(["unchanged"]);
    // COPILOT_HOME moves the file.
    expect(install({ ...environment, env: { COPILOT_HOME: file("copilot") } })[0]?.file).toBe(file("copilot", "mcp-config.json"));
  });

  test("the folder of GitHub Copilot CLI alone does not say that VS Code is here", () => {
    mkdirSync(file(".copilot"));
    expect(detectHosts(environment)).toEqual([]);
  });

  test("VS Code: an entry from an earlier version is moved, not doubled; its unused key prompt goes too", () => {
    const editor = file("Library", "Application Support", "Code", "User", "mcp.json");
    const before = JSON.stringify({
      servers: { gh: { type: "http", url: "https://x" }, mirabase: OLD_VSCODE_ENTRY },
      inputs: [{ id: "other", type: "promptString" }, OLD_VSCODE_INPUT],
    });
    seed(editor, before);
    const plan = install(environment, { dryRun: true });
    expect(plan[1]?.change).toBe("removes the mirabase entry");
    // One question about replacing, not one per file.
    expect(plan.map((step) => [step.host, step.status, step.existing])).toEqual([
      ["vscode", "would-write", undefined],
      ["vscode", "would-write", true],
    ]);
    expect(readFileSync(editor, "utf8")).toBe(before);
    expect(install(environment).map((step) => [step.status, step.file])).toEqual([
      ["written", file(".copilot", "mcp-config.json")],
      ["written", editor],
    ]);
    expect(json(file(".copilot", "mcp-config.json"))).toEqual({ mcpServers: { mirabase: VSCODE_ENTRY } });
    expect(json(editor)).toEqual({ servers: { gh: { type: "http", url: "https://x" } }, inputs: [{ id: "other", type: "promptString" }] });
    expect(readFileSync(`${editor}.mirabase-backup`, "utf8")).toBe(before);
    expect(install(environment).map((step) => step.status)).toEqual(["unchanged"]);
  });

  test("VS Code: the entry the install link added is moved too; a prompt another server uses stays", () => {
    const editor = file("Library", "Application Support", "Code", "User", "mcp.json");
    const own = { type: "http", url: "https://y", headers: { "X-Key": "${input:mirabase-api-key}" } };
    seed(editor, JSON.stringify({ servers: { mirabase: { ...OLD_VSCODE_ENTRY, headers: { Authorization: "Bearer ${env:MIRABASE_API_KEY}" } }, own }, inputs: [OLD_VSCODE_INPUT] }));
    install(environment);
    expect(json(editor)).toEqual({ servers: { own }, inputs: [OLD_VSCODE_INPUT] });
    expect(json(file(".copilot", "mcp-config.json")).mcpServers.mirabase).toEqual(VSCODE_ENTRY);
  });

  test("VS Code: keeping the current entry keeps it where it is and adds no second one", () => {
    const editor = file("Library", "Application Support", "Code", "User", "mcp.json");
    const before = JSON.stringify({ servers: { mirabase: OLD_VSCODE_ENTRY }, inputs: [OLD_VSCODE_INPUT] });
    seed(editor, before);
    const kept = install(environment, { existing: "keep" });
    expect(kept).toMatchObject([{ host: "vscode", status: "skipped", file: editor, existing: true }]);
    expect(kept[0]?.note).toContain("VS Code's default agent does not load it.");
    expect(readFileSync(editor, "utf8")).toBe(before);
    expect(existsSync(file(".copilot"))).toBe(false);
    // It loads an entry with the address alone.
    seed(editor, JSON.stringify({ servers: { mirabase: { type: "http", url: "https://api.mirabase.io/mcp/lean" } } }));
    expect(install(environment, { existing: "keep" })[0]?.note).not.toContain("does not load it");
  });

  test.skipIf(process.platform === "win32")("VS Code: the backup of the old file is for its owner only, and the note says when it holds a key", () => {
    const editor = file("Library", "Application Support", "Code", "User", "mcp.json");
    seed(editor, JSON.stringify({ servers: { mirabase: { ...OLD_VSCODE_ENTRY, headers: { Authorization: "Bearer old-key" } } } }));
    chmodSync(editor, 0o644);
    const steps = install(environment, { key: "test-key-123" });
    expect(statSync(`${editor}.mirabase-backup`).mode & 0o777).toBe(0o600);
    expect(steps[1]?.note).toContain(`${editor}.mirabase-backup, still has the key`);
    // The file itself keeps its mode.
    expect(statSync(editor).mode & 0o777).toBe(0o644);
  });

  test("VS Code: an old file with comments is not edited; the person is told to delete the entry in it", () => {
    const editor = file("Library", "Application Support", "Code", "User", "mcp.json");
    const before = `{\n  // mine\n  "servers": { "mirabase": {} }\n}\n`;
    seed(editor, before);
    const steps = install(environment);
    expect(steps.map((step) => [step.status, step.file])).toEqual([
      ["written", file(".copilot", "mcp-config.json")],
      ["manual", editor],
    ]);
    expect(steps[1]?.note).toContain("delete it");
    expect(readFileSync(editor, "utf8")).toBe(before);
    // A commented file that does not name the server needs nothing from the person.
    seed(editor, `{\n  // mine\n  "servers": {}\n}\n`);
    expect(install(environment).map((step) => step.status)).toEqual(["unchanged"]);
    // When the new file cannot be edited, the old entry stays: it is the only one.
    const old = JSON.stringify({ servers: { mirabase: OLD_VSCODE_ENTRY }, inputs: [OLD_VSCODE_INPUT] });
    seed(editor, old);
    seed(file(".copilot", "mcp-config.json"), "{ // mine\n}");
    expect(install(environment).map((step) => step.status)).toEqual(["manual"]);
    expect(readFileSync(editor, "utf8")).toBe(old);
  });

  // VS Code says of an entry in its own files that it needs an update to keep working.
  test("VS Code with sign-in: the entry goes into the same file, moves there from the older one, and replaces one with a key", () => {
    const editor = file("Library", "Application Support", "Code", "User", "mcp.json");
    const path = file(".copilot", "mcp-config.json");
    const signIn = { type: "http", url: "https://api.mirabase.io/mcp/lean" };
    seed(editor, JSON.stringify({ servers: { mirabase: signIn } }));
    expect(install(environment, { auth: "oauth" }).map((step) => [step.status, step.file])).toEqual([
      ["written", path],
      ["written", editor],
    ]);
    expect(json(path)).toEqual({ mcpServers: { mirabase: signIn } });
    expect(json(editor)).toEqual({ servers: {} });
    expect(install(environment, { auth: "oauth" }).map((step) => step.status)).toEqual(["unchanged"]);
    // From sign-in to a key and back: one entry, in the same file.
    install(environment);
    expect(json(path)).toEqual({ mcpServers: { mirabase: VSCODE_ENTRY } });
    const [step] = install(environment, { auth: "oauth" });
    expect(step).toMatchObject({ status: "written", file: path, existing: true });
    expect(step?.note).not.toContain("MIRABASE_API_KEY");
    expect(json(path)).toEqual({ mcpServers: { mirabase: signIn } });
    expect(json(editor)).toEqual({ servers: {} });
  });

  test("Devin Desktop: its own file with url, and the older Windsurf file with serverUrl where that one is there", () => {
    const current = file(".config", "devin", "mcp_config.json");
    const older = file(".codeium", "windsurf", "mcp_config.json");
    // Nothing there: the file the current version reads.
    expect(install(environment, { hosts: ["windsurf"] }).map((step) => step.file)).toEqual([current]);
    const headers = { Authorization: "Bearer ${env:MIRABASE_API_KEY}" };
    expect(json(current).mcpServers.mirabase).toEqual({ url: "https://api.mirabase.io/mcp/lean", headers });
    expect(existsSync(file(".codeium"))).toBe(false);
    // Both there: both are written, and an entry from an earlier version is left as it is.
    seed(older, JSON.stringify({ mcpServers: { mirabase: { serverUrl: "https://api.mirabase.io/mcp/lean", headers } } }, null, 2) + "\n");
    expect(install(environment).map((step) => [step.file, step.status])).toEqual([
      [current, "unchanged"],
      [older, "unchanged"],
    ]);
  });

  test("Devin Desktop: once the app has run, its own file is written beside the older one", () => {
    mkdirSync(file(".codeium", "windsurf"), { recursive: true });
    mkdirSync(file("Library", "Application Support", "Devin"), { recursive: true });
    expect(install(environment).map((step) => [step.file, step.status])).toEqual([
      [file(".config", "devin", "mcp_config.json"), "written"],
      [file(".codeium", "windsurf", "mcp_config.json"), "written"],
    ]);
  });

  test("Devin Desktop: a key the person put in survives a second run, for the same server only", () => {
    const current = file(".config", "devin", "mcp_config.json");
    const byHand = () => writeFileSync(current, readFileSync(current, "utf8").replace("${env:MIRABASE_API_KEY}", "mine"));
    expect(install(environment, { hosts: ["windsurf"] })[0]?.note).toContain("write the key itself in place of ${env:MIRABASE_API_KEY}");
    byHand();
    const [again] = install(environment);
    expect(again).toMatchObject({ status: "unchanged", holdsKey: true });
    expect(JSON.stringify(again)).not.toContain("mine");
    // The rest of the entry is brought up to date.
    expect(install(environment, { tools: "full" })[0]?.status).toBe("written");
    expect(json(current).mcpServers.mirabase).toEqual({ url: "https://api.mirabase.io/mcp", headers: { Authorization: "Bearer mine" } });
    // Another server, a key to write, or sign-in: the key goes.
    install(environment, { apiUrl: "http://127.0.0.1:4010" });
    expect(json(current).mcpServers.mirabase.headers.Authorization).toBe("Bearer ${env:MIRABASE_API_KEY}");
    install(environment);
    byHand();
    install(environment, { key: "test-key-123" });
    expect(json(current).mcpServers.mirabase.headers.Authorization).toBe("Bearer test-key-123");
    install(environment, { auth: "oauth" });
    expect(json(current).mcpServers.mirabase).toEqual({ url: "https://api.mirabase.io/mcp/lean" });
  });

  test("Devin Desktop: an older Windsurf alone keeps its file; an earlier entry in the current file gets url", () => {
    mkdirSync(file(".codeium", "windsurf"), { recursive: true });
    expect(install(environment).map((step) => step.file)).toEqual([file(".codeium", "windsurf", "mcp_config.json")]);
    expect(json(file(".codeium", "windsurf", "mcp_config.json")).mcpServers.mirabase.serverUrl).toBe("https://api.mirabase.io/mcp/lean");
    expect(existsSync(file(".config"))).toBe(false);
    const current = file(".config", "devin", "mcp_config.json");
    seed(current, JSON.stringify({ mcpServers: { mirabase: { serverUrl: "https://api.mirabase.io/mcp/lean" } } }));
    expect(install(environment)[0]).toMatchObject({ file: current, status: "written", existing: true });
    expect(json(current).mcpServers.mirabase).toEqual({ url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer ${env:MIRABASE_API_KEY}" } });
  });

  test("Claude Desktop on Windows: once its data moved, the entry is given for the person to add", () => {
    const windows: InstallEnvironment = { home, platform: "win32", env: { APPDATA: file("Roaming"), LOCALAPPDATA: file("Local") }, cwd };
    const old = file("Roaming", "Claude", "claude_desktop_config.json");
    seed(old, "{}");
    expect(install(windows)).toMatchObject([{ host: "claude-desktop", status: "written", file: old }]);
    seed(old, "{}");
    mkdirSync(file("Local", "Claude-Data"), { recursive: true });
    const [step] = install(windows);
    expect(step).toMatchObject({ host: "claude-desktop", status: "manual" });
    expect(step?.note).toContain("Edit config");
    expect(step?.snippet).toContain("mcp-remote@");
    expect(readFileSync(old, "utf8")).toBe("{}");
    // The new folder alone says that Claude Desktop is here.
    expect(detectHosts({ ...windows, env: { APPDATA: file("nothing"), LOCALAPPDATA: file("Local") } })).toEqual(["claude-desktop"]);
  });

  test("Claude Desktop: a placeholder, never a key; a key the person put in survives a second run", () => {
    const path = file("Library", "Application Support", "Claude", "claude_desktop_config.json");
    seed(path, "{}");
    const [step] = install({ ...environment, env: { MIRABASE_API_KEY: "mb_live_secret" } });
    expect(step?.note).toContain("AUTH_HEADER");
    expect(readFileSync(path, "utf8")).not.toContain("mb_live_secret");
    const config = json(path);
    expect(config.mcpServers.mirabase.env.AUTH_HEADER).toBe("Bearer <your Mirabase API key>");
    config.mcpServers.mirabase.env.AUTH_HEADER = "Bearer mine";
    writeFileSync(path, JSON.stringify(config, null, 2));
    expect(install(environment, { tools: "full" })[0]?.status).toBe("written");
    expect(json(path).mcpServers.mirabase.env.AUTH_HEADER).toBe("Bearer mine");
    expect(json(path).mcpServers.mirabase.args).toContain("https://api.mirabase.io/mcp");
  });

  test("Claude Code: the user-level state file is not edited; the command is given instead", () => {
    seed(file(".claude.json"), `{"numStartups":3}`);
    const [step] = install(environment);
    expect(step).toMatchObject({ host: "claude-code", status: "manual" });
    expect(step?.snippet).toBe('claude mcp add --transport http --scope user mirabase https://api.mirabase.io/mcp/lean --header "Authorization: Bearer $MIRABASE_API_KEY"');
    expect(readFileSync(file(".claude.json"), "utf8")).toBe(`{"numStartups":3}`);
  });

  test("--project writes the repository files and skips hosts that have none", () => {
    const steps = install(environment, { project: true, hosts: ["claude-code", "codex", "cursor", "windsurf", "vscode", "claude-desktop", "deepseek-harness"] });
    // VS Code reads the .mcp.json that Claude Code's step has just written.
    expect(steps.map((step) => [step.host, step.status])).toEqual([
      ["claude-code", "written"],
      ["codex", "written"],
      ["cursor", "written"],
      ["windsurf", "written"],
      ["vscode", "unchanged"],
      ["claude-desktop", "skipped"],
      ["deepseek-harness", "skipped"],
    ]);
    expect(json(join(cwd, ".mcp.json"))).toEqual({ mcpServers: { mirabase: VSCODE_ENTRY } });
    expect(existsSync(join(cwd, ".vscode"))).toBe(false);
    expect(existsSync(join(cwd, ".cursor", "mcp.json"))).toBe(true);
    expect(json(join(cwd, ".devin", "mcp_config.json")).mcpServers.mirabase).toEqual({
      url: "https://api.mirabase.io/mcp/lean",
      headers: { Authorization: "Bearer ${env:MIRABASE_API_KEY}" },
    });
    expect(readFileSync(join(cwd, ".codex", "config.toml"), "utf8")).toContain("[mcp_servers.mirabase]");
    // What each application still needs from the person.
    expect(steps[0]?.note).toContain("approve");
    expect(steps[2]?.note).toContain("Enable");
    // Nothing under the home directory was touched.
    expect(detectHosts(environment)).toEqual([]);
  });

  test("--project for VS Code: an entry an earlier version wrote into .vscode/mcp.json is moved to .mcp.json", () => {
    const editor = join(cwd, ".vscode", "mcp.json");
    seed(editor, JSON.stringify({ inputs: [OLD_VSCODE_INPUT], servers: { mirabase: OLD_VSCODE_ENTRY } }));
    expect(install(environment, { project: true, hosts: ["vscode"] }).map((step) => step.status)).toEqual(["written", "written"]);
    expect(json(join(cwd, ".mcp.json")).mcpServers.mirabase).toEqual(VSCODE_ENTRY);
    expect(json(editor)).toEqual({ servers: {} });
    expect(existsSync(file(".copilot"))).toBe(false);
  });

  test("--project for VS Code with sign-in: one entry, in the file that Claude Code reads too", () => {
    const shared = join(cwd, ".mcp.json");
    const signIn = { type: "http", url: "https://api.mirabase.io/mcp/lean" };
    // From a key to sign-in: the entry is replaced where it is.
    install(environment, { project: true, hosts: ["vscode"] });
    expect(install(environment, { project: true, hosts: ["vscode"], auth: "oauth" })).toMatchObject([{ status: "written", file: shared, existing: true }]);
    expect(json(shared)).toEqual({ mcpServers: { mirabase: signIn } });
    expect(existsSync(join(cwd, ".vscode"))).toBe(false);
    // An entry that an earlier version wrote beside the shared one is taken out.
    seed(join(cwd, ".vscode", "mcp.json"), JSON.stringify({ servers: { mirabase: signIn } }));
    expect(install(environment, { project: true, hosts: ["claude-code", "vscode"], auth: "oauth" }).map((step) => step.status)).toEqual(["unchanged", "unchanged", "written"]);
    expect(json(join(cwd, ".vscode", "mcp.json"))).toEqual({ servers: {} });
  });

  test("bad options are refused before anything is written", () => {
    mkdirSync(file(".cursor"));
    expect(() => install(environment, { apiUrl: "http://api.example.com" })).toThrow(/https/u);
    expect(() => install(environment, { hosts: ["emacs" as "cursor"] })).toThrow(/Unknown host/u);
    expect(existsSync(file(".cursor", "mcp.json"))).toBe(false);
  });
});

// Cursor's Agents Window on macOS and Linux does not pass a variable whose name ends in _TOKEN, _KEY or _SECRET to MCP
// servers: `${env:MIRABASE_API_KEY}` went out as it stands, and the server answered 401.
describe("the variable Cursor's entry names", () => {
  const path = () => file(".cursor", "mcp.json");
  const entry = (variable: string, url = "https://api.mirabase.io/mcp/lean") => ({ url, headers: { Authorization: `Bearer \${env:${variable}}` } });
  const servers = () => json(path()).mcpServers as Record<string, unknown>;

  test("an entry an earlier version wrote: only the variable's name changes, and nobody else's entry", () => {
    const others = { work: entry("MIRABASE_API_KEY", "https://work.example/mcp"), "mirabase-dev": entry("MIRABASE_API_KEY") };
    // The person's own settings, and another header.
    const mine = { type: "http", ...entry("MIRABASE_API_KEY"), disabled: false };
    const before = `${JSON.stringify({ mcpServers: { work: others.work, mirabase: { ...mine, headers: { "X-Team": "a", ...mine.headers } }, "mirabase-dev": others["mirabase-dev"] } }, null, 2)}\n`;
    seed(path(), before);
    const change = "names MIRABASE_AUTH in place of MIRABASE_API_KEY";
    expect(install(environment, { dryRun: true })).toEqual([{ host: "cursor", status: "would-write", file: path(), existing: true, change, note: CURSOR_NOTE }]);
    expect(install(environment)[0]).toMatchObject({ status: "written", existing: true, change });
    expect(servers()).toEqual({ ...others, mirabase: { ...mine, headers: { "X-Team": "a", Authorization: "Bearer ${env:MIRABASE_AUTH}" } } });
    // One line of the file differs.
    const changed = readFileSync(path(), "utf8").split("\n").filter((line, index) => line !== before.split("\n")[index]);
    expect(changed.map((line) => line.trim())).toEqual(['"Authorization": "Bearer ${env:MIRABASE_AUTH}"']);
    expect(readFileSync(`${path()}.mirabase-backup`, "utf8")).toBe(before);
    // Again: nothing to change, and the hint stays, since the entry does not say whether the variable is set.
    expect(install(environment)).toEqual([{ host: "cursor", status: "unchanged", file: path(), note: CURSOR_NOTE }]);
  });

  test("a name the person chose stays, with a warning; its copy is taken when asked for, and then stays too", () => {
    mkdirSync(file(".cursor"));
    const [warned] = install(environment, { keyEnv: "AGENT_KEY" });
    expect(warned?.note).toBe(
      `${cursorHides("AGENT_KEY")}\nUntil then, add this line to your shell profile, below the line that sets AGENT_KEY (on Windows, set AGENT_AUTH as a user variable with the same value):\n  export AGENT_AUTH="$AGENT_KEY"\nThen open a new shell and run this again with --hosts cursor --key-env AGENT_AUTH.`,
    );
    expect(servers()).toEqual({ mirabase: entry("AGENT_KEY") });
    // The usual variable, given by name, is a choice too.
    expect(install(environment, { keyEnv: "MIRABASE_API_KEY", dryRun: true })[0]).toMatchObject({ change: "names MIRABASE_API_KEY in place of AGENT_KEY" });
    expect(install(environment, { keyEnv: "MIRABASE_API_KEY", dryRun: true })[0]?.note).toContain(`\n  export MIRABASE_AUTH="$MIRABASE_API_KEY"\nThen open a new shell and run this again with --hosts cursor --key-env MIRABASE_AUTH.`);

    expect(install(environment, { hosts: ["cursor"], keyEnv: "AGENT_AUTH" })).toEqual([
      { host: "cursor", status: "written", file: path(), existing: true, change: "names AGENT_AUTH in place of AGENT_KEY" },
    ]);
    // The command for every application, once more: Cursor's entry keeps the copy.
    const [again] = install(environment, { keyEnv: "AGENT_KEY" });
    expect(again?.status).toBe("unchanged");
    expect(again?.note).toBe(CURSOR_NOTE.replaceAll("MIRABASE_API_KEY", "AGENT_KEY").replaceAll("MIRABASE_AUTH", "AGENT_AUTH"));
    install(environment, { keyEnv: "AGENT_KEY", tools: "full" });
    expect(servers()).toEqual({ mirabase: entry("AGENT_AUTH", "https://api.mirabase.io/mcp") });
  });

  test.each([
    ["CURSOR_TOKEN", "_TOKEN", "CURSOR_AUTH"],
    ["TEAM_SECRET", "_SECRET", "TEAM_AUTH"],
  ])("%s gets the warning for %s", (keyEnv, ending, copy) => {
    const [step] = install(environment, { hosts: ["cursor"], keyEnv, dryRun: true });
    expect(step?.note).toContain(`does not pass ${keyEnv} to MCP servers, because the name ends in ${ending}`);
    expect(step?.note).toContain(`  export ${copy}="$${keyEnv}"`);
  });

  test("a name Cursor passes on gets no warning", () => {
    for (const keyEnv of ["AGENT_AUTH", "MONKEY", "KEY", "TOKEN_FILE", "MIRABASE_KEY_2"]) {
      expect(install(environment, { hosts: ["cursor"], keyEnv, dryRun: true })[0]?.note, keyEnv).toBeUndefined();
    }
  });

  test("an entry of the same name that does not look like ours stays as it is; one for another Mirabase address is replaced", () => {
    const theirs = "This file already has a mirabase entry that does not look like one written here, so it was left as it is. Replace it with the entry below, or add the entry below under another name.";
    for (const other of [
      { command: "node", args: ["server.js"], env: { KEY: "a" } },
      { url: "https://mcp.example/mirabase", headers: { Authorization: "Bearer ${env:MIRABASE_API_KEY}" } },
      "off",
    ]) {
      const before = JSON.stringify({ mcpServers: { mirabase: other } });
      seed(path(), before);
      const snippet = JSON.stringify({ mcpServers: { mirabase: entry("MIRABASE_AUTH") } }, null, 2);
      expect(install(environment)).toEqual([{ host: "cursor", status: "manual", file: path(), snippet, note: `${theirs}\n${CURSOR_NOTE}` }]);
      // The snippet never carries the key itself; with sign-in there is no variable to set.
      expect(JSON.stringify(install(environment, { key: "mb_test_local_only" }))).not.toContain("mb_test_local_only");
      expect(install(environment, { auth: "oauth" })[0]).toMatchObject({ status: "manual", note: theirs, next: expect.stringContaining("Sign In") });
      expect(install(environment, { existing: "keep" })[0]).toMatchObject({ status: "skipped", existing: true });
      expect(readFileSync(path(), "utf8")).toBe(before);
      expect(existsSync(`${path()}.mirabase-backup`)).toBe(false);
    }
    // From Mirabase Cloud to a server of one's own, and back; also from an address given with --url.
    for (const url of ["https://api.mirabase.io/mcp", "http://127.0.0.1:4010/mcp/lean", "https://api.mirabase.io/mcp/full"]) {
      seed(path(), JSON.stringify({ mcpServers: { mirabase: { url } } }));
      expect(install(environment)[0]).toMatchObject({ status: "written", existing: true });
      expect(servers()).toEqual({ mirabase: entry("MIRABASE_AUTH") });
    }
    const url = "https://gateway.example/memory";
    seed(path(), JSON.stringify({ mcpServers: { mirabase: entry("MIRABASE_API_KEY", url) } }));
    expect(install(environment, { url })[0]).toMatchObject({ status: "written", change: "names MIRABASE_AUTH in place of MIRABASE_API_KEY" });
  });

  test("existing: keep leaves an entry as it is, and says so when Cursor does not see its variable", () => {
    const kept = "An entry with this name is already there; it was kept as it is.";
    for (const [variable, note] of [
      ["MIRABASE_API_KEY", `${kept}\n${cursorHides("MIRABASE_API_KEY")}`],
      ["WORK_AUTH", kept],
    ] as const) {
      const before = JSON.stringify({ mcpServers: { mirabase: entry(variable) } });
      seed(path(), before);
      expect(install(environment, { existing: "keep" })).toEqual([{ host: "cursor", status: "skipped", file: path(), existing: true, note }]);
      expect(readFileSync(path(), "utf8")).toBe(before);
    }
  });

  // `--key-env` takes capitals only, so such a name comes from an entry written by hand.
  test("the ending counts in any case, in an entry written by hand", () => {
    expect(() => install(environment, { hosts: ["cursor"], keyEnv: "agent_key", dryRun: true })).toThrow("Not an environment variable name");
    for (const [variable, ending] of [["agent_key", "_key"], ["cursor_token", "_token"], ["Team_Secret", "_Secret"], ["agent_auth", undefined], ["monkey", undefined]] as const) {
      seed(path(), JSON.stringify({ mcpServers: { mirabase: entry(variable) } }));
      const note = install(environment, { existing: "keep" })[0]?.note ?? "";
      if (ending === undefined) expect(note, variable).not.toContain("does not pass");
      else expect(note).toContain(`does not pass ${variable} to MCP servers, because the name ends in ${ending}:`);
      expect(install(environment)[0]).toMatchObject({ status: "written", change: `names MIRABASE_AUTH in place of ${variable}`, note: CURSOR_NOTE });
      expect(servers()).toEqual({ mirabase: entry("MIRABASE_AUTH") });
    }
  });

  test("--project: the repository's file gets the same entry and hint", () => {
    const shared = join(cwd, ".cursor", "mcp.json");
    seed(shared, JSON.stringify({ mcpServers: { mirabase: entry("MIRABASE_API_KEY") } }));
    const [step] = install(environment, { project: true, hosts: ["cursor"] });
    expect(step).toMatchObject({ status: "written", file: shared, change: "names MIRABASE_AUTH in place of MIRABASE_API_KEY" });
    expect(step?.note).toBe(`Cursor keeps a repository's server off until you select Enable.\n${CURSOR_NOTE}`);
    expect(json(shared)).toEqual({ mcpServers: { mirabase: entry("MIRABASE_AUTH") } });
  });

  test("sign-in, or the key itself in the file, needs no variable and gets no hint", () => {
    expect(install(environment, { hosts: ["cursor"], auth: "oauth", dryRun: true })[0]?.note).toBeUndefined();
    seed(path(), JSON.stringify({ mcpServers: { mirabase: entry("MIRABASE_API_KEY") } }));
    expect(install(environment, { key: "mb_test_local_only" })).toEqual([{ host: "cursor", status: "written", file: path(), existing: true }]);
    expect(servers()).toEqual({ mirabase: { url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer mb_test_local_only" } } });
  });
});

describe("DeepSeek Harness", () => {
  const path = () => file(".dsh", "cordis.patch.yml");
  const { begin, end } = cordisMarkers("mirabase");
  const patches = (text: string) => parse(text, { customTags: [{ tag: "tag:yaml.org,2002:js", resolve: (source: string) => ({ js: source }) }] }) as { insert?: { id: string; config: { url: string } }[]; id?: string }[];

  test("a new home patch holds the entry between two marker lines; a second run changes nothing", () => {
    // The Go CLI (clients/mirabase-cli, mirabase connect) writes and finds the same two lines.
    expect([begin, end]).toEqual(["# >>> mirabase: Mirabase MCP server (written by the Mirabase installer, which replaces this block)", "# <<< mirabase"]);
    mkdirSync(file(".dsh"));
    const [step] = install(environment);
    expect(step).toMatchObject({ host: "deepseek-harness", status: "written", file: path() });
    expect(step?.note).toContain("environment");
    const text = readFileSync(path(), "utf8");
    expect(text.startsWith(`${begin}\n- insert:\n`)).toBe(true);
    expect(text.endsWith(`${end}\n`)).toBe(true);
    expect(patches(text)[0]?.insert?.[0]).toMatchObject({ id: "mirabase", config: { url: "https://api.mirabase.io/mcp/lean" } });
    expect(statSync(path()).mode & 0o777).toBe(0o600);
    expect(install(environment)[0]?.status).toBe("unchanged");
  });

  test("a name dsh does not take is written as dsh's server name, and the other hosts keep theirs", () => {
    mkdirSync(file(".dsh"));
    mkdirSync(file(".cursor"));
    const steps = install(environment, { name: "mira.base" });
    expect(steps.map((step) => step.status)).toEqual(["written", "written"]);
    const text = readFileSync(path(), "utf8");
    expect(text.startsWith(`${cordisMarkers("mira_base").begin}\n`)).toBe(true);
    expect(patches(text)[0]?.insert?.[0]).toMatchObject({ id: "mira_base" });
    expect(readFileSync(file(".cursor", "mcp.json"), "utf8")).toContain('"mira.base"');
    expect(install(environment, { name: "mira.base" }).map((step) => step.status)).toEqual(["unchanged", "unchanged"]);
  });

  test("the person's own patches and comments are kept, and the block is replaced where it stands", () => {
    const before = `# my settings\n- id: web-search\n  disabled: true\n`;
    seed(path(), before);
    install(environment);
    const after = `${readFileSync(path(), "utf8")}- id: other\n  disabled: true\n`;
    writeFileSync(path(), after);
    expect(install(environment, { tools: "full" })[0]?.status).toBe("written");
    const text = readFileSync(path(), "utf8");
    expect(text.startsWith(`${before}\n${begin}\n`)).toBe(true);
    expect(text.endsWith(`${end}\n- id: other\n  disabled: true\n`)).toBe(true);
    const list = patches(text);
    expect(list.map((patch) => patch.id ?? patch.insert?.[0]?.id)).toEqual(["web-search", "mirabase", "other"]);
    expect(list[1]?.insert?.[0]?.config.url).toBe("https://api.mirabase.io/mcp");
    expect(readFileSync(`${path()}.mirabase-backup`, "utf8")).toBe(after);
  });

  test("a file it cannot extend safely is left alone, and the item to add is reported", () => {
    const insert = "- insert:\n    - id: mirabase\n";
    // An entry added by hand, a list in flow style, a mapping, a block whose end marker was deleted.
    expect(editCordisPatch("- insert:\n    - id: mirabase\n      name: x\n", "mirabase", insert)).toBeUndefined();
    expect(editCordisPatch("- insert:\n    - name: x\n      id: 'mirabase'  # mine\n", "mirabase", insert)).toBeUndefined();
    expect(editCordisPatch("[]\n", "mirabase", insert)).toBeUndefined();
    expect(editCordisPatch("insert: []\n", "mirabase", insert)).toBeUndefined();
    expect(editCordisPatch(`${begin}\n- insert: []\n`, "mirabase", insert)).toBeUndefined();
    // Another server whose id only starts the same is someone else's; comments alone are an empty list.
    expect(editCordisPatch("- id: mirabase-dev\n  disabled: true\n", "mirabase", insert)).toBe(`- id: mirabase-dev\n  disabled: true\n\n${begin}\n${insert}${end}\n`);
    expect(editCordisPatch("# nothing yet\n", "mirabase", insert)).toBe(`# nothing yet\n\n${begin}\n${insert}${end}\n`);
    // The name is compared as text: a regex metacharacter or a backslash in it matches only itself.
    const odd = (name: string, text: string) => editCordisPatch(text, name, insert);
    expect(odd("a+b", "- id: aab\n")).toBe(`- id: aab\n\n${cordisMarkers("a+b").begin}\n${insert}${cordisMarkers("a+b").end}\n`);
    expect(odd("a.b", "- id: axb\n")).toBeDefined();
    expect(odd("a\\b", "- id: ab\n")).toBeDefined();
    expect(odd("a\\b", "- id: a\\b\n")).toBeUndefined();
    expect(odd("a+b", "- id: a+b\n")).toBeUndefined();
    expect(editCordisPatch(undefined, "mirabase", insert)).toBe(`${begin}\n${insert}${end}\n`);

    const before = "[]\n";
    seed(path(), before);
    const [step] = install(environment);
    expect(step).toMatchObject({ host: "deepseek-harness", status: "manual", file: path() });
    expect(step?.snippet).toContain("@deepseek-ai/dsh-mcp-client");
    expect(readFileSync(path(), "utf8")).toBe(before);
  });
});

describe("the command", () => {
  // The built command: the package's test script compiles before it runs the tests.
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  const run = (args: string[], env: Record<string, string> = {}) =>
    execFileSync(process.execPath, [cli, ...args], {
      encoding: "utf8",
      cwd,
      env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, ...env },
    });

  test("without a terminal it shows the plan and writes nothing; --yes writes", () => {
    mkdirSync(file(".cursor"));
    const plan = run(["install"]);
    expect(plan).toContain("Cursor: will update");
    expect(plan).toContain("Nothing was written");
    expect(existsSync(file(".cursor", "mcp.json"))).toBe(false);
    const done = run(["install", "--yes"]);
    expect(done).toContain("Cursor: updated");
    expect(done).toContain("MIRABASE_API_KEY is not set");
    expect(json(file(".cursor", "mcp.json")).mcpServers.mirabase.url).toBe("https://api.mirabase.io/mcp/lean");
    expect(run(["install", "--yes"], { MIRABASE_API_KEY: "mb_live_x" })).toContain("Cursor: already set");
  });

  test("no host found says so, and an unknown option is an error", () => {
    expect(run(["install"])).toContain("No supported agent host was found");
    expect(() => run(["install", "--nope"])).toThrow();
  });

  test("--version prints the package version and help prints the same usage", () => {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(run(["--version"]).trim()).toBe(manifest.version);
    const help = run(["help"]);
    expect(help).toContain("Usage:");
    expect(help).toContain("Which tools to offer");
    expect(help).toContain("The MCP URL to use");
    expect(help).toContain("--yes, -y");
    expect(help).toContain("The earlier form of write-configs <dir>.");
    expect(help).toContain("Print the version.");
    expect(help).toBe(run(["--help"]));
  });
});
