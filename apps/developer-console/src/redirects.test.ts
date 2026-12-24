// Old addresses: every row of the redirect table, with a hash and extra parameters, and which rows are switched on.
import assert from "node:assert/strict"
import test from "node:test"

import { ALL_REDIRECTS, knownRoute, pageKey, pageTurn, placeHref, placePath, REDIRECTS, redirectOf, ROUTES, sectionOf, SPACE_ROUTES, type RedirectNeed } from "./routes.ts"

const at = (address: string): URL => new URL(address, "https://console.test")
const all = (address: string): string | undefined => redirectOf(at(address), ALL_REDIRECTS)

/** Old address, new address; `undefined` when the address stays. Each keeps `space=s1` and the parameter `x`. */
const TABLE: readonly (readonly [string, string | undefined])[] = [
  ["/?node=memory:mem_1&space=s1", "/memory?space=s1&open=memory:mem_1"],
  ["/?node=file:ent_1&x=1", "/files?x=1&open=file:ent_1"],
  ["/?start=cursor&space=s1", "/agents?space=s1&connect=cursor"],
  ["/?start=connect", "/agents?connect=1"],
  ["/?start=add", undefined],
  ["/quickstart?x=1", "/agents?x=1&connect=code"],
  ["/quickstart#agent", "/agents?connect=1"],
  ["/keys?x=1", "/agents?x=1&kind=key"],
  ["/connections?x=1#top", "/agents?x=1#top"],
  ["/logs?key=key_1&route=context&status=5xx&x=1", "/activity?status=5xx&x=1&agent=key_1&operation=context"],
  ["/logs", "/activity"],
  ["/tasks?space=s1", "/files?space=s1&path=/.mirabase/tasks/&view=flat"],
  ["/spaces?x=1", "/settings/spaces?x=1"],
  ["/team", "/settings/team"],
  ["/members", "/settings/team"],
  ["/usage?x=1", "/settings/usage?x=1"],
  ["/billing?checkout=done", "/settings/usage?checkout=done"],
  ["/settings", "/settings/spaces"],
  ["/settings/usage", undefined],
  ["/playground", "/context"],
  ["/playground?trace=trc_1&x=1", "/context?x=1&run=trc_1"],
  ["/context?trace=trc_1", "/context?run=trc_1"],
  ["/context?q=refunds", undefined],
  ["/files?tab=trash&space=s1", "/files?space=s1&view=trash"],
  // The links the engine hands to agents (`apps/mirabase-engine/src/contracts/console-links.ts`), letter for letter.
  ["/files?select=file%3Aent_1", "/files?open=file:ent_1"],
  ["/memory?select=memory%3Amem_1", "/memory?open=memory:mem_1"],
  ["/files?select=file:ent_1&space=s1", "/files?space=s1&open=file:ent_1"],
  ["/files?select=file:ent_1&preview=1", "/files?open=file:ent_1&tab=content"],
  ["/files?select=file:ent_1&preview=1&version=ver_2&x=1", "/files?version=ver_2&x=1&open=file:ent_1&tab=content"],
  ["/files?select=nonsense", "/files"],
  ["/files?state=failed", undefined],
  ["/memory?select=memory:mem_1&x=1", "/memory?x=1&open=memory:mem_1"],
  ["/memory?tab=lifecycle&space=s1", "/memory?space=s1&view=timeline"],
  ["/memory?tab=forgotten", "/memory?status=forgotten"],
  ["/memory?filter=candidate&x=1", "/memory?x=1&status=candidate"],
  ["/memory?filter=live", "/memory"],
  ["/memory?filter=all", "/memory"],
  ["/memory?status=closed", "/memory?status=replaced"],
  ["/memory?status=in_effect", "/memory"],
  ["/memory?status=candidate", undefined],
  ["/knowledge#kn-attention", "/files?state=failed"],
  ["/knowledge?space=s1#kn-attention", "/files?space=s1&state=failed"],
  ["/knowledge#kn-facts", undefined],
  ["/processing", "/activity?view=queue"],
  ["/reviews?x=1", undefined],
  ["/", undefined],
]

test("every row of the redirect table: path, query and hash; other parameters are kept", () => {
  for (const [from, wanted] of TABLE) assert.equal(all(from), wanted, from)
  // Every row of the data is exercised by the table above.
  for (const row of REDIRECTS) {
    assert.ok(TABLE.some(([from, wanted]) => wanted !== undefined && row.apply(at(from))), `no case for ${row.from}`)
  }
})

test("a redirected address is not redirected again", () => {
  for (const [, wanted] of TABLE) if (wanted !== undefined) assert.equal(all(wanted), undefined, wanted)
})

