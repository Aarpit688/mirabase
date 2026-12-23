import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import type { ComponentType } from "react"

import { click, control, fileOf, has, json, startKit, text, until, type Kit, type Props } from "./pages/files/test-kit.ts"

// The Content tab by itself: each kind of file drawn from what the engine serves (Markdown rendered, a delimited file
// as a table, a version before the current one, the changes between two versions) and what it says when a read fails.

let kit: Kit
let ContentTab: ComponentType<Props>

before(async () => {
  kit = await startKit("file-preview-dom")
  ;({ ContentTab } = await kit.load<{ ContentTab: ComponentType<Props> }>("/src/pages/files/ContentTab.tsx"))
})
after(async () => { await kit.close() })
beforeEach(() => { kit.reset() })

const MD = fileOf("ent_a", "/specs/a.md")
const CSV = fileOf("ent_c", "/data/plans.csv")
const VERSIONS = [
  { id: "ver_3", n: 3, at: "2026-12-20T10:00:00.000Z", current: true as const },
  { id: "ver_2", n: 2, at: "2026-12-10T10:00:00.000Z" },
  { id: "ver_1", n: 1, at: "2026-12-01T10:00:00.000Z" },
]
const raw = (body: string, type: string) => () => new Response(body, { status: 200, headers: { "content-type": type } })

function props(api: unknown, entry: unknown, change: Props = {}): Props {
  return {
    api, entry, versions: VERSIONS, version: undefined, diff: false, onVersion: () => undefined, onDiff: () => undefined, at: undefined,
    mapped: false, embeds: true, download: undefined, keep: new URLSearchParams(), onRefused: () => undefined, ...change,
  }
}

test("Markdown is rendered: a heading is a heading, a script is text", async () => {
  const { api } = kit.engine({ routes: { "GET /v2/entries/ent_a/content": raw("# Pricing\n\nPro costs **29 USD**.\n\n<script>window.hacked = true</script>\n", "text/markdown") } })
  const host = await kit.mount("en", ContentTab, props(api, MD))
  await until("the text", () => /Pro costs 29 USD\./u.test(text(host)))
  assert.equal(text(host.querySelector("h1, h2, h3") as unknown as HTMLElement), "Pricing")
  assert.equal(text(host.querySelector("strong") as unknown as HTMLElement), "29 USD")
  assert.equal(host.querySelector("script"), null)
  assert.equal((globalThis as { hacked?: boolean }).hacked, undefined)
})

test("a delimited file is a table with its header and rows", async () => {
  const { api } = kit.engine({ routes: { "GET /v2/entries/ent_c/content": raw("plan,price\nFree,0\nPro,29\n", "text/csv") } })
  const host = await kit.mount("en", ContentTab, props(api, CSV))
  await until("the table", () => host.querySelector("table") !== null)
  assert.deepEqual([...host.querySelectorAll("thead th")].map((cell) => text(cell as unknown as HTMLElement)).filter((label) => label !== ""), ["plan", "price"])
  assert.equal(host.querySelectorAll("tbody tr").length, 2)
  assert.match(text(host.querySelector("tbody") as unknown as HTMLElement), /Pro\s*29/u)
})

test("an earlier version is read by its id, and the picker names it", async () => {
  const { api, requests } = kit.engine({ routes: { "GET /v2/entries/ent_a/content": (url) => raw(url.searchParams.get("version") === "ver_2" ? "Old words.\n" : "New words.\n", "text/markdown")() } })
  const picked: (string | undefined)[] = []
  const host = await kit.mount("en", ContentTab, props(api, MD, { version: "ver_2", onVersion: (id: string | undefined) => { picked.push(id) } }))
  await until("the old text", () => /Old words\./u.test(text(host)))
  assert.ok(requests.some((request) => request.includes("version=ver_2")))
  const picker = host.querySelector(".x-f-versions button") as unknown as HTMLElement
  assert.match(text(picker), /^v2 · /u)
  // Choosing the current version clears the parameter instead of naming it.
  await click(picker)
  await until("the menu", () => document.querySelector('[role="menu"]') !== null)
  assert.deepEqual([...document.querySelectorAll('[role="menuitem"]')].map((item) => text(item as unknown as HTMLElement).replace(/ · .*$/u, "")), ["v3", "v2", "v1"])
  await click(document.querySelector('[role="menuitem"]') as unknown as Element)
  assert.deepEqual(picked, [undefined])
})

test("Changes shows what the version before became, line by line; the first version has nothing to compare", async () => {
  const { api, requests } = kit.engine({ routes: {
    "GET /v2/entries/ent_a/diff": () => json({ identical: false, unified_diff: "--- a\n+++ b\n@@ -1,2 +1,2 @@\n Pricing\n-Pro costs 24 USD.\n+Pro costs 29 USD.\n" }),
    "GET /v2/entries/ent_a/content": raw("x\n", "text/markdown"),
  } })
  const asked: boolean[] = []
  const host = await kit.mount("en", ContentTab, props(api, MD, { diff: true, onDiff: (on: boolean) => { asked.push(on) } }))
  await until("the changes", () => host.querySelector(".x-f-diff") !== null)
  assert.ok(requests.some((request) => request.includes("/diff?from=ver_2&to=ver_3")), requests.join("\n"))
  assert.equal(text(host.querySelector('[data-line="removed"]') as unknown as HTMLElement), "-Pro costs 24 USD.")
  assert.equal(text(host.querySelector('[data-line="added"]') as unknown as HTMLElement), "+Pro costs 29 USD.")
  assert.equal(control("Changes v2 → v3", host).getAttribute("aria-pressed"), "true")
  await click(control("Text", host))
  assert.deepEqual(asked, [false])

  kit.reset()
  const first = kit.engine({ routes: { "GET /v2/entries/ent_a/content": raw("x\n", "text/markdown") } })
  const second = await kit.mount("en", ContentTab, props(first.api, MD, { versions: VERSIONS.slice(2) }))
  // One version has nothing to compare and nothing to pick: neither control is drawn.
  await until("the text", () => /x/u.test(text(second.querySelector(".x-f-body") as unknown as HTMLElement)))
  assert.equal(second.querySelector(".x-f-contentbar"), null)
  assert.equal(has("Changes", second), false)
})

test("a file still being processed says so with Retry, and Retry reads again", async () => {
  let ready = false
  const { api } = kit.engine({ routes: { "GET /v2/entries/ent_a/content": () => (ready ? raw("Here now.\n", "text/markdown")() : json({ error: { code: "content_not_ready", message: "x" } }, 404)) } })
  const host = await kit.mount("en", ContentTab, props(api, MD))
  await until("the reason", () => /The text is available once processing finishes\./u.test(text(host)))
  ready = true
  await click(control("Retry", host))
  await until("the text", () => /Here now\./u.test(text(host)))
})

test("a refused read tells the inspector, and draws no error of its own", async () => {
  const { api } = kit.engine({ routes: { "GET /v2/entries/ent_a/content": { status: 403, code: "api_key_required" } } })
  let refused = 0
  const host = await kit.mount("en", ContentTab, props(api, MD, { onRefused: () => { refused += 1 } }))
  await until("the refusal", () => refused > 0)
  assert.equal(host.querySelector('[role="alert"]'), null)
  assert.doesNotMatch(text(host), /api_key_required|Retry/u)
})
