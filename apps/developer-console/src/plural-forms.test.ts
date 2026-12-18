// Plural forms: every English string that puts a count before a noun uses `{n|one|other}`, so a count of 1 reads
// "1 file", never "1 files". The test renders every key of the three message tables with each placeholder set to 1
// and fails on "1 <plural noun>". Chinese has no plural and is not checked.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import { translator, type MessageKey } from "./i18n.ts"
import { LAYER_STRINGS, layerTranslator, type LayerKey } from "./layers/strings.ts"
import { OBSERVE_STRINGS, observeTranslator, type ObserveKey } from "./observe/strings.ts"

const source = readFileSync(new URL("./i18n.ts", import.meta.url), "utf8")
const entry = /^ {2}"([^"]+)": "((?:[^"\\]|\\.)*)",?$/gmu
const from = source.indexOf("const en = {")
const enMain = new Map([...source.slice(from, source.indexOf("} as const", from)).matchAll(entry)].map((match) => [match[1] ?? "", match[2] ?? ""]))

/** Plural nouns the console counts. A first word ending in "s" right after "1 " is caught as well (see below). */
const PLURAL_NOUNS = new Set([
  "agents", "attempts", "changes", "characters", "charges", "columns", "connections", "conversations", "days", "edits",
  "entities", "entries", "facts", "files", "folders", "gaps", "hours", "invitations", "items", "keys", "links",
  "members", "memberships", "memories", "minutes", "months", "pages", "passages", "people", "proposals", "quotes",
  "records", "requests", "results", "rows", "seconds", "sheets", "sources", "Spaces", "speakers", "tasks", "times",
  "tokens", "topics", "traces", "versions", "windows", "words",
])
/** Words that end the noun phrase after the count. */
const STOP = new Set(["a", "an", "and", "are", "at", "by", "for", "from", "in", "is", "of", "on", "or", "per", "that", "the", "to", "was", "were", "with"])
/** First words after "1 " that end in "s" but are not plural nouns. */
const NOT_PLURAL = new Set(["is", "was", "has", "s"])

function pluralAfterOne(text: string): string | undefined {
  for (const match of text.matchAll(/(?<![\w.,])1 ([^.,;:()·/]*)/gu)) {
    const words = (match[1] ?? "").trim().split(/\s+/u).slice(0, 4)
    for (const [index, word] of words.entries()) {
      if (STOP.has(word)) break
      if (PLURAL_NOUNS.has(word)) return `1 ${words.slice(0, index + 1).join(" ")}`
      if (index === 0 && /[a-z]s$/u.test(word) && !NOT_PLURAL.has(word)) return `1 ${word}`
    }
  }
  return undefined
}

/** Placeholders that never hold a count; they get a word so that "1" stands only where a count goes. */
const NOT_COUNTS = new Set([
  "access", "at", "capability", "code", "date", "datetime", "day", "email", "error", "eta", "etaSentence", "folder",
  "key", "keyword", "kind", "mode", "month", "name", "names", "page", "path", "person", "plan", "prefix", "price",
  "purpose", "q", "question", "reason", "role", "scope", "size", "source", "space", "status", "tags", "team", "text",
  "time", "unit", "url", "version", "who", "word",
])

function placeholdersOf(text: string): Record<string, string> {
  return Object.fromEntries([...text.matchAll(/\{(\w+)(?:\}|\|)/gu)].map((match) => [match[1] ?? "", NOT_COUNTS.has(match[1] ?? "") ? "Ada" : "1"]))
}

const tables: readonly { readonly name: string; readonly values: ReadonlyMap<string, string>; readonly render: (key: string, values: Record<string, string>) => string }[] = [
  { name: "i18n.ts", values: enMain, render: (key, values) => translator("en")(key as MessageKey, values) },
  { name: "observe/strings.ts", values: new Map(Object.entries(OBSERVE_STRINGS.en)), render: (key, values) => observeTranslator("en")(key as ObserveKey, values) },
  { name: "layers/strings.ts", values: new Map(Object.entries(LAYER_STRINGS.en)), render: (key, values) => layerTranslator("en")(key as LayerKey, values) },
]

test("the pluralizer picks the English word by count", () => {
  const t = translator("en")
  assert.equal(t("files.total", { n: 1, size: "4 KiB" }), "1 file · 4 KiB")
  assert.equal(t("files.total", { n: 2, size: "4 KiB" }), "2 files · 4 KiB")
  assert.equal(t("process.settled", { x: 1, n: 3 }), "1 of 3 files is searchable.")
  assert.equal(observeTranslator("en")("logs.shown", { n: 1 }), "1 request shown")
  assert.equal(observeTranslator("en")("logs.shown", { n: 12 }), "12 requests shown")
  assert.equal(layerTranslator("en")("kr.count", { n: 1, total: 4 }), "The 1 fact with the most sources, of 4")
})

test("the plural check itself catches '1 <plural noun>'", () => {
  assert.equal(pluralAfterOne("1 files · 4 KiB"), "1 files")
  assert.equal(pluralAfterOne("Show all 1 agents in the table"), "1 agents")
  assert.equal(pluralAfterOne("1 API keys were revoked"), "1 API keys")
  assert.equal(pluralAfterOne("1 found in all files"), undefined)
  assert.equal(pluralAfterOne("1 file · 4 KiB"), undefined)
})

for (const { name, values, render } of tables) {
  test(`${name}: every English count reads in the singular for 1`, () => {
    const wrong: string[] = []
    for (const [key, raw] of values) {
      if (!raw.includes("{")) continue
      const text = render(key, placeholdersOf(raw))
      assert.doesNotMatch(text, /\{\w+\|/u, `${key} left a plural form unrendered: ${text}`)
      const hit = pluralAfterOne(text)
      if (hit) wrong.push(`${key}: "${hit}" in "${text}"`)
    }
    assert.deepEqual(wrong, [])
  })
}
