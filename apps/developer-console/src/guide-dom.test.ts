import assert from "node:assert/strict"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { after, before, beforeEach, test } from "node:test"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

// The checklist, "Try saying" and the host picker: what they draw, in both languages.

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
let Checklist: ComponentType<Props>
let TrySaying: ComponentType<Props>
let Connect: ComponentType<Props>

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-guide-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as typeof import("./i18n.ts")
  Checklist = (await server.ssrLoadModule("/src/modules/checklist/Checklist.tsx") as { ChecklistModule: unknown }).ChecklistModule as ComponentType<Props>
  TrySaying = (await server.ssrLoadModule("/src/components/TrySaying.tsx") as { TrySaying: unknown }).TrySaying as ComponentType<Props>
  Connect = (await server.ssrLoadModule("/src/modules/connect/ConnectClients.tsx") as { ConnectClients: unknown }).ConnectClients as ComponentType<Props>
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

test("the checklist has three outcome rows, the next step as the one solid button and Hide; Try saying only once connected", async () => {
  const hidden: string[] = []
  const steps: string[] = []
  const host = await mount("en", Checklist, {
    guide: { connect: false, add: false, ask: false }, upNext: "connect", doneCount: 0, empty: true, onStep: (step: string) => { steps.push(step) }, onHide: () => { hidden.push("x") },
  })
  assert.equal(host.querySelectorAll("ol li").length, 3)
  assert.match(host.textContent ?? "", /Connect an agent/u)
  assert.match(host.textContent ?? "", /Add content/u)
  assert.match(host.textContent ?? "", /Ask a question/u)
  assert.match(host.textContent ?? "", /0 of 3 completed/u)
  assert.equal(host.querySelector(".try-saying"), null)
  const solid = host.querySelectorAll(".button-primary")
  assert.equal(solid.length, 1, "one solid button")
  assert.equal(solid[0]?.textContent, "Connect an agent")
  await act(async () => { (solid[0] as unknown as HTMLElement).click() })
  assert.deepEqual(steps, ["connect"])
  const hide = [...host.querySelectorAll("button")].find((button) => /Hide checklist/u.test(button.textContent ?? ""))
  assert.ok(hide)
  await act(async () => { (hide as unknown as HTMLElement).click() })
  assert.equal(hidden.length, 1)
})

test("a connected checklist shows the lines to say, and the done line at 3 of 3", async () => {
  const host = await mount("zh", Checklist, {
    guide: { connect: true, add: true, ask: true }, upNext: undefined, doneCount: 3, empty: false, onStep: () => undefined, onHide: () => undefined,
  })
  assert.ok(host.querySelector(".try-saying"))
  assert.match(host.textContent ?? "", /所有步骤已完成/u)
  assert.match(host.textContent ?? "", /已完成 3\/3/u)
})

test("once the Space has data the checklist is one line: progress and the next step as a named link, with Show steps", async () => {
  const steps: string[] = []
  const host = await mount("en", Checklist, {
    guide: { connect: true, add: false, ask: false }, upNext: "add", doneCount: 1, empty: false, collapsible: true,
    onStep: (step: string) => { steps.push(step) }, onHide: () => undefined,
  })
  assert.ok(host.querySelector(".onboard.is-line"))
  assert.equal(host.querySelector(".button-primary"), null, "no solid button once there is data")
  assert.equal((host.querySelector("#onboard-steps") as unknown as HTMLElement).hidden, true)
  assert.equal(host.querySelector(".try-saying"), null, "folded: one line")
  assert.match(host.querySelector(".onboard-count")?.textContent ?? "", /1 of 3 completed/u)
  const next = host.querySelector(".onboard-line-action .overview-next") as unknown as HTMLElement
  assert.match(next.textContent ?? "", /Add content →/u)
  await act(async () => { next.click() })
  assert.deepEqual(steps, ["add"])
  const toggle = [...host.querySelectorAll("button")].find((button) => button.textContent === "Show steps") as unknown as HTMLElement
  assert.equal(toggle.getAttribute("aria-expanded"), "false")
  await act(async () => { toggle.click() })
  assert.equal((host.querySelector("#onboard-steps") as unknown as HTMLElement).hidden, false)
  assert.equal(toggle.textContent, "Hide steps")
  assert.ok(host.querySelector(".try-saying"))
  assert.match(host.querySelector("li.is-done .onboard-link")?.textContent ?? "", /View the connection in Connected agents/u)
})

test("a Member's checklist names the two steps they can do as links, with their numbers, and who creates API keys", async () => {
  const host = await mount("en", Checklist, {
    guide: undefined, upNext: undefined, doneCount: 0, empty: false, collapsible: true, onStep: undefined, onHide: () => undefined,
  })
  assert.equal(host.querySelector(".onboard.is-line"), null, "always open")
  assert.equal(host.querySelector(".onboard-count"), null, "no progress")
  const rows = [...host.querySelectorAll("ol li")] as unknown as HTMLElement[]
  assert.deepEqual(rows.map((row) => row.querySelector(".onboard-number")?.textContent), ["01", "03"])
  assert.deepEqual(rows.map((row) => row.querySelector(".onboard-name")?.textContent), ["Connect an agent", "Ask a question"])
  assert.equal(host.querySelector("ol button"), null, "the rows are not buttons")
  assert.deepEqual([...host.querySelectorAll(".onboard-link a")].map((link) => link.getAttribute("href")), ["/connections", "/context"])
  assert.match(host.textContent ?? "", /An Owner or Admin creates API keys\./u)
})