test("a row is switched on only when its page reads the new address; the rows to Settings are data, not switched on", () => {
  const only = (needs: readonly RedirectNeed[]) => new Set(needs)
  assert.equal(redirectOf(at("/files?tab=trash"), only([])), undefined)
  assert.equal(redirectOf(at("/files?tab=trash"), only(["files"])), "/files?view=trash")
  assert.equal(redirectOf(at("/files?tab=trash"), only(["memory"])), undefined)
  assert.equal(redirectOf(at("/memory?select=memory:m"), only(["files"])), undefined)
  assert.equal(redirectOf(at("/?node=memory:m"), only(["memory"])), "/memory?open=memory:m")
  assert.equal(redirectOf(at("/?node=file:f"), only(["memory"])), undefined, "the row to Files is off here")
  assert.equal(redirectOf(at("/keys"), only(["files", "memory"])), undefined)
  assert.equal(redirectOf(at("/usage"), only(["files", "memory", "agents"])), undefined)
  assert.equal(redirectOf(at("/usage"), only(["settings"])), "/settings/usage")
  // By default every row is on but those to Settings.
  assert.equal(redirectOf(at("/files?tab=trash")), "/files?view=trash")
  assert.equal(redirectOf(at("/memory?tab=lifecycle")), "/memory?view=timeline")
  assert.equal(redirectOf(at("/tasks?space=s1")), "/files?space=s1&path=/.mirabase/tasks/&view=flat")
  assert.equal(redirectOf(at("/keys")), "/agents?kind=key")
  assert.equal(redirectOf(at("/quickstart")), "/agents?connect=code")
  assert.equal(redirectOf(at("/connections")), "/agents")
  assert.equal(redirectOf(at("/logs?key=key_1")), "/activity?agent=key_1")
  assert.equal(redirectOf(at("/processing")), "/activity?view=queue")
  for (const kept of ["/spaces", "/team", "/usage", "/billing"]) assert.equal(redirectOf(at(kept)), undefined, kept)
})

test("the five Space pages lead the list; a page that moved is no page any more, the others keep their address", () => {
  assert.deepEqual(ROUTES.slice(0, 5).map((route) => route.path), ["/", "/files", "/knowledge", "/memory", "/context"])
  for (const path of ["/agents", "/activity", "/reviews", "/spaces", "/team", "/usage", "/billing"]) assert.equal(knownRoute(path), path, path)
  for (const old of ["/quickstart", "/keys", "/connections", "/logs", "/processing"]) assert.equal(knownRoute(old), undefined, old)
  assert.equal(knownRoute("/playground"), "/context")
  assert.equal(knownRoute("/settings/usage"), undefined, "there is no Settings page yet")
  assert.equal(knownRoute("/files/x"), undefined)
  assert.equal(sectionOf("/settings/usage"), "usage")
  assert.equal(sectionOf("/settings"), undefined)
  for (const path of ["/", "/files", "/knowledge", "/memory", "/context"]) assert.ok(SPACE_ROUTES.has(path), path)
})

test("places: where Agents, Activity and the pages about the account are", () => {
  assert.equal(placeHref("activity"), "/activity")
  assert.equal(placeHref("activity", { agent: "key_1", status: undefined }), "/activity?agent=key_1")
  assert.equal(placeHref("activity", { agent: "key_1", status: "failed", range: "7d" }), "/activity?agent=key_1&status=failed&range=7d")
  assert.equal(placeHref("agents.connect"), "/agents?connect=1")
  assert.equal(placeHref("agents.keys"), "/agents?kind=key")
  assert.equal(placeHref("agents.newKey"), "/agents?new=key")
  assert.equal(placeHref("settings.usage"), "/usage")
  assert.equal(placePath("agents.newKey"), "/agents")
  for (const place of ["agents", "agents.connect", "agents.keys", "agents.newKey", "activity", "settings.spaces", "settings.team", "settings.usage"] as const) {
    assert.notEqual(knownRoute(placePath(place)), undefined, place)
  }
})

test("the page key: a Space page is drawn again when its Space changes, not when the first Space is learned", () => {
  const first = pageTurn(undefined, "/files", undefined)
  const known = pageTurn(first, "/files", "s1")
  assert.equal(pageKey(known), pageKey(first), "the list of Spaces arriving is not a switch")
  assert.equal(pageTurn(known, "/files", "s1"), known)
  const switched = pageTurn(known, "/files", "s2")
  assert.notEqual(pageKey(switched), pageKey(known))
  const moved = pageTurn(switched, "/memory", "s2")
  assert.notEqual(pageKey(moved), pageKey(switched))
  // An account page does not follow the Space.
  const activity = pageTurn(moved, "/activity", "s2")
  assert.equal(pageKey(pageTurn(activity, "/activity", "s3")), pageKey(activity))
})
