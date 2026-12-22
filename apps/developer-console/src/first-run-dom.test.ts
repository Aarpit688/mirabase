import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { after, before, beforeEach, test } from "node:test"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

// The first-run block, rendered and clicked: write something, ask about it, see the source; or make an agent's key and
// hand it over in one prompt. The API is a fake that takes a moment to make a write searchable, as the engine does.

type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "Text", "Event", "KeyboardEvent", "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: typeof import("./i18n.ts")
let Block: ComponentType<Props>
let store: typeof import("./space-store.ts")

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-first-run-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as typeof import("./i18n.ts")
  store = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts")
  Block = (await server.ssrLoadModule("/src/modules/first-run/FirstRun.tsx") as { FirstRunModule: unknown }).FirstRunModule as ComponentType<Props>
})
after(async () => {
  if (root !== undefined) act(() => { root?.unmount() })
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
let copied: string[] = []
let clipboard: "allowed" | "refused" = "allowed"
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  copied = []
  clipboard = "allowed"
  Object.defineProperty(window.navigator, "clipboard", {
    value: { writeText: async (text: string) => { if (clipboard === "refused") throw new Error("not allowed"); copied.push(text) } }, configurable: true,
  })
  store.resetSpaceStore()
  store.bindSpaceStore("ten_1:prn_1")
})

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
async function until(what: string, check: () => boolean, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i += 1) {
    if (check()) return
    await act(async () => { await pause(25) })
  }
  assert.fail(`timed out waiting for ${what}`)
}

type Written = { readonly kind: "memory"; readonly text: string } | { readonly kind: "file"; readonly path: string; readonly headers: Headers }

/** An API whose content becomes searchable `after` questions; `states` are what a file's processing answers, in turn. */
function backend(options: { readonly after?: number; readonly states?: readonly string[]; readonly refuse?: number } = {}) {
  const written: Written[] = []
  const questions: string[] = []
  const keys: { id: string; name: string; last_used_at?: string }[] = []
  const issued: unknown[] = []
  let states = [...options.states ?? ["searchable", "indexed"]]
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  const issue = (request: { readonly name: string }) => {
    issued.push(request)
    keys.push({ id: `key_${String(keys.length + 1)}`, name: request.name })
    return { agent_id: "prn_a", key_id: `key_${String(keys.length)}`, token: `mb_live_token${String(keys.length)}`, capabilities: [] }
  }
  // The self-hosted console's key route is its own server's.
  Object.defineProperty(globalThis, "fetch", { value: async (_input: unknown, init?: RequestInit) => json(issue(JSON.parse(String(init?.body)) as { name: string })), configurable: true, writable: true })
  const api = {
    baseUrl: "https://api.test",
    fetch: async (input: unknown, init?: RequestInit): Promise<Response> => {
      const url = new URL(String(input))
      if (init?.method === "PUT") {
        if (options.refuse !== undefined) return json({ error: { code: "precondition_failed", message: "exists" } }, options.refuse)
        written.push({ kind: "file", path: url.searchParams.get("path") ?? "", headers: new Headers(init.headers) })
        return json({ entry: { id: "ent_file" }, version_id: "ver_1", version_created: true }, 201)
      }
      const { question } = JSON.parse(String(init?.body)) as { question: string }
      questions.push(question)
      if (questions.length <= (options.after ?? 0)) return json({ status: "abstained", reason: "no_evidence", answer: "", citations: [] })
      const last = written.at(-1)
      const memory = last?.kind === "memory"
      return json({ status: "answered", answer: "Tina [c1].", citations: [{ citation_id: "c1", entry_id: memory ? "ent_memory" : "ent_file", version_id: "v", title: memory ? last.text : "plan.md", ...(memory ? {} : { path: "/plan.md" }), source: memory ? "memory" : "knowledge" }] })
    },
    createMemory: async (_space: string, text: string) => { written.push({ kind: "memory", text }); return { id: "ent_memory", text } },
    processing: async () => ({ knowledge_state: states.length > 1 ? states.shift() : states[0] }),
    listKeys: async () => ({ data: keys }),
    createAgentKey: async (request: { name: string }) => issue(request),
  }
  return { api, written, questions, keys, issued, settle: (next: readonly string[]) => { states = [...next] } }
}

type Calls = { added: number; asked: number; used: string[]; paths: string[] }
function propsOf(api: unknown, over: Props = {}): { readonly props: Props; readonly calls: Calls } {
  const calls: Calls = { added: 0, asked: 0, used: [], paths: [] }
  return {
    calls,
    props: {
      api, session: { principal_id: "prn_1" }, space: { id: "col_1", name: "Product" }, adds: true, path: "console", arrived: false, empty: true, connected: false,
      counts: { queued: 0, processing: 0, searchable: 0, ready: 0, failed: 0 },
      onPath: (path: string) => { calls.paths.push(path) }, onAdded: () => { calls.added += 1 }, onAsked: () => { calls.asked += 1 },
      onUse: (path: string) => { calls.used.push(path) }, onClose: undefined, ...over,
    },
  }
}
function tree(language: Language, props: Props): ReactNode {
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  return createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, createElement(Block, props))
}
async function mount(props: Props, language: Language = "en"): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(tree(language, props)) })
  return host
}
const shownPath = (host: HTMLElement) => host.querySelector("[data-path]:not([hidden])") as unknown as HTMLElement
const solid = (host: HTMLElement) => [...shownPath(host).querySelectorAll(".button-primary")].map((item) => item.textContent)
const named = (host: HTMLElement, name: string) => [...host.querySelectorAll("button, a")].find((item) => item.textContent === name) as unknown as HTMLElement
const click = async (target: HTMLElement) => { assert.ok(target, "something to click"); await act(async () => { target.click() }) }
async function type(host: HTMLElement, text: string): Promise<void> {
  const field = host.querySelector("textarea") as unknown as HTMLTextAreaElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, text)
    field.dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event)
  })
}

