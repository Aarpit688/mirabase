// The command palette (shell/CommandPalette.tsx, shell/palette-results.tsx), rendered and driven by keys against an API
// that records every call: roles and focus, what Enter runs, that Tab never changes the scope, and that no billed
// request leaves before an Ask row is chosen.
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, StrictMode, type ComponentType, type Context } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Registry = typeof import("./x/registry.ts")
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "http://127.0.0.1:4011/files?space=col_1", width: 1440, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "SVGElement", "HTMLButtonElement", "HTMLInputElement", "HTMLSelectElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "PopStateEvent", "MutationObserver", "ResizeObserver", "dispatchEvent", "addEventListener", "removeEventListener", "scrollTo", "CSS",
] as const
for (const name of DOM_GLOBALS) {
  const value = (window as unknown as Record<string, unknown>)[name]
  const bound = typeof value === "function" && ["dispatchEvent", "addEventListener", "removeEventListener", "scrollTo"].includes(name) ? (value as (...args: unknown[]) => unknown).bind(window) : value
  Object.defineProperty(globalThis, name, { value: bound, configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let registry: Registry
let CommandPalette: ComponentType<Props>
let ROUTES: typeof import("./routes.ts").ROUTES
let recordHref: typeof import("./x/open.ts").recordHref
let resetSpaceStore: () => void = () => {}
let CONFIRM_GUARD_MS = 350
let ApiError: typeof import("./api.ts").ApiError
let store: typeof import("./shell/store.ts")

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true },
    cacheDir: "node_modules/.vite/test-command-palette-dom", resolve: { conditions: ["mirabase-local"] }, ssr: { resolve: { conditions: ["mirabase-local"] } },
  })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  registry = await server.ssrLoadModule("/src/x/registry.ts") as Registry
  ;({ CommandPalette } = await server.ssrLoadModule("/src/shell/CommandPalette.tsx") as { CommandPalette: ComponentType<Props> })
  // The lazy half is read before the first test, so a test never waits on the module loader.
  await server.ssrLoadModule("/src/shell/palette-results.tsx")
  ;({ ROUTES } = await server.ssrLoadModule("/src/routes.ts") as typeof import("./routes.ts"))
  ;({ recordHref } = await server.ssrLoadModule("/src/x/open.ts") as typeof import("./x/open.ts"))
  ;({ resetSpaceStore } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts"))
  ;({ ApiError } = await server.ssrLoadModule("/src/api.ts") as typeof import("./api.ts"))
  store = await server.ssrLoadModule("/src/shell/store.ts") as typeof import("./shell/store.ts")
  ;({ CONFIRM_GUARD_MS } = await server.ssrLoadModule("/src/ui.tsx") as { CONFIRM_GUARD_MS: number })
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  resetSpaceStore()
  store.clearStore()
  registry.offerVerbs(undefined)
  history.replaceState(null, "", "/files?space=col_1")
  document.body.innerHTML = '<button id="opener">open</button><main id="main" tabindex="-1"></main><div id="root"></div>'
})

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
const settle = async (ms = 30) => { await act(async () => { await pause(ms) }) }
/** Longer than the Files and Memory pause (250 ms) and the answers; shorter than the Knowledge pause is not needed here. */
const searched = async () => { await settle(700) }

const SPACES = [
  { id: "col_1", name: "Product docs", is_default: true, access_role: "owner", created_at: "2026-11-01T00:00:00Z" },
  { id: "col_2", name: "Sales notes", is_default: false, access_role: "editor", created_at: "2026-11-02T00:00:00Z" },
]
const SESSION = { account_id: "acc_1", tenant_id: "ten_1", principal_id: "prn_owner", role: "owner", providers: ["email"], current_terms_version: "1", terms_accepted: true, created_at: "2026-11-01T00:00:00Z" }
const fileOf = (id: string, path: string, space = "col_1") => ({
  id, space_id: space, title: path.slice(path.lastIndexOf("/") + 1), created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-10T00:00:00Z", summary: "When and how purchases are refunded.",
  file: { path, size: 10, media_type: path.endsWith(".csv") ? "text/csv" : "text/markdown", modified_at: "2026-12-10T00:00:00Z" }, knowledge: { state: "indexed" },
})
const memoryOf = (id: string, text: string, status = "confirmed", source?: string) => ({
  id, kind: "fact", status, text, pinned: false, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", ...(source === undefined ? {} : { entry_id: source }),
})
const factOf = (memoryId: string, text: string) => ({ id: `fact:${memoryId}`, type: "fact", memory_id: memoryId, text, kind: "fact", status: "confirmed", sources: { files: 1, independent: 1 }, dates: {} })

