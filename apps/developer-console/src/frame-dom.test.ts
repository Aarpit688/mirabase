// The frame (shell/Frame.tsx): sidebar, rail and phone bars by width, the counts beside the pages, the Space switcher
// with what needs a person in each Space, Help, the page bar's host, and `inert` under a modal layer. Rendered against
// an API that answers from a table. happy-dom lays nothing out, so widths are read from `data-nav` and the style
// sheet's own numbers.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, useState, type ComponentType, type Context } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "http://127.0.0.1:4011/", width: 1440, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "SVGElement", "HTMLButtonElement", "HTMLInputElement", "HTMLSelectElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "PointerEvent", "PopStateEvent", "FocusEvent", "InputEvent", "MutationObserver", "ResizeObserver", "CSS",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
for (const name of ["dispatchEvent", "addEventListener", "removeEventListener", "matchMedia"] as const) {
  Object.defineProperty(globalThis, name, { value: (window[name] as (...args: never[]) => unknown).bind(window), configurable: true, writable: true })
}
Object.defineProperty(globalThis, "innerWidth", { get: () => window.innerWidth, configurable: true })
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
Object.defineProperty(globalThis, "scrollTo", { value: () => undefined, configurable: true, writable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let Frame: ComponentType<Props>
let PageBar: ComponentType<Props>
let routes: typeof import("./routes.ts")
let model: typeof import("./shell/sidebar.ts")
let strings: typeof import("./shell/strings.ts")
let help: typeof import("./shell/HelpSheet.tsx")
let phone: typeof import("./shell/PhoneBars.tsx")
let modal: typeof import("./shell/modal-store.ts")
let needs: typeof import("./shell/needs-store.ts")
let store: typeof import("./shell/store.ts")
let spaces: typeof import("./space-store.ts")
let check: typeof import("./x/strings-check.ts")
let edition: typeof import("./edition/local.tsx")
let held: typeof import("./shell/held.ts")
let uploads: typeof import("./shell/upload-store.ts")
let keyring: typeof import("./shell/keys.ts")

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true },
    cacheDir: "node_modules/.vite/test-frame-dom", resolve: { conditions: ["mirabase-local"] }, ssr: { resolve: { conditions: ["mirabase-local"] } },
  })
  const load = async <T>(path: string): Promise<T> => await server.ssrLoadModule(path) as T
  i18n = await load("/src/i18n.ts")
  ;({ Frame } = await load<{ Frame: ComponentType<Props> }>("/src/shell/Frame.tsx"))
  ;({ PageBar } = await load<{ PageBar: ComponentType<Props> }>("/src/x/PageBar.tsx"))
  routes = await load("/src/routes.ts")
  model = await load("/src/shell/sidebar.ts")
  strings = await load("/src/shell/strings.ts")
  help = await load("/src/shell/HelpSheet.tsx")
  phone = await load("/src/shell/PhoneBars.tsx")
  modal = await load("/src/shell/modal-store.ts")
  needs = await load("/src/shell/needs-store.ts")
  store = await load("/src/shell/store.ts")
  spaces = await load("/src/space-store.ts")
  check = await load("/src/x/strings-check.ts")
  edition = await load("/src/edition/local.tsx")
  held = await load("/src/shell/held.ts")
  uploads = await load("/src/shell/upload-store.ts")
  keyring = await load("/src/shell/keys.ts")
  // The palette's chunks are read before the first test, so a test never waits on the module loader.
  await load("/src/shell/CommandPalette.tsx")
  await load("/src/shell/palette-results.tsx")
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  spaces.resetSpaceStore()
  needs.resetNeeds()
  held.resetHeld()
  uploads.resetUploads()
  store.clearStore()
  window.happyDOM.setViewport({ width: 1440, height: 900 })
  history.replaceState(null, "", "/")
  document.body.innerHTML = '<div id="outside"></div><div id="root"></div>'
})

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
const settle = async () => { await act(async () => { await pause(25) }) }
const text = (node: Element | null | undefined): string => node?.textContent ?? ""
async function click(element: Element | null | undefined): Promise<void> {
  assert.ok(element, "nothing to click")
  await act(async () => { (element as unknown as HTMLElement).click() })
  await settle()
}
async function type(input: Element, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function key(target: EventTarget, name: string, init: KeyboardEventInit = {}): Promise<void> {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })) })
  await settle()
}

// ---- The account: two Spaces, failed files and memories to review in each, three keys ----

const SESSION = { account_id: "acc_1", tenant_id: "ten_1", principal_id: "prn_1", role: "owner", email: "lin@example.test", providers: [], current_terms_version: "1", terms_accepted: true, created_at: "2026-12-01T00:00:00Z" }
const SPACE_A = { id: "spc_a", name: "Handbook", is_default: true, access_role: "owner", created_at: "2026-12-01T00:00:00Z" }
const SPACE_B = { id: "spc_b", name: "Research notes", is_default: false, access_role: "owner", created_at: "2026-12-02T00:00:00Z" }
const SPACE_C = { id: "spc_c", name: "Archive", is_default: false, access_role: "owner", created_at: "2026-12-03T00:00:00Z" }
const failed = (id: string, space: string) => ({ id, space_id: space, state: "failed" })
const review = (id: string, space: string) => ({ id, space_id: space, status: "candidate" })
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

