import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, useState, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

// The language choice. Signed in, it is in the account menu at the foot of the sidebar (shell/AccountMenu.tsx), beside
// the theme: English, 中文 and Español, each in its own language, the current one checked, worked with the arrow keys.
// Before sign-in, the globe of the sign-in frame opens the same three as a menu button. (The palette's language rows
// are tested with the palette.) Same environment as `unsaved-dom.test.ts`.

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Ui = typeof import("./ui.tsx")

const window = new Window({ url: "https://console.test/", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "Text", "Event", "KeyboardEvent", "MouseEvent", "PointerEvent",
  "FocusEvent", "MutationObserver",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
Object.defineProperty(globalThis, "scrollTo", { value: () => undefined, configurable: true, writable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let ui: Ui
let account: typeof import("./shell/AccountMenu.tsx")
let scheme: typeof import("./color-scheme.ts")

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-language-menu-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ui = await server.ssrLoadModule("/src/ui.tsx") as Ui
  account = await server.ssrLoadModule("/src/shell/AccountMenu.tsx") as typeof import("./shell/AccountMenu.tsx")
  scheme = await server.ssrLoadModule("/src/color-scheme.ts") as typeof import("./color-scheme.ts")
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<div id="outside"></div><div id="root"></div>'
})

/**
 * A provider that switches like the console's (`App.tsx`), recording each choice: a language is shown once its
 * messages are here (`languageSwitcher`), which in these tests is at once unless a test forgets one.
 */
let reader: ((language: Language) => Promise<boolean>) | undefined
function Switching({ start, chosen, children }: { readonly start: Language; readonly chosen: Language[]; readonly children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(start)
  const [choose] = useState(() => i18n.languageSwitcher(setLanguage, (next) => (reader ?? i18n.loadLanguage)(next)))
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  const value = { language, t: i18n.translator(language), setLanguage: (next: Language) => { chosen.push(next); choose(next) } }
  return createElement(context.Provider, { value }, children)
}

async function mount(start: Language, node: ReactNode, chosen: Language[] = []): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(createElement(Switching, { start, chosen, children: node })) })
  return host
}

const signIn = () => createElement(ui.AuthFrame, { children: createElement("p", null, "Sign in") })
const globe = (host: HTMLElement) => host.querySelector(".topbar-language") as unknown as HTMLButtonElement
const items = (host: HTMLElement) => [...host.querySelectorAll('[role="menuitemradio"]')] as unknown as HTMLButtonElement[]
async function key(target: HTMLElement, name: string): Promise<void> {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })) })
}

test("the globe opens a menu of the three languages, each in its own language, the current one checked", async () => {
  const host = await mount("zh", signIn())
  const button = globe(host)
  assert.equal(button.getAttribute("aria-label"), "语言")
  assert.equal(button.getAttribute("aria-haspopup"), "menu")
  assert.equal(button.getAttribute("aria-expanded"), "false")
  assert.equal(items(host).length, 0, "closed until the globe is pressed")
  await act(async () => { button.click() })
  assert.equal(button.getAttribute("aria-expanded"), "true")
  const menu = host.querySelector('[role="menu"]')
  assert.ok(menu)
  assert.equal(button.getAttribute("aria-controls"), menu.getAttribute("id"))
  assert.deepEqual(items(host).map((item) => [item.textContent, item.getAttribute("lang"), item.getAttribute("aria-checked")]), [
    ["English", "en", "false"], ["中文", "zh-CN", "true"], ["Español", "es", "false"],
  ])
  assert.equal(document.activeElement, items(host)[1], "focus starts on the current language")
})

