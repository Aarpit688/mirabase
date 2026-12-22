// The Request logs page (pages/Logs.tsx, observe/logs-model.ts), rendered and clicked.
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import type { McpConnection, Session } from "./api.ts"
import {
  EMPTY_FILTERS, endpointKey, filtersFromQuery, isErrorCode, queryOfFilters, sharedNameIds,
} from "./observe/logs-model.ts"
import type { RequestLog, RequestLogFilters } from "./observe/types.ts"

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/logs", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "SVGElement", "HTMLButtonElement", "HTMLInputElement", "Text", "Event", "KeyboardEvent", "PopStateEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver", "ResizeObserver", "dispatchEvent", "addEventListener", "removeEventListener", "CSS",
] as const
for (const name of DOM_GLOBALS) {
  const value = (window as unknown as Record<string, unknown>)[name]
  const bound = typeof value === "function" && ["dispatchEvent", "addEventListener", "removeEventListener"].includes(name) ? (value as (...args: unknown[]) => unknown).bind(window) : value
  Object.defineProperty(globalThis, name, { value: bound, configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let Logs: ComponentType<Props>

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-logs-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ Logs } = await server.ssrLoadModule("/src/pages/Logs.tsx") as { Logs: ComponentType<Props> })
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main"><div id="root"></div></main>'
})

const session = (role: Session["role"]): Session => ({
  account_id: "acc_1", tenant_id: "tenant-acme", principal_id: "prn_owner", role, providers: ["github"], team_name: "Acme",
  current_terms_version: "1", terms_accepted: true, created_at: "2026-11-01T00:00:00Z",
})

/** A request log row; `omit` leaves fields out (a deleted key has no name). */
function log(index: number, extra: Partial<RequestLog> = {}, omit: readonly (keyof RequestLog)[] = []): RequestLog {
  const row: RequestLog = {
    id: `rlg_${String(index)}`, created_at: new Date(Date.now() - index * 60_000).toISOString(), method: "POST", route: "POST /v2/retrieval/context",
    status: 200, duration_ms: 240, auth: "api_key", principal_id: "prn_owner", key_id: "key_mcp_new", key_name: "Cursor", space_id: "col_a",
    request_id: `req_${String(index)}`, trace_id: `trc_${String(index)}`, client: "mcp", client_version: "1.2.0", ...extra,
  }
  return Object.fromEntries(Object.entries(row).filter(([field]) => !omit.includes(field as keyof RequestLog))) as RequestLog
}

function connection(id: string, keyId: string, created: string): McpConnection {
  return {
    id, client: { name: "Cursor", client_id: `client_${id}`, registration: "dcr", verified: false }, principal_id: "prn_owner", key_id: keyId,
    scopes: ["mcp:read"], toolset: "lean", read_only: false, spaces: "all", status: "active", created_at: created,
  }
}

/** `files`: how many files the Space holds; an empty Space has the shared get-started state. */
function fakeApi(rows: readonly RequestLog[], files = 1) {
  const requests: RequestLogFilters[] = []
  const calls: string[] = []
  return {
    requests, calls,
    api: {
      baseUrl: "https://api.test",
      fetch: async () => new Response("{}", { status: 404 }),
      spaceProcessing: async () => ({ counts: { queued: 0, processing: 0, searchable: 0, ready: files, failed: 0 } }),
      requestLogs: async (filters: RequestLogFilters) => { calls.push("requestLogs"); requests.push(filters); return { data: rows, retention_days: 14 } },
      listKeys: async () => { calls.push("listKeys"); return { data: [{ id: "key_default", name: "Default key", prefix: "mb_live_x", capabilities: [], created_at: "2026-11-01T00:00:00Z", principal_id: "prn_owner" }] } },
      mcpConnections: async () => { calls.push("mcpConnections"); return { data: [connection("oac_old", "key_mcp_old", "2026-12-11T12:00:00Z"), connection("oac_new", "key_mcp_new", "2026-12-16T12:00:00Z")] } },
      // As the engine does: a page larger than 100 is refused with 422, so the Space names would be lost.
      listSpaces: async (_cursor?: string, limit?: number) => {
        calls.push("listSpaces")
        if (limit !== undefined && limit > 100) throw new Error("limit must be an integer between 1 and 100")
        return { data: [{ id: "col_a", name: "Product", is_default: true, access_role: "owner", created_at: "2026-12-01T00:00:00Z" }] }
      },
      listMembers: async () => { calls.push("listMembers"); return { data: [{ principal_id: "prn_owner", label: "Owner", role: "owner", email: "owner@example.com" }] } },
      retrievalTrace: async () => ({
        id: "trc_1", kind: "context", created_at: "2026-12-17T00:00:00Z", citations: [],
        summary: { tier: "standard", purpose: "task", tokens_used: 1412, budget_tokens: 4000, rules_fired: ["purpose:inferred:task"], stages: [{ stage: "dense", status: "ok", duration_ms: 12 }] },
      }),
    },
  }
}

