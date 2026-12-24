// What Home lists under Needs you (pages/home/needs-model.ts): the order, the cap, the counts and their bounds.
import assert from "node:assert/strict"
import { test } from "node:test"

import type { ApiKey, BillingAlert } from "./api.ts"
import type { RequestLog } from "./observe/types.ts"
import { actionable, daysLeft, failCauseOf, memoryRows, needRows, usageNeed, usageOf, type NeedsInput } from "./pages/home/needs-model.ts"
import { failedRequestsHref, IGNORED_MAX, withIgnored, withoutIgnored } from "./pages/home/verbs.ts"
import { placeHref } from "./routes.ts"
import type { Entry, Memory } from "./space-data.ts"

const NOW = new Date(2026, 11, 22, 10, 42)
const at = (hour: number, minute = 0, day = 22): string => new Date(2026, 11, day, hour, minute).toISOString()

const memory = (id: string, space = "sp_a"): Memory => ({ id, text: `text of ${id}`, status: "candidate", space_id: space, created_at: at(9) }) as unknown as Memory
const failed = (id: string, space = "sp_a"): Entry => ({ id, space_id: space, title: id, created_at: at(8), file: { path: `/in/${id}.pdf` }, knowledge: { state: "failed" } }) as unknown as Entry
const apiKey = (id: string, days: number | undefined, more: Partial<ApiKey> = {}): ApiKey => ({
  id, name: `key ${id}`, ...(days === undefined ? {} : { expires_at: new Date(NOW.getTime() + days * 86_400_000 + 3_600_000).toISOString() }), ...more,
}) as unknown as ApiKey
const request = (key: string, status: number, time = at(10)): RequestLog => ({ id: `${key}-${time}-${String(status)}`, key_id: key, principal_id: "p", client: "api", status, created_at: time, route: "POST /v2/context" }) as unknown as RequestLog
const alert = (id: string, kind = "low_balance", acknowledged = false): BillingAlert => ({ id, kind, created_at: at(7), ...(acknowledged ? { acknowledged_at: at(8) } : {}) }) as unknown as BillingAlert

const input = (over: Partial<NeedsInput> = {}): NeedsInput => ({
  spaceId: "sp_a", failed: [], review: [], complete: true, ignored: [], decided: new Set(), drawn: [], keys: undefined, requests: undefined,
  requestsFrom: undefined, agentName: (row) => row.key_id ?? "agent", alerts: undefined, alertsMore: false, usage: undefined, spaceNames: undefined,
  reviews: undefined, now: NOW, ...over,
})
const types = (over: Partial<NeedsInput>): string[] => needRows(input(over)).map((row) => row.type)

test("nothing to do draws no rows, and an unread store is not a need", () => {
  assert.deepEqual(needRows(input()), [])
  assert.deepEqual(needRows(input({ failed: undefined, review: undefined })), [])
})

test("the order is memories, failed files, keys, agents, alerts, usage, other Spaces, reviews", () => {
  const rows = types({
    review: [memory("m1"), memory("mx", "sp_b")], failed: [failed("f1")], keys: [apiKey("k1", 3)], requests: [request("k9", 500)],
    alerts: [alert("a1", "debt")], usage: { used: 90, limit: 100, resets: at(0, 0, 31) }, spaceNames: new Map([["sp_b", "Research"]]), reviews: 2,
  })
  // The alert stands for the meter: no usage row beside it.
  assert.deepEqual(rows, ["memory", "failed", "key", "agent", "alert", "space", "reviews"])
})

test("two rows per type, then one line with the true rest", () => {
  const rows = needRows(input({ review: [1, 2, 3, 4, 5].map((n) => memory(`m${String(n)}`)), failed: [1, 2, 3].map((n) => failed(`f${String(n)}`)) }))
  assert.deepEqual(rows.map((row) => row.type), ["memory", "memory", "moreReview", "failed", "failed", "moreFailed"])
  const more = rows[2]
  assert.ok(more?.type === "moreReview")
  assert.deepEqual(more.n, { n: 3, exact: true })
  const rest = rows[5]
  assert.ok(rest?.type === "moreFailed")
  assert.deepEqual(rest.entries.map((entry) => entry.id), ["f3"])
})

test("a store that read a full page marks its counts as lower bounds", () => {
  const rows = needRows(input({ review: [1, 2, 3].map((n) => memory(`m${String(n)}`)), complete: false }))
  const more = rows.find((row) => row.type === "moreReview")
  assert.ok(more?.type === "moreReview")
  assert.deepEqual(more.n, { n: 1, exact: false })
})

test("on a phone one row per type", () => {
  assert.deepEqual(types({ review: [memory("m1"), memory("m2")], failed: [failed("f1"), failed("f2")], cap: 1 }), ["memory", "moreReview", "failed", "moreFailed"])
})

