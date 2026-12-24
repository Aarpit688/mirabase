// The addresses of Agents, Activity and Context (pages/*/address.ts): what a link says is what the page shows, one place
// holds one thing, and a filter the server does not have is not asked for.
import assert from "node:assert/strict"
import { test } from "node:test"

import { activityHref, activityPatch, logReads, pastedId, readActivity, requestHref } from "./pages/activity/address.ts"
import { agentHref, closePlacePatch, connectHref, connectPatch, connectStartOf, newKeyHref, newKeyPatch, placeOf, readAgentFilters } from "./pages/agents/address.ts"
import { budgetOf, compareWith, contextHref, contextPatch, EMPTY_CONTEXT_FORM, readContextForm, runHref, runIds } from "./pages/context/address.ts"
import { ALL_REDIRECTS, redirectOf } from "./routes.ts"
import { hrefOf, PANEL_PARAMS, RECORD_PARAMS, recordHref, withFilters } from "./x/open.ts"

const paramsOf = (href: string): URLSearchParams => new URL(href, "http://console.test").searchParams

test("Agents: the panels and the open record share one place", () => {
  assert.equal(connectHref(), "/agents?connect=1")
  assert.equal(connectHref("code"), "/agents?connect=code")
  assert.deepEqual(placeOf(paramsOf(connectHref("cursor"))), { panel: "connect", start: "cursor" })
  assert.deepEqual(placeOf(paramsOf(newKeyHref())), { panel: "newKey" })
  assert.deepEqual(placeOf(paramsOf(newKeyHref({ replace: "key_1" }))), { panel: "newKey", replace: "key_1" })
  assert.equal(newKeyHref({ from: "key_1" }), "/agents?from=key:key_1&new=key")
  assert.deepEqual(placeOf(paramsOf(newKeyHref({ from: "key_1" }))), { panel: "newKey", from: "key_1" })
  assert.equal(agentHref({ kind: "key", id: "key_1", tab: "credential" }), "/agents?open=key:key_1&tab=credential")
  assert.deepEqual(placeOf(paramsOf(agentHref({ kind: "agent", id: "prn_1" }))), { panel: "record", ref: { kind: "agent", id: "prn_1" } })
  assert.equal(placeOf(paramsOf("/agents?open=file:ent_1")), undefined, "a record of another page is not opened here")
  assert.equal(placeOf(new URLSearchParams()), undefined)
  // Each patch names every parameter of the place, so what stood there goes.
  for (const patch of [connectPatch(), newKeyPatch(), newKeyPatch({ replace: "key_1" }), closePlacePatch]) {
    assert.deepEqual(Object.keys(patch).toSorted(), [...RECORD_PARAMS, ...PANEL_PARAMS].toSorted())
  }
})

test("Agents: a client the console does not know opens the panel with nothing chosen", () => {
  assert.deepEqual(["1", "code", "api", "claude-code", "nothing-known"].map(connectStartOf), ["1", "code", "code", "claude-code", "1"])
})

test("Agents: an old address of Quickstart keeps the client it names", () => {
  const moved = (address: string) => placeOf(paramsOf(redirectOf(new URL(address, "http://console.test"), ALL_REDIRECTS) ?? address))
  assert.deepEqual(moved("/quickstart?connect=cursor#agent"), { panel: "connect", start: "cursor" })
  assert.deepEqual(moved("/quickstart#agent"), { panel: "connect", start: "1" })
  assert.deepEqual(moved("/quickstart"), { panel: "connect", start: "code" })
  assert.deepEqual(moved("/?start=claude-code"), { panel: "connect", start: "claude-code" })
})

test("Agents: opening a record closes a panel, and a filter link carries none", () => {
  const keep = new URLSearchParams("q=cursor&connect=1&new=key&replace=key_1")
  assert.equal(hrefOf("/agents", { kind: "agent", id: "prn_1" }, keep), "/agents?q=cursor&open=agent:prn_1")
  assert.equal(withFilters("/agents?open=key:key_1", { pathname: "/agents", search: "?q=a&new=key&replace=key_2" }), "/agents?open=key:key_1&q=a")
  assert.deepEqual(readAgentFilters(new URLSearchParams("q=dana&kind=key&space=s1&access=read&view=revoked")), { q: "dana", kind: "key", space: "s1", access: "read", expiring: false, revoked: true })
  assert.deepEqual(readAgentFilters(new URLSearchParams("kind=robot&access=all")), { q: "", expiring: false, revoked: false })
  assert.deepEqual(readAgentFilters(new URLSearchParams("expiring=1")), { q: "", expiring: true, revoked: false })
})

test("a link to an agent, a key or a request names no Space: there it would be a filter", () => {
  for (const kind of ["agent", "key", "request"] as const) assert.equal(paramsOf(recordHref({ kind, id: "x_1" }, "s1")).has("space"), false, kind)
  assert.equal(paramsOf(recordHref({ kind: "file", id: "ent_1" }, "s1")).get("space"), "s1")
})

