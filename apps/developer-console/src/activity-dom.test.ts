// The Activity page as a person uses it: what it asks the log, what a row says, Live, the inspector of a request, the
// changes and the queue (pages/Activity.tsx).
import assert from "node:assert/strict"
import { act } from "react"
import { after, before, beforeEach, test } from "node:test"

import type { AuditEvent, RequestLog, RetrievalTrace } from "./observe/types.ts"
import { click, control, has, json, key, pause, rowNames, rowOf, SPACE, startKit, text, type, until, type EngineOptions, type Kit } from "./pages/files/test-kit.ts"

const SESSION = { account_id: "a", tenant_id: "t", principal_id: "prn_me", role: "owner", providers: [], current_terms_version: "", terms_accepted: true, created_at: "" }
type Edition = { name: string; processingQueue?: boolean }
let kit: Kit
let Activity: unknown
let edition: Edition
let plain: Edition
before(async () => {
  kit = await startKit("activity")
  Activity = (await kit.load<{ Activity: unknown }>("/src/pages/Activity.tsx")).Activity
  edition = (await kit.load<{ edition: Edition }>("/src/edition/local.tsx")).edition
  plain = { name: edition.name, processingQueue: edition.processingQueue === true }
})
beforeEach(() => { Object.assign(edition, plain) })
after(async () => { await kit.close() })

/** An edition with console sign-ins and a processing queue. */
const withConsole = () => { Object.assign(edition, { name: "hosted", processingQueue: true }) }
const props = (api: unknown, role = "owner") => ({ api, session: { ...SESSION, role }, space: SPACE, spaces: "ready", features: undefined })
const NOW = Date.now()
const ago = (seconds: number): string => new Date(NOW - seconds * 1000).toISOString()
const log = (id: string, seconds: number, change: Partial<RequestLog> = {}): RequestLog => ({
  id, created_at: ago(seconds), method: "POST", route: "POST /v2/retrieval/search", status: 200, duration_ms: 412, auth: "api_key", principal_id: "prn_bot",
  key_id: "key_1", key_name: "support-widget", request_id: `req_${id}`, client: "sdk-typescript", client_version: "0.11.4", ...change,
})
const KEYS = [
  { id: "key_1", name: "support-widget", prefix: "mb_live_ab", capabilities: ["knowledge:read"], created_at: "2026-12-05T00:00:00Z", principal_id: "prn_bot", created_by: "prn_me" },
]
const PRINCIPALS = [
  { id: "prn_me", kind: "human", roles: ["tenant_admin"], capabilities: ["knowledge:read", "knowledge:write", "knowledge:manage"], created_at: "2026-12-01T00:00:00Z" },
  { id: "prn_bot", kind: "agent", roles: [], capabilities: ["knowledge:read"], created_at: "2026-12-02T00:00:00Z", display_name: "Support widget" },
]
const page = (data: readonly unknown[], next?: string) => json({ data, ...(next === undefined ? {} : { next_cursor: next }) })
/** An engine with one agent; `logs` answers the request log. */
const engineOf = (logs: (url: URL) => Response, routes: NonNullable<EngineOptions["routes"]> = {}) => kit.engine({
  routes: {
    "GET /v2/spaces": () => page([SPACE]), "GET /v2/api-keys": () => page(KEYS), "GET /v2/principals": () => page(PRINCIPALS), [`GET /v2/spaces/${SPACE.id}/members`]: () => page([]),
    "GET /v2/request-logs": logs, ...routes,
  },
})
/** The page's own reads of the log; the rows of the agents ask for the last request of a key (`limit=1`) besides. */
const reads = (requests: readonly string[]) => requests.filter((request) => request.startsWith("GET /v2/request-logs?") && query(request).get("limit") !== "1")
const query = (request: string) => new URLSearchParams(request.split("?")[1] ?? "")
const inspector = () => document.querySelector('[data-keys~="inspector"]')
const open = async (host: HTMLElement, name: string) => { await click(rowOf(name, host).querySelector("a.x-row-link")!) }

