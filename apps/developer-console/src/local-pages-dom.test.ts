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
  "DataView", "Keys", "Knowledge", "Logs", "Reviews", "Overview", "Context", "Quickstart", "Spaces", "Tasks", "Usage", "SourceChain",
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
  const overview = await openConsole("/")
  await until("the first-run block on the Overview, which makes an agent's key", () => overview.host.querySelector('main [data-module="first-run"] [data-path="agent"]') !== null)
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
      // administrator key (the Overview says so in its own note).
      const labels = navLabels(host)
      for (const hidden of ["Quickstart", "API keys", "Request logs"]) assert.ok(!labels.includes(hidden), `${name}: ${hidden}`)
      for (const kept of ["Overview", "Files", "Knowledge", "Memory", "Context", "Spaces", "Usage", "Processing"]) assert.ok(labels.includes(kept), `${name}: ${kept}`)
      await until(`${name} ${path}: the note`, () => (path === "/" ? /require an administrator key/u : /This page needs an administrator key\./u).test(textOf(host)))
      if (path === "/keys") {
        // The blocked page keeps the page's own header: title, purpose line and docs link, above the note.
        const lead = host.querySelector(".page-header .lead")
        assert.match(lead?.textContent ?? "", /^Create and revoke API keys for your code and agents\. Read the docs ↗/u, `${name}: purpose line`)
        const block = host.querySelector(".state-block")
        assert.ok(block !== null && lead !== null && (lead.compareDocumentPosition(block as unknown as Node) & 4) !== 0, `${name}: purpose line above the note`)
      }
      assert.equal(host.querySelector('.agent-connect, [data-module="first-run"]'), null, `${name} ${path}: no connect flow, no first-run block`)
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

test("the local Overview of an empty Space is the first-run block, with no checklist and nothing ticked by the console's own key", async () => {
  localStorage.clear()
  routes = { "GET /v2/api-keys": () => json(200, { data: [{ id: "key_root", name: "root", prefix: "mb_root", capabilities: ["knowledge:read"], created_at: "2026-12-01T00:00:00Z" }] }) }
  const { host } = await openConsole("/")
  await until("the first-run block", () => host.querySelector('main [data-module="first-run"]') !== null)
  assert.ok(host.querySelector("main .onboard") === null, `an edition without accounts has no checklist: ${(host.querySelector("main .onboard")?.outerHTML ?? "").slice(0, 300)}`)
  assert.equal(host.querySelector("main .onboard-name"), null, "no step 1")
  // The product sentence, the one the sign-in page says, and the docs: the line on how to use the layers comes with them.
  assert.equal(host.querySelector("main .page-header .lead")?.textContent, "Mirabase stores your files and turns them into knowledge and memory for your agents. Read the docs ↗ (opens in a new tab)")
  const block = host.querySelector('main [data-module="first-run"]') as unknown as HTMLElement
  assert.deepEqual([...block.querySelectorAll('[role="tab"]')].map((tab) => [tab.textContent, tab.getAttribute("aria-selected")]), [["Add content", "true"], ["Connect an agent", "false"]])
  assert.equal(host.querySelector("main .agent-connect"), null, "one way in: the full connect flow is on Connected agents")
  assert.equal(host.querySelector('main [data-module="empty-space"]'), null)
  assert.ok(!/MIRABASE_API_KEY/u.test(textOf(host)), "the root key's variable is not offered to an agent")
})

test("the empty Files page of the local console has no button that returns to it", async () => {
  localStorage.clear()
  routes = {}
  const { host } = await openConsole("/files")
  await until("the empty state", () => host.querySelector(".get-started-empty") !== null)
  const empty = host.querySelector(".get-started-empty") as unknown as HTMLElement
  assert.equal(empty.querySelector("a, button"), null)
  assert.ok([...host.querySelectorAll("main button")].some((button) => button.textContent?.trim() === "Upload files"), "the upload bar is right above")
})

