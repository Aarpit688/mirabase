// The shared parts with a face (src/x), rendered and driven with keys: the menu and the picker built on it, the radio
// group, the state mark, the "came from" block, the stamp inside a row, the foot's buttons and the confirm.
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, useState, type ComponentType, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/memory?space=sp_view", width: 1280, height: 900 })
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
let registry: typeof import("./x/registry.ts")
let notices: typeof import("./shell/notice-store.ts")
let bar: typeof import("./x/FilterBar.tsx")
const parts: Record<string, ComponentType<Props>> = {}

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true },
    cacheDir: "node_modules/.vite/test-x-parts-dom", resolve: { conditions: ["mirabase-local"] }, ssr: { resolve: { conditions: ["mirabase-local"] } },
  })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as typeof import("./i18n.ts")
  registry = await server.ssrLoadModule("/src/x/registry.ts") as typeof import("./x/registry.ts")
  notices = await server.ssrLoadModule("/src/shell/notice-store.ts") as typeof import("./shell/notice-store.ts")
  bar = await server.ssrLoadModule("/src/x/FilterBar.tsx") as typeof import("./x/FilterBar.tsx")
  for (const name of ["Menu", "FilterPicker", "RadioGroup", "StateMark", "CameFrom", "SourceStamp", "VerbButtons", "ConfirmFoot", "FilterBar"]) {
    const module = await server.ssrLoadModule(`/src/x/${name}.tsx`) as Record<string, unknown>
    parts[name] = module[name] as ComponentType<Props>
  }
  parts["InRow"] = ((await server.ssrLoadModule("/src/x/row-context.ts")) as typeof import("./x/row-context.ts")).InRow.Provider as unknown as ComponentType<Props>
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  history.replaceState(null, "", "/memory?space=sp_view")
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
})

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
const settle = async () => { await act(async () => { await pause(20) }) }
async function mount(child: ReactNode, language: "en" | "zh" | "es" = "en"): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  if (language !== "en") await i18n.loadLanguage(language)
  const value = { language, t: i18n.translator(language), setLanguage: () => undefined }
  await act(async () => { root?.render(createElement(i18n.LanguageContext.Provider, { value }, child)) })
  await settle()
  return host
}
const part = (name: string): ComponentType<Props> => parts[name] as ComponentType<Props>
const all = (host: Element | Document, selector: string): HTMLElement[] => [...host.querySelectorAll(selector)] as unknown as HTMLElement[]
const one = (host: Element | Document, selector: string): HTMLElement => {
  const found = host.querySelector(selector) as unknown as HTMLElement | null
  assert.ok(found !== null, `${selector} is drawn`)
  return found
}
const active = (): HTMLElement => document.activeElement as unknown as HTMLElement
/** A key on what has the focus; false when something took it (preventDefault). */
async function press(key: string): Promise<boolean> {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
  await act(async () => { active().dispatchEvent(event) })
  await settle()
  return !event.defaultPrevented
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => { target.click() })
  await settle()
}