test("a member sees why there is nothing, and nothing is asked", async () => {
  kit.reset("/activity?open=request:rql_1")
  const engine = engineOf(() => page([]))
  const host = await kit.mount("en", Activity, props(engine.api, "member"))
  assert.match(text(host), /An Owner or Admin can see requests\./u)
  await pause(60)
  assert.deepEqual(engine.requests, [])
})

test("rows: time first, the agent by its name, the failure in words; no Tokens and no Space", async () => {
  kit.reset("/activity")
  const engine = engineOf(() => page([log("a", 5), log("b", 9, { status: 429, error_code: "rate_limited" }), log("c", 12, { key_id: "key_gone", key_name: "Old key" })]))
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the names of the agents", () => rowNames(host)[0] === "Support widget · You" || rowNames(host)[0] === "Support widget")
  assert.deepEqual([...host.querySelectorAll('[role="columnheader"]')].map((cell) => cell.textContent), ["Time", "Status", "Agent", "Operation", "Client", "Latency", "Actions"])
  assert.equal(rowNames(host)[2], "Old key")
  const failed = host.querySelector('[data-row="b"]')
  assert.match(text(failed!), /429.*rate limit.*retrieval\.search.*sdk-ts\/0\.11.*412 ms/u)
  assert.equal(failed?.querySelector('[data-bad="true"]')?.textContent, "429")
  assert.match(text(host), /Today, /u)
  assert.equal(text(host).includes("prn_"), false, "no raw id of a person")
  assert.deepEqual(reads(engine.requests).map((request) => query(request).get("auth")), ["api_key", "token"], "the requests of agents and keys: one read for each kind of sign-in")
})

test("a full first page is `100+`, Load more goes on from the cursor, and a failure keeps the rows", async () => {
  kit.reset("/activity?range=all")
  let broken = false
  const engine = engineOf((url) => {
    if (broken) return json({ error: { code: "bad_gateway", message: "x" } }, 502)
    return url.searchParams.get("cursor") === "next" ? page([log("last", 9000)]) : page(Array.from({ length: 100 }, (_, index) => log(`r${String(index)}`, index)), "next")
  })
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the first page", () => rowNames(host).length === 100)
  assert.match(text(), /100\+ requests · All kept/u)
  broken = true
  await click(control("Load more", host))
  await until("the reason in the foot", () => host.querySelector(".x-list-foot [role=alert]") !== null)
  assert.equal(rowNames(host).length, 100)
  broken = false
  await click(control("Load more", host))
  await until("the last row", () => rowNames(host).length === 101)
  assert.match(text(), /101 requests/u)
  assert.equal(has("Load more", host), false)
  assert.equal(query(reads(engine.requests).at(-1)!).get("cursor"), "next")
})

test("the address filters: the keys of an agent, a status; a code that is none is not sent", async () => {
  kit.reset("/activity?agent=agent:prn_bot&status=4xx&error=No%20Code!")
  const engine = engineOf(() => page([]))
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the empty state", () => text(host).includes("No requests match these filters."))
  const [asked] = reads(engine.requests).map(query)
  assert.deepEqual([asked?.get("key_id"), asked?.get("status_class"), asked?.get("error_code")], ["key_1", "4xx", null])
  await click(control("Clear filters", host))
  await until("the plain empty state", () => text(host).includes("No requests in this range."))
  assert.equal(location.search.includes("agent"), false)
})

test("an agent nobody knows is said, a key nobody knows is asked for", async () => {
  kit.reset("/activity?agent=agent:prn_none")
  const engine = engineOf(() => page([]))
  await kit.mount("en", Activity, props(engine.api))
  await until("the missing agent", () => has("Clear filters"))
  assert.equal(reads(engine.requests).length, 0)
  kit.reset("/activity?agent=key:key_deleted")
  const second = engineOf(() => page([log("a", 5, { key_id: "key_deleted", key_name: "Old key" })]))
  const host = await kit.mount("en", Activity, props(second.api))
  await until("its requests", () => rowNames(host).length === 1)
  assert.equal(query(reads(second.requests)[0]!).get("key_id"), "key_deleted")
})

