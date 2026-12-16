import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { applyPlan, mergePlans, placementProblem, planLetta, planMem0, planZep, readState, type Target, writeState } from "../src/index.js";

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const now = new Date("2026-11-26T00:00:00Z");

interface Call {
  readonly space: string;
  readonly method: string;
  readonly args: unknown[];
}

/** A stand-in for the Mirabase client that records what it is asked to write. */
function recorder(fail?: (call: Call) => unknown) {
  const calls: Call[] = [];
  const made: string[] = [];
  const at = (space: string): Target => {
    const record = (method: string) => async (...args: unknown[]) => {
      const call = { space, method, args };
      const error = fail?.(call);
      if (error !== undefined) throw error;
      calls.push(call);
      return {};
    };
    return {
      memories: { create: record("memories.create") },
      entries: { ingest: record("entries.ingest") },
      conversations: { add: record("conversations.add") },
      files: { write: record("files.write") },
      space: (id) => at(id),
      spaceFor: async (externalId) => {
        made.push(externalId);
        return at(`for:${externalId}`);
      },
    };
  };
  return { target: at("default"), calls, made };
}

describe("placement", () => {
  test("several users in one file need a decision; one user does not", () => {
    const several = planMem0(fixture("mem0-list.json"), { now });
    expect(placementProblem(several, {})).toContain("3 different users");
    expect(placementProblem(several, { spacePerOwner: true })).toBeUndefined();
    expect(placementProblem(several, { space: "spc_1" })).toBeUndefined();
    expect(placementProblem(several, { space: "spc_1", spacePerOwner: true })).toContain("not both");
    expect(placementProblem(planMem0(fixture("mem0-array.json"), { now }), {})).toBeUndefined();
  });

  test("applyPlan refuses before writing anything", async () => {
    const { target, calls } = recorder();
    await expect(applyPlan(target, planMem0(fixture("mem0-list.json"), { now }))).rejects.toThrow(/different users/u);
    expect(calls).toEqual([]);
  });
});

