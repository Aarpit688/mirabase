import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { after, before, beforeEach, test } from "node:test"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

// The ask box: what each outcome draws and when it counts as the guide's third step.

type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "Text", "Event", "KeyboardEvent", "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: typeof import("./i18n.ts")
let AskBox: ComponentType<Props>

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-ask-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as typeof import("./i18n.ts")
  AskBox = (await server.ssrLoadModule("/src/modules/ask/AskBox.tsx") as { AskBox: unknown }).AskBox as ComponentType<Props>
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
async function mount(language: Language, component: ComponentType<Props>, props: Props): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(withLanguage(language, createElement(component, props))) })
  return host
}

type Reply = { readonly status?: number; readonly body: unknown }
function api(handler: (path: string) => Reply) {
  const fetchImpl: typeof fetch = async (input) => {
    const reply = handler(new URL(String(input)).pathname)
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "content-type": "application/json" } })
  }
  return { baseUrl: "https://api.test", fetch: fetchImpl }
}
const CITATION = { citation_id: "c1", entry_id: "ent_1", version_id: "v1", title: "launch.md", path: "/notes/launch.md" }

async function ask(host: HTMLElement, text: string): Promise<void> {
  const input = host.querySelector("input") as unknown as HTMLInputElement
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set
    setter?.call(input, text)
    input.dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event)
  })
  await act(async () => { (host.querySelector("form") as unknown as HTMLFormElement).dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }) as unknown as Event) })
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20) }) })
}

test("an answer shows its source chips and counts as the first ask", async () => {
  let asked = 0
  const host = await mount("en", AskBox, {
    api: api(() => ({ body: { status: "answered", answer: "On Friday [c1].", citations: [CITATION] } })), spaceId: "spc_1", onAsked: () => { asked += 1 },
  })
  await ask(host, "When do we ship?")
  assert.match(host.textContent ?? "", /On Friday/u)
  assert.match(host.textContent ?? "", /Based on 1 source/u)
  assert.equal(host.querySelectorAll(".ask-source").length, 1)
  assert.equal(asked, 1)
})

test("a memory cited by its own text, and a long suggested question, wrap instead of widening a phone's page", async () => {
  const style = document.createElement("style")
  style.textContent = ["./styles.css", "./modules/checklist/checklist.css"].map((file) => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n")
  document.head.appendChild(style)
  try {
    const memory = { citation_id: "c1", entry_id: "ent_2", version_id: "v1", title: "We ship the Quokka release on Friday. Tina owns the launch checklist.", source: "memory" }
    const host = await mount("es", AskBox, { api: api(() => ({ body: { status: "answered", answer: "Tina [c1].", citations: [memory] } })), spaceId: "spc_1", onAsked: () => undefined })
    await ask(host, "Who owns the checklist?")
    const source = host.querySelector(".ask-source")
    assert.equal(source?.textContent, memory.title)
    for (const element of [source, ...host.querySelectorAll(".ask-suggest button")]) {
      assert.equal(window.getComputedStyle(element as never).whiteSpace, "normal", element?.textContent ?? "")
    }
  } finally {
    style.remove()
  }
})

test("an abstention is not a first ask: nothing was answered and no source was shown", async () => {
  let asked = 0
  const host = await mount("en", AskBox, {
    api: api(() => ({ body: { status: "abstained", reason: "no_evidence", answer: "", citations: [] } })), spaceId: "spc_1", onAsked: () => { asked += 1 },
  })
  await ask(host, "What?")
  assert.match(host.textContent ?? "", /Not enough saved content/u)
  assert.equal(asked, 0)
})

test("a timeout is not a content problem: it says to try again", async () => {
  let asked = 0
  const host = await mount("en", AskBox, {
    api: api(() => ({ body: { status: "abstained", reason: "deadline_exceeded", answer: "", citations: [] } })), spaceId: "spc_1", onAsked: () => { asked += 1 },
  })
  await ask(host, "What?")
  assert.match(host.textContent ?? "", /took too long/u)
  assert.doesNotMatch(host.textContent ?? "", /Not enough saved content/u)
  assert.equal(asked, 0)
})

test("without an answer model the passages are shown and count as the first ask", async () => {
  let asked = 0
  const host = await mount("en", AskBox, {
    api: api((path) => path.endsWith("/answer")
      ? { status: 503, body: { error: { code: "answer_not_configured", message: "no model" } } }
      : { body: { data: [{ ...CITATION, text: "Ship on Friday." }] } }),
    spaceId: "spc_1", onAsked: () => { asked += 1 },
  })
  await ask(host, "When?")
  assert.match(host.textContent ?? "", /most relevant passages/u)
  assert.match(host.textContent ?? "", /Ship on Friday/u)
  assert.equal(asked, 1)
})

test("a failed question shows the reason and does not count", async () => {
  let asked = 0
  const host = await mount("en", AskBox, { api: api(() => ({ status: 500, body: { error: { code: "internal", message: "boom" } } })), spaceId: "spc_1", onAsked: () => { asked += 1 } })
  await ask(host, "What?")
  assert.match(host.textContent ?? "", /could not be answered/u)
  assert.equal(asked, 0)
})
