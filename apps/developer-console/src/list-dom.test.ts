// The list of every page (x/List.tsx), rendered and driven with keys: the table and treegrid roles, the one tab stop,
// the row's link, the checkbox named after its row, aria-selected, the states, the foot, the window of drawn rows of
// a long list, the column templates, and the touch sizes of x/x.css.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, useState, type ComponentType, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

type ListModule = typeof import("./x/List.tsx")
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

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: typeof import("./i18n.ts")
let x: ListModule
let List: ComponentType<Props>

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true },
    cacheDir: "node_modules/.vite/test-list-dom", resolve: { conditions: ["mirabase-local"] }, ssr: { resolve: { conditions: ["mirabase-local"] } },
  })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as typeof import("./i18n.ts")
  x = await server.ssrLoadModule("/src/x/List.tsx") as ListModule
  List = x.List as unknown as ComponentType<Props>
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  history.replaceState(null, "", "/files")
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
})

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
const settle = async () => { await act(async () => { await pause(20) }) }

async function mount(child: ReactNode, language: "en" | "es" = "en"): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  const value = { language, t: i18n.translator(language), setLanguage: () => undefined }
  await act(async () => { root?.render(createElement(i18n.LanguageContext.Provider, { value }, child)) })
  await settle()
  return host
}

type Row = { readonly id: string; readonly name: string; readonly level?: number; readonly folder?: boolean }
const ROWS: readonly Row[] = [{ id: "a", name: "alpha.md" }, { id: "b", name: "beta.md" }, { id: "c", name: "gamma.md" }]
const COLUMNS = [
  { id: "summary", head: "Summary", width: "minmax(0, 2.5fr)", hideBelow: 560, cell: (row: Row) => `About ${row.name}` },
  { id: "size", head: "Size", width: "64px", hideBelow: 610, align: "end", cell: () => "1 kB" },
  { id: "modified", head: "Modified", width: "76px", align: "end", cell: () => "2 h ago" },
]
const base = (extra: Props = {}): Props => ({
  rows: ROWS, idOf: (row: Row) => row.id, nameOf: (row: Row) => row.name, hrefOf: (row: Row) => `/files?open=file:${row.id}`, columns: COLUMNS, label: "Files", ...extra,
})
const all = (host: Element, selector: string): HTMLElement[] => [...host.querySelectorAll(selector)] as unknown as HTMLElement[]
const one = (host: Element, selector: string): HTMLElement => {
  const found = host.querySelector(selector) as unknown as HTMLElement | null
  assert.ok(found !== null, `${selector} is drawn`)
  return found
}
async function press(key: string, init: { readonly shiftKey?: boolean } = {}): Promise<void> {
  const target = document.activeElement as unknown as HTMLElement
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })) })
  await settle()
}
const focusedRow = (): string | null => (document.activeElement as unknown as HTMLElement | null)?.getAttribute("data-row") ?? null

/** A list whose ticks and open folders are kept, as a page keeps them. */
function Kept(props: { readonly extra?: Props; readonly rows?: readonly Row[]; readonly onTicked?: (ids: ReadonlySet<string>) => void }) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  return createElement(List, base({
    rows: props.rows ?? ROWS, selected: ticked,
    onSelect: (ids: ReadonlySet<string>) => { setTicked(ids); props.onTicked?.(ids) },
    ...props.extra,
  }))
}

test("a list is a grid named by its label: rows, column heads, cells; the open row is aria-selected", async () => {
  const host = await mount(createElement(List, base({ openId: "b" })))
  const table = one(host, "table")
  assert.equal(table.getAttribute("role"), "grid")
  assert.equal(table.getAttribute("aria-label"), "Files")
  assert.equal(one(host, '[data-keys="list"]').contains(table), true)
  assert.deepEqual(all(host, "thead th").map((head) => [head.getAttribute("role"), head.textContent]), [["columnheader", "Name"], ["columnheader", "Summary"], ["columnheader", "Size"], ["columnheader", "Modified"]])
  const rows = all(host, "tbody tr[data-row]")
  assert.deepEqual(rows.map((row) => [row.getAttribute("role"), row.getAttribute("data-row"), row.getAttribute("aria-selected")]), [["row", "a", null], ["row", "b", "true"], ["row", "c", null]])
  assert.equal(rows[1]?.getAttribute("data-open"), "true")
  assert.equal(all(rows[0] as Element, "td").every((cell) => cell.getAttribute("role") === "gridcell"), true)
  assert.equal(host.querySelector('input[type="checkbox"]'), null, "no checkboxes without onSelect")
})

