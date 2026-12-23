// The Knowledge page in a DOM: which reads it makes and when, the order of what it draws, and every state it can be
// in (reading, empty, filtered to nothing, failed with Retry, a session that cannot read facts, the feature off, no
// Space). Same environment as `board-states-dom.test.ts`.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import { createApi, type Space } from "./api.ts"

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/knowledge", width: 1440, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLIFrameElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver", "PopStateEvent", "CSS",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
for (const name of ["addEventListener", "removeEventListener", "dispatchEvent", "scrollTo"] as const) {
  const method = (window as unknown as Record<string, (...args: unknown[]) => unknown>)[name]
  Object.defineProperty(globalThis, name, { value: (...args: unknown[]) => method?.apply(window, args), configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// The groups on screen: a test says which. Without one every group counts as on screen (no layout).
type Watcher = { readonly see: (entries: readonly { readonly isIntersecting: boolean; readonly target: unknown }[]) => void; readonly targets: Set<HTMLElement> }
const watchers = new Set<Watcher>()
class FakeObserver {
  readonly #watcher: Watcher
  constructor(see: Watcher["see"]) { this.#watcher = { see, targets: new Set() }; watchers.add(this.#watcher) }
  observe(target: HTMLElement): void { this.#watcher.targets.add(target) }
  disconnect(): void { watchers.delete(this.#watcher) }
}
const lazy = (on: boolean) => { (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = on ? FakeObserver : undefined }
/** The group comes on screen. */
async function scrollTo(groupId: string): Promise<void> {
  await act(async () => {
    for (const watcher of [...watchers]) for (const target of watcher.targets) if (target.dataset["group"] === groupId) watcher.see([{ isIntersecting: true, target }])
  })
}

/** The tab is in view, or behind another one. */
function view(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true })
  document.dispatchEvent(new Event("visibilitychange"))
}

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let Knowledge: ComponentType<Props>
let FactInspector: ComponentType<Props>
let registry: typeof import("./x/registry.ts")
let resetNeeds: () => void = () => {}
let held: typeof import("./shell/held.ts")
let notices: typeof import("./shell/notice-store.ts")

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-knowledge-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ resetNeeds } = await server.ssrLoadModule("/src/shell/needs-store.ts") as typeof import("./shell/needs-store.ts"))
  held = await server.ssrLoadModule("/src/shell/held.ts") as typeof held
  registry = await server.ssrLoadModule("/src/x/registry.ts") as typeof registry
  notices = await server.ssrLoadModule("/src/shell/notice-store.ts") as typeof notices
  ;({ Knowledge } = await server.ssrLoadModule("/src/pages/Knowledge.tsx") as { Knowledge: ComponentType<Props> })
  ;({ FactInspector } = await server.ssrLoadModule("/src/pages/knowledge/FactInspector.tsx") as { FactInspector: ComponentType<Props> })
})
after(async () => {
  await server.close()
  await window.happyDOM.close()
})

let root: Root | undefined
let spaceSerial = 0
let SPACE: Space
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  history.replaceState(null, "", "/knowledge")
  sessionStorage.clear()
  localStorage.clear()
  resetNeeds()
  held.resetHeld()
  notices.dismissNotice()
  view("visible")
  watchers.clear()
  lazy(false)
  // A Space of its own per test: the page keeps the last map of a Space it has drawn.
  spaceSerial += 1
  SPACE = { id: `spc_${String(spaceSerial)}`, name: "Docs", is_default: true, access_role: "owner", created_at: "2026-11-01T00:00:00Z" }
})