test("a menu by keyboard: an arrow opens it with the focus on an item, arrows, Home, End and a letter move, Escape closes it alone", async () => {
  const chosen: string[] = []
  const items = [
    { id: "rename", label: "Rename", hint: "R", onSelect: () => { chosen.push("rename") } },
    { id: "move", label: "Move", reason: "Available when the file is ready", onSelect: () => { chosen.push("move") } },
    { id: "copy", label: "Copy path", onSelect: () => { chosen.push("copy") } },
    { id: "trash", label: "Move to trash", danger: true, onSelect: () => { chosen.push("trash") } },
  ]
  let outer = 0
  const host = await mount(createElement("div", { onKeyDown: (event: { key: string }) => { if (event.key === "Escape") outer += 1 } }, createElement(part("Menu"), { label: "More actions", items })))
  const button = one(host, "button[aria-haspopup]")
  act(() => { button.focus() })
  assert.equal(await press("ArrowDown"), false)
  assert.equal(button.getAttribute("aria-expanded"), "true")
  const list = one(document, '[role="menu"]')
  assert.notEqual((list as unknown as { style: { visibility: string } }).style.visibility, "hidden", "the list has its place before the focus moves in")
  assert.equal(active().getAttribute("data-item"), "rename", "the focus is on the first item, not on the button or the page")
  await press("ArrowDown")
  assert.equal(active().getAttribute("data-item"), "move", "an item that cannot be chosen is still read")
  await press("End")
  assert.equal(active().getAttribute("data-item"), "trash")
  await press("ArrowDown")
  assert.equal(active().getAttribute("data-item"), "rename", "the arrows go round")
  await press("ArrowUp")
  assert.equal(active().getAttribute("data-item"), "trash")
  await press("Home")
  assert.equal(active().getAttribute("data-item"), "rename")
  await press("m")
  assert.equal(active().getAttribute("data-item"), "move")
  await press("m")
  assert.equal(active().getAttribute("data-item"), "trash", "the next item that starts with the letter")
  // Escape closes the menu only: what is around it (an inspector, a sheet) does not hear it.
  assert.equal(await press("Escape"), false)
  assert.equal(document.querySelector('[role="menu"]'), null)
  assert.equal(active(), button, "the focus is back on the button")
  assert.equal(outer, 0)

  await press("ArrowUp")
  assert.equal(active().getAttribute("data-item"), "trash", "ArrowUp opens at the last item")
  await press("Home")
  await click(active())
  assert.deepEqual(chosen, ["rename"])
  assert.equal(active(), button)
  // An item with a reason does nothing and the menu stays.
  await click(button)
  await click(one(document, '[data-item="move"]'))
  assert.deepEqual(chosen, ["rename"])
  assert.ok(document.querySelector('[role="menu"]') !== null)
  await press("Tab")
  assert.equal(document.querySelector('[role="menu"]'), null, "Tab closes and moves on from the button")
})

test("a menu of choices: groups have their label, the choice in force is a checked radio item and gets the focus, counts stand at the right", async () => {
  const items = [
    { group: "type", label: "Type", items: [{ id: "fact", label: "Fact", checked: false, count: { n: 1280, exact: true }, onSelect: () => undefined }, { id: "decision", label: "Decision", checked: false, count: { n: 100, exact: false }, onSelect: () => undefined }] },
    { group: "state", label: "State", items: [{ id: "review", label: "To review", checked: true, count: "22", onSelect: () => undefined }] },
    { group: "none", label: "Empty", items: [] },
  ]
  const host = await mount(createElement(part("Menu"), { label: "Filter", items }, "Filter"))
  await click(one(host, "button[aria-haspopup]"))
  const groups = all(document, '[role="menu"] [role="group"]')
  assert.deepEqual(groups.map((group) => [group.getAttribute("aria-label"), group.querySelector(".x-menu-head")?.textContent]), [["Type", "Type"], ["State", "State"]], "a group without items is not drawn")
  assert.deepEqual(all(document, '[role="menu"] .x-menu-item').map((item) => [item.getAttribute("role"), item.getAttribute("aria-checked"), item.querySelector(".x-menu-count")?.textContent]), [["menuitemradio", "false", "1,280"], ["menuitemradio", "false", "100+"], ["menuitemradio", "true", "22"]])
  assert.equal(active().getAttribute("data-item"), "review", "the menu opens on what is chosen")
})

