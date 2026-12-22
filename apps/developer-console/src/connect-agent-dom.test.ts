import assert from "node:assert/strict"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { after, before, beforeEach, test } from "node:test"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

// "Connect an agent" (modules/connect/ConnectAgent.tsx): the client, the sign-in method and the steps, the key form,
// the key with its setup and prompt, and starting over for the next agent.

type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLFormElement", "Text", "Event", "SubmitEvent", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: typeof import("./i18n.ts")
let ConnectAgent: ComponentType<Props>

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-connect-agent-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as typeof import("./i18n.ts")
  ConnectAgent = (await server.ssrLoadModule("/src/modules/connect/ConnectAgent.tsx") as { ConnectAgent: unknown }).ConnectAgent as ComponentType<Props>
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

const SPACES = Array.from({ length: 9 }, (_unused, index) => ({
  id: `col_${index}`, name: index === 0 ? "Product" : `Research ${index}`, is_default: index === 0, access_role: "owner", created_at: "2026-12-01T00:00:00Z",
}))
const TOKEN = "mb_live_TESTONLY_not_a_real_key"

function withLanguage(language: Language, node: ReactNode): ReactNode {
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  return createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, node)
}
async function mount(props: Props, language: Language = "en"): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(withLanguage(language, createElement(ConnectAgent, props))) })
  return host
}
const buttons = (host: HTMLElement) => [...host.querySelectorAll("button")] as unknown as HTMLButtonElement[]
const byText = (host: HTMLElement, pattern: RegExp) => buttons(host).find((button) => pattern.test(button.textContent ?? ""))
const click = async (element: HTMLElement | undefined) => {
  assert.ok(element, "nothing to click")
  await act(async () => { element.click() })
}
/** The filled buttons of what is on screen: one view has at most one. */
const filled = (host: HTMLElement) => [...host.querySelectorAll(".button-primary")].filter((item) => item.closest("[hidden]") === null)
const tile = (host: HTMLElement, name: RegExp) => [...host.querySelectorAll(".connect-flow > li:first-child .connect-tile")].find((item) => name.test(item.textContent ?? "")) as unknown as HTMLElement | undefined

type Issued = { request: { name: string; space_ids: readonly string[]; role: string } }
function cloudProps(issuedLog: Issued[], extra: Props = {}): Props {
  return {
    apiUrl: "https://api.mirabase.io", mode: "cloud", signIn: true, allowKey: true, spaces: SPACES, currentSpaceId: "col_0",
    issue: async (request: Issued["request"]) => {
      issuedLog.push({ request })
      return { name: request.name, token: TOKEN, keyId: "key_1", personal: false }
    },
    ...extra,
  }
}

test("before a client is chosen: every agent client, the installer prompt to copy, and one filled button", async () => {
  const host = await mount(cloudProps([]))
  const names = [...host.querySelectorAll(".connect-flow > li:first-child .connect-tile-name")].map((item) => item.textContent)
  assert.deepEqual(names, ["Claude", "ChatGPT", "Claude Code", "Cursor", "VS Code", "Codex", "Devin Desktop (formerly Windsurf)", "Other MCP clients"])
  assert.equal(filled(host).length, 1)
  assert.match(filled(host)[0]?.textContent ?? "", /Copy agent prompt/u)
  assert.equal(host.querySelector(".connect-methods"), null, "the method follows the client")
})

test("a client opens the method step with OAuth chosen; its steps carry the address alone and no key", async () => {
  const host = await mount(cloudProps([]))
  await click(tile(host, /^Cursor/u))
  const methods = [...host.querySelectorAll(".connect-methods .connect-tile")] as unknown as HTMLButtonElement[]
  assert.deepEqual(methods.map((item) => item.getAttribute("aria-pressed")), ["true", "false"])
  const text = host.textContent ?? ""
  assert.match(text, /"url": "https:\/\/api\.mirabase\.io\/mcp"/u)
  assert.doesNotMatch(text, /Bearer|Authorization/u)
  assert.equal(filled(host).length, 1, "the prompt copy is the one filled button")
  assert.ok(host.querySelector('a[href^="https://cursor.com/en/install-mcp"]'), "the one-click link")
  assert.equal(host.querySelector("form"), null)
})