test("a list that cannot be read says why and can be tried again", async () => {
  kit.reset("/activity")
  let status = 500
  const engine = engineOf(() => (status === 200 ? page([log("a", 5)]) : json({ error: { code: "internal", message: "x" } }, status)))
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the error", () => has("Retry", host))
  assert.equal(rowNames(host).length, 0)
  status = 200
  await click(control("Retry", host))
  await until("the row", () => rowNames(host).length === 1)
})

test("text filters the loaded rows without a request, and says so", async () => {
  kit.reset("/activity")
  const engine = engineOf(() => page([log("a", 5), log("b", 6, { route: "GET /v2/entries/:entry_id" })]))
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the rows", () => rowNames(host).length === 2)
  const before = reads(engine.requests).length
  await type(host.querySelector("input")!, "entries")
  await until("one row", () => rowNames(host).length === 1)
  assert.equal(host.querySelector(".x-field-note") === null, false, "the field says that only loaded rows are looked through")
  await type(host.querySelector("input")!, "nothing like this")
  await until("the empty state", () => text(host).includes("No loaded request matches this text."))
  assert.equal(reads(engine.requests).length, before)
})

test("a pasted request id, log id or trace id opens its request, once", async () => {
  const wanted = log("0c5b2d9a", 90_000, { id: "rql_0c5b2d9a11", request_id: "req_0c5b2d9a11", trace_id: "trc_0c5b2d9a11" })
  for (const id of ["req_0c5b2d9a11", "rql_0c5b2d9a11", "trc_0c5b2d9a11"]) {
    kit.reset("/activity")
    const engine = engineOf((url) => (url.searchParams.get("request_id") === wanted.request_id || url.searchParams.get("trace_id") === wanted.trace_id ? page([wanted]) : page([log("a", 5)])), {
      [`GET /v2/request-logs/${wanted.id}`]: () => json(wanted), [`GET /v2/retrieval/traces/${wanted.trace_id!}`]: () => json({ id: wanted.trace_id, kind: "search", created_at: wanted.created_at, query: "refund policy", citations: [], summary: {} }),
    })
    const host = await kit.mount("en", Activity, props(engine.api))
    await until("the list", () => rowNames(host).length === 1)
    await type(host.querySelector("input")!, id)
    await until(`the request of ${id}`, () => inspector() !== null && text(inspector()!).includes(wanted.request_id))
    assert.equal(new URLSearchParams(location.search).get("open"), `request:${wanted.id}`)
    await click(control("Close", inspector()!))
    await act(async () => { await pause(60) })
    assert.equal(inspector() === null, true, "closed stays closed")
  }
})

test("an id with no request says so", async () => {
  kit.reset("/activity?q=req_ffffffff0000")
  const engine = engineOf((url) => (url.searchParams.has("request_id") ? page([]) : page([log("a", 5)])))
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the answer", () => has("Clear filters", host))
  assert.equal(rowNames(host).length, 0)
})

test("while a pasted id is looked up the page says so", async () => {
  kit.reset("/activity?q=req_ffffffff0000")
  let answer: (() => void) | undefined
  const engine = engineOf((url) => (url.searchParams.has("request_id") ? new Promise<Response>((resolve) => { answer = () => { resolve(page([])) } }) as unknown as Response : page([log("a", 5)])))
  await kit.mount("en", Activity, props(engine.api))
  const { ACTIVITY_STRINGS } = await kit.load<typeof import("./pages/activity/strings.ts")>("/src/pages/activity/strings.ts")
  await until("the request", () => answer !== undefined)
  await until("the words", () => text().includes(ACTIVITY_STRINGS.en["id.reading"]))
  await act(async () => { answer?.() })
  await until("they go", () => !text().includes(ACTIVITY_STRINGS.en["id.reading"]))
})

