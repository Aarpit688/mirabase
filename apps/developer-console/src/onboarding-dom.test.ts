import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

// The first-run pieces that need a DOM: the Space-empty polling, the drop zone, the shared empty state.

type I18n = typeof import("./i18n.ts")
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
let i18n: I18n
let progress: typeof import("./progress.tsx")
let writes: typeof import("./file-writes.tsx")
let empty: typeof import("./modules/kit/GetStartedEmpty.tsx")
let note: typeof import("./first-content.ts")

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-onboarding-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  progress = await server.ssrLoadModule("/src/progress.tsx") as typeof import("./progress.tsx")
  empty = await server.ssrLoadModule("/src/modules/kit/GetStartedEmpty.tsx") as typeof import("./modules/kit/GetStartedEmpty.tsx")
  note = await server.ssrLoadModule("/src/first-content.ts") as typeof import("./first-content.ts")
  writes = await server.ssrLoadModule("/src/file-writes.tsx") as typeof import("./file-writes.tsx")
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

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, "hidden", { value: hidden, configurable: true })
  document.dispatchEvent(new window.Event("visibilitychange") as unknown as Event)
}

function emptySpaceApi() {
  let calls = 0
  let counts: Record<string, number> = { queued: 0, processing: 0, searchable: 0, ready: 0, failed: 0 }
  return {
    api: {
      spaceProcessing: async () => { calls += 1; return { counts } },
      entries: async () => ({ items: [], truncated: false }),
    },
    calls: () => calls,
    arrive: () => { counts = { queued: 0, processing: 0, searchable: 0, ready: 1, failed: 0 } },
  }
}

// One object for every render: the hook re-reads when the board's entries change identity.
const SOURCE = { space: { id: "spc_1" }, snapshot: { entries: [], more: {} }, mergeEntries: () => undefined }
function Probe({ api, awaitingFirst }: { readonly api: unknown; readonly awaitingFirst: boolean }) {
  const source = SOURCE
  progress.useProcessing(api as never, source as never, { awaitingFirst, awaitingFirstMs: 40 })
  return null
}
const wait = (ms: number) => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms) }) })

test("the awaiting-first interval is 10 s", async () => {
  const processing = await server.ssrLoadModule("/src/processing.ts") as typeof import("./processing.ts")
  assert.equal(processing.AWAIT_FIRST_MS, 10_000)
})

test("an empty Space keeps being read while content is awaited, and stops when content arrives", async () => {
  const fake = emptySpaceApi()
  await mount("en", Probe as ComponentType<Props>, { api: fake.api, awaitingFirst: true })
  await wait(250)
  assert.ok(fake.calls() >= 3, `read again and again, got ${String(fake.calls())}`)
  fake.arrive()
  await wait(150)
  const after = fake.calls()
  await wait(250)
  assert.equal(fake.calls(), after, "content arrived and nothing is in flight: stopped")
})

test("a hidden tab is not read; coming back reads again", async () => {
  const fake = emptySpaceApi()
  setHidden(true)
  try {
    await mount("en", Probe as ComponentType<Props>, { api: fake.api, awaitingFirst: true })
    await wait(250)
    assert.equal(fake.calls(), 0)
    await act(async () => { setHidden(false) })
    await wait(100)
    assert.ok(fake.calls() >= 1)
  } finally {
    setHidden(false)
  }
})

test("without awaitingFirst an empty, settled Space is read once", async () => {
  const fake = emptySpaceApi()
  await mount("en", Probe as ComponentType<Props>, { api: fake.api, awaitingFirst: false })
  await wait(250)
  assert.equal(fake.calls(), 1)
})

function DropArea({ enabled, refused }: { readonly enabled: boolean; readonly refused?: () => void }) {
  const drop = writes.useDropZone(enabled, "/", () => undefined, refused)
  return createElement("div", { id: "area", ...drop.handlers })
}
function drag(type: "dragover" | "drop", types: readonly string[]): Event {
  const area = document.getElementById("area") as unknown as HTMLElement
  const event = new window.Event(type, { bubbles: true, cancelable: true }) as unknown as Event
  Object.defineProperty(event, "dataTransfer", { value: { types, files: [], items: [], dropEffect: "none" } })
  area.dispatchEvent(event)
  return event
}

test("a file dropped where writes are off is refused with a message and does not navigate the tab away", async () => {
  let refusals = 0
  await mount("en", DropArea as unknown as ComponentType<Props>, { enabled: false, refused: () => { refusals += 1 } })
  const over = drag("dragover", ["Files"])
  const dropped = drag("drop", ["Files"])
  assert.equal(over.defaultPrevented, true)
  assert.equal(dropped.defaultPrevented, true)
  assert.equal(refusals, 1)
})

test("something that is not a file (text, a row) is left alone when writes are off", async () => {
  let refusals = 0
  await mount("en", DropArea as unknown as ComponentType<Props>, { enabled: false, refused: () => { refusals += 1 } })
  assert.equal(drag("drop", ["text/plain"]).defaultPrevented, false)
  assert.equal(refusals, 0)
})