test("a decided memory keeps its place and the next one joins below it", () => {
  const all = [memory("m1"), memory("m2"), memory("m3"), memory("m4")]
  const first = memoryRows({ spaceId: "sp_a", review: all, decided: new Set(), drawn: [], cap: 2 })
  assert.deepEqual(first.rows.map((row) => row.id), ["m1", "m2"])
  assert.equal(first.rest, 2)
  // m1 was confirmed: the store no longer lists it once it is sent.
  const next = memoryRows({ spaceId: "sp_a", review: all.slice(1), decided: new Set(["m1"]), drawn: first.rows, cap: 2 })
  assert.deepEqual(next.rows.map((row) => row.id), ["m1", "m2", "m3"])
  assert.equal(next.rest, 1)
  // Decided elsewhere and gone from the store: the row leaves.
  const gone = memoryRows({ spaceId: "sp_a", review: [memory("m3")], decided: new Set(), drawn: next.rows, cap: 2 })
  assert.deepEqual(gone.rows.map((row) => row.id), ["m3"])
})

test("an ignored failed file is not listed and not counted", () => {
  assert.deepEqual(types({ failed: [failed("f1"), failed("f2"), failed("f3")], ignored: ["f1"] }), ["failed", "failed"])
  assert.deepEqual(withIgnored(["a"], "b"), ["a", "b"])
  assert.deepEqual(withIgnored(["a"], "a"), ["a"])
  assert.deepEqual(withoutIgnored(["a", "b"], "a"), ["b"])
  const many = Array.from({ length: IGNORED_MAX }, (_, n) => `e${String(n)}`)
  const kept = withIgnored(many, "new")
  assert.equal(kept.length, IGNORED_MAX)
  assert.equal(kept.at(-1), "new")
})

test("keys: within seven days, soonest first; revoked, later and unlimited keys are not needs", () => {
  const rows = needRows(input({ keys: [apiKey("late", 30), apiKey("b", 5), apiKey("gone", 1, { revoked_at: at(1) } as Partial<ApiKey>), apiKey("a", 0), apiKey("never", undefined), apiKey("c", 7)] }))
  assert.deepEqual(rows.map((row) => (row.type === "key" ? `${row.apiKey.id}:${String(row.days)}` : row.type)), ["a:0", "b:5", "moreKeys"])
  assert.equal(daysLeft(undefined, NOW), undefined)
})

test("keys: the days left are calendar days, also when the clocks change on the way", () => {
  const zone = process.env["TZ"]
  process.env["TZ"] = "America/New_York"
  try {
    // 14 March 2027 has 23 hours in New York, 7 November 2027 has 25.
    assert.equal(daysLeft("2027-03-15T16:00:00Z", new Date("2027-03-12T17:00:00Z")), 3)
    assert.equal(daysLeft("2027-11-08T17:00:00Z", new Date("2027-11-05T16:00:00Z")), 3)
  } finally {
    if (zone === undefined) delete process.env["TZ"]
    else process.env["TZ"] = zone
  }
})

test("agents: failures of today per credential, the main cause, most first", () => {
  const rows = needRows(input({
    requests: [request("k1", 429), request("k1", 429), request("k1", 500), request("k2", 401), request("k3", 200), request("k4", 404), request("k1", 429, at(23, 0, 21))],
  }))
  assert.deepEqual(rows.map((row) => (row.type === "agent" ? `${row.agent}:${String(row.n.n)}:${row.cause}` : row.type)), ["k1:3:rate", "k2:1:auth"])
  assert.equal(failCauseOf(404), undefined)
  assert.equal(failCauseOf(503), "server")
})

test("the failed requests of a row are linked by the kind of failure the row names", () => {
  const sample = request("k1", 429)
  // A rate limit and a refused key are 4xx: the 5xx filter would open an empty log.
  assert.equal(failedRequestsHref("rate", sample), placeHref("activity", { agent: "k1", status: "4xx" }))
  assert.equal(failedRequestsHref("auth", sample), placeHref("activity", { agent: "k1", status: "4xx" }))
  assert.equal(failedRequestsHref("server", sample), placeHref("activity", { agent: "k1", status: "failed" }))
  // An agent a person signed in to has no key: the log is asked for its kind of credential, else it hides them.
  assert.equal(failedRequestsHref("server", { auth: "token" } as RequestLog), placeHref("activity", { status: "failed", source: "token" }))
  const more = (requests: readonly RequestLog[]) => needRows(input({ requests, cap: 1 })).find((row) => row.type === "moreAgents")
  const same = more([request("k1", 500), request("k1", 500), request("k2", 401), request("k3", 429)])
  assert.ok(same?.type === "moreAgents" && same.cause !== undefined)
  assert.equal(failedRequestsHref(same.cause), placeHref("activity", { status: "4xx", source: "all" }))
  const mixed = more([request("k1", 500), request("k1", 500), request("k2", 401), request("k3", 500)])
  assert.ok(mixed?.type === "moreAgents" && mixed.cause === undefined)
  assert.equal(failedRequestsHref(mixed.cause), placeHref("activity", { source: "all" }))
})