type Table = {
  spaces?: readonly unknown[]
  failed?: readonly unknown[]
  review?: readonly unknown[]
  more?: boolean
  keys?: readonly unknown[]
  spacesFail?: boolean
}
function api(table: Table = {}) {
  const calls: string[] = []
  const created: string[] = []
  const all = [...(table.spaces ?? [SPACE_A, SPACE_B, SPACE_C])]
  return {
    calls, created,
    listSpaces: async () => {
      calls.push("listSpaces")
      if (table.spacesFail === true) throw new Error("unreachable")
      return { data: all }
    },
    entriesEverywhere: async () => ({ data: table.failed ?? [failed("ent_1", "spc_a"), failed("ent_2", "spc_a"), failed("ent_3", "spc_b")], ...(table.more === true ? { next_cursor: "more" } : {}) }),
    whoami: async () => ({ effective_capabilities: ["knowledge:read", "knowledge:write", "memory:confirm"] }),
    memoriesEverywhere: async () => { calls.push("review"); return ({ data: table.review ?? [review("mem_1", "spc_a"), review("mem_2", "spc_b"), review("mem_3", "spc_b"), review("mem_4", "spc_b")] }) },
    listKeys: async () => { calls.push("listKeys"); return { data: table.keys ?? [{ id: "key_1", expires_at: inDays(3) }, { id: "key_2", expires_at: inDays(30) }, { id: "key_3" }] } },
    createSpace: async (name: string) => {
      created.push(name)
      const space = { id: "spc_new", name, is_default: false, access_role: "owner", created_at: "2026-12-23T00:00:00Z" }
      all.push(space)
      return space
    },
  }
}

async function mount(width: number, props: Props = {}, language: Language = "en"): Promise<HTMLElement> {
  window.happyDOM.setViewport({ width, height: 900 })
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  const listed = routes.ROUTES.filter((route) => edition.edition.hasRoute(route.path))
  const all = {
    api: api(), features: undefined, routes: listed, route: "/", pageKey: "/", go: () => undefined, session: SESSION, space: SPACE_A, onSignOut: () => undefined,
    children: createElement("div", { className: "page" }, createElement(PageBar, { title: "Home", count: "3 files" })),
    ...props,
  }
  await act(async () => {
    root?.render(createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, createElement(Frame, all)))
  })
  await settle()
  return host
}
const frame = (host: HTMLElement) => host.querySelector(".x-app") as unknown as HTMLElement
const link = (host: HTMLElement, path: string) => [...host.querySelectorAll("nav a")].find((item) => (item.getAttribute("href") ?? "").split("?")[0] === path)
const count = (host: HTMLElement, path: string) => link(host, path)?.querySelector(".sidebar-count") ?? null