test("the example: save, wait until search has it, ask the question already in the box, and see the memory it came from", async () => {
  for (const language of ["en", "zh", "es"] as const) {
    if (root !== undefined) act(() => { root?.unmount() })
    document.body.innerHTML = '<main id="main"><div id="root"></div></main>'
    const t = i18n.translator(language)
    const { api, written, questions } = backend({ after: 1 })
    const { props, calls } = propsOf(api)
    const host = await mount(props, language)
    assert.deepEqual(solid(host), [t("start.memory.save")], `${language}: one solid button`)
    await click(named(host, t("start.example")))
    assert.equal((host.querySelector("textarea") as unknown as HTMLTextAreaElement).value, t("start.example.text"))
    await click(named(host, t("start.memory.save")))
    await until("the question box", () => host.querySelector(".ask-form input") !== null)
    assert.deepEqual(written, [{ kind: "memory", text: t("start.example.text") }])
    const box = host.querySelector(".ask-form input") as unknown as HTMLInputElement
    assert.equal(box.value, t("start.example.question"), `${language}: a question the example answers`)
    assert.equal(document.activeElement, box, "Enter asks it")
    assert.deepEqual(solid(host), [t("ask.submit")], `${language}: still one solid button`)
    await click(named(host, t("ask.submit")))
    await until("the cited answer", () => host.querySelector(".ask-source") !== null)
    assert.equal(host.querySelector(".ask-source")?.getAttribute("href"), "/memory?select=memory%3Aent_memory")
    assert.equal(questions.length, 2, "nothing found the first time: asked again by itself")
    assert.deepEqual([calls.added, calls.asked, calls.used], [1, 1, ["console"]])
    await click([...host.querySelectorAll(".first-run-next button")][0] as unknown as HTMLElement)
    assert.deepEqual(calls.paths, ["agent"], "what comes next is an agent")
  }
})

test("a person's own text gets a question that quotes it; an empty one is not saved", async () => {
  const { api, written } = backend()
  const { props, calls } = propsOf(api)
  const host = await mount(props)
  await click(named(host, "Save memory"))
  assert.equal(written.length, 0)
  assert.match(host.textContent ?? "", /Enter the text to save, or use the example/u)
  assert.equal(document.activeElement?.tagName, "TEXTAREA")
  await type(host, "x".repeat(2_001))
  assert.match(host.textContent ?? "", /2001 of 2000 characters\. Upload longer text as a file/u)
  assert.equal((named(host, "Save memory") as unknown as HTMLButtonElement).disabled, true)
  await type(host, "Priya approves production deploys. They happen on Thursday.")
  await click(named(host, "Save memory"))
  await until("the question box", () => host.querySelector(".ask-form input") !== null)
  assert.equal((host.querySelector(".ask-form input") as unknown as HTMLInputElement).value, "What do we know about “Priya approves production deploys”?")
  assert.deepEqual(calls.used, ["console"], "looking is not choosing: only the write is")
})

test("a file: written only where none is, its progress shown, and the question waits until search has it", async () => {
  const { api, written, settle } = backend({ states: ["readable"] })
  const { props } = propsOf(api)
  const host = await mount(props)
  const input = host.querySelector('input[type="file"]') as unknown as HTMLInputElement
  await act(async () => {
    Object.defineProperty(input, "files", { value: [new File(["# Plan"], "plan.md"), new File(["b"], "b.md")], configurable: true })
    input.dispatchEvent(new window.Event("change", { bubbles: true }) as unknown as Event)
  })
  await until("both files", () => written.length === 2)
  assert.deepEqual(written.map((item) => item.kind === "file" && [item.path, item.headers.get("if-none-match")]), [["/plan.md", "*"], ["/b.md", "*"]])
  await until("the question box", () => host.querySelector(".ask-form input") !== null)
  assert.equal((host.querySelector(".ask-form input") as unknown as HTMLInputElement).value, "What does “plan.md” say?", "the first of several")
  const ask = () => named(host, "Ask") as unknown as HTMLButtonElement
  assert.equal(ask().disabled, true)
  assert.match(host.textContent ?? "", /Parsing/u)
  assert.match(host.textContent ?? "", /The file is being parsed\. Ask once it is searchable\./u)
  settle(["searchable"])
  await until("searchable", () => !ask().disabled)
  assert.match(host.textContent ?? "", /Searchable/u)
  await click(ask())
  await until("the cited answer", () => host.querySelector(".ask-source") !== null)
  assert.equal(host.querySelector(".ask-source")?.getAttribute("href"), "/files?select=file%3Aent_file")
})

