import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import { TRY_LINES, tryLines, tryText } from "./components/try-saying.ts"
import { translator } from "./i18n.ts"
import { firstRunSnippets } from "./snippets.ts"

const guide = JSON.parse(readFileSync(new URL("../../../docs/agent-guide.json", import.meta.url), "utf8")) as {
  tryAsking: { needs: string; when: string; en: string; zh: string; es: string }[]
  emptyFollowup: { en: string; zh: string; es: string }
}

test("the lines are the agent guide's, not a copy that can drift", () => {
  assert.deepEqual([...TRY_LINES], guide.tryAsking)
})

test("what to ask once something is saved: the console says that the agent looks it up; it does not speak as the agent", () => {
  // The guide's `emptyFollowup` is a line for the agent to say ("I'll look it up first"). The question in quotes is the
  // person's own, so it may say "I".
  const FIRST_PERSON = { en: /\bI\b/u, zh: /我/u, es: /buscaré/u }
  for (const language of ["en", "zh", "es"] as const) {
    assert.match(guide.emptyFollowup[language], FIRST_PERSON[language], `${language}: the guide's line`)
    const sentence = translator(language)("try.followup")
    assert.match(sentence, /“[^”]+”.*agente?|agente?.*“[^”]+”/iu, `${language}: ${sentence}`)
    assert.doesNotMatch(sentence.replace(/“[^”]+”/gu, ""), FIRST_PERSON[language], `${language}: ${sentence}`)
  }
})

test("an empty library gets only the lines that need nothing saved", () => {
  const lines = tryLines({ empty: true, canWrite: true })
  assert.ok(lines.length > 0)
  assert.ok(lines.every((line) => line.when === "any"))
  assert.ok(!lines.some((line) => line.needs === "search" || line.needs === "list"))
})

test("once something is saved, every line is offered", () => {
  assert.equal(tryLines({ empty: false, canWrite: true }).length, guide.tryAsking.length)
})

test("a connection that cannot save is not asked to remember or save", () => {
  const lines = tryLines({ empty: false, canWrite: false })
  assert.ok(lines.length > 0)
  assert.ok(lines.every((line) => line.needs !== "remember" && line.needs !== "save"))
})

test("every line is in English, Chinese and Spanish, and names Mirabase when it saves", () => {
  for (const line of guide.tryAsking) {
    assert.ok(line.en !== "" && line.zh !== "" && line.es !== "", line.en)
    if (line.needs === "remember" || line.needs === "save") {
      assert.ok(line.en.includes("Mirabase"), line.en)
      assert.ok(line.zh.includes("Mirabase"), line.zh)
      assert.ok(line.es.includes("Mirabase"), line.es)
    }
  }
})

test("a line is shown in the interface language and marked with it", () => {
  const [save] = TRY_LINES
  assert.ok(save)
  assert.deepEqual(tryText(save, "es"), { text: save.es, lang: "es" })
  assert.deepEqual(tryText(save, "zh"), { text: save.zh, lang: "zh-CN" })
  assert.deepEqual(tryText(save, "en"), { text: save.en, lang: "en" })
})

test("the console suggests the same first sentences as the server's getting-started hint: the save, then the find", () => {
  // The server's filter (`tryAsking` in the engine's agent guide) for a connection that can do everything.
  const server = (empty: boolean) => guide.tryAsking.filter((line) => !empty || line.when === "any")
  for (const empty of [true, false]) assert.deepEqual(tryLines({ empty, canWrite: true }), server(empty))
  assert.equal(tryLines({ empty: true, canWrite: true })[0]?.en, "Save a test note to Mirabase: Quokka ships Friday.")
  assert.deepEqual(tryLines({ empty: false, canWrite: true }).slice(0, 2).map((line) => [line.needs, line.en]), [
    ["save", "Save a test note to Mirabase: Quokka ships Friday."],
    ["search", "When does Quokka ship? Check Mirabase."],
  ])
})

test("the sample save is marked as a test note and is the same sample the console's first-run snippets write", () => {
  const [save] = tryLines({ empty: true, canWrite: true })
  assert.match(save?.en ?? "", /test note/u)
  assert.match(save?.zh ?? "", /测试笔记/u)
  const { write } = firstRunSnippets({ apiUrl: "https://api.mirabase.io", spaceId: "spc_1" })
  assert.match(write.typescript, /Quokka release on Friday/u)
  assert.match(save?.en ?? "", /Quokka ships Friday/u)
})