test("Try saying on an empty library offers fewer lines than a full one", async () => {
  const emptyHost = await mount("en", TrySaying, { empty: true })
  const emptyCount = emptyHost.querySelectorAll("li").length
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main"><div id="root"></div></main>'
  const fullHost = await mount("en", TrySaying, { empty: false })
  assert.ok(emptyCount > 0)
  assert.ok(fullHost.querySelectorAll("li").length > emptyCount)
})

test("Try saying on an empty library ends with what to ask later, in the console's own words; with content it does not", async () => {
  for (const language of ["en", "zh", "es"] as const) {
    for (const empty of [true, false]) {
      if (root !== undefined) act(() => { root?.unmount() })
      document.body.innerHTML = '<main id="main"><div id="root"></div></main>'
      const host = await mount(language, TrySaying, { empty })
      const paragraphs = [...host.querySelectorAll(".try-saying > p")].map((line) => line.textContent)
      const t = i18n.translator(language)
      assert.deepEqual(paragraphs, empty ? [t("try.empty"), t("try.followup")] : [t("try.lead")], language)
    }
  }
})

test("Try saying on an empty library never names a number of lines other than the ones it shows", async () => {
  const COUNTS: Readonly<Record<Language, readonly (readonly [RegExp, number])[]>> = {
    en: [[/\bone\b/iu, 1], [/\btwo\b/iu, 2], [/\bthree\b/iu, 3], [/\bfour\b/iu, 4], [/\bfive\b/iu, 5]],
    zh: [[/一句/u, 1], [/[两二]句/u, 2], [/三句/u, 3], [/四句/u, 4], [/五句/u, 5]],
    es: [[/\bun[ao]?\b/iu, 1], [/\bdos\b/iu, 2], [/\btres\b/iu, 3], [/\bcuatro\b/iu, 4], [/\bcinco\b/iu, 5]],
  }
  for (const language of ["en", "zh", "es"] as const) {
    document.body.innerHTML = '<main id="main"><div id="root"></div></main>'
    const host = await mount(language, TrySaying, { empty: true })
    const shown = host.querySelectorAll("li").length
    const lead = host.querySelector(".try-saying > p")?.textContent ?? ""
    assert.ok(lead !== "", language)
    for (const [word, n] of COUNTS[language]) {
      if (word.test(lead)) assert.equal(n, shown, `${language}: "${lead}" above ${shown} lines`)
    }
    act(() => { root?.unmount() })
    root = undefined
  }
})

test("the host picker shows every tile and, once one is chosen, its steps and address", async () => {
  const seen: string[] = []
  const host = await mount("en", Connect, { apiUrl: "https://api.mirabase.io", mode: "cloud", onChoose: (id: string) => { seen.push(id) } })
  const tiles = [...host.querySelectorAll(".connect-tile")] as unknown as HTMLElement[]
  assert.equal(tiles.length, 9)
  assert.equal(host.querySelector(".connect-card"), null)
  const code = tiles.find((tile) => /Claude Code/u.test(tile.textContent ?? ""))
  assert.ok(code)
  await act(async () => { code.click() })
  assert.deepEqual(seen, ["claude-code"])
  assert.match(host.textContent ?? "", /claude mcp add --transport http --scope user mirabase https:\/\/api\.mirabase\.io\/mcp/u)
})

test("a tile never says its steps were compared with the vendor's pages until a person has done it", async () => {
  const host = await mount("zh", Connect, { apiUrl: "https://api.mirabase.io", mode: "cloud", initial: "claude" })
  assert.ok(host.querySelector(".connect-card"))
  assert.doesNotMatch(host.textContent ?? "", /对照过/u)
  assert.match(host.textContent ?? "", /菜单会变/u)
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main"><div id="root"></div></main>'
  const api = await mount("en", Connect, { apiUrl: "https://api.mirabase.io", mode: "cloud", initial: "api" })
  assert.doesNotMatch(api.textContent ?? "", /compared with/u)
})

test("the host picker uses the caller's address everywhere, and leaves out the command where the caller prints its own", async () => {
  const own = "https://api.mirabase.io/mcp/toolsets/tls_1"
  const host = await mount("en", Connect, { apiUrl: "https://api.mirabase.io", mode: "cloud", url: own, initial: "claude-code", hideCommandFor: ["claude-code"] })
  const card = host.querySelector(".connect-card") as unknown as HTMLElement
  assert.ok(card)
  assert.match(card.textContent ?? "", /mcp\/toolsets\/tls_1/u)
  assert.doesNotMatch(card.textContent ?? "", /claude mcp add/u, "the command block is the caller's")
  const cursor = [...host.querySelectorAll(".connect-tile")].find((tile) => /Cursor/u.test(tile.textContent ?? "")) as unknown as HTMLElement
  await act(async () => { cursor.click() })
  const link = host.querySelector(".connect-card a.button") as unknown as HTMLAnchorElement
  assert.ok(link)
  assert.deepEqual(JSON.parse(atob(new URL(link.getAttribute("href") ?? "").searchParams.get("config") ?? "")), { url: own })
  const codex = [...host.querySelectorAll(".connect-tile")].find((tile) => /Codex/u.test(tile.textContent ?? "")) as unknown as HTMLElement
  await act(async () => { codex.click() })
  assert.match(host.querySelector(".connect-card")?.textContent ?? "", /codex mcp add mirabase --url https:\/\/api\.mirabase\.io\/mcp\/toolsets\/tls_1/u, "other tools keep their command")
})
