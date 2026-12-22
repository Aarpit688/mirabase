// The first-run block without its drawing: the question that what was just added can answer, when it can be asked, and
// whether the agent used its key.
import assert from "node:assert/strict"
import { test } from "node:test"

import type { ApiKey } from "./api.ts"
import { suggestKeyName } from "./connect-agent.ts"
import { translator } from "./i18n.ts"
import { fileName, keyUsed, questionFor, searchable, settled, stateDelay, topicOf } from "./modules/first-run/first-run.ts"

test("a question quotes the text's own words: its first sentence, cut at a word when it is long", () => {
  assert.equal(topicOf("We ship on Friday. Tina owns the checklist."), "We ship on Friday")
  assert.equal(topicOf("# Launch plan\n\nWe ship on Friday."), "Launch plan")
  assert.equal(topicOf("- 1. Priya approves deploys"), "Priya approves deploys")
  assert.equal(topicOf("发布清单由 Tina 负责。预算由 Marco 审批。"), "发布清单由 Tina 负责")
  assert.equal(topicOf("Version 2.5 ships on Friday"), "Version 2.5 ships on Friday", "a point inside a number ends nothing")
  const long = topicOf("The quarterly infrastructure review found that the staging cluster runs out of memory every night")
  assert.equal(long, "The quarterly infrastructure review found that")
  assert.ok([...topicOf("季".repeat(200))].length <= 48, "a script without spaces is cut too")
  assert.equal(topicOf("   \n  "), "")
})

test("the question fits what was added, in each language", () => {
  const expected = {
    en: ["Who owns the launch checklist?", "What do we know about “We ship on Friday”?", "What does “plan.pdf” say?"],
    zh: ["发布清单由谁负责？", "关于“We ship on Friday”，有哪些记录？", "“plan.pdf”的主要内容是什么？"],
    es: ["¿Quién se encarga de la lista de lanzamiento?", "¿Qué sabemos sobre “We ship on Friday”?", "¿Qué dice “plan.pdf”?"],
  } as const
  for (const language of ["en", "zh", "es"] as const) {
    const t = translator(language)
    assert.deepEqual([
      questionFor(t, { kind: "memory", id: "ent_1", text: t("start.example.text"), example: true }),
      questionFor(t, { kind: "memory", id: "ent_1", text: "We ship on Friday.", example: false }),
      questionFor(t, { kind: "file", id: "ent_2", path: "/specs/plan.pdf" }),
    ], expected[language], language)
  }
  assert.equal(fileName("/a/b/c.md"), "c.md")
})

test("a file can be asked about once search has it, and its state is read until nothing more happens to it", () => {
  assert.deepEqual([undefined, "readable", "searchable", "indexed", "failed"].map((state) => searchable(state as never)), [false, false, true, true, false])
  assert.deepEqual([undefined, "readable", "searchable", "indexed", "failed"].map((state) => settled(state as never)), [false, false, false, true, true])
  const delays = Array.from({ length: 12 }, (_unused, reads) => stateDelay(reads))
  assert.deepEqual([...delays].sort((a, b) => a - b), delays, "quick at first, then slower")
})

test("the agent connected when its own key was used, whatever other keys did", async () => {
  const key = (id: string, last_used_at?: string): ApiKey => ({ id, name: id, prefix: "mb", capabilities: [], created_at: "2026-12-22T00:00:00Z", ...(last_used_at === undefined ? {} : { last_used_at }) })
  const pages: Record<string, { data: ApiKey[]; next_cursor?: string }> = {
    "": { data: [key("key_other", "2026-12-22T01:00:00Z")], next_cursor: "2" },
    2: { data: [key("key_agent")] },
  }
  const api = { listKeys: async (cursor?: string) => pages[cursor ?? ""] as never }
  assert.equal(await keyUsed(api, "key_agent"), false)
  pages["2"] = { data: [key("key_agent", "2026-12-22T02:00:00Z")] }
  assert.equal(await keyUsed(api, "key_agent"), true)
  assert.equal(await keyUsed(api, "key_gone"), false)
})

test("a key for an agent whose client is not chosen is named by the day, and still recognised as an agent's", () => {
  const now = new Date("2026-12-22T08:00:00Z")
  assert.equal(suggestKeyName(undefined, now), "Agent · 2026-12-22")
  assert.equal(suggestKeyName(undefined, now, ["Agent · 2026-12-22"]), "Agent · 2026-12-22 (2)")
})