test("choosing a language switches the console and closes the menu; the current one changes nothing", async () => {
  const chosen: Language[] = []
  const host = await mount("en", signIn(), chosen)
  const english = globe(host).getAttribute("aria-label")
  await act(async () => { globe(host).click() })
  await act(async () => { items(host)[0]?.click() })
  assert.equal(globe(host).getAttribute("aria-label"), english, "English was already the language")
  assert.equal(items(host).length, 0)
  await act(async () => { globe(host).click() })
  await act(async () => { items(host)[2]?.click() })
  assert.deepEqual(chosen, ["en", "es"])
  assert.equal(items(host).length, 0)
  assert.equal(document.activeElement, globe(host), "focus goes back to the globe")
  assert.equal(globe(host).getAttribute("aria-label"), i18n.translator("es")("nav.languageMenu"))
})

test("a language whose messages are still to be read: one press closes the menu, the console stays as it was, then switches whole", async () => {
  const chosen: Language[] = []
  let arrive: (ready: boolean) => void = () => undefined
  i18n.forgetLanguage("es")
  reader = (language) => new Promise<boolean>((resolve) => { arrive = (ready) => { void (ready ? i18n.loadLanguage(language) : Promise.resolve(false)).then(resolve) } })
  try {
    const host = await mount("en", signIn(), chosen)
    const english = globe(host).getAttribute("aria-label")
    await act(async () => { globe(host).click() })
    await act(async () => { items(host)[2]?.click() })
    assert.deepEqual(chosen, ["es"])
    assert.equal(items(host).length, 0, "the menu closes on the press")
    assert.equal(document.activeElement, globe(host))
    assert.equal(globe(host).getAttribute("aria-label"), english, "English until the Spanish messages are here")
    // The globe still answers while the file is on its way.
    await act(async () => { globe(host).click() })
    assert.deepEqual(items(host).map((item) => item.getAttribute("aria-checked")), ["true", "false", "false"])
    await key(items(host)[0] as HTMLElement, "Escape")
    await act(async () => { arrive(true); await new Promise((resolve) => setTimeout(resolve, 0)) })
    assert.equal(globe(host).getAttribute("aria-label"), i18n.translator("es")("nav.languageMenu"), "no second press")
    await act(async () => { globe(host).click() })
    assert.deepEqual(items(host).map((item) => item.getAttribute("aria-checked")), ["false", "false", "true"])
  } finally {
    reader = undefined
    await i18n.loadLanguage("es")
  }
})

test("choosing the current language again takes back a choice whose messages are still being read", async () => {
  const chosen: Language[] = []
  let arrive: (ready: boolean) => void = () => undefined
  i18n.forgetLanguage("es")
  reader = (language) => new Promise<boolean>((resolve) => { arrive = (ready) => { void (ready ? i18n.loadLanguage(language) : Promise.resolve(false)).then(resolve) } })
  try {
    const host = await mount("en", signIn(), chosen)
    const english = globe(host).getAttribute("aria-label")
    await act(async () => { globe(host).click() })
    await act(async () => { items(host)[2]?.click() })
    await act(async () => { globe(host).click() })
    await act(async () => { items(host)[0]?.click() })
    assert.deepEqual(chosen, ["es", "en"])
    await act(async () => { arrive(true); await new Promise((resolve) => setTimeout(resolve, 0)) })
    assert.equal(globe(host).getAttribute("aria-label"), english, "Spanish arrived after English was chosen and is not shown")
    await act(async () => { globe(host).click() })
    assert.deepEqual(items(host).map((item) => item.getAttribute("aria-checked")), ["true", "false", "false"])
  } finally {
    reader = undefined
    await i18n.loadLanguage("es")
  }
})

