import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, defaultClientConditions, defaultServerConditions, type ViteDevServer } from "vite"

// The local edition (`edition/local.tsx`), really rendered: the console `mirabase web` serves has every page Mirabase
// Cloud has that a self-hosted engine can serve, and offers key management only to a key that may manage keys. The
// modules are loaded with the `mirabase-local` condition, as `vite build --mode selfhost` loads them, so `#edition` is
// the local one. The engine is a fake behind the page's own server: `/api/status` and `/api/mirabase/…`.

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>
type Answer = () => Response

const ENGINE = "http://127.0.0.1:4010"
const SPACE = "col_local01"

const window = new Window({ url: "http://127.0.0.1:4011/spaces", width: 1280, height: 900 })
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
// What `mirabase web` writes into the page it serves (`readLocalPage`).
document.head.innerHTML = `<meta name="mirabase-api-url" content="${ENGINE}"><meta name="mirabase-dashboard-token" content="page-token">`

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const notFound: Answer = () => json(404, { error: { code: "not_found", message: "Not Found" } })
const forbidden: Answer = () => json(403, { error: { code: "forbidden", message: "tenant_admin is required" } })

const ROOT_WHOAMI = {
  tenant_id: "ten_local", principal: { id: "prn_root", roles: ["tenant_admin"] },
  key: { id: "key_root", prefix: "mb_root", capabilities: ["knowledge:read", "knowledge:write", "knowledge:manage"] },
  effective_capabilities: ["knowledge:read", "knowledge:write", "knowledge:manage"],
}
const AGENT_WHOAMI = { ...ROOT_WHOAMI, principal: { id: "prn_agent", roles: ["agent"] } }
const SPACE_KEY_WHOAMI = { ...ROOT_WHOAMI, key: { ...ROOT_WHOAMI.key, allowed_space_ids: [SPACE] } }
const SCOPED_KEY_WHOAMI = { ...ROOT_WHOAMI, key: { ...ROOT_WHOAMI.key, metadata_scope: { project: ["alpha"] } } }
const NO_MANAGE_WHOAMI = { ...ROOT_WHOAMI, effective_capabilities: ["knowledge:read", "knowledge:write"] }

/** One self-hosted engine: the paths a default one serves, with `routes` (`GET /v2/whoami`) answered first. */
let routes: Readonly<Record<string, Answer>> = {}
let requests: string[] = []
function engine(method: string, path: string): Response {
  const route = `${method} ${path}`
  const own = routes[route]
  if (own !== undefined) return own()
  if (route === "GET /.well-known/mirabase") return json(200, { features: [] })
  if (route === "GET /v2/whoami") return json(200, ROOT_WHOAMI)
  if (route === "GET /v2/spaces") return json(200, { data: [{ id: SPACE, name: "Default", is_default: true, created_at: "2026-12-01T00:00:00Z" }] })
  if (route === `GET /v2/spaces/${SPACE}/processing`) {
    return json(200, { space_id: SPACE, counts: { queued: 0, processing: 0, searchable: 0, ready: 0, failed: 0 }, memory: { pending: 0 }, failures: [] })
  }
  if (route === "GET /v2/usage") {
    return json(200, {
      data: [{ space_id: SPACE, metric: "writes", window_start: "2026-12-01T00:00:00Z", used: 3, limit: 0 }],
      tenant_totals: [
        { metric: "writes", window_start: "2026-12-01T00:00:00Z", used: 3, limit: 0 },
        { metric: "storage_bytes", window_start: "2026-12-01T00:00:00Z", used: 2048 },
      ],
    })
  }
  if (route === "GET /v2/limits") {
    return json(200, { data: [{ name: "tenant_writes_per_month", value: 0 }, { name: "requests_per_minute_read", value: 600 }] })
  }
  if (route === "GET /v2/usage/history") {
    return json(200, { data: [{ day: "2026-12-10", requests: 41, client_errors: 1, server_errors: 0, model_calls: 7, model_errors: 0, input_tokens: 1200, output_tokens: 300, total_tokens: 1500, audio_seconds: 0, images: 0, pages: 2 }] })
  }
  if (method === "GET") return json(200, { data: [] })
  return notFound()
}

