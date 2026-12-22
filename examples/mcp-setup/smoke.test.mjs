// Runs smoke.mjs and ../quickstart.sh against addresses the key must not reach: no engine, no request leaves this machine.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const KEY = "mb_agent_should_not_leak";
const REFUSED = [
  "http://kb.example.com",
  "http://10.0.0.5:4010",
  "http://127.0.0.1.example.com",
  "http://localhost@kb.example.com",
  "ftp://127.0.0.1",
];
const ALLOWED = ["https://kb.example.com", "http://localhost:4010", "http://127.0.0.2:4010", "http://[::1]:4010/"];

/** Runs a command to its end; it never rejects, because a non-zero exit is what most of these tests expect. */
const run = (command, args, env) =>
  new Promise((resolve) => {
    execFile(command, args, { env: { ...process.env, ...env }, encoding: "utf8", timeout: 20_000 }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, output: stdout + stderr });
    });
  });

// Replaces fetch before smoke.mjs runs: each request is printed instead of sent.
const PRINT_FETCH = `data:text/javascript,${encodeURIComponent('globalThis.fetch = async (url) => { console.log("REQUEST " + url); throw new Error("offline"); };')}`;
const smokeOffline = (url) => run(process.execPath, ["--import", PRINT_FETCH, join(here, "smoke.mjs")], { MIRABASE_API_URL: url, AGENT_KEY: KEY });

test("smoke.mjs sends the key only to https or to plain http on this machine", async () => {
  for (const url of [...REFUSED, "not a url", "https://user:pw-secret@kb.example.com", "https://kb.example.com/?token=pw-secret", "https://kb.example.com#"]) {
    const { code, output } = await smokeOffline(url);
    assert.equal(code, 1, url);
    assert.match(output, /MIRABASE_API_URL (?:must|is not)/u, url);
    assert.doesNotMatch(output, /REQUEST|pw-secret|mb_agent/u, url);
  }
  for (const url of ALLOWED) {
    assert.ok((await smokeOffline(url)).output.includes(`REQUEST ${url.replace(/\/$/u, "")}/mcp\n`), url);
  }
});

test("smoke.mjs follows no redirect with the key, over MCP or REST", async () => {
  for (const redirected of ["initialize", "HEAD"]) {
    const elsewhere = [];
    const other = http.createServer((req, res) => {
      elsewhere.push(`${req.method} ${req.url}`);
      res.end("{}");
    });
    await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
    const seen = [];
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        const message = raw ? JSON.parse(raw) : { method: req.method };
        seen.push(message.method);
        if (message.method === redirected) {
          res.writeHead(307, { location: `http://127.0.0.1:${other.address().port}/elsewhere` });
          res.end();
          return;
        }
        const tools = ["mira.files.write", "mira.files.read", "mira.search", "mira.whoami"].map((name) => ({ name }));
        const result = message.method === "tools/list" ? { tools } : { structuredContent: {} };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { code } = await run(process.execPath, [join(here, "smoke.mjs")], { MIRABASE_API_URL: `http://127.0.0.1:${server.address().port}`, AGENT_KEY: KEY });
      assert.equal(code, 1, redirected);
      assert.equal(seen.at(-1), redirected);
      assert.deepEqual(elsewhere, [], redirected);
    } finally {
      server.close();
      other.close();
    }
  }
});

test("quickstart.sh sends the key only to https or to plain http on this machine", { skip: process.platform === "win32" }, async () => {
  const bin = mkdtempSync(join(tmpdir(), "quickstart-"));
  const log = join(bin, "requests");
  try {
    // A curl that records its arguments instead of sending anything.
    writeFileSync(join(bin, "curl"), `#!/bin/sh\necho "$@" >>"${log}"\nexit 22\n`);
    chmodSync(join(bin, "curl"), 0o755);
    const quickstart = (url) =>
      run("bash", [join(here, "..", "quickstart.sh")], { PATH: `${bin}${delimiter}${process.env.PATH}`, MIRABASE_API_URL: url, MIRABASE_API_KEY: KEY });
    for (const url of REFUSED) {
      const { code, output } = await quickstart(url);
      assert.equal(code, 1, url);
      assert.match(output, /MIRABASE_API_URL must be https/u, url);
      assert.ok(!existsSync(log), url);
    }
    for (const url of ALLOWED) {
      await quickstart(url);
      assert.ok(readFileSync(log, "utf8").includes(`${url}/v2/spaces/default/files`), url);
      rmSync(log);
    }
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});