type Data = {
  readonly files?: readonly ReturnType<typeof fileOf>[]
  readonly memories?: readonly ReturnType<typeof memoryOf>[]
  readonly facts?: readonly ReturnType<typeof factOf>[]
  readonly filesFail?: boolean
  readonly memoriesNext?: string
  /** What the session may do; an owner's key by default. */
  readonly capabilities?: readonly string[]
  /** Every read of one record fails with this. */
  readonly recordFails?: () => Error
}

/** An API that answers the palette's literal reads and records the name of every method called on it. */
function recordingApi(data: Data = {}) {
  const calls: string[] = []
  const contains = (text: string | undefined, q: string) => (text ?? "").toLowerCase().includes(q.toLowerCase())
  const files = (q: string) => ({ data: (data.files ?? []).filter((file) => contains(file.file.path, q) || contains(file.title, q)) })
  const memories = (q: string) => ({ data: (data.memories ?? []).filter((item) => contains(item.text, q)), ...(data.memoriesNext === undefined ? {} : { next_cursor: data.memoriesNext }) })
  const record = <T,>(found: T | undefined): T => {
    if (data.recordFails !== undefined) throw data.recordFails()
    if (found === undefined) throw new ApiError(404, "not_found", "no such record")
    return found
  }
  const known: Record<string, (...args: never[]) => unknown> = {
    listSpaces: async () => ({ data: SPACES }),
    whoami: async () => ({ effective_capabilities: data.capabilities ?? ["knowledge:read", "knowledge:write", "memory:confirm"] }),
    findEntries: async (_space: string, query: { q?: string }) => { if (data.filesFail === true) throw new Error("boom"); return files(query.q ?? "") },
    findMemories: async (_space: string, query: { q?: string }) => memories(query.q ?? ""),
    entriesEverywhere: async (query: { q?: string }) => files(query.q ?? ""),
    memoriesEverywhere: async (query: { q?: string }) => memories(query.q ?? ""),
    entry: async (id: string) => record((data.files ?? []).find((file) => file.id === id)),
    memory: async (id: string) => record((data.memories ?? []).find((item) => item.id === id)),
    fetch: async (url: string) => {
      const q = new URL(url).searchParams.get("q") ?? ""
      return new Response(JSON.stringify({ data: (data.facts ?? []).filter((item) => contains(item.text, q)) }), { status: 200, headers: { "content-type": "application/json" } })
    },
  }
  const api = new Proxy({ baseUrl: "http://127.0.0.1:4010" } as Record<string, unknown>, {
    get: (target, name) => {
      if (typeof name !== "string" || name in target || name === "then") return target[name as string]
      return (...args: unknown[]) => {
        calls.push(name === "fetch" ? `fetch ${new URL(String(args[0])).pathname}` : name)
        const method = known[name]
        if (method === undefined) return Promise.reject(new Error(`the palette called ${name}`))
        return (method as (...given: unknown[]) => unknown)(...args)
      }
    },
  })
  return { api, calls }
}

/** The reads typing may cause. Everything else (retrieval, context, answer, writes) is a failure of the palette. */
const LITERAL = /^(listSpaces|whoami|findEntries|findMemories|entriesEverywhere|memoriesEverywhere|entry|memory|fetch \/v2\/spaces\/[^/]+\/knowledge\/items)$/u

/** The reads of records: the list of Spaces and what the session may do are not. */
const recordReads = (calls: readonly string[]): readonly string[] => calls.filter((call) => call !== "listSpaces" && call !== "whoami")

type Mounted = { readonly host: HTMLElement; readonly calls: string[]; readonly closed: () => number; readonly chosen: Language[] }

async function open(data: Data = {}, options: { readonly language?: Language; readonly space?: (typeof SPACES)[number] | undefined; readonly features?: readonly string[]; readonly routes?: readonly string[]; readonly role?: string } = {}): Promise<Mounted> {
  const { api, calls } = recordingApi(data)
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  let closed = 0
  const chosen: Language[] = []
  const language = options.language ?? "en"
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  const routes = ROUTES.filter((route) => (options.routes ?? ["/", "/files", "/knowledge", "/memory", "/context", "/keys", "/logs", "/quickstart", "/spaces", "/usage"]).includes(route.path))
  const props = {
    open: true, onClose: () => { closed += 1 }, api, session: { ...SESSION, role: options.role ?? "owner" }, space: "space" in options ? options.space : SPACES[0],
    features: new Set(options.features ?? ["knowledge_map"]), routes, current: "/files",
  }
  // Strict mode, as the console is rendered in development: every effect is run, undone and run again.
  ;(document.getElementById("opener") as unknown as HTMLElement).focus()
  await act(async () => {
    root?.render(createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: (next: Language) => { chosen.push(next) } } }, createElement(StrictMode, null, createElement(CommandPalette, props))))
  })
  await settle()
  return { host, calls, closed: () => closed, chosen }
}

