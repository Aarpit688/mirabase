import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import type { Transport } from "./upload.ts"

// Work that would be lost on leaving: a queue of uploads still going and text typed in the editor and not saved. The
// browser is asked before the tab closes (`beforeunload`), the console before it changes page, and the editor's Close
// button asks before it throws the text away. Same environment as `file-writes-dom.test.ts`.

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Writes = typeof import("./file-writes.tsx")

const window = new Window({ url: "https://console.test/files", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLIFrameElement", "Text", "Event",
  "KeyboardEvent", "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
// `navigateTo` changes page with a bare `dispatchEvent(new PopStateEvent(...))`.
Object.defineProperty(globalThis, "dispatchEvent", { value: window.dispatchEvent.bind(window), configurable: true })
Object.defineProperty(globalThis, "scrollTo", { value: () => undefined, configurable: true, writable: true })
Object.defineProperty(globalThis, "PopStateEvent", { value: (window as unknown as Record<string, unknown>)["PopStateEvent"], configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let writes: Writes
let nav: typeof import("./nav.ts")
let CONFIRM_GUARD_MS = 350
let ui: typeof import("./ui.tsx")

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-unsaved-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  writes = await server.ssrLoadModule("/src/file-writes.tsx") as Writes
  nav = await server.ssrLoadModule("/src/nav.ts") as typeof import("./nav.ts")
  ui = await server.ssrLoadModule("/src/ui.tsx") as typeof import("./ui.tsx")
  CONFIRM_GUARD_MS = ui.CONFIRM_GUARD_MS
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
async function mount(language: Language, node: ReactNode): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(withLanguage(language, node)) })
  return host
}
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)
  assert.ok(found, `no button "${label}"`)
  return found as unknown as HTMLButtonElement
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => { target.click() })
}
async function type(field: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
/** Fires `beforeunload` the way the browser does and says whether the page asked to stay. */
function unloadAsks(): boolean {
  const event = new window.Event("beforeunload", { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}
function answerConfirm(answer: boolean): string[] {
  const asked: string[] = []
  ;(window as unknown as { confirm: (message: string) => boolean }).confirm = (message) => { asked.push(message); return answer }
  return asked
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })
const editorTransport = (): Transport => ({
  baseUrl: "https://api.test",
  fetch: async () => new Response("# Notes\n", { headers: { "content-type": "text/plain; charset=utf-8", etag: '"ver_1"', "x-mirabase-upstream-type": "text/markdown" } }),
})

async function openEditor(onClose: () => void): Promise<HTMLElement> {
  const host = await mount("en", createElement(writes.TextEditor, {
    transport: editorTransport(), spaceId: "spc_1", target: { kind: "edit", path: "/notes/a.md" }, onSaved: () => undefined, onClose,
  }))
  for (let i = 0; i < 40 && (host.querySelector("textarea") as unknown as HTMLTextAreaElement | null)?.value !== "# Notes\n"; i += 1) await act(async () => { await pause(25) })
  return host
}

test("the browser is asked before the tab closes only while the editor holds text that was not saved", async () => {
  const host = await openEditor(() => undefined)
  assert.equal(unloadAsks(), false, "nothing typed yet")
  await type(host.querySelector("textarea") as unknown as HTMLTextAreaElement, "# Notes\nmore\n")
  assert.equal(unloadAsks(), true)
  act(() => { root?.unmount() })
  root = undefined
  assert.equal(unloadAsks(), false, "the editor is gone, so is the question")
})

test("Close asks before it throws away unsaved text: Discard changes closes, anything else keeps the editor", async () => {
  let closed = 0
  const host = await openEditor(() => { closed += 1 })
  await click(button(host, "Close"))
  assert.equal(closed, 1, "a clean editor closes at once")

  const dirty = await openEditor(() => { closed += 1 })
  await type(dirty.querySelector("textarea") as unknown as HTMLTextAreaElement, "changed")
  await click(button(dirty, "Close"))
  assert.equal(closed, 1, "the first click only asks")
  assert.ok(button(dirty, "Discard changes"))
  await pause(CONFIRM_GUARD_MS + 20)
  await click(button(dirty, "Discard changes"))
  assert.equal(closed, 2)
})

function UploadQueue({ transport }: { readonly transport: Transport }) {
  const uploads = writes.useUploads(transport, () => undefined)
  return createElement("button", { type: "button", onClick: () => { uploads.add([new File(["x"], "a.md")], "spc_1", "/") } }, "queue")
}

test("the browser is asked while uploads are queued or sending, and not once they have finished", async () => {
  let finish: (() => void) | undefined
  const transport: Transport = {
    baseUrl: "https://api.test",
    fetch: () => new Promise<Response>((resolve) => { finish = () => { resolve(json({ entry: { id: "ent_1" }, version_id: "ver", version_created: true }, 201)) } }),
  }
  const host = await mount("en", createElement(UploadQueue, { transport }))
  assert.equal(unloadAsks(), false)
  await click(button(host, "queue"))
  await act(async () => { await pause(20) })
  assert.equal(unloadAsks(), true, "the file is on its way")
  await act(async () => { finish?.(); await pause(50) })
  assert.equal(unloadAsks(), false, "written")
})

test("changing page inside the console asks first when work would be lost, and stays put on No", async () => {
  const host = await openEditor(() => undefined)
  const here = location.pathname
  await type(host.querySelector("textarea") as unknown as HTMLTextAreaElement, "changed")
  const asked = answerConfirm(false)
  nav.navigateTo("/memory")
  assert.equal(asked.length, 1)
  assert.match(asked[0] ?? "", /unsaved|lose/iu)
  assert.equal(location.pathname, here, "the address did not change")
  answerConfirm(true)
  nav.navigateTo("/memory")
  assert.equal(location.pathname, "/memory")
})

test("with nothing to lose, changing page does not ask", async () => {
  const asked = answerConfirm(false)
  nav.navigateTo("/keys")
  assert.equal(asked.length, 0)
  assert.equal(location.pathname, "/keys")
})

test("the logo asks first too: No keeps the page, Yes goes to the overview", async () => {
  const unsaved = await server.ssrLoadModule("/src/unsaved.ts") as typeof import("./unsaved.ts")
  function Page() {
    unsaved.useUnsavedWork(true, "unsaved text")
    return createElement(ui.Topbar)
  }
  const bar = await mount("en", createElement(Page))
  history.pushState(null, "", "/files")
  const brand = bar.querySelector("a.brand") as unknown as HTMLAnchorElement
  assert.ok(brand)
  const asked = answerConfirm(false)
  await click(brand)
  assert.equal(asked.length, 1)
  assert.equal(location.pathname, "/files", "the logo did not leave the page")
  answerConfirm(true)
  await click(brand)
  assert.equal(location.pathname, "/")
})

test("the browser's Back and Forward ask first too: No restores the address and the page never hears of it", async () => {
  const unsaved = await server.ssrLoadModule("/src/unsaved.ts") as typeof import("./unsaved.ts")
  function Page() {
    unsaved.useUnsavedWork(true, "unsaved text")
    return null
  }
  await mount("en", createElement(Page))
  history.replaceState(null, "", "/files")
  const stop = nav.watchHistory()
  let heard = 0
  const hear = () => { heard += 1 }
  window.addEventListener("popstate", hear)
  try {
    history.pushState(null, "", "/memory")
    const asked = answerConfirm(false)
    window.dispatchEvent(new window.PopStateEvent("popstate"))
    assert.equal(asked.length, 1)
    assert.equal(location.pathname, "/files", "the address went back to the page that is still there")
    assert.equal(heard, 0)
    answerConfirm(true)
    history.pushState(null, "", "/memory")
    window.dispatchEvent(new window.PopStateEvent("popstate"))
    assert.equal(location.pathname, "/memory")
    assert.equal(heard, 1)
  } finally {
    window.removeEventListener("popstate", hear)
    stop()
  }
})

test("refusing Forward leaves the history as it was: no extra entry, and Forward then Yes still lands where it pointed", async () => {
  let dirty = false
  const unsaved = await server.ssrLoadModule("/src/unsaved.ts") as typeof import("./unsaved.ts")
  function Page() {
    unsaved.useUnsavedWork(dirty, "unsaved text")
    return null
  }
  history.replaceState(null, "", "/files")
  const stop = nav.watchHistory()
  let heard = 0
  const hear = () => { heard += 1 }
  try {
    nav.navigateTo("/memory")
    history.back()
    await historySettled()
    assert.equal(location.pathname, "/files")
    const length = history.length
    dirty = true
    await mount("en", createElement(Page))
    window.addEventListener("popstate", hear)
    const asked = answerConfirm(false)
    history.forward()
    await historySettled()
    assert.equal(asked.length, 1)
    assert.equal(location.pathname, "/files", "the address went back to the page that is still there")
    assert.equal(history.length, length, "refusing added no history entry")
    assert.equal(heard, 0, "the page never heard of the refused move, nor of the way back")
    const again = answerConfirm(true)
    history.forward()
    await historySettled()
    assert.equal(again.length, 1)
    assert.equal(location.pathname, "/memory", "Forward still points where it did")
    assert.equal(history.length, length)
  } finally {
    window.removeEventListener("popstate", hear)
    stop()
  }
})

/** Back, Forward and `history.go` finish later, as in a browser. */
async function historySettled(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 30) }) })
}

test("a link to the page you are on is not a way out: it does not ask, even with unsaved text", async () => {
  const host = await openEditor(() => undefined)
  await type(host.querySelector("textarea") as unknown as HTMLTextAreaElement, "changed")
  history.replaceState(null, "", "/files")
  const asked = answerConfirm(false)
  nav.navigateTo("/files?select=file%3Aent_md&preview=1")
  assert.equal(asked.length, 0)
  assert.equal(location.search, "?select=file%3Aent_md&preview=1")
})
