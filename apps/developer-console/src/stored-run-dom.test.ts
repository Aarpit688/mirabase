import { click, control, has, json, key, PAGE_PROPS, SPACE, startKit, text, type, until, fileOf, type EngineOptions, type Kit } from "./pages/files/test-kit.ts"

import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"

import { packOf } from "./pages/context/test-pack.ts"

// `run=<trace>`: the page reads what is stored of a request and runs nothing.

let kit: Kit
let Context: unknown
let runs: typeof import("./pages/context/runs.ts")
before(async () => {
  kit = await startKit("stored-run-dom")
  ;({ Context } = await kit.load<{ Context: unknown }>("/src/pages/Context.tsx"))
  runs = await kit.load("/src/pages/context/runs.ts")
})
after(async () => { await kit.close() })
beforeEach(() => { kit.reset("/context?space=col_1&run=trc_9"); runs.forgetRuns() })

const TRACE = {
  id: "trc_9", kind: "context", created_at: "2026-12-20T10:00:00.000Z", client: "mcp", client_name: "claude-code",
  citations: [{ entry_id: "ent_price", version_id: "ver_1", source: "files" }, { entry_id: "ent_price", version_id: "ver_1", source: "knowledge" }, { entry_id: "ent_gone", version_id: "ver_1", source: "files" }],
  summary: {
    duration_ms: 412, tier: "deep", tokens_used: 1731, budget_tokens: 4000, rules_fired: [],
    sources: [{ source: "memory", budget: 400, used: 60, picked: 3, omitted: 0, why: "filled" }, { source: "files", budget: 3000, used: 1500, picked: 2, omitted: 3, why: "budget_exhausted" }],
  },
}
const LOG = { id: "rql_1", request_id: "req_9", trace_id: "trc_9", key_name: "Dana", client: "mcp", client_name: "claude-code", created_at: TRACE.created_at, duration_ms: 420 }

async function open(options: EngineOptions = {}, props: Record<string, unknown> = {}) {
  const engine = kit.engine({
    total: 2, entries: [fileOf("ent_price", "/pricing.md")], capabilities: ["knowledge:read", "knowledge:answer"], ...options,
    routes: { "GET /v2/spaces": () => json({ data: [SPACE] }), "GET /v2/retrieval/traces/trc_9": () => json(TRACE), "GET /v2/request-logs": () => json({ data: [LOG], retention_days: 30 }), "POST /v2/retrieval/context": () => json(packOf({ budget: 4000 })), ...options.routes },
  })
  await kit.mount("en", Context, { ...PAGE_PROPS, api: engine.api, ...props })
  await until("the page", () => document.querySelector(".x-ctx-ask input") !== null)
  return engine
}
const field = () => document.querySelector<HTMLInputElement>(".x-ctx-ask input") as HTMLInputElement

test("a stored run shows its files and why each source stopped, and sends no request of its own", async () => {
  const { requests } = await open()
  await until("the names", () => text().includes("pricing.md") && text().includes("ent_gone"))
  assert.ok(text().includes("1,731 of 4,000 tokens · 3 items from 2 files · 412 ms"))
  assert.ok(text().includes("Claude Code"))
  assert.ok(text().includes("3 memories sent first"))
  assert.ok(text().includes("Budget used up"))
  assert.ok(text().includes("All that matched"))
  assert.equal(text().includes("Filled"), false)
  assert.ok(text().includes("Standing memories at the head of the text are not in these counts: a stored run does not keep them."))
  assert.ok(text().includes("req_9"))
  assert.equal(control("Open in Activity").getAttribute("href")?.includes("rql_1"), true)
  assert.deepEqual(requests.filter((request) => request.startsWith("POST ")), [])
})

test("the question is not stored: its field has the focus and says so, and the budget and tier are the run's", async () => {
  const engine = await open()
  await until("the run's budget", () => text(document.querySelector(".x-ctx-options") as Element).includes("4,000 tokens"))
  assert.equal(document.activeElement === (field() as unknown as Element), true)
  assert.equal(field().placeholder, "The question is not stored. Enter it to run again.")
  assert.ok(text().includes("Deep"))
  await type(field(), "price")
  assert.equal(new URLSearchParams(location.search).get("run"), "trc_9")
  await key(field(), "Enter")
  await until("the rows", () => document.querySelectorAll(".x-ctx-list tr[data-row]").length === 4)
  const params = new URLSearchParams(location.search)
  assert.equal(params.has("run"), false)
  assert.equal(params.get("budget"), "4000")
  assert.equal((engine.bodies[0]?.body as { tier: string }).tier, "deep")
})

test("a stored search has its question and its stages", async () => {
  await open({ routes: { "GET /v2/retrieval/traces/trc_9": () => json({ ...TRACE, kind: "search", query: "refund time", summary: { duration_ms: 90, final_count: 3, stages: [{ stage: "dense", status: "ok", duration_ms: 30 }] } }) } })
  await until("the stage", () => text().includes("Semantic search"))
  assert.equal(field().value, "refund time")
  assert.equal(text().includes("Why items are missing"), false)
})

test("a Member is told who can read stored runs, and nothing is asked", async () => {
  const { requests } = await open({}, { session: { role: "member" } })
  await until("the reason", () => text().includes("Stored runs can be read by Owners and Admins of the team."))
  assert.equal(requests.some((request) => request.includes("traces")), false)
})

test("a run that is gone says so; a failed read has Retry", async () => {
  let status = 404
  const reply = () => (status === 200 ? json(TRACE) : json({ error: { code: status === 404 ? "not_found" : "internal", message: "x" } }, status))
  await open({ routes: { "GET /v2/retrieval/traces/trc_9": reply } })
  await until("the words", () => text().includes("This run is not stored any more, or you cannot read it."))
  kit.unmount()
  status = 500
  await open({ routes: { "GET /v2/retrieval/traces/trc_9": reply } })
  await until("Retry", () => has("Retry"))
  status = 200
  await click(control("Retry"))
  await until("the run", () => text().includes("1,731 of 4,000 tokens"))
})

test("several runs are shown one at a time", async () => {
  kit.reset("/context?space=col_1&run=trc_9,trc_8")
  await open({ routes: { "GET /v2/retrieval/traces/trc_8": () => json({ ...TRACE, id: "trc_8", summary: { ...TRACE.summary, tokens_used: 900, budget_tokens: 1000 } }) } })
  await until("the first", () => text().includes("1,731 of 4,000 tokens"))
  await click([...document.querySelectorAll('.x-ctx-runs [role="radio"]')][1] as Element)
  assert.ok(text().includes("900 of 1,000 tokens"))
})
