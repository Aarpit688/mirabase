// The inspector (x/Inspector.tsx) beside a list: docked from 1280 px, a modal sheet below (focus inside, the list
// inert, the scrim closes), the focus back on the row when it closes, the next row after a delete, the parent crumb,
// the two widths, the tabs and the keys.
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/files", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "Text", "Event", "KeyboardEvent", "MouseEvent", "FocusEvent", "InputEvent",
  "MutationObserver", "PopStateEvent", "CSS", "getSelection",
] as const
for (const name of DOM_GLOBALS) Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
for (const name of ["dispatchEvent", "addEventListener", "removeEventListener"] as const) {
  Object.defineProperty(globalThis, name, { value: (window[name] as (...args: unknown[]) => unknown).bind(window), configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
Object.defineProperty(globalThis, "scrollTo", { value: () => undefined, configurable: true, writable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// The window's width as the style sheet's queries see it: the test sets it, and tells the listeners.
let width = 1440
const watchers = new Map<string, Set<() => void>>()
Object.defineProperty(globalThis, "matchMedia", {
  configurable: true, writable: true,
  value: (query: string) => {
    const max = /max-width: (\d+)px/u.exec(query)
    return {
      get matches() { return max !== null && width <= Number(max[1]) },
      addEventListener: (_type: string, listener: () => void) => { watchers.set(query, (watchers.get(query) ?? new Set()).add(listener)) },
      removeEventListener: (_type: string, listener: () => void) => { watchers.get(query)?.delete(listener) },
    }
  },
})
async function resize(next: number): Promise<void> {
  width = next
  await act(async () => { for (const listeners of watchers.values()) for (const listener of [...listeners]) listener() })
}

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: typeof import("./i18n.ts")
let open: typeof import("./x/open.ts")
let inspector: typeof import("./x/Inspector.tsx")
let modal: typeof import("./shell/modal-store.ts")
let List: ComponentType<Props>
let Inspector: ComponentType<Props>

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true },
    cacheDir: "node_modules/.vite/test-inspector-dom", resolve: { conditions: ["mirabase-local"] }, ssr: { resolve: { conditions: ["mirabase-local"] } },
  })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as typeof import("./i18n.ts")
  open = await server.ssrLoadModule("/src/x/open.ts") as typeof import("./x/open.ts")
  inspector = await server.ssrLoadModule("/src/x/Inspector.tsx") as typeof import("./x/Inspector.tsx")
  modal = await server.ssrLoadModule("/src/shell/modal-store.ts") as typeof import("./shell/modal-store.ts")
  Inspector = inspector.Inspector as unknown as ComponentType<Props>
  List = (await server.ssrLoadModule("/src/x/List.tsx") as typeof import("./x/List.tsx")).List as unknown as ComponentType<Props>
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  width = 1440
  localStorage.clear()
  history.replaceState(null, "", "/files")
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
})

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
const settle = async () => { await act(async () => { await pause(20) }) }

type Row = { readonly id: string; readonly name: string }
const ROWS: readonly Row[] = [{ id: "a", name: "alpha.md" }, { id: "b", name: "beta.md" }, { id: "c", name: "gamma.md" }]
const TABS = [{ id: "content", label: "Content" }, { id: "learned", label: "Learned", count: { n: 8, exact: true } }, { id: "used", label: "Used by", count: { n: 100, exact: false } }]

/** A page as the pages are built: a list in `.x-split-main`, and the inspector of the record the address names. */
function Page(props: { readonly rows?: readonly Row[]; readonly focusId?: string; readonly extra?: Props; readonly steps?: number[] }) {
  const { ref, step } = open.useOpen()
  const rows = props.rows ?? ROWS
  const record = ref?.kind === "file" ? rows.find((row) => row.id === ref.id) : undefined
  return createElement("div", { className: "x-split" },
    createElement("div", { className: "x-split-main" }, createElement(List, {
      rows, idOf: (row: Row) => row.id, nameOf: (row: Row) => row.name, hrefOf: (row: Row) => `/files?open=file:${row.id}`, columns: [], label: "Files", openId: record?.id, focusId: props.focusId,
    })),
    record === undefined ? null : createElement(Inspector, {
      icon: "file", title: record.name, crumb: "/product/", tabs: TABS, tab: ref?.tab, meta: "Ready",
      onStep: props.steps === undefined ? undefined : (dir: number) => {
        props.steps?.push(dir)
        const next = rows[rows.findIndex((row) => row.id === record.id) + dir]
        if (next !== undefined) step({ kind: "file", id: next.id })
      },
      foot: createElement("button", { type: "button", className: "x-button", id: "foot-action" }, "Download"),
      ...props.extra,
    }, createElement("p", null, `Body of ${record.name}`)),
  )
}

