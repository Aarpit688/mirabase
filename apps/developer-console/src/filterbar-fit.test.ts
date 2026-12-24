// The filter bar (x/FilterBar.tsx, x/x.css): the count chips are the last things of the left group, and the bar of
// the Files page fits the main column beside the inspector at 1440 (796 px) and at 1280 (804 px) in every language,
// measured with the real labels (x/fit.ts) and the sizes the stylesheet gives.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import { LANGUAGES, translator } from "./i18n.ts"
import { chipWidth, textWidth } from "./x/fit.ts"

const css = readFileSync(new URL("./x/x.css", import.meta.url), "utf8")
const source = readFileSync(new URL("./x/FilterBar.tsx", import.meta.url), "utf8")
/** The declarations of the first rule whose selector is exactly `selector`, outside any media query. */
function rule(selector: string): string {
  const at = css.split("\n").find((line) => line.startsWith(`${selector} {`))
  assert.ok(at !== undefined, `x.css has a rule for ${selector}`)
  return at
}
const px = (text: string, property: string): number => {
  const found = new RegExp(`(?:^|[;{ ])${property}: (?:0 )?(\\d+(?:\\.\\d+)?)px`, "u").exec(text)
  assert.ok(found !== null, `${property} in "${text.slice(0, 60)}"`)
  return Number(found[1])
}

test("the sizes this test measures with are the stylesheet's", () => {
  assert.equal(px(rule(".x-field input"), "width"), 200)
  assert.equal(px(rule(".x-filterbar, .x-selectionbar"), "gap"), 6)
  assert.equal(px(rule(".x-filterbar-left"), "gap"), 6)
  assert.equal(px(rule(".x-filterbar-right"), "gap"), 12)
  assert.equal(px(rule(".x-chip"), "padding"), 8)
  assert.equal(px(rule(".x-chip"), "gap"), 6)
  assert.equal(px(rule(".x-seg > *"), "padding"), 9)
  assert.match(rule(":root"), /--x-pad: 20px/u)
  // From 768 px on what does not fit goes to a second line: a filter that is set must not be out of sight.
  const wide = css.slice(css.indexOf("@media (min-width: 768px)", css.indexOf(".x-filterbar-right:empty")), css.indexOf(".x-field {"))
  assert.match(wide, /\.x-filterbar:has\(> \.x-filterbar-left\) \{ height: auto; min-height: 40px; \}/u)
  assert.match(wide, /\.x-filterbar-left \{ flex-wrap: wrap; height: auto;.*overflow: visible; \}/u)
  // On a phone the bar scrolls; the right group never shrinks and never leaves the bar.
  assert.match(rule(".x-filterbar-left"), /flex: 1 1 auto;.*min-width: 0;.*overflow-x: auto/u)
  assert.match(rule(".x-filterbar-right"), /flex: none/u)
})

test("the chips are drawn after the field and the page's pickers, inside the left group; the right group follows", () => {
  const field = source.indexOf("{field !== undefined && (")
  const left = source.indexOf("{left}")
  const chips = source.indexOf("{chips?.map(")
  const closed = source.indexOf("</div>", chips)
  const right = source.indexOf('className="x-filterbar-right"')
  assert.ok(field > 0 && left > field && chips > left && closed > chips && right > closed, "field, left, chips, then the right group")
  assert.equal(source.slice(chips, closed).includes("{left}"), false)
})

/** The texts of the fullest bar drawn, the Files page's (final/files.png, files-es-1280.png); `Filter` is this part's own. */
const BAR: Readonly<Record<(typeof LANGUAGES)[number], { readonly chips: readonly string[]; readonly views: readonly string[]; readonly trash: string }>> = {
  en: { chips: ["Failed", "Processing"], views: ["Folders", "Flat"], trash: "Trash" },
  es: { chips: ["Con error", "En proceso"], views: ["Carpetas", "Lista"], trash: "Papelera" },
  zh: { chips: ["失败", "处理中"], views: ["文件夹", "平铺"], trash: "废纸篓" },
}

/** Field, `+ Filter`, two count chips; Folders / Flat and Trash at the right. */
function filesBar(language: (typeof LANGUAGES)[number]): { readonly left: number; readonly right: number } {
  const text = BAR[language]
  const dot = 6 + 6
  const leftParts = [200, chipWidth(translator(language)("x.filter"), 10 + 6), ...text.chips.map((label) => chipWidth(`${label} 1`, dot))]
  const seg = 2 + 1 + text.views.reduce((sum, label) => sum + textWidth(label, 12) + 18, 0)
  const trash = 12 + 4 + textWidth(`${text.trash} 4`, 12) + 4
  return { left: leftParts.reduce((sum, part) => sum + part, 0) + 6 * (leftParts.length - 1), right: seg + 12 + trash }
}

for (const width of [796, 804]) {
  for (const language of LANGUAGES) {
    test(`${language}: the Files filter bar fits ${String(width)} px without scrolling`, () => {
      const bar = filesBar(language)
      const used = 20 + bar.left + 6 + bar.right + 20
      assert.ok(used <= width, `${String(used)} px in ${String(width)}`)
    })
  }
}

test("the measure can fail: the same bar does not fit the phone's width, where it scrolls sideways instead", () => {
  const bar = filesBar("es")
  assert.ok(20 + bar.left + 6 + bar.right + 20 > 390)
  assert.match(css, /@media \(max-width: 767px\) \{[\s\S]*\.x-filterbar:has\(\.x-filterbar-left\) \{ overflow-x: auto;/u)
})
