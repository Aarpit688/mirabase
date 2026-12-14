import assert from "node:assert/strict"
import test from "node:test"

import { filterPaletteItems, type PaletteItem } from "./shell/palette.ts"

const ITEMS: readonly PaletteItem[] = [
  { id: "route:/", group: "Start", label: "Overview", meta: "/", keywords: "/ nav.overview", run: () => {} },
  { id: "route:/keys", group: "Manage", label: "API keys", meta: "/keys", keywords: "/keys nav.keys", run: () => {} },
  { id: "route:/files", group: "Data", label: "Files", meta: "/files", keywords: "/files nav.files", run: () => {} },
  { id: "action:theme", group: "Actions", label: "Switch to light mode", keywords: "theme dark light", run: () => {} },
]

test("filterPaletteItems returns all items for an empty query", () => {
  assert.equal(filterPaletteItems(ITEMS, "").length, ITEMS.length)
  assert.equal(filterPaletteItems(ITEMS, "   ").length, ITEMS.length)
})

test("filterPaletteItems matches by label prefix, route path, and action keywords", () => {
  assert.deepEqual(filterPaletteItems(ITEMS, "api").map((item) => item.id), ["route:/keys"])
  assert.deepEqual(filterPaletteItems(ITEMS, "/files").map((item) => item.id), ["route:/files"])
  assert.deepEqual(filterPaletteItems(ITEMS, "dark").map((item) => item.id), ["action:theme"])
  assert.deepEqual(filterPaletteItems(ITEMS, "nonexistent"), [])
})