test("/?start on the local console puts the person in the first-run block and is removed from the address", async () => {
  for (const [address, focused] of [["/?start", "TEXTAREA"], ["/?start=add", "TEXTAREA"], ["/?start=connect", "BUTTON"]] as const) {
    if (root !== undefined) act(() => { root?.unmount() })
    root = undefined
    document.body.innerHTML = '<div id="root"></div>'
    localStorage.clear()
    routes = {}
    const { host } = await openConsole(address)
    await until(`${address}: focus`, () => document.activeElement?.closest('[data-module="first-run"]') !== null && document.activeElement?.tagName === focused)
    assert.equal(document.activeElement?.closest("[data-path]")?.getAttribute("data-path"), address.endsWith("connect") ? "agent" : "console", address)
    assert.equal(host.querySelector("[data-path]:not([hidden])")?.getAttribute("data-path"), address.endsWith("connect") ? "agent" : "console", address)
    assert.equal(location.pathname + location.search, "/", address)
  }
})

const FILE = {
  id: "ent_local01", space_id: SPACE, title: "plan.md", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
  file: { path: "/plan.md", size: 1200, media_type: "text/markdown" }, knowledge: { state: "indexed" },
}
const READY = { queued: 0, processing: 0, searchable: 0, ready: 1, failed: 0 }
/** A Space with one processed file: the Overview is past its first run. */
const WITH_FILE = {
  "GET /v2/entries": () => json(200, { data: [FILE] }),
  [`GET /v2/spaces/${SPACE}/processing`]: () => json(200, { space_id: SPACE, counts: READY, memory: { pending: 0 }, failures: [] }),
}
/** What the page header's line said, and whether "From files to context" was on the page, each time either changed. */
function recordLead(): { readonly said: { readonly text: string; readonly layers: boolean }[]; readonly stop: () => void } {
  const said: { text: string; layers: boolean }[] = []
  const observer = new MutationObserver(() => {
    const text = document.querySelector(".page-header .lead")?.textContent
    if (text === undefined || text === null) return
    const layers = document.querySelector('[data-module="chain"]') !== null
    const last = said.at(-1)
    if (last?.text !== text || last.layers !== layers) said.push({ text, layers })
  })
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  return { said, stop: () => { observer.disconnect() } }
}

test("the Overview says how to use the layers once they are on the page: with an empty Space it says what Mirabase does, in every language", async () => {
  const loaded = await load()
  const { Overview } = await server.ssrLoadModule("/src/pages/Overview.tsx") as { Overview: ComponentType<Props> }
  for (const language of ["en", "zh", "es"] as const) {
    if (root !== undefined) act(() => { root?.unmount() })
    root = undefined
    document.body.innerHTML = '<div id="root"></div>'
    localStorage.clear()
    routes = {}
    const t = loaded.i18n.translator(language)
    const gap = loaded.i18n.sentenceGap(language)
    const docs = `${t("common.readDocs")} ↗${t("site.newTab")}`
    const { said, stop } = recordLead()
    try {
      const host = await mountPage(loaded, Overview, { api: engineApi(loaded), session: OWNER, demo: false }, language)
      const lead = () => host.querySelector(".page-header .lead")?.textContent
      await until(`${language}: the first-run block`, () => host.querySelector('[data-module="first-run"]') !== null)
      assert.equal(lead(), `${t("product.sentence")}${gap}${docs}`, language)
      routes = WITH_FILE
      await act(async () => { (host.querySelector(".page-actions button") as unknown as HTMLElement).click() })
      await until(`${language}: the layers`, () => host.querySelector('[data-module="chain"]') !== null)
      assert.equal(lead(), `${t("product.sentence")}${gap}${t("page.overview.purpose")}${gap}${docs}`, language)
      assert.deepEqual(said.filter((then) => then.text.includes(t("page.overview.purpose")) && !then.layers), [], `${language}: never said without them`)
    } finally {
      stop()
    }
  }
})

