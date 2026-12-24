// What needs a person (shell/needs-store.ts): one read for every Space, counts per Space that are true or marked as
// lower bounds, failed files set aside left out, and nothing drawn from a read that failed. And the modal layer
// count (shell/modal-store.ts), by which the frame learns to make its sidebar and bar inert.
import assert from "node:assert/strict"
import { beforeEach, test } from "node:test"

import { modalOpen, openModalLayer } from "./shell/modal-store.ts"
import { loadNeeds, needCount, NEEDS_FRESH_MS, refreshNeeds, resetNeeds, watchTab, type NeedsApi } from "./shell/needs-store.ts"

type Page = { data: unknown[]; next_cursor?: string }
function api(failed: Page, review: Page) {
  const asked: unknown[] = []
  const client = {
    asked,
    entriesEverywhere: async (query: unknown) => { asked.push(query); return failed },
    memoriesEverywhere: async (query: unknown) => { asked.push(query); return review },
  }
  return client as typeof client & NeedsApi
}
const entry = (id: string, space: string) => ({ id, space_id: space })
const memory = (id: string, space: string) => ({ id, space_id: space })
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0) })

beforeEach(() => { resetNeeds() })

test("one read asks for failed files and for memories to review, across every Space", async () => {
  const client = api({ data: [entry("e1", "a"), entry("e2", "b")] }, { data: [memory("m1", "a")] })
  const needs = await loadNeeds(client)
  assert.deepEqual(client.asked, [{ state: "failed" }, { status: "candidate" }])
  assert.ok(needs)
  assert.equal(needs.complete, true)
  assert.deepEqual(needCount(needs, "a"), { failed: { n: 1, exact: true }, review: { n: 1, exact: true } })
  assert.deepEqual(needCount(needs, "b"), { failed: { n: 1, exact: true }, review: { n: 0, exact: true } })
  assert.deepEqual(needCount(needs, "nowhere"), { failed: { n: 0, exact: true }, review: { n: 0, exact: true } })
})

test("a list with a further page makes every count a lower bound", async () => {
  const needs = await loadNeeds(api({ data: [entry("e1", "a")], next_cursor: "next" }, { data: [memory("m1", "a"), memory("m2", "a")] }))
  assert.ok(needs)
  assert.equal(needs.complete, false)
  assert.deepEqual(needCount(needs, "a"), { failed: { n: 1, exact: false }, review: { n: 2, exact: false } })
})

test("failed files a person set aside are not counted; memories are", async () => {
  const needs = await loadNeeds(api({ data: [entry("e1", "a"), entry("e2", "a"), entry("e3", "a")] }, { data: [memory("e1", "a")] }))
  assert.ok(needs)
  assert.deepEqual(needCount(needs, "a", ["e1", "e3", "gone"]), { failed: { n: 1, exact: true }, review: { n: 1, exact: true } })
})

test("a read that fails draws nothing the first time and keeps the last counts afterwards", async () => {
  let fail = true
  const client = {
    entriesEverywhere: async () => { if (fail) throw new Error("unreachable"); return { data: [entry("e1", "a")] } },
    memoriesEverywhere: async () => ({ data: [] }),
  } as unknown as NeedsApi
  assert.equal(await loadNeeds(client), undefined, "unknown, not zero")
  fail = false
  const read = await loadNeeds(client)
  assert.equal(read?.failed.length, 1)
  fail = true
  refreshNeeds()
  await tick()
  assert.equal((await loadNeeds(client))?.failed.length, 1, "the counts stay as they were")
})

test("refresh reads again from the same API; reset drops the counts and the API", async () => {
  const page: Page = { data: [entry("e1", "a")] }
  const client = api(page, { data: [] })
  await loadNeeds(client)
  page.data.push(entry("e2", "a"))
  refreshNeeds()
  await tick()
  await tick()
  assert.equal(client.asked.length, 4)
  resetNeeds()
  refreshNeeds()
  await tick()
  assert.equal(client.asked.length, 4, "nothing is read after a reset")
})

test("several refreshes at one moment are one read: the verb and the frame both hear that a decision was sent", async () => {
  const client = api({ data: [] }, { data: [] })
  await loadNeeds(client)
  refreshNeeds()
  refreshNeeds()
  refreshNeeds()
  await tick()
  await tick()
  assert.equal(client.asked.length, 4, "two requests for the first read, two for all three refreshes")
  refreshNeeds()
  await tick()
  await tick()
  assert.equal(client.asked.length, 6, "a later one reads again")
})

test("the tab comes back after a while: the counts are read again; after a moment they are not", async () => {
  let shown: (() => void) | undefined
  const page = { visibilityState: "visible", addEventListener: (name: string, listener: () => void) => { if (name === "visibilitychange") shown = listener } }
  Object.defineProperty(globalThis, "document", { value: page, configurable: true, writable: true })
  const now = Date.now
  try {
    const client = api({ data: [] }, { data: [] })
    watchTab()
    await loadNeeds(client)
    shown?.()
    await tick()
    assert.equal(client.asked.length, 2, "read a moment ago")
    Date.now = () => now() + NEEDS_FRESH_MS
    page.visibilityState = "hidden"
    shown?.()
    await tick()
    assert.equal(client.asked.length, 2, "going away reads nothing")
    page.visibilityState = "visible"
    shown?.()
    await tick()
    await tick()
    assert.equal(client.asked.length, 4)
  } finally {
    Date.now = now
    Reflect.deleteProperty(globalThis, "document")
  }
})

test("modal layers are counted: open while any is, and closing one twice closes it once", () => {
  assert.equal(modalOpen(), false)
  const first = openModalLayer()
  const second = openModalLayer()
  assert.equal(modalOpen(), true)
  first()
  first()
  assert.equal(modalOpen(), true, "the second layer is still open")
  second()
  assert.equal(modalOpen(), false)
})