test("the shared empty state says Mirabase Cloud has no browser upload, and names the one next step", async () => {
  const host = await mount("en", empty.GetStartedEmpty as unknown as ComponentType<Props>, { uploads: false, onboarding: true })
  assert.match(host.textContent ?? "", /Browser upload is not supported/u)
  assert.equal(host.querySelectorAll("a, button").length, 1, "one next step")
  const action = host.querySelector("a.next-link") as unknown as HTMLAnchorElement
  assert.equal(action.getAttribute("href"), "/?start=add")
  assert.equal(action.textContent, "Write a file →")
})

test("the empty Files page of an edition without its own onboarding has no button that comes back to it", async () => {
  // Files: the upload bar sits right above the empty state, so there is no second button that could loop.
  const files = await mount("en", empty.GetStartedEmpty as unknown as ComponentType<Props>, { uploads: true, onboarding: false, here: "files" })
  assert.equal(files.querySelector("a, button"), null)
})

test("on Memory and Knowledge an edition without its own onboarding links to Files", async () => {
  // Memory and Knowledge: the content goes in on the Files page, so link there (not to "/?start=add", which comes back).
  const other = await mount("en", empty.GetStartedEmpty as unknown as ComponentType<Props>, { uploads: true, onboarding: false, here: "other" })
  assert.equal(other.querySelector("a.next-link")?.getAttribute("href"), "/files")
})

test("where the console uploads, the empty state says so instead", async () => {
  const host = await mount("en", empty.GetStartedEmpty as unknown as ComponentType<Props>, { uploads: true, here: "files" })
  assert.match(host.textContent ?? "", /Upload files here/u)
  assert.doesNotMatch(host.textContent ?? "", /not supported/u)
})

test("on a page without the upload bar, the empty state says where uploading is, not \"here\"", async () => {
  const en = await mount("en", empty.GetStartedEmpty as unknown as ComponentType<Props>, { uploads: true, onboarding: false, here: "other" })
  assert.doesNotMatch(en.textContent ?? "", /Upload files here/u)
  assert.match(en.textContent ?? "", /on the Files page/u)
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const zh = await mount("zh", empty.GetStartedEmpty as unknown as ComponentType<Props>, { uploads: true, onboarding: false, here: "other" })
  assert.doesNotMatch(zh.textContent ?? "", /在这里上传/u)
  assert.match(zh.textContent ?? "", /文件页/u)
})

test("a Member is told whom to ask and gets no button", async () => {
  const host = await mount("zh", empty.GetStartedEmpty as unknown as ComponentType<Props>, { manages: false, uploads: false })
  assert.match(host.textContent ?? "", /所有者或管理员/u)
  assert.equal(host.querySelector("a, button"), null)
})

test("the sign-in page and the Overview say the same product sentence", () => {
  for (const language of ["en", "zh"] as const) {
    const t = i18n.translator(language)
    assert.ok(t("login.subtitle").startsWith(t("product.sentence")), language)
    assert.ok(t("login.subtitle").endsWith(t("login.firstSignIn")), language)
  }
})

function NoteProbe({ waiting, arrived, scope }: { readonly waiting: boolean; readonly arrived: boolean; readonly scope: string }) {
  const shown = note.useFirstContentNote(waiting, arrived, scope, 60)
  return createElement("p", { id: "note" }, shown ? "arrived" : "")
}
const noteText = () => document.getElementById("note")?.textContent
async function rerender(props: Props): Promise<void> {
  await act(async () => { root?.render(withLanguage("en", createElement(NoteProbe as unknown as ComponentType<Props>, props))) })
}

test("the first-content line shows when waiting ends because content arrived, even in one batched update, then goes away", async () => {
  await mount("en", NoteProbe as unknown as ComponentType<Props>, { waiting: true, arrived: false, scope: "spc_1" })
  assert.equal(noteText(), "")
  // The poll merges the entries (waiting ends) and the counts in the same tick.
  await rerender({ waiting: false, arrived: true, scope: "spc_1" })
  assert.equal(noteText(), "arrived")
  await wait(120)
  assert.equal(noteText(), "")
})

test("the first-content line does not show for a Space that was never waited on, or when waiting ends without content", async () => {
  await mount("en", NoteProbe as unknown as ComponentType<Props>, { waiting: false, arrived: true, scope: "spc_1" })
  assert.equal(noteText(), "")
  await rerender({ waiting: true, arrived: false, scope: "spc_1" })
  await rerender({ waiting: false, arrived: false, scope: "spc_1" })
  assert.equal(noteText(), "")
  // Opening another Space that already has content is not an arrival.
  await rerender({ waiting: true, arrived: false, scope: "spc_1" })
  await rerender({ waiting: false, arrived: true, scope: "spc_2" })
  assert.equal(noteText(), "")
})