test("the Overview's line stays as it is while another Space is read", async () => {
  const OTHER = "col_local02"
  const space = (id: string, name: string) => ({ id, name, is_default: id === SPACE, created_at: "2026-12-01T00:00:00Z" })
  routes = {
    ...WITH_FILE,
    "GET /v2/spaces": () => json(200, { data: [space(SPACE, "Default"), space(OTHER, "Research")] }),
    [`GET /v2/spaces/${OTHER}/processing`]: () => json(200, { space_id: OTHER, counts: READY, memory: { pending: 0 }, failures: [] }),
  }
  const loaded = await load()
  const { Overview } = await server.ssrLoadModule("/src/pages/Overview.tsx") as { Overview: ComponentType<Props> }
  let release: () => void = () => undefined
  const read = new Promise<void>((resolve) => { release = resolve })
  const api = loaded.createApi(ENGINE, async (input, init) => {
    const url = new URL(String(input))
    if (url.href.includes(OTHER)) await read
    return engine((init?.method ?? "GET").toUpperCase(), url.pathname)
  })
  const host = await mountPage(loaded, Overview, { api, session: OWNER, demo: false })
  await until("the layers of the first Space", () => host.querySelector('[data-module="chain"]') !== null)
  const line = host.querySelector(".page-header .lead")?.textContent ?? ""
  assert.match(line, /select a layer to open its page/u)
  const { said, stop } = recordLead()
  try {
    await act(async () => { (host.querySelector(".page-header .space-picker button") as unknown as HTMLElement).click() })
    const other = [...document.querySelectorAll('[role="option"], [role="menuitemradio"]')].find((option) => /Research/u.test(option.textContent ?? "")) as unknown as HTMLElement
    assert.ok(other, "the other Space in the picker")
    await act(async () => { other.click() })
    await until("the other Space's placeholder", () => host.querySelector(".overview-pending") !== null)
    assert.equal(host.querySelector('[data-module="chain"]'), null)
    release()
    await until("the layers of the other Space", () => host.querySelector('[data-module="chain"]') !== null)
    assert.deepEqual([...new Set(said.map((then) => then.text))], [line])
  } finally {
    stop()
  }
})

const AGENT_KEY = { id: "key_agent", name: "cursor", prefix: "mb_agent", capabilities: ["knowledge:read", "knowledge:write"], created_at: "2026-12-01T00:00:00Z" }

test("an edition that supplies its own onboarding dialog gets ?start=<tool>: the connect flow opens on the tool, not the dialog or the first-run block", async () => {
  routes = {
    "GET /v2/onboarding": () => json(200, { plan: "free", signup_mode: "instant", answer_available: true, milestones: {} }),
  }
  history.replaceState(null, "", "/?start=claude")
  const loaded = await load()
  function Dialog(props: Props) {
    return createElement("div", { "data-fake-onboarding": String(props["step"]) })
  }
  const writable = loaded.edition as { Onboarding: unknown }
  writable.Onboarding = Dialog
  try {
    const { Overview } = await server.ssrLoadModule("/src/pages/Overview.tsx") as { Overview: ComponentType<Props> }
    const host = await mountPage(loaded, Overview, { api: engineApi(loaded), session: OWNER, demo: false })
    await until("the connect panel on the tool", () => host.querySelector('.agent-connect[data-client="claude"]') !== null)
    assert.ok(host.querySelector(".onboard"), "the checklist")
    assert.equal(host.querySelector('[data-module="first-run"]'), null, "they named what they came for")
    assert.equal(host.querySelector("[data-fake-onboarding]"), null, "the setup dialog stays closed")
    assert.equal(location.search, "")
  } finally {
    writable.Onboarding = undefined
  }
})