test("an agent with more than ten keys: ten are read, and the page says so", async () => {
  kit.reset("/activity?agent=agent:prn_bot")
  const many = Array.from({ length: 12 }, (_, index) => ({ ...KEYS[0], id: `key_${String(index)}` }))
  const engine = engineOf(() => page([]), { "GET /v2/api-keys": () => page(many) })
  await kit.mount("en", Activity, props(engine.api))
  await until("the reads", () => new Set(reads(engine.requests).map((request) => query(request).get("key_id"))).size >= 10)
  await pause(60)
  assert.equal(new Set(reads(engine.requests).map((request) => query(request).get("key_id"))).size, 10)
  assert.match(text(), /\b10\b/u)
})

test("the filter of agents calls the person in front of the screen You", async () => {
  kit.reset("/activity")
  const engine = engineOf(() => page([log("a", 5)]), { "GET /v2/api-keys": () => page([...KEYS, { ...KEYS[0], id: "key_2", name: "mine", principal_id: "prn_me" }]) })
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the row", () => rowNames(host).length === 1)
  const button = [...host.querySelectorAll(".x-filterbar button")].find((item) => /agent/iu.test(item.textContent ?? ""))
  assert.ok(button)
  await click(button as unknown as HTMLElement)
  const items = () => [...document.querySelectorAll('[role^="menuitem"], [role="option"]')].map((item) => item.textContent ?? "")
  await until("the choices", () => items().length > 0)
  assert.equal(items().some((item) => item.includes("You")), true, items().join(" | "))
  assert.equal(items().some((item) => item.includes("prn_")), false)
})

test("requests a person sent from the console are listed as theirs, the page's own reads are left out", async () => {
  withConsole()
  kit.reset("/activity")
  const mine = log("c", 3, { auth: "console", principal_id: "prn_me", key_id: undefined as never, key_name: undefined as never, client: "console" })
  const engine = engineOf((url) => {
    if (url.searchParams.get("auth") === "console") return page(url.searchParams.get("route") === "POST /v2/retrieval/search" ? [mine, { ...mine, id: "d", request_id: "req_d", created_at: ago(4), principal_id: "prn_dana" }] : [])
    return page([log("a", 5), log("own", 6, { route: "GET /v2/request-logs", principal_id: "prn_me", key_name: "me" })])
  })
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the names", () => rowNames(host).includes("Dana · Console"))
  assert.equal(rowNames(host)[0], "You · Console")
  assert.equal(host.querySelector('[data-row="own"]'), null)
  assert.match(text(host.querySelector(".x-list-foot")!), /1/u)
})

test("Live asks one thing every ten seconds, nothing while hidden, and pauses after ten minutes", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: NOW })
  kit.reset("/activity")
  let fresh: readonly RequestLog[] = []
  const engine = engineOf((url) => page(url.searchParams.has("since") && fresh.length > 0 ? [...fresh, log("a", 5)] : [log("a", 5)]))
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the row", () => rowNames(host).length === 1)
  const tick = async (ms: number) => { await act(async () => { t.mock.timers.tick(ms); await pause(10) }) }
  const count = () => reads(engine.requests).length
  let before = count()
  await tick(30_000)
  assert.equal(count(), before, "off: nothing is asked")
  await click(control("Live"))
  await act(async () => { await pause(20) })
  assert.equal(control("Live").getAttribute("aria-pressed"), "true")
  before = count()
  fresh = [log("n", -1)]
  await tick(10_000)
  await until("the new request on top", () => host.querySelector("[data-row]")?.getAttribute("data-row") === "n")
  assert.equal(count(), before + 1)
  let state = "hidden"
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state })
  try {
    before = count()
    for (let index = 0; index < 3; index += 1) await tick(10_000)
    assert.equal(count(), before, "hidden: nothing is asked")
    state = "visible"
    for (let index = 0; index < 60; index += 1) await tick(10_000)
    await until("the pause", () => text().includes("Live paused"))
    before = count()
    await tick(60_000)
    assert.equal(count(), before, "paused: nothing is asked")
    await click(control("Resume"))
    assert.equal(control("Live").getAttribute("aria-pressed"), "true")
  } finally {
    Reflect.deleteProperty(document, "visibilityState")
    // Under this test's clock: a timer cleared under the next one's would upset that clock.
    kit.unmount()
  }
})

