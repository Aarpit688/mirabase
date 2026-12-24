// The rules of the Activity page without a DOM: merging paged reads, what Live asks, who sent a request, which events
// are changes, and the export (pages/activity/activity-model.ts).
import assert from "node:assert/strict"
import test from "node:test"

import type { AuditEvent, RequestLog, RetrievalTrace } from "./observe/types.ts"
import {
  changeOf, clientText, consoleReads, csvOf, dueReads, errorChoices, helpOf, horizonOf, inFilters, isOwnPageRead, isReadEvent, KNOWN_CHANGES, LIVE_LIMIT_MS, LIVE_OVERLAP_MS, liveRead, liveStep,
  matchesText, memoriesFirst, mergeReads, nearDay, operationName, reasonOf, receivedOf, recordOf, tokensOf, whoOf, type LogRead,
} from "./pages/activity/activity-model.ts"
import { readActivity, type ActivityFilters } from "./pages/activity/address.ts"
import { ACTIVITY_STRINGS, type ActivityKey } from "./pages/activity/strings.ts"
import type { AgentSource } from "./pages/agents/contract.ts"
import { stringsProblems } from "./x/strings-check.ts"

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 22, 10, minute)).toISOString()
const log = (id: string, minute: number, change: Partial<RequestLog> = {}): RequestLog => ({
  id, created_at: at(minute), method: "POST", route: "POST /v2/retrieval/context", status: 200, duration_ms: 412, auth: "api_key", principal_id: "prn_agent",
  key_id: "key_1", key_name: "Agent · claude-code · 2026-12-18", request_id: `req_${id}`, client: "sdk-typescript", client_version: "0.11.4", ...change,
})
const read = (rows: readonly RequestLog[], next?: string): LogRead => ({ filters: {}, rows, next })
const filters = (search = ""): ActivityFilters => readActivity(new URLSearchParams(search))
const ids = (rows: readonly RequestLog[]) => rows.map((row) => row.id)

test("several reads are one list by time, each request once, and never below a row that may be missing", () => {
  const keys = read([log("a", 50), log("c", 40), log("e", 10)], "more")
  const signIns = read([log("b", 45), log("d", 30)], "more")
  assert.equal(horizonOf([keys, signIns])?.id, "d")
  // e is older than the end of the second read, which may go on with rows between d and e.
  assert.deepEqual(ids(mergeReads([keys, signIns])), ["a", "b", "c", "d"])
  assert.deepEqual(ids(mergeReads([keys, read(signIns.rows)])), ["a", "b", "c", "d", "e"])
  assert.deepEqual(ids(mergeReads([read([log("a", 50)]), read([log("a", 50)])], [log("z", 55), log("a", 50)])), ["z", "a"])
  assert.deepEqual(ids(mergeReads([read([log("1", 5), log("2", 5)])])), ["2", "1"], "the same time: by id, as the log orders them")
})

test("times with microseconds are ordered to the last digit", () => {
  const rows = [log("a", 0, { created_at: "2026-12-22T10:00:00.123400Z" }), log("b", 0, { created_at: "2026-12-22T10:00:00.123900Z" })]
  assert.deepEqual(ids(mergeReads([read(rows)])), ["b", "a"])
})

test("Load more reads on only where rows run out", () => {
  const long = read(Array.from({ length: 150 }, (_, index) => log(`k${String(index)}`, 30 - index)), "more")
  const short = read([log("s", 29)], "more")
  assert.deepEqual(dueReads([long, short]), [short], "the first read has a page waiting under the horizon")
  assert.deepEqual(dueReads([read([log("a", 1)])]), [])
})

test("requests sent from the console are read by route, and only without a source or an agent", () => {
  assert.deepEqual(consoleReads(filters("range=all")).map(({ auth, route }) => [auth, route]), [["console", "POST /v2/retrieval/search"], ["console", "POST /v2/retrieval/context"], ["console", "POST /v2/retrieval/answer"]])
  assert.equal(consoleReads(filters("operation=retrieval.context")).length, 1)
  assert.equal(consoleReads(filters("operation=GET+/v2/entries")).length, 0)
  assert.equal(consoleReads(filters("source=token")).length, 0)
  assert.equal(consoleReads(filters("agent=key:key_1")).length, 0)
})

test("this page's own reads are left out unless the filters ask for them", () => {
  const own = log("a", 1, { route: "GET /v2/request-logs", principal_id: "prn_me" })
  assert.equal(isOwnPageRead(own, "prn_me", filters()), true)
  assert.equal(isOwnPageRead(own, "prn_other", filters()), false)
  assert.equal(isOwnPageRead(log("b", 1, { principal_id: "prn_me" }), "prn_me", filters()), false)
  assert.equal(isOwnPageRead(own, "prn_me", filters("source=all")), false)
  assert.equal(isOwnPageRead(own, "prn_me", filters("operation=GET+/v2/request-logs")), false)
})