test("a picker: + Label until a value is chosen, then name and value; Any removes it; a required one always shows its value", async () => {
  const Picker = part("FilterPicker")
  const picks: (readonly [string, string | undefined])[] = []
  function Kind() {
    const [value, setValue] = useState<string | undefined>(undefined)
    return createElement("div", { className: "x-filterbar" }, createElement(Picker, {
      label: "Kind", values: { kind: value }, groups: [{ id: "kind", options: [{ id: "fact", label: "Fact" }, { id: "decision", label: "Decision" }] }],
      onPick: (group: string, option: string | undefined) => { picks.push([group, option]); setValue(option) },
    }))
  }
  const host = await mount(createElement(Kind))
  const button = one(host, "button.x-pick")
  assert.equal(button.textContent, "Kind")
  assert.equal(one(host, ".x-picker").getAttribute("data-on"), null)
  await click(button)
  assert.deepEqual(all(document, '[role="menu"] .x-menu-item').map((item) => item.textContent), ["Fact", "Decision"])
  await click(one(document, '[data-item="kind:decision"]'))
  assert.equal(button.textContent, "KindDecision")
  assert.equal(one(host, ".x-picker").getAttribute("data-on"), "true")
  await click(button)
  assert.deepEqual(all(document, '[role="menu"] .x-menu-item').map((item) => [item.textContent, item.getAttribute("aria-checked")]), [["Any", "false"], ["Fact", "false"], ["Decision", "true"]])
  await click(one(document, '[data-item="kind:any"]'))
  assert.equal(button.textContent, "Kind")
  assert.deepEqual(picks, [["kind", "decision"], ["kind", undefined]])
  assert.equal(active(), button, "the focus stays on the picker")

  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const sorted: (string | undefined)[] = []
  const required = await mount(createElement(Picker, { label: "Sort", required: true, named: true, values: { sort: "name" }, groups: [{ id: "sort", options: [{ id: "name", label: "Name" }, { id: "size", label: "Size" }] }], onPick: (_group: string, option: string | undefined) => { sorted.push(option) } }))
  assert.equal(one(required, "button.x-pick").textContent, "SortName")
  await click(one(required, "button.x-pick"))
  assert.deepEqual(all(document, '[role="menu"] .x-menu-item').map((item) => item.textContent), ["Name", "Size"], "no Any: there is always a value")
  await click(one(document, '[data-item="sort:name"]'))
  assert.deepEqual(sorted, [], "choosing what is chosen changes nothing")
})

test("a picker of several filters keeps one button; each value in force is a chip that removes it and hands the focus back", async () => {
  const Picker = part("FilterPicker")
  function Filters() {
    const [values, setValues] = useState<Readonly<Record<string, string | undefined>>>({ state: "review" })
    return createElement("div", { className: "x-filterbar" }, createElement(Picker, {
      label: "Filter", values, onPick: (group: string, option: string | undefined) => { setValues((now) => ({ ...now, [group]: option })) },
      groups: [{ id: "type", label: "Type", options: [{ id: "fact", label: "Fact" }] }, { id: "state", label: "State", options: [{ id: "review", label: "To review" }] }],
    }))
  }
  const host = await mount(createElement(Filters), "es")
  const button = one(host, "button.x-pick")
  assert.equal(button.textContent, "Filter")
  const chip = one(host, ".x-chip")
  assert.equal(chip.getAttribute("aria-label"), "Quitar el filtro To review")
  act(() => { chip.focus() })
  await click(chip)
  await settle()
  assert.equal(host.querySelector(".x-chip"), null)
  assert.equal(active(), button, "not the page body")
  await click(button)
  assert.deepEqual(all(document, '[role="menu"] .x-menu-head').map((head) => head.textContent), ["Type", "State"])
})

test("a radio group has one tab stop, and the arrows, Home and End move the choice", async () => {
  const Radio = part("RadioGroup")
  function View() {
    const [value, setValue] = useState("list")
    return createElement(Radio, { label: "View", value, onChange: setValue, options: [{ id: "list", label: "List" }, { id: "wall", label: "Wall" }, { id: "graph", label: "Graph" }] })
  }
  const host = await mount(createElement(View))
  const state = () => all(host, '[role="radio"]').map((radio) => [radio.textContent, radio.getAttribute("aria-checked"), radio.getAttribute("tabindex")])
  assert.equal(one(host, '[role="radiogroup"]').getAttribute("aria-label"), "View")
  assert.deepEqual(state(), [["List", "true", "0"], ["Wall", "false", "-1"], ["Graph", "false", "-1"]])
  act(() => { one(host, '[data-option="list"]').focus() })
  assert.equal(await press("ArrowRight"), false)
  assert.deepEqual(state(), [["List", "false", "-1"], ["Wall", "true", "0"], ["Graph", "false", "-1"]])
  assert.equal(active().textContent, "Wall", "the focus goes with the choice")
  await press("End")
  assert.equal(active().textContent, "Graph")
  await press("ArrowDown")
  assert.equal(active().textContent, "List", "round to the first")
  await press("ArrowLeft")
  assert.equal(active().textContent, "Graph")
  await press("Home")
  assert.deepEqual(state(), [["List", "true", "0"], ["Wall", "false", "-1"], ["Graph", "false", "-1"]])
  await click(one(host, '[data-option="wall"]'))
  assert.equal(one(host, '[data-option="wall"]').getAttribute("aria-checked"), "true")
})

