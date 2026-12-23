// The application around the pages (App.tsx), really rendered in the edition `mirabase web` serves: an old address never
// reaches a page, the Space the address names is the one that is read, and another Space is another page.
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, defaultClientConditions, defaultServerConditions, type ViteDevServer } from "vite"

const window = new Window({ url: "http://127.0.0.1:4011/", width: 1440, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLIFrameElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver", "ResizeObserver", "PopStateEvent", "dispatchEvent", "addEventListener", "removeEventListener",
  "matchMedia", "scrollTo",
] as const
for (const name of DOM_GLOBALS) {
  const value = (window as unknown as Record<string, unknown>)[name]
  Object.defineProperty(globalThis, name, { value: typeof value === "function" && !/^[A-Z]/u.test(name) ? value.bind(window) : value, configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
document.head.innerHTML = '<meta name="mirabase-api-url" content="http://127.0.0.1:4010"><meta name="mirabase-dashboard-token" content="page-token">'

const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
const WHOAMI = {
  tenant_id: "ten_local", principal: { id: "prn_root", roles: ["tenant_admin"] },
  key: { id: "key_root", prefix: "mb_root", capabilities: ["knowledge:read", "knowledge:write", "knowledge:manage"] },
  effective_capabilities: ["knowledge:read", "knowledge:write", "knowledge:manage"],
}
/** Who the page's key belongs to; `refused` makes the engine refuse the key until the page reads its state again. */
let who = "prn_root"
let refused = false
const SPACES = [
  { id: "col_first01", name: "First", is_default: true, created_at: "2026-12-01T00:00:00Z" },
  { id: "col_second1", name: "Second", created_at: "2026-12-02T00:00:00Z" },
]
/** Every request of the page, with its query. */
let requests: string[] = []
Object.defineProperty(globalThis, "fetch", {
  configurable: true, writable: true,
  value: (async (input) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.origin)
    if (url.pathname === "/api/status") { refused = false; return json({ connected: true, base_url: "http://127.0.0.1:4010", key_prefix: "mb_root", cli_version: "0.11.9" }) }
    const path = url.pathname.slice("/api/mirabase".length)
    requests.push(`${path}${url.search}`)
    if (refused) return new Response(JSON.stringify({ error: { code: "unauthorized", message: "revoked" } }), { status: 401, headers: { "content-type": "application/json" } })
    if (path === "/.well-known/mirabase") return json({ features: [] })
    if (path === "/v2/whoami") return json({ ...WHOAMI, principal: { ...WHOAMI.principal, id: who } })
    if (path === "/v2/spaces") return json({ data: SPACES })
    if (path.endsWith("/processing")) return json({ counts: { queued: 0, processing: 0, searchable: 0, ready: 0, failed: 0 }, memory: { pending: 0 }, failures: [] })
    return json({ data: [] })
  }) satisfies typeof fetch,
})

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let nav: typeof import("./nav.ts")
let root: Root | undefined

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({
    mode: "selfhost", server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true },
    cacheDir: "node_modules/.vite/test-app-dom",
    resolve: { conditions: ["mirabase-local", ...defaultClientConditions] },
    ssr: { resolve: { conditions: ["mirabase-local", ...defaultServerConditions] } },
  })
})
after(async () => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  await pause(100)
  await server.close()
  await window.happyDOM.close()
})
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<div id="root"></div>'
  localStorage.clear()
  sessionStorage.clear()
  requests = []
  who = "prn_root"
  refused = false
})

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
async function until(what: string, check: () => boolean): Promise<void> {
  for (let turn = 0; turn < 80; turn += 1) {
    if (check()) return
    await act(async () => { await pause(50) })
  }
  assert.fail(`timed out waiting for ${what}`)
}
const query = (name: string) => new URLSearchParams(location.search).get(name)
const page = () => document.querySelector("main .page") as unknown as HTMLElement
const pageTitle = () => document.querySelector("main h1")?.textContent ?? ""
/** The Spaces the records of the page were read from; the count of open proposals asks every Space. */
const spacesRead = () => new Set(requests.filter((request) => !request.includes("/proposals")).flatMap((request) => /col_(?:first01|second1)/u.exec(request)?.[0] ?? []))

