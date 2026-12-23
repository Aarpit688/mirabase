// The small shared parts every page builds on (src/x and time.ts): one age, one path, one sentence for a failure,
// one copy notice, the composition guard, and how the inspector's foot picks its buttons.
import assert from "node:assert/strict"
import { test } from "node:test"

import { ApiError } from "./api.ts"
import { LANGUAGES, translator } from "./i18n.ts"
import { ageText } from "./time.ts"
import { isComposing } from "./x/composing.ts"
import { copyText } from "./x/copy.ts"
import { couldNot, reasonOfError } from "./x/errors.ts"
import { footFit, VERB_BOX } from "./x/fit.ts"
import { fileName, shownPath } from "./x/paths.ts"
import { stringsProblems } from "./x/strings-check.ts"
import { X_STRINGS, xText } from "./x/strings.ts"

test("an age reads the same on every page: now, minutes, hours, Yesterday, the weekday, then the date", () => {
  // A Wednesday, local time: the calendar day decides Yesterday, not 24 hours.
  const now = new Date(2026, 11, 9, 15, 0, 0)
  const ago = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000)
  const samples = [ago(0.4), ago(5), ago(125), ago(11 * 60), new Date(2026, 11, 8, 23, 50), new Date(2026, 11, 8, 0, 5), new Date(2026, 11, 4, 9, 0), new Date(2026, 11, 2, 9, 0), new Date(2025, 10, 18, 9, 0)]
  assert.deepEqual(samples.map((at) => ageText(at, "en", now)), ["now", "5 min", "2 h", "11 h", "Yesterday", "Yesterday", "Fri", "Dec 2", "Nov 18, 2025"])
  assert.deepEqual(samples.map((at) => ageText(at, "zh", now)), ["刚刚", "5 分钟前", "2 小时前", "11 小时前", "昨天", "昨天", "周五", "12月2日", "2025年11月18日"])
  assert.deepEqual(samples.map((at) => ageText(at, "es", now)), ["ahora", "hace 5 min", "hace 2 h", "hace 11 h", "ayer", "ayer", "vie", "2 dic", "18 nov 2025"])
  assert.equal(ageText(ago(90).toISOString(), "en", now), "1 h", "a timestamp of the API is read too")
  // Just after midnight an hour ago is not "Yesterday" yet: the count of hours is the truer word.
  assert.equal(ageText(new Date(2026, 11, 8, 23, 30), "en", new Date(2026, 11, 9, 0, 30)), "1 h")
  assert.equal(ageText(undefined, "en", now), "")
  assert.equal(ageText("not a date", "en", now), "")
  assert.equal(ageText(new Date(now.getTime() + 5 * 60_000), "en", now), "now", "a clock that runs ahead does not show a time to come")
})

test("a path is shown one way, without the leading slash; a file's name is its last part", () => {
  assert.equal(shownPath("/product/pricing.md"), "product/pricing.md")
  assert.equal(shownPath("product/pricing.md"), "product/pricing.md")
  assert.equal(shownPath("/"), "/")
  assert.equal(shownPath(""), "")
  assert.equal(fileName("/product/pricing.md"), "pricing.md")
  assert.equal(fileName("pricing.md"), "pricing.md")
  assert.equal(fileName("/product/"), "product")
})

test("the Enter or Escape that ends an input method's composition is not a command", () => {
  assert.equal(isComposing({ key: "Enter", nativeEvent: { isComposing: true } }), true)
  assert.equal(isComposing({ key: "Enter", isComposing: true }), true)
  assert.equal(isComposing({ key: "Escape", nativeEvent: { keyCode: 229 } }), true, "the engine that reports it by key code only")
  assert.equal(isComposing({ key: "Process" }), true)
  assert.equal(isComposing({ key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 } }), false)
})