test("the row's name is a real link to the record, and one row is the tab stop", async () => {
  const host = await mount(createElement(List, base()))
  assert.deepEqual(all(host, "a.x-row-link").map((link) => [link.textContent, link.getAttribute("href")]), [["alpha.md", "/files?open=file:a"], ["beta.md", "/files?open=file:b"], ["gamma.md", "/files?open=file:c"]])
  assert.deepEqual(all(host, "tbody tr[data-row]").map((row) => row.getAttribute("tabindex")), ["0", "-1", "-1"])
  // Nothing inside a row is a second tab stop.
  assert.equal(all(host, "tbody a, tbody button, tbody input").every((control) => control.getAttribute("tabindex") === "-1"), true)
})

test("J K and the arrows move the tab stop and the focus; Home and End jump; Enter opens the row's address", async () => {
  const seen: (string | undefined)[] = []
  const host = await mount(createElement(List, base({ onFocusRow: (row: Row | undefined) => { seen.push(row?.id) } })))
  act(() => { one(host, 'tr[data-row="a"]').focus() })
  await press("j")
  assert.equal(focusedRow(), "b")
  await press("ArrowDown")
  assert.equal(focusedRow(), "c")
  await press("ArrowDown")
  assert.equal(focusedRow(), "c", "the last row is the end")
  await press("k")
  assert.equal(focusedRow(), "b")
  assert.deepEqual(all(host, "tbody tr[data-row]").map((row) => row.getAttribute("tabindex")), ["-1", "0", "-1"])
  await press("Home")
  assert.equal(focusedRow(), "a")
  await press("End")
  assert.equal(focusedRow(), "c")
  assert.deepEqual(seen.filter((id, index) => id !== seen[index - 1]), ["a", "b", "c", "b", "a", "c"])
  await press("Enter")
  assert.equal(location.search, "?open=file:c")
})

test("each checkbox is named after its row; X ticks, Shift+J extends, the head ticks all", async () => {
  let ticked: ReadonlySet<string> = new Set()
  const host = await mount(createElement(Kept, { onTicked: (ids) => { ticked = ids } }))
  assert.deepEqual(all(host, 'tbody input[type="checkbox"]').map((box) => box.getAttribute("aria-label")), ["Select alpha.md", "Select beta.md", "Select gamma.md"])
  assert.equal(one(host, "table").getAttribute("aria-multiselectable"), "true")
  act(() => { one(host, 'tr[data-row="a"]').focus() })
  await press("x")
  assert.deepEqual([...ticked], ["a"])
  assert.equal(one(host, 'tr[data-row="a"]').getAttribute("aria-selected"), "true")
  assert.equal(one(host, 'tr[data-row="b"]').getAttribute("aria-selected"), "false")
  assert.equal((one(host, "thead input") as unknown as HTMLInputElement).indeterminate, true, "some ticked")
  await press("j", { shiftKey: true })
  assert.deepEqual([...ticked].sort(), ["a", "b"])
  const head = one(host, "thead input") as unknown as HTMLInputElement
  assert.equal(head.getAttribute("aria-label"), "Select all")
  await act(async () => { head.click() })
  assert.deepEqual([...ticked].sort(), ["a", "b", "c"])
  await act(async () => { (one(host, "thead input") as unknown as HTMLInputElement).click() })
  assert.equal(ticked.size, 0)
})

test("a click on a row opens it; a click on its checkbox, its menu or with a modifier does not", async () => {
  const host = await mount(createElement(Kept, { extra: { menuOf: () => createElement("button", { type: "button", className: "menu-probe" }, "…") } }))
  await act(async () => { one(host, 'tr[data-row="b"] input').click() })
  assert.equal(location.search, "")
  await act(async () => { one(host, 'tr[data-row="b"] .menu-probe').click() })
  assert.equal(location.search, "")
  await act(async () => { one(host, 'tr[data-row="b"] td[data-align="end"]').click() })
  assert.equal(location.search, "?open=file:b")
})

