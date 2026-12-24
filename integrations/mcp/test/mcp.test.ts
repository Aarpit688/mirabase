import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { parseDocument } from "yaml";

import {
  claudeCodeCommand,
  claudeCodeProjectConfig,
  claudeDesktopConfig,
  codexAddCommand,
  codexConfigToml,
  cursorInstallLink,
  cursorServer,
  deepseekHarnessInsert,
  deepseekHarnessName,
  deepseekHarnessPatch,
  devinServer,
  HOSTS,
  hostFiles,
  installAssets,
  vscodeAddCommand,
  vscodeConfig,
  vscodeInstallLink,
  vscodeWorkspaceConfig,
  windsurfServer,
  writeConfigs,
} from "../src/index.js";

describe("Cursor", () => {
  test("the deeplink carries the server object, base64, without a key", () => {
    const link = new URL(cursorInstallLink());
    expect(`${link.protocol}//${link.host}${link.pathname}`).toBe("cursor://anysphere.cursor-deeplink/mcp/install");
    expect(link.searchParams.get("name")).toBe("mirabase");
    const config = JSON.parse(Buffer.from(link.searchParams.get("config") ?? "", "base64").toString("utf8"));
    expect(config).toEqual({
      url: "https://api.mirabase.io/mcp/lean",
      headers: { Authorization: "Bearer ${env:MIRABASE_AUTH}" },
    });
  });

  // Cursor's Agents Window does not pass on a name that ends in _KEY, _TOKEN or _SECRET, and the server answered 401.
  test("the entry names MIRABASE_AUTH unless keyEnv names a variable; no other host's does", () => {
    expect(cursorServer().headers?.Authorization).toBe("Bearer ${env:MIRABASE_AUTH}");
    expect(cursorServer({ keyEnv: "AGENT_AUTH" }).headers?.Authorization).toBe("Bearer ${env:AGENT_AUTH}");
    expect(cursorServer({ keyEnv: "AGENT_KEY" }).headers?.Authorization).toBe("Bearer ${env:AGENT_KEY}");
    const { cursor, ...others } = installAssets();
    expect(JSON.stringify(cursor)).not.toContain("MIRABASE_API_KEY");
    expect(JSON.stringify(others)).not.toContain("MIRABASE_AUTH");
  });
});