test("nobody is asked for what they may not do", () => {
  const needs = { failed: [failed("f1"), failed("f2", "sp_read")], review: [memory("m1"), memory("m2", "sp_read")] }
  const ids = (granted: readonly string[], readOnly: readonly string[] = []) => {
    const mine = actionable(needs, new Set(granted) as never, new Set(readOnly))
    return [(mine.failed ?? []).map((entry) => entry.id), (mine.review ?? []).map((item) => item.id)]
  }
  assert.deepEqual(ids(["knowledge:write", "memory:confirm"]), [["f1", "f2"], ["m1", "m2"]])
  assert.deepEqual(ids(["knowledge:write"]), [["f1", "f2"], []])
  assert.deepEqual(ids(["memory:confirm"]), [[], ["m1", "m2"]])
  assert.deepEqual(ids(["knowledge:write", "memory:confirm"], ["sp_read"]), [["f1"], ["m1"]], "a Space they only read")
  assert.deepEqual(actionable(undefined, new Set(), new Set()), { failed: undefined, review: undefined })
})

test("agents: a log that was not read back to midnight gives lower bounds", () => {
  const whole = needRows(input({ requests: [request("k1", 500)], requestsFrom: at(0, 0, 21) }))[0]
  const part = needRows(input({ requests: [request("k1", 500)], requestsFrom: at(9) }))[0]
  assert.ok(whole?.type === "agent" && part?.type === "agent")
  assert.equal(whole.n.exact, true)
  assert.equal(part.n.exact, false)
})

test("usage: a row from 80 % of the limit, unless an alert about the balance or budget says it", () => {
  const resets = at(0, 0, 31)
  assert.equal(usageNeed({ used: 79, limit: 100, resets }, []), undefined)
  assert.deepEqual(usageNeed({ used: 80, limit: 100, resets }, []), { percent: 80, resets })
  assert.equal(usageNeed({ used: 5, limit: 0, resets }, []), undefined)
  assert.equal(usageNeed(undefined, []), undefined)
  assert.deepEqual(types({ usage: { used: 95, limit: 100, resets } }), ["usage"])
  assert.deepEqual(types({ usage: { used: 95, limit: 100, resets }, alerts: [alert("a", "budget_threshold", true)] }), ["usage"])
  assert.deepEqual(types({ alerts: [alert("a"), alert("b"), alert("c")], alertsMore: true }), ["alert", "alert", "moreAlerts"])
})

test("usageOf reads this month's model tokens; no limit is no meter", () => {
  const window_start = new Date(Date.UTC(2026, 11, 1)).toISOString()
  assert.deepEqual(usageOf([{ metric: "writes", window_start, used: 1, limit: 2 }, { metric: "model_tokens", window_start, used: 10, limit: 100 }], false), { used: 10, limit: 100, resets: new Date(Date.UTC(2027, 0, 1)).toISOString() })
  assert.equal(usageOf([{ metric: "model_tokens", window_start, used: 10 }], false), undefined)
  assert.equal(usageOf([{ metric: "model_tokens", window_start, used: 10, limit: 0 }], true), undefined)
  assert.equal(usageOf(undefined, false), undefined)
})

test("other Spaces: one row per Space with its counts; a Space without a known name is not drawn", () => {
  const rows = needRows(input({
    failed: [failed("f1", "sp_b"), failed("f2", "sp_b"), failed("f3", "sp_c"), failed("f4", "sp_hidden")], review: [memory("m1", "sp_b"), memory("m2", "sp_c")],
    spaceNames: new Map([["sp_b", "Research"], ["sp_c", "Engineering"]]),
  }))
  assert.deepEqual(rows.map((row) => (row.type === "space" ? `${row.name}:${String(row.failed.n)}:${String(row.review.n)}` : row.type)), ["Research:2:1", "Engineering:1:1"])
  assert.deepEqual(types({ failed: [failed("f1", "sp_b")] }), [])
  // One left over is named; more than one is a line with their number.
  const spaces = ["sp_b", "sp_c", "sp_d", "sp_e"]
  const inSpaces = (n: number) => ({ failed: spaces.slice(0, n).map((id) => failed(`f-${id}`, id)), spaceNames: new Map(spaces.map((id) => [id, id])) })
  assert.deepEqual(types(inSpaces(3)), ["space", "space", "space"])
  assert.deepEqual(types(inSpaces(4)), ["space", "space", "moreSpaces"])
})
