// How Chinese and Spanish reach the console: English is in the first screen's script, the others are
// `locales/<language>.json`, read once when first used (`loadLanguage` in `i18n.ts`). Until a language's file is here,
// and for a key it lacks, its text is English's. Under Node every language is here from the start
// (`locales/eager.ts`), so these tests first forget one.
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { build } from "vite"

import {
  forgetLanguage, languageReady, languageSwitcher, LANGUAGES, loadLanguage, lookup, MESSAGES, translator,
  type Language, type LazyLanguage, type LocaleFile,
} from "./i18n.ts"
import { LAYER_STRINGS, layerLookup, layerTranslator } from "./layers/strings.ts"
import { OBSERVE_STRINGS, observeLookup, observeTranslator } from "./observe/strings.ts"

const onDisk = (language: LazyLanguage) => JSON.parse(readFileSync(new URL(`./locales/${language}.json`, import.meta.url), "utf8")) as LocaleFile
const ZH = onDisk("zh")
/** Puts back what a test forgot, so the tests do not depend on their order. */
const restore = async () => { for (const language of ["zh", "es"] as const) assert.equal(await loadLanguage(language), true) }

test("outside the browser every language is here from the start, and reads at once", async () => {
  assert.deepEqual(LANGUAGES.map(languageReady), [true, true, true])
  assert.equal(translator("zh")("nav.files"), ZH.i18n["nav.files"])
  assert.equal(await loadLanguage("en"), true)
  assert.equal(await loadLanguage("zh", () => { throw new Error("a language that is here is not read again") }), true)
})

test("a language whose file is not here yet reads as English, key by key, in all three tables; nothing throws, no key is shown", async () => {
  forgetLanguage("zh")
  try {
    assert.equal(languageReady("zh"), false)
    assert.equal(translator("zh")("nav.files"), translator("en")("nav.files"))
    assert.equal(translator("zh")("time.minutes", { n: 2 }), "2 minutes ago", "placeholders and plurals are filled in as English's")
    assert.equal(lookup("zh", "nav.files", "fallback"), MESSAGES.en["nav.files"])
    assert.equal(lookup("zh", "no.such.key", "fallback"), "fallback")
    assert.equal(layerTranslator("zh")("ml.tab"), LAYER_STRINGS.en["ml.tab"])
    assert.equal(layerLookup("zh", "ml.tab", "fallback"), LAYER_STRINGS.en["ml.tab"])
    assert.equal(layerLookup("zh", "no.such.key", "fallback"), "fallback")
    assert.equal(observeTranslator("zh")("logs.client.unknown"), OBSERVE_STRINGS.en["logs.client.unknown"])
    assert.equal(observeLookup("zh", "no.such.key", "fallback"), "fallback")
    assert.deepEqual(MESSAGES.zh, MESSAGES.en)
    assert.equal(translator("es")("nav.files"), onDisk("es").i18n["nav.files"], "the other language is untouched")
  } finally {
    await restore()
  }
})

test("a translator made before the file arrived uses it from then on", async () => {
  forgetLanguage("zh")
  const t = translator("zh")
  assert.equal(t("nav.files"), MESSAGES.en["nav.files"])
  assert.equal(await loadLanguage("zh"), true)
  assert.equal(t("nav.files"), ZH.i18n["nav.files"])
  assert.equal(layerTranslator("zh")("ml.tab"), ZH.layers["ml.tab"])
  assert.equal(observeTranslator("zh")("logs.client.unknown"), ZH.observe["logs.client.unknown"])
})

test("a key the file lacks reads as English; the keys it has are its own", async () => {
  forgetLanguage("zh")
  try {
    const partial: LocaleFile = { i18n: { "nav.files": "文件（部分）" }, layers: {}, observe: {} }
    assert.equal(await loadLanguage("zh", async () => partial), true)
    assert.equal(translator("zh")("nav.files"), "文件（部分）")
    assert.equal(translator("zh")("nav.memory"), MESSAGES.en["nav.memory"])
    assert.equal(lookup("zh", "nav.memory", "fallback"), MESSAGES.en["nav.memory"])
    assert.equal(layerTranslator("zh")("ml.tab"), LAYER_STRINGS.en["ml.tab"])
    assert.equal(observeTranslator("zh")("logs.client.unknown"), OBSERVE_STRINGS.en["logs.client.unknown"])
  } finally {
    forgetLanguage("zh")
    await restore()
  }
})

