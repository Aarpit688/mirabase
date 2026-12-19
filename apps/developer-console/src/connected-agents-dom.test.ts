// Connected agents with MCP sign-in (pages/ConnectedAgents.tsx with `signIn`, as Mirabase Cloud draws it): two Cursor
// connections (one for every Space, one for one Space, both read-only), two revoked ones, and one API key agent that
// writes to one Space, in an account with three Spaces. Rendered and clicked against a stand-in API.
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language

const window = new Window({ url: "http://127.0.0.1:4012/connections", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "SVGElement", "HTMLButtonElement", "HTMLInputElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver", "ResizeObserver", "dispatchEvent", "CSS",
] as const
for (const name of DOM_GLOBALS) {
  const value = (window as unknown as Record<string, unknown>)[name]
  Object.defineProperty(globalThis, name, { value: typeof value === "function" && name === "dispatchEvent" ? value.bind(window) : value, configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const SELF = "prn_owner"
type Sent = { readonly method: string; readonly path: string; readonly body?: unknown }
const sent: Sent[] = []
let signIn: "on" | "absent"
let writesOn: boolean
let revoked: Set<string>

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const client = (name: string, id: string) => ({ name, client_id: id, registration: "dcr", verified: false })
const connections = () => [
  { id: "oac_1", client: client("Cursor", "dcr_1"), principal_id: SELF, key_id: "key_m1", scopes: ["mcp:read"], toolset: "lean", read_only: false, spaces: "all", status: "active", created_at: "2026-12-11T09:00:00Z", last_used_at: "2026-12-11T10:00:00Z" },
  { id: "oac_2", client: client("Cursor", "dcr_2"), principal_id: SELF, key_id: "key_m2", scopes: ["mcp:read"], toolset: "lean", read_only: false, spaces: ["col_b"], status: "active", created_at: "2026-12-16T09:00:00Z" },
  { id: "oac_3", client: client("Claude Code", "dcr_3"), principal_id: SELF, key_id: "key_m3", scopes: ["mcp:read", "mcp:write"], toolset: "full", read_only: false, spaces: ["col_c"], status: "revoked", created_at: "2026-12-08T09:00:00Z", revoked_at: "2026-12-09T09:00:00Z" },
  { id: "oac_4", client: client("Claude Code", "dcr_4"), principal_id: SELF, key_id: "key_m4", scopes: ["mcp:read", "mcp:write"], toolset: "full", read_only: false, spaces: ["col_c"], status: "revoked", created_at: "2026-12-09T09:00:00Z", revoked_at: "2026-12-10T09:00:00Z" },
].map((item) => (revoked.has(item.id) ? { ...item, status: "revoked", revoked_at: "2026-12-18T00:00:00Z" } : item))

const fake: typeof fetch = async (input, init) => {
  const url = new URL(String(input))
  const path = url.pathname
  const method = init?.method ?? "GET"
  sent.push({ method, path, ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) as unknown } : {}) })
  if (path === "/v2/spaces") {
    return json({ data: [
      { id: "col_a", name: "Product", is_default: true, access_role: "owner", created_at: "2026-12-01T00:00:00Z" },
      { id: "col_b", name: "Research", is_default: false, access_role: "owner", created_at: "2026-12-02T00:00:00Z" },
      { id: "col_c", name: "Support notes", is_default: false, access_role: "owner", created_at: "2026-12-03T00:00:00Z" },
    ] })
  }
  if (path.startsWith("/v2/oauth/") && signIn === "absent") return json({ error: { code: "not_found", message: "not found" } }, 404)
  if (path === "/v2/oauth/settings" && method === "PATCH") {
    writesOn = (JSON.parse(String(init?.body)) as { mcp_writes_enabled: boolean }).mcp_writes_enabled
    return json({ mcp_writes_enabled: writesOn, default_connection_token_limit: null })
  }
  if (path === "/v2/oauth/settings") return json({ mcp_writes_enabled: writesOn, default_connection_token_limit: null })
  if (path === "/v2/oauth/connections") return json({ data: connections() })
  const one = /^\/v2\/oauth\/connections\/([^/]+)$/u.exec(path)
  if (one !== null && method === "DELETE") { revoked.add(one[1]!); return json(connections().find((item) => item.id === one[1])) }
  if (path === "/v2/whoami") return json({ principal_id: SELF, effective_capabilities: ["knowledge:read", "knowledge:write"] })
  if (path === "/v2/principals") return json({ error: { code: "forbidden", message: "refused" } }, 403)
  if (path === "/v2/api-keys") {
    return json({ data: [{
      id: "key_a", name: "Agent · claude-code · 2026-12-15", prefix: "mb_live_a1b2", capabilities: ["knowledge:read", "knowledge:write"],
      allowed_space_ids: ["col_a"], principal_id: "prn_agent", created_by: SELF, created_at: "2026-12-15T11:00:00Z", last_used_at: "2026-12-17T16:20:00Z",
    }] })
  }
  if (path === "/v2/team/members") return json({ data: [{ principal_id: SELF, label: "owner@example.com", role: "owner" }] })
  if (path === "/v2/request-logs") return json({ data: [] })
  const members = /^\/v2\/spaces\/([^/]+)\/members$/u.exec(path)
  if (members !== null) {
    return json({ data: [{ principal_id: SELF, role: "owner", write_mode: "direct" }, ...(members[1] === "col_a" ? [{ principal_id: "prn_agent", role: "editor", write_mode: "direct" }] : [])] })
  }
  return json({ error: { code: "not_found", message: "not found" } }, 404)
}

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let ConnectedAgents: ComponentType<Readonly<Record<string, unknown>>>
let createApi: typeof import("./api.ts").createApi

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-connected-agents-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ ConnectedAgents } = await server.ssrLoadModule("/src/pages/ConnectedAgents.tsx") as { ConnectedAgents: typeof ConnectedAgents })
  ;({ createApi } = await server.ssrLoadModule("/src/api.ts") as { createApi: typeof createApi })
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
let connects = 0
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main"><div id="root"></div></main>'
  sent.length = 0
  signIn = "on"
  writesOn = true
  revoked = new Set()
  connects = 0
})

