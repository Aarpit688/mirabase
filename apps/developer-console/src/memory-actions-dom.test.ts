import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import { createApi, type Space } from "./api.ts"

// Confirm, reject, correct, forget and restore a memory from its card: real clicks, real requests to a fake engine, and
// the buttons that the session's capabilities do not allow shown disabled with the reason. Same environment as
// `delete-dom.test.ts`.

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
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let MemoryActions: ComponentType<Props>
let Detail: ComponentType<Props>
let CONFIRM_GUARD_MS = 350

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-memory-actions-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ CONFIRM_GUARD_MS } = await server.ssrLoadModule("/src/ui.tsx") as { CONFIRM_GUARD_MS: number })
  ;({ MemoryActions } = await server.ssrLoadModule("/src/memory-actions.tsx") as { MemoryActions: ComponentType<Props> })
  ;({ Detail } = await server.ssrLoadModule("/src/board.tsx") as { Detail: ComponentType<Props> })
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
})

function withLanguage(language: Language, node: ReactNode): ReactNode {
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  return createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, node)
}
async function mount(language: Language, props: Props): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(withLanguage(language, createElement(MemoryActions, props))) })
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
function buttons(host: HTMLElement, label: string): HTMLButtonElement[] {
  return [...host.querySelectorAll("button")].filter((item) => item.textContent?.trim() === label) as unknown as HTMLButtonElement[]
}
function button(host: HTMLElement, label: string, within?: string): HTMLButtonElement {
  const found = buttons(host, label).find((item) => within === undefined || item.closest(within) !== null)
  assert.ok(found, `no button "${label}"`)
  return found
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => { target.click() })
}

const SPACE: Space = { id: "spc_1", name: "Docs", is_default: true, access_role: "owner", created_at: "2026-11-01T00:00:00Z" }
const STAMP = "2026-11-17T08:00:00Z"
const ALL_CAPS = ["knowledge:read", "knowledge:write", "memory:confirm"]
function memory(id: string, status: string, text = "Prefers tabs over spaces") {
  return { id, kind: "preference", status, text, pinned: false, created_at: STAMP, updated_at: STAMP }
}

type Call = { readonly method: string; readonly path: string; readonly body: unknown }
function fakeBackend(capabilities: readonly string[] = ALL_CAPS) {
  const calls: Call[] = []
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = (init?.method ?? "GET").toUpperCase()
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown
    const route = `${method} ${url.pathname}`
    if (route === "GET /v2/whoami") return json({ tenant_id: "t", principal: { id: "prn_me" }, effective_capabilities: capabilities })
    calls.push({ method, path: url.pathname, body })
    if (/^POST \/v2\/memories\/[^/]+\/review$/u.test(route)) return json(memory("mem_1", (body as { decision: string }).decision === "confirm" ? "confirmed" : "rejected"))
    if (/^POST \/v2\/memories\/[^/]+\/correct$/u.test(route)) return json(memory("mem_2", "confirmed", (body as { text: string }).text))
    if (/^DELETE \/v2\/memories\/[^/]+$/u.test(route)) return json({ memory_id: url.pathname.split("/").at(-1), status: "forgotten", restorable: !url.pathname.includes("/mem_") })
    if (/^POST \/v2\/memories\/[^/]+\/restore$/u.test(route)) return json({ memory_id: "mem_1", status: "restored" })
    return json({ error: { code: "not_found", message: route } }, 404)
  }
  return { api: createApi("https://api.test", fetchImpl), calls }
}

type Harness = { readonly host: HTMLElement; readonly calls: Call[]; readonly changed: () => number; readonly selected: unknown[]; readonly notices: { text: string; undo?: () => Promise<void> }[] }
async function open(m: ReturnType<typeof memory>, capabilities?: readonly string[], language: Language = "en"): Promise<Harness> {
  const { api, calls } = fakeBackend(capabilities)
  let changes = 0
  const selected: unknown[] = []
  const notices: { text: string; undo?: () => Promise<void> }[] = []
  const host = await mount(language, {
    api, space: SPACE, memory: m,
    onChanged: () => { changes += 1 }, onSelect: (value: unknown) => { selected.push(value) }, notify: (notice: { text: string; undo?: () => Promise<void> }) => { notices.push(notice) },
  })
  await act(async () => { await pause(20) })
  return { host, calls, changed: () => changes, selected, notices }
}

test("a candidate is confirmed or rejected from its card, then the list is read again", async () => {
  const { host, calls, changed, notices } = await open(memory("mem_1", "candidate"))
  await click(button(host, "Confirm"))
  await until("review", () => calls.length === 1)
  assert.deepEqual(calls[0], { method: "POST", path: "/v2/memories/mem_1/review", body: { decision: "confirm" } })
  assert.equal(changed(), 1)
  assert.equal(notices[0]?.text, "Memory confirmed.")
  await click(button(host, "Reject"))
  await until("second review", () => calls.length === 2)
  assert.deepEqual(calls[1]?.body, { decision: "reject" })
  assert.equal(notices[1]?.text, "Memory rejected.")
})

test("a confirmed memory offers Correct and Forget but not Confirm or Reject", async () => {
  const { host } = await open(memory("mem_1", "confirmed"))
  assert.equal(buttons(host, "Confirm").length, 0)
  assert.equal(buttons(host, "Reject").length, 0)
  assert.equal(buttons(host, "Correct").length, 1)
  assert.equal(buttons(host, "Forget").length, 1)
})