/** The server `mirabase web` runs: its own `/api/status`, and `/api/mirabase/…` forwarded to the engine. */
const pageServer: typeof fetch = async (input, init) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  const url = new URL(raw, location.origin)
  const method = (init?.method ?? "GET").toUpperCase()
  assert.equal(new Headers(init?.headers).get("X-Mirabase-Dashboard"), "page-token", `${method} ${url.pathname} carries the page's token`)
  if (url.pathname === "/api/status") return json(200, { connected: true, base_url: ENGINE, key_prefix: "mb_root", cli_version: "0.11.5" })
  assert.ok(url.pathname.startsWith("/api/mirabase/"), `the page only talks to its own server: ${raw}`)
  const path = url.pathname.slice("/api/mirabase".length)
  requests.push(`${method} ${path}`)
  return engine(method, path)
}
Object.defineProperty(globalThis, "fetch", { value: pageServer, configurable: true, writable: true })

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot

/** The modules of one page load. Loaded again for a test that needs another engine at boot (the feature list is read once per load). */
type Loaded = {
  readonly i18n: I18n
  readonly edition: import("./edition/types.ts").Edition
  readonly App: ComponentType
  readonly Usage: ComponentType<Props>
  readonly Knowledge: ComponentType<Props>
  readonly Keys: ComponentType<Props>
  readonly Quickstart: ComponentType<Props>
  readonly createApi: typeof import("./api.ts").createApi
  readonly resetSpaceStore: () => void
}
async function load(): Promise<Loaded> {
  server.moduleGraph.invalidateAll()
  const i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  const { edition } = await server.ssrLoadModule("/src/edition/local.tsx") as { edition: Loaded["edition"] }
  const { resetSpaceStore } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts")
  const { createApi } = await server.ssrLoadModule("/src/api.ts") as typeof import("./api.ts")
  // The Overview draws the graph; its layout module is loaded on demand. Load it now so no import is left running.
  await server.ssrLoadModule("/src/graph-layout.ts")
  const { App } = await server.ssrLoadModule("/src/App.tsx") as { App: ComponentType }
  const { Usage } = await server.ssrLoadModule("/src/pages/Usage.tsx") as { Usage: ComponentType<Props> }
  const { Knowledge } = await server.ssrLoadModule("/src/pages/Knowledge.tsx") as { Knowledge: ComponentType<Props> }
  const { Keys } = await server.ssrLoadModule("/src/pages/Keys.tsx") as { Keys: ComponentType<Props> }
  const { Quickstart } = await server.ssrLoadModule("/src/pages/Quickstart.tsx") as { Quickstart: ComponentType<Props> }
  return { i18n, edition, App, Usage, Knowledge, Keys, Quickstart, createApi, resetSpaceStore }
}

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({
    mode: "selfhost",
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true },
    cacheDir: "node_modules/.vite/test-local-pages-dom",
    resolve: { conditions: ["mirabase-local", ...defaultClientConditions] },
    ssr: { resolve: { conditions: ["mirabase-local", ...defaultServerConditions] } },
  })
})
after(async () => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  await new Promise((resolve) => setTimeout(resolve, 100))
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<div id="root"></div>'
  localStorage.clear()
  sessionStorage.clear()
  routes = {}
  requests = []
})

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    if (check()) return
    await act(async () => { await pause(50) })
  }
  assert.fail(`timed out waiting for ${what}`)
}
const textOf = (host: HTMLElement): string => (host.textContent ?? "").replace(/\s+/gu, " ")