test("Activity: filters travel through the address, defaults are left out, unknown values are dropped", () => {
  const filters = { view: "requests", q: "ent", range: "7d", agent: { kind: "agent", id: "prn_1" }, status: "5xx", operation: "POST /v2/retrieval/context", client: "mcp", error: "not_found" } as const
  assert.deepEqual(readActivity(paramsOf(activityHref(filters))), filters)
  assert.equal(activityHref({ view: "requests", q: "", range: "24h" }), "/activity")
  assert.equal(activityHref({ view: "changes" }), "/activity?view=changes")
  assert.equal(requestHref("rql_1"), "/activity?open=request:rql_1")
  assert.deepEqual(readActivity(new URLSearchParams("view=x&range=9y&status=200&client=toaster&error=No!&agent=file:e1")), { view: "requests", q: "", range: "24h" })
  assert.deepEqual(readActivity(new URLSearchParams("agent=key_1&operation=retrieval.context")), { view: "requests", q: "", range: "24h", agent: { kind: "key", id: "key_1" }, operation: "POST /v2/retrieval/context" })
  assert.equal(activityPatch({ range: "24h" })["range"], undefined)
})

test("Activity: the links the console already writes keep their meaning", () => {
  const read = (address: string) => readActivity(paramsOf(redirectOf(new URL(address, "http://console.test"), ALL_REDIRECTS) ?? address))
  assert.deepEqual(read("/logs?key=key_1&route=retrieval.context&status=5xx&code=not_found&source=all&client=mcp&range=7d"), {
    view: "requests", q: "", range: "7d", agent: { kind: "key", id: "key_1" }, status: "5xx", source: "all", operation: "POST /v2/retrieval/context", client: "mcp", error: "not_found",
  })
  assert.deepEqual(read("/activity?status=failed&source=token"), { view: "requests", q: "", range: "24h", status: "failed", source: "token" })
  assert.equal(read("/processing").view, "queue")
})

test("Activity: one read of the log takes one key, one kind of credential and one class of status", () => {
  const now = Date.parse("2026-12-23T12:00:00Z")
  const reads = (search: string, keys?: readonly string[]) => logReads(readActivity(new URLSearchParams(`range=all&${search}`)), keys, now)
  assert.deepEqual(reads(""), [{ auth: "api_key" }, { auth: "token" }])
  assert.deepEqual(reads("source=all&status=failed"), [{ status_class: "4xx" }, { status_class: "5xx" }])
  assert.deepEqual(reads("agent=agent:prn_1&status=4xx", ["key_1", "key_2"]), [{ key_id: "key_1", status_class: "4xx" }, { key_id: "key_2", status_class: "4xx" }])
  assert.deepEqual(reads("agent=agent:gone", []), [], "an agent without a key made no request")
  assert.deepEqual(logReads(readActivity(new URLSearchParams("range=1h&source=token&q=words")), undefined, now), [{ since: "2026-12-23T11:00:00.000Z", auth: "token" }])
})

test("Activity: a pasted id is told by its prefix; other text filters the loaded rows", () => {
  assert.deepEqual(pastedId(" req_1f ")?.by, "request")
  assert.deepEqual(pastedId("rql_1f"), { by: "log", id: "rql_1f" })
  assert.deepEqual(pastedId("trc_1f")?.by, "trace")
  for (const text of ["", "claude", "my-own-request-7", "req_1 and more"]) assert.equal(pastedId(text), undefined, text)
})

test("Context: a form travels through its link; what the API would refuse is left out", () => {
  const form = { question: "What changed?", mode: "search", budget: 4000, tier: "deep", at: "2026-12-01T00:00:00Z", compare: [2000, 8000], moreSpaces: ["s2"], path: "/specs", labels: '{"team":"eng"}', types: ["file"] } as const
  assert.deepEqual(readContextForm(paramsOf(contextHref(form, "s1"))), form)
  assert.equal(contextHref({}, "s1"), "/context?space=s1")
  assert.deepEqual(readContextForm(new URLSearchParams("space=s1&spaces=s1,s1&budget=20&tier=slow&at=soon&compare=2000,abc,900,99999&mode=answer")), { ...EMPTY_CONTEXT_FORM, compare: [900] })
  assert.equal(Object.hasOwn(contextPatch(EMPTY_CONTEXT_FORM), "run"), true, "a changed form is no longer the stored run")
  assert.deepEqual([budgetOf("500"), budgetOf("499"), budgetOf("16001"), budgetOf(null)], [500, undefined, undefined, undefined])
})

test("Context: Compare starts with half and double, inside the limits", () => {
  assert.deepEqual(compareWith(2000), [1000, 4000])
  assert.deepEqual(compareWith(500), [1000])
  assert.deepEqual(compareWith(16_000), [8000])
})

test("Context: a stored run is up to three traces", () => {
  assert.equal(runHref(["trc_1"]), "/context?run=trc_1")
  assert.deepEqual(runIds(paramsOf(runHref(["trc_1", "trc_2", "trc_3", "trc_4"], "s1"))), ["trc_1", "trc_2", "trc_3"])
  assert.deepEqual(runIds(new URLSearchParams()), [])
})
