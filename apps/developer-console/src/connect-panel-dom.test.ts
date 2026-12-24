// "Connect agent" as a page draws it: the prompt first, a client's steps with the address alone where agents sign in, a
// key of its own where they do not, and the line that waits for the first request.
import assert from "node:assert/strict"
import { act } from "react"
import { after, before, beforeEach, test } from "node:test"

import type { AgentKeyRequest } from "./connect-agent.ts"
import { click, control, has, json, PAGE_PROPS, SPACE, startKit, text, until, type Kit, type Language } from "./pages/files/test-kit.ts"

const SESSION = { account_id: "a", tenant_id: "t", principal_id: "prn_me", role: "owner", providers: [], current_terms_version: "", terms_accepted: true, created_at: "" }
const TOKEN = "mb_live_secret_0123456789"
let kit: Kit
let ConnectPanel: unknown
let copied: string[] = []
before(async () => {
  kit = await startKit("connect-panel")
  ConnectPanel = (await kit.load<{ ConnectPanel: unknown }>("/src/pages/agents/ConnectPanel.tsx")).ConnectPanel
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { copied.push(value) } } })
})
after(async () => { await kit.close() })
beforeEach(() => { copied = [] })

type Setup = { start?: string; signIn?: boolean; allowKey?: boolean; language?: Language; spaces?: unknown[]; keys?: string[]; issueError?: Error; own?: boolean; spacesFail?: boolean }
async function open({ start = "1", signIn = false, allowKey = true, language = "en", spaces = [SPACE], keys = [], issueError, own = false, spacesFail = false }: Setup = {}) {
  kit.reset(`/agents?connect=${start}`)
  const asked: AgentKeyRequest[] = []
  const calls = { issued: 0, closed: 0, opened: [] as unknown[] }
  const log: { rows: unknown[] } = { rows: [] }
  const connections: { rows: unknown[] } = { rows: [] }
  const engine = kit.engine({ routes: {
    "GET /v2/spaces": spacesFail ? 500 : () => json({ data: spaces }),
    "GET /v2/api-keys": () => json({ data: keys.map((name) => ({ id: name, name, prefix: "mb", capabilities: [], created_at: "" })) }),
    "GET /v2/request-logs": () => json({ data: log.rows }),
    "GET /v2/oauth/connections": () => json({ data: connections.rows }),
  } })
  const props = {
    ...PAGE_PROPS, api: engine.api, session: SESSION, spaceId: SPACE.id, start, signIn, allowKey,
    onClose: () => { calls.closed += 1 }, onIssued: () => { calls.issued += 1 }, onOpenAgent: (what: unknown) => { calls.opened.push(what) },
    ...(own ? {} : { issue: async (request: AgentKeyRequest) => { asked.push(request); if (issueError !== undefined) throw issueError; return { name: request.name, token: TOKEN, keyId: "key_new", personal: false } } }),
  }
  const host = await kit.mount(language, ConnectPanel, props)
  const tile = (id: string) => host.querySelector(`[data-option="${id}"]`) as HTMLElement
  return { host, engine, asked, calls, log, connections, tile }
}
const select = async (host: Element, label: string, value: string) => {
  const field = [...host.querySelectorAll("label")].find((item) => item.textContent === label)
  const box = host.querySelector(`[id="${field?.getAttribute("for") ?? ""}"]`) as HTMLSelectElement
  await act(async () => { box.value = value; box.dispatchEvent(new Event("change", { bubbles: true }) as unknown as globalThis.Event) })
}

test("the prompt comes first; copying it creates nothing", async () => {
  const { host, engine, asked } = await open({ signIn: true })
  const button = control("Copy prompt for your agent", host)
  assert.equal(button.getAttribute("data-primary"), null, "outlined: the page bar has the one filled button")
  assert.ok(button.compareDocumentPosition(host.querySelector('[role="radiogroup"]') as Element) & 4, "before the clients")
  await click(button)
  assert.match(copied[0] ?? "", /^Connect yourself to Mirabase\./u)
  assert.doesNotMatch(copied[0] ?? "", /mb_live/u)
  assert.equal(engine.requests.some((request) => !request.startsWith("GET ")), false)
  assert.deepEqual(asked, [])
})