test("the file is read once: calls made while it is being read share the read, later calls find it here", async () => {
  forgetLanguage("es")
  let reads = 0
  let arrive: (file: LocaleFile) => void = () => undefined
  const read = (language: LazyLanguage) => {
    reads += 1
    assert.equal(language, "es")
    return new Promise<LocaleFile>((resolve) => { arrive = resolve })
  }
  const first = loadLanguage("es", read)
  const second = loadLanguage("es", read)
  assert.equal(languageReady("es"), false)
  await Promise.resolve()
  await Promise.resolve()
  arrive(onDisk("es"))
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  assert.equal(languageReady("es"), true)
  assert.equal(await loadLanguage("es", read), true)
  assert.equal(reads, 1)
})

test("a file that cannot be read, or is not a language's file, leaves English in place; the next call reads again", async () => {
  forgetLanguage("zh")
  try {
    assert.equal(await loadLanguage("zh", () => Promise.reject(new Error("offline"))), false)
    assert.equal(await loadLanguage("zh", () => { throw new Error("no such chunk") }), false)
    assert.equal(await loadLanguage("zh", async () => ({ i18n: {} }) as unknown as LocaleFile), false, "a file without its three tables")
    assert.equal(await loadLanguage("zh", async () => null as unknown as LocaleFile), false)
    assert.equal(languageReady("zh"), false)
    assert.equal(translator("zh")("nav.files"), MESSAGES.en["nav.files"])
    assert.equal(await loadLanguage("zh"), true, "a failure is not remembered")
    assert.equal(translator("zh")("nav.files"), ZH.i18n["nav.files"])
  } finally {
    await restore()
  }
})

test("the language menu's choice: at once for a language that is here, after its file for another; one press is enough", async () => {
  const shown: Language[] = []
  const arrivals = new Map<Language, (ready: boolean) => void>()
  const load = (language: Language) => new Promise<boolean>((resolve) => { arrivals.set(language, resolve) })
  const choose = languageSwitcher((language) => { shown.push(language) }, load)
  choose("en")
  choose("zh")
  assert.deepEqual(shown, ["en", "zh"], "both are here: no read, no wait")
  assert.equal(arrivals.size, 0)
  forgetLanguage("es")
  try {
    choose("es")
    assert.deepEqual(shown, ["en", "zh"], "not shown before its messages are here")
    arrivals.get("es")?.(true)
    await Promise.resolve()
    assert.deepEqual(shown, ["en", "zh", "es"])
  } finally {
    await restore()
  }
})

test("the language menu's choice: the last one wins, and a language that cannot be read changes nothing", async () => {
  const shown: Language[] = []
  const arrivals = new Map<Language, (ready: boolean) => void>()
  const load = (language: Language) => new Promise<boolean>((resolve) => { arrivals.set(language, resolve) })
  const choose = languageSwitcher((language) => { shown.push(language) }, load)
  forgetLanguage("zh")
  forgetLanguage("es")
  try {
    choose("zh")
    choose("es")
    arrivals.get("es")?.(true)
    arrivals.get("zh")?.(true)
    await Promise.resolve()
    assert.deepEqual(shown, ["es"], "Chinese arrived after Spanish was chosen and is not shown")
    choose("zh")
    choose("en")
    arrivals.get("zh")?.(true)
    await Promise.resolve()
    assert.deepEqual(shown, ["es", "en"], "English was chosen while Chinese was being read")
    choose("zh")
    arrivals.get("zh")?.(false)
    await Promise.resolve()
    assert.deepEqual(shown, ["es", "en"], "a file that cannot be read leaves the console as it is")
    const failing = languageSwitcher((language) => { shown.push(language) }, () => Promise.reject(new Error("offline")))
    failing("es")
    await Promise.resolve()
    await Promise.resolve()
    assert.deepEqual(shown, ["es", "en"])
  } finally {
    await restore()
  }
})