test("a tree is a treegrid: levels, aria-expanded on folders, the side arrows and Enter open and close", async () => {
  const rows: readonly Row[] = [{ id: "docs/", name: "docs/", level: 0, folder: true }, { id: "a", name: "alpha.md", level: 1 }, { id: "notes/", name: "notes/", level: 0, folder: true }]
  function Tree() {
    const [closed, setClosed] = useState<ReadonlySet<string>>(new Set(["notes/"]))
    return createElement(List, base({
      rows,
      tree: {
        levelOf: (row: Row) => row.level ?? 0, expanded: (row: Row) => (row.folder === true ? !closed.has(row.id) : undefined),
        toggle: (row: Row) => { setClosed((now) => { const next = new Set(now); if (!next.delete(row.id)) next.add(row.id); return next }) },
      },
    }))
  }
  const host = await mount(createElement(Tree))
  assert.equal(one(host, "table").getAttribute("role"), "treegrid")
  assert.deepEqual(all(host, "tbody tr[data-row]").map((row) => [row.getAttribute("aria-level"), row.getAttribute("aria-expanded")]), [["1", "true"], ["2", null], ["1", "false"]])
  assert.equal(one(host, 'tr[data-row="docs/"] .x-chevron').getAttribute("aria-label"), "Collapse docs/")
  assert.equal(one(host, 'tr[data-row="notes/"] .x-chevron').getAttribute("aria-label"), "Expand notes/")
  act(() => { one(host, 'tr[data-row="docs/"]').focus() })
  await press("ArrowLeft")
  assert.equal(one(host, 'tr[data-row="docs/"]').getAttribute("aria-expanded"), "false")
  await press("ArrowRight")
  assert.equal(one(host, 'tr[data-row="docs/"]').getAttribute("aria-expanded"), "true")
  await press("Enter")
  assert.equal(one(host, 'tr[data-row="docs/"]').getAttribute("aria-expanded"), "false", "Enter on a folder toggles it")
  assert.equal(location.search, "", "and opens nothing")
})

test("the focus stays on its record when the rows change, and goes where the page sends it after a delete", async () => {
  function Page(props: { readonly rows: readonly Row[]; readonly focusId?: string }) {
    return createElement(List, base({ rows: props.rows, focusId: props.focusId }))
  }
  const host = await mount(createElement(Page, { rows: ROWS }))
  const value = { language: "en" as const, t: i18n.translator("en"), setLanguage: () => undefined }
  const render = async (props: { readonly rows: readonly Row[]; readonly focusId?: string }) => {
    await act(async () => { root?.render(createElement(i18n.LanguageContext.Provider, { value }, createElement(Page, props))) })
    await settle()
  }
  act(() => { one(host, 'tr[data-row="b"]').focus() })
  await render({ rows: [{ id: "z", name: "zero.md" }, ...ROWS] })
  assert.equal(one(host, 'tr[tabindex="0"]').getAttribute("data-row"), "b", "a row added above does not move the tab stop to another record")
  // The record is deleted: the page names the next row.
  await render({ rows: [{ id: "z", name: "zero.md" }, { id: "a", name: "alpha.md" }, { id: "c", name: "gamma.md" }], focusId: "c" })
  assert.equal(one(host, 'tr[tabindex="0"]').getAttribute("data-row"), "c")
  assert.equal(focusedRow(), "c", "the keyboard focus follows, it was in the list")
})

test("no row is the person's until they moved to one: nothing is focused on load, and the page is told of no row", async () => {
  const seen: (string | undefined)[] = []
  const value = { language: "en" as const, t: i18n.translator("en"), setLanguage: () => undefined }
  const props = (rows: readonly Row[]) => base({ rows, onFocusRow: (row: Row | undefined) => { seen.push(row?.id) } })
  const host = await mount(createElement(List, props(ROWS)))
  const render = async (rows: readonly Row[]) => {
    await act(async () => { root?.render(createElement(i18n.LanguageContext.Provider, { value }, createElement(List, props(rows)))) })
    await settle()
  }
  assert.equal(document.activeElement, document.body, "the list does not take the focus when it is drawn")
  assert.deepEqual(seen.filter((id) => id !== undefined), [], "a tab stop is not a chosen row")
  act(() => { one(host, 'tr[data-row="a"]').focus() })
  await settle()
  assert.equal(seen.at(-1), "a")
  // The person leaves the list; the rows are then replaced (a filter): the new first row was never moved to.
  act(() => { (document.activeElement as unknown as HTMLElement).blur() })
  await render([{ id: "x", name: "xi.md" }, { id: "y", name: "ypsilon.md" }])
  assert.equal(seen.at(-1), undefined, "a key of the page finds no row to act on")
  assert.equal(document.activeElement, document.body, "and the list did not pull the focus back")
})

