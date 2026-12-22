// "Since your last visit": when a visit starts and ends, what agents did meanwhile (from the request log), and the summary.
import assert from "node:assert/strict"
import { test } from "node:test"

import { agentActionOf, agentRequests, isAgentWrite, readAgentRequests, requesterName, type AgentRequests } from "./agent-activity.ts"
import { sinceSummary } from "./modules/since/since.ts"
import type { RequestLog, RequestLogFilters } from "./observe/types.ts"
import type { Entry, Memory } from "./space-data.ts"
import { sinceOf, touchVisit, VISIT_GAP_MS } from "./visit.ts"

function store() {
  const kept = new Map<string, string>()
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) } }
}
const at = (minutes: number): Date => new Date(Date.parse("2026-12-20T09:00:00Z") + minutes * 60_000)

test("a visit ends after half an hour away; the next one knows when that was", () => {
  const storage = store()
  assert.deepEqual(touchVisit(storage, "prn_1", at(0)), { start: at(0).toISOString(), previous: undefined }, "the first visit on this device")
  assert.equal(touchVisit(storage, "prn_1", at(20)).start, at(0).toISOString(), "still the same visit")
  touchVisit(storage, "prn_1", at(45))
  const next = touchVisit(storage, "prn_1", at(45 + 24 * 60))
  assert.deepEqual(next, { start: at(45 + 24 * 60).toISOString(), previous: at(45).toISOString() })
  assert.deepEqual(touchVisit(storage, "prn_1", at(45 + 24 * 60 + 5)), next, "a reload does not make the last visit a minute ago")
  assert.equal(touchVisit(storage, "prn_2", at(45 + 24 * 60)).previous, undefined, "another person on this device")
  assert.equal(VISIT_GAP_MS, 30 * 60_000)
})

test("a damaged or refused record is a first visit, not an error", () => {
  const storage = store()
  storage.setItem("mirabase-console-visit:prn_1", '{"start":"yesterday","seen":7}')
  assert.equal(touchVisit(storage, "prn_1", at(0)).previous, undefined)
  assert.equal(touchVisit(undefined, "prn_1", at(0)).previous, undefined)
  const refusing = { getItem: () => { throw new Error("denied") }, setItem: () => { throw new Error("denied") } }
  assert.equal(touchVisit(refusing, "prn_1", at(0)).start, at(0).toISOString())
})

test("without a last visit here, an account that is not new gets the last 7 days; a new one gets nothing", () => {
  const first = { start: "2026-12-20T09:00:00.000Z", previous: undefined }
  assert.deepEqual(sinceOf({ ...first, previous: "2026-12-18T09:00:00.000Z" }, "2026-12-01T00:00:00Z"), { at: "2026-12-18T09:00:00.000Z", kind: "visit" })
  assert.deepEqual(sinceOf(first, "2026-11-01T00:00:00Z"), { at: "2026-12-13T09:00:00.000Z", kind: "week" })
  assert.deepEqual(sinceOf(first, "2026-12-17T00:00:00Z"), { at: "2026-12-17T00:00:00.000Z", kind: "week" }, "not before the account")
  assert.equal(sinceOf(first, "2026-12-20T08:00:00Z"), undefined)
  assert.equal(sinceOf(first, ""), undefined, "a console without accounts")
})

const row = (id: string, route: string, created_at: string, over: Partial<RequestLog> = {}): RequestLog => ({
  id, created_at, method: route.split(" ")[0] ?? "GET", route, status: 200, duration_ms: 10, auth: "api_key", principal_id: "prn_a", key_id: "key_a",
  key_name: "Agent · claude-code · 2026-12-10", request_id: id, client: "mcp", client_name: "claude-code", ...over,
})