test("the keyboard: arrows open and move (wrapping), Home and End jump, the focused language chooses, Escape closes", async () => {
  const chosen: Language[] = []
  const host = await mount("en", signIn(), chosen)
  const button = globe(host)
  await key(button, "ArrowUp")
  assert.equal(document.activeElement, items(host)[2], "the up arrow opens on the last language")
  const menu = host.querySelector('[role="menu"]') as unknown as HTMLElement
  await key(items(host)[2] as HTMLElement, "ArrowDown")
  assert.equal(document.activeElement, items(host)[0], "down from the last wraps to the first")
  await key(items(host)[0] as HTMLElement, "ArrowUp")
  assert.equal(document.activeElement, items(host)[2])
  await key(items(host)[2] as HTMLElement, "Home")
  assert.equal(document.activeElement, items(host)[0])
  await key(items(host)[0] as HTMLElement, "End")
  assert.equal(document.activeElement, items(host)[2])
  assert.ok(menu.isConnected)
  await key(items(host)[2] as HTMLElement, "Escape")
  assert.equal(items(host).length, 0)
  assert.equal(document.activeElement, button)
  assert.deepEqual(chosen, [])
  await key(button, "ArrowDown")
  assert.equal(document.activeElement, items(host)[0], "the down arrow opens on the current language")
  await key(items(host)[0] as HTMLElement, "ArrowDown")
  // A button's Enter and Space are its click.
  await act(async () => { (document.activeElement as unknown as HTMLButtonElement).click() })
  assert.deepEqual(chosen, ["zh"])
})

test("a press outside the menu closes it", async () => {
  const host = await mount("en", signIn())
  await act(async () => { globe(host).click() })
  assert.equal(items(host).length, 3)
  await act(async () => { document.getElementById("outside")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })) })
  assert.equal(items(host).length, 0)
})

test("the sign-in frame offers the same language menu", async () => {
  const host = await mount("es", createElement(ui.AuthFrame, { children: createElement("p", null, "Sign in") }))
  await act(async () => { globe(host).click() })
  assert.deepEqual(items(host).map((item) => item.getAttribute("aria-checked")), ["false", "false", "true"])
})

test("links out in Spanish: mirabase.io's Spanish home page; the docs and the blog, which have no Spanish, in English", () => {
  assert.equal(ui.siteUrl("es"), "https://mirabase.io/es")
  assert.equal(ui.docsUrl("es", ""), ui.docsUrl("en", ""))
  assert.equal(ui.blogUrl("es"), "https://mirabase.io/blog")
  assert.equal(ui.blogUrl("zh"), "https://mirabase.io/zh/blog")
  assert.equal(ui.siteUrl("zh"), "https://mirabase.io/zh")
  assert.equal(ui.siteUrl("en"), "https://mirabase.io/")
})

// ---- The account menu ----

const SESSION = { account_id: "acc_1", tenant_id: "ten_1", principal_id: "prn_1", role: "owner", team_name: "Fernway", email: "lin@example.test", providers: [], current_terms_version: "1", terms_accepted: true, created_at: "2026-12-01T00:00:00Z" }
const accountMenu = (signedOut: string[] = []) => createElement(account.AccountMenu as ComponentType<Record<string, unknown>>, { session: SESSION, mode: "wide", onSignOut: () => { signedOut.push("out") } })
const accountButton = (host: HTMLElement) => host.querySelector(".x-acct-button") as unknown as HTMLButtonElement
const radios = (host: HTMLElement, group: "theme" | "language") => ([...host.querySelectorAll('[role="menuitemradio"]')] as unknown as HTMLButtonElement[]).filter((item) => (item.getAttribute("data-theme-choice") !== null) === (group === "theme"))

test("the account menu names the account and offers the theme and the three languages, each in its own language", async () => {
  const host = await mount("zh", accountMenu())
  const button = accountButton(host)
  assert.equal(button.getAttribute("aria-label"), "账号: lin@example.test")
  assert.equal(button.getAttribute("aria-haspopup"), "menu")
  assert.equal(button.getAttribute("aria-expanded"), "false")
  assert.equal(host.querySelector('[role="menu"]'), null, "closed until the button is pressed")
  await act(async () => { button.click() })
  const menu = host.querySelector('[role="menu"]') as unknown as HTMLElement
  assert.equal(button.getAttribute("aria-controls"), menu.getAttribute("id"))
  assert.match(menu.textContent ?? "", /Fernway · 所有者/u)
  assert.deepEqual(radios(host, "language").map((item) => [item.textContent, item.getAttribute("lang"), item.getAttribute("aria-checked")]), [
    ["English", "en", "false"], ["中文", "zh-CN", "true"], ["Español", "es", "false"],
  ])
  assert.deepEqual(radios(host, "theme").map((item) => item.textContent), ["浅色", "深色", "跟随系统"])
})