const settle = async () => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 30) }) }) }

async function mount(language: Language = "en"): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  const props = {
    api: createApi("http://api.test", fake), session: { principal_id: SELF, role: "owner" }, manages: true, signIn: true,
    account: "owner@example.com", onConnect: () => { connects += 1 },
  }
  await act(async () => {
    root?.render(createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, createElement(ConnectedAgents, props)))
  })
  await settle()
  return host
}

const click = async (element: Element | null | undefined) => {
  assert.ok(element, "nothing to click")
  await act(async () => { (element as unknown as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })) })
  await settle()
}
const arm = async (element: Element | null | undefined) => {
  await click(element)
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 450) }) })
}
const buttonIn = (host: HTMLElement, selector: string, text: string | RegExp) => [...host.querySelectorAll(`${selector} button`)]
  .find((item) => (typeof text === "string" ? item.textContent?.trim() === text : text.test(item.textContent ?? "")))
const nodes = (host: HTMLElement) => [...host.querySelectorAll('.ag-node[role="button"]')].map((item) => item.getAttribute("aria-label") ?? "")
const writes = () => sent.filter((item) => item.method !== "GET").map((item) => `${item.method} ${item.path}`)

test("one diagram for both kinds: the account's Spaces, All Spaces, and each active agent once", async () => {
  const host = await mount()
  assert.deepEqual([...host.querySelectorAll(".ag-space")].map((item) => item.getAttribute("aria-label")), [
    "Space All Spaces: 1 agent", "Space Product: 2 agents", "Space Research: 2 agents", "Space Support notes: 1 agent",
  ])
  const labels = nodes(host)
  assert.equal(labels.length, 3, "revoked agents are not drawn")
  assert.ok(labels.some((label) => /^Cursor \(connected Dec 11\): Read-only · OAuth, All Spaces$/u.test(label)), labels.join(" | "))
  assert.ok(labels.some((label) => /^Cursor \(connected Dec 16\): Read-only · OAuth, Research$/u.test(label)), labels.join(" | "))
  assert.ok(labels.some((label) => /^Claude Code: Read and write · API key, Product$/u.test(label)), "a key Connect an agent issued is named by its client")
  assert.match(host.querySelector(".ag-center")?.textContent ?? "", /owner@example\.com/u, "the account is not cut")
  assert.doesNotMatch(host.querySelector(".agents-graph")?.textContent ?? "", /Unverified/iu, "no badge on every box")
  assert.equal(host.querySelectorAll(".ag-node .ag-note").length, 2, "the two Cursors carry the date each connected")
  assert.equal(writes().length, 0)
})