const field = (host: HTMLElement) => host.querySelector('[role="combobox"]') as unknown as HTMLInputElement
const options = (host: HTMLElement) => [...host.querySelectorAll('[role="option"]')] as unknown as HTMLElement[]
const labels = (host: HTMLElement) => options(host).map((row) => row.querySelector(".x-pal-text")?.textContent?.trim() ?? "")
const active = (host: HTMLElement) => host.querySelector('[role="option"][aria-selected="true"]') as unknown as HTMLElement | null
const heads = (host: HTMLElement) => [...host.querySelectorAll(".x-pal-label")].map((head) => (head.textContent ?? "").trim())
const address = () => `${location.pathname}${location.search}`

async function type(host: HTMLElement, value: string): Promise<void> {
  const input = field(host)
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function key(target: Element, name: string, init: Readonly<Record<string, unknown>> = {}): Promise<void> {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })) })
  await settle()
}

test("the palette is a modal dialog with a combobox over a listbox; focus starts in the field and returns to the opener", async () => {
  const { host } = await open()
  const dialog = host.querySelector('[role="dialog"]') as unknown as HTMLElement
  assert.equal(dialog.getAttribute("aria-modal"), "true")
  assert.equal(dialog.getAttribute("aria-label"), "Search")
  assert.ok(host.querySelector("[data-command-palette]"))
  const input = field(host)
  assert.equal(document.activeElement, input)
  const list = host.querySelector('[role="listbox"]') as unknown as HTMLElement
  assert.equal(input.getAttribute("aria-controls"), list.id)
  assert.ok(options(host).length > 0)
  // The highlighted option is the one the field points at.
  assert.equal(input.getAttribute("aria-activedescendant"), active(host)?.id)
  for (const group of host.querySelectorAll('[role="group"]')) assert.ok(document.getElementById(group.getAttribute("aria-labelledby") ?? ""), "a group is named by its head")
  act(() => { root?.unmount() })
  root = undefined
  assert.equal(document.activeElement?.id, "opener")
})

test("an empty field lists the actions, then the pages without the one in view, and reads no record", async () => {
  const { host, calls } = await open()
  assert.deepEqual(heads(host), ["Actions", "Go to"])
  assert.deepEqual(labels(host).slice(0, 7), ["Upload files", "New file", "Add memory", "New Space", "Connect agent", "Theme Dark", "Language English"])
  const pages = labels(host).slice(labels(host).indexOf("Home"))
  assert.deepEqual(pages.slice(0, 4), ["Home", "Knowledge", "Memory", "Context"], "Files is in view")
  // Typed, the page in view is found like any other, and says that it is the current one.
  await type(host, "files")
  assert.equal(options(host).find((row) => row.querySelector(".x-pal-text")?.textContent === "Files")?.querySelector(".x-pal-tag")?.textContent, "Current")
  assert.deepEqual(recordReads(calls), [])
})

