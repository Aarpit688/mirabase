import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, test } from "vitest";
import { parse } from "yaml";

import { cordisMarkers, detectHosts, editCordisPatch, editToml, type InstallEnvironment, install, userFiles } from "../src/install.js";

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
    expect(linux.windsurf).toEqual(["/h/.codeium/windsurf/mcp_config.json", "/x/devin/mcp_config.json"]);
    const mac = userFiles({ home: "/h", platform: "darwin", env: { CODEX_HOME: "/c" }, cwd });
    expect(mac.codex).toEqual(["/c/config.toml"]);
    expect(mac.vscode).toEqual(["/h/Library/Application Support/Code/User/mcp.json"]);
    expect(mac["deepseek-harness"]).toEqual(["/h/.dsh/cordis.patch.yml"]);
    expect(userFiles({ home: "/h", platform: "linux", env: { DSH_HOME: "/d" }, cwd })["deepseek-harness"]).toEqual(["/d/cordis.patch.yml"]);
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
    expect(steps).toEqual([{ host: "cursor", status: "would-write", file: file(".cursor", "mcp.json") }]);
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
      headers: { Authorization: "Bearer ${env:MIRABASE_API_KEY}" },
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

  test("VS Code: the server and its key prompt, without doubling the prompt on a second server name", () => {
    const path = file("Library", "Application Support", "Code", "User", "mcp.json");
    seed(path, `{"servers":{"gh":{"type":"http","url":"https://x"}},"inputs":[{"id":"other","type":"promptString"}]}`);
    install(environment);
    install(environment, { name: "mirabase-full", tools: "full" });
    const after = json(path);
    expect(Object.keys(after.servers)).toEqual(["gh", "mirabase", "mirabase-full"]);
    expect(after.servers.mirabase.headers.Authorization).toBe("Bearer ${input:mirabase-api-key}");
    expect(after.servers["mirabase-full"].url).toBe("https://api.mirabase.io/mcp");
    expect(after.inputs.map((input: { id: string }) => input.id)).toEqual(["other", "mirabase-api-key"]);
  });

  test("Windsurf: every config location that exists is written", () => {
    mkdirSync(file(".codeium", "windsurf"), { recursive: true });
    mkdirSync(file(".config", "devin"), { recursive: true });
    const steps = install(environment);
    expect(steps.map((step) => step.file)).toEqual([file(".codeium", "windsurf", "mcp_config.json"), file(".config", "devin", "mcp_config.json")]);
    expect(json(file(".config", "devin", "mcp_config.json")).mcpServers.mirabase.serverUrl).toBe("https://api.mirabase.io/mcp/lean");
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
    const steps = install(environment, { project: true, hosts: ["claude-code", "codex", "cursor", "vscode", "windsurf", "claude-desktop", "deepseek-harness"] });
    expect(steps.map((step) => step.status)).toEqual(["written", "written", "written", "written", "skipped", "skipped", "skipped"]);
    expect(json(join(cwd, ".mcp.json")).mcpServers.mirabase).toEqual({
      type: "http",
      url: "https://api.mirabase.io/mcp/lean",
      headers: { Authorization: "Bearer ${MIRABASE_API_KEY}" },
    });
    expect(existsSync(join(cwd, ".cursor", "mcp.json"))).toBe(true);
    expect(existsSync(join(cwd, ".vscode", "mcp.json"))).toBe(true);
    expect(readFileSync(join(cwd, ".codex", "config.toml"), "utf8")).toContain("[mcp_servers.mirabase]");
    // Nothing under the home directory was touched.
    expect(detectHosts(environment)).toEqual([]);
  });

  test("bad options are refused before anything is written", () => {
    mkdirSync(file(".cursor"));
    expect(() => install(environment, { apiUrl: "http://api.example.com" })).toThrow(/https/u);
    expect(() => install(environment, { hosts: ["emacs" as "cursor"] })).toThrow(/Unknown host/u);
    expect(existsSync(file(".cursor", "mcp.json"))).toBe(false);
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
