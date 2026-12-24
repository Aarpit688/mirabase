// What the console keeps in this browser: per account, cleared on sign-out, a corrupt value ignored, capped.
import assert from "node:assert/strict"
import { beforeEach, test } from "node:test"

import { bindStore, clearStore, dropOldQueries, dropRecent, LIST_MAX, pushRecent, recent, RECENT_MAX, STORE_MAX_CHARS, STORE_PREFIX, stored } from "./shell/store.ts"

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
  }
}

beforeEach(() => { bindStore("") })

test("a value is kept per account, under one key each", () => {
  const store = memory()
  bindStore("t1:alice", store)
  const [width, setWidth] = stored("inspector.w", 420)
  assert.equal(width(), 420)
  setWidth(560)
  assert.equal(width(), 560)
  stored<readonly string[]>("folders.s1", [])[1](["/a/", "/b/"])
  assert.deepEqual([...store.data.keys()], [`${STORE_PREFIX}:t1:alice`])

  bindStore("t1:bob", store)
  assert.equal(stored("inspector.w", 420)[0](), 420, "another account starts from its own")
  stored("inspector.w", 420)[1](480)

  bindStore("t1:alice", store)
  assert.equal(stored("inspector.w", 420)[0](), 560)
  assert.deepEqual(stored<readonly string[]>("folders.s1", [])[0](), ["/a/", "/b/"])
})

test("sign-out clears the account's values and leaves the other account's", () => {
  const store = memory()
  bindStore("t1:bob", store)
  stored("keys", true)[1](false)
  bindStore("t1:alice", store)
  stored("keys", true)[1](false)
  clearStore()
  assert.equal(store.data.has(`${STORE_PREFIX}:t1:alice`), false)
  assert.equal(store.data.has(`${STORE_PREFIX}:t1:bob`), true)
  assert.equal(stored("keys", true)[0](), true)
})

test("a corrupt value is ignored: the whole entry, or one value of another shape", () => {
  bindStore("a", memory({ [`${STORE_PREFIX}:a`]: "{not json" }))
  assert.equal(stored("inspector.w", 420)[0](), 420)
  bindStore("b", memory({ [`${STORE_PREFIX}:b`]: "[1,2]" }))
  assert.equal(stored("inspector.w", 420)[0](), 420)
  bindStore("c", memory({ [`${STORE_PREFIX}:c`]: JSON.stringify({ "inspector.w": "wide", "folders.s1": { a: 1 }, recent: [null, { id: "e1", kind: "file", time: "t" }] }) }))
  assert.equal(stored("inspector.w", 420)[0](), 420)
  assert.deepEqual(stored<readonly string[]>("folders.s1", [])[0](), [])
  assert.deepEqual(recent().map((entry) => entry.id), ["e1"])
})

test("storage that throws keeps the values for the tab", () => {
  bindStore("a", { getItem: () => { throw new Error("denied") }, setItem: () => { throw new Error("full") }, removeItem: () => { throw new Error("denied") } })
  const [on, set] = stored("keys", true)
  set(false)
  assert.equal(on(), false)
  clearStore()
  assert.equal(stored("keys", true)[0](), true)
})

test("capped: a list keeps its newest entries, and a write past the size limit is not kept", () => {
  const store = memory()
  bindStore("a", store)
  const [ignored, setIgnored] = stored<readonly string[]>("ignored.s1", [])
  setIgnored(Array.from({ length: LIST_MAX + 5 }, (_, index) => `e${String(index)}`))
  assert.equal(ignored().length, LIST_MAX)
  assert.equal(ignored().at(-1), `e${String(LIST_MAX + 4)}`)
  const [folders, setFolders] = stored<readonly string[]>("folders.s1", [])
  setFolders(["x".repeat(STORE_MAX_CHARS)])
  assert.deepEqual(folders(), [])
  assert.ok((store.data.get(`${STORE_PREFIX}:a`) ?? "").length < STORE_MAX_CHARS)
})

test("recent: newest first, each record once, twenty in all, a missing record dropped", () => {
  bindStore("a", memory())
  for (let index = 0; index < RECENT_MAX + 3; index += 1) pushRecent({ kind: "file", id: `e${String(index)}` }, undefined, new Date(2026, 0, 1, 0, index))
  assert.equal(recent().length, RECENT_MAX)
  assert.equal(recent()[0]?.id, `e${String(RECENT_MAX + 2)}`)
  pushRecent({ kind: "file", id: "e10", tab: "learned" })
  assert.equal(recent()[0]?.id, "e10")
  assert.equal(recent().filter((entry) => entry.id === "e10").length, 1)
  pushRecent({ kind: "memory", id: "e10" })
  assert.equal(recent().filter((entry) => entry.id === "e10").length, 2, "the same id of another kind is another record")
  dropRecent({ kind: "memory", id: "e10" })
  assert.equal(recent().filter((entry) => entry.id === "e10").length, 1)
  pushRecent({ kind: "profile", id: "" })
  assert.notEqual(recent()[0]?.kind, "profile")
  pushRecent({ kind: "memory", id: "new" })
  assert.notEqual(recent()[0]?.id, "new", "the form of a new record is not a record")
  pushRecent({ kind: "fact", id: "mem_1" }, "s2")
  assert.equal(recent()[0]?.space, "s2", "the Space it was opened in, for its link under Continue")
})

test("the questions an older console kept are removed, for every account; nothing else is", () => {
  const { data, ...rest } = memory({ "mirabase-console-playground-recent": "[]", "mirabase-console-playground-recent:t1:alice": "[]", [`${STORE_PREFIX}:t1:alice`]: "{}", theme: "dark" })
  dropOldQueries({ ...rest, key: (at) => [...data.keys()][at] ?? null, get length() { return data.size } })
  assert.deepEqual([...data.keys()], [`${STORE_PREFIX}:t1:alice`, "theme"])
  assert.doesNotThrow(() => dropOldQueries({ removeItem: rest.removeItem, key: () => { throw new Error("denied") }, length: 1 }))
})