test("the row with the focus leaves: the list gives the focus to the row in its place, and the page is told of it", async () => {
  const seen: (string | undefined)[] = []
  const value = { language: "en" as const, t: i18n.translator("en"), setLanguage: () => undefined }
  const props = (rows: readonly Row[], more?: Props) => base({ rows, more, onFocusRow: (row: Row | undefined) => { seen.push(row?.id) } })
  const host = await mount(createElement(List, props(ROWS)))
  const render = async (rows: readonly Row[], more?: Props) => {
    await act(async () => { root?.render(createElement(i18n.LanguageContext.Provider, { value }, createElement(List, props(rows, more)))) })
    await settle()
  }
  act(() => { one(host, 'tr[data-row="b"]').focus() })
  await settle()
  // Deleted, with no word from the page about where to go.
  await render([{ id: "a", name: "alpha.md" }, { id: "c", name: "gamma.md" }])
  assert.equal(focusedRow(), "c", "the next row has the focus, not the page body")
  assert.equal(seen.at(-1), "c")
  await render([{ id: "a", name: "alpha.md" }])
  assert.equal(focusedRow(), "a", "the last row left: the one before it")

  // A button of the foot that goes away with the focus on it (the end of the list was read).
  await render([{ id: "a", name: "alpha.md" }], { loaded: 1, load: () => undefined })
  act(() => { one(host, ".x-list-foot button").focus() })
  await render([{ id: "a", name: "alpha.md" }, { id: "d", name: "delta.md" }])
  assert.equal(focusedRow(), "a", "Load more left with the focus: the tab stop has it")
})

test("a click on a row's checkbox leaves the focus on that row; a failed page of rows says why beside Load more", async () => {
  const host = await mount(createElement(Kept, { extra: { more: { loaded: 3, load: () => undefined, error: "The service could not complete the request. Try again later." } } }))
  const box = one(host, 'tr[data-row="b"] input[type="checkbox"]')
  await act(async () => { box.click() })
  await settle()
  assert.equal(focusedRow(), "b", "Delete and the verbs' keys are heard on the row that was ticked")
  assert.equal((box as unknown as HTMLInputElement).checked, true)
  const error = one(host, ".x-list-foot .x-list-error")
  assert.equal(error.getAttribute("role"), "alert")
  assert.equal(error.textContent, "The service could not complete the request. Try again later.")
})

test("a row's menu gives the focus back to its row, where the list's keys are heard", async () => {
  const menu = await server.ssrLoadModule("/src/x/Menu.tsx") as typeof import("./x/Menu.tsx")
  const host = await mount(createElement(List, base({ menuOf: (row: Row) => createElement(menu.Menu, { label: `Actions for ${row.name}`, items: [{ id: "rename", label: "Rename", onSelect: () => undefined }] }) })))
  act(() => { one(host, 'tr[data-row="b"]').focus() })
  await act(async () => { one(host, 'tr[data-row="b"] button[aria-haspopup]').click() })
  await settle()
  assert.equal((document.activeElement as unknown as HTMLElement).getAttribute("data-item"), "rename")
  await press("Escape")
  assert.equal(focusedRow(), "b", "not the row's button, where J and K do nothing")
  await press("j")
  assert.equal(focusedRow(), "c")
})

test("in a tree a file keeps the chevron's width free, so it stands under the folders of its level", async () => {
  const rows: readonly Row[] = [{ id: "d", name: "docs/", level: 0, folder: true }, { id: "r", name: "readme.md", level: 0 }]
  const host = await mount(createElement(List, base({ rows, tree: { levelOf: (row: Row) => row.level ?? 0, expanded: (row: Row) => (row.folder === true ? false : undefined), onToggle: () => undefined } })))
  assert.equal(one(host, 'tr[data-row="d"]').querySelector(".x-chevron-gap"), null)
  assert.ok(one(host, 'tr[data-row="r"]').querySelector(".x-chevron-gap") !== null)
})