async function mount(props: Props, language: Language = "en"): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  await act(async () => {
    root = createRoot(host as unknown as Element)
    root.render(createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, createElement(Logs, props)))
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  return host
}

test("logs model: the address carries the filters both ways; a key link shows every credential kind", () => {
  assert.deepEqual(filtersFromQuery(""), EMPTY_FILTERS)
  const linked = filtersFromQuery("?key=key_1&range=7d")
  assert.deepEqual(linked, { ...EMPTY_FILTERS, keyId: "key_1", range: "7d", auth: "" })
  assert.equal(queryOfFilters(linked), "?key=key_1&range=7d")
  // The Overview chain's link: short route name and a status class.
  const failed = filtersFromQuery("?range=7d&status=5xx&route=retrieval.context")
  assert.equal(failed.route, "POST /v2/retrieval/context")
  assert.equal(failed.statusClass, "5xx")
  // Unknown values are ignored, an invalid code is not taken.
  assert.deepEqual(filtersFromQuery("?range=1y&status=6xx&client=fax&code=Not%20Found&source=root"), EMPTY_FILTERS)
  assert.equal(queryOfFilters(EMPTY_FILTERS), "")
  assert.equal(queryOfFilters({ ...EMPTY_FILTERS, auth: "" }), "?source=all")
  for (const form of [failed, { ...EMPTY_FILTERS, auth: "token" as const, errorCode: "not_found", client: "cli" }]) {
    assert.deepEqual(filtersFromQuery(queryOfFilters(form)), form)
  }
  assert.equal(isErrorCode(" not_found "), true)
  assert.equal(isErrorCode("404"), false)
  assert.equal(endpointKey("POST /v2/retrieval/answer"), "logs.endpoint.answer")
  assert.equal(endpointKey("GET /v2/odd"), undefined)
  assert.deepEqual([...sharedNameIds([{ id: "a", name: "Cursor" }, { id: "b", name: "Cursor" }, { id: "c", name: "Default" }])].sort(), ["a", "b"])
})