test("ChatGPT has no key; on a self-hosted engine the flow goes straight to the key form", async () => {
  const cloud = await mount(cloudProps([]))
  await click(tile(cloud, /^ChatGPT/u))
  const [oauth, key] = [...cloud.querySelectorAll(".connect-methods .connect-tile")] as unknown as HTMLButtonElement[]
  assert.equal(oauth?.disabled, false)
  assert.equal(key?.disabled, true)
  assert.match(cloud.textContent ?? "", /ChatGPT cannot send an API key/u)
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const local = await mount({ ...cloudProps([]), apiUrl: "http://127.0.0.1:4010", mode: "self-hosted", signIn: false })
  await click(tile(local, /^Codex/u))
  assert.equal(local.querySelector(".connect-methods"), null)
  assert.ok(local.querySelector("form.agent-connect-key"))
  assert.doesNotMatch(local.textContent ?? "", /OAuth/u)
})

test("the key path: a suggested name, the current Space, search with many Spaces; the key, its setup and prompt; then the next agent", async () => {
  const issuedLog: Issued[] = []
  let reloads = 0
  const host = await mount(cloudProps(issuedLog, { onIssued: () => { reloads += 1 } }))
  await click(tile(host, /^Claude Code/u))
  await click(byText(host, /^API key/u))
  const name = host.querySelector(".agent-connect-key input:not([type])") as unknown as HTMLInputElement
  assert.match(name.value, /^Agent · claude-code · \d{4}-\d{2}-\d{2}$/u)
  assert.ok(host.querySelector(".agent-connect-key input[type='search']"), "nine Spaces: a search field")
  const ticked = [...host.querySelectorAll(".space-pick input:checked")].map((input) => input.parentElement?.textContent)
  assert.deepEqual(ticked, ["Product"])
  assert.equal(filled(host).length, 1)
  await act(async () => { (host.querySelector("form.agent-connect-key") as unknown as HTMLFormElement).requestSubmit() })
  assert.deepEqual(issuedLog.map((item) => item.request.space_ids), [["col_0"]])
  assert.equal(issuedLog[0]?.request.role, "editor")
  assert.equal(reloads, 1)
  const text = host.textContent ?? ""
  assert.match(text, new RegExp(`--header 'Authorization: Bearer ${TOKEN}'`, "u"))
  assert.match(text, /Connect yourself to Mirabase with the API key below/u)
  assert.equal(filled(host).length, 1)
  assert.match(filled(host)[0]?.textContent ?? "", /^Done$/u)
  await click(byText(host, /^Done$/u))
  assert.doesNotMatch(host.textContent ?? "", new RegExp(TOKEN, "u"), "the key is gone once done")
  assert.match(host.textContent ?? "", /Key created for Agent · claude-code · /u)
  // The same client again gets the next name, not the same one.
  await click(tile(host, /^Claude Code/u))
  await click(byText(host, /^API key/u))
  assert.match((host.querySelector(".agent-connect-key input:not([type])") as unknown as HTMLInputElement).value, / \(2\)$/u)
})

test("the key form waits for the Spaces and the names in use, then offers a name no key has", async () => {
  let release: (names: readonly string[]) => void = () => undefined
  let reads = 0
  const loadKeyNames = () => { reads += 1; return new Promise<readonly string[]>((resolve) => { release = resolve }) }
  const host = await mount(cloudProps([], { spaces: undefined, loadKeyNames }))
  await click(tile(host, /^Codex/u))
  await click(byText(host, /^API key/u))
  assert.equal(host.querySelector("form.agent-connect-key"), null, "no form before the Spaces and names are known")
  assert.ok(host.querySelector(".page-pending"))
  assert.equal(reads, 1)
  const today = new Date().toISOString().slice(0, 10)
  await act(async () => { release([`Agent · codex · ${today}`]) })
  assert.equal(host.querySelector("form.agent-connect-key"), null, "the Spaces are still being read")
  await act(async () => { root?.render(withLanguage("en", createElement(ConnectAgent, cloudProps([], { loadKeyNames })))) })
  const name = host.querySelector(".agent-connect-key input:not([type])") as unknown as HTMLInputElement
  assert.equal(name.value, `Agent · codex · ${today} (2)`)
  assert.equal(reads, 1, "the names are read once")
})