test("typing reads only literal matches, after the pause; the sections stand in order with the number of rows shown", async () => {
  const { host, calls } = await open({
    files: [fileOf("ent_1", "/support/refund-policy.md"), fileOf("ent_2", "/support/refund-reasons.csv")],
    memories: [
      memoryOf("mem_1", "Refunds are granted within 30 days of purchase.", "confirmed", "ent_1"), memoryOf("mem_2", "After 30 days a refund becomes credit.", "candidate"),
      memoryOf("mem_3", "Enterprise contracts are not refundable.", "confirmed", "ent_1"), memoryOf("mem_4", "A refund needs the order number."),
    ],
    facts: [factOf("mem_1", "Refunds are granted within 30 days of purchase."), factOf("mem_9", "Refund requests are answered within one business day.")],
  })
  await type(host, "r")
  await settle(400)
  assert.deepEqual(recordReads(calls), [], "one character reads nothing")
  await type(host, "refund")
  await settle(100)
  assert.deepEqual(recordReads(calls), [], "nothing is read before the pause is over")
  await searched()
  assert.deepEqual(heads(host), ["Files2", "Memory3+", "Knowledge1", "Ask", "Go to"])
  assert.deepEqual(labels(host), [
    "refund-policy.md support/ · When and how purchases are refunded.",
    "refund-reasons.csv support/ · When and how purchases are refunded.",
    "Refunds are granted within 30 days of purchase.",
    "After 30 days a refund becomes credit.",
    "Enterprise contracts are not refundable.",
    // mem_1 is listed under Memory: its fact is not listed again.
    "Refund requests are answered within one business day.",
    "Ask Product docs: “refund” answer with sources, one request",
    "Compile context for “refund” open in Context",
    "Files filtered by “refund”",
  ])
  // Marks, the source file of a memory, the status of one to review, the table icon of a sheet.
  assert.deepEqual([...options(host)[0]?.querySelectorAll("mark") ?? []].map((mark) => mark.textContent), ["refund"])
  assert.equal(options(host)[1]?.querySelector(".x-icon")?.getAttribute("data-icon"), "table")
  assert.equal(options(host)[2]?.querySelector(".x-pal-extra")?.textContent, "refund-policy.md")
  assert.equal(options(host)[3]?.querySelector('.x-state[data-state="review"]')?.textContent, "To review")
  // The first record is highlighted, not the Ask row.
  assert.equal(active(host), options(host)[0])
  for (const call of calls) assert.match(call, LITERAL)
  assert.ok(calls.includes("findEntries") && calls.includes("findMemories") && calls.some((call) => call.startsWith("fetch ")))
})

test("Enter opens the highlighted record on its own page and closes the palette", async () => {
  const { host, closed } = await open({ files: [fileOf("ent_1", "/support/refund-policy.md")] })
  await type(host, "refund")
  await searched()
  await key(field(host), "Enter")
  assert.equal(closed(), 1)
  // The address is the shared one (`recordHref`): `open=` once the Files page has landed, `select=` before.
  assert.equal(address(), recordHref({ kind: "file", id: "ent_1" }, "col_1"))
  assert.match(address(), /^\/files\?space=col_1&(open|select)=file:ent_1$/u)
})

test("Enter pressed before the answers waits for them and then opens the first record: never the question by accident", async () => {
  const { host, calls, closed } = await open({ files: [fileOf("ent_1", "/support/refund-policy.md")] })
  await type(host, "refund")
  await key(field(host), "Enter")
  await settle(200)
  assert.equal(closed(), 1)
  // The address is the shared one (`recordHref`): `open=` once the Files page has landed, `select=` before.
  assert.equal(address(), recordHref({ kind: "file", id: "ent_1" }, "col_1"))
  assert.match(address(), /^\/files\?space=col_1&(open|select)=file:ent_1$/u)
  for (const call of calls) assert.match(call, LITERAL)
})

test("when nothing is found the palette says so, and Enter asks the Space: the one request, by an address", async () => {
  const { host, calls, closed } = await open()
  await type(host, "zebra crossing")
  await searched()
  assert.equal(host.querySelector('[role="status"]')?.textContent, "Nothing in Product docs contains “zebra crossing”.")
  assert.deepEqual(heads(host), ["Ask", "Go to"])
  assert.match(active(host)?.textContent ?? "", /^Ask Product docs: “zebra crossing”/u)
  await key(field(host), "Enter")
  assert.equal(closed(), 1)
  assert.equal(address(), "/?space=col_1&q=zebra+crossing&run=1")
  // The palette itself sent nothing but the literal reads: the request is Home's, made from the address.
  for (const call of calls) assert.match(call, LITERAL)
})

test("a page name is found without a read being needed, and the arrows move the highlight over every section", async () => {
  const { host, closed } = await open()
  await type(host, "mem")
  await searched()
  assert.deepEqual(labels(host).filter((label) => !label.startsWith("Ask") && !label.startsWith("Compile")), ["Memory", "Spaces", "Files filtered by “mem”", "Add memory"])
  assert.equal(host.querySelector('[role="status"]')?.textContent, "", "a page and an action match: nothing says that nothing was found")
  assert.match(active(host)?.textContent ?? "", /^Memory/u)
  await key(field(host), "ArrowUp")
  assert.match(active(host)?.textContent ?? "", /^Compile context/u)
  await key(field(host), "ArrowDown")
  await key(field(host), "ArrowDown")
  await key(field(host), "ArrowDown")
  assert.match(active(host)?.textContent ?? "", /^Files filtered by/u)
  await key(field(host), "Enter")
  assert.equal(closed(), 1)
  assert.equal(address(), "/files?space=col_1&q=mem")
})

