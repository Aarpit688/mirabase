import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, useEffect, type ComponentType, type Context, type ReactNode } from "react"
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
/** How often the page asked its server for `/api/status` (the console's boot). */
let statusReads = 0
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
  if (url.pathname === "/api/status") {
    statusReads += 1
    return json(200, { connected: true, base_url: ENGINE, key_prefix: "mb_root", cli_version: "0.11.5" })
  }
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
const LAZY_MODULES = [
  "Home", "Files", "Memory", "Keys", "Knowledge", "Logs", "Reviews", "Context", "Quickstart", "Spaces", "Usage", "SourceChain",
  "ConnectedAgents", "LocalAgentConnect", "Members", "Processing",
].map((page) => `/src/pages/${page}.tsx`)

async function load(): Promise<Loaded> {
  server.moduleGraph.invalidateAll()
  const i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  const { edition } = await server.ssrLoadModule("/src/edition/local.tsx") as { edition: Loaded["edition"] }
  const { resetSpaceStore } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts")
  const { createApi } = await server.ssrLoadModule("/src/api.ts") as typeof import("./api.ts")
  // The Overview draws the graph; its layout module is loaded on demand. Load it now so no import is left running.
  await server.ssrLoadModule("/src/graph-layout.ts")
  // The console reads its pages and the Source chain drawer when first drawn (React.lazy): transformed here once, so a
  // test waits for the page, not for the dev server to compile it.
  for (const page of LAZY_MODULES) await server.ssrLoadModule(page)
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
  statusReads = 0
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
  const context = loaded.i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  return render(createElement(context.Provider, { value: { language, t: loaded.i18n.translator(language), setLanguage: () => undefined } }, createElement(page, props)))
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
  for (const path of ["/", "/quickstart", "/files", "/knowledge", "/memory", "/context", "/keys", "/spaces", "/team", "/reviews", "/connections", "/usage", "/processing", "/logs"]) {
    assert.equal(edition.hasRoute(path), true, path)
  }
  for (const path of ["/billing"]) assert.equal(edition.hasRoute(path), false, path)
  assert.equal(edition.UsageBilling, undefined)
})

test("the sidebar lists the shared pages; task records are a folder of Files, not a page", async () => {
  const without = await openConsole("/spaces")
  assert.deepEqual(navLabels(without.host), ["Home", "Files", "Knowledge", "Memory", "Context", "Quickstart", "Connected agents", "API keys", "Request logs", "Processing", "Reviews", "Spaces", "Members", "Usage"])
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<div id="root"></div>'
  localStorage.clear()

  // An engine with task records lists no page for them: the old address opens Files on their folder.
  routes = { "GET /.well-known/mirabase": () => json(200, { features: ["experience"] }) }
  const withTasks = await openConsole("/tasks")
  await until("Files on the task folder", () => location.pathname === "/files" && /Files/u.test(withTasks.host.querySelector("main h1")?.textContent ?? ""))
  const params = new URLSearchParams(location.search)
  assert.equal(params.get("path"), "/.mirabase/tasks/")
  assert.equal(params.get("view"), "flat")
  const labels = navLabels(withTasks.host)
  for (const gone of ["Tasks", "Team", "Billing"]) assert.ok(!labels.includes(gone), gone)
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
  const titles: Readonly<Record<string, RegExp>> = { "/": /Home/u, "/files": /Files/u, "/quickstart": /Quickstart/u, "/knowledge": /Knowledge/u, "/memory": /Memory/u, "/usage": /Usage/u }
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
  // The trace button, not the "Technical details" disclosure that also has aria-expanded.
  const traceButton = [...host.querySelectorAll<HTMLButtonElement>(".logs-detail button[aria-expanded]")].find((button) => button.textContent === "View trace")
  assert.ok(traceButton, "View trace button")
  await act(async () => { traceButton.click() })
  assert.ok(host.querySelector('.logs-detail [role="alert"]'))
  await click('[data-log="second"]')
  assert.ok(requests.includes("GET /v2/retrieval/traces/trc_found"))
  assert.match(host.querySelector('.logs-detail')?.textContent ?? "", /Library hours/u)
  assert.equal(host.querySelector('.logs-detail [role="alert"]'), null)
})

