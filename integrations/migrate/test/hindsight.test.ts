import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { mergePlans, type Plan, placementProblem, planExport, planHindsight, readHindsightArchive, readJsonLines, skipLabel, summarize, ZIP_LIMITS } from "../src/index.js";
import { ZipArchive } from "../src/zip.js";
import { hindsightArchive, zip } from "./zip-fixture.js";

// Invented data in the shapes of Hindsight's transfer schema and OpenAPI document (commit 0f6f5c64).
const fixture = (name: string): any => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const skippedOf = (plan: Plan) => Object.fromEntries(plan.skipped.map(({ reason, count }) => [reason, count]));
const bank = () => fixture("hindsight-bank.json") as { manifest: Record<string, unknown>; documents: any[] };
/** Entries of a whole-bank archive that the importer must never open: their bytes are not JSON and fail their checksum. */
const NEVER_OPENED = ["banks.json", "directives.json", "webhooks.json", "mental_models.json", "knowledge_pages.json", "observations.json", "attachments.json", "blobs/000000.bin", "data/async_operations.json", "history/audit_log.json", "history/llm_requests.json", "mental_model_history.json"]
  .map((name) => ({ name, data: "{ run me", badChecksum: true }));

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mirabase-migrate-hindsight-"));
});
const write = (name: string, bytes: string | Uint8Array): string => {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  return path;
};

describe("the ZIP reader", () => {
  test("reads entries by name and never opens the others", () => {
    const archive = ZipArchive.open(write("a.zip", zip([{ name: "a.json", data: '{"a":1}' }, { name: "dir/", data: "" }, { name: "b.bin", data: "x", badChecksum: true }])));
    expect(archive.names()).toEqual(["a.json", "b.bin"]);
    expect(archive.read("a.json").toString("utf8")).toBe('{"a":1}');
    expect(() => archive.read("b.bin")).toThrow(/checksum/u);
    archive.close();
    expect(() => archive.read("a.json")).toThrow(/closed/u);
  });

  test("reads an entry written with Windows separators under its forward-slash name", () => {
    const archive = ZipArchive.open(write("win.zip", zip([{ name: "documents\\a.json", data: "{}" }])));
    expect(archive.names()).toEqual(["documents/a.json"]);
    expect(archive.read("documents/a.json").toString("utf8")).toBe("{}");
    archive.close();
  });

  test("strips repeated leading ./ segments from archive entry names", () => {
    const archive = ZipArchive.open(write("dot-slash.zip", zip([{ name: "././a.md", data: "# Alpha\n" }, { name: "././sub/b.md", data: "# Beta\n" }])));
    expect(archive.names()).toEqual(["a.md", "sub/b.md"]);
    expect(archive.read("a.md").toString("utf8")).toBe("# Alpha\n");
    expect(archive.read("sub/b.md").toString("utf8")).toBe("# Beta\n");
    archive.close();
  });

  test.each(["../evil.json", "/etc/passwd", "documents/../../x.json", "C:\\x.json", "..\\x.json", "\\x.json", "./../evil.json", ".//etc/passwd", "./C:/x.json"])("refuses an archive with the entry name %s", (name) => {
    expect(() => ZipArchive.open(write("bad.zip", zip([{ name, data: "{}" }])))).toThrow(/absolute or leaves the archive/u);
  });

  test("limits: entry count, declared size, inflated size and total", () => {
    const three = write("three.zip", zip([{ name: "1", data: "aaaa" }, { name: "2", data: "bbbb" }, { name: "3", data: "cccc" }]));
    expect(() => ZipArchive.open(three, { ...ZIP_LIMITS, maxEntries: 2 })).toThrow(/3 entries, over the limit of 2/u);
    expect(() => ZipArchive.open(three, { ...ZIP_LIMITS, maxEntryBytes: 3 }).read("1")).toThrow(/declares 4 bytes, over the limit of 3/u);
    const budget = ZipArchive.open(three, { ...ZIP_LIMITS, maxTotalBytes: 8 });
    budget.read("1");
    budget.read("2");
    expect(() => budget.read("3")).toThrow(/inflates to more than the limit/u);
    // A bomb: declares 4 bytes, inflates to a megabyte. Inflation stops at the declared size.
    const bomb = ZipArchive.open(write("bomb.zip", zip([{ name: "bomb", data: "0".repeat(1024 * 1024), declaredSize: 4 }])));
    expect(() => bomb.read("bomb")).toThrow(/larger than it declares/u);
    // Packed bytes out of proportion to the declared size are refused before they are read into memory.
    const packed = ZipArchive.open(write("packed.zip", zip([{ name: "packed", data: randomBytes(64 * 1024), declaredSize: 4 }])));
    expect(() => packed.read("packed")).toThrow(/larger than it declares/u);
  });

  test("refuses what is not a ZIP, a duplicate name and an encrypted entry", () => {
    expect(() => ZipArchive.open(write("text.zip", "not a zip at all"))).toThrow(/Not a ZIP archive/u);
    expect(() => ZipArchive.open(write("empty.zip", ""))).toThrow(/Not a ZIP archive/u);
    expect(() => ZipArchive.open(write("twice.zip", zip([{ name: "a", data: "1" }, { name: "a", data: "2" }])))).toThrow(/twice/u);
    expect(() => ZipArchive.open(write("twice-dot.zip", zip([{ name: "a", data: "1" }, { name: "./a", data: "2" }])))).toThrow(/twice/u);
    expect(() => ZipArchive.open(write("locked.zip", zip([{ name: "a", data: "1", encrypted: true }]))).read("a")).toThrow(/encrypted/u);
    const cut = zip([{ name: "a", data: "1" }]);
    expect(() => ZipArchive.open(write("cut.zip", cut.subarray(0, cut.length - 5)))).toThrow(/Not a ZIP archive/u);
  });
});