test("the built console: each language is one chunk of its own, outside the first screen's script, and that script names it", async () => {
  const result = await build({ root: fileURLToPath(new URL("../", import.meta.url)), mode: "selfhost", logLevel: "silent", build: { write: false } })
  type Chunk = { readonly type: string; readonly fileName: string; readonly code: string; readonly isEntry: boolean; readonly imports: readonly string[]; readonly dynamicImports: readonly string[]; readonly moduleIds: readonly string[] }
  const output = (Array.isArray(result) ? result[0] : result) as unknown as { readonly output: readonly Chunk[] }
  const chunks = output.output.filter((chunk) => chunk.type === "chunk")
  const named = new Map(chunks.map((chunk) => [chunk.fileName, chunk] as const))
  // The first screen's script: the entry and every chunk it imports statically, as `scripts/bundle-budget.mjs` counts it.
  const first = new Set<Chunk>()
  const queue = chunks.filter((chunk) => chunk.isEntry)
  assert.equal(queue.length, 1)
  for (let chunk = queue.shift(); chunk !== undefined; chunk = queue.shift()) {
    if (first.has(chunk)) continue
    first.add(chunk)
    for (const name of chunk.imports) queue.push(named.get(name) ?? assert.fail(`${chunk.fileName} imports ${name}, which is not built`))
  }
  assert.ok([...first].some((chunk) => chunk.code.includes(MESSAGES.en["brand.home"])), "English is in the first screen's script")
  assert.ok(![...first].some((chunk) => chunk.code.includes(ZH.i18n["brand.home"] ?? "")), "Chinese is not")
  for (const language of ["zh", "es"] as const) {
    const holding = chunks.filter((chunk) => chunk.moduleIds.some((id) => id.endsWith(`/src/locales/${language}.json`)))
    assert.equal(holding.length, 1, `${language}.json is in one chunk`)
    const chunk = holding[0] as Chunk
    assert.ok(!first.has(chunk), `${language}.json is not in the first screen's script`)
    assert.deepEqual(chunk.moduleIds.map((id) => id.slice(id.lastIndexOf("/") + 1)), [`${language}.json`], "and nothing else is in its chunk")
    const address = chunk.fileName.slice(chunk.fileName.lastIndexOf("/") + 1)
    const readers = [...first].filter((reader) => reader.dynamicImports.includes(chunk.fileName) && [...reader.code.matchAll(/import\(\s*["'`]\.\/([^"'`]+)["'`]/gu)].some((match) => match[1] === address))
    assert.equal(readers.length, 1, `the first screen's script reads ${address} with import()`)
    assert.ok(![...first].some((reader) => reader.code.includes(`${language}.json`)), "and names no file the build does not have")
  }
})

/** Every source file under a directory that is not a test, as paths from `src/`. */
function sources(directory: URL, prefix = ""): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return sources(new URL(`${entry.name}/`, directory), `${prefix}${entry.name}/`)
    return /\.tsx?$/u.test(entry.name) && !/\.test\.ts$/u.test(entry.name) ? [`${prefix}${entry.name}`] : []
  })
}

test("the first screen's script has no language but English: the files are imported only by locales/, statically only outside the browser", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { imports: Record<string, unknown> }
  // Vite's client build resolves with the `browser` condition; Node, the tests' module loader and the type checker do not.
  assert.deepEqual(manifest.imports["#locales"], { browser: "./src/locales/lazy.ts", default: "./src/locales/eager.ts" })
  const root = new URL("./", import.meta.url)
  const read = (path: string) => readFileSync(new URL(path, root), "utf8")
  const lazySource = read("locales/lazy.ts")
  assert.deepEqual([...lazySource.matchAll(/^import\s(?!type\b)[^(\n]*$/gmu)].map((match) => match[0]), [], "lazy.ts imports nothing but types statically")
  for (const language of LANGUAGES.filter((name) => name !== "en")) {
    assert.ok(lazySource.includes(`import("./${language}.json")`), `lazy.ts reads ${language}.json with import()`)
  }
  const code = (path: string) => read(path).replace(/^\s*(?:\/\/|\/?\*).*$/gmu, "")
  const naming = sources(root).filter((path) => /\b(?:zh|es)\.json\b/u.test(code(path)))
  assert.deepEqual(naming.sort(), ["locales/eager.ts", "locales/lazy.ts"], "the modules that name a language's file")
  const eager = sources(root).filter((path) => /\beager(?:\.ts)?["'`]/u.test(code(path)))
  assert.deepEqual(eager, [], "only `#locales` leads to eager.ts")
})