test("Live while the list is scrolled down: new requests wait behind a line and move nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: NOW })
  kit.reset("/activity")
  let fresh: readonly RequestLog[] = []
  const engine = engineOf(() => page([...fresh, log("a", 5)]))
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the row", () => rowNames(host).length === 1)
  await click(control("Live"))
  await act(async () => { await pause(20) })
  host.querySelector(".x-list-scroll")!.scrollTop = 200
  fresh = [log("n", -1)]
  await act(async () => { t.mock.timers.tick(10_000); await pause(20) })
  await until("the line", () => text(host).includes("1 new request"))
  assert.equal(host.querySelector('[data-row="n"]') === null, true)
  await click(control("Show", host))
  await until("the new request", () => host.querySelector("[data-row]")?.getAttribute("data-row") === "n")
  assert.equal(host.querySelector(".x-list-scroll")?.scrollTop, 0)
  kit.unmount()
})

const TRACE: RetrievalTrace = {
  id: "rtr_1", kind: "context", created_at: ago(5), principal_id: "prn_bot", citations: [{ entry_id: "e1", version_id: "v" }, { entry_id: "e1", version_id: "v" }, { entry_id: "gone", version_id: "v" }],
  summary: { tokens_used: 1700, budget_tokens: 2000, tier: "standard", sources: [{ source: "memory", used: 700, picked: 2 }, { source: "files", used: 1000, picked: 3 }], stages: [{ stage: "dense", status: "succeeded", duration_ms: 41 }, { stage: "rerank", status: "failed", duration_ms: 90 }] },
} as unknown as RetrievalTrace
const CONTEXT = log("t", 5, { route: "POST /v2/retrieval/context", trace_id: "rtr_1" })

test("a retrieval's inspector: what it asked, tokens per source, stages, the files it received", async () => {
  kit.reset("/activity")
  const engine = engineOf(() => page([CONTEXT]), {
    "GET /v2/retrieval/traces/rtr_1": () => json(TRACE),
    "GET /v2/entries/e1": () => json({ id: "e1", space_id: SPACE.id, title: "Refunds", file: { path: "/policies/refunds.md" }, knowledge: { state: "ready" } }),
  })
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the name", () => rowNames(host)[0]?.startsWith("Support widget") === true)
  await open(host, rowNames(host)[0]!)
  await until("the files", () => inspector()?.querySelector(".x-act-files a") !== null && inspector() !== null)
  const panel = inspector()!
  assert.equal(engine.requests.some((request) => request.startsWith("GET /v2/request-logs/")), false, "a loaded row is not read again")
  assert.match(text(panel), /Kept for searches only/u)
  assert.match(text(panel), /1,700 of 2,000/u)
  assert.deepEqual([...panel.querySelectorAll(".x-act-legend li")].map((item) => text(item)), ["Memory700", "Files1,000"])
  assert.equal(panel.querySelectorAll(".x-act-strip i").length, 2)
  assert.deepEqual([...panel.querySelectorAll(".x-act-stages dt")].map((item) => item.textContent), ["Semantic search", "Reranking"])
  assert.match(text(panel.querySelector(".x-act-stages")!), /failed\s*90 ms/u)
  const link = panel.querySelector(".x-act-files a")
  assert.equal(link?.textContent, "/policies/refunds.md")
  assert.match(link?.getAttribute("href") ?? "", /e1/u)
  await until("the deleted file", () => panel.querySelectorAll(".x-act-files li")[1]?.querySelector(".x-act-muted") !== null)
  assert.match(text(panel), /3 items.*2 sources/u, "a file that is gone is not counted as a file")
  assert.equal(has("Open run", panel) && has("Open agent", panel), true)
})