test("Usage: limits, usage and 30 days of history from the engine; no plan, no billing section, an unenforced quota reads No limit", async () => {
  const loaded = await load()
  const host = await mountPage(loaded, loaded.Usage, { api: engineApi(loaded), manages: true })
  // The "?" keeps its text in a hidden region: that is not a part of the page still waiting.
  await until("the history table", () => host.querySelector("#usage-history") !== null && host.querySelector("table") !== null && !host.querySelector("[hidden]:not(.lx-disclosure-body)"))
  const text = textOf(host)
  // Nothing asked of the account system, and no error for its absence.
  assert.ok(!requests.some((request) => /\/v2\/(?:onboarding|billing)/u.test(request)), requests.join(", "))
  assert.equal(host.querySelector('[role="alert"]'), null)
  assert.doesNotMatch(text, /Free plan|Standard plan|Legacy plan|Prepaid|Billing|balance|Account\b/u)
  assert.match(text, /Usage/u)
  assert.match(text, /All Spaces/u)
  // Usage against limits: a quota of 0 is one the engine does not enforce.
  assert.match(text, /Writes this month3(?! \/)/u)
  assert.match(text, /Storage2\.0 KiB(?! \/)/u)
  assert.equal(host.querySelector(".meter-track"), null)
  // Limits in effect.
  const limits = Object.fromEntries([...host.querySelectorAll("dl.limits > div")].map((row) => [row.querySelector("dt")?.textContent, row.querySelector("dd")?.textContent]))
  assert.deepEqual(limits, { "Writes per account, monthly": "No limit", "Read requests per minute": "600" })
  // History, with its export.
  assert.match(text, /Last 30 days/u)
  // Days read as dates (UTC), the ISO day in the tooltip; the table ends with a total row.
  assert.ok(host.querySelector('td[title="2026-12-10"]'), "the day row")
  assert.match(text, /Dec 10/u)
  assert.match(text, /Total/u)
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
  assert.match(textOf(host), /本月写入3(?! \/)/u)
  assert.doesNotMatch(textOf(host), /全部 Space/u)
})

test("Knowledge with the layer off: one state names the setting and links the configuration reference", async () => {
  // The engine that lists the feature and the one that does not: the page goes by the list it is given.
  for (const features of [["memory_profile"], []]) {
    if (root !== undefined) act(() => { root?.unmount() })
    document.body.innerHTML = '<div id="root"></div>'
    localStorage.clear()
    requests = []
    routes = { "GET /.well-known/mirabase": () => json(200, { features }), [`GET /v2/spaces/${SPACE}/knowledge`]: notFound }
    const loaded = await load()
    const host = await mountPage(loaded, loaded.Knowledge, { api: engineApi(loaded), session: OWNER, space: { id: SPACE, name: "Default", is_default: true }, spaces: "ready", features: new Set(features) })
    await until("the state", () => host.querySelector(".state-block") !== null)
    const state = host.querySelector(".state-block") as unknown as HTMLElement
    assert.equal(textOf(state), "Facts are not extracted on this deployment.Set MIRABASE_KNOWLEDGE_MAP=on in the engine's environment and restart the engine. Configuration reference")
    assert.equal(state.querySelector("a")?.getAttribute("href"), "https://github.com/mirabase/mirabase/blob/main/docs/configuration.md#optional-layers")
    assert.equal(host.querySelectorAll(".state-block").length, 1)
    assert.equal(requests.includes(`GET /v2/spaces/${SPACE}/knowledge`), false, "a layer that is off is not asked for")
    assert.doesNotMatch(textOf(host), /console session|sign in|account/iu)
  }
})