test("a route is named by what it did, and only what changed the Space is a write", () => {
  const routes = {
    "POST /v2/retrieval/search": "retrieval.search", "POST /v2/retrieval/context": "retrieval.context", "POST /v2/retrieval/answer": "retrieval.answer",
    "GET /v2/spaces/:space_id/tree": "tree.read", "GET /v2/entries": "tree.read",
    "GET /v2/spaces/:space_id/files": "entry.read", "GET /v2/spaces/:space_id/files/card": "entry.read", "GET /v2/entries/:entry_id/content": "entry.read",
    "PUT /v2/spaces/:space_id/files": "entry.write", "PATCH /v2/spaces/:space_id/files": "entry.write", "POST /v2/spaces/:space_id/files/batch": "entry.write",
    "POST /v2/spaces/:space_id/ingest": "entry.write", "POST /v2/uploads/:upload_id/complete": "entry.write", "DELETE /v2/spaces/:space_id/files": "entry.delete",
    "POST /v2/memories": "memory.create", "POST /v2/memories/:memory_id/correct": "memory.update", "DELETE /v2/memories/:memory_id": "memory.forget", "GET /v2/memories": "memory.read",
    "GET /v2/whoami": "other", "GET /v2/spaces": "other",
  }
  assert.deepEqual(Object.fromEntries(Object.keys(routes).map((route) => [route, agentActionOf(route)])), routes)
  assert.deepEqual(Object.values(routes).filter((action, index, all) => isAgentWrite(action as never) && all.indexOf(action) === index), ["entry.write", "entry.delete", "memory.create", "memory.update", "memory.forget"])
})

test("an MCP call counts once, and a console served by the CLI does not count its own page views", () => {
  const rows = [
    row("1", "POST /mcp", "2026-12-19T10:00:01Z"), row("2", "PUT /v2/spaces/:space_id/files", "2026-12-19T10:00:00Z"),
    row("3", "GET /v2/entries", "2026-12-19T09:00:00Z", { client: "cli" }),
  ]
  assert.deepEqual(agentRequests(rows, false).map((item) => item.id), ["2", "3"])
  assert.deepEqual(agentRequests(rows, true).map((item) => item.id), ["2"])
})

test("an agent is named by its client, else by the key made for it, else by the kind of client", () => {
  assert.equal(requesterName({ client: "mcp", client_name: "claude-code", key_name: "Agent · 2026-12-22" }, "en"), "Claude Code")
  assert.equal(requesterName({ client: "mcp", client_name: "house-robot" }, "en"), "house-robot")
  assert.equal(requesterName({ client: "curl", key_name: "Agent · cursor · 2026-12-18" }, "en"), "Cursor")
  assert.equal(requesterName({ client: "curl", key_name: "nightly import" }, "en"), "nightly import")
  assert.equal(requesterName({ client: "sdk-python" }, "en"), "Python SDK")
})

test("the log is read back to the last visit and no further, and says how far it got", async () => {
  const asked: (readonly [string | undefined, string | undefined])[] = []
  const page = (n: number) => ({ data: [row(`p${String(n)}`, "POST /v2/retrieval/search", `2026-12-${String(20 - n)}T10:00:00Z`)], next_cursor: String(n + 1), retention_days: 30 })
  const api = {
    requestLogs: async (filters: RequestLogFilters, cursor?: string) => {
      asked.push([filters.auth, cursor])
      return filters.auth === "token" ? { data: [], retention_days: 30 } : page(Number(cursor ?? 0))
    },
  }
  const back = await readAgentRequests(api, "2026-12-18T00:00:00Z", false)
  assert.deepEqual(asked.filter(([auth]) => auth === "api_key").map(([, cursor]) => cursor), [undefined, "1", "2", "3"])
  assert.equal(back.from, "2026-12-17T10:00:00Z")
  asked.length = 0
  await readAgentRequests(api, undefined, false)
  assert.equal(asked.filter(([auth]) => auth === "api_key").length, 1, "the list alone needs one page")
  asked.length = 0
  await readAgentRequests(api, "2026-01-01T00:00:00Z", false)
  assert.equal(asked.filter(([auth]) => auth === "api_key").length, 4, "a busy account: a lower bound, not the whole log")
})