test("Live: one read per tick, nothing while hidden, over after ten minutes", () => {
  assert.equal(liveStep({ startedAt: 0, now: 10_000, visible: true }), "read")
  assert.equal(liveStep({ startedAt: 0, now: 10_000, visible: false }), "skip")
  assert.equal(liveStep({ startedAt: 0, now: LIVE_LIMIT_MS, visible: true }), "pause")
  assert.equal(liveStep({ startedAt: 0, now: LIVE_LIMIT_MS, visible: false }), "pause")
  const since = Date.UTC(2026, 11, 22, 10)
  const when = new Date(since - LIVE_OVERLAP_MS).toISOString()
  assert.deepEqual(liveRead(filters("status=failed"), ["key_1", "key_2"], since), { since: when }, "what one read cannot say is not split into several")
  assert.deepEqual(liveRead(filters("status=4xx&source=token&client=mcp&error=not_found"), ["key_1"], since), { since: when, client: "mcp", error_code: "not_found", key_id: "key_1", auth: "token", status_class: "4xx" })
})

test("a new request is listed by the same filters as the list itself", () => {
  const console = log("a", 1, { auth: "console", route: "GET /v2/entries" })
  assert.equal(inFilters(console, filters(), undefined), false, "a page of the console reading its data")
  assert.equal(inFilters({ ...console, route: "POST /v2/retrieval/search" }, filters(), undefined), true)
  assert.equal(inFilters(console, filters("source=console"), undefined), true)
  assert.equal(inFilters(log("a", 1), filters("source=token"), undefined), false)
  assert.equal(inFilters(log("a", 1), filters(), ["key_2"]), false)
  assert.equal(inFilters(log("a", 1, { status: 429 }), filters("status=failed"), undefined), true)
  assert.equal(inFilters(log("a", 1, { status: 429 }), filters("status=5xx"), undefined), false)
  assert.equal(inFilters(log("a", 1), filters("client=curl"), undefined), false)
})

test("operations and clients are named as short tokens", () => {
  assert.equal(operationName("POST /v2/retrieval/context"), "retrieval.context")
  assert.equal(operationName("DELETE /v2/entries/:entry_id"), "DELETE /entries/:entry_id")
  assert.equal(clientText(log("a", 1)), "sdk-ts/0.11")
  assert.equal(clientText(log("a", 1), true), "sdk-ts/0.11.4")
  assert.equal(clientText({ client: "mcp", client_version: "claude-code/2.1.14" }), "claude-code/2.1")
  assert.equal(clientText({ client: "mcp", client_name: "Cursor", client_version: "3.2.1" }), "Cursor/3.2")
  assert.equal(clientText({ client: "console" }), "console")
  assert.equal(clientText({ client: "unknown" }), undefined)
  assert.deepEqual(errorChoices([log("a", 1, { error_code: "forbidden" }), log("b", 1, { error_code: "No!" })], "not_found"), ["forbidden", "not_found"])
})

test("who sent it: the agent of the key, the key's own name, or a person in the console", () => {
  const rows = [{ id: "prn_agent", open: "agent", kind: "principal", group: "agent", name: "Claude Code", person: "Dana", personId: "prn_dana", keys: [{ id: "key_1" }] }] as unknown as readonly AgentSource[]
  const people = new Map([["prn_me", "You"]])
  assert.deepEqual(whoOf(log("a", 1), rows, people), { icon: "agent", console: false, name: "Claude Code", personId: "prn_dana", person: "Dana", agent: { kind: "agent", id: "prn_agent" } })
  assert.deepEqual(whoOf(log("a", 1, { key_id: "key_gone", key_name: "Old key" }), rows, people), { icon: "key", console: false, name: "Old key" })
  assert.deepEqual(whoOf(log("a", 1, { auth: "console", principal_id: "prn_me" }), rows, people), { icon: "person", console: true, personId: "prn_me", person: "You" })
})

test("a failure is worded from its code, and a 429 says only what its code says", () => {
  assert.equal(reasonOf(log("a", 1)), undefined)
  assert.deepEqual(reasonOf({ status: 403, error_code: "forbidden" }), { word: "noAccess" })
  assert.deepEqual(reasonOf({ status: 418, error_code: "teapot" }), { code: "teapot" })
  assert.deepEqual(reasonOf({ status: 502 }), { word: "serverError" })
  assert.equal(helpOf({ status: 429, error_code: "rate_limited" }), "rate")
  assert.equal(helpOf({ status: 429, error_code: "quota_exceeded" }), "quota")
  assert.equal(helpOf({ status: 429, error_code: "too_many_jobs" }), "jobs")
  assert.equal(helpOf({ status: 429, error_code: "something_new" }), "slow")
  const said = (status: number, error_code: string) => [reasonOf({ status, error_code }), helpOf({ status, error_code })]
  assert.deepEqual(said(403, "proposal_required"), [{ word: "needsReview" }, "review"], "a write that must be proposed is no lack of access")
  assert.deepEqual(said(503, "answer_not_configured"), [{ word: "noModel" }, "noModel"])
  assert.deepEqual(said(503, "embedding_not_configured"), [{ word: "noModel" }, "noModel"])
  assert.deepEqual(said(502, "model_failed"), [{ word: "modelFailed" }, "model"])
  for (const code of ["service_unavailable", "table_unavailable", "object_store_unavailable", "original_unavailable"]) assert.deepEqual(reasonOf({ status: 503, error_code: code }), { word: "unavailable" })
  assert.equal(helpOf({ status: 503 }), "server")
})