async function mount(child: ReactNode, language: "en" | "es" = "en"): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root ??= createRoot(host)
  const value = { language, t: i18n.translator(language), setLanguage: () => undefined }
  await act(async () => { root?.render(createElement(i18n.LanguageContext.Provider, { value }, child)) })
  await settle()
  return host
}
const one = (host: Element | Document, selector: string): HTMLElement => {
  const found = host.querySelector(selector) as unknown as HTMLElement | null
  assert.ok(found !== null, `${selector} is drawn`)
  return found
}
const maybe = (selector: string): HTMLElement | null => document.querySelector(selector) as unknown as HTMLElement | null
const named = (host: Element, name: string): HTMLButtonElement => {
  const found = ([...host.querySelectorAll("button")] as unknown as HTMLButtonElement[]).find((button) => button.getAttribute("aria-label") === name || button.textContent === name)
  assert.ok(found !== undefined, `a button named ${name}`)
  return found
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => { target.click() })
  await settle()
}
async function press(key: string, init: { readonly shiftKey?: boolean } = {}): Promise<boolean> {
  const target = (document.activeElement ?? document.body) as unknown as HTMLElement
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })
  await act(async () => { target.dispatchEvent(event) })
  await settle()
  return event.defaultPrevented
}
async function openRow(host: HTMLElement, id: string): Promise<HTMLElement> {
  act(() => { one(host, `tr[data-row="${id}"]`).focus() })
  await press("Enter")
  return one(host, '[data-testid="inspector"]')
}
const active = (): HTMLElement | null => document.activeElement as unknown as HTMLElement | null

test("from 1280 px the inspector is docked: a region named by its heading, the list beside it in use, the focus left on the row", async () => {
  width = 1280
  const host = await mount(createElement(Page, {}))
  const panel = await openRow(host, "b")
  assert.equal(location.search, "?open=file:b")
  assert.equal(panel.getAttribute("role"), "region")
  assert.equal(panel.getAttribute("aria-modal"), null)
  assert.equal(panel.getAttribute("data-keys"), "inspector")
  assert.equal(one(document, `#${CSS.escape(panel.getAttribute("aria-labelledby") ?? "")}`).textContent, "beta.md")
  assert.equal(one(panel, ".x-crumb").textContent, "/product/")
  assert.equal(maybe(".x-scrim"), null)
  assert.equal(one(host, ".x-split-main").hasAttribute("inert"), false)
  assert.equal(modal.modalOpen(), false, "the frame is not told of a modal layer")
  assert.equal(active()?.getAttribute("data-row"), "b", "opening a row leaves the focus in the list")
  assert.equal(one(host, 'tr[data-row="b"]').getAttribute("aria-selected"), "true")
  // A second Enter on the open row goes into the inspector.
  await press("Enter")
  assert.equal(active()?.getAttribute("role"), "tab")
  assert.equal(panel.contains(active() as unknown as Node), true)
})

test("below 1280 px it is a sheet: a modal dialog with the focus inside, the list inert, Tab kept in, the scrim closes", async () => {
  width = 1279
  const host = await mount(createElement(Page, {}))
  const panel = await openRow(host, "b")
  assert.equal(panel.getAttribute("role"), "dialog")
  assert.equal(panel.getAttribute("aria-modal"), "true")
  assert.equal(panel.getAttribute("data-sheet"), "true")
  assert.equal(one(host, ".x-split-main").hasAttribute("inert"), true)
  assert.equal(modal.modalOpen(), true, "the frame makes its sidebar and bar inert too")
  assert.equal(active(), panel, "the dialog takes the focus")

  const stops = ([...panel.querySelectorAll("a[href], button:not(:disabled), [tabindex='0']")] as unknown as HTMLElement[])
  const first = stops[0] as HTMLElement
  const last = stops[stops.length - 1] as HTMLElement
  assert.equal(last.id, "foot-action")
  act(() => { last.focus() })
  assert.equal(await press("Tab"), true, "Tab on the last control is taken")
  assert.equal(active(), first, "and goes to the first")
  assert.equal(await press("Tab", { shiftKey: true }), true)
  assert.equal(active(), last, "Shift+Tab on the first goes to the last")
  act(() => { (stops[1] as HTMLElement).focus() })
  assert.equal(await press("Tab"), false, "between them the browser moves the focus")
  // The focus got out (a click on the page behind a slow scrim): the next Tab brings it back.
  act(() => { (document.getElementById("main") as unknown as HTMLElement).focus() })
  assert.equal(await press("Tab"), true)
  assert.equal(active(), first)

  await click(one(document, ".x-scrim"))
  assert.equal(maybe('[data-testid="inspector"]'), null)
  assert.equal(location.search, "")
  assert.equal(one(host, ".x-split-main").hasAttribute("inert"), false, "the list is in use again")
  assert.equal(modal.modalOpen(), false)
})