test("loading, empty, failed with Retry and no permission each stand in the list's place, heads kept", async () => {
  const host = await mount(createElement(List, base({ rows: [], state: { kind: "loading" } })))
  assert.equal(one(host, "table").getAttribute("aria-busy"), "true")
  assert.equal(all(host, "thead th").length, 4, "the heads hold their place while loading")
  let retried = 0
  const states: readonly [Props, string][] = [
    [{ kind: "empty", title: "No files yet." }, "No files yet."],
    [{ kind: "denied", title: "You cannot see files in this Space." }, "You cannot see files in this Space."],
    [{ kind: "error", title: "The files could not be read.", message: "Try again.", retry: () => { retried += 1 } }, "The files could not be read."],
  ]
  for (const [state, text] of states) {
    act(() => { root?.unmount() })
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
    const next = await mount(createElement(List, base({ rows: [], state })))
    assert.ok(next.textContent?.includes(text), text)
    assert.equal(next.querySelector("tbody tr[data-row]"), null)
  }
  const retry = all(document.body as unknown as Element, "button").find((button) => button.textContent === "Retry")
  assert.ok(retry !== undefined, "an error has Retry")
  await act(async () => { retry.click() })
  assert.equal(retried, 1)
})

test("a list not read to its end says how much is loaded, as a lower bound when the total is one", async () => {
  let loads = 0
  let everything = 0
  const host = await mount(createElement(List, base({ more: { loaded: 300, total: { n: 4000, exact: true }, load: () => { loads += 1 }, loadAll: () => { everything += 1 } } })))
  assert.equal(one(host, '[data-testid="loaded"]').textContent, "300 of 4,000 loaded")
  const buttons = all(one(host, ".x-list-foot"), "button")
  assert.deepEqual(buttons.map((button) => button.textContent), ["Load more", "Load all"])
  await act(async () => { buttons[0]?.click(); buttons[1]?.click() })
  assert.deepEqual([loads, everything], [1, 1])

  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const busy = await mount(createElement(List, base({ more: { loaded: 100, total: { n: 300, exact: false }, load: () => { loads += 1 }, busy: true } })))
  assert.equal(one(busy, '[data-testid="loaded"]').textContent, "100 of 300+ loaded")
  // Busy is said, not `disabled`: a disabled button would drop the focus of the person who pressed it.
  assert.deepEqual(all(one(busy, ".x-list-foot"), "button").map((button) => [button.textContent, button.getAttribute("aria-disabled"), (button as unknown as HTMLButtonElement).disabled]), [["Load more", "true", false]], "no Load all without loadAll; inert while busy")
  const before = loads
  await act(async () => { one(busy, ".x-list-foot button").click() })
  assert.equal(loads, before, "a press while busy loads nothing")

  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const unknown = await mount(createElement(List, base({ more: { loaded: 100, load: () => undefined } })))
  assert.equal(one(unknown, '[data-testid="loaded"]').textContent, "100 loaded", "no total is not written as one")
})

test("the foot shows the keys of the list; select only where rows can be ticked; a page passes its own or none", async () => {
  const host = await mount(createElement(List, base()))
  assert.deepEqual(all(host, ".x-hint").map((hint) => hint.textContent), ["↑↓ move", "↵ open", "Ctrl K actions"])
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const ticks = await mount(createElement(Kept, {}), "es")
  assert.deepEqual(all(ticks, ".x-hint").map((hint) => hint.textContent), ["↑↓ mover", "X seleccionar", "↵ abrir", "Ctrl K acciones"])
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const own = await mount(createElement(List, base({ hints: [{ keys: ["Y"], label: "confirm" }] })))
  assert.deepEqual(all(own, ".x-hint").map((hint) => hint.textContent), ["Y confirm"])
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const none = await mount(createElement(List, base({ hints: false })))
  assert.equal(none.querySelector(".x-hints"), null)
})

