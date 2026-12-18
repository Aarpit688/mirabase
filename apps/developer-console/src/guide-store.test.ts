import assert from "node:assert/strict"
import { test } from "node:test"

import { guideBadge, guideChoiceMade, guideStatus, publishGuide, readGuideHidden, rememberGuideHidden, setGuideHidden } from "./guide-store.ts"

function memory(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value) }, removeItem: (key) => { data.delete(key) } }
}

test("hiding the checklist is remembered per person", () => {
  const storage = memory()
  assert.equal(readGuideHidden(storage, "prn_a"), false)
  rememberGuideHidden(storage, "prn_a", true)
  assert.equal(readGuideHidden(storage, "prn_a"), true)
  assert.equal(readGuideHidden(storage, "prn_b"), false, "another person on the same browser still sees it")
  rememberGuideHidden(storage, "prn_a", false)
  assert.equal(readGuideHidden(storage, "prn_a"), false)
})

test("showing the checklist again is kept as a choice, told apart from never having chosen", () => {
  const storage = memory()
  assert.equal(guideChoiceMade(storage, "prn_a"), false)
  rememberGuideHidden(storage, "prn_a", true)
  assert.equal(guideChoiceMade(storage, "prn_a"), true)
  rememberGuideHidden(storage, "prn_a", false)
  assert.equal(readGuideHidden(storage, "prn_a"), false)
  assert.equal(guideChoiceMade(storage, "prn_a"), true, "shown on purpose")
  assert.equal(guideChoiceMade(storage, "prn_b"), false)
  assert.equal(guideChoiceMade(undefined, "prn_a"), false)
})

test("storage that throws or is missing reads as not hidden", () => {
  assert.equal(readGuideHidden(undefined, "prn_a"), false)
  const broken = { getItem: () => { throw new Error("blocked") }, setItem: () => { throw new Error("blocked") }, removeItem: () => { throw new Error("blocked") } }
  assert.equal(readGuideHidden(broken, "prn_a"), false)
  assert.doesNotThrow(() => { rememberGuideHidden(broken, "prn_a", true) })
})

test("the sidebar badge shows the count while the guide is open and unfinished", () => {
  assert.deepEqual(guideBadge({ principalId: "p", done: 1, total: 3, hidden: false }), { n: 1, total: 3 })
  assert.equal(guideBadge({ principalId: "p", done: 3, total: 3, hidden: false }), undefined)
  assert.equal(guideBadge({ principalId: "p", done: 1, total: 3, hidden: true }), undefined)
  assert.equal(guideBadge(undefined), undefined)
})

test("showing the checklist again (the quick-jump action) clears the hidden mark and tells the sidebar", () => {
  const storage = memory()
  publishGuide({ principalId: "prn_a", done: 1, total: 3, hidden: true })
  rememberGuideHidden(storage, "prn_a", true)
  setGuideHidden(storage, false)
  assert.equal(readGuideHidden(storage, "prn_a"), false)
  assert.equal(guideStatus()?.hidden, false)
  publishGuide(undefined)
  assert.equal(guideStatus(), undefined)
})

test("showing the checklist while it already shows records no choice", () => {
  const storage = memory()
  publishGuide({ principalId: "prn_a", done: 1, total: 3, hidden: false })
  setGuideHidden(storage, false)
  assert.equal(guideChoiceMade(storage, "prn_a"), false)
  assert.equal(guideStatus()?.hidden, false)
  publishGuide(undefined)
  assert.equal(guideStatus(), undefined)
})