test("a step of the checklist opens the first-run block on its tab, never the setup dialog; Close puts it away again", async () => {
  routes = { "GET /v2/onboarding": () => json(200, { plan: "free", signup_mode: "instant", answer_available: true, milestones: { first_write: "2026-12-18T00:00:00Z" } }), ...WITH_FILE }
  history.replaceState(null, "", "/")
  const loaded = await load()
  function Dialog(props: Props) {
    return createElement("div", { "data-fake-onboarding": String(props["step"]) })
  }
  const writable = loaded.edition as { Onboarding: unknown }
  writable.Onboarding = Dialog
  const named = (host: HTMLElement, name: RegExp, within: string) => [...host.querySelectorAll(`${within} button`)].find((button) => name.test(button.textContent ?? "")) as unknown as HTMLElement
  try {
    const { Overview } = await server.ssrLoadModule("/src/pages/Overview.tsx") as { Overview: ComponentType<Props> }
    const host = await mountPage(loaded, Overview, { api: engineApi(loaded), session: OWNER, demo: false })
    await until("the checklist, one line over the content", () => host.querySelector(".onboard.is-line") !== null)
    assert.equal(host.querySelector('[data-module="first-run"]'), null, "the Space holds content: no first run unasked")
    await act(async () => { named(host, /^Connect an agent/u, ".onboard-line-action").click() })
    await until("the agent's tab with focus", () => document.activeElement?.closest('[data-module="first-run"] [data-path="agent"]') !== null && document.activeElement?.tagName === "BUTTON")
    assert.equal(host.querySelector(".onboard"), null, "one way in at a time")
    await act(async () => { named(host, /^Close$/u, '[data-module="first-run"]').click() })
    assert.equal(host.querySelector('[data-module="first-run"]'), null)
    await act(async () => { named(host, /^Show steps$/u, ".onboard").click() })
    await act(async () => { named(host, /Add content/u, ".onboard ol").click() })
    await until("the console's tab with focus", () => document.activeElement?.closest('[data-module="first-run"] [data-path="console"]') !== null && document.activeElement?.tagName === "TEXTAREA")
    assert.equal(host.querySelector("[data-fake-onboarding]"), null, "the setup dialog stays closed")
  } finally {
    writable.Onboarding = undefined
  }
})

test("without such a dialog, ?start=<tool> shows the host picker on that tool even when the Space has content and an agent is connected", async () => {
  localStorage.clear()
  routes = {
    "GET /v2/entries": () => json(200, { data: [FILE] }),
    [`GET /v2/spaces/${SPACE}/processing`]: () => json(200, { space_id: SPACE, counts: READY, memory: { pending: 0 }, failures: [] }),
    "GET /v2/api-keys": () => json(200, { data: [AGENT_KEY] }),
  }
  const { host } = await openConsole("/?start=cursor")
  await until("the connect flow", () => host.querySelector("main .agent-connect") !== null)
  assert.equal(host.querySelector("main .agent-connect")?.getAttribute("data-client"), "cursor")
  const pressed = host.querySelector('main .connect-tile[aria-pressed="true"]')
  assert.match(pressed?.textContent ?? "", /Cursor/u)
  assert.equal(location.search, "")
})

test("without such a dialog and without a connect intent, a Space with content shows no host picker", async () => {
  localStorage.clear()
  routes = {
    "GET /v2/entries": () => json(200, { data: [FILE] }),
    [`GET /v2/spaces/${SPACE}/processing`]: () => json(200, { space_id: SPACE, counts: READY, memory: { pending: 0 }, failures: [] }),
  }
  const { host } = await openConsole("/")
  await until("the Space's content", () => host.querySelector("main [data-module='graph'], main .graph, main [data-module='chain']") !== null || /plan\.md/u.test(textOf(host)))
  await act(async () => { await pause(100) })
  assert.equal(host.querySelector("main .agent-connect"), null)
})

test("on an empty Space, ?start=<tool> opens the host picker on that tool", async () => {
  localStorage.clear()
  routes = {}
  const { host } = await openConsole("/?start=codex")
  await until("the Codex flow", () => host.querySelector("main .agent-connect")?.getAttribute("data-client") === "codex")
  assert.ok(host.querySelector("main form.agent-connect-key"), "a self-hosted engine goes straight to the key")
})