async function render(node: ReactNode): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(node) })
  return host
}
/** One page, in a language, as the shell would draw it. */
async function mountPage(loaded: Loaded, page: ComponentType<Props>, props: Props, language: Language = "en"): Promise<HTMLElement> {
  loaded.resetSpaceStore()
  const context = loaded.i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; toggle: () => void }>
  return render(createElement(context.Provider, { value: { language, t: loaded.i18n.translator(language), toggle: () => undefined } }, createElement(page, props)))
}
/** The whole console at an address, booted against the engine as `routes` describes it. */
async function openConsole(path: string): Promise<{ readonly host: HTMLElement; readonly loaded: Loaded }> {
  history.replaceState(null, "", path)
  const loaded = await load()
  loaded.resetSpaceStore()
  const host = await render(createElement(loaded.App))
  await until("the console's sidebar", () => host.querySelector("nav a, nav button") !== null)
  return { host, loaded }
}
const navLabels = (host: HTMLElement): string[] => [...host.querySelectorAll("nav a")].map((link) => (link.textContent ?? "").trim()).filter((label) => label !== "" && !label.includes("opens in a new tab"))
const engineApi = (loaded: Loaded) => loaded.createApi(ENGINE, async (input, init) => {
  const url = new URL(String(input))
  const method = (init?.method ?? "GET").toUpperCase()
  requests.push(`${method} ${url.pathname}`)
  return engine(method, url.pathname)
})
const OWNER = { account_id: "ten_local", tenant_id: "ten_local", principal_id: "prn_root", role: "owner" }
const MEMBER = { ...OWNER, principal_id: "prn_agent", role: "member" }

test("the local edition has the shared Cloud pages, and none of the account system's", async () => {
  const { edition } = await load()
  assert.equal(edition.name, "local")
  for (const path of ["/", "/quickstart", "/files", "/knowledge", "/memory", "/context", "/tasks", "/keys", "/spaces", "/team", "/reviews", "/connections", "/usage", "/processing", "/logs"]) {
    assert.equal(edition.hasRoute(path), true, path)
  }
  for (const path of ["/billing"]) assert.equal(edition.hasRoute(path), false, path)
  assert.equal(edition.UsageBilling, undefined)
})

test("the sidebar lists the shared pages; Tasks only where the engine has task records", async () => {
  const without = await openConsole("/spaces")
  assert.deepEqual(navLabels(without.host), ["Overview", "Quickstart", "Files", "Knowledge", "Memory", "Context", "API keys", "Spaces", "Members", "Reviews", "Usage", "Connected agents", "Request logs", "Processing"])
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<div id="root"></div>'
  localStorage.clear()

  routes = { "GET /.well-known/mirabase": () => json(200, { features: ["experience"] }) }
  const withTasks = await openConsole("/spaces")
  await until("Tasks in the sidebar", () => navLabels(withTasks.host).includes("Tasks"))
  const labels = navLabels(withTasks.host)
  assert.equal(labels.indexOf("Tasks"), labels.indexOf("Context") + 1)
  for (const cloudOnly of ["Team", "Billing"]) assert.ok(!labels.includes(cloudOnly), cloudOnly)
})

test("the sidebar's account block names the engine's version and the CLI's, read from /health and /api/status", async () => {
  routes = { "GET /health": () => json(200, { ok: true, service: { name: "mirabase-service", version: "0.11.4", roles: [] } }) }
  const { host } = await openConsole("/spaces")
  await until("the versions", () => /Engine 0\.11\.4/u.test(textOf(host.querySelector(".account") as HTMLElement)))
  assert.match(textOf(host.querySelector(".account") as HTMLElement), /Engine 0\.11\.4 · CLI 0\.11\.5/u)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<div id="root"></div>'

  // An engine that does not answer /health with a version: only the CLI's, and the page is not disturbed.
  routes = { "GET /health": () => json(503, { error: { code: "unavailable", message: "down" } }) }
  const quiet = await openConsole("/spaces")
  await until("the CLI's version", () => /CLI 0\.11\.5/u.test(textOf(quiet.host.querySelector(".account") as HTMLElement)))
  assert.doesNotMatch(textOf(quiet.host.querySelector(".account") as HTMLElement), /Engine/u)
})