test("text finds a row by any of its words; yesterday is a calendar day", () => {
  assert.equal(matchesText("claude  429", ["Claude Code", undefined, "429"]), true)
  assert.equal(matchesText("claude 500", ["Claude Code", "429"]), false)
  const now = new Date(2026, 11, 22, 0, 30).getTime()
  assert.equal(nearDay(new Date(2026, 11, 22, 0, 10).toISOString(), now), "today")
  assert.equal(nearDay(new Date(2026, 11, 21, 23, 50).toISOString(), now), "yesterday")
  assert.equal(nearDay(new Date(2026, 11, 20, 23, 50).toISOString(), now), undefined)
})

test("the export quotes what it must and runs no formula", () => {
  const text = csvOf([log("a", 1, { error_code: undefined as never })], () => ({ name: '=HYPERLINK("x"), Inc', person: "@dana" }))
  const [head, row] = text.split("\r\n")
  assert.match(head ?? "", /^time,status,error_code,agent,person,credential,operation,/u)
  assert.ok(row?.includes(`"'=HYPERLINK(""x""), Inc",'@dana,api_key,`), String(row))
})

test("the strip of tokens is a part per source that sent something", () => {
  const summary = { tokens_used: 1731, budget_tokens: 2000, sources: [{ source: "memory", used: 731, picked: 3 }, { source: "files", used: 1000, picked: 8 }, { source: "skills", used: 0, picked: 0 }] } as RetrievalTrace["summary"]
  assert.deepEqual(tokensOf(summary), { used: 1731, budget: 2000, parts: [{ source: "memory", used: 731, share: 36.55 }, { source: "files", used: 1000, share: 50 }] })
  assert.equal(tokensOf({}), undefined, "a search counts no tokens")
  assert.equal(memoriesFirst({ kind: "context", summary }), 3)
  assert.equal(memoriesFirst({ kind: "search", summary }), 0)
  assert.deepEqual(receivedOf([{ entry_id: "a", version_id: "1" }, { entry_id: "b", version_id: "1" }, { entry_id: "a", version_id: "1" }]), [{ entryId: "a", items: 2 }, { entryId: "b", items: 1 }])
})

test("reads are no changes; an action nobody knows is kept", () => {
  for (const action of ["entry.read", "request_logs.read", "audit.read", "retrieval.trace_read", "version.content", "memory.list", "mira.context"]) assert.equal(isReadEvent(action), true, action)
  for (const action of ["api_key.issue", "entry.trash", "memory.review", "something.new", "mira.write"]) assert.equal(isReadEvent(action), false, action)
  assert.equal(changeOf("something.new"), undefined)
  assert.equal(changeOf("toString"), undefined)
  assert.deepEqual(KNOWN_CHANGES.filter(isReadEvent), [])
})

test("a record opens only where the event says enough to find it", () => {
  const event = (change: Partial<AuditEvent>): AuditEvent => ({ id: "a", action: "entry.restore", outcome: "allowed", principal_id: "p", resource_kind: "entry", resource_id: "e1", created_at: at(1), ...change })
  assert.deepEqual(recordOf(event({ space_id: "col_1" })), { kind: "file", id: "e1" })
  assert.equal(recordOf(event({})), undefined, "no Space, no address")
  assert.equal(recordOf(event({ space_id: "col_1", action: "entry.purge" })), undefined)
  assert.deepEqual(recordOf(event({ space_id: "col_1", action: "entry.purge", outcome: "denied" })), { kind: "file", id: "e1" })
  assert.deepEqual(recordOf(event({ resource_kind: "api_key", resource_id: "key_1", action: "api_key.revoke" })), { kind: "key", id: "key_1" })
  assert.equal(recordOf(event({ resource_kind: "webhook" })), undefined)
})

test("every text exists in the three languages, and every change has its sentence", () => {
  assert.deepEqual(stringsProblems(ACTIVITY_STRINGS), [])
  for (const action of KNOWN_CHANGES) {
    const change = changeOf(action)
    assert.ok(change)
    for (const key of [`did.${change.verb}`, `tried.${change.verb}`, `object.${change.object}`]) assert.ok(ACTIVITY_STRINGS.en[key as ActivityKey], `${action}: ${key}`)
  }
})
