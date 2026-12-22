import assert from "node:assert/strict"
import { test } from "node:test"

import { stepFocus } from "./graph-focus.ts"
import type { RequestLog } from "./observe/types.ts"
import { activityFeed, extractingFiles, indexStatusOf, indexTone, nextActionOf, parseRecordParam, pendingStateOf, recordHref, recordParam, requestHref } from "./overview-model.ts"
import type { Entry, Memory } from "./space-data.ts"

const counts = (over: Partial<Record<"queued" | "processing" | "searchable" | "ready" | "failed", number>>) =>
  ({ queued: 0, processing: 0, searchable: 0, ready: 0, failed: 0, ...over })

test("index status: indexed of all, failed and still-processing counted apart", () => {
  const status = indexStatusOf(counts({ ready: 92, failed: 1, searchable: 2, queued: 1 }))
  assert.deepEqual(status, { indexed: 92, total: 96, failed: 1, pending: 3 })
  assert.equal(indexTone(status), "error")
  assert.equal(indexTone(indexStatusOf(counts({ ready: 3, processing: 1 }))), "active")
  assert.equal(indexTone(indexStatusOf(counts({ ready: 3 }))), "ok")
  assert.equal(indexTone(indexStatusOf(counts({}))), "pending")
})

test("the status leads somewhere: failed first, then pending (filtered by the state most of them are in), then context; empty adds a source", () => {
  assert.deepEqual(nextActionOf(indexStatusOf(counts({}))), { kind: "add", label: "overview.next.add" })
  assert.deepEqual(nextActionOf(indexStatusOf(counts({})), "readable", true), { kind: "link", label: "overview.next.upload", href: "/files" })
  assert.deepEqual(nextActionOf(indexStatusOf(counts({ ready: 3 })), "readable", true), { kind: "link", label: "overview.next.context", href: "/context" })
  assert.deepEqual(nextActionOf(indexStatusOf(counts({ ready: 3, failed: 1, queued: 2 }))), { kind: "link", label: "overview.next.failed", href: "/files?state=failed" })
  assert.deepEqual(nextActionOf(indexStatusOf(counts({ ready: 3, searchable: 2 })), "searchable"), { kind: "link", label: "overview.next.pending", href: "/files?state=searchable" })
  assert.deepEqual(nextActionOf(indexStatusOf(counts({ ready: 3 }))), { kind: "link", label: "overview.next.context", href: "/context" })
  const entry = (state: Entry["knowledge"]["state"]) => ({ knowledge: { state } })
  assert.equal(pendingStateOf([entry("searchable"), entry("searchable"), entry("readable")]), "searchable")
  assert.equal(pendingStateOf([entry("readable"), entry("indexed")]), "readable")
  assert.equal(pendingStateOf([]), "readable")
})

test("record parameters round-trip; anything else is no record", () => {
  assert.equal(recordParam({ kind: "memory", id: "mem_1" }), "memory:mem_1")
  assert.deepEqual(parseRecordParam("file:ent_1"), { kind: "file", id: "ent_1" })
  assert.deepEqual(parseRecordParam("memory:a:b"), { kind: "memory", id: "a:b" })
  for (const value of [null, undefined, "", "file:", "entry:ent_1", "ent_1"]) assert.equal(parseRecordParam(value), undefined)
  assert.equal(recordHref({ kind: "file", id: "ent_1" }), "/files?select=file%3Aent_1")
  assert.equal(recordHref({ kind: "memory", id: "mem_1" }), "/memory?select=memory%3Amem_1")
})

const request = (id: string, route: string, at: string, over: Partial<RequestLog> = {}): RequestLog => ({
  id, created_at: at, method: route.split(" ")[0] ?? "GET", route, status: 200, duration_ms: 12, auth: "api_key", principal_id: "prn_agent",
  key_id: "key_1", key_name: "Agent · cursor · 2026-12-01", request_id: `req_${id}`, client: "mcp", ...over,
})

