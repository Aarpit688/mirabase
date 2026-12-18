import assert from "node:assert/strict"
import { beforeEach, test } from "node:test"

import type { Page, Space } from "./api.ts"
import { keptRead, keptWrite } from "./kept.ts"
import { typeAheadIndex } from "./picker-model.ts"
import { bindSpaceStore, currentSpaceOf, loadSpaces, resetSpaceStore, setCurrentSpace, SPACE_PAGES, spaceState } from "./space-store.ts"

// One list of Spaces for the whole console: read once, shared, and never
// shown to another account.

// Node has no browser storage: a small one, so "remembered per account" is tested the way the browser keeps it.
const stored = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value) },
    removeItem: (key: string) => { stored.delete(key) },
  },
})

const space = (id: string, isDefault = false): Space => ({ id, name: id, is_default: isDefault }) as unknown as Space

function counting(pages: readonly (readonly Space[])[]): { readonly api: { listSpaces: () => Promise<Page<Space>> }; readonly calls: () => number } {
  let calls = 0
  return {
    api: { listSpaces: async () => ({ data: pages[Math.min(calls++, pages.length - 1)] ?? [] }) },
    calls: () => calls,
  }
}

beforeEach(() => { resetSpaceStore() })

test("callers during a read share it; a fresh copy is not read again unless forced", async () => {
  bindSpaceStore("t1:p1")
  const { api, calls } = counting([[space("a", true), space("b")]])
  const [first, second] = await Promise.all([loadSpaces(api), loadSpaces(api)])
  assert.equal(calls(), 1)
  assert.equal(first, second)
  await loadSpaces(api)
  assert.equal(calls(), 1)
  await loadSpaces(api, { force: true })
  assert.equal(calls(), 2)
})

test("the current Space: the chosen one while it exists, else the default, else the first; remembered per account", async () => {
  bindSpaceStore("t1:p1")
  const spaces = [space("a"), space("b", true)]
  assert.equal(currentSpaceOf(spaces, undefined)?.id, "b")
  assert.equal(currentSpaceOf(spaces, "gone")?.id, "b")
  assert.equal(currentSpaceOf([space("a")], undefined)?.id, "a")
  setCurrentSpace("a")
  assert.equal(currentSpaceOf(spaces, spaceState().currentId)?.id, "a")
  bindSpaceStore("t1:p2")
  assert.equal(spaceState().currentId, undefined)
  bindSpaceStore("t1:p1")
  assert.equal(spaceState().currentId, "a")
})

test("another account starts from nothing: the list, and every page's kept copy, are dropped", async () => {
  bindSpaceStore("t1:p1")
  await loadSpaces(counting([[space("a", true)]]).api)
  keptWrite("tasks:a", { entries: ["kept"] })
  assert.deepEqual(keptRead("tasks:a"), { entries: ["kept"] })
  bindSpaceStore("t2:p9")
  assert.equal(spaceState().spaces, undefined)
  assert.equal(keptRead("tasks:a"), undefined)
})

test("a read that lands after the account changed is not kept for the new account", async () => {
  bindSpaceStore("t1:p1")
  let release: ((page: Page<Space>) => void) | undefined
  const slow = { listSpaces: () => new Promise<Page<Space>>((resolve) => { release = resolve }) }
  const pending = loadSpaces(slow)
  bindSpaceStore("t2:p9")
  release?.({ data: [space("other", true)] })
  await pending
  assert.equal(spaceState().spaces, undefined)
})

test("picker type-ahead: the next label starting with the letter, wrapping; no match stays put", () => {
  const labels = ["Alpha", "beta", "Bravo", "Charlie"]
  assert.equal(typeAheadIndex(labels, 0, "b"), 1)
  assert.equal(typeAheadIndex(labels, 1, "B"), 2)
  assert.equal(typeAheadIndex(labels, 2, "b"), 1)
  assert.equal(typeAheadIndex(labels, 3, "z"), 3)
})

test("every page is read, 100 at a time, so a picker never misses a Space; past the cap the state says there are more", async () => {
  bindSpaceStore("t1:p1")
  const asked: (readonly [string | undefined, number | undefined])[] = []
  const many = (pages: number): { listSpaces: (cursor?: string, limit?: number) => Promise<Page<Space>> } => ({
    listSpaces: async (cursor?: string, limit?: number) => {
      asked.push([cursor, limit])
      const index = cursor === undefined ? 0 : Number(cursor)
      return { data: [space(`s${String(index)}`, index === pages - 1)], ...(index + 1 < pages ? { next_cursor: String(index + 1) } : {}) }
    },
  })
  const three = await loadSpaces(many(3))
  assert.deepEqual(three.map((item) => item.id), ["s0", "s1", "s2"])
  assert.deepEqual(asked, [[undefined, 100], ["1", 100], ["2", 100]])
  assert.equal(currentSpaceOf(three, undefined)?.id, "s2", "the default Space on the last page is found")
  assert.equal(spaceState().more, false)
  resetSpaceStore()
  bindSpaceStore("t1:p1")
  const capped = await loadSpaces(many(SPACE_PAGES + 2))
  assert.equal(capped.length, SPACE_PAGES)
  assert.equal(spaceState().more, true)
})