describe("applying a plan", () => {
  test("a Space per user, each memory with its idempotency key", async () => {
    const { target, calls, made } = recorder();
    const plan = planMem0(fixture("mem0-list.json"), { now });
    const report = await applyPlan(target, plan, { spacePerOwner: true, spacePrefix: "mem0:" });
    expect(report).toEqual({ written: 4, alreadyDone: 0, failed: [] });
    expect(made).toEqual(["mem0:nora", "mem0:omar", "mem0:agent:helpdesk"]);
    expect(calls.map((call) => [call.space, call.method])).toEqual([
      ["for:mem0:nora", "memories.create"],
      ["for:mem0:nora", "memories.create"],
      ["for:mem0:omar", "memories.create"],
      ["for:mem0:agent:helpdesk", "memories.create"],
    ]);
    expect(calls[0]?.args).toEqual([{ scope: "project", kind: "preference", text: "Prefers window seats on long flights" }, { idempotencyKey: plan.items[0]?.key }]);
  });

  test("conversations, texts and files carry where they came from; credentials are redacted unless told otherwise", async () => {
    const { target, calls } = recorder();
    const plan = mergePlans([planZep(fixture("zep-bundle.json")), planZep(fixture("zep-thread-v3.json"), { name: "friday" })]);
    await applyPlan(target, plan, { space: "spc_nora" });
    expect(calls.map((call) => [call.space, call.method])).toEqual([
      ["spc_nora", "conversations.add"],
      ["spc_nora", "memories.create"],
      ["spc_nora", "entries.ingest"],
      ["spc_nora", "conversations.add"],
    ]);
    expect(calls[0]?.args[1]).toMatchObject({ sessionId: "zep-trip-planning", redactSecrets: true, metadata: { imported_from: "zep", source_id: "zep-trip-planning" } });
    expect(calls[2]?.args[0]).toMatchObject({ kind: "text", title: "Zep episode: packing note", occurred_at: "2026-06-02T00:00:00.000Z", redact_secrets: true });

    const letta = recorder();
    await applyPlan(letta.target, planLetta(fixture("letta-agent-file.json")), { redactSecrets: false });
    expect(letta.calls.map((call) => call.method)).toEqual(["files.write", "files.write", "conversations.add", "files.write"]);
    expect(letta.calls[0]?.args.slice(0, 2)).toEqual(["/imports/letta/Travel-Buddy/human.md", "Name: Nora. Vegetarian. Prefers early dinners.\n"]);
    expect(letta.calls[2]?.args[1]).toMatchObject({ redactSecrets: false });
  });

  test("a session id that exceeds the metadata byte limit still identifies the conversation", async () => {
    const { target, calls } = recorder();
    const id = "旅".repeat(84); // 256 UTF-8 bytes with the zep- prefix.
    const messages = [{ role: "user", content: "Window seat" }];
    const plan = planZep({ threads: [{ thread_id: id, messages }, { thread_id: `${id}a`, messages }] });
    await applyPlan(target, plan);
    expect(calls.map((call) => call.args[1])).toMatchObject([
      { sessionId: `zep-${id}`, metadata: { imported_from: "zep", source_id: `zep-${id}` } },
      { sessionId: `zep-${id}a`, metadata: { imported_from: "zep" } },
    ]);
    expect(calls[1]?.args[1]).not.toHaveProperty("metadata.source_id");
  });

  test("a second run with the saved state writes nothing; a new row in the export is the only write", async () => {
    const done = new Set<string>();
    const first = recorder();
    await applyPlan(first.target, planMem0(fixture("mem0-array.json"), { now }), { done });
    expect(first.calls).toHaveLength(2);
    const second = recorder();
    expect(await applyPlan(second.target, planMem0(fixture("mem0-array.json"), { now }), { done })).toEqual({ written: 0, alreadyDone: 2, failed: [] });
    expect(second.calls).toEqual([]);
    const grown = [...(fixture("mem0-array.json") as unknown[]), { id: "a9", memory: "Has a cat named Miso", user_id: "nora" }];
    const third = recorder();
    expect((await applyPlan(third.target, planMem0(grown, { now }), { done })).written).toBe(1);
    expect(third.calls[0]?.args[0]).toMatchObject({ text: "Has a cat named Miso" });
  });

  test("one failed item does not stop the rest, and is not marked done", async () => {
    const done = new Set<string>();
    const { target, calls } = recorder((call) => ((call.args[0] as { text?: string }).text === "Is allergic to shellfish" ? Object.assign(new Error("too many requests"), { status: 429 }) : undefined));
    const plan = planMem0(fixture("mem0-list.json"), { now });
    const report = await applyPlan(target, plan, { spacePerOwner: true, done });
    expect(report.written).toBe(3);
    expect(report.failed).toMatchObject([{ type: "memory", sourceId: "7b1f3c1e-0001-4a10-9a01-000000000002", message: "too many requests" }]);
    expect(calls).toHaveLength(3);
    expect(done.has(plan.items[1]?.key ?? "")).toBe(false);
  });

  test("a refused key stops the run at once", async () => {
    const { target, calls } = recorder(() => Object.assign(new Error("invalid key"), { status: 401 }));
    const report = await applyPlan(target, planMem0(fixture("mem0-array.json"), { now }));
    expect(report).toMatchObject({ written: 0, stopped: "invalid key" });
    expect(report.failed).toHaveLength(1);
    expect(calls).toEqual([]);
  });

  test("a failure to save progress stops the run after the successful write", async () => {
    const { target, calls } = recorder();
    const plan = planMem0(fixture("mem0-array.json"), { now });
    const done = new Set<string>();
    const error = new Error("disk full");
    await expect(applyPlan(target, plan, { done, onWritten: () => { throw error; } })).rejects.toBe(error);
    expect(calls).toHaveLength(1);
    expect([...done]).toEqual([plan.items[0]?.key]);
    expect(await applyPlan(target, plan, { done })).toEqual({ written: 1, alreadyDone: 1, failed: [] });
    expect(calls.map((call) => call.method)).toEqual(["memories.create", "entries.ingest"]);
  });

  test("saving progress leaves an unrelated sibling file intact", () => {
    const file = join(mkdtempSync(join(tmpdir(), "mirabase-migrate-")), "state.json");
    writeFileSync(`${file}.tmp`, "other data");
    writeState(file, new Set(["a"]));
    expect(readFileSync(`${file}.tmp`, "utf8")).toBe("other data");
    expect([...readState(file)]).toEqual(["a"]);
  });

  test("the state file round-trips and a foreign file is refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "mirabase-migrate-"));
    const file = join(dir, "state.json");
    expect(readState(file).size).toBe(0);
    writeState(file, new Set(["a", "b"]));
    expect([...readState(file)]).toEqual(["a", "b"]);
    copyFileSync(new URL("./fixtures/mem0-array.json", import.meta.url), file);
    expect(() => readState(file)).toThrow(/not an import state file/u);
  });
});