test("one mark for a state, with the same words on every page; quiet keeps the word for a screen reader", async () => {
  const Mark = part("StateMark")
  const host = await mount(createElement("div", null, createElement(Mark, { state: "review" }), createElement(Mark, { state: "failed", quiet: true })), "zh")
  const marks = all(host, ".x-state")
  assert.deepEqual(marks.map((mark) => [mark.getAttribute("data-state"), mark.textContent]), [["review", "待审核"], ["failed", "失败"]])
  assert.equal(marks[0]?.querySelector("i")?.getAttribute("aria-hidden"), "true")
  assert.equal(marks[0]?.querySelector("span")?.className, "")
  assert.equal(marks[1]?.querySelector("span")?.className, "visually-hidden")
})

test("came from: the quote, the path without its slash, Open file in the record's own Space; the Content tab only where the text opens", async () => {
  const Came = part("CameFrom")
  const host = await mount(createElement("div", null,
    createElement(Came, { fileId: "f1", spaceId: "sp_other", path: "/product/pricing.md", quotes: ["Pro costs 29 USD.", " "], at: "ev_1", opens: true }),
    createElement(Came, { fileId: "f2", spaceId: "sp_other", path: "Standup notes", at: "ev_2", opens: false, note: "The file changed since." }),
    createElement(Came, { fileId: "f3", spaceId: "sp_other", path: undefined, opens: true, gone: true }),
  ))
  const [first, second, third] = all(host, ".x-came")
  assert.ok(first !== undefined && second !== undefined && third !== undefined)
  assert.deepEqual(all(first, "blockquote").map((quote) => quote.textContent), ["Pro costs 29 USD."], "an empty quote is not drawn")
  assert.equal(one(first, ".x-came-path").textContent, "product/pricing.md")
  const link = one(first, "a.x-link")
  assert.equal(link.textContent, "Open file")
  const href = new URL(link.getAttribute("href") ?? "", "https://console.test")
  assert.deepEqual([href.pathname, href.searchParams.get("space"), href.searchParams.get("open"), href.searchParams.get("tab"), href.searchParams.get("at")], ["/files", "sp_other", "file:f1", "content", "ev_1"])
  const plain = new URL(one(second, "a.x-link").getAttribute("href") ?? "", "https://console.test")
  assert.deepEqual([plain.searchParams.get("open"), plain.searchParams.get("tab"), plain.searchParams.get("at")], ["file:f2", null, null], "an item whose text cannot be opened is linked alone")
  assert.equal(one(second, ".x-came-note").textContent, "The file changed since.")
  assert.equal(third.querySelector("a"), null, "a deleted file has no link")
})

test("a source stamp is a tab stop in an inspector and none inside a row; its path has no leading slash", async () => {
  const Stamp = part("SourceStamp")
  const host = await mount(createElement("div", null,
    createElement(Stamp, { path: "/eng/runbook.md", fileId: "f1", at: "m1" }),
    createElement(part("InRow"), { value: true }, createElement(Stamp, { path: "/eng/runbook.md", fileId: "f1", at: "m1", opens: false, spaceId: "sp_other" })),
  ))
  const [free, inRow] = all(host, "a.x-stamp")
  assert.equal(free?.textContent, "eng/runbook.md")
  assert.equal(free?.getAttribute("tabindex"), null)
  assert.ok((free?.getAttribute("href") ?? "").includes("tab=content") && (free?.getAttribute("href") ?? "").includes("space=sp_view"))
  assert.equal(inRow?.getAttribute("tabindex"), "-1")
  assert.ok(!(inRow?.getAttribute("href") ?? "").includes("tab=") && (inRow?.getAttribute("href") ?? "").includes("space=sp_other"))
})

