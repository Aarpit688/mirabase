// The address model: an open record round-trips through its address, a change is a history entry or a replace, and
// a move away from the open record asks the unsaved-work guard first.
import assert from "node:assert/strict"
import { beforeEach, test } from "node:test"

const listeners = new Map<string, ((event: unknown) => void)[]>()
const location = { pathname: "/files", search: "", hash: "", href: "http://console.test/files" }
const moves: { readonly how: "push" | "replace"; readonly href: string }[] = []
const go = (how: "push" | "replace") => (_state: unknown, _title: string, href: string) => {
  const url = new URL(href, "http://console.test")
  location.pathname = url.pathname
  location.search = url.search
  location.hash = url.hash
  location.href = url.href
  moves.push({ how, href })
}
const define = (name: string, value: unknown) => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
define("location", location)
define("history", { state: null, pushState: go("push"), replaceState: go("replace") })
define("addEventListener", (name: string, listener: (event: unknown) => void) => { listeners.set(name, [...(listeners.get(name) ?? []), listener]) })
define("removeEventListener", () => undefined)
define("dispatchEvent", (event: { readonly type: string }) => { for (const listener of listeners.get(event.type) ?? []) listener(event); return true })
define("scrollTo", () => undefined)
define("PopStateEvent", class { readonly type: string; constructor(type: string) { this.type = type } })

const { adoptRecordSpace, followLink, hrefOf, KIND_ROUTES, OPEN_KINDS, readOpen, readRecord, RECORD_PARAMS, recordHref, setAddress, spaceHref, spaceParam, withFilters } = await import("./x/open.ts")
const { answerLeave, guardLeave, leaveAsked, watchLeaveQuestion } = await import("./unsaved.ts")
const { bindStore, recent } = await import("./shell/store.ts")

const at = (href: string) => {
  go("replace")(null, "", href)
  moves.length = 0
}

beforeEach(() => {
  bindStore("")
  at("/files")
})

test("an open record round-trips through its address, for every kind", () => {
  for (const kind of OPEN_KINDS) {
    const ref = kind === "profile" ? { kind, id: "" } : { kind, id: `${kind}_1`, tab: "learned", at: "ev_9" }
    const href = hrefOf("/files", ref, new URLSearchParams("space=s1&state=failed"))
    assert.deepEqual(readOpen(new URL(href, "http://console.test").searchParams), ref, kind)
  }
  assert.equal(hrefOf("/files", { kind: "file", id: "ent_1", tab: "content" }, new URLSearchParams("space=s1")), "/files?space=s1&open=file:ent_1&tab=content")
  assert.equal(hrefOf("/memory", { kind: "profile", id: "" }), "/memory?open=profile")
})

test("an open record replaces the one in the kept parameters, with its tab and place", () => {
  const keep = new URLSearchParams("space=s1&open=file:ent_1&tab=history&at=ev_1")
  assert.equal(hrefOf("/files", { kind: "file", id: "ent_2" }, keep), "/files?space=s1&open=file:ent_2")
})

test("every parameter of the open record travels with it and leaves with it", () => {
  const ref = { kind: "memory" as const, id: "mem_1", tab: "content", at: "ev_1", from: "file:ent_1", version: "ver_2", diff: "ver_1", do: "correct" }
  const href = hrefOf("/files", ref, new URLSearchParams("space=s1"))
  assert.equal(href, "/files?space=s1&open=memory:mem_1&tab=content&at=ev_1&from=file:ent_1&version=ver_2&diff=ver_1&do=correct")
  assert.deepEqual(readOpen(new URL(href, "http://console.test").searchParams), ref)
  // Another record, opened from the same list, carries none of it.
  const next = hrefOf("/files", { kind: "file", id: "ent_2" }, new URL(href, "http://console.test").searchParams)
  assert.equal(next, "/files?space=s1&open=file:ent_2")
  for (const name of RECORD_PARAMS) assert.equal(new URL(next, "http://console.test").searchParams.has(name), name === "open", name)
  assert.deepEqual(readRecord(ref.from), { kind: "file", id: "ent_1" }, "the parent is read like an open record")
  assert.deepEqual(readOpen(new URLSearchParams("open=memory:new")), { kind: "memory", id: "new" }, "the form of a new record")
})

test("a record's own page: by kind, with its tab and place", () => {
  assert.equal(KIND_ROUTES.fact, "/knowledge")
  assert.equal(KIND_ROUTES.profile, "/memory")
  assert.equal(recordHref({ kind: "fact", id: "mem_1" }, "s1"), "/knowledge?space=s1&open=fact:mem_1")
  assert.equal(recordHref({ kind: "file", id: "ent_1", tab: "content", at: "ev_1" }, "s1"), "/files?space=s1&open=file:ent_1&tab=content&at=ev_1")
  assert.equal(recordHref({ kind: "memory", id: "mem_1" }, undefined), "/memory?open=memory:mem_1")
})

test("a value that names no record opens nothing", () => {
  for (const value of ["", "file", "file:", "folder:x", "profile:1", ":x"]) {
    assert.equal(readOpen(new URLSearchParams({ open: value })), undefined, value)
  }
  assert.deepEqual(readOpen(new URLSearchParams("open=file:a:b")), { kind: "file", id: "a:b" }, "an id may hold a colon")
})