test("a trace without stages has no such heading; a trace that is gone is said; other requests ask for none", async () => {
  kit.reset("/activity?open=request:t")
  const { stages: _, ...summary } = TRACE.summary
  const engine = engineOf(() => page([CONTEXT]), { "GET /v2/retrieval/traces/rtr_1": () => json({ ...TRACE, citations: [], summary }) })
  await kit.mount("en", Activity, props(engine.api))
  await until("the tokens", () => inspector()?.querySelector(".x-act-strip") != null)
  assert.equal(inspector()?.querySelector(".x-act-stages"), null)
  assert.equal(text(inspector()!).includes("Stages"), false)

  kit.reset("/activity?open=request:t")
  const gone = engineOf(() => page([CONTEXT]))
  await kit.mount("en", Activity, props(gone.api))
  const { ACTIVITY_STRINGS } = await kit.load<typeof import("./pages/activity/strings.ts")>("/src/pages/activity/strings.ts")
  await until("the note", () => inspector() !== null && text(inspector()!).includes(ACTIVITY_STRINGS.en["r.trace.none"]))
  assert.equal(has("Open run", inspector()!), false, "there is no run to open")

  kit.reset("/activity?open=request:x")
  const other = engineOf(() => page([]), { "GET /v2/request-logs/x": () => json(log("x", 90_000, { route: "GET /v2/entries/:entry_id", status: 404, error_code: "not_found" })) })
  await kit.mount("en", Activity, props(other.api))
  await until("the error", () => inspector() !== null && text(inspector()!).includes("not_found"))
  assert.equal(other.requests.some((request) => request.includes("/traces/")), false)
  assert.equal(other.requests.filter((request) => request === "GET /v2/request-logs/x").length, 1)
})

test("a request that is gone is said in the inspector", async () => {
  kit.reset("/activity?open=request:none")
  const engine = engineOf(() => page([]))
  await kit.mount("en", Activity, props(engine.api))
  const { ACTIVITY_STRINGS } = await kit.load<typeof import("./pages/activity/strings.ts")>("/src/pages/activity/strings.ts")
  await until("the reason", () => inspector() !== null && text(inspector()!).includes(ACTIVITY_STRINGS.en["r.gone"]))
})

test("keys: J moves, Enter opens, and the row is the one tab stop", async () => {
  kit.reset("/activity")
  const engine = engineOf(() => page([log("a", 5), log("b", 6), log("c", 7)]))
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the rows", () => rowNames(host).length === 3)
  const row = (id: string) => host.querySelector<HTMLElement>(`[data-row="${id}"]`)!
  assert.equal(host.querySelectorAll('[data-row][tabindex="0"]').length, 1)
  await act(async () => { row("a").focus() })
  await key(row("a"), "j")
  assert.equal(document.activeElement?.getAttribute("data-row"), "b")
  await key(row("b"), "Enter")
  await until("the inspector", () => inspector() !== null)
  assert.equal(new URLSearchParams(location.search).get("open"), "request:b")
  assert.equal(row("b").getAttribute("aria-selected"), "true")
})

const event = (id: string, seconds: number, action: string, change: Partial<AuditEvent> = {}): AuditEvent => ({ id, action, outcome: "allowed", principal_id: "prn_me", resource_kind: "entry", created_at: ago(seconds), ...change })

