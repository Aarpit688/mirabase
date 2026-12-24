// A key on screen (`ShownKey` of pages/KeyPanels.tsx): it hides itself after its time. And the key the console makes for
// the first setup. Asking for a key again is in agents-dom.test.ts, making one in new-key-dom.test.ts.
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, defaultClientConditions, defaultServerConditions, type ViteDevServer } from "vite"

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "http://127.0.0.1:4011/agents", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "SVGElement", "HTMLButtonElement", "HTMLInputElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver", "ResizeObserver", "dispatchEvent", "CSS", "matchMedia",
] as const
for (const name of DOM_GLOBALS) {
  const value = (window as unknown as Record<string, unknown>)[name]
  Object.defineProperty(globalThis, name, { value: typeof value === "function" && !/^[A-Z]/u.test(name) ? value.bind(window) : value, configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const TOKEN = `mb_live_test_${"x".repeat(32)}`
const KEY = { prefix: "mb_live_abcd", capabilities: ["knowledge:read"], created_at: "2026-12-01T00:00:00Z" }
const SHOWN = { ...KEY, id: "key_shown", name: "laptop", revealable: true, token: TOKEN }

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let ShownKey: ComponentType<Props>

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({
    mode: "selfhost",
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true },
    cacheDir: "node_modules/.vite/test-key-reveal-dom",
    resolve: { conditions: ["mirabase-local", ...defaultClientConditions] },
    ssr: { resolve: { conditions: ["mirabase-local", ...defaultServerConditions] } },
  })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ ShownKey } = await server.ssrLoadModule("/src/pages/KeyPanels.tsx") as { ShownKey: ComponentType<Props> })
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
  document.body.innerHTML = '<main id="main"><div id="root"></div></main>'
})

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
const settle = async () => { await act(async () => { await pause(30) }) }

async function mount(page: ComponentType<Props>, props: Props, language: Language = "en"): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  await act(async () => {
    root?.render(createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, createElement(page, props)))
  })
  await settle()
  return host
}

test("a shown key hides itself after its time", async () => {
  // The panel's own timer is caught and fired by hand. With a real one, a slow machine can hide the key before the
  // first check runs.
  const hideAfterMs = 60_123
  const realSetTimeout = globalThis.setTimeout
  const caught: (() => void)[] = []
  globalThis.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms !== hideAfterMs) return realSetTimeout(run, ms, ...rest)
    caught.push(run)
    return realSetTimeout(() => {}, 0)
  }) as typeof setTimeout
  try {
    let hidden = 0
    const host = await mount(ShownKey, { shown: SHOWN, hideAfterMs, onHide: () => { hidden += 1 } })
    assert.equal(host.querySelector("pre code")?.textContent, TOKEN)
    assert.equal(hidden, 0)
    assert.ok(caught.length > 0, "the panel starts a timer of hideAfterMs")
    await act(async () => { caught.at(-1)?.() })
    assert.equal(hidden, 1)
  } finally {
    globalThis.setTimeout = realSetTimeout
  }
})

test("the setup dialog's key: the New key form's capabilities, never Manage Spaces, and it expires in 90 days", async () => {
  const panels = await server.ssrLoadModule("/src/pages/KeyPanels.tsx") as typeof import("./pages/KeyPanels.tsx")
  const key = panels.setupKey("prn_1", "First key", new Date("2026-12-19T10:00:00Z"))
  assert.deepEqual(key.grant_capabilities, panels.FORM_CAPABILITIES)
  assert.ok(!key.grant_capabilities.includes("knowledge:manage"))
  assert.equal(key.expires_at, "2027-03-19T10:00:00.000Z")
  assert.equal(key.name, "First key")
})