describe("Hindsight transfer archives", () => {
  const archive = (change: (root: ReturnType<typeof bank>) => void = () => {}, extra = NEVER_OPENED) => {
    const root = bank();
    change(root);
    return readHindsightArchive(write("bank.zip", hindsightArchive(root, extra)));
  };

  test("originals by default: one text per document under its bank, with what is left out counted", () => {
    const plan = planHindsight(archive());
    expect(plan.items.map((item) => [item.type, item.owner, item.sourceId, item.type === "text" ? item.title : "", item.type === "text" ? item.occurredAt : ""])).toEqual([
      ["text", "support-team", "ticket-4812", "ticket-4812", "2026-10-04T14:30:00.000Z"],
      ["text", "support-team", "notes/2026-10 retro", "notes/2026-10 retro", "2026-10-31T17:00:00.000Z"],
    ]);
    const [ticket, retro] = plan.items;
    expect(ticket?.type === "text" && ticket.text).toBe(bank().documents[0].original_text);
    // No original text: rebuilt from the chunks, in chunk order.
    expect(retro?.type === "text" && retro.text).toBe("Retro: on-call load was too high in October.\n\nNext month the team moves reviews to Tuesdays.");
    expect(skippedOf(plan)).toEqual({
      extracted_fact: 4, document_without_text: 1, observation: 2, mental_model: 1, knowledge_page: 3, directive: 2, webhook: 1, attachment: 1, operation: 5,
      invalidated_memory: 1, bank_configuration: 1, history_file: 3,
    });
    expect(plan.notes.join("\n")).toMatch(/Bank support-team: 3 documents, checked against the manifest/u);
    expect(plan.notes.join("\n")).toMatch(/never run/u);
    expect(placementProblem(plan, {})).toBeUndefined();
  });

  test("--facts: Hindsight's facts as memories, the documents left out", () => {
    const plan = planHindsight(archive(), { facts: true });
    expect(plan.items.map((item) => [item.type, item.owner, item.sourceId, item.type === "memory" ? item.text : ""])).toEqual([
      ["memory", "support-team", "f-001", "Imani reported that the export button does nothing on Safari"],
      ["memory", "support-team", "f-002", "The Safari export bug was fixed in build 9.2"],
      ["memory", "support-team", "notes/2026-10 retro#0", "The team moves reviews to Tuesdays from November"],
      ["memory", "support-team", "notes/2026-10 retro#1", "On-call load was high in October"],
    ]);
    expect(skippedOf(plan)).toMatchObject({ original_document: 3, observation: 2, webhook: 1 });
    expect(skippedOf(plan).extracted_fact).toBeUndefined();
  });

  test("the same archive read twice gives the same keys; the two views share none", () => {
    const keys = (plan: Plan) => plan.items.map((item) => item.key);
    expect(keys(planHindsight(archive()))).toEqual(keys(planHindsight(archive())));
    expect(keys(planHindsight(archive())).filter((key) => keys(planHindsight(archive(), { facts: true })).includes(key))).toEqual([]);
  });

  test.each([
    ["a missing document", (root: ReturnType<typeof bank>) => void root.documents.pop(), /manifest lists 3 documents and it holds 2/u],
    ["a missing fact", (root: ReturnType<typeof bank>) => void root.documents[0].facts.pop(), /manifest lists 4 facts and its documents hold 3/u],
    ["a newer schema", (root: ReturnType<typeof bank>) => void (root.manifest.schema_version = 2), /schema version 2/u],
    ["no bank id", (root: ReturnType<typeof bank>) => void delete root.manifest.source_bank_id, /source_bank_id/u],
    ["a document without an id", (root: ReturnType<typeof bank>) => void delete root.documents[1].id, /Document 1 in the archive is not a Hindsight document/u],
    ["a repeated document id", (root: ReturnType<typeof bank>) => void (root.documents[2].id = "ticket-4812"), /repeats the id/u],
    ["a fact without text", (root: ReturnType<typeof bank>) => void delete root.documents[0].facts[0].text, /not Hindsight facts/u],
  ])("refused before anything is planned: %s", (_name, change, message) => {
    expect(() => planHindsight(archive(change))).toThrow(message);
    expect(() => planHindsight(archive(change), { facts: true })).toThrow(message);
  });

  test("refuses a ZIP of ordinary files, a broken manifest and an oversized manifest", () => {
    expect(() => readHindsightArchive(write("plain.zip", zip([{ name: "notes.md", data: "# notes" }])))).toThrow(/manifest.json is missing/u);
    expect(() => readHindsightArchive(write("broken.zip", zip([{ name: "manifest.json", data: "{ nope" }])))).toThrow(/manifest.json in the archive is not valid UTF-8 JSON/u);
    expect(() => readHindsightArchive(write("big.zip", zip([{ name: "manifest.json", data: " ".repeat(1024 * 1024 + 1) }])))).toThrow(/over the limit/u);
    expect(() => readHindsightArchive(write("doc.zip", zip([{ name: "manifest.json", data: "{}" }, { name: "documents/000000.json", data: "\ufffe{" }])))).toThrow(/documents\/000000.json in the archive is not valid/u);
  });

  test("a configuration-only archive imports nothing and says why", () => {
    const plan = planHindsight(archive((root) => {
      root.documents.length = 0;
      Object.assign(root.manifest, { document_count: 0, fact_count: 0, scope: { data: false, bank_config: true, history: false } });
    }));
    expect(plan.items).toEqual([]);
    expect(plan.notes.join("\n")).toMatch(/carries no documents/u);
  });

  test("two banks are two owners: a decision is needed, and the same document id in both is kept twice", () => {
    const other = planHindsight(archive((root) => void (root.manifest.source_bank_id = "sales-team")));
    const merged = mergePlans([planHindsight(archive()), other]);
    expect(summarize(merged).owners).toEqual({ "support-team": 2, "sales-team": 2 });
    expect(skippedOf(merged).duplicate).toBeUndefined();
    expect(placementProblem(merged, {})).toContain("2 different users");
    expect(placementProblem(merged, { spacePerOwner: true })).toBeUndefined();
  });
});