test("Correct opens the text in a field, posts the new text and selects the memory that comes back", async () => {
  const { host, calls, selected, changed } = await open(memory("mem_1", "confirmed"))
  await click(button(host, "Correct"))
  const field = host.querySelector("textarea") as unknown as HTMLTextAreaElement
  assert.ok(field)
  assert.equal(field.value, "Prefers tabs over spaces")
  assert.equal(document.activeElement, field)
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set
    setter?.call(field, "Prefers spaces over tabs")
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await click(button(host, "Save correction"))
  await until("correct", () => calls.length === 1)
  assert.deepEqual(calls[0], { method: "POST", path: "/v2/memories/mem_1/correct", body: { text: "Prefers spaces over tabs" } })
  assert.equal(changed(), 1)
  await until("selection", () => selected.length === 1)
  assert.deepEqual(selected[0], { kind: "memory", id: "mem_2", memory: memory("mem_2", "confirmed", "Prefers spaces over tabs") })
})

test("Forget asks first, forgets, closes the card and the notice restores it", async () => {
  const { host, calls, selected, notices, changed } = await open(memory("ent_x", "confirmed"))
  await click(button(host, "Forget"))
  const panel = host.querySelector(".confirm-panel")
  assert.ok(panel)
  assert.match(panel.textContent ?? "", /restore it for a limited time/u)
  assert.equal(calls.length, 0, "nothing is sent before the confirmation")
  await pause(CONFIRM_GUARD_MS + 20)
  await click(button(host, "Forget", ".confirm-panel"))
  await until("delete", () => calls.length === 1)
  assert.deepEqual(calls[0], { method: "DELETE", path: "/v2/memories/ent_x", body: undefined })
  await until("close", () => selected.length === 1)
  assert.equal(selected[0], undefined)
  assert.equal(changed(), 1)
  assert.equal(notices[0]?.text, "Memory forgotten.")
  await act(async () => { await notices[0]?.undo?.() })
  assert.deepEqual(calls[1], { method: "POST", path: "/v2/memories/ent_x/restore", body: undefined })
  assert.equal(changed(), 2)
})

test("an account memory is erased for good: no restore is offered and the panel says so", async () => {
  const { host, notices, calls } = await open(memory("mem_1", "confirmed"))
  await click(button(host, "Forget"))
  assert.match(host.querySelector(".confirm-panel")?.textContent ?? "", /cannot be undone/u)
  await pause(CONFIRM_GUARD_MS + 20)
  await click(button(host, "Forget", ".confirm-panel"))
  await until("delete", () => calls.length === 1)
  await until("notice", () => notices.length === 1)
  assert.equal(notices[0]?.undo, undefined)
})

test("without memory:confirm the review and correct buttons are disabled and say why; without knowledge:write so is Forget", async () => {
  const { host } = await open(memory("ent_x", "candidate"), ["knowledge:read"])
  for (const label of ["Confirm", "Reject", "Correct", "Forget"]) assert.equal(button(host, label).disabled, true, `${label} is disabled`)
  assert.match(host.textContent ?? "", /Requires the memory:confirm capability\./u)
  assert.match(host.textContent ?? "", /Your role cannot forget memories in this Space\./u)
})

test("a failed request is said on the card and the card stays", async () => {
  const { api } = fakeBackend()
  const failing = { ...api, reviewMemory: async () => { throw new Error("boom") } }
  const host = await mount("en", { api: failing, space: SPACE, memory: memory("mem_1", "candidate"), onChanged: () => undefined, onSelect: () => undefined, notify: () => undefined })
  await click(button(host, "Confirm"))
  await until("error", () => host.querySelector('[role="alert"]') !== null)
  assert.match(host.querySelector('[role="alert"]')?.textContent ?? "", /boom|went wrong|failed/iu)
})

test("the memory card of the Memory page carries the actions; a card without a place to announce them does not", async () => {
  const { api } = fakeBackend()
  const candidate = memory("mem_1", "candidate")
  const board = { api, space: SPACE, snapshot: { tree: [], entries: [], memories: [candidate], more: {}, truncated: false }, refreshMemories: () => undefined }
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  const selection = { kind: "memory", id: "mem_1" }
  await act(async () => { root?.render(withLanguage("en", createElement(Detail, { board, selection, onSelect: () => undefined, notify: () => undefined }))) })
  assert.equal(buttons(host, "Confirm").length, 1)
  await act(async () => { root?.render(withLanguage("en", createElement(Detail, { board, selection, onSelect: () => undefined }))) })
  assert.equal(buttons(host, "Confirm").length, 0)
})

test("Esc in the Correct field closes only the form: the card stays open and the typed text is dropped", async () => {
  const { api } = fakeBackend()
  const board = { api, space: SPACE, snapshot: { tree: [], entries: [], memories: [memory("mem_1", "confirmed")], more: {}, truncated: false }, refreshMemories: () => undefined }
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  const selected: unknown[] = []
  await act(async () => { root?.render(withLanguage("en", createElement(Detail, { board, selection: { kind: "memory", id: "mem_1" }, onSelect: (value: unknown) => { selected.push(value) }, notify: () => undefined }))) })
  await click(button(host, "Correct"))
  const field = host.querySelector("textarea") as unknown as HTMLTextAreaElement
  assert.ok(field)
  const event = new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
  await act(async () => { field.dispatchEvent(event as unknown as Event) })
  assert.deepEqual(selected, [], "the card was not closed")
  assert.equal(host.querySelector("textarea"), null, "the form closed")
  assert.equal(buttons(host, "Correct").length, 1)
})
