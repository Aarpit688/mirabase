import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, useState, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import { createApi } from "./api.ts"

// The detail card and the Source chain drawer, by keyboard: the card takes focus when it opens and gives it back when it
// closes, and one Esc closes one layer (the palette and the pickers answer first, then the drawer, then the card). Same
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
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let Detail: ComponentType<Props>
let ChainHost: ComponentType<Props>
let ChainButton: ComponentType<Props>

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-detail-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ Detail } = await server.ssrLoadModule("/src/board.tsx") as { Detail: ComponentType<Props> })
  ;({ ChainHost, ChainButton } = await server.ssrLoadModule("/src/pages/SourceChain.tsx") as { ChainHost: ComponentType<Props>; ChainButton: ComponentType<Props> })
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
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)
  assert.ok(found, `no button "${label}"`)
  return found as unknown as HTMLButtonElement
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => { target.focus(); target.click() })
}
async function escape(target: EventTarget = document.body): Promise<KeyboardEvent> {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
  await act(async () => { target.dispatchEvent(event) })
  return event
}

const STAMP = "2026-11-17T08:00:00Z"
const FILE = { id: "ent_a", space_id: "spc_1", title: "a.md", created_at: STAMP, updated_at: STAMP, file: { path: "/a.md", size: 1200, media_type: "text/markdown" }, knowledge: { state: "indexed" } }
const board = { api: { baseUrl: "https://api.test" }, snapshot: { tree: [], entries: [FILE], memories: [], more: {}, truncated: false } }
const api = createApi("https://api.test", async () => new Response(JSON.stringify({ error: { code: "not_found", message: "no" } }), { status: 404, headers: { "content-type": "application/json" } }))

function Page() {
  const [selection, setSelection] = useState<{ kind: "file"; id: string } | undefined>(undefined)
  return createElement(ChainHost, { api }, createElement("div", null,
    createElement("button", { type: "button", onClick: () => { setSelection({ kind: "file", id: "ent_a" }) } }, "row a"),
    createElement(Detail, {
      board, selection, onSelect: setSelection,
      action: createElement(ChainButton, { subject: { kind: "file", entryId: "ent_a", label: "a.md" } }),
    }),
  ))
}
async function mountPage(): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(withLanguage("en", createElement(Page))) })
  return host
}
const open = (host: HTMLElement) => click(button(host, "row a"))
const focused = (): Element | null => document.activeElement

test("the card takes focus when it opens and gives it back to the row when Esc closes it", async () => {
  const host = await mountPage()
  await open(host)
  const card = host.querySelector(".detail")
  assert.ok(card)
  assert.equal(focused()?.tagName, "H3", "focus is on the card's heading")
  assert.ok(card.contains(focused()))
  await escape()
  assert.equal(host.querySelector(".detail"), null)
  assert.equal(focused(), button(host, "row a"))
})

test("the close button gives focus back to the row too", async () => {
  const host = await mountPage()
  await open(host)
  await click(button(host, "Close"))
  assert.equal(host.querySelector(".detail"), null)
  assert.equal(focused(), button(host, "row a"))
})

test("Esc closes the Source chain drawer first and returns focus to its button; a second Esc closes the card", async () => {
  const host = await mountPage()
  await open(host)
  await click(button(host, "Show sources"))
  await act(async () => { await pause(20) })
  assert.ok(host.querySelector(".chain-drawer"), "the drawer opened")
  await escape()
  assert.equal(host.querySelector(".chain-drawer"), null, "the drawer closed")
  assert.ok(host.querySelector(".detail"), "the card is still there")
  assert.equal(focused(), button(host, "Show sources"))
  await escape()
  assert.equal(host.querySelector(".detail"), null)
})

test("an Esc the command palette or a picker already answered closes neither the drawer nor the card", async () => {
  const host = await mountPage()
  await open(host)
  await click(button(host, "Show sources"))
  await act(async () => { await pause(20) })
  // The palette: an input inside a dialog whose own handler calls preventDefault.
  const dialog = document.createElement("div")
  dialog.setAttribute("role", "dialog")
  const input = document.createElement("input")
  dialog.append(input)
  document.body.append(dialog)
  const answered = (event: Event) => { event.preventDefault() }
  document.addEventListener("keydown", answered)
  const event = await escape(input)
  document.removeEventListener("keydown", answered)
  assert.equal(event.defaultPrevented, true)
  assert.ok(host.querySelector(".chain-drawer"), "the drawer stays")
  assert.ok(host.querySelector(".detail"), "the card stays")
  // A picker that answered the same way, with no drawer in the way.
  await escape()
  await escape()
  document.addEventListener("keydown", answered)
  await open(host)
  await escape(document.body)
  document.removeEventListener("keydown", answered)
  assert.ok(host.querySelector(".detail"), "the card stays when something above it took the Esc")
})