test("Tab moves the focus through the field, the scope and Esc and back; it never changes the scope", async () => {
  const { host, calls } = await open({ files: [fileOf("ent_1", "/support/refund-policy.md"), fileOf("ent_7", "/deals/refund-terms.md", "col_2")] })
  const scope = host.querySelector("select") as unknown as HTMLSelectElement
  const esc = host.querySelector(".x-pal-esc") as unknown as HTMLButtonElement
  assert.equal(scope.getAttribute("aria-label"), "Search in")
  assert.deepEqual([...scope.options].map((option) => option.textContent), ["Product docs", "All Spaces"])
  await type(host, "refund")
  await searched()
  const before = calls.length
  await key(field(host), "Tab")
  assert.equal(document.activeElement, scope)
  await key(scope, "Tab")
  assert.equal(document.activeElement, esc)
  await key(esc, "Tab")
  assert.equal(document.activeElement, field(host))
  await key(field(host), "Tab", { shiftKey: true })
  assert.equal(document.activeElement, esc)
  assert.equal(scope.value, "space")
  await settle(400)
  assert.equal(calls.length, before, "moving the focus reads nothing")

  // The scope changes by its own control: every Space is searched, and a row says which Space it is in.
  await act(async () => {
    scope.value = "all"
    scope.dispatchEvent(new Event("change", { bubbles: true }))
  })
  await searched()
  assert.ok(calls.includes("entriesEverywhere") && calls.includes("memoriesEverywhere"))
  assert.deepEqual(options(host).slice(0, 2).map((row) => row.querySelector(".x-pal-space")?.textContent), ["Product docs", "Sales notes"])
  // The facts of every Space wait to be asked for.
  assert.ok(labels(host).some((label) => label.startsWith("Search facts in 2 Spaces")))
  assert.ok(!calls.slice(before).some((call) => call.startsWith("fetch ")))
})

test("Esc leaves one level at a time and the page behind does not hear it; the Esc button closes", async () => {
  const { host, closed } = await open()
  let heard = 0
  const listen = (event: { readonly key?: string }) => { if (event.key === "Escape") heard += 1 }
  window.addEventListener("keydown", listen as never)
  await type(host, "theme")
  await key(field(host), "Enter")
  assert.deepEqual(labels(host), ["Light", "Dark", "System"])
  assert.equal(closed(), 0)
  await key(field(host), "Escape")
  assert.equal(closed(), 0)
  assert.ok(labels(host).includes("Home"), "back in the first view")
  await key(field(host), "Escape")
  assert.equal(closed(), 1)
  window.removeEventListener("keydown", listen as never)
  assert.equal(heard, 0)
  await act(async () => { (host.querySelector(".x-pal-esc") as unknown as HTMLButtonElement).click() })
  assert.equal(closed(), 2)
})

test("Language lists each language in its own name with the current one marked, and choosing one sets it", async () => {
  const { host, chosen, closed } = await open({}, { language: "zh" })
  await type(host, "idioma")
  assert.equal(labels(host).at(-1), "语言 中文")
  await key(field(host), "Enter")
  const rows = options(host)
  assert.deepEqual(rows.map((row) => row.querySelector(".x-pal-text")?.textContent?.trim()), ["English", "中文", "Español"])
  assert.deepEqual(rows.map((row) => row.querySelector(".x-pal-text")?.getAttribute("lang")), ["en", "zh-CN", "es"])
  assert.equal(rows[1]?.querySelector(".x-pal-tag")?.textContent, "当前")
  await key(field(host), "ArrowDown")
  await key(field(host), "ArrowDown")
  await key(field(host), "Enter")
  assert.deepEqual(chosen, ["es"])
  assert.equal(closed(), 1)
})

test("the texts are written in Chinese and in Spanish", async () => {
  const data = { files: [fileOf("ent_1", "/support/refund-policy.md")], memories: [memoryOf("mem_2", "After 30 days a refund becomes credit.", "candidate")] }
  const zh = await open(data, { language: "zh" })
  await type(zh.host, "refund")
  await searched()
  assert.deepEqual(heads(zh.host), ["文件1", "记忆1", "提问", "前往"])
  assert.ok(labels(zh.host).includes("向 Product docs 提问：“refund” 回答并附出处，发出一次请求"))
  assert.equal(zh.host.querySelector(".x-state")?.textContent, "待审核")
  act(() => { root?.unmount() })
  root = undefined
  const es = await open(data, { language: "es" })
  await type(es.host, "refund")
  await searched()
  assert.deepEqual(heads(es.host), ["Archivos1", "Memoria1", "Preguntar", "Ir a"])
  assert.ok(labels(es.host).includes("Compilar contexto para «refund» abrir en Contexto"))
})

