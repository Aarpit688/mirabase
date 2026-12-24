// The inspector's foot and the selection bar: as many verbs as fit are buttons, the rest are in the `...` menu, whose
// place is always kept (x/fit.ts, x/VerbButtons.tsx). Asserted on the fit arithmetic with the real labels of every
// kind in the three languages, since a DOM without layout has no widths.
import assert from "node:assert/strict"
import { test } from "node:test"

import { LANGUAGES, translator, type MessageKey } from "./i18n.ts"
import { buttonWidth, fitCount, textWidth, VERB_BOX, VERB_GAP, VERB_MENU, verbFit, verbWidth } from "./x/fit.ts"
import { VERBS } from "./x/registry.ts"

const KINDS = Object.keys(VERBS) as (keyof typeof VERBS)[]
const labelsOf = (kind: keyof typeof VERBS, t: (key: MessageKey) => string): string[] => VERBS[kind].map((verb) => t(verb.label as MessageKey))
/** The width of a drawn row of `shown` buttons and the menu. */
const rowWidth = (labels: readonly string[], shown: number): number =>
  labels.slice(0, shown).reduce((sum, label) => sum + verbWidth(label) + VERB_GAP, 0) + VERB_MENU

test("a text is never measured narrower than the browser draws it", () => {
  // Widths measured in Chrome with the console's fonts (px, at the size and style named).
  assert.ok(textWidth("Move to trash", 10, {}) >= 64.65, "Geist 500, kerned")
  assert.equal(textWidth("REPROCESS", 11, { face: "mono" }), Math.ceil(9 * 6.6))
  assert.equal(buttonWidth("Reprocess"), Math.ceil(9 * (6.6 + 0.385)) + 22, "mono capitals with the button's letter spacing, padding and border")
  assert.ok(textWidth("永久删除", 12) >= 48, "a script outside the table counts a full square per character")
  assert.ok(textWidth("Volver a procesar", 12) > textWidth("Reprocess", 12))
})

test("fitCount keeps the menu's place and never fills more than the box", () => {
  assert.equal(fitCount([100, 100, 100], 400, 6, 28), 3, "28 + 3 x 106 = 346")
  assert.equal(fitCount([100, 100, 100], 345, 6, 28), 2, "one px short of the third")
  assert.equal(fitCount([100, 100, 100], 133, 6, 28), 0, "one px short of the first: only the menu")
  assert.equal(fitCount([100, 100, 100], 134, 6, 28), 1)
  assert.equal(fitCount([300, 10], 200, 6, 28), 0, "order is kept: a later verb never jumps an earlier one")
  assert.equal(fitCount([], 400, 6, 28), 0)
  assert.equal(fitCount([100], 0, 6, 28), 0)
})

for (const language of LANGUAGES) {
  test(`${language}: no foot is wider than the 420 px inspector, and the menu is always in it`, () => {
    const t = translator(language)
    for (const kind of KINDS) {
      const labels = labelsOf(kind, t)
      if (labels.length === 0) continue
      const shown = verbFit(labels, VERB_BOX.foot)
      assert.ok(rowWidth(labels, shown) <= VERB_BOX.foot, `${kind}: ${String(rowWidth(labels, shown))} px in ${String(VERB_BOX.foot)}`)
      assert.ok(shown >= 1, `${kind}: the first verb is a button`)
      if (shown < labels.length) assert.ok(rowWidth(labels, shown + 1) > VERB_BOX.foot, `${kind}: one more button would not fit`)
    }
  })
}

test("longer labels put more verbs in the menu, never outside the foot", () => {
  const labels = labelsOf("file", translator("es"))
  const longer = labels.map((label, index) => (index === 0 ? "Volver a procesar" : label))
  assert.equal(verbFit(labelsOf("file", translator("en")), VERB_BOX.foot), 4, "Reprocess, Download, Restore, Edit")
  assert.equal(verbFit(labels, VERB_BOX.foot), 4, "Reprocesar, Descargar, Restaurar, Editar")
  assert.equal(verbFit(longer, VERB_BOX.foot), 3, "Volver a procesar, Descargar, Restaurar")
  // Every verb as a button would not fit in either language: this is why the foot measures.
  assert.ok(rowWidth(labels, labels.length) > VERB_BOX.foot)
})

test("a verb that cannot run now takes its reason's width with it", () => {
  const reason = "Available when the file is ready"
  assert.equal(verbWidth("Reprocess", reason), verbWidth("Reprocess") + VERB_GAP + textWidth(reason, 12))
  assert.equal(fitCount([verbWidth("Reprocess", reason), verbWidth("Download")], 320, VERB_GAP, VERB_MENU), 1, "the reason is shown whole; Download goes to the menu")
  assert.equal(fitCount([verbWidth("Reprocess"), verbWidth("Download")], 320, VERB_GAP, VERB_MENU), 2)
})

test("a narrower foot shows fewer buttons down to the menu alone; a wider one shows more", () => {
  const labels = labelsOf("file", translator("en"))
  const counts = [60, 120, 200, 300, 395, 535, 3000].map((box) => verbFit(labels, box))
  assert.deepEqual(counts, [...counts].sort((a, b) => a - b), "more room never shows fewer")
  assert.equal(counts[0], 0)
  assert.equal(counts.at(-1), labels.length)
  assert.ok(verbFit(labels, 535) > verbFit(labels, 395), "the 560 px inspector shows more than the 420 px one")
})