test("a Codex key: the setup names a variable after the agent", async () => {
  const host = await mount(cloudProps([]))
  await click(tile(host, /^Codex/u))
  await click(byText(host, /^API key/u))
  await act(async () => { (host.querySelector("form.agent-connect-key") as unknown as HTMLFormElement).requestSubmit() })
  assert.match(host.textContent ?? "", /--bearer-token-env-var MIRABASE_KEY_AGENT_CODEX_\d{4}_\d{2}_\d{2}/u)
})

test("Connect another agent starts over at the client, with nothing chosen", async () => {
  const host = await mount(cloudProps([]))
  await click(tile(host, /^Devin Desktop/u))
  await click(byText(host, /^API key/u))
  await act(async () => { (host.querySelector("form.agent-connect-key") as unknown as HTMLFormElement).requestSubmit() })
  assert.match(host.textContent ?? "", /"url": "https:\/\/api\.mirabase\.io\/mcp"/u)
  await click(byText(host, /^Connect another agent$/u))
  assert.equal(host.querySelector('.connect-tile[aria-pressed="true"]'), null)
  assert.equal(host.querySelector(".connect-methods"), null)
})

test("an engine that cannot make a console key's writes wait for review: the choice is taken away and said", async () => {
  const { AgentKeysUnavailable } = await server.ssrLoadModule("/src/connect-agent.ts") as typeof import("./connect-agent.ts")
  const host = await mount(cloudProps([], { issue: async () => { throw new AgentKeysUnavailable("review") } }))
  await click(tile(host, /^Cursor/u))
  await click(byText(host, /^API key/u))
  const review = [...host.querySelectorAll(".agent-connect-key input[type='radio']")].find((input) => /Writes need review/u.test(input.parentElement?.textContent ?? "")) as unknown as HTMLInputElement
  await act(async () => { review.click() })
  await act(async () => { (host.querySelector("form.agent-connect-key") as unknown as HTMLFormElement).requestSubmit() })
  assert.match(host.textContent ?? "", /cannot make the writes of a console key wait for review/u)
  assert.ok(![...host.querySelectorAll(".agent-connect-key label")].some((label) => /Writes need review/u.test(label.textContent ?? "")))
})

test("a console without a Reviews page does not offer \"Writes need review\"; one with it does", async () => {
  const accessOf = (host: HTMLElement) => [...host.querySelectorAll(".agent-connect-key fieldset:last-of-type label")].map((label) => label.querySelector("span")?.firstChild?.textContent)
  const without = await mount(cloudProps([], { reviews: false }))
  await click(tile(without, /^Cursor/u))
  await click(byText(without, /^API key/u))
  assert.deepEqual(accessOf(without), ["Read-only", "Read and write", "Read, write and confirm memories"])
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  // The default follows the edition: the local one has Reviews.
  const local = await mount(cloudProps([]))
  await click(tile(local, /^Cursor/u))
  await click(byText(local, /^API key/u))
  assert.ok(accessOf(local).includes("Writes need review"))
})

test("Chinese: the steps and the method names", async () => {
  const host = await mount(cloudProps([]), "zh")
  await click(tile(host, /^Codex/u))
  const text = host.textContent ?? ""
  assert.match(text, /使用 OAuth 登录/u)
  assert.match(text, /codex mcp login mirabase/u)
  assert.match(text, /选择登录方式/u)
})