test("the Space is in the address of the five Space pages only; an account page opens the Space's Home", () => {
  assert.equal(spaceHref("/memory", "s2"), "/memory?space=s2")
  assert.equal(spaceHref("/agents", "s2"), "/?space=s2")
  assert.equal(spaceHref(undefined, "s2"), "/?space=s2")
  assert.equal(spaceParam("/files", new URLSearchParams("space=s1")), "s1")
  assert.equal(spaceParam("/agents", new URLSearchParams("space=s1")), undefined)
  assert.equal(spaceParam("/files", new URLSearchParams("")), undefined)
})

test("a change of parameters is a history entry; replace rewrites the current one; no change does nothing", () => {
  at("/files?space=s1")
  setAddress({ state: "failed" })
  assert.deepEqual(moves, [{ how: "push", href: "/files?space=s1&state=failed" }])
  setAddress({ q: "pricing" }, { replace: true })
  assert.deepEqual(moves.at(-1), { how: "replace", href: "/files?space=s1&state=failed&q=pricing" })
  setAddress({ q: "pricing" })
  setAddress({ state: "", q: undefined })
  assert.equal(location.search, "?space=s1")
  assert.equal(moves.length, 3)
})

test("unsaved work is asked about before the open record or the Space changes, not before a filter does", () => {
  at("/files?space=s1&open=file:ent_1")
  const stop = guardLeave(() => true)
  // With nowhere to draw the question there is no guard: the move is made.
  setAddress({ open: "file:ent_0" })
  assert.equal(location.search, "?space=s1&open=file:ent_0")
  assert.equal(leaveAsked(), false)
  at("/files?space=s1&open=file:ent_1")
  const unmount = watchLeaveQuestion(() => undefined)
  try {
    setAddress({ state: "failed" })
    assert.equal(location.search, "?space=s1&open=file:ent_1&state=failed", "a filter is not a move")
    setAddress({ open: "file:ent_2" })
    assert.equal(location.search, "?space=s1&open=file:ent_1&state=failed", "the move waits for the answer")
    answerLeave(false)
    assert.equal(location.search, "?space=s1&open=file:ent_1&state=failed", "Keep editing: nothing changes")
    followLink("/files?space=s1&open=file:ent_2")
    answerLeave(true)
    assert.equal(location.search, "?space=s1&open=file:ent_2", "Discard: the move is made")
    followLink("/memory?space=s1")
    assert.equal(location.pathname, "/files", "another page waits for the answer too")
    answerLeave(true)
    assert.equal(location.pathname, "/memory")
  } finally {
    unmount()
    stop()
  }
})

test("closing a verb's form with text typed in it asks first, like leaving the record", () => {
  at("/memory?space=s1&open=memory:m1&do=correct")
  const stop = guardLeave(() => true)
  const unmount = watchLeaveQuestion(() => undefined)
  try {
    setAddress({ do: undefined })
    assert.equal(location.search, "?space=s1&open=memory:m1&do=correct", "the form stays until the person answers")
    assert.equal(leaveAsked(), true)
    answerLeave(false)
    assert.equal(location.search, "?space=s1&open=memory:m1&do=correct", "Keep editing")
    setAddress({ do: undefined })
    answerLeave(true)
    assert.equal(location.search, "?space=s1&open=memory:m1", "Discard closes the form, not the record")
  } finally {
    unmount()
    stop()
  }
})

test("a record read under another Space's address moves the address to its own Space, in place", () => {
  at("/files?space=s_view&open=file:ent_1&tab=content")
  assert.equal(adoptRecordSpace("s_own"), true)
  assert.deepEqual(moves, [{ how: "replace", href: "/files?space=s_own&open=file:ent_1&tab=content" }], "no history entry: Back does not return to the wrong pair")
  assert.equal(adoptRecordSpace("s_own"), false, "already there")
  assert.equal(adoptRecordSpace(undefined), false)
  at("/files?open=file:ent_1")
  assert.equal(adoptRecordSpace("s_own"), true, "an address without a Space gets the record's")
  assert.equal(new URLSearchParams(location.search).get("space"), "s_own")
})

test("a followed link to a record is remembered for Continue", () => {
  bindStore("t1:alice", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
  at("/files?space=s1")
  followLink("/files?space=s1&open=file:ent_7&tab=learned")
  assert.deepEqual(moves, [{ how: "push", href: "/files?space=s1&open=file:ent_7&tab=learned" }])
  assert.deepEqual(recent().map((item) => `${item.kind}:${item.id}`), ["file:ent_7"])
})

test("a verb's form opens on the list the person was working through: its filters stay, on that page and Space only", () => {
  const list = { pathname: "/memory", search: "?space=s1&status=candidate&q=refund&open=memory:m0&tab=history" }
  const form = recordHref({ kind: "memory", id: "m1", do: "correct" }, "s1")
  assert.equal(withFilters(form, list), "/memory?space=s1&open=memory:m1&do=correct&status=candidate&q=refund", "filters kept, the record that was open is not")
  assert.equal(withFilters(form, { pathname: "/knowledge", search: "?space=s1&group=source" }), form, "another page's filters do not travel")
  assert.equal(withFilters(form, { pathname: "/memory", search: "?space=s2&status=candidate" }), form, "nor another Space's")
  assert.equal(withFilters("/memory?space=s1&status=rejected", list), "/memory?space=s1&status=rejected&q=refund", "a filter the address sets is not overwritten")
  assert.equal(withFilters(`${form}#agent`, { pathname: "/memory", search: "?space=s1&view=list" }), "/memory?space=s1&open=memory:m1&do=correct&view=list#agent")
})