test("a failed section says so with Retry as a row, and the other sections stand", async () => {
  const { host, calls } = await open({ filesFail: true, memories: [memoryOf("mem_1", "Refunds are granted within 30 days.")] })
  await type(host, "refund")
  await searched()
  const retry = options(host)[0]
  assert.match(retry?.textContent ?? "", /^Files could not be searched\./u)
  assert.equal(retry?.querySelector(".x-pal-do")?.textContent, "Retry")
  assert.ok(labels(host).includes("Refunds are granted within 30 days."))
  const before = calls.filter((call) => call === "findEntries").length
  await act(async () => { retry?.click() })
  await settle(100)
  assert.equal(calls.filter((call) => call === "findEntries").length, before + 1)
})

test("without the knowledge map no fact is searched, and a section shows up to five rows", async () => {
  const { host, calls } = await open({ files: Array.from({ length: 7 }, (_, at) => fileOf(`ent_${String(at)}`, `/notes/refund-${String(at)}.md`)) }, { features: [] })
  await type(host, "refund")
  await searched()
  assert.deepEqual(heads(host).slice(0, 2), ["Files5+", "Ask"])
  assert.ok(!calls.some((call) => call.startsWith("fetch ")))
})

test("without a Space the palette searches every Space and offers no question and nothing that is created in a Space", async () => {
  const { host, calls } = await open({ files: [fileOf("ent_7", "/deals/refund-terms.md", "col_2")] }, { space: undefined })
  const scope = host.querySelector("select") as unknown as HTMLSelectElement
  assert.equal(scope.disabled, true)
  assert.deepEqual([...scope.options].map((option) => option.textContent), ["All Spaces"])
  for (const label of ["Upload files", "New file", "Add memory"]) assert.ok(!labels(host).includes(label), label)
  assert.ok(labels(host).includes("New Space"))
  await type(host, "refund")
  await searched()
  assert.ok(calls.includes("entriesEverywhere"))
  assert.ok(!heads(host).some((head) => head.startsWith("Ask")))
})

test("a pasted request id or key offers the page it belongs on, by that page's name; a file id resolves to the file", async () => {
  const { host, calls, closed } = await open({ files: [fileOf("ent_0a1b2c3d", "/support/refund-policy.md")] })
  for (const [pasted, page] of [["rql_0a1b2c3d4e", "Request logs"], ["mb_live_a1b2c3d4e5f6g7h8", "API keys"]] as const) {
    await type(host, pasted)
    await settle(700)
    // The page does not look the id up, so no row says that it does.
    assert.deepEqual(labels(host), [page])
    assert.equal(host.querySelector('[role="status"]')?.textContent, "")
  }
  assert.deepEqual(recordReads(calls), [])
  await type(host, "ent_0a1b2c3d")
  await searched()
  assert.deepEqual(labels(host), ["refund-policy.md support/ · When and how purchases are refunded."])
  await type(host, "ent_ffffffff")
  await searched()
  assert.match(options(host)[0]?.textContent ?? "", /No record has the ID ent_ffffffff\./u)
  assert.equal(options(host)[0]?.getAttribute("aria-disabled"), "true")
  await key(field(host), "Enter")
  assert.equal(closed(), 0, "a row that says nothing was found does not run")
})

// ---- Verbs ----

type Row = { readonly id: string }
const caps = () => registry.capsOf({ role: "owner" }, undefined, { fileWrites: true, fileReads: true } as never)