test("logs: a key link filters by that key, names duplicate connections by date, and keeps the filters in the address", async () => {
  history.replaceState(null, "", "/logs?key=key_mcp_new&range=7d")
  const { api, requests } = fakeApi([log(1), log(2, { key_id: "key_gone", auth: "api_key" }, ["key_name"])])
  const host = await mount({ api, session: session("owner"), navigate: () => undefined })
  const first = requests[0]
  assert.equal(first?.key_id, "key_mcp_new")
  assert.equal(first?.auth, undefined, "a key link shows every credential kind")
  assert.ok(first?.since !== undefined && Date.now() - new Date(first.since).getTime() > 6.9 * 86_400_000, "range 7d")
  const keyPicker = [...host.querySelectorAll<HTMLButtonElement>(".logs-filter .picker-trigger")].find((button) => /API key:/u.test(button.getAttribute("aria-label") ?? ""))
  assert.match(keyPicker?.textContent ?? "", /Cursor · Connected Dec 16, 2026/u, "the unknown key is an option, with its connection date")
  const cells = [...host.querySelectorAll("tbody tr")].map((row) => row.querySelector(".logs-key")?.textContent)
  assert.deepEqual(cells, ["Cursor · Connected Dec 16, 2026", "Deleted key"])
  assert.equal(host.querySelector(".logs-route")?.textContent, "Retrieve context")
  assert.doesNotMatch(host.querySelector("tbody")?.textContent ?? "", /key_|prn_|col_|POST \/v2/u)
  assert.match(host.querySelector(".logs-note")?.textContent ?? "", /Kept for 14 days/u)
  // Choosing another range writes it into the address.
  const rangePicker = host.querySelector<HTMLButtonElement>(".logs-filter .picker-trigger")
  await act(async () => { rangePicker?.click() })
  const option = [...host.querySelectorAll<HTMLElement>(".picker-menu li")].find((item) => item.textContent?.includes("Last hour"))
  await act(async () => { option?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }) as unknown as Event) })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  assert.equal(location.search, "?key=key_mcp_new&range=1h")
})

test("logs: the details name the caller, Space and key, keep ids under Technical details, and sit beside the list", async () => {
  history.replaceState(null, "", "/logs")
  const { api } = fakeApi([log(1)])
  const host = await mount({ api, session: session("owner"), navigate: () => undefined }, "zh")
  await act(async () => { host.querySelector<HTMLButtonElement>(".logs-open")?.click() })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  const detail = host.querySelector(".logs-detail")
  assert.ok(detail !== null && detail.closest(".logs-body") !== null, "the details are in the page's flow")
  assert.equal(detail.getAttribute("role"), null, "not a dialog over the list")
  const visible = [...detail.querySelectorAll(":scope > .logs-dl .logs-dl-row")].map((row) => `${row.querySelector("dt")?.textContent}=${row.querySelector("dd")?.textContent}`)
  assert.ok(visible.includes("调用方=你"), visible.join(" | "))
  assert.ok(visible.includes("Space=Product"))
  assert.ok(visible.includes("接口=检索上下文"))
  assert.ok(visible.some((row) => /^凭据=API Key · Cursor · 2026年12月16日 连接$/u.test(row)), visible.join(" | "))
  assert.ok(visible.some((row) => /^时间=.*(GMT|UTC)/u.test(row)), "the full moment with its zone")
  assert.doesNotMatch(visible.join(" "), /prn_|col_|key_|T\d\d:\d\d:\d\d\.\d+Z/u)
  assert.match(detail.querySelector(".lx-disclosure")?.textContent ?? "", /技术信息/u)
  assert.match(detail.querySelector(".lx-disclosure-body")?.textContent ?? "", /追踪 ID.*trc_1/u)
  assert.equal(detail.querySelector("a.next-link")?.textContent, "在上下文页打开 →")
  assert.ok(detail.querySelector(".button-primary") === null, "a next step is a named link, not a solid button")
  assert.equal(detail.querySelector(".logs-detail-head button")?.textContent, "关闭")
  // The trace: words for tokens, stages and rules; raw ids only under Technical details.
  await act(async () => { [...detail.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "查看追踪")?.click() })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  const trace = detail.querySelector(".logs-trace")
  assert.match(trace?.textContent ?? "", /token 用量/u)
  assert.match(trace?.textContent ?? "", /语义检索/u)
  assert.match(trace?.textContent ?? "", /引用/u)
  assert.doesNotMatch(trace?.querySelector(":scope > .logs-dl")?.textContent ?? "", /purpose:inferred|dense|standard/u)
})