test("every client has a tile, with My own code last; a tile writes the choice to the address", async () => {
  const { host, tile } = await open({ signIn: true })
  const names = [...host.querySelectorAll('.x-con-tiles [role="radio"]')].map((item) => item.textContent)
  assert.deepEqual(names, ["Claude", "ChatGPT", "Claude Code", "Cursor", "VS Code", "Codex", "Devin Desktop (formerly Windsurf)", "Other MCP clients", "My own code"])
  assert.equal(host.querySelector('.x-con-tiles [aria-checked="true"]') === null, true, "nothing is chosen yet")
  await click(tile("cursor"))
  assert.equal(new URLSearchParams(location.search).get("connect"), "cursor")
})

test("with sign-in every client gets the address alone, and the entry is not spelled out twice", async () => {
  for (const start of ["claude", "chatgpt", "claude-code", "cursor", "vscode", "codex", "windsurf", "other"]) {
    const { host, engine } = await open({ start, signIn: true })
    const page = text(host)
    assert.match(page, /https:\/\/api\.test\/mcp/u, start)
    const code = [...host.querySelectorAll("pre")].map((item) => item.textContent).join("\n")
    // Every address in the code is the endpoint itself, not one that only holds it.
    const addresses = code.match(/https?:\/\/[^\s"'\\]+/gu) ?? []
    assert.deepEqual([...new Set(addresses)], ["https://api.test/mcp"], start)
    assert.doesNotMatch(code, /Bearer|Authorization/u, start)
    assert.match(page, /You choose the Spaces when you sign in/u, start)
    assert.equal(host.querySelectorAll('select, [data-option="read"]').length, 0, `${start}: no control that would do nothing`)
    assert.ok(page.split('"mcpServers"').length <= 2, `${start}: one entry`)
    assert.equal(engine.requests.some((request) => request.includes("/v2/api-keys")), false, start)
    if (start === "vscode") assert.ok(page.includes("Add to ~/.copilot/mcp-config.json"))
    if (start === "windsurf") assert.ok(page.includes("Add to ~/.config/devin/mcp_config.json"))
    if (start === "cursor") assert.match(control("Add to Cursor", host).getAttribute("href") ?? "", /^https:\/\/cursor\.com\/en\/install-mcp\?name=mirabase&config=/u)
  }
})

test("a client that signs in may use a key instead, and go back; ChatGPT has no key", async () => {
  const { host } = await open({ start: "cursor", signIn: true })
  await click(control("Use an API key instead", host))
  await until("the key step", () => has("Create key and copy", host))
  await click(control("Sign in instead", host))
  assert.match(text(host), /You choose the Spaces when you sign in/u)
  const chatgpt = await open({ start: "chatgpt", signIn: true })
  assert.equal(has("Use an API key instead", chatgpt.host), false)
  const selfHosted = await open({ start: "chatgpt" })
  assert.match(text(selfHosted.host), /ChatGPT cannot connect to this engine/u)
  assert.doesNotMatch(text(selfHosted.host), /steps below/u, "there are none")
  assert.equal(has("Create key and copy", selfHosted.host), false)
})

test("a key for one client: named after it, for the Space in view, reading unless more is chosen", async () => {
  const day = new Date().toISOString().slice(0, 10)
  const { host, asked, calls, log, engine } = await open({ start: "claude-code", keys: [`Agent · claude-code · ${day}`] })
  await until("the free name", () => text(host).includes(`Agent · claude-code · ${day} (2)`))
  assert.doesNotMatch(text(host), /[Ss]ign in|OAuth/u)
  await click(control("Create key and copy", host))
  await until("the key", () => text(host).includes(TOKEN))
  assert.deepEqual(asked, [{ name: `Agent · claude-code · ${day} (2)`, space_ids: [SPACE.id], role: "viewer" }])
  assert.equal(calls.issued, 1)
  assert.match(copied[0] ?? "", /^claude mcp add .*'https:\/\/api\.test\/mcp\?toolsets=core,memory'/u)
  assert.ok(copied[0]?.includes(TOKEN))
  assert.match(text(host), /Created·Reads Docs/u)
  assert.doesNotMatch(text(host), /Expires/u, "no date is claimed for a key that was made without one")
  assert.equal((document.activeElement as unknown as Element | null)?.classList.contains("x-con-secret"), true)
  await until("the wait", () => engine.requests.some((request) => request.startsWith("GET /v2/request-logs?key_id=key_new")))
  assert.match(text(host), /Waiting for the first request …checks every 3 s/u)
  log.rows = [{ created_at: new Date().toISOString(), client: "mcp" }]
  await until("the first request", () => /Connected\. First request/u.test(text(host)), 200)
  await click(control("Open agent", host))
  assert.deepEqual(calls.opened, [{ keyId: "key_new" }])
  assert.equal(`${location.href}${JSON.stringify({ ...localStorage })}${JSON.stringify({ ...sessionStorage })}`.includes(TOKEN), false)
})

test("without sign-in the one text carries a key made with the access in view", async () => {
  const { host, asked } = await open({})
  await until("the Spaces", () => host.querySelector("select") !== null)
  await click(host.querySelector('[data-option="write"]') as Element)
  await select(host, "Writes", "editor_confirm")
  await click(control("Create key and copy prompt", host))
  await until("the key", () => text(host).includes(TOKEN))
  assert.equal(asked[0]?.role, "editor_confirm")
  assert.match(copied[0] ?? "", /^Connect yourself to Mirabase with the API key below\./u)
  assert.ok(copied[0]?.includes(TOKEN))
  await click(control("Connect another agent", host))
  assert.equal(text(host).includes(TOKEN), false, "the key is gone")
})

test("writes that wait for review are taken away where the engine cannot do it, and nothing was made", async () => {
  const { AgentKeysUnavailable } = await kit.load<typeof import("./connect-agent.ts")>("/src/connect-agent.ts")
  const { host, calls } = await open({ start: "cursor", issueError: new AgentKeysUnavailable("review") })
  await until("the Spaces", () => host.querySelector("select") !== null)
  await click(host.querySelector('[data-option="write"]') as Element)
  const offered = () => [...host.querySelectorAll("option")].map((item) => item.getAttribute("value"))
  if (offered().includes("editor_review")) await select(host, "Writes", "editor_review")
  await click(control("Create key and copy", host))
  await until("the reason", () => host.querySelector('[role="alert"]') !== null)
  assert.equal(offered().includes("editor_review"), false)
  assert.equal(calls.issued, 0)
  assert.deepEqual(copied, [])
})

test("a key of the person carries 90 days, and says so", async () => {
  const { host, engine } = await open({ start: "codex", own: true })
  engine.routes["POST /v2/api-keys"] = () => json({ id: "key_mine", name: "x", prefix: "mb", capabilities: ["knowledge:read"], created_at: "", token: TOKEN }, 201)
  await until("the Spaces", () => host.querySelector("select") !== null)
  await click(control("Create key and copy", host))
  await until("the key", () => text(host).includes(TOKEN))
  const body = engine.bodies.find((item) => item.route === "POST /v2/api-keys")?.body as { expires_at: string; allowed_space_ids: string[] }
  assert.equal(Math.round((Date.parse(body.expires_at) - Date.now()) / 86_400_000), 90)
  assert.deepEqual(body.allowed_space_ids, [SPACE.id])
  assert.match(text(host), /Expires /u)
  assert.match(text(host), /This key acts as you/u)
})

test("My own code: a key, then the variable, the first call and the wait", async () => {
  const { host, engine } = await open({ start: "code", signIn: true })
  engine.routes["POST /v2/api-keys"] = () => json({ id: "key_code", name: "My own code", prefix: "mb", capabilities: ["knowledge:read"], created_at: "", token: TOKEN }, 201)
  await until("the Spaces", () => host.querySelector("select") !== null)
  await click(control("Create key and copy", host))
  await until("the key", () => text(host).includes(TOKEN))
  assert.deepEqual(copied, [TOKEN])
  assert.deepEqual([...host.querySelectorAll(".x-con-step h3")].map((item) => item.textContent), ["Set the variable", "Make the first call", "First request"])
  assert.match(text(host), /v2\/spaces\/col_1\/files/u)
})

test("a person who may not create keys: sign-in still works; without it they are told who can", async () => {
  const code = await open({ start: "code", signIn: true, allowKey: false })
  assert.match(text(code.host), /An Owner or Admin can create API keys\./u)
  assert.doesNotMatch(text(code.host), /Create one below/u)
  const cursor = await open({ start: "cursor", signIn: true, allowKey: false })
  assert.equal(has("Use an API key instead", cursor.host), false)
  await click(control("Copy prompt for your agent", cursor.host))
  assert.match(copied[0] ?? "", /I chose to sign in with OAuth/u)
  const none = await open({ start: "cursor", allowKey: false })
  assert.match(text(none.host), /An Owner or Admin can create one\./u)
  assert.equal([...none.host.querySelectorAll("button")].some((item) => /[Cc]reate/u.test(item.textContent ?? "")), false)
  assert.equal(none.engine.requests.some((request) => request.includes("api-keys")), false)
})

test("a new sign-in is seen, first without a request", async () => {
  const { host, connections, calls } = await open({ start: "claude-code", signIn: true })
  await until("the first look", () => host.querySelector('[data-testid="first-request"]') !== null)
  connections.rows = [{ id: "con_1", principal_id: "prn_me", status: "active", created_at: "2026-12-23T10:00:00Z" }]
  await until("the connection", () => text(host).includes("Connected. No request yet."), 200)
  assert.equal(calls.issued, 1, "the list beside the panel is read again")
  await click(control("Open agent", host))
  assert.deepEqual(calls.opened, [{ connectionId: "con_1" }])
})

test("a hidden tab does not ask whether the first request arrived", async (t) => {
  let seen: "visible" | "hidden" = "visible"
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen })
  t.after(() => { seen = "visible" })
  const { host, engine } = await open({ start: "claude-code", signIn: true })
  await until("the first look", () => host.querySelector('[data-testid="first-request"]') !== null)
  const looks = () => engine.requests.filter((request) => request.startsWith("GET /v2/oauth/connections")).length
  await until("one look", () => looks() > 0)
  seen = "hidden"
  const before = looks()
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 3400) }) })
  assert.equal(looks(), before)
  seen = "visible"
  await until("it asks again", () => looks() > before, 200)
})

test("no Space, and Spaces that could not be read, are said; nothing can be created", async () => {
  const empty = await open({ start: "cursor", spaces: [] })
  await until("the reason", () => text(empty.host).includes("Create a Space first."))
  await click(control("Create key and copy", empty.host))
  assert.deepEqual(empty.asked, [])
  const failed = await open({ start: "cursor", spacesFail: true })
  await until("the reason", () => /The Spaces could not be read/u.test(text(failed.host)))
  failed.engine.routes["GET /v2/spaces"] = () => json({ data: [SPACE] })
  await click(control("Retry", failed.host))
  await until("the Spaces", () => failed.host.querySelector("select") !== null)
})

test("Chinese and Spanish have their own words", async () => {
  const zh = await open({ start: "codex", language: "zh" })
  await until("the Spaces", () => zh.host.querySelector("select") !== null)
  assert.ok(has("创建 Key 并复制", zh.host))
  const es = await open({ start: "cursor", signIn: true, language: "es" })
  assert.match(text(es.host), /Al iniciar sesión eliges los Spaces/u)
})