test("the window crossing 1280 px turns the docked inspector into the sheet and back", async () => {
  const host = await mount(createElement(Page, {}))
  const panel = await openRow(host, "a")
  assert.equal(panel.getAttribute("role"), "region")
  await resize(1100)
  assert.equal(one(host, '[data-testid="inspector"]').getAttribute("role"), "dialog")
  assert.equal(one(host, ".x-split-main").hasAttribute("inert"), true)
  assert.ok(maybe(".x-scrim") !== null)
  await resize(1280)
  assert.equal(one(host, '[data-testid="inspector"]').getAttribute("role"), "region")
  assert.equal(one(host, ".x-split-main").hasAttribute("inert"), false)
  assert.equal(maybe(".x-scrim"), null)
})

test("closing gives the focus back to the row: with Close, with Escape, docked and as a sheet", async () => {
  for (const [at, how] of [[1440, "Close"], [1440, "Escape"], [800, "Close"], [800, "Escape"]] as const) {
    width = at
    history.replaceState(null, "", "/files")
    const host = await mount(createElement(Page, {}))
    const panel = await openRow(host, "b")
    if (at >= 1280) await press("Enter")
    assert.equal(panel.contains(active() as unknown as Node), true, `${String(at)}: the focus is in the inspector`)
    if (how === "Close") await click(named(panel, "Close"))
    else await press("Escape")
    await settle()
    assert.equal(maybe('[data-testid="inspector"]'), null, `${String(at)} ${how}: closed`)
    assert.equal(active()?.getAttribute("data-row"), "b", `${String(at)} ${how}: the row has the focus`)
  }
})

test("closing with the focus elsewhere leaves it there", async () => {
  const host = await mount(createElement(Page, {}))
  await openRow(host, "b")
  act(() => { one(host, 'tr[data-row="a"]').focus() })
  await press("Escape")
  assert.equal(maybe('[data-testid="inspector"]'), null)
  assert.equal(active()?.getAttribute("data-row"), "a")
})

test("the open record is deleted: the inspector goes, the focus moves to the row the page names", async () => {
  const host = await mount(createElement(Page, {}))
  const panel = await openRow(host, "b")
  act(() => { one(panel, "#foot-action").focus() })
  // What a page does after Move to trash: the row is gone, the address is cleared, the next row is named.
  act(() => { history.replaceState(null, "", "/files"); dispatchEvent(new PopStateEvent("popstate")) })
  await mount(createElement(Page, { rows: [ROWS[0] as Row, ROWS[2] as Row], focusId: "c" }))
  await settle()
  assert.equal(maybe('[data-testid="inspector"]'), null)
  assert.equal(maybe('tr[data-row="b"]'), null)
  assert.equal(active()?.getAttribute("data-row"), "c")
  assert.equal(one(host, 'tr[tabindex="0"]').getAttribute("data-row"), "c")
})

test("a record opened from another shows its parent as the crumb, a link back", async () => {
  history.replaceState(null, "", "/files?open=file:a")
  const host = await mount(createElement(Page, { extra: { parent: { label: "pricing.md", href: "/files?open=file:c" } } }))
  const panel = one(host, '[data-testid="inspector"]')
  const crumb = one(panel, "a.x-crumb")
  assert.equal(crumb.textContent, "‹ pricing.md")
  assert.equal(crumb.getAttribute("href"), "/files?open=file:c")
  assert.equal(panel.querySelector("span.x-crumb"), null, "the parent stands in the folder's place, not beside it")
  assert.equal(one(panel, "a.x-back").getAttribute("href"), "/files?open=file:c", "the phone's way back is the parent too")
  await click(crumb)
  assert.equal(location.search, "?open=file:c")
  assert.equal(one(host, '[data-testid="inspector"] h2').textContent, "gamma.md")
})

test("without a parent the phone's way back is the page's list, by its name", async () => {
  history.replaceState(null, "", "/files?open=file:a")
  const host = await mount(createElement(Page, {}), "es")
  const back = one(host, "button.x-back")
  assert.equal(back.textContent, "‹ Archivos")
  await click(back)
  assert.equal(maybe('[data-testid="inspector"]'), null)
})