test("a request opens Request logs on its key, and on its endpoint when it is a retrieval", () => {
  assert.equal(requestHref(request("1", "POST /v2/retrieval/answer", "2026-12-04T10:00:00Z")), "/logs?key=key_1&range=7d&route=retrieval.answer")
  assert.equal(requestHref(request("2", "PUT /v2/spaces/:space_id/files", "2026-12-04T10:00:00Z")), "/logs?key=key_1&range=7d")
  assert.equal(requestHref({ route: "GET /v2/entries" }), "/logs?range=7d")
})

test("activity: what agents did, failed sources and new memories, newest first; records are capped so requests stay in view", () => {
  const requests = [
    request("r2", "GET /v2/spaces/:space_id/files", "2026-12-01T10:00:00Z"),
    request("r1", "POST /v2/retrieval/context", "2026-12-04T10:00:00Z"),
  ]
  const entry = (id: string, state: Entry["knowledge"]["state"], at: string): Entry =>
    ({ id, space_id: "s", title: id, created_at: at, updated_at: at, file: { path: `/${id}.md`, size: 1, media_type: "text/markdown" }, knowledge: { state } })
  const memory = (id: string, at: string, status: Memory["status"] = "confirmed"): Memory =>
    ({ id, kind: "fact", status, text: id, pinned: false, created_at: at, updated_at: at })
  const feed = activityFeed(
    requests,
    [entry("ent_bad", "failed", "2026-12-03T10:00:00Z"), entry("ent_ok", "indexed", "2026-12-04T11:00:00Z")],
    [1, 2, 3, 4, 5].map((n) => memory(`mem_${n}`, `2026-12-02T0${n}:00:00Z`)).concat(memory("mem_rejected", "2026-12-05T00:00:00Z", "rejected")),
    8,
  )
  assert.deepEqual(feed.map((item) => item.key), ["r:r1", "f:ent_bad", "m:mem_5", "m:mem_4", "m:mem_3", "r:r2"])
  assert.equal(feed[1]?.href, "/files?select=file%3Aent_bad")
  assert.equal(feed[2]?.href, "/memory?select=memory%3Amem_5")
  assert.equal(activityFeed(requests, [], [], 1).length, 1)
})

test("activity: a burst of the same thing by one agent is one row; another agent, another act or a failure is its own", () => {
  const at = (second: number) => `2026-12-04T10:00:${String(second).padStart(2, "0")}Z`
  const files = "GET /v2/spaces/:space_id/files"
  const feed = activityFeed([
    request("a", files, at(9)), request("b", files, at(8)), request("c", files, at(7), { key_id: "key_2" }),
    request("d", files, at(6)), request("e", files, at(5), { status: 404 }), request("f", "PUT /v2/spaces/:space_id/files", at(4)),
  ], [], [], 8)
  assert.deepEqual(feed.map((item) => (item.kind === "request" ? [item.row.id, item.action, item.count] : [])), [
    ["a", "entry.read", 2], ["c", "entry.read", 1], ["d", "entry.read", 1], ["e", "entry.read", 1], ["f", "entry.write", 1],
  ])
})

test("keyboard focus on the graph steps through nodes and stops at the ends", () => {
  const ids = ["a", "b", "c"]
  assert.equal(stepFocus(ids, undefined, 1), "a")
  assert.equal(stepFocus(ids, undefined, -1), "c")
  assert.equal(stepFocus(ids, "a", 1), "b")
  assert.equal(stepFocus(ids, "c", 10), "c")
  assert.equal(stepFocus(ids, "b", -10), "a")
  assert.equal(stepFocus(ids, "gone", 1), "a")
  assert.equal(stepFocus([], "a", 1), undefined)
})

test("files received but no memory yet, with processing in flight, read as extracting (not as an empty filter)", () => {
  const file = (state: "readable" | "searchable" | "indexed" | "failed") => ({ knowledge: { state } })
  assert.equal(extractingFiles([file("readable")], 0), 1)
  assert.equal(extractingFiles([file("readable"), file("searchable"), file("indexed")], 0), 3)
  assert.equal(extractingFiles([file("indexed")], 0), undefined, "everything is processed: the filter really matches nothing")
  assert.equal(extractingFiles([file("readable")], 2), undefined, "memories exist")
  assert.equal(extractingFiles([], 0), undefined, "no files")
  assert.equal(extractingFiles([file("failed")], 0), undefined)
})