test("choosing a language in the account menu switches the console, closes the menu and gives the focus back", async () => {
  const chosen: Language[] = []
  const host = await mount("en", accountMenu(), chosen)
  await act(async () => { accountButton(host).click() })
  await act(async () => { radios(host, "language")[2]?.click() })
  assert.deepEqual(chosen, ["es"])
  assert.equal(host.querySelector('[role="menu"]'), null)
  assert.ok(document.activeElement === accountButton(host), "focus goes back to the account button")
  assert.equal(accountButton(host).getAttribute("aria-label"), "Cuenta: lin@example.test")
  await act(async () => { accountButton(host).click() })
  assert.deepEqual(radios(host, "language").map((item) => item.getAttribute("aria-checked")), ["false", "false", "true"])
})

test("the theme in the account menu: Light, Dark or System, applied at once and kept; the menu stays open", async () => {
  localStorage.removeItem(scheme.THEME_STORAGE_KEY)
  delete document.documentElement.dataset["theme"]
  const host = await mount("en", accountMenu())
  await act(async () => { accountButton(host).click() })
  const theme = () => radios(host, "theme")
  assert.deepEqual(theme().map((item) => item.getAttribute("aria-checked")), ["false", "true", "false"], "dark when nothing is stored")
  assert.ok(document.activeElement === theme()[1], "the focus starts on the theme in force")
  await act(async () => { theme()[0]?.click() })
  assert.equal(document.documentElement.dataset["theme"], "light")
  assert.equal(localStorage.getItem(scheme.THEME_STORAGE_KEY), "light")
  assert.deepEqual(theme().map((item) => item.getAttribute("aria-checked")), ["true", "false", "false"])
  assert.ok(host.querySelector('[role="menu"]'), "a theme does not close the menu")
  await act(async () => { theme()[2]?.click() })
  assert.equal(localStorage.getItem(scheme.THEME_STORAGE_KEY), "system")
  assert.equal(scheme.readThemeChoice(), "system")
  assert.equal(document.documentElement.dataset["theme"], scheme.systemThemeNow())
  assert.deepEqual(theme().map((item) => item.getAttribute("aria-checked")), ["false", "false", "true"])
  await act(async () => { theme()[1]?.click() })
  assert.equal(localStorage.getItem(scheme.THEME_STORAGE_KEY), "dark")
})

test("the account menu by keyboard: the arrow opens it, arrows move through every choice and wrap, Escape closes", async () => {
  const signedOut: string[] = []
  const host = await mount("en", accountMenu(signedOut))
  const button = accountButton(host)
  await key(button, "ArrowUp")
  const all = [...host.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')] as unknown as HTMLElement[]
  assert.ok(all.length >= 6, "three themes and three languages at least")
  const at = () => all.indexOf(document.activeElement as unknown as HTMLElement)
  const start = at()
  assert.ok(start >= 0, "the focus is inside the menu")
  await key(all[start] as HTMLElement, "ArrowDown")
  assert.equal(at(), (start + 1) % all.length)
  await key(document.activeElement as unknown as HTMLElement, "End")
  assert.equal(at(), all.length - 1)
  await key(document.activeElement as unknown as HTMLElement, "ArrowDown")
  assert.equal(at(), 0, "down from the last wraps to the first")
  await key(document.activeElement as unknown as HTMLElement, "Escape")
  assert.equal(host.querySelector('[role="menu"]'), null)
  assert.ok(document.activeElement === button)
  assert.deepEqual(signedOut, [])
})

test("a press outside the account menu closes it", async () => {
  const host = await mount("en", accountMenu())
  await act(async () => { accountButton(host).click() })
  assert.ok(host.querySelector('[role="menu"]'))
  await act(async () => { document.getElementById("outside")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })) })
  assert.equal(host.querySelector('[role="menu"]'), null)
})