describe("Hindsight memory list pages and documents", () => {
  const pages = () => [fixture("hindsight-memories-page-1.json"), fixture("hindsight-memories-page-2.json")];

  test("all pages together: valid facts as memories, invalidated facts and observations left out", () => {
    const plan = planExport("hindsight", pages(), { bank: "support-team" });
    expect(plan.items.map((item) => [item.type, item.owner, item.type === "memory" ? item.text : ""])).toEqual([
      ["memory", "support-team", "Imani prefers email over phone calls"],
      ["memory", "support-team", "Imani uses Safari on a work laptop"],
    ]);
    expect(skippedOf(plan)).toEqual({ invalidated_memory: 1, observation: 1 });
    expect(planHindsight(pages()).items.every((item) => item.owner === undefined)).toBe(true);
  });

  test("a page set that does not reach its total is refused; one page can be read alone on request", () => {
    expect(() => planHindsight(pages()[0])).toThrow(/pages hold 2 of 4 memories/u);
    expect(planHindsight(pages()[0], { requireCompleteList: false }).items).toHaveLength(2);
    const changed = pages();
    changed[1].total = 5;
    expect(() => planHindsight(changed)).toThrow(/disagree on the total/u);
    // The same page twice is still two rows short.
    expect(() => planHindsight([pages()[0], pages()[0]])).toThrow(/pages hold 2 of 4/u);
  });

  test("a saved document keeps its text and bank; the document list, which has no text, is refused", () => {
    const plan = planHindsight(fixture("hindsight-document.json"));
    expect(plan.items).toMatchObject([{ type: "text", owner: "support-team", title: "handbook/returns", text: "Returns are accepted within 30 days with a receipt.", occurredAt: "2026-09-12T08:00:00.000Z" }]);
    expect(() => planHindsight({ items: [{ id: "session_1", bank_id: "b", text_length: 5420 }], total: 1, limit: 100, offset: 0 })).toThrow(/document list, which carries no text/u);
    expect(() => planHindsight({ results: [] })).toThrow(/Not a Hindsight export/u);
    expect(() => planHindsight({ version: "1", bank: { name: "support" }, mental_models: [], directives: [] })).toThrow(/template export, which carries a bank's configuration and no data/u);
    expect(() => planHindsight([])).toThrow(/empty/u);
    expect(() => planHindsight({ items: [{ id: 1 }], total: 1, limit: 1, offset: 0 })).toThrow(/each item needs id and text/u);
  });
});

describe("JSON Lines", () => {
  test("one value per line, blank lines passed over; a bad line is named by number and not quoted", () => {
    expect(readJsonLines(write("rows.jsonl", '{"a":1}\n\n[2]\r\n"three"\n'))).toEqual([{ a: 1 }, [2], "three"]);
    const bad = write("bad.jsonl", '{"a":1}\n{"secret-token-value\n');
    expect(() => readJsonLines(bad)).toThrow(/bad\.jsonl: line 2 is not valid JSON/u);
    expect(() => readJsonLines(bad)).not.toThrow(/secret-token-value/u);
    expect(() => readJsonLines(write("latin.jsonl", Buffer.from([0x7b, 0xff, 0x7d])))).toThrow(/expected valid UTF-8/u);
  });
});

describe("the command with Hindsight files", () => {
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  let server: Server;
  let requests: { method: string; path: string; idempotency: string | undefined; body: any }[];

  beforeEach(async () => {
    requests = [];
    server = createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => {
        raw += String(chunk);
      });
      request.on("end", () => {
        const path = request.url ?? "";
        requests.push({ method: request.method ?? "GET", path, idempotency: request.headers["idempotency-key"] as string | undefined, body: raw === "" ? undefined : JSON.parse(raw) });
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

  const run = (args: string[], environment: Record<string, string>) =>
    new Promise<{ status: number; stdout: string; stderr: string }>((resolve) => {
      execFile(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8", env: environment, timeout: 10_000 }, (error, stdout, stderr) => {
        resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stdout, stderr });
      });
    });
  const offline = () => ({ PATH: process.env.PATH ?? "" });
  const env = () => ({ ...offline(), MIRABASE_API_KEY: "mb_test_local_only", MIRABASE_API_URL: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}` });
  const writes = () => requests.filter((request) => request.method !== "GET");

  test("the dry run reads an archive offline, without a key, and writes no state", async () => {
    write("bank.zip", hindsightArchive(bank(), NEVER_OPENED));
    // Even with a key and a reachable server, a dry run sends nothing.
    expect((await run(["hindsight", "bank.zip"], env())).status).toBe(0);
    expect(requests).toEqual([]);
    const { status, stdout } = await run(["hindsight", "bank.zip"], offline());
    expect(status).toBe(0);
    expect(stdout).toContain("Read 27 records from 1 input (Hindsight)");
    expect(stdout).toContain("  2 texts\n");
    expect(stdout).toContain(`${skipLabel("extracted_fact")}: 4`);
    expect(stdout).toContain(`${skipLabel("webhook")}: 1`);
    expect(stdout).toContain("Into: the default Space of https://api.mirabase.io");
    expect(stdout).toContain("Nothing was sent");
    expect(requests).toEqual([]);
    expect(existsSync(join(dir, "bank.zip.mirabase-import.state"))).toBe(false);
  });

  test("--apply writes the originals once; running it again writes nothing", async () => {
    write("bank.zip", hindsightArchive(bank(), NEVER_OPENED));
    const first = await run(["hindsight", "bank.zip", "--apply", "--json"], env());
    expect(first.status).toBe(0);
    expect(JSON.parse(first.stdout).report).toMatchObject({ written: 2, alreadyDone: 0, failed: [] });
    expect(writes().map((request) => [request.body.title, request.body.metadata, request.body.occurred_at])).toEqual([
      ["ticket-4812", expect.objectContaining({ imported_from: "hindsight", source_id: "ticket-4812", source_owner: "support-team" }), "2026-10-04T14:30:00.000Z"],
      ["notes/2026-10 retro", expect.objectContaining({ imported_from: "hindsight", source_id: "notes/2026-10 retro" }), "2026-10-31T17:00:00.000Z"],
    ]);
    expect(JSON.stringify(requests)).not.toContain("run me");
    const sent = writes().length;
    const again = await run(["hindsight", "bank.zip", "--apply", "--json"], env());
    expect(JSON.parse(again.stdout).report).toMatchObject({ written: 0, alreadyDone: 2 });
    expect(writes()).toHaveLength(sent);
  });

  test("--facts writes memories; a state from the originals does not hide them", async () => {
    write("bank.zip", hindsightArchive(bank()));
    await run(["hindsight", "bank.zip", "--apply"], env());
    const facts = await run(["hindsight", "bank.zip", "--apply", "--facts", "--json"], env());
    expect(JSON.parse(facts.stdout).report).toMatchObject({ written: 4, alreadyDone: 0 });
    expect(requests.filter((request) => request.path === "/v2/memories")).toHaveLength(4);
  });

  test("a damaged archive stops the command before any request, with the file named", async () => {
    const short = bank();
    short.documents.pop();
    write("short.zip", hindsightArchive(short));
    write("bank.zip", hindsightArchive(bank()));
    const result = await run(["hindsight", "bank.zip", "short.zip", "--apply"], env());
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("short.zip: The archive is incomplete");
    const notZip = await run(["hindsight", write("notes.json", "{ nope"), "--apply"], env());
    expect(notZip.stderr).toContain("notes.json: expected valid UTF-8 JSON");
    expect(requests).toEqual([]);
  });

  test("two banks need --space-per-user; each bank then gets its own Space", async () => {
    const sales = bank();
    sales.manifest.source_bank_id = "sales-team";
    write("support.zip", hindsightArchive(bank()));
    write("sales.zip", hindsightArchive(sales));
    const refused = await run(["hindsight", "support.zip", "sales.zip", "--apply"], env());
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("--space-per-user");
    expect(requests).toEqual([]);
    const preview = await run(["hindsight", "support.zip", "sales.zip", "--space-per-user", "--space-prefix", "hindsight:"], offline());
    expect(preview.stdout).toContain("2 users: support-team (2), sales-team (2)");
  });

  test("memory list pages are complete only together, across files and as JSON Lines", async () => {
    for (const name of ["hindsight-memories-page-1.json", "hindsight-memories-page-2.json"]) copyFileSync(new URL(`./fixtures/${name}`, import.meta.url), join(dir, name));
    const one = await run(["hindsight", "hindsight-memories-page-1.json"], offline());
    expect(one.status).toBe(2);
    expect(one.stderr).toContain("pages hold 2 of 4 memories");
    const both = await run(["hindsight", "hindsight-memories-page-1.json", "hindsight-memories-page-2.json", "--bank", "support-team"], offline());
    expect(both.stdout).toContain("2 memories");
    expect(both.stdout).toContain("1 user: support-team (2)");
    write("pages.jsonl", `${JSON.stringify(fixture("hindsight-memories-page-1.json"))}\n${JSON.stringify(fixture("hindsight-memories-page-2.json"))}\n`);
    expect((await run(["hindsight", "pages.jsonl"], offline())).stdout).toContain("2 memories");
    const wrong = await run(["hindsight", "hindsight-memories-page-1.json", write("mem0.json", '{"results":[]}')], offline());
    expect(wrong.stderr).toContain("mem0.json: Not a Hindsight export");
  });

  test("JSON Lines works for the other sources; --facts and --bank do not", async () => {
    write("memories.jsonl", '{"id":"m1","memory":"Likes tea","user_id":"nora"}\n{"id":"m2","memory":"Lives in Oslo","user_id":"nora"}\n');
    expect((await run(["mem0", "memories.jsonl"], offline())).stdout).toContain("2 memories");
    const refused = await run(["mem0", "memories.jsonl", "--facts"], offline());
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("apply to hindsight only");
  });
});