test("a file that cannot be written says why and leaves the composer open", async () => {
  const { api } = backend({ refuse: 412 })
  const { props, calls } = propsOf(api)
  const host = await mount(props)
  const input = host.querySelector('input[type="file"]') as unknown as HTMLInputElement
  await act(async () => {
    Object.defineProperty(input, "files", { value: [new File(["a"], "a.md")], configurable: true })
    input.dispatchEvent(new window.Event("change", { bubbles: true }) as unknown as Event)
  })
  await until("the reason", () => /already exists here/u.test(host.textContent ?? ""))
  assert.ok(host.querySelector("textarea"))
  assert.equal(host.querySelector(".ask-form"), null)
  assert.equal(calls.added, 0)
})

test("one prompt with a key made for this agent: made on the click, once, hidden until asked for, and seen in use", async () => {
  const { api, keys, issued } = backend()
  const { props, calls } = propsOf(api, { path: "agent" })
  const host = await mount(props)
  assert.deepEqual(solid(host), ["Copy agent prompt"])
  assert.equal(issued.length, 0, "no key before it is asked for")
  await click(named(shownPath(host), "Copy agent prompt"))
  await until("copied", () => copied.length === 1)
  assert.deepEqual(issued, [{ name: (issued[0] as { name: string }).name, space_ids: ["col_1"], role: "editor" }])
  assert.match((issued[0] as { name: string }).name, /^Agent · \d{4}-\d{2}-\d{2}$/u)
  assert.match(copied[0] ?? "", /Bearer mb_live_token1/u)
  assert.equal((host.querySelector(".first-run-prompt") as unknown as HTMLElement).hidden, true, "it holds the key")
  assert.match(host.textContent ?? "", /Waiting for the agent/u)
  await click(named(shownPath(host), "Copy agent prompt"))
  await until("copied again", () => copied.length === 2)
  assert.equal(issued.length, 1, "the same key, not a second one")

  // Another page and back: the block is drawn afresh and still has it.
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main"><div id="root"></div></main>'
  const again = await mount(propsOf(api, { path: "agent" }).props)
  await click(named(shownPath(again), "Show prompt"))
  assert.match(again.querySelector(".first-run-prompt")?.textContent ?? "", /mb_live_token1/u)
  assert.equal((again.querySelector(".first-run-prompt") as unknown as HTMLElement).hidden, false)
  keys[0]!.last_used_at = "2026-12-22T10:00:00Z"
  await until("the agent is seen", () => /Agent connected/u.test(again.textContent ?? ""), 400)
  assert.ok(again.querySelector(".try-saying"), "what to say to it")
  assert.deepEqual(calls.used, ["agent", "agent"])
})

test("a browser that refuses the clipboard: the prompt is shown, and copying stays the one solid button", async () => {
  clipboard = "refused"
  const { api } = backend()
  const host = await mount(propsOf(api, { path: "agent" }).props)
  await click(named(shownPath(host), "Copy agent prompt"))
  await until("the reason", () => /did not allow copying/u.test(host.textContent ?? ""))
  assert.equal((host.querySelector(".first-run-prompt") as unknown as HTMLElement).hidden, false)
  assert.deepEqual(solid(host), ["Copy agent prompt"])
})

test("content that came from an agent meanwhile closes the composer and can be asked about", async () => {
  const { api } = backend()
  const { props } = propsOf(api)
  const host = await mount(props)
  assert.equal(host.querySelector(".ask-form"), null)
  await act(async () => { root?.render(tree("en", { ...props, arrived: true, empty: false })) })
  assert.match(host.textContent ?? "", /The first content was received from an agent or the API/u)
  assert.equal(host.querySelector("textarea"), null)
  assert.ok(host.querySelector(".ask-form"))
  assert.deepEqual(solid(host), ["Ask"])
  await click(named(host, "Add more"))
  assert.ok(host.querySelector("textarea"))
  assert.deepEqual(solid(host), ["Save memory"], "one solid button, whichever step is open")
})

test("a console that cannot add content offers the agent alone, without tabs", async () => {
  const host = await mount(propsOf(backend().api, { adds: false }).props)
  assert.equal(host.querySelector('[role="tablist"], textarea'), null)
  assert.deepEqual(solid(host), ["Copy agent prompt"])
})

test("a long link wraps instead of making a phone's page wider than its screen", async () => {
  const style = document.createElement("style")
  style.textContent = ["./styles.css", "./modules/first-run/first-run.css"].map((file) => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n")
  document.head.appendChild(style)
  try {
    const { api } = backend()
    const host = await mount(propsOf(api, { path: "agent" }).props, "es")
    const link = named(host, "Otros clientes y métodos de inicio de sesión →")
    assert.ok(link, "the longest link of the block, in its longest language")
    assert.equal(window.getComputedStyle(link as never).whiteSpace, "normal")
  } finally {
    style.remove()
  }
})
