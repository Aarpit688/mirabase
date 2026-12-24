// Runs configure.mjs in a throwaway directory: no network, no engine, no key.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const configure = join(here, "configure.mjs");
const ROOT_KEY = "mb_root_should_not_leak";
const AGENT_KEY = "mb_agent_should_not_leak";
const directories = [];

afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop(), { recursive: true, force: true });
});

function tempDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "mcp-setup-"));
  directories.push(directory);
  return directory;
}

function environment(overrides) {
  const env = { ...process.env, MIRABASE_API_KEY: ROOT_KEY, AGENT_KEY };
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  return env;
}

function configureIn(env) {
  const cwd = tempDirectory();
  const stdout = execFileSync(process.execPath, [configure], { cwd, env, encoding: "utf8" });
  return { cwd, stdout };
}

const readConfig = (cwd, path) => JSON.parse(readFileSync(join(cwd, path), "utf8"));
const onlyServer = (config) => Object.values(config.mcpServers)[0];

test("writes the client configs for the API in MIRABASE_API_URL without the key", () => {
  const { cwd, stdout } = configureIn(environment({ MIRABASE_API_URL: "http://127.0.0.1:4010/" }));

  const claude = readConfig(cwd, ".mcp.json");
  const cursor = readConfig(cwd, ".cursor/mcp.json");

  for (const config of [claude, cursor]) {
    assert.equal(onlyServer(config).url, "http://127.0.0.1:4010/mcp");
  }
  assert.equal(onlyServer(claude).headers.Authorization, "Bearer ${AGENT_KEY}");
  // Cursor's Agents Window does not pass on a name that ends in _KEY: the entry names a copy, and stdout has the line that sets it.
  assert.equal(onlyServer(cursor).headers.Authorization, "Bearer ${env:AGENT_AUTH}");
  assert.ok(stdout.includes('export AGENT_AUTH="$AGENT_KEY"'));

  // VS Code reads .mcp.json too, and its default agent loads no server that asks for its key.
  assert.ok(!existsSync(join(cwd, ".vscode")));
  assert.ok(!stdout.includes("vscode:"));

  const written = [claude, cursor].map((config) => JSON.stringify(config)).join("\n");
  for (const text of [written, stdout]) {
    assert.ok(!text.includes(ROOT_KEY), "the root key must not reach a client or stdout");
    assert.ok(!text.includes(AGENT_KEY), "the agent key value must not reach a client or stdout");
  }
});

test("defaults to the hosted API when MIRABASE_API_URL is unset", () => {
  const { cwd } = configureIn(environment({ MIRABASE_API_URL: undefined }));

  for (const path of [".mcp.json", ".cursor/mcp.json"]) {
    assert.equal(onlyServer(readConfig(cwd, path)).url, "https://api.mirabase.io/mcp");
  }
});