// The guided Overview (an edition that supplies its own onboarding dialog, faked here): Hide, the quick-jump action that
// shows the checklist again, and the milestones read again while a step is open.
const UNFINISHED = { plan: "free", signup_mode: "instant", answer_available: true, milestones: {} }
const FINISHED = {
  ...UNFINISHED,
  milestones: { first_mcp_connection: "2026-12-01T00:00:00Z", first_write: "2026-12-01T00:00:00Z", first_answer: "2026-12-01T00:00:00Z" },
}
type GuideStore = typeof import("./guide-store.ts")

async function withGuidedOverview(run: (overview: (session?: Props) => Promise<HTMLElement>, store: GuideStore) => Promise<void>): Promise<void> {
  history.replaceState(null, "", "/")
  const loaded = await load()
  const writable = loaded.edition as { Onboarding: unknown }
  writable.Onboarding = function Dialog() { return null }
  try {
    const { Overview } = await server.ssrLoadModule("/src/pages/Overview.tsx") as { Overview: ComponentType<Props> }
    const store = await server.ssrLoadModule("/src/guide-store.ts") as GuideStore
    const overview = async (session: Props = OWNER): Promise<HTMLElement> => {
      if (root !== undefined) act(() => { root?.unmount() })
      root = undefined
      document.body.innerHTML = '<div id="root"></div>'
      return mountPage(loaded, Overview, { api: engineApi(loaded), session, demo: false })
    }
    await run(overview, store)
  } finally {
    writable.Onboarding = undefined
  }
}
/** Waits for the Overview to have decided about the checklist (its blocks are drawn) and lets its effects run. */
async function settled(host: HTMLElement): Promise<void> {
  await until("the Overview's blocks", () => host.querySelector(".overview-pending") === null && host.querySelector("main h1, h1") !== null)
  await act(async () => { await pause(300) })
}

test("someone who finished the guide here before reads the Overview's whole line from the first frame, not once the content is read", async () => {
  routes = { "GET /v2/onboarding": () => json(200, FINISHED), ...WITH_FILE }
  await withGuidedOverview(async (overview) => {
    const { said, stop } = recordLead()
    try {
      await settled(await overview())
      const whole = said.at(-1)?.text ?? ""
      assert.match(whole, /select a layer to open its page/u)
      assert.notEqual(said[0]?.text, whole, "a first visit: known once the content is read")
      said.length = 0
      await settled(await overview())
      assert.deepEqual([...new Set(said.map((then) => then.text))], [whole])
    } finally {
      stop()
    }
  })
})

test("Hide checklist is kept per person: it stays hidden for them on the next visit, and another person still sees it", async () => {
  routes = { "GET /v2/onboarding": () => json(200, UNFINISHED), ...WITH_FILE }
  await withGuidedOverview(async (overview) => {
    let host = await overview()
    await until("the checklist", () => host.querySelector(".onboard") !== null)
    const hide = [...host.querySelectorAll(".onboard button")].find((button) => /Hide checklist/u.test(button.textContent ?? "")) as unknown as HTMLElement | undefined
    assert.ok(hide, "the Hide button")
    await act(async () => { hide.click() })
    assert.equal(host.querySelector(".onboard"), null)
    assert.equal(localStorage.getItem("mirabase-console-guide-hidden:prn_root"), "1")
    host = await overview()
    await settled(host)
    assert.equal(host.querySelector(".onboard"), null, "hidden again on the next visit")
    host = await overview({ ...OWNER, principal_id: "prn_other" })
    await until("another person's checklist", () => host.querySelector(".onboard") !== null)
  })
})