test("the page's offered record lists its verbs under a head that names it; one that confirms asks inside the dialog, one with a reason is shown disabled", async () => {
  const ran: string[] = []
  const verbs: import("./x/registry.ts").Verb<Row>[] = [
    { id: "reprocess", label: "verb.reprocess", allowed: () => true, run: async () => { ran.push("reprocess") } },
    { id: "download", label: "verb.download", allowed: () => ({ reason: () => "Available when the file is ready" }), run: async () => { ran.push("download") } },
    { id: "trash", label: "verb.trash", danger: true, key: "Delete", allowed: () => true, confirm: () => ({ title: "Move refund-policy.md to trash?", confirm: "Move to trash" }), run: async () => { ran.push("trash") } },
  ]
  const ctx = { api: {}, spaceId: "col_1", caps: caps(), language: "en", t: i18n.translator("en"), notify: () => undefined, hold: () => undefined, go: () => undefined, done: () => undefined }
  registry.offerVerbs(registry.verbSetOf("file", verbs, [{ id: "ent_1", file: { path: "/support/Refund-policy.md" } }], ctx as never))
  const { host, closed } = await open()
  const row = (label: string) => options(host).find((option) => option.querySelector(".x-pal-text")?.textContent?.startsWith(label))
  assert.deepEqual(heads(host), ["Actions for Refund-policy.md", "Actions", "Go to"])
  assert.equal(host.querySelector(".x-pal-label .x-pal-of")?.textContent, "Refund-policy.md", "the name is drawn as it is written")
  assert.deepEqual(labels(host).slice(0, 3), ["Reprocess", "Download Available when the file is ready", "Move to trash"])
  assert.equal(row("Download")?.getAttribute("aria-disabled"), "true")
  assert.equal(row("Move to trash")?.getAttribute("data-danger"), "true")
  assert.equal(row("Move to trash")?.querySelector("kbd")?.textContent, "Del")
  await act(async () => { row("Download")?.click() })
  assert.deepEqual(ran, [])

  await act(async () => { row("Move to trash")?.click() })
  await settle()
  const confirm = host.querySelector('[data-testid="confirm"]') as unknown as HTMLElement
  assert.ok(confirm, "the question stands in the dialog's foot")
  assert.match(confirm.textContent ?? "", /Move refund-policy\.md to trash\?/u)
  assert.equal(closed(), 0)
  assert.deepEqual(ran, [])
  // Esc takes the question back, not the palette.
  await key(confirm.querySelector("button") as unknown as HTMLElement, "Escape")
  assert.equal(host.querySelector('[data-testid="confirm"]'), null)
  assert.equal(closed(), 0)

  await act(async () => { row("Move to trash")?.click() })
  await settle(CONFIRM_GUARD_MS + 60)
  const yes = [...host.querySelectorAll('[data-testid="confirm"] button')].find((button) => button.textContent?.trim() === "Move to trash") as unknown as HTMLButtonElement
  await act(async () => { yes.click() })
  await settle()
  assert.deepEqual(ran, ["trash"])
  assert.equal(closed(), 1)

  await act(async () => { row("Reprocess")?.click() })
  await settle()
  assert.deepEqual(ran, ["trash", "reprocess"])
  assert.equal(closed(), 2)
})

test("→ on a result lists that record's verbs from the registry, Esc returns to the results", async () => {
  const ran: string[] = []
  registry.registerVerbs<Row>("file", async () => [
    { id: "reprocess", label: "verb.reprocess", allowed: () => true, run: async (items) => { ran.push(`reprocess ${items.map((item) => item.id).join(",")}`) } },
    { id: "purge", label: "verb.purge", danger: true, allowed: () => false, run: async () => { ran.push("purge") } },
  ])
  const { host, closed } = await open({ files: [fileOf("ent_1", "/support/refund-policy.md")] })
  await type(host, "refund")
  await searched()
  const input = field(host)
  input.setSelectionRange(input.value.length, input.value.length)
  await key(input, "ArrowRight")
  await settle(100)
  assert.deepEqual(heads(host), ["Actions for refund-policy.md"])
  // The verb the record does not allow is not listed.
  assert.deepEqual(labels(host), ["Reprocess"])
  assert.equal((host.querySelector(".x-pal-crumb") as unknown as HTMLElement).getAttribute("aria-label"), "Back: refund-policy.md")
  assert.equal((host.querySelector("select") as unknown as HTMLSelectElement).disabled, true)
  await key(input, "Escape")
  assert.equal(closed(), 0)
  assert.ok(heads(host).includes("Go to"))

  await type(host, "refund")
  await searched()
  input.setSelectionRange(input.value.length, input.value.length)
  await key(input, "ArrowRight")
  await settle(100)
  await key(input, "Enter")
  assert.deepEqual(ran, ["reprocess ent_1"])
  assert.equal(closed(), 1)
})

/** Runs with an edition whose console adds no content (`fileAdds: false`): agents and keys do. */
async function withoutAdds(run: () => Promise<void>): Promise<void> {
  const { edition } = await server.ssrLoadModule("/src/edition/local.tsx") as { edition: { fileAdds?: boolean } }
  edition.fileAdds = false
  try { await run() } finally { delete edition.fileAdds }
}

test("where the console adds no content, the palette lists no row that would add a file or a memory", async () => {
  await withoutAdds(async () => {
    const { host } = await open()
    await settle()
    for (const label of ["Upload files", "New file", "Add memory"]) assert.ok(!labels(host).includes(label), label)
    assert.ok(labels(host).includes("New Space"), "what is not content is still created here")
  })
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<button id="opener">open</button><main id="main" tabindex="-1"></main><div id="root"></div>'
  const { host } = await open()
  for (const label of ["Upload files", "New file", "Add memory"]) assert.ok(labels(host).includes(label), label)
})