describe("VS Code", () => {
  test("the install link is URL-encoded JSON with the name and an http server", () => {
    const link = vscodeInstallLink({ url: "http://127.0.0.1:4379/mcp" });
    expect(link.startsWith("vscode:mcp/install?")).toBe(true);
    expect(JSON.parse(decodeURIComponent(link.slice("vscode:mcp/install?".length)))).toEqual({
      name: "mirabase",
      type: "http",
      url: "http://127.0.0.1:4379/mcp",
      headers: { Authorization: "Bearer ${env:MIRABASE_API_KEY}" },
    });
    expect(vscodeInstallLink({ insiders: true }).startsWith("vscode-insiders:mcp/install?")).toBe(true);
    expect(vscodeAddCommand()).toBe(
      `code --add-mcp '{"name":"mirabase","type":"http","url":"https://api.mirabase.io/mcp/lean","headers":{"Authorization":"Bearer \${env:MIRABASE_API_KEY}"}}'`,
    );
  });

  // VS Code's default agent drops an entry with ${input:…} without a word, so no file may ask for the key.
  test("no file asks for the key: .mcp.json names the variable, and so does the older .vscode/mcp.json", () => {
    expect(vscodeConfig()).toEqual({
      mcpServers: { mirabase: { type: "http", url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer ${MIRABASE_API_KEY}" } } },
    });
    expect(vscodeWorkspaceConfig()).toEqual({
      inputs: [],
      servers: { mirabase: { type: "http", url: "https://api.mirabase.io/mcp/lean", headers: { Authorization: "Bearer ${env:MIRABASE_API_KEY}" } } },
    });
    expect(JSON.stringify([installAssets(), hostFiles()])).not.toContain("${input:");
  });
});

describe("Claude", () => {
  test("Claude Code: the CLI command and the .mcp.json entry", () => {
    expect(claudeCodeCommand({ scope: "user" })).toBe(
      'claude mcp add --transport http --scope user mirabase https://api.mirabase.io/mcp/lean --header "Authorization: Bearer $MIRABASE_API_KEY"',
    );
    expect(claudeCodeProjectConfig().mcpServers.mirabase).toEqual({
      type: "http",
      url: "https://api.mirabase.io/mcp/lean",
      headers: { Authorization: "Bearer ${MIRABASE_API_KEY}" },
    });
  });

  test("Claude Desktop goes through a pinned mcp-remote, with --allow-http only for a local URL", () => {
    const remote = claudeDesktopConfig().mcpServers.mirabase;
    expect(remote?.args).toEqual(["-y", "mcp-remote@0.16.6", "https://api.mirabase.io/mcp/lean", "--header", "Authorization:${AUTH_HEADER}"]);
    expect(claudeDesktopConfig({ url: "http://127.0.0.1:4379/mcp" }).mcpServers.mirabase?.args).toContain("--allow-http");
  });
});

test("refuses a plain-http remote URL and odd names", () => {
  expect(() => cursorInstallLink({ url: "http://api.example.com/mcp" })).toThrow(/https/u);
  expect(() => cursorInstallLink({ name: "a b" })).toThrow(/name/u);
  expect(() => cursorInstallLink({ keyEnv: "$(rm -rf /)" })).toThrow(/environment/u);
});

// The URL went into the shell commands unquoted, and a user name or password in it was kept.
test("the shell reads each command's URL and JSON as one word, whatever they contain", () => {
  const words = (command: string, prefix: string) =>
    execFileSync("sh", ["-c", `printf '%s\\n' ${command.slice(prefix.length)}`], { encoding: "utf8", env: { MIRABASE_API_KEY: "k" } })
      .trimEnd()
      .split("\n");
  // Harmless if it ever ran: it only prints.
  const url = "https://api.example.com/mcp;echo${IFS}injected|cat;#?q='$(echo injected)'";
  expect(words(claudeCodeCommand({ url }), "claude mcp add ")).toEqual(["--transport", "http", "mirabase", url, "--header", "Authorization: Bearer k"]);
  const added = words(vscodeAddCommand({ url }), "code --add-mcp ");
  expect(added).toHaveLength(1);
  expect(JSON.parse(added[0] as string)).toMatchObject({ name: "mirabase", url });
  // The commands for the hosted API read as before.
  expect(claudeCodeCommand()).toBe('claude mcp add --transport http mirabase https://api.mirabase.io/mcp/lean --header "Authorization: Bearer $MIRABASE_API_KEY"');
  expect(() => cursorInstallLink({ url: "https://user:pw@api.example.com/mcp" })).toThrow(/user name or password/u);
});

test("no asset contains anything that looks like a key", () => {
  expect(JSON.stringify(installAssets())).not.toMatch(/mb_(live|test)_/u);
});

describe("Codex and Windsurf", () => {
  test("Codex: a TOML table that names the variable, and the same as a command", () => {
    expect(codexConfigToml()).toBe('[mcp_servers.mirabase]\nurl = "https://api.mirabase.io/mcp/lean"\nbearer_token_env_var = "MIRABASE_API_KEY"\n');
    expect(codexAddCommand()).toBe("codex mcp add mirabase --url https://api.mirabase.io/mcp/lean --bearer-token-env-var MIRABASE_API_KEY");
  });

  test("Devin Desktop: url with the key from the environment; serverUrl in the file older Windsurf versions read", () => {
    const headers = { Authorization: "Bearer ${env:MIRABASE_API_KEY}" };
    expect(devinServer()).toEqual({ url: "https://api.mirabase.io/mcp/lean", headers });
    expect(windsurfServer()).toEqual({ serverUrl: "https://api.mirabase.io/mcp/lean", headers });
    expect(installAssets().windsurf.config.mcpServers.mirabase).toEqual(devinServer());
  });
});

describe("DeepSeek Harness", () => {
  /** The patch as dsh's Cordis loader reads it: a YAML list, with `!!js` scalars kept as expressions. */
  const patch = (text: string) => {
    const document = parseDocument(text, { customTags: [{ tag: "tag:yaml.org,2002:js", resolve: (source: string) => ({ js: source }) }] });
    expect(document.errors).toEqual([]);
    return document.toJS() as { insert: { id: string; name: string; config: Record<string, any> }[] }[];
  };

  test("one dsh-mcp-client entry over Streamable HTTP; the key is read from the environment when the entry starts", () => {
    const [layer] = patch(deepseekHarnessPatch());
    expect(layer?.insert).toEqual([
      {
        id: "mirabase",
        name: "@deepseek-ai/dsh-mcp-client",
        config: {
          serverName: "mirabase",
          transport: "streamable-http",
          url: "https://api.mirabase.io/mcp/lean",
          headers: { Authorization: { js: '`Bearer ${process.env.MIRABASE_API_KEY ?? ""}`' } },
        },
      },
    ]);
    // The expression dsh evaluates: the key from the environment, and an empty bearer (refused) when it is unset.
    const header = (env: Record<string, string>) => new Function("process", `return ${layer?.insert[0]?.config.headers.Authorization.js}`)({ env });
    expect(header({ MIRABASE_API_KEY: "k" })).toBe("Bearer k");
    expect(header({})).toBe("Bearer ");
    expect(deepseekHarnessInsert({ keyEnv: "AGENT_KEY", tools: "full" })).toContain("process.env.AGENT_KEY");
    expect(patch(deepseekHarnessInsert({ tools: "full" }))[0]?.insert[0]?.config.url).toBe("https://api.mirabase.io/mcp");
  });

  test("a URL with quotes or a hash stays one YAML string; a name dsh does not take is mapped into its alphabet", () => {
    const url = "https://api.example.com/mcp?q='x'#\"y\"";
    expect(patch(deepseekHarnessInsert({ url }))[0]?.insert[0]?.config.url).toBe(url);
    expect(deepseekHarnessInsert({ url: "https://api.example.com/mcp?q=\u2028" })).toContain('url: "https://api.example.com/mcp?q=\\u2028"');
    expect(deepseekHarnessInsert({ name: "mirabase-full" })).toContain("serverName: mirabase-full");
    expect(patch(deepseekHarnessInsert({ name: "mira.base" }))[0]?.insert[0]).toMatchObject({ id: "mira_base", config: { serverName: "mira_base" } });
    expect(deepseekHarnessName("m".repeat(64))).toBe("m".repeat(32));
    // The other hosts' files are still written for a name only they take.
    expect(hostFiles({ name: "mira.base" }).cursor["mcp.json"]).toContain('"mira.base"');
    expect(hostFiles({ name: "mira.base" })["deepseek-harness"]["mirabase.cordis.yml"]).toContain("serverName: mira_base");
  });
});

describe("lean by default, full on request", () => {
  test("tools and apiUrl choose the endpoint; url spells it out", () => {
    expect(claudeCodeProjectConfig().mcpServers.mirabase?.url).toBe("https://api.mirabase.io/mcp/lean");
    expect(claudeCodeProjectConfig({ tools: "full" }).mcpServers.mirabase?.url).toBe("https://api.mirabase.io/mcp");
    expect(claudeCodeProjectConfig({ apiUrl: "http://127.0.0.1:4379/" }).mcpServers.mirabase?.url).toBe("http://127.0.0.1:4379/mcp/lean");
    expect(claudeCodeProjectConfig({ url: "https://api.mirabase.io/mcp?toolsets=core" }).mcpServers.mirabase?.url).toBe("https://api.mirabase.io/mcp?toolsets=core");
    expect(() => claudeCodeProjectConfig({ tools: "tiny" as "lean" })).toThrow(/lean/u);
  });
});

test("the committed hosts/ files match what the code generates, and every host has a README", () => {
  const dir = mkdtempSync(join(tmpdir(), "mirabase-mcp-"));
  // The agent's key in AGENT_KEY, and for Cursor in its copy AGENT_AUTH, as in docs/mcp.md and examples/mcp-setup
  // (`pnpm hosts` writes them this way).
  writeConfigs(dir, { keyEnv: "AGENT_AUTH" }, ["cursor"]);
  expect(readdirSync(dir)).toEqual(["cursor"]);
  writeConfigs(dir, { keyEnv: "AGENT_KEY" }, HOSTS.filter((host) => host !== "cursor"));
  const committed = fileURLToPath(new URL("../hosts", import.meta.url));
  expect(readdirSync(dir).sort()).toEqual([...HOSTS].sort());
  for (const [host, files] of Object.entries(hostFiles({ keyEnv: "AGENT_KEY" }))) {
    for (const file of Object.keys(files)) {
      expect(readFileSync(join(committed, host, file), "utf8"), `${host}/${file}`).toBe(readFileSync(join(dir, host, file), "utf8"));
    }
    const readme = readFileSync(join(committed, host, "README.md"), "utf8");
    // Each README names its files and says how to get the full tool list.
    for (const file of Object.keys(files)) expect(readme, `${host}/README.md mentions ${file}`).toContain(file);
    expect(readme).toContain("/mcp/lean");
    expect(readme).not.toMatch(/mb_(live|test)_/u);
    expect(readme, `${host}/README.md names the variable the files use`).not.toContain("MIRABASE_API_KEY");
  }
});

test("the package README, which is published as it stands, keeps up with the self-hosted console and the key variable", () => {
  const readme = readFileSync(fileURLToPath(new URL("../README.md", import.meta.url)), "utf8");
  // 0.11.4 shipped a README that said a self-hosted server has no web console, and hosts/ files that named MIRABASE_API_KEY.
  expect(readme).not.toMatch(/\bno\s+(?:web\s+)?(?:console|UI)\b/iu);
  expect(readme).toContain("AGENT_KEY");
});