test("3,000 rows draw a screenful, the focused row among them wherever it is, and say how many there are", async () => {
  const rows: Row[] = Array.from({ length: 3000 }, (_, index) => ({ id: `r${String(index)}`, name: `row-${String(index)}.md` }))
  const host = await mount(createElement(Kept, { rows }))
  const drawn = all(host, "tbody tr[data-row]")
  assert.ok(drawn.length <= x.WINDOW_MIN + 1, `${String(drawn.length)} rows drawn`)
  assert.equal(one(host, "table").getAttribute("aria-rowcount"), "3001", "the head and every row")
  assert.equal(drawn[0]?.getAttribute("aria-rowindex"), "2")
  assert.ok(host.querySelector("tr.x-row-gap") !== null, "a gap stands for the rows below")
  act(() => { (drawn[0] as HTMLElement).focus() })
  await press("End")
  assert.equal(focusedRow(), "r2999", "End reaches the last row, which is drawn for it")
  assert.equal(one(host, 'tr[data-row="r2999"]').getAttribute("aria-rowindex"), "3001")
  assert.ok(all(host, "tbody tr[data-row]").length <= x.WINDOW_MIN + 1)
  await press("x")
  assert.equal(one(host, 'tr[data-row="r2999"]').getAttribute("aria-selected"), "true")
})

test("rowRange: the rows whose box meets the window, with overscan, in steps", () => {
  const offset = (index: number) => index * 34
  assert.deepEqual(x.rowRange(100, offset, 0, 800), { start: 0, end: 100 }, "a short list is drawn whole")
  const top = x.rowRange(3000, offset, 0, 800)
  assert.equal(top.start, 0)
  assert.ok(top.end >= 24 && top.end <= 48, `${String(top.end)} rows for 800 px at the top`)
  const middle = x.rowRange(3000, offset, 34_000, 34_800)
  assert.ok(middle.start <= 1000 - 8 && middle.start >= 1000 - 24, `starts at ${String(middle.start)}`)
  assert.ok(middle.end >= 1024 + 8 && middle.end <= 1024 + 32, `ends at ${String(middle.end)}`)
  assert.deepEqual(x.rowRange(3000, offset, 34_010, 34_810), middle, "a scroll of a few pixels draws nothing new")
  const end = x.rowRange(3000, offset, 3000 * 34 - 800, 3000 * 34)
  assert.equal(end.end, 3000)
  assert.deepEqual(x.rowRange(3000, offset, 0, 0), { start: 0, end: x.WINDOW_MIN }, "without a layout the first screenful stands in")
  // Rows of two heights (folders of 30 px among files of 34 px).
  const mixed = (index: number) => Math.floor(index / 2) * 64 + (index % 2) * 30
  const range = x.rowRange(3000, mixed, 6400, 7200)
  assert.ok(range.start <= 200 && range.end >= 225)
})

test("a hidden column leaves no track behind: one template per break point", () => {
  const templates = x.columnTemplates(COLUMNS as never, true, true)
  const gutter = "calc(var(--x-pad) - 12px)"
  assert.equal(templates["--x-columns"], `${gutter} 14px minmax(220px, 2fr) minmax(0, 2.5fr) 64px 76px var(--x-menu-track, ${gutter})`)
  assert.equal(templates["--x-columns-640"], `${gutter} 14px minmax(220px, 2fr) minmax(0, 2.5fr) 76px var(--x-menu-track, ${gutter})`, "610 counts as the 640 break: Size goes")
  assert.equal(templates["--x-columns-560"], `${gutter} 14px minmax(220px, 2fr) 76px var(--x-menu-track, ${gutter})`, "Summary goes too")
  assert.equal(templates["--x-columns-480"], templates["--x-columns-560"], "a narrower width keeps what the wider one hid")
  assert.deepEqual(Object.keys(templates).sort(), ["--x-columns", "--x-columns-480", "--x-columns-560", "--x-columns-640"])
  assert.deepEqual(Object.keys(x.columnTemplates([{ width: "76px" }] as never, false, false)), ["--x-columns"], "nothing to hide, one template")
  assert.equal(x.columnTemplates(COLUMNS as never, false, false)["--x-columns"], `${gutter} minmax(220px, 2fr) minmax(0, 2.5fr) 64px 76px ${gutter}`)
  assert.equal(x.columnBreak(610), 640)
  assert.equal(x.columnBreak(560), 560)
  const css = readFileSync(new URL("./x/x.css", import.meta.url), "utf8")
  for (const point of x.COLUMN_BREAKS) {
    assert.ok(css.includes(`@container (max-width: ${String(point - 1)}px) { .x-list table { grid-template-columns: var(--x-columns-${String(point)}, var(--x-columns)); }`), `x.css hides columns below ${String(point)}`)
  }
})

