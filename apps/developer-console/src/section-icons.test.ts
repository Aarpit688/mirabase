import assert from "node:assert/strict"
import { test } from "node:test"

import { GROUPS } from "./routes.ts"
import { SECTION_ICONS, sectionIconPath } from "./section-icons.ts"

test("every sidebar section has a pixel icon: the two groups and the account block", () => {
  for (const group of [...GROUPS, "nav.account"] as const) assert.ok(group in SECTION_ICONS, group)
  // The Start mark stays for the first-use block until the new frame draws its own icons.
  assert.deepEqual(Object.keys(SECTION_ICONS).sort(), [...GROUPS, "nav.account", "nav.start"].sort())
})

test("section icons are five rows of five cells, drawn as one-unit squares inside the 7 x 7 box", () => {
  for (const [name, rows] of Object.entries(SECTION_ICONS)) {
    assert.equal(rows.length, 5, name)
    for (const row of rows) assert.match(row, /^[#.]{5}$/, name)
    const filled = rows.join("").split("#").length - 1
    const squares = sectionIconPath(name as keyof typeof SECTION_ICONS).match(/M[1-5] [1-5]h1v1h-1z/g) ?? []
    assert.equal(squares.length, filled, name)
    assert.ok(filled >= 7, `${name} is more than a speck`)
  }
})

test("the Start icon is the site's get-started mark (the prompt), cell for cell", () => {
  // mirabase.io ProductMarks.tsx, ICONS.cli: [x, y] pairs on the same 7 x 7 grid.
  const site = [[1, 1], [2, 2], [3, 3], [2, 4], [1, 5], [4, 5], [5, 5]]
  assert.equal(sectionIconPath("nav.start"), site.map(([x, y]) => `M${String(x)} ${String(y)}h1v1h-1z`).join(""))
})