test("Quickstart: the key flow with the engine's own address, and nothing about sign-in or accounts", async () => {
  const loaded = await load()
  const host = await mountPage(loaded, loaded.Quickstart, { api: engineApi(loaded), session: OWNER })
  await until("the steps", () => host.querySelectorAll("ol.steps > li").length === 4 && !host.querySelector("div[hidden]"))
  const text = textOf(host)
  assert.ok([...host.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Create API key"), "step 1 offers a key")
  assert.match(text, /http:\/\/127\.0\.0\.1:4010/u)
  assert.doesNotMatch(text, /api\.mirabase\.io/u)
  assert.doesNotMatch(text, /sign[ -]?in|signed in|log ?in|account|OAuth/iu)
  // The agent panel is the local one: the client, then a key for that agent alone (no sign-in method to choose).
  const flow = host.querySelector("section.agent-connect")
  assert.ok(flow, "the connect flow")
  // Step 4's heading already says "Connect an agent": the flow has no heading of its own, only a label.
  assert.equal(flow.querySelectorAll("h2").length, 0)
  assert.equal(flow.getAttribute("aria-label"), "Connect an agent")
  assert.equal(flow.getAttribute("aria-labelledby"), null)
  const code = [...host.querySelectorAll(".agent-connect .connect-tile")].find((tile) => /Claude Code/u.test(tile.textContent ?? "")) as unknown as HTMLElement
  await act(async () => { code.click() })
  await until("the key form follows the client", () => host.querySelector("form.agent-connect-key") !== null)
  assert.equal(host.querySelector(".connect-methods"), null, "a self-hosted engine has keys only")
  assert.doesNotMatch(textOf(host), /OAuth|sign[ -]?in/iu)
  // The offered name is the one both editions give agent keys, so Connected agents recognises it.
  const { AGENT_KEY_NAME_PREFIX } = await server.ssrLoadModule("/src/agents-model.ts") as typeof import("./agents-model.ts")
  const offered = (host.querySelector("form.agent-connect-key input") as unknown as HTMLInputElement | null)?.value ?? ""
  assert.ok(offered.startsWith(AGENT_KEY_NAME_PREFIX), offered)
  assert.match(offered, /^Agent · claude-code · \d{4}-\d{2}-\d{2}$/u)
  // Next leads to the developer docs' own pages under /developers. mirabase.io answers every /docs address with a
  // redirect to the docs home, so a /docs/<page> link would lose the page. The second link is the self-hosting page,
  // not the authentication page, which is about console sign-in and accounts.
  const links = [...host.querySelectorAll("section[aria-labelledby='quickstart-next'] a")]
  assert.deepEqual(links.map((link) => link.getAttribute("href")), ["https://mirabase.io/developers/quickstart", "https://mirabase.io/developers/self-hosting", "https://mirabase.io/developers/api"])
  // External docs: the text, "↗" and the words a screen reader says instead of the arrow.
  assert.equal(links[1]?.textContent, "Run and configure the engine ↗ (opens in a new tab)")
})

test("Quickstart while it loads: only the placeholder shows; the steps stay out of the layout until everything is read", async () => {
  const loaded = await load()
  // The page's own `.stack` rules: a flex display would otherwise override the browser's [hidden] rule.
  const css = (await import("node:fs")).readFileSync(new URL("./styles.css", import.meta.url), "utf8")
  const rules = css.split("\n").filter((line) => line.startsWith(".stack ") || line.startsWith(".stack[hidden]"))
  assert.ok(rules.some((line) => line.startsWith(".stack[hidden]")), "styles.css hides a hidden .stack")
  const style = document.createElement("style")
  style.textContent = rules.join("\n")
  document.head.appendChild(style)
  let release: () => void = () => undefined
  const keysRead = new Promise<void>((resolve) => { release = resolve })
  const api = loaded.createApi(ENGINE, async (input, init) => {
    const url = new URL(String(input))
    const method = (init?.method ?? "GET").toUpperCase()
    if (url.pathname === "/v2/api-keys") await keysRead
    return engine(method, url.pathname)
  })
  try {
    const host = await mountPage(loaded, loaded.Quickstart, { api, session: OWNER })
    await until("the placeholder", () => host.querySelector(".page-pending") !== null)
    const steps = host.querySelector("ol.steps")?.parentElement as HTMLElement | null | undefined
    assert.ok(steps, "the steps are in the page, held back")
    assert.equal(steps.hidden, true)
    assert.equal(window.getComputedStyle(steps as never).display, "none", "the hidden steps take no room under the placeholder")
    release()
    await until("the steps", () => host.querySelector(".page-pending") === null && !steps.hidden)
    assert.equal(window.getComputedStyle(steps as never).display, "flex")
  } finally {
    release()
    style.remove()
  }
})

test("the role comes from the key: an administrator's un-narrowed key is the Owner", async () => {
  const { host } = await openConsole("/keys")
  await until("the Keys page", () => /API keys/u.test(host.querySelector("main h1")?.textContent ?? ""))
  assert.ok([...host.querySelectorAll("main button")].some((button) => button.textContent?.trim() === "New key"), "New key")
  assert.ok(host.querySelector("main section.agent-connect"), "the connect flow on the Keys page")
  assert.ok(navLabels(host).includes("API keys"))
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<div id="root"></div>'
  const home = await openConsole("/")
  await until("Get started on Home, with the step that connects an agent", () => home.host.querySelector('main [data-testid="setup"] [data-step="3"] a') !== null)
  assert.equal(home.host.querySelector('main [data-testid="setup"] [data-step="3"] a')?.getAttribute("href"), "/quickstart")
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
      // The pages an administrator's key has are not listed; their addresses stay and say the page needs an
      // administrator key. Home draws without them.
      const labels = navLabels(host)
      for (const hidden of ["Quickstart", "API keys", "Request logs"]) assert.ok(!labels.includes(hidden), `${name}: ${hidden}`)
      for (const kept of ["Home", "Files", "Knowledge", "Memory", "Context", "Spaces", "Usage", "Processing"]) assert.ok(labels.includes(kept), `${name}: ${kept}`)
      if (path === "/") await until(`${name}: Home`, () => host.querySelector('main [data-block="space"]') !== null)
      else await until(`${name} ${path}: the note`, () => /This page needs an administrator key\./u.test(textOf(host)))
      if (path === "/keys") {
        // The blocked page keeps the page's own title, in the frame's bar above the note (Help holds the docs link).
        const title = host.querySelector("main .x-pagebar h1")
        assert.equal(title?.textContent, "API keys", `${name}: title`)
        const block = host.querySelector("main .state-block")
        assert.ok(block !== null && title !== null && (title.compareDocumentPosition(block as unknown as Node) & 4) !== 0, `${name}: title above the note`)
      }
      assert.equal(host.querySelector('.agent-connect, [data-testid="setup"] a[href="/quickstart"]'), null, `${name} ${path}: no connect flow, no step that leads to one`)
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
  assert.equal(textOf(host), "API keysCreate and revoke API keys for your code and agents. Read the docs ↗ (opens in a new tab)This key cannot manage API keys. Start mirabase web with an administrator key that has the Manage Spaces capability and is not limited to Spaces or metadata.")
  assert.ok(!requests.includes("GET /v2/api-keys"))
  const zh = await (async () => {
    act(() => { root?.unmount() })
    document.body.innerHTML = '<div id="root"></div>'
    return mountPage(loaded, loaded.Keys, { api: engineApi(loaded), session: MEMBER }, "zh")
  })()
  assert.match(textOf(zh), /当前 Key 无权管理 API Key。请使用具有“管理 Space”能力/u)
  assert.doesNotMatch(textOf(zh), /knowledge:manage/u)
})

test("switching the language keeps the signed-in console: no new boot, the shell stays mounted", async () => {
  const loaded = await load()
  let mounts = 0
  const Shell = () => {
    useEffect(() => { mounts += 1 }, [])
    return createElement("p", null, "signed in")
  }
  const context = loaded.i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  const api = loaded.edition.createApi(() => () => undefined)
  const tree = (language: Language) => createElement(context.Provider, { value: { language, t: loaded.i18n.translator(language), setLanguage: () => undefined } },
    createElement(loaded.edition.Console, { api, Shell, onSessionLost: () => () => undefined }))
  const host = await render(tree("en"))
  await until("the shell", () => /signed in/u.test(host.textContent ?? ""))
  const reads = statusReads
  await act(async () => { root?.render(tree("zh")) })
  await act(async () => { await pause(50) })
  assert.equal(statusReads, reads, "no second /api/status")
  assert.equal(mounts, 1, "the shell was not drawn again")
})

test("the boot failure joins its two sentences the way each language does: a space in English, none in Chinese", async () => {
  const loaded = await load()
  routes = { "GET /v2/whoami": () => json(500, { error: { code: "internal_error", message: "boom" } }) }
  const context = loaded.i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  const api = loaded.edition.createApi(() => () => undefined)
  const Shell = () => createElement("p", null, "signed in")
  for (const language of ["en", "zh"] as const) {
    if (root !== undefined) act(() => { root?.unmount() })
    document.body.innerHTML = '<div id="root"></div>'
    const host = await render(createElement(context.Provider, { value: { language, t: loaded.i18n.translator(language), setLanguage: () => undefined } },
      createElement(loaded.edition.Console, { api, Shell, onSessionLost: () => () => undefined })))
    const lead = loaded.i18n.translator(language)("local.other.body", { url: ENGINE })
    await until(`${language}: the failure`, () => (host.textContent ?? "").includes(lead))
    const text = host.textContent ?? ""
    const next = text.slice(text.indexOf(lead) + lead.length)
    if (language === "zh") assert.match(next, /^\S/u, `zh: ${text}`)
    else assert.match(next, /^ \S/u, `en: ${text}`)
  }
})

const fresh = () => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<div id="root"></div>'
  localStorage.clear()
}
const setupOf = (host: HTMLElement): HTMLElement | null => host.querySelector('main [data-testid="setup"]') as unknown as HTMLElement | null

test("the local Home of an empty Space is Get started: three steps, an agent as a way to add content, nothing ticked by the console's own key", async () => {
  routes = { "GET /v2/api-keys": () => json(200, { data: [{ id: "key_root", name: "root", prefix: "mb_root", capabilities: ["knowledge:read"], created_at: "2026-12-01T00:00:00Z" }] }) }
  const { host } = await openConsole("/")
  await until("Get started", () => setupOf(host)?.getAttribute("aria-busy") === "false")
  const setup = setupOf(host) as HTMLElement
  assert.deepEqual([...setup.querySelectorAll("li[data-step] h3")].map((title) => title.textContent), ["Add content", "Ask a question", "Connect an agent"])
  assert.equal(host.querySelector('main [data-testid="home-bar-note"]')?.textContent, "0 of 3 done", "the key the console was started with is not a connected agent")
  assert.deepEqual([...setup.querySelectorAll('[data-step="1"] .x-seg [role="radio"]')].map((way) => [way.textContent, way.getAttribute("aria-checked")]), [["Upload files", "true"], ["Write a note", "false"], ["Let an agent write", "false"]])
  // One way in: the full connect flow is on its own page, and the root key's variable is never offered to an agent.
  assert.equal(host.querySelector("main .agent-connect"), null)
  assert.ok(!/MIRABASE_API_KEY/u.test(textOf(host)))
  assert.equal(host.querySelectorAll('main [data-block="needs"], main [data-block="activity"]').length, 0, "no feed beside the steps")
})

test("the empty Files page of the local console says so once and offers the upload in its bar", async () => {
  routes = {}
  const { host } = await openConsole("/files")
  await until("the empty state", () => host.querySelector("main .state-block") !== null)
  const empty = host.querySelector("main .state-block") as unknown as HTMLElement
  assert.equal(empty.querySelector(".state-title")?.textContent, "No files yet.")
  assert.equal(empty.querySelector("a, button"), null, "no button that leads back to this page")
  assert.equal([...host.querySelectorAll("main button")].filter((button) => button.getAttribute("data-primary") === "true").map((button) => button.textContent?.trim()).join("|"), "Upload filesUpload")
})

test("/?start on the local console puts the person on the step and is removed from the address", async () => {
  for (const [address, step] of [["/?start", "1"], ["/?start=add", "1"], ["/?start=connect", "3"]] as const) {
    fresh()
    routes = {}
    const { host } = await openConsole(address)
    await until(`${address}: focus`, () => document.activeElement?.closest("li[data-step]")?.getAttribute("data-step") === step)
    assert.ok(setupOf(host)?.contains(document.activeElement as unknown as Node), address)
    assert.equal(new URLSearchParams(location.search).has("start"), false, address)
    assert.equal(location.pathname, "/", address)
  }
})

const FILE = {
  id: "ent_local01", space_id: SPACE, title: "plan.md", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
  file: { path: "/plan.md", size: 1200, media_type: "text/markdown" }, knowledge: { state: "indexed" },
}
const READY = { queued: 0, processing: 0, searchable: 0, ready: 1, failed: 0 }
/** A Space with one processed file. */
const WITH_FILE = {
  "GET /v2/entries": () => json(200, { data: [FILE] }),
  [`GET /v2/spaces/${SPACE}/processing`]: () => json(200, { space_id: SPACE, counts: READY, memory: { pending: 0 }, failures: [] }),
}

test("a connect intent that names an AI tool opens the connect flow on that tool, whatever the Space holds", async () => {
  for (const [name, engineRoutes] of [["empty", {}], ["with content", WITH_FILE]] as const) {
    fresh()
    routes = engineRoutes
    const { host } = await openConsole("/?start=codex")
    await until(`${name}: the Codex flow`, () => host.querySelector("main .agent-connect")?.getAttribute("data-client") === "codex")
    assert.equal(location.pathname, "/quickstart", name)
    assert.equal(new URLSearchParams(location.search).get("connect"), "codex", name)
    assert.equal(new URLSearchParams(location.search).has("start"), false, name)
  }
})

test("Close puts Get started away for this person, and Show setup steps in the account menu brings it back", async () => {
  routes = {}
  const { host } = await openConsole("/")
  await until("Get started", () => setupOf(host)?.getAttribute("aria-busy") === "false")
  const close = [...host.querySelectorAll("main .x-home-setup-close button")].find((button) => button.textContent?.trim() === "Close") as unknown as HTMLElement
  await act(async () => { close.click() })
  await until("Home without the steps", () => setupOf(host) === null && host.querySelector('main [data-block="space"]') !== null)
  // The choice is kept per person: a reload does not bring the steps back.
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<div id="root"></div>'
  const again = await openConsole("/")
  await until("Home", () => again.host.querySelector('main [data-block="space"]') !== null)
  await act(async () => { await pause(300) })
  assert.equal(setupOf(again.host), null)
  const account = again.host.querySelector(".x-acct-button") as unknown as HTMLElement | null
  assert.ok(account, "the account menu's button")
  await act(async () => { account?.click() })
  const show = document.querySelector('[data-testid="show-setup"]') as unknown as HTMLElement | null
  assert.ok(show, "Show setup steps")
  await act(async () => { show?.click() })
  await until("Get started again", () => setupOf(again.host) !== null)
})

test("the local console pointed at Mirabase Cloud shows the Cloud steps in its host picker", async () => {
  const meta = document.head.querySelector('meta[name="mirabase-api-url"]') as unknown as HTMLMetaElement
  meta.setAttribute("content", "https://api.mirabase.io")
  try {
    routes = {}
    const { host } = await openConsole("/quickstart?connect=claude")
    await until("the Claude flow", () => host.querySelector("main .agent-connect")?.getAttribute("data-client") === "claude")
    const flow = () => textOf(host.querySelector("main .agent-connect") as unknown as HTMLElement)
    assert.match(flow(), /https:\/\/api\.mirabase\.io\/mcp/u)
    assert.doesNotMatch(flow(), /\/mcp\/lean/u, "OAuth is the default on Cloud; no key address")
    assert.match(flow(), /approve on the Mirabase page that opens/u, "approval is on Cloud, not on this local page")
    const pressed = [...host.querySelectorAll('main .connect-methods .connect-tile[aria-pressed="true"]')].map((tile) => tile.textContent ?? "")
    assert.equal(pressed.length, 1)
    assert.match(pressed[0] ?? "", /Sign in with OAuth/u)
    const chatgpt = [...host.querySelectorAll("main .connect-tile")].find((tile) => /ChatGPT/u.test(tile.textContent ?? "")) as unknown as HTMLElement
    await act(async () => { chatgpt.click() })
    assert.doesNotMatch(flow(), /cannot connect to this engine/u)
    assert.match(flow(), /ChatGPT cannot send an API key/u)
  } finally {
    meta.setAttribute("content", ENGINE)
  }
})