test("the cells carry what the style sheet needs: the hide point, the phone's line and side", async () => {
  const host = await mount(createElement(List, base()))
  const cells = all(one(host, 'tr[data-row="a"]'), "td")
  assert.deepEqual(cells.map((cell) => [cell.getAttribute("data-hide-below"), cell.getAttribute("data-phone")]), [[null, null], ["560", "line"], ["640", null], [null, "side"]])
  assert.deepEqual(all(host, "thead th").map((head) => head.getAttribute("data-hide-below")), [null, "560", "640", null])
})

test("touch: under pointer: coarse rows, buttons, tabs, checkboxes and chevrons are 44 px targets, as the last rules of x.css", () => {
  const css = readFileSync(new URL("./x/x.css", import.meta.url), "utf8")
  const at = css.lastIndexOf("@media (pointer: coarse) {")
  assert.ok(at > 0, "x.css has a pointer: coarse block")
  assert.equal(css.slice(at).replace(/@media \(pointer: coarse\)[^{]*\{/gu, "").includes("@media"), false, "nothing but the touch rules follows them")
  const touch = css.slice(at)
  const rule = (selector: string): string => {
    const line = touch.split("\n").map((text) => text.trim()).find((text) => text.startsWith(`${selector} {`))
    assert.ok(line !== undefined, `a touch rule for ${selector}`)
    return line
  }
  assert.match(rule(":root"), /--x-row: 44px/u)
  assert.match(rule(".x-button, .x-chip, .x-seg, .x-tab, .x-menu-item, .x-field input"), /min-height: 44px/u)
  assert.match(rule(".x-icon-button"), /width: 44px; height: 44px/u)
  assert.match(rule(".x-check"), /width: 44px; min-height: 44px/u)
  assert.match(rule(".x-chevron"), /width: 44px; height: 44px/u)
  assert.match(rule(".x-link"), /min-height: 44px/u)
  assert.match(rule(".x-list[data-menu]"), /--x-menu-track: 44px/u)
})

test("the style sheet's promises: indent that stops, a box that can be seen, high contrast, print, the phone's safe area", () => {
  const css = readFileSync(new URL("./x/x.css", import.meta.url), "utf8")
  // Twelve levels deep the name still has its room: the indent grows by 22 px six times, by 4 px six times, then stops.
  assert.match(css, /\.x-list \.x-cell-name \{[^}]*padding-left: calc\(min\(var\(--x-level, 0\), 6\) \* 22px \+ min\(max\(var\(--x-level, 0\) - 6, 0\), 6\) \* 4px\)/u)
  assert.match(css, /\.x-list input\[type="checkbox"\] \{[^}]*border-color: var\(--muted\)/u, "an empty box is its border: 3:1 on the page")
  const block = (query: string): string => {
    const at = css.indexOf(query)
    assert.ok(at > 0, query)
    return css.slice(at, css.indexOf("\n}\n", at))
  }
  const forced = block("@media (forced-colors: active)")
  assert.match(forced, /\.x-icon[^{]*\{[^}]*forced-color-adjust: none; background: CanvasText/u, "a mask has no colour of its own in high contrast")
  assert.match(forced, /\.x-menu-item\[aria-checked="true"\][^{]*\{[^}]*outline: 2px solid Highlight/u, "what is chosen is outlined, not tinted")
  const print = block("@media print")
  assert.match(print, /\.x-inspector-body \{[^}]*overflow: visible/u, "a record prints whole, not one screen of it")
  assert.match(print, /\.x-inspector-foot[^{]*\{ display: none/u)
  assert.match(css, /\.x-inspector-foot \{[^}]*env\(safe-area-inset-bottom/u)
  assert.match(css, /\.x-list th\[data-align="end"\] \.x-sort \{ flex-direction: row-reverse; \}/u, "a head at the right edge ends where its values end")
})