const file = (id: string, created_at: string, updated_at = created_at): Entry =>
  ({ id, space_id: "s", title: id, created_at, updated_at, file: { path: `/${id}.md`, size: 1, media_type: "text/markdown" }, knowledge: { state: "indexed" } })
const memory = (id: string, created_at: string, status: Memory["status"] = "confirmed"): Memory =>
  ({ id, kind: "decision", status, text: id, pinned: false, created_at, updated_at: created_at })
const AFTER = "2026-12-18T00:00:00Z"
const UNTIL = "2026-12-20T00:00:00Z"
const ready = (rows: readonly RequestLog[], from?: string): AgentRequests => ({ state: "ready", rows, from })
const base = { after: AFTER, until: UNTIL, requests: ready([]), entries: [], entriesComplete: true, memories: [], memoriesComplete: true, language: "en" } as const

test("the summary holds what happened between the visits: per agent its requests and writes, the new files and memories", () => {
  const summary = sinceSummary({
    ...base,
    requests: ready([
      row("1", "PUT /v2/spaces/:space_id/files", "2026-12-19T10:00:00Z"), row("2", "POST /v2/retrieval/context", "2026-12-19T09:00:00Z"),
      row("3", "POST /v2/retrieval/search", "2026-12-19T08:00:00Z", { key_id: "key_b", client_name: "cursor" }),
      row("4", "PUT /v2/spaces/:space_id/files", "2026-12-19T07:00:00Z", { status: 403 }),
      row("5", "POST /v2/retrieval/search", "2026-12-17T10:00:00Z"), row("6", "POST /v2/retrieval/search", "2026-12-20T10:00:00Z"),
    ]),
    entries: [file("now", "2026-12-20T09:00:00Z"), file("b", "2026-12-19T10:00:00Z"), file("a", "2026-12-18T10:00:00Z"), file("old", "2026-12-01T00:00:00Z", "2026-12-19T00:00:00Z")],
    memories: [memory("m1", "2026-12-19T11:00:00Z"), memory("no", "2026-12-19T11:00:00Z", "rejected")],
  })
  assert.deepEqual(summary?.agents.map((agent) => [agent.name, agent.requests, agent.writes]), [["Claude Code", 2, 1], ["Cursor", 1, 0]])
  assert.deepEqual(summary?.files.newest.map((entry) => entry.id), ["b", "a"], "not what the person does in this visit, not an old file that changed")
  assert.deepEqual([summary?.files.tally, summary?.memories.tally], [{ n: 2, exact: true }, { n: 1, exact: true }])
})

test("nothing happened: no summary, so the block is not drawn", () => {
  assert.equal(sinceSummary({ ...base, entries: [file("old", "2026-12-01T00:00:00Z")] }), undefined)
  assert.equal(sinceSummary({ ...base, requests: { state: "failed" } }), undefined)
})

test("a count is a total only when everything since then was read", () => {
  const files = [file("b", "2026-12-19T10:00:00Z"), file("a", "2026-12-18T10:00:00Z")]
  assert.equal(sinceSummary({ ...base, entries: files, entriesComplete: false })?.files.tally.exact, false, "older ones may be new too")
  assert.equal(sinceSummary({ ...base, entries: [...files, file("old", "2026-12-01T00:00:00Z")], entriesComplete: false })?.files.tally.exact, true)
  const requests = [row("1", "GET /v2/entries", "2026-12-19T10:00:00Z")]
  assert.equal(sinceSummary({ ...base, requests: ready(requests, "2026-12-19T10:00:00Z") })?.agentsPartial, true)
  assert.equal(sinceSummary({ ...base, requests: ready(requests, "2026-12-17T10:00:00Z") })?.agentsPartial, false)
})
