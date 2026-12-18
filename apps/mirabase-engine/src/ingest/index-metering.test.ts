import { expect, test } from "vitest"

import { countContextTokens } from "../adapters/context-tokenizer.js"
import { meterIndexedText, type ReuseSource } from "./stage-index.js"

// What the index stage reports to index metering (`billing.recordIndexedText`): pure counting, no database. The path
// through a real index commit is `index-metering-commit.test.ts`.

const content = "First paragraph about the plan.\n\nSecond paragraph about the budget.\n\nThird paragraph about the team."
const texts = content.split("\n\n")
const indexTexts = texts.map((text) => `Plan\n${text}`)

test("nothing reused: the whole document is new text", () => {
  expect(meterIndexedText(content, texts, indexTexts, new Map())).toEqual({
    textTokens: countContextTokens(content),
    carried: { textTokens: 0, fromSameEntry: false, fromVersionIds: [] },
  })
})

test("everything reused: the whole document is carried, with where it came from", () => {
  const reusedFrom = new Map<string, ReuseSource>([
    [indexTexts[0]!, { kind: "entry" }],
    [indexTexts[1]!, { kind: "twin", versionId: "ver_b" }],
    [indexTexts[2]!, { kind: "twin", versionId: "ver_a" }],
  ])
  expect(meterIndexedText(content, texts, indexTexts, reusedFrom)).toEqual({
    textTokens: countContextTokens(content),
    carried: { textTokens: countContextTokens(content), fromSameEntry: true, fromVersionIds: ["ver_a", "ver_b"] },
  })
})

test("some chunks reused: the carried share is the reused chunks' share of the chunk tokens", () => {
  const reusedFrom = new Map<string, ReuseSource>([[indexTexts[1]!, { kind: "twin", versionId: "ver_a" }]])
  const metered = meterIndexedText(content, texts, indexTexts, reusedFrom)
  const chunkTokens = texts.map((text) => countContextTokens(text))
  const all = chunkTokens.reduce((sum, tokens) => sum + tokens, 0)
  const document = countContextTokens(content)
  expect(metered).toEqual({
    textTokens: document,
    carried: { textTokens: Math.round((document * chunkTokens[1]!) / all), fromSameEntry: false, fromVersionIds: ["ver_a"] },
  })
  expect(metered.carried.textTokens).toBeGreaterThan(0)
  expect(metered.carried.textTokens).toBeLessThan(document)
})

test("an empty document carries nothing", () => {
  expect(meterIndexedText("", [""], ["Plan\n"], new Map([["Plan\n", { kind: "entry" }]]))).toEqual({
    textTokens: 0,
    carried: { textTokens: 0, fromSameEntry: true, fromVersionIds: [] },
  })
})