test("logs: empty states tell an empty account from filters that match nothing", async () => {
  history.replaceState(null, "", "/logs")
  const host = await mount({ api: fakeApi([]).api, session: session("admin"), navigate: () => undefined })
  assert.match(host.querySelector(".state-block")?.textContent ?? "", /No API requests in the last 24 hours/u)
  assert.equal(host.querySelector('.state-block a[href="/keys"]')?.textContent, "Create API key →")
  assert.ok(host.querySelector(".logs-foot button")?.hasAttribute("disabled"), "Load more stays, disabled without a cursor")
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main"><div id="root"></div></main>'
  history.replaceState(null, "", "/logs?status=5xx")
  const filtered = await mount({ api: fakeApi([]).api, session: session("admin"), navigate: () => undefined })
  assert.match(filtered.querySelector(".state-block")?.textContent ?? "", /No requests match these filters\./u)
  assert.ok([...filtered.querySelectorAll(".state-block button")].some((button) => button.textContent === "Clear filters"))
})

test("logs: an account that has not started gets the one next step every empty page names, not a key form", async () => {
  history.replaceState(null, "", "/logs")
  const host = await mount({ api: fakeApi([], 0).api, session: session("owner"), navigate: () => undefined })
  const block = host.querySelector(".state-block")
  assert.match(block?.textContent ?? "", /No API requests in the last 24 hours/u)
  assert.deepEqual([...block?.querySelectorAll("a, button") ?? []].map((link) => [link.textContent, link.getAttribute("href")]), [["Add content →", "/?start=add"]])
})

test("logs: an invalid error code shows a hint and sends no request; a valid one applies after a pause", async () => {
  history.replaceState(null, "", "/logs")
  const { api, requests } = fakeApi([log(1)])
  const host = await mount({ api, session: session("owner"), navigate: () => undefined })
  const input = host.querySelector<HTMLInputElement>('input[type="search"]')
  assert.equal(input?.getAttribute("placeholder"), "e.g. not_found")
  const type = async (text: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set
      setter?.call(input, text)
      input?.dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event)
    })
  }
  const before = requests.length
  await type("404")
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)) })
  assert.equal(requests.length, before, "no request for an invalid code")
  assert.match(host.querySelector("#logs-code-hint")?.textContent ?? "", /Enter an error code such as not_found\./u)
  await type("not_found")
  assert.equal(requests.length, before, "no request on each keystroke")
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)) })
  assert.equal(requests.at(-1)?.error_code, "not_found")
})

test("logs: a Member sees who can open the page, and no request is sent", async () => {
  history.replaceState(null, "", "/logs")
  const { api, calls } = fakeApi([log(1)])
  const host = await mount({ api, session: session("member"), navigate: () => undefined })
  assert.match(host.textContent ?? "", /This page is available to team Owners and Admins\./u)
  assert.match(host.textContent ?? "", /Inspect recent API requests/u, "the page's purpose line")
  assert.deepEqual(calls, [])
})

test("logs: a failed reload keeps the rows and puts its error in the footer, not above the list", async () => {
  history.replaceState(null, "", "/logs")
  const fake = fakeApi([log(1), log(2)])
  let fail = false
  const api = { ...fake.api, requestLogs: async (filters: RequestLogFilters) => {
    if (fail) throw new Error("boom")
    return fake.api.requestLogs(filters)
  } }
  const host = await mount({ api, session: session("owner"), navigate: () => undefined })
  assert.equal(host.querySelectorAll(".logs-table tbody tr:not(.logs-skeleton)").length, 2)
  fail = true
  const refresh = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.getAttribute("aria-label") === "Refresh")
  await act(async () => { refresh?.click(); await new Promise((resolve) => setTimeout(resolve, 20)) })
  assert.equal(host.querySelectorAll(".logs-table tbody tr:not(.logs-skeleton)").length, 2, "the rows stay")
  assert.ok(host.querySelector(".logs-foot .note-error") !== null, "the error takes the footer's status line")
  assert.equal(host.querySelector(".logs-filters + .note-error"), null, "nothing is inserted above the list")
})
