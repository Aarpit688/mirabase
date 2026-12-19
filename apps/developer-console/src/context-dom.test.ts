import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import type { Session, Space } from "./api.ts"

// The Context page's Test requests tab (pages/Playground.tsx), mounted for real against a fake engine: the request's
// Space scope follows the header's Space control, a Space list that fails to load says so with Retry
//, and the token budget field names its default instead of showing a placeholder.

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/context", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let store: typeof import("./space-store.ts")
let Playground: ComponentType<Props>
let ContextPage: ComponentType<Props>
let createApi: typeof import("./api.ts").createApi

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-context-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  store = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts")
  ;({ Playground } = await server.ssrLoadModule("/src/pages/Playground.tsx") as { Playground: ComponentType<Props> })
  ;({ Context: ContextPage } = await server.ssrLoadModule("/src/pages/Context.tsx") as { Context: ComponentType<Props> })
  ;({ createApi } = await server.ssrLoadModule("/src/api.ts") as typeof import("./api.ts"))
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  history.replaceState(null, "", "/context")
  store.resetSpaceStore()
})

async function mount(language: Language, props: Props, page: ComponentType<Props> = Playground): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  root = createRoot(host)
  await act(async () => {
    root?.render(createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, createElement(page, props)))
  })
  return host
}

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 60; i += 1) {
    if (check()) return
    await act(async () => { await pause(50) })
  }
  assert.fail(`timed out waiting for ${what}`)
}
const text = (host: Element | null): string => (host?.textContent ?? "").replace(/\s+/gu, " ")
async function type(input: HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

const SPACES: readonly Space[] = [
  { id: "spc_1", name: "Product notes", is_default: true, access_role: "owner", created_at: "2026-11-01T00:00:00Z" },
  { id: "spc_2", name: "Sandbox", is_default: false, access_role: "owner", created_at: "2026-11-02T00:00:00Z" },
  { id: "spc_3", name: "Support tickets", is_default: false, access_role: "owner", created_at: "2026-11-03T00:00:00Z" },
]
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const session: Session = {
  account_id: "acc_1", tenant_id: "tenant-acme", principal_id: "prn_owner", role: "owner", providers: ["github"],
  current_terms_version: "1", terms_accepted: true, created_at: "2026-11-01T00:00:00Z",
}

/** The ticked Space checkboxes of the scope, by label. */
function ticked(host: HTMLElement): readonly string[] {
  return [...host.querySelectorAll(".pg-spaces label.check")]
    .filter((label) => (label.querySelector("input") as unknown as HTMLInputElement | null)?.checked === true)
    .map((label) => text(label).trim())
}

test("Test requests: the Space scope follows the header's Space control, and the request names that Space only", async () => {
  const api = createApi("https://api.test", async (input) => {
    const url = new URL(String(input))
    if (url.pathname === "/v2/spaces") return json({ data: SPACES })
    return json({ data: [] })
  })
  const host = await mount("en", { api, session })
  await until("scope", () => ticked(host).length > 0)
  assert.deepEqual(ticked(host), ["Product notes"])
  await act(async () => { store.setCurrentSpace("spc_2") })
  await until("followed", () => ticked(host).join() === "Sandbox")
  assert.deepEqual(ticked(host), ["Sandbox"])
  await type(host.querySelector("textarea.pg-query") as unknown as HTMLTextAreaElement, "What changed?")
  const code = text(host.querySelector(".pg-code, pre"))
  assert.match(code, /spc_2/u)
  assert.doesNotMatch(code, /spc_1|spc_3/u)
})

test("Test requests: a Space list that fails to load says so with Retry, and the token budget names its default", async () => {
  let fail = true
  const api = createApi("https://api.test", async (input) => {
    const url = new URL(String(input))
    if (url.pathname === "/v2/spaces") return fail ? json({ error: { code: "service_unavailable", message: "down" } }, 503) : json({ data: SPACES })
    return json({ data: [] })
  })
  const host = await mount("en", { api, session })
  await until("error", () => host.querySelector(".pg-scope-error") !== null)
  const retry = [...host.querySelectorAll(".pg-scope button")].find((item) => item.textContent === "Retry")
  assert.ok(retry, "a Retry button under Spaces")
  assert.equal(host.querySelector('.pg-scope[aria-busy="true"]'), null, "no skeleton once the read has failed")
  fail = false
  await act(async () => { (retry as unknown as HTMLButtonElement).click() })
  await until("spaces", () => host.querySelector(".pg-spaces") !== null || ticked(host).length > 0)
  assert.equal(host.querySelector(".pg-scope-error"), null)
  // Context mode: the budget field's label gives the default; the field holds no grey "4000".
  const context = host.querySelector('input[name="pg-mode"][value="context"]') as unknown as HTMLInputElement | null
  assert.ok(context)
  await act(async () => { context.click() })
  assert.match(text(host), /Token budget \(default 4,000\)/u)
  assert.equal(host.querySelector('input[placeholder="4000"]'), null)
})

test("the Context page says a failed Space list once, with one Retry; the Test requests scope only names it (ctx-dup-error)", async () => {
  history.replaceState(null, "", "/context")
  const api = createApi("https://api.test", async (input) => {
    const url = new URL(String(input))
    if (url.pathname === "/v2/spaces") return json({ error: { code: "service_unavailable", message: "down" } }, 503)
    return json({ data: [] })
  })
  const host = await mount("en", { api, session }, ContextPage)
  await until("error", () => host.querySelector(".pg-scope-error") !== null)
  const retries = [...host.querySelectorAll("button")].filter((item) => item.textContent?.trim() === "Retry")
  assert.equal(retries.length, 1, "one Retry on the page")
  assert.equal(host.querySelectorAll(".pg-scope button").length, 0, "no Retry under Spaces")
  assert.equal(text(host.querySelector(".pg-scope-error")).trim(), "The Space list could not be loaded.")
  // The Space meta row under the title shows a dash, not a lasting loading placeholder (reg-space-meta-stuck).
  const meta = host.querySelector(".page-meta")
  assert.ok(meta, "the Space meta row")
  assert.equal(meta.querySelector(".skeleton"), null, "no skeleton once the read has failed")
  assert.equal(meta.getAttribute("aria-busy"), null)
  assert.equal(text(meta.querySelector(".page-meta-value")).trim(), "–")
})

test("the Space meta row holds a skeleton while the Space list is read, and only then (reg-space-meta-stuck)", async () => {
  history.replaceState(null, "", "/context")
  let answer: () => void = () => undefined
  const held = new Promise<void>((done) => { answer = done })
  const api = createApi("https://api.test", async (input) => {
    const url = new URL(String(input))
    if (url.pathname === "/v2/spaces") { await held; return json({ data: SPACES.slice(0, 1) }) }
    return json({ data: [] })
  })
  const host = await mount("en", { api, session }, ContextPage)
  const meta = () => host.querySelector(".page-meta")
  assert.ok(meta()?.querySelector(".skeleton"), "a skeleton while the list is read")
  assert.equal(meta()?.getAttribute("aria-busy"), "true")
  await act(async () => { answer() })
  await until("space", () => meta()?.querySelector(".page-meta-value")?.textContent === "Product notes")
  assert.equal(meta()?.querySelector(".skeleton"), null)
  assert.equal(meta()?.getAttribute("aria-busy"), null)
})