describe("the command", () => {
  // The built command: the package's test script compiles before it runs the tests.
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  let dir: string;
  let server: Server;
  let requests: { method: string; path: string; key: string | undefined; idempotency: string | undefined; body: any }[];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "mirabase-migrate-cli-"));
    for (const name of ["mem0-list.json", "mem0-array.json"]) copyFileSync(new URL(`./fixtures/${name}`, import.meta.url), join(dir, name));
    requests = [];
    // A stand-in Mirabase API on loopback.
    server = createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => {
        raw += String(chunk);
      });
      request.on("end", () => {
        const path = request.url ?? "";
        requests.push({ method: request.method ?? "", path, key: request.headers.authorization, idempotency: request.headers["idempotency-key"] as string | undefined, body: raw === "" ? undefined : JSON.parse(raw) });
        const reply = (status: number, body: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
        if (path === "/v2/spaces/default") return reply(200, { id: "spc_default", name: "Default", is_default: true });
        if (path === "/v2/memories") return reply(201, { id: `mem_${String(requests.length)}`, scope: "project", kind: "decision", text: "x", status: "confirmed" });
        if (path.endsWith("/ingest")) return reply(202, { entry_id: "ent_1", version_id: "ver_1", job_id: "job_1", knowledge: { state: "pending" } });
        return reply(404, { error: { code: "not_found", message: "no route" } });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  // Asynchronous on purpose: the stand-in API runs in this process and must be able to answer while the command runs.
  const run = (args: string[], environment: Record<string, string>) =>
    new Promise<{ status: number; stdout: string; stderr: string }>((resolve) => {
      execFile(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8", env: environment, timeout: 10_000 }, (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
        resolve({ status: code, stdout, stderr });
      });
    });

  const env = () => ({ PATH: process.env.PATH ?? "", MIRABASE_API_KEY: "mb_test_local_only", MIRABASE_API_URL: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}` });

  test.each(["--state", "--space", "--space-prefix", "--api-url"])("%s rejects blank values and help flags before writing", async (flag) => {
    const before = readdirSync(dir);
    for (const value of ["", " \t ", "-h", "--help"]) {
      const result = await run(["mem0", "mem0-array.json", "--apply", flag, value], env());
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(`${flag} needs a value`);
      expect(requests).toEqual([]);
      expect(readdirSync(dir)).toEqual(before);
    }
  });

  test("a state path may start with a single dash and contain spaces", async () => {
    const file = "-history 1.json";
    const result = await run(["mem0", "mem0-array.json", "--apply", "--state", file], env());
    expect(result.status).toBe(0);
    expect(readState(join(dir, file)).size).toBe(2);
  });

  test("without --apply it prints the plan, sends nothing and needs no key", async () => {
    const { stdout: out } = await run(["mem0", join(dir, "mem0-list.json")], { PATH: process.env.PATH ?? "" });
    expect(out).toContain("4 items from 1 file (mem0)");
    expect(out).toContain("4 memories, 0 conversation batches");
    expect(out).toContain("left out: 1 expired");
    expect(out).toContain("--space-per-user");
    expect(out).toContain("Nothing was sent");
    expect(requests).toEqual([]);
    expect(existsSync(join(dir, "mem0-list.json.mirabase-import.json"))).toBe(false);
  });

  test("--apply sends nothing when the state directory is missing", async () => {
    const state = join(dir, "missing", "state.json");
    const result = await run(["mem0", join(dir, "mem0-array.json"), "--apply", "--state", state], env());
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("missing");
    expect(requests).toEqual([]);
  });

  test.each([
    ["invalid UTF-8", Buffer.from('{"version":1,"done":["migrate-mem0-\xff"]}', "latin1")],
    ["invalid JSON", Buffer.from('{"version":1,"done":[Q7PRIVATE]}')],
  ] as const)("--apply preserves state with %s and reports only the path and problem", async (_, bytes) => {
    const state = join(dir, "progress.json");
    writeFileSync(state, bytes);
    const result = await run(["mem0", join(dir, "mem0-array.json"), "--apply", "--state", state], env());
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("progress.json");
    expect(result.stderr).not.toContain("Q7PRIVATE");
    expect(readFileSync(state)).toEqual(bytes);
    expect(requests).toEqual([]);
  });

  test("--apply refuses foreign or damaged state without replacing it or sending data", async () => {
    const state = join(dir, "state.json");
    for (const data of [{ version: 1, done: [], results: [] }, { version: 2, done: [] }, { version: 1, done: ["a", null] }]) {
      writeFileSync(state, JSON.stringify(data));
      const result = await run(["mem0", join(dir, "mem0-array.json"), "--apply", "--state", state], env());
      expect(result.status).toBe(2);
      expect(readFileSync(state, "utf8")).toBe(JSON.stringify(data));
      expect(requests).toEqual([]);
    }
  });

  test("--apply writes through the SDK with idempotency keys, and a second run sends nothing", async () => {
    const file = join(dir, "mem0-array.json");
    const first = JSON.parse((await run(["mem0", file, "--apply", "--json"], env())).stdout);
    expect(first.report).toEqual({ written: 2, alreadyDone: 0, failed: [] });
    const writes = requests.filter((request) => request.method === "POST");
    expect(writes.map((request) => request.path)).toEqual(["/v2/memories", "/v2/spaces/spc_default/ingest"]);
    expect(writes.every((request) => request.key === "Bearer mb_test_local_only")).toBe(true);
    expect(writes.map((request) => request.idempotency)).toEqual([expect.stringMatching(/^migrate-mem0-/u), expect.stringMatching(/^migrate-mem0-/u)]);
    expect(writes[0]?.body).toEqual({ scope: "project", kind: "decision", text: "Likes oolong tea", space_id: "spc_default" });
    expect(writes[1]?.body).toMatchObject({ kind: "text", occurred_at: "2026-02-03T10:00:00.000Z", redact_secrets: true, metadata: { imported_from: "mem0", source_id: "a3" } });

    requests.length = 0;
    const second = JSON.parse((await run(["mem0", file, "--apply", "--json"], env())).stdout);
    expect(second.report).toEqual({ written: 0, alreadyDone: 2, failed: [] });
    expect(requests.filter((request) => request.method === "POST")).toEqual([]);
  });

  test.each([
    ["invalid UTF-8", Buffer.from('[{"memory":"Q7PRIVATE\xff"}]', "latin1")],
    ["invalid JSON", Buffer.from('[{"memory":Q7PRIVATE}]')],
  ] as const)("a later file with %s stops the whole import without printing its contents", async (_, bytes) => {
    const first = join(dir, "first.json");
    const last = join(dir, "last.json");
    writeFileSync(first, '[{"memory":"first"}]');
    writeFileSync(last, bytes);
    const result = await run(["mem0", first, last, "--apply"], env());
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("last.json");
    expect(result.stderr).not.toContain("Q7PRIVATE");
    expect(result.stdout).toBe("");
    expect(requests).toEqual([]);
    expect(existsSync(first + ".mirabase-import.json")).toBe(false);
  });

  test("a UTF-8 byte order mark and a literal replacement character are valid input", async () => {
    const file = join(dir, "unicode.json");
    const memory = "Tea 茶 \uFFFD";
    writeFileSync(file, "\uFEFF" + JSON.stringify([{ memory }]));
    const result = await run(["mem0", file, "--apply"], env());
    expect(result.status).toBe(0);
    expect(requests.filter((request) => request.method === "POST").map((request) => request.body.text)).toEqual([memory]);
  });

  test("renaming a Zep page keeps its session and resumes from the same state", async () => {
    const file = join(dir, "page.json");
    const renamed = join(dir, "copy.json");
    const state = join(dir, "state.json");
    writeFileSync(file, JSON.stringify({ thread_id: "travel", items: [{ role: "user", content: "Window seat" }] }));
    copyFileSync(file, renamed);
    const flags = ["--apply", "--state", state, "--json"];
    const first = await run(["zep", file, ...flags], env());
    expect(first.status).toBe(0);
    expect(requests.filter((request) => request.method === "POST")).toMatchObject([
      { body: { session_id: "zep-travel", metadata: { source_id: "zep-travel" } } },
    ]);
    requests.length = 0;
    const retry = await run(["zep", renamed, ...flags], env());
    expect(retry.status).toBe(0);
    expect(JSON.parse(retry.stdout).report).toEqual({ written: 0, alreadyDone: 1, failed: [] });
    expect(requests).toEqual([]);
  });

  test("conflicting Letta files stop the entire import before any request or progress update", async () => {
    const files = ["Team Helper", "team-helper"].map((name, index) => {
      const file = join(dir, `agent-${String(index)}.af`);
      const block = { label: "persona", value: `Private note ${String(index)}` };
      writeFileSync(file, JSON.stringify({ agents: [{ name, core_memory: [block] }] }));
      return file;
    });
    const state = join(dir, "progress.json");
    for (const flags of [[], ["--apply"]]) {
      const result = await run(["letta", ...files, "--state", state, ...flags], env());
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("same file");
      expect(result.stderr).not.toContain("Private note");
    }
    expect(requests).toEqual([]);
    expect(existsSync(state)).toBe(false);
  });

  test("several users without a placement, a missing file and an unknown source are errors that write nothing", async () => {
    const several = await run(["mem0", join(dir, "mem0-list.json"), "--apply"], env());
    expect(several.status).toBe(2);
    expect(several.stderr).toContain("different users");
    expect((await run(["mem0", join(dir, "nope.json")], env())).status).toBe(2);
    expect((await run(["notion", join(dir, "mem0-list.json")], env())).stderr).toContain("Name the source first");
    expect(requests.filter((request) => request.method === "POST")).toEqual([]);
  });
});