type Rec = { readonly id: string; readonly busy?: boolean }
function verbSet(items: readonly Rec[], language: "en" | "es", verbs?: readonly unknown[]) {
  const run = async () => undefined
  const table = verbs ?? [
    { id: "reprocess", label: "verb.reprocess", foot: true, allowed: (_caps: unknown, item: Rec) => (item.busy === true ? { reason: () => "Available when the file has been read to its end" } : true), run },
    { id: "download", label: "verb.download", foot: true, allowed: () => true, run },
    { id: "copyPath", label: "verb.copyPath", allowed: () => true, run },
    { id: "trash", label: "verb.trash", key: "Delete", danger: true, foot: true, allowed: () => true, run },
  ]
  const ctx = { api: {}, spaceId: "sp_view", caps: {}, language, t: i18n.translator(language), notify: () => undefined, hold: () => undefined, done: () => undefined }
  return registry.verbSetOf("file", table as never, items as never, ctx as never)
}

test("the inspector's foot: the same three buttons in every language, Copy in the menu; a verb that cannot run does not take another's place", async () => {
  const Buttons = part("VerbButtons")
  for (const language of ["en", "es"] as const) {
    const host = await mount(createElement("div", { style: { width: "420px" } }, createElement(Buttons, { set: verbSet([{ id: "1" }], language), list: "foot" })), language)
    assert.deepEqual(all(host, ".x-verb > button").map((button) => button.getAttribute("data-verb")), ["reprocess", "download", "trash"], language)
    await click(one(host, "button[aria-haspopup]"))
    assert.deepEqual(all(document, '[role="menu"] .x-menu-item').map((item) => item.getAttribute("data-item")), ["copyPath"], "the menu holds the rest, nothing twice")
    act(() => { root?.unmount() })
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  }
  const host = await mount(createElement(Buttons, { set: verbSet([{ id: "2", busy: true }], "en"), list: "foot" }))
  assert.deepEqual(all(host, ".x-verb > button").map((button) => button.getAttribute("data-verb")), ["download", "trash"], "the long reason has no room: its verb is in the menu")
  await click(one(host, "button[aria-haspopup]"))
  const moved = one(document, '[data-item="reprocess"]')
  assert.equal(moved.getAttribute("aria-disabled"), "true")
  assert.equal(moved.querySelector(".x-menu-reason")?.textContent, "Available when the file has been read to its end")
})

test("a foot whose verbs are all buttons draws no empty menu; a button that cannot run keeps the focus and says why", async () => {
  const Buttons = part("VerbButtons")
  const run = async () => undefined
  let ran = 0
  const verbs = [
    { id: "confirm", label: "verb.confirm", foot: true, allowed: () => ({ reason: () => "Not yet" }), run: async () => { ran += 1 } },
    { id: "reject", label: "verb.reject", foot: true, allowed: () => true, run },
  ]
  const host = await mount(createElement(Buttons, { set: verbSet([{ id: "1" }], "en", verbs), list: "foot" }))
  assert.equal(host.querySelector("button[aria-haspopup]"), null, "no button that opens nothing")
  const blocked = one(host, 'button[data-verb="confirm"]')
  assert.equal((blocked as unknown as HTMLButtonElement).disabled, false, "not disabled: it can hold the focus")
  assert.equal(blocked.getAttribute("aria-disabled"), "true")
  assert.equal(document.getElementById(blocked.getAttribute("aria-describedby") ?? "")?.textContent, "Not yet")
  act(() => { blocked.focus() })
  await click(blocked)
  assert.equal(ran, 0)
  assert.equal(active(), blocked)
})