test("Changes drops the reads and says how many, words each change, and is not asked again by itself", async () => {
  kit.reset("/activity?view=changes")
  const engine = engineOf(() => page([]), {
    "GET /v2/audit/events": () => page([
      event("1", 1, "audit.read"), event("2", 2, "entry.restore", { space_id: SPACE.id, resource_id: "e1" }), event("3", 3, "entry.read"),
      event("4", 4, "api_key.issue", { resource_kind: "api_key", resource_id: "key_1", outcome: "denied", principal_id: "prn_dana" }), event("5", 5, "something.new"),
    ]),
  })
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("Dana", () => host.querySelectorAll("[data-row]").length === 3 && text(host).includes("Dana"))
  assert.match(text(host.querySelector(".x-list-foot")!), /2 read events/u)
  assert.match(text(host.querySelector('[data-row="4"]')!), /Dana.*refused/u)
  assert.match(text(host.querySelector('[data-row="5"]')!), /something\.new/u)
  assert.match(text(), /3 changes/u)
  assert.match(host.querySelector('[data-row="2"] a')?.getAttribute("href") ?? "", /e1/u)
  assert.equal(host.querySelector('[data-row="5"] a'), null)
  await act(async () => { await pause(80) })
  assert.equal(engine.requests.filter((request) => request.startsWith("GET /v2/audit/events")).length, 1)
  assert.equal(reads(engine.requests).length, 0, "the log is not read for this view")
})

test("Changes: refused, absent and failed are three different texts", async () => {
  const { ACTIVITY_STRINGS } = await kit.load<typeof import("./pages/activity/strings.ts")>("/src/pages/activity/strings.ts")
  for (const [status, words] of [[403, "ch.denied"], [404, "ch.absent"], [500, "ch.failedTitle"]] as const) {
    kit.reset("/activity?view=changes")
    const engine = engineOf(() => page([]), { "GET /v2/audit/events": status })
    const host = await kit.mount("en", Activity, props(engine.api))
    await until(`the text of ${String(status)}`, () => text(host).includes(ACTIVITY_STRINGS.en[words]))
    assert.equal(has("Retry", host), status === 500)
  }
})

test("Queue: an edition without one asks nothing; with one, the figures and the Spaces", async () => {
  const { ACTIVITY_STRINGS } = await kit.load<typeof import("./pages/activity/strings.ts")>("/src/pages/activity/strings.ts")
  edition.processingQueue = false
  kit.reset("/activity?view=queue")
  const none = engineOf(() => page([]))
  await kit.mount("en", Activity, props(none.api))
  assert.ok(text().includes(ACTIVITY_STRINGS.en["q.none"]))
  assert.equal(has("Queue"), false, "no switch to a view that is not there")
  assert.equal(none.requests.some((request) => request.includes("/v2/queue")), false)

  withConsole()
  kit.reset("/activity?view=queue")
  let queue: Response | undefined
  const engine = engineOf(() => page([]), {
    "GET /v2/queue": () => queue ?? json({ queued: 7, running: 2, due: 5, delayed: 1, limit: 8, paused: false, oldest_queued_seconds: 30 }),
    [`GET /v2/spaces/${SPACE.id}/processing`]: () => json({ space_id: SPACE.id, counts: { queued: 1, processing: 0, indexed: 12, failed: 3 } }),
  })
  const host = await kit.mount("en", Activity, props(engine.api))
  await until("the counts", () => host.querySelector('.x-act-spaces [data-bad="true"]')?.textContent === "3")
  assert.match(text(host.querySelector(".x-act-figures")!), /7.*2.*5/u)
  assert.equal(host.querySelector(".x-act-spaces a")?.getAttribute("href"), `/files?space=${SPACE.id}&state=failed`)
})

test("Chinese and Spanish draw the page without an English word of its own", async () => {
  for (const [language, title, failed] of [["zh", "请求", "失败"], ["es", "Solicitudes", "Fall"]] as const) {
    kit.reset("/activity")
    const engine = engineOf(() => page([log("a", 5)]))
    const host = await kit.mount(language, Activity, props(engine.api))
    await until("the row", () => rowNames(host).length === 1)
    assert.ok(text(host).includes(title), `${language}: ${text(host)}`)
    assert.ok(text(host).includes(failed), `${language}: ${text(host)}`)
    assert.equal(/Requests|Changes|Latency|Load more/u.test(text(host)), false)
  }
})