test("each shared page opens from its address", async () => {
  routes = { "GET /.well-known/mirabase": () => json(200, { features: ["experience"] }) }
  const titles: Readonly<Record<string, RegExp>> = { "/quickstart": /Quickstart/u, "/knowledge": /Knowledge/u, "/usage": /Usage/u, "/tasks": /Tasks/u }
  for (const [path, title] of Object.entries(titles)) {
    if (root !== undefined) act(() => { root?.unmount() })
    document.body.innerHTML = '<div id="root"></div>'
    const { host } = await openConsole(path)
    await until(`${path} to draw its title`, () => title.test(host.querySelector("main h1")?.textContent ?? ""))
    assert.equal(location.pathname, path)
  }
})

test("switching request logs with the trace open clears the previous trace error", async () => {
  const created_at = "2026-12-01T00:00:00Z"
  const log = {
    created_at, method: "POST", route: "POST /v2/retrieval/search", status: 200,
    auth: "api_key", duration_ms: 10, principal_id: "prn_root", client: "node",
  }
  routes = {
    "GET /v2/request-logs": () => json(200, { data: [
      { ...log, id: "first", request_id: "req_1", trace_id: "trc_gone" },
      { ...log, id: "second", request_id: "req_2", trace_id: "trc_found" },
    ], retention_days: 14 }),
    "GET /v2/retrieval/traces/trc_gone": notFound,
    "GET /v2/retrieval/traces/trc_found": () => json(200, {
      id: "trc_found", kind: "search", created_at, query: "Library hours", citations: [], summary: {},
    }),
  }
  const { host } = await openConsole("/logs")
  await until("both requests", () => host.querySelectorAll("[data-log]").length === 2)
  const click = async (selector: string) => {
    const button = host.querySelector<HTMLButtonElement>(selector)
    assert.ok(button, selector)
    await act(async () => { button.click() })
  }
  await click('[data-log="first"]')
  await click('[role="dialog"] button[aria-expanded="false"]')
  assert.ok(host.querySelector('[role="dialog"] [role="alert"]'))
  await click('[data-log="second"]')
  assert.ok(requests.includes("GET /v2/retrieval/traces/trc_found"))
  assert.match(host.querySelector('[role="dialog"]')?.textContent ?? "", /Library hours/u)
  assert.equal(host.querySelector('[role="dialog"] [role="alert"]'), null)
})

test("Usage: limits, usage and 30 days of history from the engine; no plan, no billing section, an unenforced quota reads No limit", async () => {
  const loaded = await load()
  const host = await mountPage(loaded, loaded.Usage, { api: engineApi(loaded), manages: true })
  await until("the history table", () => host.querySelector("#usage-history") !== null && host.querySelector("table") !== null && !host.querySelector("[hidden]"))
  const text = textOf(host)
  // Nothing asked of the account system, and no error for its absence.
  assert.ok(!requests.some((request) => /\/v2\/(?:onboarding|billing)/u.test(request)), requests.join(", "))
  assert.equal(host.querySelector('[role="alert"]'), null)
  assert.doesNotMatch(text, /Free plan|Standard plan|Legacy plan|Prepaid|Billing|balance|Account\b/u)
  assert.match(text, /Usage/u)
  assert.match(text, /All Spaces/u)
  // Usage against limits: a quota of 0 is one the engine does not enforce.
  assert.match(text, /Writes this month3 \/ No limit/u)
  assert.match(text, /Storage2\.0 KB \/ No limit|Storage2 KB \/ No limit|Storage2\.00 KB \/ No limit/u)
  assert.equal(host.querySelector(".meter-track"), null)
  // Limits in effect.
  const limits = Object.fromEntries([...host.querySelectorAll("dl.limits > div")].map((row) => [row.querySelector("dt")?.textContent, row.querySelector("dd")?.textContent]))
  assert.deepEqual(limits, { "Writes per account, monthly": "No limit", "Read requests per minute": "600" })
  // History, with its export.
  assert.match(text, /Last 30 days/u)
  assert.match(text, /2026-12-10/u)
  assert.ok([...host.querySelectorAll("#usage-history, section")].length > 0)
  const exportButton = [...host.querySelectorAll("button")].find((button) => /export|csv/iu.test(button.textContent ?? ""))
  assert.ok(exportButton, "the CSV export is offered")
  assert.ok(requests.includes("GET /v2/usage/history"))
})

