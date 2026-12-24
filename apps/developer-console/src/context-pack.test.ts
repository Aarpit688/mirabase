import assert from "node:assert/strict"
import { test } from "node:test"

import { EMPTY_CONTEXT_FORM } from "./pages/context/address.ts"
import { compositionOf, filesOf, findRow, markOf, missingFrom, placesOf, rowsOf } from "./pages/context/pack.ts"
import { requestOf, sameRequest } from "./pages/context/request.ts"
import { packOf } from "./pages/context/test-pack.ts"

test("the rows are the memories, then the items, in the order the agent reads them", () => {
  const rows = rowsOf(packOf())
  assert.deepEqual(rows.map((row) => [row.id, row.kind]), [["m1", "memory"], ["c1", "fact"], ["c2", "file"], ["c3", "file"]])
  assert.equal(filesOf(rows), 2)
  assert.equal(rows[1]?.text, "Enterprise is billed yearly.")
})

test("a piece's place in the text is its own lines, without the next piece or its heading", () => {
  const pack = packOf()
  const text = pack.rendered?.text ?? ""
  const places = placesOf(text, rowsOf(pack).map((row) => row.id))
  const said = (id: string) => text.slice(...(places.get(id) ?? [0, 0]))
  assert.equal(said("m1"), "- [m1] (preference) Answer in short sentences. · from chat")
  assert.equal(said("c2"), "[c2] /pricing.md\nThe Enterprise plan costs 900 a month and includes support.")
  assert.equal(said("c3"), "[c3] /help/faq.md\nRefunds take five days.")
  assert.equal(places.has("c9"), false)
})

test("the parts of the bar add up to the budget; the server's own numbers are not marked as estimates", () => {
  const pack = packOf()
  const parts = compositionOf(pack, rowsOf(pack))
  assert.equal(parts.reduce((sum, part) => sum + part.tokens, 0), 2000)
  assert.deepEqual(parts.map((part) => [part.kind, part.tokens, part.estimated]), [
    ["memory", 14, false], ["fact", 12, false], ["file", 54, false], ["headings", 18, false], ["unused", 1902, false],
  ])
})

test("two budgets: what a larger one adds, and how each piece went in", () => {
  const small = rowsOf(packOf({ short: true }))
  const large = rowsOf(packOf({ budget: 4000 }))
  assert.deepEqual(missingFrom(small, large).map((row) => row.path), ["/help/faq.md"])
  assert.deepEqual(missingFrom(large, small), [])
  const refund = large.find((row) => row.id === "c3")
  assert.ok(refund)
  assert.equal(markOf(findRow(refund, small, large), refund), "out")
  assert.equal(markOf(refund, refund), "full")
  assert.equal(markOf({ ...refund, detail: "pointer" }, refund), "cut")
  assert.equal(markOf({ ...refund, text: "Refunds" }, refund), "cut")
})

test("a form's body: a context request asks for the compact text, a search has no budget, a time is as_of", () => {
  const form = { ...EMPTY_CONTEXT_FORM, question: "price?", moreSpaces: ["col_2"], at: "2026-12-01T00:00:00.000Z", types: ["note"], path: "/docs" }
  const context = requestOf(form, "col_1")
  assert.ok(context.ok)
  assert.equal(context.body["render"], "compact")
  assert.equal(context.body["budget_tokens"], 2000)
  assert.deepEqual(context.body["space_ids"], ["col_1", "col_2"])
  assert.equal(context.body["as_of"], "2026-12-01T00:00:00.000Z")
  assert.equal(JSON.stringify(context.body).includes("/docs"), false)
  const search = requestOf({ ...form, mode: "search", tier: "deep" }, "col_1")
  assert.ok(search.ok)
  assert.equal("budget_tokens" in search.body, false)
  assert.equal(search.body["tier"], "deep")
  assert.equal(JSON.stringify(search.body).includes("/docs"), true)
  assert.equal(requestOf({ ...form, labels: "{" }, "col_1").ok, false)
})

test("two forms are the same request when only what the mode does not send differs", () => {
  const form = { ...EMPTY_CONTEXT_FORM, question: "price?" }
  assert.equal(sameRequest(form, { ...form, question: " price? ", path: "/docs" }), true)
  assert.equal(sameRequest(form, { ...form, budget: 4000 }), false)
  assert.equal(sameRequest({ ...form, mode: "search" }, { ...form, mode: "search", budget: 4000 }), true)
})
