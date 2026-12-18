import assert from "node:assert/strict"
import { test } from "node:test"

import { stepFocus } from "./graph-focus.ts"
import { activityFeed, eventHref, extractingFiles, indexStatusOf, indexTone, nextActionOf, parseRecordParam, pendingStateOf, recordHref, recordParam } from "./overview-model.ts"
import type { AuditEvent, Entry, Memory } from "./space-data.ts"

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

test("an audit event links to its record when it names one, else to its page", () => {
  const event = (action: string, resource_kind: string, resource_id?: string) => ({ action, resource_kind, ...(resource_id === undefined ? {} : { resource_id }) })
  assert.equal(eventHref(event("memory.update", "memory", "mem_9")), "/memory?select=memory%3Amem_9")
  assert.equal(eventHref(event("entry.read", "entry", "ent_9")), "/files?select=file%3Aent_9")
  assert.equal(eventHref(event("memory.update", "memory")), "/memory")
  assert.equal(eventHref(event("tree.read", "tree")), "/files")
  assert.equal(eventHref(event("api_key.issue", "api_key", "key_1")), "/keys")
  assert.equal(eventHref(event("retrieval.context", "context")), "/logs?range=7d&route=retrieval.context")
  assert.equal(eventHref({ ...event("retrieval.answer", "context"), key_id: "key_1" }), "/logs?key=key_1&range=7d&route=retrieval.answer")
  assert.equal(eventHref(event("billing.adjust", "billing")), undefined)
})

test("activity: requests, failed sources and new memories, newest first; records are capped so requests stay in view", () => {
  const events: AuditEvent[] = [
    { id: "e1", action: "retrieval.context", outcome: "allowed", principal_id: "p", resource_kind: "context", created_at: "2026-12-04T10:00:00Z" },
    { id: "e2", action: "entry.read", outcome: "allowed", principal_id: "p", resource_kind: "entry", resource_id: "ent_ok", created_at: "2026-12-01T10:00:00Z" },
  ]
  const entry = (id: string, state: Entry["knowledge"]["state"], at: string): Entry =>
    ({ id, space_id: "s", title: id, created_at: at, updated_at: at, file: { path: `/${id}.md`, size: 1, media_type: "text/markdown" }, knowledge: { state } })
  const memory = (id: string, at: string, status: Memory["status"] = "confirmed"): Memory =>
    ({ id, kind: "fact", status, text: id, pinned: false, created_at: at, updated_at: at })
  const feed = activityFeed(
    events,
    [entry("ent_bad", "failed", "2026-12-03T10:00:00Z"), entry("ent_ok", "indexed", "2026-12-04T11:00:00Z")],
    [1, 2, 3, 4, 5].map((n) => memory(`mem_${n}`, `2026-12-02T0${n}:00:00Z`)).concat(memory("mem_rejected", "2026-12-05T00:00:00Z", "rejected")),
    8,
  )
  assert.deepEqual(feed.map((item) => item.key), ["e:e1", "f:ent_bad", "m:mem_5", "m:mem_4", "m:mem_3", "e:e2"])
  assert.equal(feed[1]?.href, "/files?select=file%3Aent_bad")
  assert.equal(feed[2]?.href, "/memory?select=memory%3Amem_5")
  assert.equal(activityFeed(events, [], [], 1).length, 1)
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