test("Usage for a key that does not administer the engine: its own figures and the limits, no history request, no All Spaces section", async () => {
  // The engine sends tenant_totals only to an administrator's key that is not narrowed.
  routes = {
    "GET /v2/usage/history": forbidden,
    "GET /v2/usage": () => json(200, { data: [{ space_id: SPACE, metric: "writes", window_start: "2026-12-01T00:00:00Z", used: 3, limit: 0 }] }),
  }
  const loaded = await load()
  const host = await mountPage(loaded, loaded.Usage, { api: engineApi(loaded), manages: false }, "zh")
  await until("the limits", () => host.querySelector("dl.limits") !== null && !host.querySelector("[hidden]"))
  assert.ok(!requests.includes("GET /v2/usage/history"))
  assert.equal(host.querySelector('[role="alert"]'), null)
  assert.match(textOf(host), /本月写入3 \/ 不限/u)
  assert.doesNotMatch(textOf(host), /全部 Space/u)
})

test("Knowledge with the layer off: one sentence names the setting and links the configuration reference", async () => {
  // The engine lists the feature and then answers 404, and the engine that does not list it: both are `off`.
  for (const features of [["knowledge_map"], []]) {
    if (root !== undefined) act(() => { root?.unmount() })
    document.body.innerHTML = '<div id="root"></div>'
    localStorage.clear()
    requests = []
    routes = {
      "GET /.well-known/mirabase": () => json(200, { features }),
      [`GET /v2/spaces/${SPACE}/knowledge`]: notFound,
    }
    const loaded = await load()
    const host = await mountPage(loaded, loaded.Knowledge, { api: engineApi(loaded) })
    await until("the note", () => host.querySelector(".kn-off-note") !== null)
    const note = host.querySelector(".kn-off-note") as unknown as HTMLElement
    assert.equal(textOf(note), "The knowledge layer is off on this engine. To turn it on, set MIRABASE_KNOWLEDGE_MAP=on in the engine's environment and restart the engine. Configuration reference")
    assert.equal(note.querySelector("code")?.textContent, "MIRABASE_KNOWLEDGE_MAP=on")
    assert.equal(note.querySelector("a")?.getAttribute("href"), "https://github.com/mirabase/mirabase/blob/main/docs/configuration.md#optional-layers")
    assert.equal(host.querySelectorAll(".kn-off-note").length, 1)
    assert.equal(requests.includes(`GET /v2/spaces/${SPACE}/knowledge`), features.length > 0)
    assert.doesNotMatch(textOf(host), /console session|sign in|account/iu)
  }
})