test("someone who finished the guide on an earlier visit gets the checklist back from the quick-jump action, on any page", async () => {
  routes = { "GET /v2/onboarding": () => json(200, FINISHED), ...WITH_FILE }
  localStorage.setItem("mirabase-console-onboarded:prn_root", "1")
  await withGuidedOverview(async (overview, store) => {
    let host = await overview()
    await settled(host)
    assert.equal(host.querySelector(".onboard"), null, "finished on an earlier visit: hidden once")
    assert.equal(localStorage.getItem("mirabase-console-guide-hidden:prn_root"), "1")
    // The quick-jump action from another page: show the checklist, then open the Overview, which mounts afresh.
    act(() => { root?.unmount() })
    root = undefined
    store.setGuideHidden(localStorage as unknown as Storage, false)
    host = await overview()
    await until("the checklist", () => host.querySelector(".onboard") !== null)
    await act(async () => { await pause(300) })
    assert.ok(host.querySelector(".onboard") !== null, "it stays")
    assert.notEqual(localStorage.getItem("mirabase-console-guide-hidden:prn_root"), "1")
    host = await overview()
    await settled(host)
    assert.ok(host.querySelector(".onboard") !== null, "and is not hidden again on the next visit")
  })
})

test("asking for the checklist while it already shows is not a choice: once finished, it is still hidden once on a later visit", async () => {
  routes = { "GET /v2/onboarding": () => json(200, UNFINISHED), ...WITH_FILE }
  await withGuidedOverview(async (overview, store) => {
    let host = await overview()
    await until("the checklist", () => host.querySelector(".onboard") !== null)
    await settled(host)
    // The quick-jump action while the checklist is on screen.
    store.setGuideHidden(localStorage as unknown as Storage, false)
    assert.equal(localStorage.getItem("mirabase-console-guide-hidden:prn_root"), null, "nothing to remember: it was showing")
    // They finish the guide; on this visit the checklist stays (3 of 3).
    routes = { "GET /v2/onboarding": () => json(200, FINISHED), ...WITH_FILE }
    host = await overview()
    await settled(host)
    assert.ok(host.querySelector(".onboard") !== null, "finished on this visit: still shown")
    // The next visit hides the finished checklist once.
    host = await overview()
    await settled(host)
    assert.equal(host.querySelector(".onboard"), null, "finished on an earlier visit: hidden once")
    assert.equal(localStorage.getItem("mirabase-console-guide-hidden:prn_root"), "1")
  })
})

test("while a step is open the Overview reads the milestones again, not while the tab is hidden, and stops once every step is done", { timeout: 40_000 }, async () => {
  let reads = 0
  routes = { "GET /v2/onboarding": () => { reads += 1; return json(200, reads >= 2 ? FINISHED : UNFINISHED) }, ...WITH_FILE }
  const hidden = Object.getOwnPropertyDescriptor(document, "hidden")
  try {
    await withGuidedOverview(async (overview) => {
      const host = await overview()
      await until("the checklist", () => host.querySelector(".onboard") !== null)
      assert.match(host.querySelector(".onboard-count")?.textContent ?? "", /0 of 3/u)
      // The tab goes to the background before the first read again is due.
      Object.defineProperty(document, "hidden", { value: true, configurable: true })
      const first = reads
      await act(async () => { await pause(5_600) })
      assert.equal(reads, first, "a hidden tab reads nothing")
      Object.defineProperty(document, "hidden", { value: false, configurable: true })
      for (let i = 0; i < 120 && !/3 of 3/u.test(host.querySelector(".onboard-count")?.textContent ?? ""); i += 1) await act(async () => { await pause(100) })
      assert.match(host.querySelector(".onboard-count")?.textContent ?? "", /3 of 3/u, "ticked without a refresh")
      const done = reads
      await act(async () => { await pause(5_600) })
      assert.equal(reads, done, "no more reads once every step is done")
    })
  } finally {
    if (hidden === undefined) Reflect.deleteProperty(document, "hidden")
    else Object.defineProperty(document, "hidden", hidden)
  }
})

test("the local console pointed at Mirabase Cloud shows the Cloud steps in its host picker", async () => {
  const meta = document.head.querySelector('meta[name="mirabase-api-url"]') as unknown as HTMLMetaElement
  meta.setAttribute("content", "https://api.mirabase.io")
  try {
    routes = {}
    const { host } = await openConsole("/?start=claude")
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
