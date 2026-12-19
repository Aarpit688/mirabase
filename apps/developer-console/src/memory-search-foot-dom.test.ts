import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import type { Space } from "./api.ts"

// The Memory page's list footer while a search narrows a fully loaded Space: it counts what the search leaves, and says
// how many there are in all, instead of repeating the unfiltered total beside a filtered list. Same environment as
// `board-states-dom.test.ts`.

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/memory", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLIFrameElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver", "PopStateEvent", "dispatchEvent", "addEventListener", "removeEventListener",
  "ResizeObserver", "matchMedia", "scrollTo",
] as const
for (const name of DOM_GLOBALS) {
  const value = (window as unknown as Record<string, unknown>)[name]
  Object.defineProperty(globalThis, name, { value: typeof value === "function" && !/^[A-Z]/u.test(name) ? value.bind(window) : value, configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let MemoryGraph: ComponentType<Props>

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-memory-search-foot-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  await server.ssrLoadModule("/src/graph-layout.ts")
  ;({ MemoryGraph } = await server.ssrLoadModule("/src/pages/DataView.tsx") as { MemoryGraph: ComponentType<Props> })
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
  history.replaceState(null, "", "/memory")
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
})

function withLanguage(language: Language, node: ReactNode): ReactNode {
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  return createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, node)
}

const SPACE: Space = { id: "spc_1", name: "Docs", is_default: true, access_role: "owner", created_at: "2026-11-01T00:00:00Z" }
const STAMP = "2026-11-17T08:00:00Z"
const memory = (id: string, text: string) => ({ id, kind: "fact", status: "confirmed", text, pinned: false, created_at: STAMP, updated_at: STAMP })
const MEMORIES = [memory("mem_1", "Prefers tabs over spaces"), memory("mem_2", "Lives in Lisbon"), memory("mem_3", "Dinner is at seven")]

async function search(language: Language, term: string): Promise<{ readonly before: string; readonly after: string }> {
  const board = { api: {}, space: SPACE, snapshot: { tree: [], entries: [], memories: MEMORIES, more: {}, truncated: false }, loadingMore: undefined, loadMore: () => undefined }
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(withLanguage(language, createElement(MemoryGraph, { board, selection: undefined, onSelect: () => undefined, withTable: true }))) })
  const foot = () => (host.querySelector(".view-foot")?.textContent ?? "").replace(/\s+/gu, " ").trim()
  const first = foot()
  const box = host.querySelector('input[type="search"], input') as unknown as HTMLInputElement
  assert.ok(box, "no search box")
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set
    setter?.call(box, term)
    box.dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event)
  })
  return { before: first, after: foot() }
}

test("searching a fully loaded Space counts what the search leaves, not the unfiltered total", async () => {
  const { before: unfiltered, after } = await search("en", "tabs")
  assert.equal(unfiltered, "3 memories")
  assert.equal(after, "Showing 1 of 3 memories")
})

test("the Chinese footer says the same", async () => {
  const { before: unfiltered, after } = await search("zh", "Lisbon")
  assert.equal(unfiltered, "共 3 条记忆")
  assert.equal(after, "显示 1 / 3 条记忆")
})