test("Quickstart: the key flow with the engine's own address, and nothing about sign-in or accounts", async () => {
  const loaded = await load()
  const host = await mountPage(loaded, loaded.Quickstart, { api: engineApi(loaded), session: OWNER })
  await until("the steps", () => host.querySelectorAll("ol.steps > li").length === 5 && !host.querySelector("div[hidden]"))
  const text = textOf(host)
  assert.ok([...host.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Create key"), "step 1 offers a key")
  assert.match(text, /http:\/\/127\.0\.0\.1:4010/u)
  assert.doesNotMatch(text, /api\.mirabase\.io/u)
  assert.doesNotMatch(text, /sign[ -]?in|signed in|log ?in|account|OAuth/iu)
  // The agent panel is the local one: a key for one agent and one Space.
  assert.ok(host.querySelector("form.agent-connect"), "the agent form")
  // Next leads to the developer docs' own pages under /developers. mirabase.io answers every /docs address with a
  // redirect to the docs home, so a /docs/<page> link would lose the page. The second link is the self-hosting page,
  // not the authentication page, which is about console sign-in and accounts.
  const links = [...host.querySelectorAll("section[aria-labelledby='quickstart-next'] a")]
  assert.deepEqual(links.map((link) => link.getAttribute("href")), ["https://mirabase.io/developers/quickstart", "https://mirabase.io/developers/self-hosting", "https://mirabase.io/developers/api"])
  assert.equal(links[1]?.textContent, "Run and configure the engine")
})

test("the role comes from the key: an administrator's un-narrowed key is the Owner", async () => {
  const { host } = await openConsole("/keys")
  await until("the Keys page", () => /API keys/u.test(host.querySelector("main h1")?.textContent ?? ""))
  assert.ok([...host.querySelectorAll("main button")].some((button) => button.textContent?.trim() === "New key"), "New key")
  assert.ok(host.querySelector("main form.agent-connect"), "the agent form on the Keys page")
  assert.ok(navLabels(host).includes("API keys"))
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<div id="root"></div>'
  const overview = await openConsole("/")
  await until("the agent form on the Overview", () => overview.host.querySelector("main form.agent-connect") !== null)
})

test("an agent's key, a key limited to Spaces or a metadata scope, and a key without knowledge:manage are Members: no key management, no agent form", async () => {
  for (const [name, whoami] of [["agent", AGENT_WHOAMI], ["allowed_space_ids", SPACE_KEY_WHOAMI], ["metadata_scope", SCOPED_KEY_WHOAMI], ["no knowledge:manage", NO_MANAGE_WHOAMI]] as const) {
    for (const path of ["/", "/keys", "/quickstart", "/logs"]) {
      if (root !== undefined) act(() => { root?.unmount() })
      root = undefined
      document.body.innerHTML = '<div id="root"></div>'
      localStorage.clear()
      requests = []
      routes = { "GET /v2/whoami": () => json(200, whoami), "GET /v2/api-keys": forbidden, "GET /v2/request-logs": forbidden, "GET /v2/audit/events": forbidden }
      const { host } = await openConsole(path)
      // The pages an administrator's key has are not listed, and their addresses open the Overview.
      const labels = navLabels(host)
      for (const hidden of ["Quickstart", "API keys", "Request logs"]) assert.ok(!labels.includes(hidden), `${name}: ${hidden}`)
      for (const kept of ["Overview", "Files", "Knowledge", "Memory", "Context", "Spaces", "Usage", "Processing"]) assert.ok(labels.includes(kept), `${name}: ${kept}`)
      await until(`${name} ${path}: the Overview's note`, () => /require an administrator key/u.test(textOf(host)))
      assert.equal(host.querySelector("form.agent-connect"), null, `${name} ${path}: no agent form`)
      assert.ok(![...host.querySelectorAll("button")].some((button) => /^(?:New key|Create key|Issue key)$/u.test(button.textContent?.trim() ?? "")), `${name} ${path}: no key button`)
      assert.doesNotMatch(textOf(host), /Owner|Admin\b|Member|team/u)
      // The request logs, an administrator's, are not asked for.
      assert.ok(!requests.includes("GET /v2/request-logs"), `${name} ${path}: ${requests.join(", ")}`)
    }
  }
})

test("the Keys page itself offers nothing to a Member, and says which key to start with", async () => {
  routes = { "GET /v2/api-keys": forbidden }
  const loaded = await load()
  const host = await mountPage(loaded, loaded.Keys, { api: engineApi(loaded), session: MEMBER })
  await act(async () => { await pause(50) })
  assert.equal(host.querySelectorAll("button").length, 0)
  assert.equal(host.querySelector("form"), null)
  assert.equal(textOf(host), "API keysThis key cannot manage API keys. Start mirabase web with an administrator key that has knowledge:manage and is not limited to Spaces or metadata.")
  assert.ok(!requests.includes("GET /v2/api-keys"))
  const zh = await (async () => {
    act(() => { root?.unmount() })
    document.body.innerHTML = '<div id="root"></div>'
    return mountPage(loaded, loaded.Keys, { api: engineApi(loaded), session: MEMBER }, "zh")
  })()
  assert.match(textOf(zh), /当前 Key 无权管理 API Key。/u)
})
