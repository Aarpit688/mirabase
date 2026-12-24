import assert from "node:assert/strict"
import { test } from "node:test"

import type { Memory } from "./space-data.ts"
import type { ListsRead } from "./layers/memory-life.ts"
import { firstSource, fromSource, hasOrigin, inStatus, listsOf, nextAfter, rowsOf, sourceOf, statusOf, statusTally, viewOf } from "./pages/memory/rows.ts"
import { MEMORY_STRINGS } from "./pages/memory/strings.ts"
import { stringsProblems } from "./x/strings-check.ts"

// The rules of the Memory page that need no browser: what the address means, which loaded rows a status shows, where
// the focus goes after a decision, and that every text exists in the three languages.

const NOW = Date.parse("2026-12-20T00:00:00Z")
const memory = (id: string, status: string, extra: Partial<Memory> = {}): Memory =>
  ({ id, kind: "fact", status, text: `text of ${id}`, pinned: false, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", ...extra }) as Memory
const params = (query: string) => new URLSearchParams(query)

test("the address: an unknown status, view or source is the default, not an error", () => {
  assert.equal(statusOf(params("")), undefined)
  assert.equal(statusOf(params("status=rejected")), "rejected")
  assert.equal(statusOf(params("status=in_effect")), undefined)
  assert.equal(statusOf(params("status=nonsense")), undefined)
  assert.equal(viewOf(params("")), "graph")
  assert.equal(viewOf(params("view=timeline")), "timeline")
  assert.equal(viewOf(params("view=cards")), "graph")
  // Too narrow for a graph with its names: the list first, the graph when it is asked for.
  assert.equal(viewOf(params(""), true), "list")
  assert.equal(viewOf(params("view=graph"), true), "graph")
  assert.equal(sourceOf(params("source=files")), "files")
  assert.equal(sourceOf(params("source=web")), undefined)
})

test("To review and Forgotten are always the list", () => {
  for (const view of ["", "view=graph", "view=timeline", "view=list"]) {
    assert.equal(viewOf(params(`status=candidate&${view}`)), "list", view)
    assert.equal(viewOf(params(`status=forgotten&${view}`)), "list", view)
  }
  assert.equal(viewOf(params("status=confirmed&view=timeline")), "timeline")
})

test("each status shows its own rows of what is loaded", () => {
  const rows = [
    memory("fresh", "candidate"),
    memory("kept", "confirmed"),
    memory("closed", "confirmed", { valid_to: "2026-12-10T00:00:00Z", replaced_by: { id: "kept", text: "x" } } as Partial<Memory>),
    memory("older", "superseded"),
    memory("no", "rejected"),
    memory("gone", "confirmed", { forgotten_at: "2026-12-11T00:00:00Z" } as Partial<Memory>),
  ]
  const ids = (status: Parameters<typeof inStatus>[1]) => rows.filter((row) => inStatus(row, status, NOW)).map((row) => row.id)
  // In effect is what holds now: a memory to review is listed under To review alone.
  assert.deepEqual(ids(undefined), ["kept"])
  assert.deepEqual(ids("candidate"), ["fresh"])
  assert.deepEqual(ids("confirmed"), ["kept"])
  assert.deepEqual(ids("replaced"), ["closed", "older"])
  assert.deepEqual(ids("rejected"), ["no"])
  assert.deepEqual(ids("forgotten"), ["gone"])
})

test("each status reads on from its own lists", () => {
  assert.deepEqual(listsOf(undefined), ["memories"])
  assert.deepEqual(listsOf("candidate"), ["memories"])
  assert.deepEqual(listsOf("replaced"), ["superseded", "memories"])
  assert.deepEqual(listsOf("rejected"), ["rejected"])
})

test("the filters narrow the loaded rows and order them by the last change", () => {
  const rows = [
    memory("a", "confirmed", { text: "Prefers tabs", kind: "preference", updated_at: "2026-12-02T00:00:00Z", origin: "conversation" } as Partial<Memory>),
    memory("b", "confirmed", { text: "Ships on Friday", kind: "decision", updated_at: "2026-12-05T00:00:00Z", origin: "document" } as Partial<Memory>),
    memory("c", "candidate", { text: "Tabs are four wide", kind: "fact", updated_at: "2026-12-03T00:00:00Z", origin: "direct" } as Partial<Memory>),
  ]
  const ids = (filter: Parameters<typeof rowsOf>[1]) => rowsOf(rows, filter, NOW).map((row) => row.id)
  assert.deepEqual(ids({ status: undefined }), ["b", "a"])
  // Every state side by side, as the timeline without a status shows them.
  assert.deepEqual(ids({ status: "any" }), ["b", "c", "a"])
  assert.deepEqual(ids({ status: "any", q: "  TABS " }), ["c", "a"])
  assert.deepEqual(ids({ status: undefined, q: "  TABS " }), ["a"])
  assert.deepEqual(ids({ status: undefined, kind: "decision" }), ["b"])
  assert.deepEqual(ids({ status: undefined, source: "conversations" }), ["a"])
  assert.deepEqual(ids({ status: undefined, source: "files" }), ["b"])
  assert.deepEqual(ids({ status: "candidate", source: "direct" }), ["c"])
  assert.deepEqual(ids({ status: "candidate", q: "friday" }), [])
})

test("the count of a status is exact, a lower bound, or unknown, by how far its lists are read", () => {
  const read = (more: ListsRead["more"] = {}, extra: Partial<ListsRead> = {}): ListsRead => ({ more, pending: [], failed: [], stale: [], ...extra })
  const three = [memory("a", "confirmed"), memory("b", "confirmed"), memory("c", "confirmed")]
  assert.deepEqual(statusTally(undefined, three, read()), { n: 3, exact: true })
  assert.deepEqual(statusTally(undefined, three, read({ memories: "next" })), { n: 3, exact: false })
  // Another list's state does not change the count of this one.
  assert.deepEqual(statusTally("candidate", three, read({ rejected: "next" }, { failed: ["superseded"] })), { n: 3, exact: true })
  assert.deepEqual(statusTally("rejected", three, read({ rejected: "next" })), { n: 3, exact: false })
  // Replaced memories are in two lists: both must be read to their end.
  assert.deepEqual(statusTally("replaced", three, read({ memories: "next" })), { n: 3, exact: false })
  assert.deepEqual(statusTally("replaced", three, read()), { n: 3, exact: true })
  // On its way or failed: not a number.
  assert.equal(statusTally("rejected", [], read({}, { pending: ["rejected"] })), undefined)
  assert.equal(statusTally("replaced", three, read({}, { failed: ["superseded"] })), undefined)
  assert.equal(statusTally(undefined, [], read({}, { failed: ["memories"] })), undefined)
  // The forgotten ones are in no list of the board.
  assert.equal(statusTally("forgotten", [], read()), undefined)
})

test("+ Source exists only where a memory says where it came from", () => {
  assert.equal(hasOrigin([memory("a", "confirmed")]), false)
  assert.equal(hasOrigin([memory("a", "confirmed"), memory("b", "confirmed", { origin: "direct" } as Partial<Memory>)]), true)
  assert.equal(fromSource(memory("a", "confirmed"), undefined), true)
  assert.equal(fromSource(memory("a", "confirmed"), "files"), false, "an unknown origin is not guessed")
})

test("after a decision the focus goes to the next row, at the end to the one before", () => {
  assert.equal(nextAfter(["a", "b", "c"], "a"), "b")
  assert.equal(nextAfter(["a", "b", "c"], "c"), "b")
  assert.equal(nextAfter(["a"], "a"), undefined)
  assert.equal(nextAfter(["a", "b"], "zz"), undefined)
})

test("the origin of a row is the first cited file that is loaded", () => {
  const paths = new Map([["ent_b", "/b.md"]])
  assert.deepEqual(firstSource(memory("m", "confirmed", { entry_id: "ent_a", sources: [{ memory_id: "m", entry_id: "ent_b" }] } as Partial<Memory>), paths), { id: "ent_b", path: "/b.md" })
  assert.equal(firstSource(memory("m", "confirmed", { entry_id: "ent_a" } as Partial<Memory>), paths), undefined)
})

test("every text of the page exists in English, Chinese and Spanish, with the same placeholders", () => {
  assert.deepEqual(stringsProblems(MEMORY_STRINGS), [])
})

test("Chinese says 遗忘 and 审核, never 忘掉", () => {
  const zh = Object.values(MEMORY_STRINGS.zh).join("\n")
  assert.doesNotMatch(zh, /忘掉/u)
  assert.match(zh, /遗忘/u)
})
