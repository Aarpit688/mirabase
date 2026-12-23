import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { runInNewContext } from "node:vm"

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8")
const init = readFileSync(new URL("../public/theme-init.js", import.meta.url), "utf8")

test("the page has no inline script: the console's CSP allows script from its own files only", () => {
  const scripts = [...page.matchAll(/<script\b([^>]*)>/giu)].map((match) => match[1] ?? "")
  assert.ok(scripts.length > 0)
  for (const attributes of scripts) assert.match(attributes, /\bsrc="/iu)
})

test("the saved theme is applied by a file of its own that loads before the first paint", () => {
  const head = page.slice(0, page.indexOf("</head>"))
  assert.match(head, /<script src="\/theme-init\.js"><\/script>/u)

  function run(saved: string | null, systemLight = false) {
    const meta = { content: "#111112", setAttribute(_name: string, value: string) { meta.content = value } }
    const root = { dataset: { theme: "dark" } as Record<string, string> }
    const document = { documentElement: root, querySelector: () => meta }
    const localStorage = { getItem: (key: string) => (key === "mirabase-console-theme" ? saved : null) }
    runInNewContext(init, { document, localStorage, matchMedia: (query: string) => ({ matches: systemLight && query === "(prefers-color-scheme: light)" }) })
    return { theme: root.dataset.theme, color: meta.content }
  }
  assert.deepEqual(run("light"), { theme: "light", color: "#f4f4f1" })
  assert.deepEqual(run("dark"), { theme: "dark", color: "#111112" })
  assert.deepEqual(run(null), { theme: "dark", color: "#111112" })
  assert.deepEqual(run(null, true), { theme: "dark", color: "#111112" }, "nothing stored stays dark whatever the system says")
  assert.deepEqual(run("system", true), { theme: "light", color: "#f4f4f1" })
  assert.deepEqual(run("system", false), { theme: "dark", color: "#111112" })
  assert.doesNotThrow(() => runInNewContext(init, { document: {}, localStorage: { getItem: () => { throw new Error("blocked") } } }))
})