test("why a call failed: the console's sentence in the person's language, never the server's English or a code", () => {
  for (const language of LANGUAGES) {
    const t = translator(language)
    assert.equal(reasonOfError(new ApiError(429, "slow_down", "Too many requests"), t, language), t("error.rate_limited"))
    assert.equal(reasonOfError(new ApiError(404, "not_found", "no such entry"), t, language), t("error.not_found"))
    assert.equal(reasonOfError(new ApiError(503, "weird", "upstream said no"), t, language), t("error.status.5xx"))
    assert.equal(reasonOfError(new ApiError(0, "network_error", "Failed to fetch"), t, language), t("error.network_error"))
    assert.ok(reasonOfError(new ApiError(403, "forbidden", "key lacks memory:confirm"), t, language).includes(t("error.capability", { capability: "" }).split("{")[0]?.slice(0, 6) ?? ""))
    assert.equal(reasonOfError(new ApiError(403, "forbidden", "no"), t, language), t("error.forbidden"))
    assert.equal(reasonOfError(new ApiError(403, "weird", "no"), t, language), t("error.status.403"))
    assert.equal(reasonOfError(new TypeError("x is not a function"), t, language), t("error.unexpected"), "a fault of the page is not read out")
    assert.equal(reasonOfError("what", t, language), t("error.unexpected"))
  }
  const t = translator("en")
  assert.equal(reasonOfError(new ApiError(418, "teapot", "The pot is a teapot."), t, "en"), "The pot is a teapot.", "the server's sentence only where the console has none")
  assert.equal(couldNot("Move to trash", new ApiError(409, "x", "boom"), t, "en"), `Could not move to trash. ${t("error.status.409")}`)
  assert.equal(couldNot("Copy ID", new ApiError(409, "x", "boom"), t, "en"), `Could not copy ID. ${t("error.status.409")}`)
  assert.equal(couldNot("移到回收站", new ApiError(409, "x", "boom"), translator("zh"), "zh"), `未能移到回收站。${translator("zh")("error.status.409")}`)
})

test("a copy says so in one notice that the next copy replaces; a browser that refuses is said too", async () => {
  const notices: { id?: string; tone?: string; text: string }[] = []
  const ctx = { notify: (notice: { id?: string; tone?: string; text: string }) => { notices.push(notice) }, language: "es" as const }
  const written: string[] = []
  const had = Object.getOwnPropertyDescriptor(globalThis, "navigator")
  Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText: async (text: string) => { written.push(text) } } }, configurable: true })
  try {
    assert.equal(await copyText("product/pricing.md", "path", ctx), true)
    assert.equal(await copyText("https://console.test/files?open=file:1", "link", ctx), true)
    assert.deepEqual(written, ["product/pricing.md", "https://console.test/files?open=file:1"])
    assert.deepEqual(notices, [{ id: "copy", text: xText("es")("copied.path") }, { id: "copy", text: xText("es")("copied.link") }])
    Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText: async () => { throw new Error("denied") } } }, configurable: true })
    assert.equal(await copyText("x", "id", ctx), false)
    assert.deepEqual(notices.at(-1), { id: "copy", tone: "bad", text: xText("es")("copy.failed") })
  } finally {
    if (had === undefined) delete (globalThis as { navigator?: unknown }).navigator
    else Object.defineProperty(globalThis, "navigator", had)
  }
})

test("the shared parts' own words exist in English, Chinese and Spanish", () => {
  assert.deepEqual(stringsProblems(X_STRINGS), [])
  assert.equal(xText("en")("state.review"), "To review")
  assert.equal(xText("zh")("state.review"), "待审核")
  assert.equal(xText("es")("state.review"), "Por revisar")
})

test("the foot's buttons: every verb that can run, in every language; a reason without room sends its verb to the menu", () => {
  const box = VERB_BOX.foot
  const en = [{ label: "Reprocess" }, { label: "Download" }, { label: "Move to trash" }]
  const es = [{ label: "Volver a procesar" }, { label: "Descargar" }, { label: "Mover a la papelera" }]
  assert.deepEqual(footFit(en, box), [0, 1, 2])
  assert.deepEqual(footFit(es, box), [0, 1, 2], "longer labels do not change which verbs are buttons")
  assert.deepEqual(footFit(es, 200), [0, 1, 2], "nor does a narrow box")
  // The first verb cannot run now and its reason is long: it goes to the menu, the other two keep their place.
  const blocked = [{ label: "Reprocess", reason: "Available when the file has been read to its end" }, { label: "Download" }, { label: "Move to trash" }]
  assert.deepEqual(footFit(blocked, box), [1, 2])
  assert.deepEqual(footFit([{ label: "Reprocess", reason: "Not yet" }, { label: "Download" }], box), [0, 1], "a short reason stays beside its button")
})