test("a row that would add to the Space is listed only for someone who may add there", async () => {
  const ADDS = ["Upload files", "New file", "Add memory"]
  const again = () => {
    act(() => { root?.unmount() })
    root = undefined
    document.body.innerHTML = '<button id="opener">open</button><main id="main" tabindex="-1"></main><div id="root"></div>'
  }
  const reader = await open({ capabilities: ["knowledge:read"] })
  for (const label of ADDS) assert.ok(!labels(reader.host).includes(label), `a key that only reads: ${label}`)
  again()
  const viewer = await open({}, { space: { ...(SPACES[0] as (typeof SPACES)[number]), access_role: "viewer" }, role: "member" })
  for (const label of [...ADDS, "New Space"]) assert.ok(!labels(viewer.host).includes(label), `a member who views the Space: ${label}`)
  assert.ok(labels(viewer.host).includes("Connect agent"))
})

test("Continue lists the records opened last first, without the one that is open, with the age every list gives", async () => {
  history.replaceState(null, "", "/files?space=col_1&open=file:ent_2")
  store.bindStore("acc_palette")
  store.pushRecent({ kind: "file", id: "ent_1" }, "col_1")
  store.pushRecent({ kind: "file", id: "ent_2" }, "col_1")
  const { host, closed } = await open({ files: [fileOf("ent_1", "/support/refund-policy.md"), fileOf("ent_2", "/support/returns.md")] })
  await settle()
  assert.deepEqual(heads(host), ["Continue", "Actions", "Go to"])
  assert.match(labels(host)[0] ?? "", /^refund-policy\.md/u)
  assert.ok(!labels(host).some((label) => label.startsWith("returns.md")), "the open record is not one to continue with")
  assert.equal(options(host)[0]?.querySelector("time")?.textContent, "now")
  await key(field(host), "Enter")
  assert.equal(closed(), 1)
  assert.equal(address(), recordHref({ kind: "file", id: "ent_1" }, "col_1"))
})

test("a pasted id that could not be read says why, with Retry; it does not say that the record does not exist", async () => {
  let fail = true
  const { host, closed } = await open({ files: [fileOf("ent_0a1b2c3d", "/support/refund-policy.md")], get recordFails() { return fail ? () => new ApiError(500, "internal", "boom") : undefined } } as unknown as Data)
  await type(host, "ent_0a1b2c3d")
  await searched()
  assert.match(labels(host)[0] ?? "", /^The record ent_0a1b2c3d could not be read\. \S/u)
  assert.equal(options(host)[0]?.querySelector(".x-pal-do")?.textContent, "Retry")
  fail = false
  await key(field(host), "Enter")
  await settle(50)
  assert.equal(closed(), 0, "Enter reads it again")
  assert.match(labels(host)[0] ?? "", /^refund-policy\.md/u)
})

test("the foot names the arrow for actions only while a record is highlighted", async () => {
  const { host } = await open({ files: [fileOf("ent_1", "/support/refund-policy.md")] })
  const foot = () => [...host.querySelectorAll(".x-pal-foot > span")].map((hint) => hint.textContent)
  assert.ok(!foot().some((hint) => hint?.startsWith("→")), "an action is highlighted")
  await type(host, "refund")
  await searched()
  assert.ok(foot().some((hint) => hint?.startsWith("→")))
})

test("a key of an input method is not the palette's: Escape drops the candidates and Enter takes one", async () => {
  const { host, closed } = await open()
  await key(field(host), "Escape", { isComposing: true })
  await key(field(host), "Escape", { keyCode: 229 })
  await key(field(host), "Enter", { keyCode: 229 })
  assert.equal(closed(), 0)
  assert.equal(address(), "/files?space=col_1")
})

test("closed with nothing focused before, the focus goes to the page, not to the body", async () => {
  await open()
  act(() => { root?.unmount() })
  root = undefined
  assert.equal(document.activeElement?.id, "opener")
  const host = document.getElementById("root") as unknown as HTMLElement
  ;(document.activeElement as unknown as HTMLElement).blur()
  const { api } = recordingApi()
  root = createRoot(host)
  const props = { onClose: () => undefined, api, session: SESSION, space: SPACES[0], features: new Set(), routes: ROUTES, current: "/files" }
  await act(async () => { root?.render(createElement(CommandPalette, { ...props, open: true })) })
  assert.equal(document.activeElement?.getAttribute("role"), "combobox")
  await act(async () => { root?.render(createElement(CommandPalette, { ...props, open: false })) })
  await settle()
  assert.equal(document.activeElement?.id, "main")
})
