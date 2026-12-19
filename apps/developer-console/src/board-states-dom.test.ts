import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import { createApi, type Space } from "./api.ts"

// What the data pages say when a read fails or when the account has no Space: an error with a retry (not an empty
// Space), one failing side read that does not blank the page, and no page left on "Loading…" forever. Same
// environment as `delete-dom.test.ts`.

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/files", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLIFrameElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let resetSpaceStore: () => void = () => {}
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let pages: { DataView: ComponentType<Props>; Knowledge: ComponentType<Props>; Tasks: ComponentType<Props>; Context: ComponentType<Props> }

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-board-states-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ resetSpaceStore } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts"))
  const data = await server.ssrLoadModule("/src/pages/DataView.tsx") as { DataView: ComponentType<Props> }
  const knowledge = await server.ssrLoadModule("/src/pages/Knowledge.tsx") as { Knowledge: ComponentType<Props> }
  const tasks = await server.ssrLoadModule("/src/pages/Tasks.tsx") as { Tasks: ComponentType<Props> }
  const context = await server.ssrLoadModule("/src/pages/Context.tsx") as { Context: ComponentType<Props> }
  pages = { DataView: data.DataView, Knowledge: knowledge.Knowledge, Tasks: tasks.Tasks, Context: context.Context }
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
  resetSpaceStore()
})

function withLanguage(language: Language, node: ReactNode): ReactNode {
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  return createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, node)
}
async function mount(language: Language, component: ComponentType<Props>, props: Props): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(withLanguage(language, createElement(component, props))) })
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
function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)
  assert.ok(found, `no button "${label}"`)
  return found as unknown as HTMLButtonElement
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => { target.click() })
}
const text = (host: HTMLElement): string => host.textContent ?? ""

const SPACE: Space = { id: "spc_1", name: "Docs", is_default: true, access_role: "owner", created_at: "2026-11-01T00:00:00Z" }
const STAMP = "2026-11-17T08:00:00Z"
const FILE = { id: "ent_a", space_id: SPACE.id, title: "a.md", created_at: STAMP, updated_at: STAMP, file: { path: "/a.md", size: 1200, media_type: "text/markdown" }, knowledge: { state: "indexed" } }

type Options = {
  readonly spaces?: readonly Space[]
  /** Answers per route, first match wins; a number is the status of an error reply. Read once per request. */
  readonly failing?: { [route: string]: number }
  readonly spacesFailOnce?: boolean
  readonly client?: typeof createApi
}

function fakeBackend(options: Options = {}) {
  const requests: string[] = []
  const failing = { ...options.failing }
  let spacesFailed = options.spacesFailOnce !== true
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const route = `${(init?.method ?? "GET").toUpperCase()} ${url.pathname}`
    requests.push(route)
    const status = failing[route]
    if (status !== undefined) return json({ error: { code: "bad_gateway", message: "unexpected response" } }, status)
    if (route === "GET /v2/spaces") {
      if (!spacesFailed) { spacesFailed = true; return json({ error: { code: "bad_gateway", message: "unexpected response" } }, 502) }
      return json({ data: options.spaces ?? [SPACE] })
    }
    if (route === "GET /v2/api-keys" || route === "GET /v2/audit/events" || route === "GET /v2/memories") return json({ data: [] })
    if (route === "GET /v2/whoami") return json({ tenant_id: "t", principal: { id: "prn_me" }, effective_capabilities: ["knowledge:read", "knowledge:write"] })
    if (route === `GET /v2/spaces/${SPACE.id}/tree`) return json({ data: [{ path: "/a.md", name: "a.md", kind: "file", updated_at: STAMP, entry_id: "ent_a", size_bytes: 1200, media_type: "text/markdown" }] })
    if (route === "GET /v2/entries") return json({ data: [FILE] })
    if (/^GET \/v2\/entries\/[^/]+\/processing$/u.test(route)) return json({ entry_id: "ent_a", version_id: "v", status: "published", knowledge_state: "indexed" })
    return json({ error: { code: "not_found", message: route } }, 404)
  }
  return { api: (options.client ?? createApi)("https://api.test", fetchImpl), requests, failing }
}

test("one failing audit or key read does not stop the Files page from reading the files", async () => {
  const { api } = fakeBackend({ failing: { "GET /v2/audit/events": 500, "GET /v2/api-keys": 429 } })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("files table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  assert.equal(host.querySelector('[role="alert"]'), null)
})

test("a failed key or audit read is said, not drawn as no keys and no activity", async () => {
  const { api } = fakeBackend({ failing: { "GET /v2/api-keys": 500 } })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("files table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  assert.match(text(host), /Keys and recent activity could not be read/u)
  const healthy = fakeBackend()
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  resetSpaceStore()
  const again = await mount("en", pages.DataView, { api: healthy.api, lens: "files" })
  await until("files table", () => again.querySelector('input[aria-label="Select a.md"]') !== null)
  assert.doesNotMatch(text(again), /could not be read/u)
})

test("an expired session on the key read is an error, not an empty list", async () => {
  // The page tells `ApiError` apart with `instanceof`, so the client has to come from the same module graph as the page.
  const { createApi: pageApi } = await server.ssrLoadModule("/src/api.ts") as { createApi: typeof createApi }
  const { api } = fakeBackend({ failing: { "GET /v2/api-keys": 401 }, client: pageApi })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("error", () => host.querySelector('[role="alert"]') !== null)
})

test("a failed read of the files says so with a Retry button instead of drawing an empty Space", async () => {
  const { api, failing, requests } = fakeBackend({ failing: { "GET /v2/entries": 502 } })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("error", () => host.querySelector('[role="alert"]') !== null)
  assert.equal(host.querySelector(".lens-empty, .get-started-empty"), null, "no empty-Space prompt beside an error")
  assert.doesNotMatch(text(host), /Upload source files/u)
  const before = requests.filter((route) => route === "GET /v2/entries").length
  delete failing["GET /v2/entries"]
  await click(button(host, "Retry"))
  await until("files table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  assert.ok(requests.filter((route) => route === "GET /v2/entries").length > before)
  assert.equal(host.querySelector('[role="alert"]'), null)
})

test("an account with no Space says so on Files, Knowledge, Tasks and Context instead of loading forever", async () => {
  for (const [name, props] of [["DataView", { lens: "files" }], ["Knowledge", {}], ["Tasks", {}], ["Context", { session: {} }]] as const) {
    const { api } = fakeBackend({ spaces: [] })
    const host = await mount("en", pages[name], { api, ...props })
    await until(`${name} no-Space note`, () => /This account has no Space/u.test(text(host)))
    assert.doesNotMatch(text(host), /Loading…/u, `${name} still says Loading`)
    assert.equal(host.querySelector(".skeleton, .tasks-skeleton, [aria-busy='true']"), null, `${name} still shows a skeleton`)
    act(() => { root?.unmount() })
    root = undefined
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
    resetSpaceStore()
  }
})

test("a failed read of the Space list gets a Retry button that reads it again", async () => {
  for (const name of ["Knowledge", "Tasks", "Context"] as const) {
    const { api, requests } = fakeBackend({ spacesFailOnce: true })
    const host = await mount("en", pages[name], { api, session: {} })
    await until(`${name} error`, () => host.querySelector('[role="alert"]') !== null)
    await click(button(host, "Retry"))
    await until(`${name} second read`, () => requests.filter((route) => route === "GET /v2/spaces").length >= 2 && host.querySelector('[role="alert"]') === null)
    act(() => { root?.unmount() })
    root = undefined
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
    resetSpaceStore()
  }
})