test("1440 is the sidebar, 1280 and 800 the rail, 390 the phone bars; the style sheet gives them 224 and 56 px", async () => {
  assert.deepEqual([1440, 1439, 1280, 800, 768, 767, 390].map(model.navModeFor), ["wide", "rail", "rail", "rail", "rail", "phone", "phone"])
  for (const [width, mode] of [[1440, "wide"], [1280, "rail"], [800, "rail"], [390, "phone"]] as const) {
    if (root !== undefined) act(() => { root?.unmount() })
    const host = await mount(width)
    assert.equal(frame(host).dataset["nav"], mode, `${String(width)} px`)
    assert.equal(host.querySelectorAll("nav").length, 1, `one nav at ${String(width)} px`)
    assert.equal(host.querySelector("aside.x-side")?.getAttribute("data-mode") ?? "phone", mode)
    assert.equal(host.querySelector(".x-phone-nav") !== null, mode === "phone")
  }
  const css = readFileSync(new URL("./shell/frame.css", import.meta.url), "utf8")
  assert.match(css, /\.x-app \{\s*--x-side: 224px;/u)
  assert.match(css, new RegExp(`@media \\(max-width: ${String(model.WIDE_MIN_WIDTH - 0.02)}px\\) \\{ \\.x-app \\{ --x-side: 56px; \\} \\}`, "u"))
  assert.match(css, new RegExp(`@media \\(max-width: ${String(model.RAIL_MIN_WIDTH - 0.02)}px\\) \\{\\s*\\.x-app \\{\\s*--x-side: 0px;`, "u"))
})

test("the sidebar's order: Search, the Space switcher, the Space's pages, the account's pages, Help, the account", async () => {
  const host = await mount(1440)
  const side = host.querySelector("aside.x-side") as unknown as HTMLElement
  const order = [".x-brand", ".x-find", ".x-space-button", "nav", ".x-help > button", ".x-acct-button"].map((selector) => side.querySelector(selector))
  assert.ok(order.every((element) => element !== null))
  for (let index = 1; index < order.length; index += 1) {
    assert.ok(((order[index - 1] as Element).compareDocumentPosition(order[index] as Element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, `part ${String(index)} follows`)
  }
  assert.deepEqual([...side.querySelectorAll(".x-side-label")].map(text), ["Space", "Account"])
  assert.equal(text(side.querySelector(".x-brand-tag")), "LOCAL")
  assert.equal(link(host, "/")?.getAttribute("aria-current"), "page")
  assert.equal(link(host, "/files")?.getAttribute("href"), "/files?space=spc_a", "a Space page keeps the Space")
  assert.equal(link(host, "/usage")?.getAttribute("href"), "/usage")
  assert.equal(text(side.querySelector(".x-acct-name")), "lin@example.test")
})

test("counts: failed files in red on Files, memories to review in blue on Memory, expiring keys in red on Agents; none elsewhere, none at zero", async () => {
  const host = await mount(1440)
  assert.equal(text(count(host, "/files")), "2")
  assert.equal(count(host, "/files")?.getAttribute("data-tone"), "bad")
  assert.equal(count(host, "/files")?.getAttribute("aria-label"), "2 failed files")
  assert.equal(link(host, "/files")?.getAttribute("aria-label"), "Files, 2 failed files")
  assert.equal(text(link(host, "/files")?.querySelector(".x-nav-text")), "Files", "the link's text stays its label")
  assert.equal(text(count(host, "/memory")), "1")
  assert.equal(count(host, "/memory")?.getAttribute("data-tone"), "info")
  assert.equal(count(host, "/memory")?.getAttribute("aria-label"), "1 memory to review")
  assert.equal(text(count(host, "/agents")), "1", "one of three keys expires within seven days")
  assert.equal(count(host, "/agents")?.getAttribute("data-tone"), "bad")
  assert.equal(host.querySelectorAll(".sidebar-count").length, 3, "no other page has a count")
  assert.equal(count(host, "/"), null, "Home has no guide badge")
  const css = readFileSync(new URL("./shell/frame.css", import.meta.url), "utf8")
  assert.match(css, /\.sidebar-count\[data-tone\]::before, \.x-need::before \{[^}]*background: var\(--accent\)/u)
  assert.match(css, /\.sidebar-count\[data-tone="bad"\]::before, \.x-need\[data-tone="bad"\]::before \{ background: var\(--danger\)/u)
})

test("counts: a list not read to its end is a lower bound; failed files set aside are not counted; a member has no key count", async () => {
  store.bindStore("acc_1")
  store.stored<readonly string[]>("ignored.spc_a", [])[1](["ent_1", "ent_2"])
  const partial = api({ more: true })
  const host = await mount(1280, { api: partial, session: { ...SESSION, role: "member" } })
  assert.equal(count(host, "/files"), null, "both failed files of this Space were set aside")
  assert.equal(text(count(host, "/memory")), "1+")
  assert.equal(count(host, "/agents"), null)
  assert.ok(!partial.calls.includes("listKeys"), "a member's keys are not read for the count")
  assert.equal(link(host, "/memory")?.getAttribute("data-short"), "Memory")
  assert.equal(link(host, "/memory")?.getAttribute("title"), "Memory", "the rail names the page in full")
  assert.equal(link(host, "/memory")?.getAttribute("aria-label"), "Memory, 1+ memories to review")
  assert.equal(link(host, "/context")?.getAttribute("aria-label"), "Context")
})

test("the Space switcher: every Space with what needs a person there, a filter, and nothing where nothing does", async () => {
  const host = await mount(1440)
  const button = host.querySelector(".x-space-button") as unknown as HTMLButtonElement
  assert.equal(button.getAttribute("aria-label"), "Space: Handbook")
  assert.equal(button.getAttribute("aria-expanded"), "false")
  await click(button)
  const pop = host.querySelector('[data-testid="space-switcher"]') as unknown as HTMLElement
  assert.ok(pop)
  const options = () => [...pop.querySelectorAll('[role="option"]')]
  assert.deepEqual(options().map((option) => [text(option.querySelector(".x-space-name")), text(option.querySelector(".x-need"))]), [["Handbook", "3"], ["Research notes", "4"], ["Archive", ""]])
  assert.equal(options()[2]?.querySelector(".x-need"), null, "no count at zero")
  assert.equal(options()[1]?.querySelector(".x-need")?.getAttribute("aria-label"), "1 failed file, 3 memories to review")
  assert.equal(options()[0]?.getAttribute("aria-current"), "true")
  assert.equal(options()[1]?.getAttribute("href"), "/?space=spc_b")
  const field = pop.querySelector('input[role="combobox"]') as unknown as HTMLInputElement
  assert.ok(document.activeElement === field, "the filter has the focus")
  await type(field, "rch")
  assert.deepEqual(options().map((option) => text(option.querySelector(".x-space-name"))), ["Research notes", "Archive"])
  await type(field, "zzz")
  assert.equal(options().length, 0)
  assert.match(text(pop), /No Space matches “zzz”\./u)
  await key(field, "Escape")
  assert.equal(host.querySelector('[data-testid="space-switcher"]'), null)
  assert.ok(document.activeElement === button, "Esc gives the focus back")
})

test("choosing a Space: a Space page stays and changes Space; an account page opens the Space's Home", async () => {
  history.replaceState(null, "", "/files?space=spc_a&open=file:ent_9")
  let host = await mount(1440, { route: "/files" })
  await click(host.querySelector(".x-space-button"))
  await click([...host.querySelectorAll('[role="option"]')][1])
  assert.equal(`${location.pathname}${location.search}`, "/files?space=spc_b", "the page stays, the open record goes")

  act(() => { root?.unmount() })
  history.replaceState(null, "", "/usage")
  host = await mount(1440, { route: "/usage" })
  await click(host.querySelector(".x-space-button"))
  const field = host.querySelector('input[role="combobox"]') as unknown as HTMLInputElement
  await key(field, "ArrowDown")
  await key(field, "Enter")
  assert.equal(`${location.pathname}${location.search}`, "/?space=spc_b", "from an account page: that Space's Home")
})

test("the Space switcher: New Space for those who manage the team, Manage Spaces where the page exists, Retry when unread", async () => {
  const table = api()
  let host = await mount(1440, { api: table })
  await click(host.querySelector(".x-space-button"))
  assert.equal(host.querySelector('[data-testid="space-switcher"] a[href="/spaces"]') !== null, routes.ROUTES.some((route) => route.path === "/spaces") && edition.edition.hasRoute("/spaces"))
  await click(host.querySelector('[data-testid="space-new"]'))
  const name = host.querySelector(".x-space-form input") as unknown as HTMLInputElement
  await click(host.querySelector('.x-space-form button[type="submit"]'))
  assert.deepEqual(table.created, [], "an empty name is not sent")
  assert.equal(name.getAttribute("aria-invalid"), "true")
  await type(name, "  Field notes ")
  await click(host.querySelector('.x-space-form button[type="submit"]'))
  assert.deepEqual(table.created, ["Field notes"])
  assert.equal(`${location.pathname}${location.search}`, "/?space=spc_new", "the new Space opens")

  act(() => { root?.unmount() })
  spaces.resetSpaceStore()
  const broken = api({ spacesFail: true })
  host = await mount(1440, { api: broken, space: undefined, session: { ...SESSION, role: "member" } })
  await click(host.querySelector(".x-space-button"))
  const pop = host.querySelector('[data-testid="space-switcher"]') as unknown as HTMLElement
  assert.equal(pop.querySelector('[data-testid="space-new"]'), null, "a member cannot create a Space")
  assert.match(text(pop.querySelector('[role="alert"]')), /could not be read/u)
  const before = broken.calls.filter((call) => call === "listSpaces").length
  await click([...pop.querySelectorAll("button")].find((item) => text(item) === "Retry"))
  assert.ok(broken.calls.filter((call) => call === "listSpaces").length > before, "Retry reads again")
})

test("the page bar is the frame's: the page's title, count and actions are drawn in it, inside main", async () => {
  const host = await mount(1440)
  const bar = host.querySelector("main#main > header.x-pagebar") as unknown as HTMLElement
  assert.ok(bar, "the bar is the first part of main")
  assert.equal(text(bar.querySelector("h1")), "Home")
  assert.equal(text(bar.querySelector('[data-testid="page-count"]')), "3 files")
  assert.equal(host.querySelectorAll("h1").length, 1)
  assert.equal(host.querySelector("main")?.getAttribute("tabindex"), "-1")
  assert.ok(host.querySelector("main")?.classList.contains("x-main"))
  assert.equal(host.querySelector("a.skip")?.getAttribute("href"), "#main")
})

test("a modal layer makes the sidebar and the bar inert; notices stay reachable", async () => {
  const host = await mount(1440)
  const side = host.querySelector("aside.x-side") as unknown as HTMLElement
  const bar = host.querySelector("header.x-pagebar") as unknown as HTMLElement
  assert.equal(side.hasAttribute("inert"), false)
  let close: () => void = () => undefined
  await act(async () => { close = modal.openModalLayer() })
  assert.equal(side.hasAttribute("inert"), true)
  assert.equal(bar.hasAttribute("inert"), true)
  assert.equal(host.querySelector(".x-notices")?.closest("[inert]"), null)
  await act(async () => { close() })
  assert.equal(side.hasAttribute("inert"), false)
  assert.equal(bar.hasAttribute("inert"), false)
})

test("Help: the docs of this page, the key map, and a switch that turns the letter keys off", async () => {
  store.bindStore("acc_1")
  const host = await mount(1440, { route: "/files" })
  const panel = host.querySelector('[data-testid="help"]') as unknown as HTMLElement
  assert.equal(panel.hidden, true)
  await key(document.body, "?")
  assert.equal(panel.hidden, false, "? opens Help")
  const outs = [...panel.querySelectorAll("a.x-pop-row")]
  assert.deepEqual(outs.map((item) => text(item.querySelector(".x-pop-row-text"))), ["Docs: Files", "API reference", "Support"])
  assert.ok(outs.every((item) => (item.getAttribute("href") ?? "").startsWith("https://mirabase.io/") && item.getAttribute("target") === "_blank"))
  const rows = [...panel.querySelectorAll(".x-keymap-row")]
  assert.ok(rows.some((row) => /Switch Space/u.test(text(row)) && text(row.querySelector("kbd")) === "S"))
  assert.ok(rows.some((row) => /Go to Files/u.test(text(row))))
  assert.equal(rows.filter((row) => row.getAttribute("data-off") === "true").length, 0)
  await click(panel.querySelector('[data-testid="keys-off"]'))
  assert.equal(store.stored("keys", true)[0](), false)
  assert.equal(panel.querySelector('[data-testid="keys-off"]')?.getAttribute("aria-checked"), "true")
  assert.ok(rows.some((row) => row.getAttribute("data-off") === "true"), "the letter keys are marked off")
  assert.equal(rows.find((row) => /Close the menu/u.test(text(row)))?.getAttribute("data-off"), null, "Esc is not a letter key")
  await key(document.body, "Escape")
  assert.equal(panel.hidden, true)
  await key(document.body, "?")
  assert.equal(panel.hidden, true, "with the keys off, ? types a question mark")
})

test("printed, a page is the page alone, as long as it is", () => {
  const css = readFileSync(new URL("./shell/frame.css", import.meta.url), "utf8")
  const print = css.slice(css.lastIndexOf("@media print"))
  assert.match(print, /\.x-app, \.x-main, [^{]*\{ display: block; height: auto; overflow: visible; \}/u)
  assert.match(print, /\.x-app > :not\(\.x-main\)[^{]*\{ display: none; \}/u)
})

test("printed from the dark theme, a page is drawn light, and dark again afterwards", async () => {
  await mount(1440)
  const root = document.documentElement
  const before = root.dataset.theme
  try {
    root.dataset.theme = "dark"
    dispatchEvent(new Event("beforeprint"))
    assert.equal(root.dataset.theme, "light")
    dispatchEvent(new Event("afterprint"))
    assert.equal(root.dataset.theme, "dark")
    root.dataset.theme = "light"
    dispatchEvent(new Event("beforeprint"))
    dispatchEvent(new Event("afterprint"))
    assert.equal(root.dataset.theme, "light", "a light screen stays light")
  } finally {
    if (before === undefined) delete root.dataset.theme
    else root.dataset.theme = before
  }
})

test("the key map lists only the pages this session has", () => {
  const s = i18n.stringsOf(strings.FRAME_STRINGS)("en")
  const t = i18n.translator("en")
  const all = help.keyRows(s, t, routes.ROUTES, true)
  assert.equal(all[0]?.keys[0], "⌘ K")
  assert.ok(all.some((row) => row.keys.join(" ") === "G then H"))
  const none = help.keyRows(s, t, [], false)
  assert.equal(none[0]?.keys[0], "Ctrl K")
  assert.equal(none.filter((row) => row.keys[0] === "G").length, 0)
  // A key that belongs to one page is listed where that page hears it.
  const here = help.keyRows(s, t, [], false, (key) => key === "u").map((row) => row.keys[0])
  assert.ok(here.includes("U") && !here.includes("C") && !here.includes("/"))
})

test("the phone: five pages in the bottom bar, the rest with Help and the account in the menu", async () => {
  const host = await mount(390)
  assert.equal(host.querySelector("aside.x-side"), null)
  const tabs = [...host.querySelectorAll("nav.x-phone-nav a")]
  assert.deepEqual(tabs.map((tab) => text(tab.querySelector(".x-nav-text"))), ["Home", "Files", "Knowledge", "Memory", "Context"])
  assert.equal(tabs[0]?.getAttribute("aria-current"), "page")
  assert.equal(tabs[1]?.getAttribute("aria-label"), "Files, 2 failed files")
  assert.ok(host.querySelector(".x-phone-top .x-space-button"), "the Space switcher is in the top row")
  const menu = host.querySelector('.x-phone-top button[aria-label="Menu"]') as unknown as HTMLButtonElement
  await click(menu)
  const sheet = host.querySelector('[data-testid="phone-menu"]') as unknown as HTMLElement
  assert.equal(sheet.getAttribute("aria-modal"), "true")
  const listed = routes.ROUTES.filter((route) => edition.edition.hasRoute(route.path))
  assert.deepEqual([...sheet.querySelectorAll(".x-phone-pages a")].map((item) => (item.getAttribute("href") ?? "").split("?")[0]), phone.phoneTabs(listed).rest.map((route) => route.path))
  assert.match(text(sheet), /API reference/u)
  assert.match(text(sheet), /lin@example\.test/u)
  assert.equal(sheet.querySelectorAll('[role="radio"][data-theme-choice]').length, 3)
  assert.equal(host.querySelector(".x-phone-nav")?.hasAttribute("inert"), true, "the bars are inert under the menu")
  // A radio group is one tab stop, and the arrows move inside it.
  const groups = [...sheet.querySelectorAll('[role="radiogroup"]')]
  assert.deepEqual(groups.map((group) => group.querySelectorAll('[tabindex="0"]').length), [1, 1, 1], "shortcuts, theme, language")
  const languages = [...(groups[2]?.querySelectorAll('[role="radio"]') ?? [])] as unknown as HTMLElement[]
  languages[0]?.focus()
  await key(languages[0] as HTMLElement, "ArrowRight")
  assert.ok(document.activeElement === languages[1])
  assert.equal(languages[0]?.getAttribute("aria-checked"), "true", "moving does not choose: a language closes the menu")
  await key(languages[1] as HTMLElement, "Tab")
  assert.ok(!languages.includes(document.activeElement as unknown as HTMLElement), "Tab leaves the group")
  await key(document.body, "Escape")
  assert.ok(host.querySelector('[data-testid="phone-menu"]') === null)
  assert.ok(document.activeElement === menu)
})

test("the frame's keys: G then F goes to Files in the Space in view", async () => {
  store.bindStore("acc_1")
  await mount(1440)
  await key(document.body, "g")
  await key(document.body, "f")
  assert.equal(`${location.pathname}${location.search}`, "/files?space=spc_a")
})

test("under a finger every control of the frame is 44 px and the key hints are not drawn", () => {
  const css = readFileSync(new URL("./shell/frame.css", import.meta.url), "utf8")
  const coarse = css.slice(css.lastIndexOf("@media (pointer: coarse)"))
  assert.ok(coarse.includes(".x-find, .x-space-button, .x-acct-button, .x-nav-link, .x-pop-row, .x-space-option, .x-choice > button { min-height: 44px; }"), "the frame's controls are 44 px")
  assert.match(coarse, /\.x-key, \.x-nav-key, \.x-help-keys \{ display: none; \}/u)
  assert.match(css, /\.x-phone-button \{[^}]*width: 44px; height: 44px;/u)
  assert.ok(!/border-radius: [1-9]|box-shadow: (?!none)|gradient\(/u.test(css), "square corners, no shadows, no gradients")
})

test("the frame's strings: three languages with the same keys, and rail labels of at most nine characters", () => {
  assert.deepEqual(check.stringsProblems(strings.FRAME_STRINGS), [])
  for (const language of i18n.LANGUAGES) {
    const t = i18n.translator(language)
    const s = i18n.stringsOf(strings.FRAME_STRINGS)(language)
    for (const route of routes.ROUTES) {
      for (const renamed of [false, true]) {
        const short = strings.shortKey(route.path, renamed)
        assert.ok(short !== undefined, `${route.path} has a short label`)
        const label = strings.briefLabel(t(renamed && route.path === "/team" ? "nav.members" : route.label), s(short))
        assert.ok(strings.labelWidth(label) <= strings.BRIEF_MAX, `${language} ${route.path}: “${label}”`)
      }
    }
    for (const fixed of ["short.help", "short.account", "space.short", "frame.search"] as const) {
      assert.ok(strings.labelWidth(s(fixed)) <= strings.BRIEF_MAX, `${language} ${fixed}: “${s(fixed)}”`)
    }
  }
  assert.equal(strings.briefLabel("Archivos", "Arch."), "Archivos", "a label that fits is not shortened")
  assert.equal(strings.briefLabel("Actividad", "Activ."), "Activ.", "nine characters touch the frame around the page in view")
  assert.equal(strings.briefLabel("Connected agents", "Agents"), "Agents")
  assert.equal(strings.labelWidth("上下文"), 6)
})

test("the sidebar's model: initials, the Space filter, need counts, expiring keys, arrow keys", () => {
  assert.equal(model.initialOf("handbook"), "H")
  assert.equal(model.initialOf("  研究笔记"), "研")
  assert.equal(model.initialOf(undefined), "", "no letter while the Spaces are read")
  assert.deepEqual(model.filterSpaces([SPACE_A, SPACE_B, SPACE_C] as never, " ARCH ").map((space) => space.name), ["Research notes", "Archive"])
  assert.equal(model.filterSpaces([SPACE_A, SPACE_B] as never, "").length, 2)
  const all = { failed: [failed("e1", "s1"), failed("e2", "s1")], review: [review("m1", "s1")], complete: false } as never
  assert.deepEqual(model.spaceNeed(all, "s1", ["e2"]), { total: { n: 2, exact: false }, failed: { n: 1, exact: false }, review: { n: 1, exact: false }, tone: "bad" })
  assert.equal(model.spaceNeed(all, "s1", ["e1", "e2"])?.tone, "info", "memories to review alone are not a failure")
  assert.equal(model.spaceNeed(all, "s2", []), undefined, "nothing to say is no mark")
  assert.equal(model.spaceNeed(undefined, "s1", []), undefined, "unread is not zero")
  const now = new Date("2026-12-23T00:00:00Z")
  const keys = [{ expires_at: "2026-12-29T00:00:00Z" }, { expires_at: "2026-12-31T00:00:00Z" }, { expires_at: "2026-12-01T00:00:00Z" }, { expires_at: "2026-12-24T00:00:00Z", revoked_at: "2026-12-20T00:00:00Z" }, {}]
  assert.equal(model.expiringKeys(keys as never, now), 1, "expired and revoked keys are not about to expire")
  assert.equal(model.movedIndex("ArrowDown", 2, 3), 0)
  assert.equal(model.movedIndex("ArrowUp", 0, 3), 2)
  assert.equal(model.movedIndex("End", 0, 3), 2)
  assert.equal(model.movedIndex("a", 0, 3), undefined)
  assert.equal(model.paletteKey(true), "⌘K")
  assert.equal(model.navModeOf("docked"), "wide")
})

// ---- What the frame keeps for every page ----

const live = (host: HTMLElement) => host.querySelector('[data-testid="notice-live"]') as unknown as HTMLElement
const confirmOf = (id: string, send: () => Promise<void> = async () => undefined, ids: readonly string[] = [id]) => ({ id: `memory:${id}`, ids, label: "Confirm", verb: "confirm", send })

test("a held decision is said to a screen reader with the key that takes it back; the same words twice are said twice", async () => {
  const host = await mount(1440)
  await act(async () => { held.hold(confirmOf("mem_1")) })
  assert.match(text(live(host)), /^1 memory confirmed\. Undo with (⌘ Z|Ctrl Z)\.$/u)
  const before = live(host).firstElementChild
  await act(async () => { held.hold(confirmOf("mem_2")) })
  assert.match(text(live(host)), /^1 memory confirmed\./u)
  assert.ok(live(host).firstElementChild !== before, "the live region changed, so it is heard")
  assert.equal(live(host).getAttribute("role"), "status")
  await act(async () => { held.undoHeld("mem_2") })
  assert.equal(text(live(host)), "Undone.")
  await act(async () => { held.hold({ ...confirmOf("bulk", undefined, ["a", "b", "c"]), verb: "reject" }) })
  assert.match(text(live(host)), /^3 memories rejected\./u)
  await act(async () => { held.undoHeld("a") })
  act(() => { root?.unmount() })
  root = undefined
  const zh = await mount(1440, {}, "zh")
  await act(async () => { held.hold({ ...confirmOf("mem_1"), verb: "reject" }) })
  assert.match(text(live(zh)), /^已否决 1 条记忆。/u)
  await act(async () => { held.undoHeld("mem_1") })
})

test("the counts beside the pages are read again once the decisions were sent", async () => {
  const table: Table = { review: [review("mem_1", "spc_a"), review("mem_2", "spc_a")] }
  const client = api(table)
  const host = await mount(1440, { api: client })
  assert.equal(text(count(host, "/memory")), "2")
  table.review = []
  const before = client.calls.filter((call) => call === "review").length
  await act(async () => {
    held.hold(confirmOf("mem_1"))
    held.hold(confirmOf("mem_2"))
    await held.flushHeld()
  })
  await settle()
  assert.ok(count(host, "/memory") === null)
  assert.equal(client.calls.filter((call) => call === "review").length, before + 1, "one read for the whole run")
})

test("S and ? do nothing under a modal layer, on the phone too: what they open could not be reached", async () => {
  store.bindStore("acc_1")
  for (const width of [1440, 390]) {
    const host = await mount(width)
    let close: () => void = () => undefined
    await act(async () => { close = modal.openModalLayer() })
    await key(document.body, "s")
    await key(document.body, "?")
    assert.ok(host.querySelector('[data-testid="space-switcher"]') === null, `S at ${String(width)} px`)
    assert.equal((host.querySelector('[data-testid="help"]') as unknown as HTMLElement | null)?.hidden ?? true, true, `? at ${String(width)} px`)
    assert.ok(host.querySelector('[data-testid="phone-menu"]') === null)
    await act(async () => { close() })
    act(() => { root?.unmount() })
    root = undefined
  }
})

test("opened by its key, the switcher and Help give the focus back to where it was; an input method keeps its Escape", async () => {
  store.bindStore("acc_1")
  const host = await mount(1440, { children: createElement("div", { id: "row", tabIndex: 0 }, "A row") })
  const row = document.getElementById("row") as unknown as HTMLElement
  row.focus()
  await key(row, "s")
  const field = host.querySelector('[data-testid="space-switcher"] input') as unknown as HTMLInputElement
  assert.ok(document.activeElement === field)
  await key(field, "Escape", { keyCode: 229 })
  assert.ok(host.querySelector('[data-testid="space-switcher"]') !== null, "the Escape that drops the candidates")
  await key(field, "Escape")
  assert.equal(document.activeElement?.id, "row", "the switcher")
  await key(row, "?")
  assert.ok(document.activeElement?.closest('[data-testid="help"]') !== null)
  await key(document.activeElement as unknown as HTMLElement, "Escape")
  assert.equal(document.activeElement?.id, "row", "Help")
  // Opened by its button, it goes back to the button.
  const button = host.querySelector(".x-space-button") as unknown as HTMLElement
  await click(button)
  await key(host.querySelector('[data-testid="space-switcher"] input') as unknown as HTMLElement, "Escape")
  assert.ok(document.activeElement === button)
})

test("on the phone, ? gives the focus back to the row, and Escape in a palette over the menu closes the palette alone", async () => {
  store.bindStore("acc_1")
  const host = await mount(390, { children: createElement("div", { id: "row", tabIndex: 0 }, "A row") })
  const menu = () => host.querySelector('[data-testid="phone-menu"]')
  const row = document.getElementById("row") as unknown as HTMLElement
  row.focus()
  await key(row, "?")
  assert.ok(menu() !== null)
  await key(document.activeElement as unknown as HTMLElement, "k", { ctrlKey: true, metaKey: false })
  if (host.querySelector("[data-command-palette]") === null) await key(document.activeElement as unknown as HTMLElement, "k", { metaKey: true, ctrlKey: false })
  await settle()
  const field = host.querySelector("[data-command-palette] input") as unknown as HTMLElement
  assert.ok(field)
  await key(field, "Escape")
  assert.ok(host.querySelector("[data-command-palette]") === null, "the palette closes")
  assert.ok(menu() !== null, "the menu under it stays")
  await act(async () => { await pause(60) })
  await key(document.activeElement as unknown as HTMLElement, "Escape")
  await act(async () => { await pause(60) })
  assert.ok(menu() === null)
  assert.equal(document.activeElement?.id, "row")
})

test("the palette is read apart from the first screen, and its New Space opens the switcher's form", async () => {
  store.bindStore("acc_1")
  const host = await mount(1440, { children: createElement("div", { id: "row", tabIndex: 0 }, "A row") })
  document.getElementById("row")?.focus()
  await key(document.body, "k", { ctrlKey: true, metaKey: true })
  await settle()
  if (host.querySelector("[data-command-palette]") === null) await click(host.querySelector(".x-find"))
  await settle()
  const palette = host.querySelector("[data-command-palette]") as unknown as HTMLElement
  assert.ok(palette, "Search opens it")
  await click([...palette.querySelectorAll('[role="option"]')].find((option) => text(option.querySelector(".x-pal-text")).trim() === "New Space"))
  assert.ok(host.querySelector("[data-command-palette]") === null)
  const name = host.querySelector(".x-space-form input") as unknown as HTMLInputElement
  assert.ok(name, "the form for a new Space")
  await act(async () => { await pause(60) })
  assert.ok(document.activeElement === name, "the form, not the row the palette was opened from")
  const source = readFileSync(new URL("./shell/Frame.tsx", import.meta.url), "utf8")
  assert.ok(!/^import [^\n]*CommandPalette/mu.test(source), "the frame imports it only when it is needed")
})

test("the upload question belongs to the Space it was asked in: another Space closes it", async () => {
  await mount(1440)
  assert.equal(uploads.uploadQueue().viewed, "spc_a")
  await act(async () => { uploads.askUpload({ spaceId: "spc_a", folder: "/" }) })
  assert.notEqual(uploads.uploadQueue().asking, undefined)
  act(() => { root?.unmount() })
  await mount(1440, { space: SPACE_B })
  assert.equal(uploads.uploadQueue().asking, undefined)
  assert.equal(uploads.uploadQueue().viewed, "spc_b")
})

test("J goes to the page's list from anywhere; what the focus is lost from gives it back", async () => {
  store.bindStore("acc_1")
  const list = createElement("div", { "data-keys": "list" }, createElement("div", { id: "first", "data-row": "1", tabIndex: 0 }, "one"))
  const Once = () => {
    const [there, setThere] = useState(true)
    return there ? createElement("button", { id: "gone", onClick: () => { setThere(false) } }, "Go") : null
  }
  await mount(1440, { children: createElement("div", null, createElement(Once), list) })
  document.getElementById("gone")?.focus()
  await click(document.getElementById("gone"))
  await act(async () => { await pause(60) })
  assert.equal(document.activeElement?.id, "main", "never a row the person did not go to")
  await key(document.body, "j")
  assert.equal(document.activeElement?.id, "first")
  assert.equal(keyring.keyHeard("j"), true)
})

test("a read of the needs that failed can be told apart from none, and a later one brings the counts", async () => {
  const table: Table = { review: [review("mem_1", "spc_a")] }
  let down = true
  const client = { ...api(table), memoriesEverywhere: async () => { if (down) throw new Error("down"); return { data: table.review ?? [] } } }
  const Probe = () => createElement("output", null, needs.useNeedsFailed() ? "failed" : "fine")
  const host = await mount(1440, { api: client as never, children: createElement(Probe) })
  assert.equal(text(host.querySelector("output")), "failed")
  assert.ok(count(host, "/memory") === null)
  down = false
  await act(async () => { needs.refreshNeeds() })
  await settle()
  assert.equal(text(host.querySelector("output")), "fine")
  assert.equal(text(count(host, "/memory")), "1")
})