function withLanguage(language: Language, node: ReactNode): ReactNode {
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  return createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, node)
}
const FEATURES = ["knowledge_map", "knowledge_topics"] as const
async function mount(api: unknown, more: Props = {}, language: Language = "en"): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  const props = { api, session: { role: "owner" }, space: SPACE, spaces: "ready", features: new Set<string>(FEATURES), ...more }
  await act(async () => { root?.render(withLanguage(language, createElement(Knowledge, props))) })
  return host
}
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 60; i += 1) {
    if (check()) return
    await act(async () => { await pause(50) })
  }
  assert.fail(`timed out waiting for ${what}`)
}
async function settle(): Promise<void> {
  await act(async () => { await pause(120) })
}
function button(host: ParentNode, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)
  assert.ok(found, `no button "${label}"`)
  return found as unknown as HTMLButtonElement
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => { target.click() })
}
/** A key as a person presses it: heard by the element that has the focus. */
async function press(key: string): Promise<void> {
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })) })
}
const cardOf = (host: HTMLElement, id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-row="${id}"]`) ?? assert.fail(`no card ${id}`)
const focusOn = async (target: HTMLElement): Promise<void> => { await act(async () => { target.focus() }) }
/** The held decision is sent now, as when the next one is made. */
const flush = async (): Promise<void> => { await act(async () => { await held.flushHeld() }) }
const inspectorOf = (host: HTMLElement): HTMLElement => host.querySelector<HTMLElement>('[data-testid="inspector"]') ?? assert.fail("no inspector")
const verbsIn = (host: HTMLElement): (string | null)[] => [...inspectorOf(host).querySelectorAll("button[data-verb]")].map((item) => item.getAttribute("data-verb"))
const verbButton = (host: HTMLElement, id: string): HTMLButtonElement => inspectorOf(host).querySelector<HTMLButtonElement>(`button[data-verb="${id}"]`) ?? assert.fail(`no verb ${id}`)
/** Compared as a fact, not as nodes: a report that prints a DOM tree takes minutes. */
const absent = (node: unknown): void => { assert.equal(node === null, true, "expected null") }
const text = (node: { readonly textContent: string | null } | null): string => node?.textContent ?? ""
const cardIds = (host: HTMLElement): string[] => [...host.querySelectorAll("[data-row]")].map((card) => card.getAttribute("data-row") ?? "")

/** The button of a picker of the filter bar. */
const pickerOf = (host: HTMLElement, label: string): HTMLElement =>
  [...host.querySelectorAll<HTMLElement>(".x-filterbar .x-picker button")].find((item) => text(item).includes(label)) ?? assert.fail(`no picker ${label}`)
const groupPicked = (host: HTMLElement): string => text(pickerOf(host, "Group").querySelector(".x-pick-value")).trim()
const stateOf = (card: Element | null | undefined): string => text(card?.querySelector(".x-state") ?? null).trim()

// ---- the backend ----

type Fact = { readonly id: string; readonly text: string; readonly kind: string; readonly status: "confirmed" | "candidate"; readonly topic: string; readonly quote?: string; readonly path?: string }
const fact = (id: string, topic: string, more: Partial<Fact> = {}): Fact => ({ id, text: `Fact ${id}`, kind: "fact", status: "confirmed", topic, path: "/product/pricing.md", ...more })
const TABLE = { id: "table:ent_t:0", type: "table", entry_id: "ent_t", version_id: "ver_t", path: "/product/plans.csv", rows: 3, columns: 2, column_names: ["Plan", "Price"], header_detected: true }

type Options = {
  readonly facts?: readonly Fact[]
  readonly topics?: readonly { readonly id: string; readonly label: string }[] | false
  readonly tables?: readonly (typeof TABLE)[]
  readonly pageSize?: number
  /** Answers per route (`GET /path`), a status and an error code. */
  readonly failing?: { [route: string]: readonly [number, string] }
  readonly review?: number
  /** Ids of memories a newer value replaced. */
  readonly replaced?: readonly string[]
  /** What `GET /v2/entries` lists; `state` is `indexed` when absent. */
  readonly files?: readonly { readonly id: string; readonly path: string; readonly state?: string }[]
  /** The list of entries never ends: what is read of it is a part. */
  readonly endless?: boolean
  /** Files that could not be read, and pairs of equal files; one and two when absent. */
  readonly attention?: { readonly failed: number; readonly duplicates: number }
  /** Entries the processing summary says are still being parsed. */
  readonly parsing?: number
  readonly entities?: readonly { readonly id: string; readonly name: string; readonly fact_count: number }[]
}

function backend(options: Options = {}) {
  const requests: string[] = []
  const failing = { ...options.failing }
  // What is decided here is what the next reads tell, as on the server.
  let facts: readonly Fact[] = options.facts ?? []
  const forgotten = new Map<string, Fact>()
  const attention = options.attention ?? { failed: 1, duplicates: 2 }
  const reviews: string[] = []
  const tables = options.tables ?? []
  const topics = options.topics === false ? undefined : options.topics ?? []
  const size = options.pageSize ?? 50
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  const item = (one: Fact, withFiles: boolean) => ({
    id: `fact:${one.id}`, type: "fact", memory_id: one.id, text: one.text, kind: one.kind, status: one.status, sources: { files: 1, independent: 1 }, dates: {},
    ...(one.quote === undefined ? {} : { quote: one.quote }), ...(withFiles && one.path !== undefined ? { files: [{ entry_id: "ent_p", path: one.path }] } : {}),
  })
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const route = `${(init?.method ?? "GET").toUpperCase()} ${url.pathname}`
    requests.push(`${route}${url.search}`)
    const fail = failing[route]
    if (fail !== undefined) return json({ error: { code: fail[1], message: "refused" } }, fail[0])
    const space = `/v2/spaces/${SPACE.id}`
    if (route === "GET /v2/whoami") return json({ tenant_id: "t", principal: { id: "prn_me" }, effective_capabilities: ["knowledge:read", "knowledge:write", "memory:confirm"] })
    if (route === `GET ${space}/knowledge`) {
      return json({
        space_id: SPACE.id, map_id: "map_1", coverage: { extraction: "on", sources: 4, extracted: 4, pending: 0, failed: 0, skipped: 0 },
        sources: { files: 4, independent: 4, kinds: {}, folders: [] }, facts: { count: facts.length }, tables: { count: tables.length, items: tables },
        attention: { failed: attention.failed, duplicate_groups: attention.duplicates, superseded: 0, not_extracted: 0 },
        ...(topics === undefined ? {} : { topics: { count: topics.length, items: topics.map((topic) => ({ ...topic, label_source: "owner", sources: 1, files: 1, facts: facts.filter((one) => one.topic === topic.id).length })) } }),
        truncated: false,
      })
    }
    if (route === `GET ${space}/processing`) return json({ space_id: SPACE.id, counts: { queued: 0, processing: options.parsing ?? 0, searchable: 1, ready: 2, failed: attention.failed }, stages: { queued: 0, extracting: 0, indexing: 0, enriching: 0 }, waiting_for_capacity: false, memory: { pending: 0, files: "distill" }, as_of: "2026-12-01T00:00:00Z" })
    if (route === `GET ${space}/knowledge/entities`) return json({ space_id: SPACE.id, data: options.entities ?? [] })
    if (route === `GET ${space}/knowledge/items`) {
      if (url.searchParams.get("type") === "table") return json({ data: tables })
      const topic = url.searchParams.get("topic")
      const q = (url.searchParams.get("q") ?? "").toLowerCase()
      const kind = url.searchParams.get("kind")
      const found = facts.filter((one) => (topic === null || one.topic === topic) && (q === "" || one.text.toLowerCase().includes(q)) && (kind === null || one.kind === kind))
      const from = Number(url.searchParams.get("cursor") ?? "0")
      const page = found.slice(from, from + size)
      return json({ data: page.map((one) => item(one, topic !== null)), ...(from + size < found.length ? { next_cursor: String(from + size) } : {}) })
    }
    const single = /^GET \/v2\/knowledge\/items\/(.+)$/u.exec(route)
    if (single !== null) {
      const id = decodeURIComponent(single[1] ?? "")
      if (id.startsWith("table:")) {
        const found = tables.find((one) => one.id === id) ?? { ...TABLE, id, sheet: "Second" }
        return json({ ...found, column_types: [{ name: "Plan", letter: "A", type: "text" }, { name: "Price", letter: "B", type: "number", currency: "USD" }] })
      }
      const found = facts.find((one) => `fact:${one.id}` === id)
      if (found === undefined) return json({ error: { code: "not_found", message: "no such item" } }, 404)
      return json({ ...item(found, true), evidence: [{ evidence_id: "ev_1", entry_id: "ent_p", version_id: "ver_p", path: found.path, quote: `Quote of ${found.id}`, stale: false }] })
    }
    const decided = /^POST \/v2\/memories\/([^/]+)\/(review|restore)$/u.exec(route)
    if (decided !== null) {
      const id = decided[1] ?? ""
      if (decided[2] === "restore") {
        const back = forgotten.get(id)
        if (back !== undefined) facts = [...facts, back]
        return json({ id })
      }
      const { decision } = JSON.parse(String(init?.body)) as { decision: string }
      reviews.push(`${id} ${decision}`)
      facts = decision === "reject" ? facts.filter((one) => one.id !== id) : facts.map((one) => (one.id === id ? { ...one, status: "confirmed" } : one))
      return json({ id, status: decision === "reject" ? "rejected" : "confirmed" })
    }
    const erased = /^DELETE \/v2\/memories\/([^/]+)$/u.exec(route)
    if (erased !== null) {
      const id = erased[1] ?? ""
      for (const one of facts) if (one.id === id) forgotten.set(id, one)
      facts = facts.filter((one) => one.id !== id)
      return json({ id, restorable: true })
    }
    if (route === "GET /v2/entries/ent_t/content") return json({ table: { columns: ["Plan", "Price"], rows: [["Free", "0"], ["Pro", "29"], ["Team", "99"]], row_count: 3 } })
    if (route === "GET /v2/entries") {
      if (url.searchParams.get("space_id") === null) return json({ data: [] })
      return json({ data: (options.files ?? []).map((file) => ({ id: file.id, space_id: SPACE.id, title: file.path, created_at: "2026-11-17T08:00:00Z", updated_at: "2026-11-17T08:00:00Z", file: { path: file.path, size: 10, media_type: "text/markdown" }, knowledge: { state: file.state ?? "indexed" } })), ...(options.endless === true ? { next_cursor: "more" } : {}) })
    }
    if (route === "GET /v2/memories") {
      const entry = url.searchParams.get("entry_id")
      if (entry !== null) return json({ data: facts.filter((one) => one.topic === entry).map((one) => ({ id: one.id, space_id: SPACE.id, text: one.text, kind: one.kind, status: one.status, created_at: "2026-11-17T08:00:00Z", ...(options.replaced?.includes(one.id) === true ? { replaced_by: "mem_newer" } : {}) })) })
      return json({ data: Array.from({ length: options.review ?? 0 }, (_, index) => ({ id: `mem_r${String(index)}`, space_id: SPACE.id, text: "To review", kind: "fact", status: "candidate", created_at: "2026-11-17T08:00:00Z" })) })
    }
    return json({ error: { code: "not_found", message: route } }, 404)
  }
  const reads = (path: string, search = ""): string[] => requests.filter((request) => request.startsWith(`GET ${path}`) && request.includes(search))
  const factReads = (search = ""): string[] => reads(`/v2/spaces/${SPACE.id}/knowledge/items?type=fact`, search)
  return { api: createApi("https://api.test", fetchImpl), requests, failing, reads, factReads, reviews }
}

const TOPICS = [{ id: "kt_a", label: "Pricing" }, { id: "kt_b", label: "Launch" }, { id: "kt_c", label: "Support" }]

// ---- reads and order ----

test("grouped by topic by default: heads in the map's order, cards in the order read, tables last", async () => {
  const { api, factReads } = backend({ topics: TOPICS, tables: [TABLE], facts: [fact("m1", "kt_a"), fact("m2", "kt_b"), fact("m3", "kt_a"), fact("m4", "kt_c")] })
  const host = await mount(api)
  await until("cards", () => cardIds(host).length === 5)
  assert.deepEqual([...host.querySelectorAll(".x-kn-group-head h2")].map(text), ["Pricing", "Launch", "Support", "Tables"])
  // DOM order is reading order.
  assert.deepEqual(cardIds(host), ["fact:m1", "fact:m3", "fact:m2", "fact:m4", "table:ent_t:0"])
  // One list read per topic, none without a topic; the tables come with the map.
  assert.equal(factReads().length, 3)
  assert.ok(factReads().every((request) => request.includes("topic=kt_")))
  // Counts of the heads are the map's.
  assert.deepEqual([...host.querySelectorAll(".x-kn-group-head .x-kn-count")].map(text), ["2", "1", "1", "1"])
  // One tab stop for the wall.
  assert.equal(host.querySelectorAll('[data-row][tabindex="0"]').length, 1)
  // The group picker says Topic and the address carries no default.
  assert.equal(groupPicked(host), "Topic")
  assert.equal(location.search, "")
})

test("a group is read when it comes on screen, not before", async () => {
  lazy(true)
  const { api, factReads } = backend({ topics: TOPICS, facts: [fact("m1", "kt_a"), fact("m2", "kt_b"), fact("m4", "kt_c")] })
  const host = await mount(api)
  await until("first group", () => cardIds(host).length === 1)
  await settle()
  assert.deepEqual(factReads().map((request) => new URLSearchParams(request.split("?")[1]).get("topic")), ["kt_a"])
  // The other heads hold their place.
  assert.equal(host.querySelectorAll(".x-kn-group-head h2").length, 3)
  await scrollTo("topic:kt_c")
  await until("third group", () => cardIds(host).includes("fact:m4"))
  assert.deepEqual(factReads().map((request) => new URLSearchParams(request.split("?")[1]).get("topic")), ["kt_a", "kt_c"])
  // Seen twice is read once.
  await scrollTo("topic:kt_c")
  await settle()
  assert.equal(factReads().length, 2)
})

test("without topics the wall is one list, newest first, and neither Topic nor Map is offered", async () => {
  const { api, factReads } = backend({ topics: false, facts: [fact("m1", "x"), fact("m2", "x")] })
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("cards", () => cardIds(host).length === 2)
  assert.equal(factReads().length, 1)
  assert.match(factReads()[0] ?? "", /sort=recent/u)
  assert.doesNotMatch(factReads()[0] ?? "", /topic=/u)
  absent(host.querySelector(".x-kn-group-head"))
  assert.equal(groupPicked(host), "None")
  assert.deepEqual([...host.querySelectorAll(".x-seg button")].map((item) => text(item).trim()), ["Cards", "Table"])
  await click(pickerOf(host, "Group"))
  assert.deepEqual([...document.querySelectorAll('[role="menuitemradio"]')].map((item) => text(item).trim()), ["Source file", "None"])
})

test("a page of 50 facts is one list read; the next page is read only by Load more", async () => {
  const many = Array.from({ length: 120 }, (_, index) => fact(`m${String(index)}`, "x"))
  const { api, factReads } = backend({ topics: false, facts: many })
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("first page", () => cardIds(host).length === 50)
  await settle()
  assert.equal(factReads().length, 1)
  assert.equal(text(host.querySelector('[data-testid="loaded"]')), "50 loaded")
  await click(button(host, "Load more"))
  await until("second page", () => cardIds(host).length === 100)
  assert.equal(factReads().length, 2)
  assert.match(factReads()[1] ?? "", /cursor=50/u)
  await click(button(host, "Load more"))
  await until("last page", () => cardIds(host).length === 120)
  // Read to its end: no count and no button remain.
  absent(host.querySelector('[data-testid="loaded"]'))
  assert.equal([...host.querySelectorAll("button")].some((item) => text(item).trim() === "Load more"), false)
  assert.deepEqual(cardIds(host).slice(0, 3), ["fact:m0", "fact:m1", "fact:m2"])
})

test("grouped by source file: the files are listed once and a file's memories are read when its group is on screen", async () => {
  lazy(true)
  history.replaceState(null, "", "/knowledge?group=source")
  const { api, reads, factReads } = backend({
    topics: TOPICS, files: [{ id: "ent_1", path: "/a.md" }, { id: "ent_2", path: "/b.md" }, { id: "ent_3", path: "/c.md" }],
    facts: [fact("m1", "ent_1", { kind: "decision" }), fact("m2", "ent_2"), fact("m3", "ent_3")],
  })
  const host = await mount(api)
  await until("first file", () => cardIds(host).length === 1)
  await settle()
  const memoryReads = () => reads("/v2/memories?entry_id=").map((request) => new URLSearchParams(request.split("?")[1]).get("entry_id"))
  assert.deepEqual(memoryReads(), ["ent_1"])
  assert.equal(factReads().length, 0)
  // Once for the groups and once for the count of items above them, never once per file.
  assert.equal(reads(`/v2/entries?space_id=${SPACE.id}`).length, 2)
  // Heads are paths; the count is said only for a group read to its end.
  assert.deepEqual([...host.querySelectorAll(".x-kn-group-head h2")].map(text), ["a.md", "b.md", "c.md"])
  assert.deepEqual([...host.querySelectorAll(".x-kn-group-head")].map((head) => text(head.querySelector(".x-kn-count"))), ["1", "", ""])
  await scrollTo("source:ent_3")
  await until("third file", () => cardIds(host).includes("fact:m3"))
  assert.deepEqual(memoryReads(), ["ent_1", "ent_3"])
  // The card does not repeat the path of its head.
  absent(host.querySelector(".x-kn-card .x-stamp"))
})

test("a fact of a file that a newer value replaced says replaced instead of to review", async () => {
  history.replaceState(null, "", "/knowledge?group=source")
  const { api } = backend({
    topics: TOPICS, files: [{ id: "ent_1", path: "/a.md" }], replaced: ["m2"],
    facts: [fact("m1", "ent_1", { status: "candidate" }), fact("m2", "ent_1", { status: "candidate" })],
  })
  const host = await mount(api)
  await until("cards", () => cardIds(host).length === 2)
  assert.deepEqual([...host.querySelectorAll(".x-kn-card")].map(stateOf), ["To review", "Replaced"])
})

test("facts in no topic are a last group of facts, without those the topics hold", async () => {
  const { api, factReads } = backend({ topics: TOPICS, tables: [TABLE], facts: [fact("m1", "kt_a"), fact("m2", "none"), fact("m3", "kt_b"), fact("m4", "none")] })
  const host = await mount(api)
  await until("groups", () => cardIds(host).length === 5)
  assert.deepEqual([...host.querySelectorAll(".x-kn-group-head h2")].map(text), ["Pricing", "Launch", "In no topic", "Tables"])
  assert.deepEqual(cardIds(host), ["fact:m1", "fact:m3", "fact:m2", "fact:m4", TABLE.id])
  assert.equal(text(host.querySelector('[data-group="facts"] .x-kn-count')), "2")
  // One read of the whole list beside the topics' own.
  assert.equal(factReads().filter((request) => !request.includes("topic=")).length, 1)
})

test("a Space whose facts are all in topics has no such group and reads no whole list", async () => {
  const { api, factReads } = backend({ topics: TOPICS, facts: [fact("m1", "kt_a"), fact("m2", "kt_b")] })
  const host = await mount(api)
  await until("groups", () => cardIds(host).length === 2)
  await settle()
  absent(host.querySelector('[data-group="facts"]'))
  assert.equal(factReads().filter((request) => !request.includes("topic=")).length, 0)
})

// ---- cards ----

test("a card shows its kind, its sentence with the figure bold, a quote that differs, its path and whether it is to review", async () => {
  const { api } = backend({
    topics: [TOPICS[0] ?? assert.fail()],
    facts: [
      fact("m1", "kt_a", { text: "The Pro plan costs 29 USD per seat.", kind: "decision", quote: "The Pro plan costs 29 USD per seat." }),
      fact("m2", "kt_a", { text: "Version 3 ships in February.", status: "candidate", quote: "General availability moves to February." }),
      fact("m3", "kt_a", { kind: "not_a_kind" }),
    ],
  })
  const host = await mount(api)
  await until("cards", () => cardIds(host).length === 3)
  const [first, second, third] = [...host.querySelectorAll(".x-kn-card")]
  // The tag is the kind's label, never a made-up one: a kind the interface has no word for keeps the service's name.
  assert.equal(text(first?.querySelector(".x-kn-tag") ?? null), "Decision")
  assert.equal(text(third?.querySelector(".x-kn-tag") ?? null), "Not a kind")
  assert.equal(text(first?.querySelector(".x-kn-card-link b") ?? null), "29 USD")
  absent(first?.querySelector(".x-kn-card-quote"))
  assert.equal(text(second?.querySelector(".x-kn-card-quote") ?? null), "General availability moves to February.")
  assert.equal(text(first?.querySelector(".x-stamp") ?? null), "product/pricing.md")
  absent(first?.querySelector(".x-state"))
  assert.equal(stateOf(second), "To review")
  // The card opens the fact by its memory id, keeping the Space of the address.
  assert.equal(first?.querySelector(".x-kn-card-link")?.getAttribute("href"), "/knowledge?open=fact:m1")
})

test("To review links to the Memory page's candidates with the count of this Space", async () => {
  const { api } = backend({ topics: false, facts: [fact("m1", "x")], review: 3 })
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("count", () => /To review\s*3/u.test(text(host.querySelector('a.x-chip[data-tone="info"]'))))
  const link = host.querySelector('a.x-chip[data-tone="info"]')
  const url = new URL(link?.getAttribute("href") ?? "", "https://console.test")
  assert.equal(url.pathname, "/memory")
  assert.equal(url.searchParams.get("status"), "candidate")
  assert.equal(url.searchParams.get("space"), SPACE.id)
})

test("the pipeline line counts items, parsed ones, facts and tables, and each thing Files has to say is a link to those files", async () => {
  // The items are those the Files page lists: the system files are not among them, whatever the summary counts.
  const files = [
    { id: "ent_1", path: "/a.md" }, { id: "ent_2", path: "/b.md" }, { id: "ent_3", path: "/notes/c.md" }, { id: "ent_4", path: "/scan.pdf", state: "failed" },
    { id: "ent_s1", path: "/.mirabase/tasks/2026-12/task_1.md" }, { id: "ent_s2", path: "/.mirabase/tasks/2026-12/task_2.md", state: "failed" },
  ]
  const { api } = backend({ topics: false, tables: [TABLE], facts: [fact("m1", "x"), fact("m2", "x")], files })
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("line", () => /3\s*parsed/u.test(text(host.querySelector(".x-kn-pipe"))))
  assert.deepEqual([...host.querySelectorAll(".x-kn-pipe-step b")].map(text), ["4", "3", "2", "1"])
  assert.match(text(host.querySelector(".x-kn-pipe-step")), /items/u)
  const links = [...host.querySelectorAll<HTMLElement>(".x-kn-pipe a")]
  assert.deepEqual(links.map((link) => [text(link), link.getAttribute("href"), link.querySelector(".x-kn-dot")?.getAttribute("data-tone")]), [
    ["1 failed file", `/files?space=${SPACE.id}&state=failed`, "bad"],
    // Two copies of a file are no error.
    ["2 duplicate files", `/files?space=${SPACE.id}&state=duplicate`, null],
  ])
})

test("with duplicates alone the line speaks of no failure", async () => {
  const { api } = backend({ topics: false, facts: [fact("m1", "x")], attention: { failed: 0, duplicates: 1 } })
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("line", () => host.querySelector(".x-kn-pipe a") !== null)
  assert.deepEqual([...host.querySelectorAll(".x-kn-pipe a")].map((link) => [text(link), new URL(link.getAttribute("href") ?? "", "https://console.test").searchParams.get("state")]), [["1 duplicate file", "duplicate"]])
  absent(host.querySelector('.x-kn-pipe [data-tone="bad"]'))
})

test("the filter is written to the address in place and narrows the read", async () => {
  const { api, factReads } = backend({ topics: false, facts: [fact("m1", "x", { text: "Price is 29" }), fact("m2", "x", { text: "Dana owns it" })] })
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("cards", () => cardIds(host).length === 2)
  const before = history.length
  const field = host.querySelector('input[type="search"]') as unknown as HTMLInputElement
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set
    setter?.call(field, "price")
    field.dispatchEvent(new Event("input", { bubbles: true }) as unknown as Parameters<typeof field.dispatchEvent>[0])
  })
  await until("narrowed", () => cardIds(host).length === 1)
  assert.equal(new URLSearchParams(location.search).get("q"), "price")
  assert.equal(history.length, before)
  assert.match(factReads().at(-1) ?? "", /q=price/u)
  await click(button(host, "With figures"))
  assert.equal(new URLSearchParams(location.search).get("figures"), "true")
  await until("figures read", () => /figures=true/u.test(factReads().at(-1) ?? ""))
})

// ---- inspectors ----

test("an opened fact costs one evidence read and offers the decision of a fact to review", async () => {
  history.replaceState(null, "", "/knowledge?open=fact:m2")
  const { api, reads } = backend({ topics: false, facts: [fact("m1", "x"), fact("m2", "x", { status: "candidate", text: "Refunds take 30 days." })] })
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("inspector", () => /Quote of m2/u.test(text(host.querySelector('[data-testid="inspector"]'))))
  const inspector = host.querySelector('[data-testid="inspector"]') as unknown as HTMLElement
  await until("verbs", () => inspector.querySelector('button[data-verb="confirm"]') !== null)
  await settle()
  assert.equal(reads("/v2/knowledge/items/").length, 1)
  assert.match(reads("/v2/knowledge/items/")[0] ?? "", /fact%3Am2\?view=evidence/u)
  assert.equal(text(inspector.querySelector(".x-kn-fact-text")), "Refunds take 30 days.")
  assert.equal(text(inspector.querySelector(".x-kn-fact-text b")), "30")
  assert.deepEqual(verbsIn(host), ["confirm", "reject", "correct"])
  assert.match(text(inspector), /product\/pricing\.md/u)
  assert.ok([...inspector.querySelectorAll("a")].some((link) => text(link) === "Open file"))
  // The open card is marked on the wall.
  assert.equal(host.querySelector('[data-row="fact:m2"]')?.getAttribute("aria-current"), "true")
  absent(host.querySelector('[data-row="fact:m1"]')?.getAttribute("aria-current"))
})

test("a fact that no longer exists says so, without a Retry", async () => {
  history.replaceState(null, "", "/knowledge?open=fact:gone")
  const { api } = backend({ topics: false, facts: [fact("m1", "x")] })
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("gone", () => /no longer exists/u.test(text(host.querySelector('[data-testid="inspector"]'))))
  assert.equal([...host.querySelectorAll('[data-testid="inspector"] button')].some((item) => text(item).trim() === "Retry"), false)
})

test("a table shows the rows of its first sheet; a refused content read draws no rows and no error", async () => {
  history.replaceState(null, "", "/knowledge?open=table:ent_t:0")
  const first = backend({ topics: false, tables: [TABLE] })
  const host = await mount(first.api, { features: new Set(["knowledge_map"]) })
  await until("rows", () => host.querySelectorAll(".x-kn-rows tbody tr").length === 3)
  assert.deepEqual([...host.querySelectorAll(".x-kn-rows th")].map(text), ["Plan", "Price"])
  // Every row is drawn: no "n of m" is said.
  assert.doesNotMatch(text(host.querySelector('[data-testid="inspector"]')), /of 3 rows/u)
  assert.equal(first.reads("/v2/entries/ent_t/content").length, 1)
  assert.match(first.reads("/v2/entries/ent_t/content")[0] ?? "", /view=table/u)
  assert.deepEqual([...host.querySelectorAll(".x-kn-columns li")].map((item) => text(item)), ["Plantext", "Pricenumber · USD"])

  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const refused = backend({ topics: false, tables: [TABLE], failing: { "GET /v2/entries/ent_t/content": [403, "forbidden"] } })
  const again = await mount(refused.api, { features: new Set(["knowledge_map"]) })
  await until("columns", () => again.querySelectorAll(".x-kn-columns li").length === 2)
  await settle()
  absent(again.querySelector(".x-kn-rows"))
  absent(again.querySelector('[data-testid="inspector"] [role="alert"]'))
  assert.doesNotMatch(text(again.querySelector('[data-testid="inspector"]')), /not shown/u)
})

test("another sheet has no row read: its columns are listed and the page says the rows are not shown", async () => {
  history.replaceState(null, "", "/knowledge?open=table:ent_t:1")
  const { api, reads } = backend({ topics: false, tables: [TABLE] })
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("columns", () => host.querySelectorAll(".x-kn-columns li").length === 2)
  await settle()
  assert.equal(reads("/v2/entries/ent_t/content").length, 0)
  assert.match(text(host.querySelector('[data-testid="inspector"]')), /rows of this table are not shown/u)
})

test("Build request draws the request for the table and changes it with the form", async () => {
  history.replaceState(null, "", "/knowledge?open=table:ent_t:0&do=buildRequest")
  const { api } = backend({ topics: false, tables: [TABLE] })
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("form", () => host.querySelector(".x-kn-request") !== null)
  const code = () => text(host.querySelector(".x-kn-code"))
  assert.match(code(), new RegExp(`/v2/spaces/${SPACE.id}/knowledge/tables/ent_t/aggregate`, "u"))
  // The numeric column is offered first for a sum.
  assert.match(code(), /"op":"sum","column":"Price"/u)
  assert.doesNotMatch(code(), /mb_live|Bearer [a-z0-9]/u)
  const op = host.querySelector(".x-kn-request select") as unknown as HTMLSelectElement
  await act(async () => { op.value = "count"; op.dispatchEvent(new Event("change", { bubbles: true }) as unknown as Parameters<typeof op.dispatchEvent>[0]) })
  assert.match(code(), /"op":"count"\}/u)
  await click(button(host, "Close"))
  assert.equal(new URLSearchParams(location.search).get("do"), null)
  assert.equal(new URLSearchParams(location.search).get("open"), "table:ent_t:0")
})

// ---- decisions ----

const REVIEW = { topics: false, facts: [fact("m1", "x", { status: "candidate" }), fact("m2", "x", { status: "candidate" }), fact("m3", "x")] } as const
const ONE_LIST = { features: new Set(["knowledge_map"]) }

test("Reject sends a reject and Confirm a confirm, from the inspector's buttons and by key; Correct sends no review", async () => {
  for (const [id, key] of [["confirm", "y"], ["reject", "n"], ["correct", "e"]] as const) {
    for (const way of ["button", "key on the card", "key on the open fact"] as const) {
      if (root !== undefined) act(() => { root?.unmount() })
      document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
      held.resetHeld()
      history.replaceState(null, "", way === "key on the card" ? "/knowledge" : "/knowledge?open=fact:m1")
      const { api, reviews } = backend(REVIEW)
      const host = await mount(api, ONE_LIST)
      await until("cards", () => cardIds(host).length === 3)
      if (way !== "key on the card") await until("verbs", () => host.querySelector(`[data-testid="inspector"] button[data-verb="${id}"]`) !== null)
      if (way === "button") await click(verbButton(host, id))
      else {
        await focusOn(way === "key on the card" ? cardOf(host, "fact:m1") : inspectorOf(host))
        // The verbs' code is read on first use.
        if (way === "key on the card") await settle()
        await press(key)
      }
      await settle()
      assert.deepEqual(reviews, [], "nothing is sent while it can be undone")
      await flush()
      assert.deepEqual(reviews, id === "correct" ? [] : [`m1 ${id}`], `${id} by ${way}`)
      if (id === "correct") assert.equal(`${location.pathname}?do=${String(new URLSearchParams(location.search).get("do"))}`, "/memory?do=correct")
    }
  }
})

test("a letter does nothing until a card has the focus, and never acts on the open fact from a card", async () => {
  history.replaceState(null, "", "/knowledge?open=fact:m1")
  const { api, reviews } = backend(REVIEW)
  const host = await mount(api, ONE_LIST)
  await until("verbs", () => verbsIn(host).includes("reject"))
  // m3 is in effect: it has no Reject, and the key is not passed on to the open m1.
  await focusOn(cardOf(host, "fact:m3"))
  await settle()
  await press("n")
  await flush()
  assert.deepEqual(reviews, [])
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  history.replaceState(null, "", "/knowledge")
  const again = await mount(api, ONE_LIST)
  await until("cards", () => cardIds(again).length === 3)
  await settle()
  await press("n")
  await flush()
  assert.deepEqual(reviews, [])
})

test("the palette is offered the verbs of a card only once the person moved to it, and none of it once decided", async () => {
  const { api } = backend(REVIEW)
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  let offered: readonly string[] = []
  const Probe = () => { const set = registry.useOfferedVerbs(); offered = set === undefined ? [] : set.items.map((item) => `${item.id} ${set.menu.map((verb) => verb.id).join(",")}`); return null }
  const page = createElement(Knowledge, { api, session: { role: "owner" }, space: SPACE, spaces: "ready", ...ONE_LIST })
  await act(async () => { root?.render(withLanguage("en", createElement("div", null, page, createElement(Probe)))) })
  await until("cards", () => cardIds(host).length === 3)
  await settle()
  assert.deepEqual(offered, [])
  await focusOn(cardOf(host, "fact:m1"))
  await settle()
  assert.deepEqual(offered, ["fact:m1 confirm,reject,correct"])
  await press("n")
  assert.deepEqual(offered, [])
})

test("beside another page's list, a letter on a row of that list never decides the open fact", async () => {
  history.replaceState(null, "", "/files?open=fact:m1")
  const { api, reviews } = backend(REVIEW)
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  const inspector = createElement(FactInspector, { api, session: { role: "owner" }, space: SPACE, spaces: "ready", features: ONE_LIST.features, id: "m1" })
  await act(async () => { root?.render(withLanguage("en", createElement("div", null, createElement("div", { "data-keys": "list", tabIndex: 0, id: "row" }), inspector))) })
  await until("verbs", () => verbsIn(host).length === 3)
  await focusOn(document.getElementById("row") as unknown as HTMLElement)
  await press("n")
  await flush()
  assert.deepEqual(reviews, [])
  await focusOn(inspectorOf(host))
  await press("n")
  await flush()
  assert.deepEqual(reviews, ["m1 reject"])
})

test("a decided card says what was decided with an Undo; undone, it is to review again and nothing was sent", async () => {
  const { api, reviews } = backend(REVIEW)
  const host = await mount(api, ONE_LIST)
  await until("cards", () => cardIds(host).length === 3)
  await focusOn(cardOf(host, "fact:m1"))
  await settle()
  await press("n")
  assert.match(text(cardOf(host, "fact:m1").querySelector(".x-kn-decided")), /Rejected/u)
  // A second key on the same card adds no second decision.
  await press("y")
  assert.match(text(cardOf(host, "fact:m1").querySelector(".x-kn-decided")), /Rejected/u)
  await click(button(cardOf(host, "fact:m1"), "Undo"))
  assert.equal(stateOf(cardOf(host, "fact:m1")), "To review")
  await flush()
  assert.deepEqual(reviews, [])
})

test("once a decision was sent the wall and the map are read again, once, and the counts follow", async () => {
  const { api, reads, factReads, reviews } = backend(REVIEW)
  const host = await mount(api, ONE_LIST)
  await until("cards", () => cardIds(host).length === 3)
  await focusOn(cardOf(host, "fact:m1"))
  await settle()
  const mapReads = () => reads(`/v2/spaces/${SPACE.id}/knowledge`).filter((read) => /\/knowledge(\?|$)/u.test(read)).length
  const before = [factReads().length, mapReads()]
  await press("n")
  await focusOn(cardOf(host, "fact:m2"))
  await press("y")
  await flush()
  await until("the wall", () => cardIds(host).length === 2)
  await settle()
  assert.deepEqual([...reviews].sort(), ["m1 reject", "m2 confirm"])
  assert.deepEqual([factReads().length, mapReads()], before.map((count) => count + 1))
  assert.equal(stateOf(cardOf(host, "fact:m2")), "")
  assert.equal([...host.querySelectorAll(".x-kn-pipe-step b")].map(text)[2], "2")
})

test("an open fact offers no other decision once one is made, and its verbs come back when the call fails", async () => {
  history.replaceState(null, "", "/knowledge?open=fact:m1")
  const { api, failing } = backend({ ...REVIEW, failing: {} })
  const host = await mount(api, ONE_LIST)
  await until("verbs", () => verbsIn(host).length === 3)
  failing["POST /v2/memories/m1/review"] = [503, "unavailable"]
  await click(verbButton(host, "reject"))
  assert.deepEqual(verbsIn(host), [])
  // The foot goes with its last verb.
  assert.equal(inspectorOf(host).querySelector(".x-inspector-foot")?.childNodes.length, 0)
  assert.match(text(inspectorOf(host).querySelector(".x-kn-decided")), /Rejected/u)
  await flush()
  await until("verbs again", () => verbsIn(host).length === 3)
  assert.equal(stateOf(inspectorOf(host)), "To review")
})

test("a rejected fact stays readable in its inspector, and Next goes on from where it was", async () => {
  history.replaceState(null, "", "/knowledge?open=fact:m1")
  const { api } = backend(REVIEW)
  const host = await mount(api, ONE_LIST)
  await until("verbs", () => verbsIn(host).length === 3)
  await click(verbButton(host, "reject"))
  await flush()
  await until("the wall", () => cardIds(host).length === 2)
  await settle()
  assert.equal(text(inspectorOf(host).querySelector(".x-kn-fact-text")), "Fact m1")
  assert.match(text(inspectorOf(host).querySelector(".x-kn-fact-state")), /Rejected/u)
  assert.doesNotMatch(text(inspectorOf(host)), /no longer exists/u)
  await click(inspectorOf(host).querySelector<HTMLElement>('button[aria-label="Next"]') ?? assert.fail())
  assert.equal(new URLSearchParams(location.search).get("open"), "fact:m2")
})

test("Forget asks first, forgets the fact in effect, closes it and takes it off the wall; Undo brings it back", async () => {
  history.replaceState(null, "", "/knowledge?open=fact:m3")
  const { api, requests } = backend(REVIEW)
  const host = await mount(api, ONE_LIST)
  await until("verbs", () => verbsIn(host).length === 2)
  assert.deepEqual(verbsIn(host), ["correct", "forget"])
  const deletes = () => requests.filter((request) => request.startsWith("DELETE "))
  await click(verbButton(host, "forget"))
  assert.deepEqual(deletes(), [])
  // The answer counts a moment after the question opened: a double click is no answer.
  await act(async () => { await pause(450) })
  await click(button(inspectorOf(host), "Forget"))
  await until("the wall", () => cardIds(host).length === 2)
  assert.deepEqual(deletes(), ["DELETE /v2/memories/m3"])
  absent(host.querySelector('[data-testid="inspector"]'))
  await act(async () => { notices.undoNotice() })
  await until("the fact", () => cardIds(host).length === 3)
})

test("Delete on a card asks above the wall and names the fact; Escape gives the focus back to the card", async () => {
  const { api, requests } = backend(REVIEW)
  const host = await mount(api, ONE_LIST)
  await until("cards", () => cardIds(host).length === 3)
  await focusOn(cardOf(host, "fact:m3"))
  await settle()
  await press("Delete")
  assert.match(text(host.querySelector(".x-selectionbar")), /Forget this memory\?.*“Fact m3”/u)
  assert.equal(text(document.activeElement as unknown as HTMLElement).trim(), "Cancel")
  await press("Escape")
  absent(host.querySelector(".x-selectionbar"))
  assert.equal(document.activeElement?.getAttribute("data-row"), "fact:m3")
  assert.deepEqual(requests.filter((request) => request.startsWith("DELETE ")), [])
})

test("an open question is about the fact it was asked on: Next takes it back", async () => {
  history.replaceState(null, "", "/knowledge?open=fact:m1")
  const { api, requests } = backend({ topics: false, facts: [fact("m1", "x"), fact("m2", "x")] })
  const host = await mount(api, ONE_LIST)
  for (const way of ["button", "key"] as const) {
    await until("verbs", () => verbsIn(host).includes("forget"))
    if (way === "button") await click(verbButton(host, "forget"))
    else { await focusOn(inspectorOf(host)); await press("Delete") }
    assert.ok([...inspectorOf(host).querySelectorAll("button")].some((item) => text(item).trim() === "Cancel"), way)
    await click(inspectorOf(host).querySelector<HTMLElement>(`button[aria-label="${way === "button" ? "Next" : "Previous"}"]`) ?? assert.fail())
    await until("the next fact", () => new RegExp(`Fact ${way === "button" ? "m2" : "m1"}`, "u").test(text(inspectorOf(host).querySelector(".x-kn-fact-text"))))
    assert.equal([...inspectorOf(host).querySelectorAll("button")].some((item) => text(item).trim() === "Cancel"), false, way)
  }
  assert.deepEqual(requests.filter((request) => request.startsWith("DELETE ")), [])
})

test("a viewer of the Space is offered no decision, by button or key", async () => {
  SPACE = { ...SPACE, access_role: "viewer" }
  history.replaceState(null, "", "/knowledge?open=fact:m1")
  const { api, reviews } = backend(REVIEW)
  const host = await mount(api, ONE_LIST)
  await until("the fact", () => /Quote of m1/u.test(text(inspectorOf(host))))
  await settle()
  assert.deepEqual(verbsIn(host), [])
  await focusOn(inspectorOf(host))
  await press("n")
  await flush()
  assert.deepEqual(reviews, [])
})

// ---- places ----

test("a topic of the address that is gone is dropped in place, also on the map, which stays reachable", async () => {
  for (const address of ["/knowledge?topic=kt_old", "/knowledge?view=map&topic=kt_old"]) {
    if (root !== undefined) act(() => { root?.unmount() })
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
    history.replaceState(null, "", address)
    const { api } = backend({ topics: TOPICS, facts: [fact("m1", "kt_a")] })
    const before = history.length
    const host = await mount(api)
    await until("the address", () => !location.search.includes("topic="))
    assert.equal(history.length, before)
    assert.equal(new URLSearchParams(location.search).get("view"), address.includes("map") ? "map" : null)
    // The foot names keys only where there is a card to move to.
    assert.equal(host.querySelector(".x-hints") === null, address.includes("map"))
    if (!address.includes("map")) await until("cards", () => cardIds(host).length === 1)
  }
})

test("the source of a card is no tab stop of its own", async () => {
  const { api } = backend({ topics: TOPICS, facts: [fact("m1", "kt_a"), fact("m2", "kt_b")] })
  const host = await mount(api)
  await until("cards", () => cardIds(host).length === 2)
  assert.equal(host.querySelectorAll(".x-kn-card .x-stamp").length, 2)
  assert.deepEqual([...host.querySelectorAll<HTMLElement>(".x-kn-card a")].filter((link) => link.getAttribute("tabindex") !== "-1").map(text), [])
})

test("the inspector stands beside the pipeline, the filters and the wall, right under the page's bar", async () => {
  history.replaceState(null, "", "/knowledge?open=fact:m1")
  const { api } = backend(REVIEW)
  const host = await mount(api, ONE_LIST)
  await until("inspector", () => host.querySelector('[data-testid="inspector"]') !== null)
  assert.equal(inspectorOf(host).parentElement?.className, "x-split")
  assert.equal(host.querySelector(".x-split")?.previousElementSibling?.classList.contains("x-pagebar"), true)
  for (const part of [".x-kn-pipe", ".x-filterbar", ".x-kn-wall"]) assert.ok(host.querySelector(`.x-split-main ${part}`), part)
})

test("a table whose contents are not found shows neither rows nor a note about them", async () => {
  history.replaceState(null, "", "/knowledge?open=table:ent_t:0")
  const { path: _path, ...pathless } = TABLE
  const { api, failing } = backend({ topics: false, tables: [pathless as typeof TABLE], failing: {} })
  failing["GET /v2/entries/ent_t/content"] = [404, "not_found"]
  const host = await mount(api, ONE_LIST)
  await until("columns", () => host.querySelectorAll(".x-kn-columns li").length === 2)
  await settle()
  absent(host.querySelector(".x-kn-rows"))
  absent(inspectorOf(host).querySelector('[role="alert"]'))
  assert.doesNotMatch(text(inspectorOf(host)), /not shown/u)
})

test("a further page that fails says why beside Load more and is read by the next click", async () => {
  const { api, failing } = backend({ topics: false, pageSize: 2, failing: {}, facts: [fact("m1", "x"), fact("m2", "x"), fact("m3", "x")] })
  const host = await mount(api, ONE_LIST)
  await until("first page", () => cardIds(host).length === 2)
  const route = `GET /v2/spaces/${SPACE.id}/knowledge/items`
  failing[route] = [503, "unavailable"]
  await click(button(host, "Load more"))
  await until("why", () => host.querySelector(".x-kn-foot .x-list-error") !== null)
  assert.equal(cardIds(host).length, 2)
  delete failing[route]
  await click(button(host, "Load more"))
  await until("second page", () => cardIds(host).length === 3)
  absent(host.querySelector(".x-list-error"))
})

test("the count of a filtered topic is not written as exact while more of it can be read", async () => {
  history.replaceState(null, "", "/knowledge?figures=true")
  const { api } = backend({ topics: TOPICS, pageSize: 2, facts: [fact("m1", "kt_a"), fact("m2", "kt_a"), fact("m3", "kt_a")] })
  const host = await mount(api)
  await until("first page", () => cardIds(host).length === 2)
  assert.equal(text(host.querySelector('[data-group="topic:kt_a"] .x-kn-count')), "2+")
  await click(button(host, "Load more"))
  await until("read to its end", () => cardIds(host).length === 3)
  assert.equal(text(host.querySelector('[data-group="topic:kt_a"] .x-kn-count')), "3")
})

test("without topics the wall has the whole width: the rule for one column wins over the one for two", () => {
  const css = readFileSync(new URL("./pages/knowledge/knowledge.css", import.meta.url), "utf8")
  const two = /^(\S.*?) \{ display: grid;.*grid-template-columns: 196px/mu.exec(css)?.[1]
  assert.ok(two, "the rule for topics beside the wall")
  // As specific as the rule it overrides, and after it.
  assert.ok(css.indexOf(`${two}:has(> :only-child) { grid-template-columns: minmax(0, 1fr); }`) > css.indexOf(`${two} {`))
})

test("a list that is not read to its end is a lower bound, and what failed or is parsed past the part that was read is still said", async () => {
  const files = [{ id: "ent_1", path: "/a.md" }, { id: "ent_2", path: "/b.md" }]
  const { api } = backend({ topics: false, facts: [fact("m1", "x")], files, endless: true, attention: { failed: 4, duplicates: 0 }, parsing: 7 })
  const host = await mount(api, ONE_LIST)
  await until("line", () => /parsing/u.test(text(host.querySelector(".x-kn-pipe"))))
  assert.deepEqual([...host.querySelectorAll(".x-kn-pipe-step b")].map(text).slice(0, 2), ["6+", "6+"])
  assert.match(text(host.querySelector(".x-kn-pipe-right")), /7 parsing/u)
  assert.match(text(host.querySelector(".x-kn-pipe-right a")), /4 failed files/u)
})

test("while files are parsed the counts are read again, but not behind another tab; a failed read is tried again", async (t) => {
  const { api, reads, failing } = backend({ topics: false, facts: [fact("m1", "x")], files: [{ id: "ent_1", path: "/a.md" }, { id: "ent_2", path: "/b.md", state: "readable" }], parsing: 1, failing: {} })
  const route = `/v2/spaces/${SPACE.id}/processing`
  const host = await mount(api, ONE_LIST)
  await until("line", () => /1 parsing/u.test(text(host.querySelector(".x-kn-pipe"))))
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const tick = async (ms: number) => { await act(async () => { t.mock.timers.tick(ms); for (let i = 0; i < 20; i += 1) await Promise.resolve() }) }
  // The timer of the first read was real: the tab coming back starts one the test can move.
  await act(async () => { view("hidden"); view("visible"); for (let i = 0; i < 20; i += 1) await Promise.resolve() })
  const first = reads(route).length
  await tick(5000)
  assert.equal(reads(route).length, first + 1)
  failing[`GET ${route}`] = [503, "unavailable"]
  await tick(5000)
  delete failing[`GET ${route}`]
  await tick(5000)
  assert.equal(reads(route).length, first + 3)
  assert.match(text(host.querySelector(".x-kn-pipe")), /1 parsing/u)
  assert.equal(reads(`/v2/entries?space_id=${SPACE.id}`).length, 1, "the list is read again only when the summary changed")
  await act(async () => { view("hidden") })
  await tick(60_000)
  assert.equal(reads(route).length, first + 3)
  await act(async () => { view("visible") })
  assert.equal(reads(route).length, first + 4)
})

// ---- states ----

test("while the Spaces are read the page holds its place; with no Space it says so", async () => {
  const { api, requests } = backend()
  const host = await mount(api, { space: undefined, spaces: "reading" })
  assert.ok(host.querySelector('[data-testid="knowledge-pending"]'))
  assert.equal(requests.filter((request) => request.includes("/knowledge")).length, 0)
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const none = await mount(api, { space: undefined, spaces: "none" })
  assert.match(text(none), /This account has no Space/u)
  absent(none.querySelector("[aria-busy='true'], .skeleton"))
})

test("an empty Space says that nothing is learned yet and links to Files", async () => {
  const { api } = backend({ topics: [] })
  const host = await mount(api)
  await until("empty", () => /Nothing learned yet/u.test(text(host)))
  const link = [...host.querySelectorAll("a")].find((item) => text(item) === "Open Files")
  assert.match(link?.getAttribute("href") ?? "", /^\/files\?space=/u)
  absent(host.querySelector('[role="alert"]'))
  // Unknown is not zero, and zero is zero: the map said so.
  assert.deepEqual([...host.querySelectorAll(".x-kn-pipe-step b")].map(text).slice(2), ["0", "0"])
})

test("a filter that matches nothing says so and offers to clear it", async () => {
  history.replaceState(null, "", "/knowledge?q=zebra&kind=decision")
  const { api } = backend({ topics: TOPICS, facts: [fact("m1", "kt_a")] })
  const host = await mount(api)
  await until("no match", () => /No facts match/u.test(text(host)))
  assert.doesNotMatch(text(host), /Nothing learned yet/u)
  await click(button(host, "Clear filters"))
  await until("cards", () => cardIds(host).length === 1)
  assert.equal(location.search, "")
})

test("a failed read is an error with a Retry that reads again, not an empty Space", async () => {
  const { api, failing, factReads } = backend({ topics: false, facts: [fact("m1", "x")], failing: {} })
  failing[`GET /v2/spaces/${SPACE.id}/knowledge/items`] = [502, "bad_gateway"]
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("error", () => host.querySelector('[role="alert"]') !== null)
  assert.doesNotMatch(text(host), /Nothing learned yet/u)
  const before = factReads().length
  delete failing[`GET /v2/spaces/${SPACE.id}/knowledge/items`]
  await click(button(host, "Retry"))
  await until("cards", () => cardIds(host).length === 1)
  assert.equal(factReads().length, before + 1)
  absent(host.querySelector('[role="alert"]'))
})

test("one topic that cannot be read does not blank the others", async () => {
  const { api, failing } = backend({ topics: TOPICS, facts: [fact("m1", "kt_a"), fact("m2", "kt_b")] })
  const host = await mount(api)
  await until("cards", () => cardIds(host).length === 2)
  // Read again with one topic failing: the page is mounted anew on the same data.
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  let calls = 0
  const flaky: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.searchParams.get("topic") === "kt_b" && calls === 0) { calls += 1; return new Response(JSON.stringify({ error: { code: "bad_gateway", message: "refused" } }), { status: 502, headers: { "content-type": "application/json" } }) }
    return await api.fetch(input, init)
  }
  void failing
  const again = await mount(createApi("https://api.test", flaky))
  await until("alert", () => again.querySelector('.x-kn-group [role="alert"]') !== null)
  assert.deepEqual(cardIds(again), ["fact:m1"])
  await click(button(again.querySelector('.x-kn-group [role="alert"]') as unknown as HTMLElement, "Retry"))
  await until("second topic", () => cardIds(again).length === 2)
})

test("a session that may not read facts is told so; a deployment without the feature says it is off", async () => {
  const { api, failing, requests } = backend({ topics: false, failing: {} })
  failing[`GET /v2/spaces/${SPACE.id}/knowledge/items`] = [403, "api_key_required"]
  const host = await mount(api, { features: new Set(["knowledge_map"]) })
  await until("session note", () => /This session cannot read facts here/u.test(text(host)))
  absent(host.querySelector('[role="alert"]'))
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  requests.length = 0
  const off = await mount(api, { features: new Set<string>() })
  assert.match(text(off), /Facts are not extracted on this deployment/u)
  await settle()
  assert.equal(requests.filter((request) => request.includes("/knowledge")).length, 0)
})

test("the Table view lists the same facts as rows with their kind, source and state", async () => {
  history.replaceState(null, "", "/knowledge?view=table")
  const { api, factReads } = backend({ topics: TOPICS, tables: [TABLE], facts: [fact("m1", "kt_a", { kind: "decision" }), fact("m2", "kt_b", { status: "candidate" })] })
  const host = await mount(api)
  await until("rows", () => host.querySelectorAll("tr[data-row]").length >= 2)
  absent(host.querySelector(".x-kn-card"))
  assert.deepEqual([...host.querySelectorAll("thead th")].map((head) => text(head).trim()).filter((head) => head !== ""), ["Fact", "Kind", "Source", "State"])
  // The rows are not watched as they come on screen: every topic with facts is read at once, and names its files.
  assert.deepEqual(factReads().map((request) => new URLSearchParams(request.split("?")[1]).get("topic")).sort().slice(0, 2), ["kt_a", "kt_b"])
  assert.match(text(host.querySelector('tr[data-row="fact:m1"]')), /product\/pricing\.md/u)
  const row = host.querySelector('tr[data-row="fact:m2"]')
  assert.match(text(row), /Fact m2/u)
  assert.equal(stateOf(row), "To review")
  assert.match(text(host.querySelector('tr[data-row="fact:m1"]')), /Decision/u)
})

test("the page is written in Chinese and Spanish as well", async () => {
  const { api } = backend({ topics: TOPICS, facts: [fact("m1", "kt_a", { status: "candidate" })] })
  const zh = await mount(api, {}, "zh")
  await until("cards", () => cardIds(zh).length === 1)
  assert.match(text(zh), /筛选事实|主题/u)
  assert.doesNotMatch(text(zh.querySelector(".x-filterbar")), /With figures|Group|Cards/u)
  act(() => { root?.unmount() })
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const es = await mount(api, {}, "es")
  await until("cards", () => cardIds(es).length === 1)
  assert.doesNotMatch(text(es.querySelector(".x-filterbar")), /With figures|Group|Cards/u)
  assert.doesNotMatch(text(es.querySelector(".x-kn-pipe")), /files|parsed|facts/u)
})