test("the table lists the agents by Space, with how each signs in and never a creation date as its last use", async () => {
  const host = await mount()
  const groups = [...host.querySelectorAll("table.ag-by-space tr.ag-group")].map((item) => item.textContent)
  assert.deepEqual(groups, ["All Spaces, including new ones · 1 agent", "Product · 1 agent", "Research · 1 agent"])
  const rows = [...host.querySelectorAll("table.ag-by-space tbody tr:not(.ag-group)")].map((item) => item.textContent ?? "")
  assert.match(rows[0] ?? "", /Cursor · connected Dec 11.*Older connection.*OAuth.*You.*Read-only.*Write access was not granted/u)
  assert.match(rows[1] ?? "", /Claude Code.*API key.*You.*Read and write/u)
  assert.match(rows[2] ?? "", /Cursor · connected Dec 16.*Not used yet/u)
  assert.doesNotMatch(host.textContent ?? "", /mcp:read/u, "permissions by name, never by code")
  assert.match(host.textContent ?? "", /Only the agents granted all Spaces reach this Space: Support notes\./u)
})

test("revoked agents are behind one link and open their details from there", async () => {
  const host = await mount()
  assert.equal(host.querySelector('table[aria-label="Revoked agents"]'), null)
  await click(buttonIn(host, ".ag-revoked", "Show 2 revoked agents"))
  const table = host.querySelector('table[aria-label="Revoked agents"]')
  assert.equal(table?.querySelectorAll("tbody tr").length, 2)
  await click(table?.querySelector("tbody tr"))
  assert.match(host.querySelector(".ag-detail h3")?.textContent ?? "", /Claude Code\s*Revoked/u)
  assert.equal(buttonIn(host, ".ag-detail", "Revoke access"), undefined)
})

test("a connection without write access offers to connect again, not Allow writes; revoking asks first", async () => {
  const host = await mount()
  await click(host.querySelector('.ag-node[aria-label^="Cursor (connected Dec 11)"]'))
  const detail = host.querySelector(".ag-detail")
  assert.ok(detail)
  assert.match(detail.textContent ?? "", /Publisher\s*Not confirmed\. The agent supplied its own name\./u, "the verification note is quiet and explained")
  assert.match(detail.textContent ?? "", /This agent connected again on Dec 16, 2026/u)
  assert.equal(buttonIn(host, ".ag-detail", "Allow writes"), undefined, "allowing writes would change nothing: the grant has no write scope")
  await click(buttonIn(host, ".ag-detail", /Connect again with write access/u))
  assert.equal(connects, 1)
  await arm(buttonIn(host, ".ag-detail", "Revoke access"))
  assert.deepEqual(writes(), [], "nothing is sent before the confirmation")
  await click(buttonIn(host, ".ag-detail", "Confirm revoke"))
  assert.deepEqual(writes(), ["DELETE /v2/oauth/connections/oac_1"])
  assert.equal(nodes(host).length, 2)
  assert.ok(buttonIn(host, ".ag-revoked", "Show 3 revoked agents"))
})

test("the account switch says how many connections can write and asks before it changes every one", async () => {
  const host = await mount()
  assert.match(host.querySelector(".ag-writes")?.textContent ?? "", /0 of 2 MCP connections can write\. 2 were connected without write access; connect again to grant it\./u)
  await arm(buttonIn(host, ".ag-writes", "Turn off MCP writes"))
  assert.deepEqual(writes(), [])
  await click(buttonIn(host, ".ag-writes", "Confirm: turn off MCP writes"))
  assert.deepEqual(sent.filter((item) => item.method === "PATCH"), [{ method: "PATCH", path: "/v2/oauth/settings", body: { mcp_writes_enabled: false } }])
  assert.match(host.querySelector(".ag-center")?.textContent ?? "", /MCP WRITES OFF/u)
  assert.ok(buttonIn(host, ".ag-writes", "Turn on MCP writes"))
})

test("a deployment without MCP sign-in draws the API key agents alone, without an error", async () => {
  signIn = "absent"
  const host = await mount()
  assert.equal(host.querySelector(".ag-writes"), null)
  assert.equal(host.querySelector('[role="alert"]'), null)
  assert.deepEqual(nodes(host), ["Claude Code: Read and write · API key, Product"])
})

test("Chinese: the same page in Chinese words", async () => {
  const host = await mount("zh")
  assert.match(host.querySelector("#agents-title")?.textContent ?? "", /按 Space 查看 Agent/u)
  assert.ok(nodes(host).some((label) => /^Cursor（12月11日 连接）|^Cursor \(12月11日 连接\)/u.test(label)), nodes(host).join(" | "))
  assert.match(host.textContent ?? "", /显示 2 个已吊销的 Agent/u)
  assert.match(host.textContent ?? "", /2 个 MCP 连接中有 0 个可写入。/u)
})