test("two widths: the switch goes between 420 and 560 px and is remembered", async () => {
  history.replaceState(null, "", "/files?open=file:a")
  const host = await mount(createElement(Page, {}))
  assert.deepEqual([...inspector.INSPECTOR_WIDTHS], [420, 560])
  const panel = one(host, '[data-testid="inspector"]')
  assert.equal(panel.getAttribute("data-width"), "narrow")
  const toggle = named(panel, "Switch width")
  assert.equal(toggle.getAttribute("aria-pressed"), "false")
  await click(toggle)
  assert.equal(panel.getAttribute("data-width"), "wide")
  assert.equal(named(panel, "Switch width").getAttribute("aria-pressed"), "true")
  // Another record, another mount: the width is the person's, not the record's.
  act(() => { root?.unmount() })
  root = undefined
  history.replaceState(null, "", "/files?open=file:c")
  const again = await mount(createElement(Page, {}))
  assert.equal(one(again, '[data-testid="inspector"]').getAttribute("data-width"), "wide")
  await click(named(one(again, '[data-testid="inspector"]'), "Switch width"))
  assert.equal(one(again, '[data-testid="inspector"]').getAttribute("data-width"), "narrow")
  // The editor takes the whole width and has no switch.
  act(() => { root?.unmount() })
  root = undefined
  const full = await mount(createElement(Page, { extra: { full: true } }))
  assert.equal(one(full, '[data-testid="inspector"]').getAttribute("data-width"), "full")
  assert.equal(([...full.querySelectorAll("button")] as unknown as HTMLElement[]).some((button) => button.getAttribute("aria-label") === "Switch width"), false)
})

test("tabs: one tab stop, the panel named by its tab, arrows and 1 to 4 choose, the tab is in the address", async () => {
  history.replaceState(null, "", "/files?open=file:a")
  const host = await mount(createElement(Page, {}))
  const panel = one(host, '[data-testid="inspector"]')
  const tabs = [...panel.querySelectorAll('[role="tab"]')] as unknown as HTMLElement[]
  assert.equal(one(panel, '[role="tablist"]').getAttribute("aria-label"), "alpha.md")
  assert.deepEqual(tabs.map((tab) => [tab.textContent, tab.getAttribute("aria-selected"), tab.getAttribute("tabindex")]), [["Content", "true", "0"], ["Learned 8", "false", "-1"], ["Used by 100+", "false", "-1"]])
  const body = one(panel, '[role="tabpanel"]')
  assert.equal(body.getAttribute("aria-labelledby"), tabs[0]?.id)
  assert.equal(tabs[0]?.getAttribute("aria-controls"), body.id)
  act(() => { (tabs[0] as HTMLElement).focus() })
  await press("ArrowRight")
  assert.equal(location.search, "?open=file:a&tab=learned")
  assert.equal(active()?.textContent, "Learned 8", "the focus goes with the choice")
  await press("ArrowLeft")
  await press("ArrowLeft")
  assert.equal(new URLSearchParams(location.search).get("tab"), "used", "the arrows wrap")
  act(() => { one(panel, ".x-inspector-body").focus() })
  act(() => { panel.focus() })
  await press("2")
  assert.equal(new URLSearchParams(location.search).get("tab"), "learned")
  await press("4")
  assert.equal(new URLSearchParams(location.search).get("tab"), "learned", "there is no fourth tab")
})

test("Previous and Next step through the list without adding to the history; without a list they are disabled", async () => {
  history.replaceState(null, "", "/files?open=file:b")
  const steps: number[] = []
  const host = await mount(createElement(Page, { steps }))
  const before = history.length
  await click(named(one(host, '[data-testid="inspector"]'), "Next"))
  assert.equal(location.search, "?open=file:c")
  await click(named(one(host, '[data-testid="inspector"]'), "Previous"))
  assert.equal(location.search, "?open=file:b")
  assert.deepEqual(steps, [1, -1])
  assert.equal(history.length, before)
  act(() => { root?.unmount() })
  root = undefined
  const alone = await mount(createElement(Page, {}))
  assert.equal(named(one(alone, '[data-testid="inspector"]'), "Next").disabled, true)
  assert.equal(named(one(alone, '[data-testid="inspector"]'), "Previous").disabled, true)
})

test("F6 goes between the list and the inspector, from a control too", async () => {
  const host = await mount(createElement(Page, {}))
  const panel = await openRow(host, "b")
  assert.equal(await press("F6"), true)
  assert.equal(panel.contains(active() as unknown as Node), true)
  act(() => { one(panel, "#foot-action").focus() })
  await press("F6")
  assert.equal(active()?.getAttribute("data-row"), "b")
})

test("every control of the head has a name in each language", async () => {
  history.replaceState(null, "", "/files?open=file:a")
  const host = await mount(createElement(Page, {}), "es")
  const names = ([...one(host, ".x-inspector-tools").querySelectorAll("button")] as unknown as HTMLElement[]).map((button) => button.getAttribute("aria-label"))
  assert.deepEqual(names, ["Anterior", "Siguiente", "Copiar enlace", "Cambiar ancho", "Cerrar"])
})