test("a question is about the records it was asked for: once others stand in their place it is gone, and stays gone", async () => {
  const Buttons = part("VerbButtons")
  const ran: string[] = []
  const verbs = [{
    id: "trash", label: "verb.trash", danger: true, foot: true, allowed: () => true,
    confirm: () => ({ title: "Forget this memory?", confirm: "Forget" }),
    run: async (items: readonly Rec[]) => { ran.push(...items.map((item) => item.id)) },
  }]
  const value = { language: "en" as const, t: i18n.translator("en"), setLanguage: () => undefined }
  const of = (...ids: string[]) => createElement(Buttons, { set: verbSet(ids.map((id) => ({ id })), "en", verbs), list: "foot" })
  const show = async (...ids: string[]) => { await act(async () => { root?.render(createElement(i18n.LanguageContext.Provider, { value }, of(...ids))) }); await settle() }
  const host = await mount(of("1"))
  const asks = (): boolean => /Forget this memory\?/u.test(host.textContent ?? "")
  await click(one(host, 'button[data-verb="trash"]'))
  assert.ok(asks())
  await show("1")
  assert.ok(asks(), "the same record read again keeps its question")
  await show("2")
  assert.equal(asks(), false, "the next record was not asked about")
  await show("1")
  assert.equal(asks(), false, "going back does not open it again")
  assert.deepEqual(ran, [])
  await click(one(host, 'button[data-verb="trash"]'))
  // The panel takes no click in its first moment.
  await act(async () => { await pause(500) })
  await click(all(host, "button").find((button) => button.textContent === "Forget") as HTMLElement)
  assert.deepEqual(ran, ["1"])
})

test("a destructive question starts on Cancel, so the Enter that asked cannot answer; another starts on its verb", async () => {
  const Confirm = part("ConfirmFoot")
  let confirmed = 0
  let cancelled = 0
  await mount(createElement(Confirm, { text: { title: "Deletes 3 files of Support. This cannot be undone.", confirm: "Delete permanently" }, onConfirm: () => { confirmed += 1 }, onCancel: () => { cancelled += 1 } }))
  assert.equal(active().textContent, "Cancel")
  await click(active())
  assert.deepEqual([confirmed, cancelled], [0, 1])
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const plain = await mount(createElement(Confirm, { danger: false, text: { title: "Restore 3 files?", confirm: "Restore" }, onConfirm: () => { confirmed += 1 }, onCancel: () => undefined }))
  assert.equal(active().textContent, "Restore")
  assert.ok(plain.contains(active()))
})

test("a count chip's square is coloured only above zero; the filter's result is said once the typing rests", async () => {
  const Bar = part("FilterBar")
  const chips = [
    { id: "failed", label: "Failed", count: { n: 0, exact: true }, tone: "bad", on: false, onToggle: () => undefined },
    { id: "review", label: "To review", count: { n: 4, exact: true }, tone: "info", on: false, onToggle: () => undefined },
  ]
  const field = (value: string, found: string) => ({ value, onChange: () => undefined, label: "Filter files", found })
  const host = await mount(createElement(Bar, { field: field("", "12 files"), chips }))
  assert.deepEqual(all(host, ".x-chip").map((chip) => [chip.getAttribute("data-tone"), chip.querySelector(".x-chip-count")?.getAttribute("data-none")]), [["none", "true"], ["info", null]])
  const before = notices.liveSaid().at
  const value = { language: "en" as const, t: i18n.translator("en"), setLanguage: () => undefined }
  const render = async (text: string, found: string) => { await act(async () => { root?.render(createElement(i18n.LanguageContext.Provider, { value }, createElement(Bar, { field: field(text, found), chips }))) }) }
  await render("p", "5 files")
  await render("pr", "2 files")
  assert.equal(notices.liveSaid().at, before, "nothing is said per key")
  await act(async () => { await pause(bar.FOUND_REST_MS + 50) })
  assert.equal(notices.liveText(), "2 files")
  assert.equal(notices.liveSaid().at, before + 1, "one announcement for the word")
})