/** One page load at an address; `loaded` runs after the modules are read and before anything is drawn. */
async function openAt(address: string, loaded: () => void = () => undefined): Promise<void> {
  history.replaceState(null, "", address)
  server.moduleGraph.invalidateAll()
  for (const module of ["Files", "Memory", "SourceChain"]) await server.ssrLoadModule(`/src/pages/${module}.tsx`)
  const { App } = await server.ssrLoadModule("/src/App.tsx") as { App: ComponentType }
  nav = await server.ssrLoadModule("/src/nav.ts") as typeof nav
  loaded()
  root = createRoot(document.getElementById("root") as unknown as HTMLElement)
  await act(async () => { root?.render(createElement(App)) })
  await until("the page", () => page() !== null && pageTitle() !== "")
}
const go = async (address: string) => { await act(async () => { nav.navigateTo(address); await pause(20) }) }

test("an old address is the new one before anything is drawn, and on every later move", async () => {
  let atFirst = ""
  await openAt("/files?tab=trash&space=col_first01", () => { atFirst = `${location.pathname}${location.search}` })
  assert.equal(atFirst, "/files?space=col_first01&view=trash")
  await go("/memory?filter=candidate&space=col_first01")
  await until("the new address", () => query("status") === "candidate")
  assert.equal(`${location.pathname}${location.search}`, "/memory?space=col_first01&status=candidate")
})

test("the Space of the address is the one in view: at the first read, and after a move to another", async () => {
  await openAt("/files?space=col_second1")
  await until("the first read", () => spacesRead().size > 0)
  await act(async () => { await pause(100) })
  assert.deepEqual([...spacesRead()], ["col_second1"], "nothing was read of the default Space")
  assert.equal(query("space"), "col_second1")

  requests = []
  await go("/files?space=col_first01")
  await until("the other Space", () => spacesRead().has("col_first01"))
  await act(async () => { await pause(100) })
  assert.equal(query("space"), "col_first01", "the address is not written back")
  const { spaceState } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts")
  assert.equal(spaceState().currentId, "col_first01", "the pages whose address names no Space follow")
  assert.match(document.querySelector(".x-space-button")?.textContent ?? "", /First/u)
})

test("another Space is another page: nothing typed, ticked or read in the first one is left; a filter keeps the page", async () => {
  await openAt("/files?space=col_first01")
  await until("the Space", () => /First/u.test(document.querySelector(".x-space-button")?.textContent ?? ""))
  const first = page()
  await go("/files?space=col_first01&state=failed")
  assert.ok(page() === first, "a filter of the same page")
  await go("/files?space=col_second1")
  await until("the other Space", () => /Second/u.test(document.querySelector(".x-space-button")?.textContent ?? ""))
  assert.ok(page() !== first)
})

test("another account in the same tab starts with nothing of the last one: no upload, no held decision, its own counts", async () => {
  await openAt("/files?space=col_first01")
  const uploads = await server.ssrLoadModule("/src/shell/upload-store.ts") as typeof import("./shell/upload-store.ts")
  const held = await server.ssrLoadModule("/src/shell/held.ts") as typeof import("./shell/held.ts")
  await act(async () => {
    uploads.queueUpload([new File(["text"], "notes.md")], { spaceId: "col_first01", folder: "/" })
    const [item] = uploads.uploadQueue().items
    uploads.updateUpload(item?.id ?? "", { state: "failed", error: new Error("too large") })
    held.hold({ id: "memory:mem_1", label: "Confirm", verb: "confirm", send: async () => undefined })
  })
  const readings = () => requests.filter((request) => request.startsWith("/v2/memories") && request.includes("status=candidate")).length
  // The key is replaced: the engine refuses the old one, the page reads its state again and finds another person.
  who = "prn_other"
  refused = true
  requests = []
  await go("/memory?space=col_first01")
  await until("the other account's console", () => page() !== null && requests.includes("/v2/whoami") && readings() > 0 && !refused)
  await act(async () => { await pause(100) })
  assert.deepEqual(uploads.uploadQueue().items, [])
  assert.equal(held.heldNow(), undefined)
  assert.equal(held.settledNow().size, 0)
})
