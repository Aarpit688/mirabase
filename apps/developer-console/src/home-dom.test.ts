// Home (pages/Home.tsx and pages/home/), rendered and used against a recording engine: what Needs you lists and in
// which order, what its actions do, what a Member is not shown, where the visit line falls, the states of the page.
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

type I18n = typeof import("./i18n.ts")
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "http://127.0.0.1:4011/?space=sp_a", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "SVGElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "HTMLAnchorElement", "Text", "Event",
  "KeyboardEvent", "MouseEvent", "FocusEvent", "InputEvent", "PopStateEvent", "MutationObserver", "ResizeObserver", "dispatchEvent", "addEventListener", "removeEventListener", "CSS", "matchMedia", "scrollTo",
] as const
const BOUND: readonly string[] = ["dispatchEvent", "addEventListener", "removeEventListener", "matchMedia", "scrollTo"]
for (const name of DOM_GLOBALS) {
  const value = (window as unknown as Record<string, unknown>)[name]
  Object.defineProperty(globalThis, name, { value: typeof value === "function" && BOUND.includes(name) ? value.bind(window) : value, configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let Home: ComponentType<Props>
let registry: typeof import("./x/registry.ts")
let needsStore: typeof import("./shell/needs-store.ts")
let held: typeof import("./shell/held.ts")
let routes: typeof import("./routes.ts")
let store: typeof import("./shell/store.ts")
let visitOf: typeof import("./visit.ts")
let uploads: typeof import("./shell/upload-store.ts")
let newSpace: typeof import("./shell/new-space.ts")
let resetSpaceStore: () => void = () => {}

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({
    server: { middlewareMode: true }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true },
    cacheDir: "node_modules/.vite/test-home-dom", resolve: { conditions: ["mirabase-local"] }, ssr: { resolve: { conditions: ["mirabase-local"] } },
  })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ Home } = await server.ssrLoadModule("/src/pages/Home.tsx") as { Home: ComponentType<Props> })
  registry = await server.ssrLoadModule("/src/x/registry.ts") as typeof import("./x/registry.ts")
  needsStore = await server.ssrLoadModule("/src/shell/needs-store.ts") as typeof import("./shell/needs-store.ts")
  held = await server.ssrLoadModule("/src/shell/held.ts") as typeof import("./shell/held.ts")
  routes = await server.ssrLoadModule("/src/routes.ts") as typeof import("./routes.ts")
  store = await server.ssrLoadModule("/src/shell/store.ts") as typeof import("./shell/store.ts")
  visitOf = await server.ssrLoadModule("/src/visit.ts") as typeof import("./visit.ts")
  uploads = await server.ssrLoadModule("/src/shell/upload-store.ts") as typeof import("./shell/upload-store.ts")
  newSpace = await server.ssrLoadModule("/src/shell/new-space.ts") as typeof import("./shell/new-space.ts")
  ;({ resetSpaceStore } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts"))
})
after(async () => {
  // The page of the last test is taken down first: its timers would keep the window from closing.
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  await server.close()
  await window.happyDOM.close()
})

// ---- The engine: what it holds, and every call it was asked ----
const NOW = new Date()
const ago = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString()
/** Some minutes ago, but never yesterday: Home counts the failures of today, and the run may start just after midnight. */
const today = (minutes: number): string => new Date(Math.max(NOW.getTime() - minutes * 60_000, new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate()).getTime())).toISOString()
/** Midday of a later day: Home counts calendar days, so the hour of the run must not matter. */
const inDays = (days: number): string => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + days, 12).toISOString()

type World = {
  entries: Record<string, unknown>[]
  memories: Record<string, unknown>[]
  failed: Record<string, unknown>[]
  review: Record<string, unknown>[]
  keys: Record<string, unknown>[]
  logs: Record<string, unknown>[]
  /** How many writes find that a file of that name is there. */
  taken: number
  /** The log in pages, newest first, instead of `logs`. */
  logPages: Record<string, unknown>[][] | undefined
  spaces: Record<string, unknown>[]
  capabilities: readonly string[]
  /** The usage counters of the week, per key; `undefined`: this deployment has none. */
  week: Record<string, unknown>[] | undefined
  files: number | undefined
  /** The list of files goes on after the first page. */
  moreEntries: boolean
  fail: Set<string>
}
const ALL_CAPABILITIES = ["knowledge:read", "knowledge:answer", "knowledge:write", "knowledge:manage", "memory:candidate", "memory:confirm"]
let world: World
let calls: string[]
const entry = (id: string, path: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, space_id: "sp_a", title: path, created_at: ago(300), file: { path, modified_at: ago(300) }, knowledge: { state: "indexed" }, ...more,
})
const memory = (id: string, text: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, text, status: "candidate", space_id: "sp_a", created_at: ago(200), ...more })

function engine(): Record<string, unknown> {
  const answer = <T,>(name: string, value: () => T) => (...args: unknown[]): Promise<T> => {
    calls.push(`${name}(${args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(",")})`)
    return world.fail.has(name) ? Promise.reject(new Error(`${name} is down`)) : Promise.resolve(value())
  }
  const known: Record<string, unknown> = {
    baseUrl: "http://127.0.0.1:4010",
    fetch: (url: string, init?: { method?: string }) => {
      calls.push(`${init?.method === "PUT" ? "PUT" : "fetch"}(${url})`)
      if (init?.method === "PUT") {
        world.taken -= 1
        return Promise.resolve(world.taken >= 0
          ? new Response(JSON.stringify({ error: { code: "precondition_failed", message: "exists" } }), { status: 412 })
          : new Response(JSON.stringify({ entry: { id: "ent_note" }, version_id: "v1" }), { status: 201 }))
      }
      if (!url.includes("/v2/usage/history") || world.week === undefined) return Promise.reject(new Error("no network in this test"))
      return Promise.resolve(new Response(JSON.stringify({ data: world.week }), { status: 200 }))
    },
    whoami: answer("whoami", () => ({ effective_capabilities: world.capabilities })),
    entry: (id: string) => answer("entry", () => entry(id, `/sources/${id}.md`))(id),
    entriesEverywhere: answer("entriesEverywhere", () => ({ data: world.failed })),
    memoriesEverywhere: answer("memoriesEverywhere", () => ({ data: world.review })),
    more: (what: string, ...rest: unknown[]) => answer(`more:${what}`, () => ({ items: what === "entries" ? world.entries : what === "memories" ? world.memories : [], ...(what === "entries" && world.moreEntries ? { next: "c2" } : {}) }))(...rest),
    spaceActivity: answer("spaceActivity", () => ({ data: [] })),
    spaceProcessing: () => world.files === undefined ? Promise.reject(new Error("not in this test")) : Promise.resolve({ counts: { indexed: world.files } }),
    listKeys: answer("listKeys", () => ({ data: world.keys })),
    requestLogs: (filters: { auth?: string }, cursor?: string) => answer("requestLogs", () => {
      if (filters.auth !== "api_key") return { data: [] }
      if (world.logPages === undefined) return { data: world.logs }
      const page = Number(cursor ?? 0)
      return { data: world.logPages[page] ?? [], ...(page + 1 < world.logPages.length ? { next_cursor: String(page + 1) } : {}) }
    })(filters),
    usage: answer("usage", () => ({ tenant_totals: [] })),
    listSpaces: answer("listSpaces", () => ({ data: world.spaces })),
    mcpConnections: answer("mcpConnections", () => ({ data: [] })),
  }
  // Anything Home is not expected to call is refused and recorded: a write, a key rotation.
  return new Proxy(known, {
    get: (target, name: string) => target[name] ?? ((...args: unknown[]) => { calls.push(`${name}(${JSON.stringify(args)})`); return Promise.reject(new Error(`${name}: not expected`)) }),
  })
}

const SPACE = { id: "sp_a", name: "Product", access_role: "owner", created_at: ago(90_000) }
const session = (role: string): Record<string, unknown> => ({ account_id: "acc", tenant_id: "ten", principal_id: "usr_1", role, providers: [], current_terms_version: "1", terms_accepted: true, created_at: ago(900_000) })

let root: Root | undefined
let ran: string[]
beforeEach(() => {
  if (root !== undefined) act(() => { root?.unmount() })
  root = undefined
  resetSpaceStore()
  needsStore.resetNeeds()
  held.resetHeld()
  uploads.resetUploads()
  window.sessionStorage.clear()
  window.localStorage.clear()
  window.history.replaceState(null, "", "/?space=sp_a")
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  store.bindStore("usr_1")
  store.clearStore()
  calls = []
  ran = []
  world = { entries: [entry("e1", "/policies/returns.md")], memories: [], failed: [], review: [], keys: [], logs: [], logPages: undefined, spaces: [SPACE], capabilities: ALL_CAPABILITIES, week: undefined, files: undefined, moreEntries: false, taken: 0, fail: new Set() }
  // The pages' verbs are not under test here: Home must reach them through the registry, whatever they do.
  const verb = (id: string, label: string): Record<string, unknown> => ({
    id, label, allowed: () => true,
    run: (items: readonly { id: string }[]) => { ran.push(`${id}:${items.map((item) => item.id).join("+")}`); return Promise.resolve() },
  })
  registry.registerVerbs("memory", () => Promise.resolve([verb("confirm", "verb.confirm"), verb("reject", "verb.reject"), verb("correct", "verb.correct")] as never))
  registry.registerVerbs("file", () => Promise.resolve([verb("reprocess", "verb.reprocess")] as never))
})

const settle = async (ms = 0): Promise<void> => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }

async function mount(role = "owner", props: Props = {}): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  type Value = { language: import("./i18n.ts").Language; t: import("./i18n.ts").Translate; setLanguage: (language: import("./i18n.ts").Language) => void }
  const value: Value = { language: "en", t: i18n.translator("en"), setLanguage: () => undefined }
  await act(async () => {
    root?.render(createElement((i18n.LanguageContext as Context<Value>).Provider, { value },
      createElement(Home, { api: engine(), session: session(role), space: SPACE, spaces: [SPACE], features: undefined, demo: false, ...props })))
  })
  for (let i = 0; i < 4; i += 1) await settle(5)
  return host
}
const needs = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-testid="needs"] > li')]
const typesOf = (host: HTMLElement): (string | undefined)[] => needs(host).map((row) => row.dataset["type"])
const click = async (element: Element | null | undefined): Promise<void> => {
  assert.ok(element, "the control is on the page")
  await act(async () => { (element as HTMLElement).click() })
  await settle(5)
}
const key = async (target: Element, name: string): Promise<void> => {
  await act(async () => { target.dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }) as unknown as Event) })
  await settle(5)
}

test("Needs you lists memories, failed files, keys, failing agents and other Spaces, in that order, two of each", async () => {
  world.review = [memory("m1", "Refund window is 45 days"), memory("m2", "Carrier is DHL"), memory("m3", "Third"), memory("m4", "Fourth"), memory("x1", "elsewhere", { space_id: "sp_b" })]
  world.failed = [entry("f1", "/in/a.pdf", { knowledge: { state: "failed" } }), entry("f2", "/in/b.pdf", { knowledge: { state: "failed" } }), entry("f3", "/in/c.pdf", { knowledge: { state: "failed" } })]
  world.keys = [{ id: "key_1", name: "ci-deploy", created_at: ago(9000), expires_at: inDays(3) }, { id: "key_2", name: "far", created_at: ago(9000), expires_at: inDays(40) }]
  world.logs = [1, 2, 3].map((n) => ({ id: `r${String(n)}`, key_id: "key_9", key_name: "support-bot", principal_id: "p", client: "api", status: 429, created_at: today(n), route: "POST /v2/context" }))
  world.spaces = [SPACE, { id: "sp_b", name: "Research", access_role: "owner", created_at: ago(1) }]
  const host = await mount()
  assert.deepEqual(typesOf(host), ["memory", "memory", "moreReview", "failed", "failed", "moreFailed", "key", "agent", "space"])
  const text = needs(host).map((row) => row.textContent ?? "")
  assert.match(text[0] ?? "", /Refund window is 45 days/u)
  assert.match(text[2] ?? "", /2 more memories/u)
  assert.match(text[5] ?? "", /1 more/u)
  assert.match(text[6] ?? "", /ci-deploy.*3 days/u)
  assert.match(text[7] ?? "", /support-bot.*3/u)
  assert.match(text[8] ?? "", /Research/u)
  // The other Space's row opens that Space's Home.
  assert.equal(needs(host)[8]?.querySelector("a")?.getAttribute("href"), "/?space=sp_b")
})

test("nothing to do: no Needs you block at all", async () => {
  const host = await mount()
  assert.equal(host.querySelector('[data-block="needs"]'), null)
  assert.ok(host.querySelector('[data-block="activity"]'))
})

test("a key that expires leads to the page of the keys by that page's name, and rotates nothing itself", async () => {
  world.keys = [{ id: "key_1", name: "ci-deploy", created_at: ago(9000), expires_at: inDays(2) }]
  const host = await mount()
  const row = needs(host).find((item) => item.dataset["type"] === "key")
  const link = row?.querySelector("a")
  assert.equal(link?.textContent?.trim(), "Open API keys")
  assert.equal(link?.getAttribute("href"), routes.placeHref("agents.keys"))
  assert.equal(row?.querySelector("button"), null)
  assert.deepEqual(calls.filter((call) => /rotate|createKey|revoke|deleteKey|updateKey/iu.test(call)), [])
})

test("a memory row's Confirm, Reject and Correct are the registry's verbs for that memory", async () => {
  world.review = [memory("m1", "Refund window is 45 days"), memory("m2", "Carrier is DHL")]
  const host = await mount()
  const [first, second] = needs(host)
  assert.deepEqual([...first?.querySelectorAll("button") ?? []].map((button) => button.textContent?.trim()), ["Confirm", "Reject", "Correct"])
  await click(first?.querySelector('[data-verb="confirm"]'))
  await click(second?.querySelector('[data-verb="reject"]'))
  assert.deepEqual(ran, ["confirm:m1", "reject:m2"])
  // Home itself wrote nothing.
  assert.deepEqual(calls.filter((call) => /confirm|reject|patch|update|delete/iu.test(call)), [])
})

test("the focus is not taken when Home loads; Y, N and J act on the row the person has moved to", async () => {
  world.review = [memory("m1", "Refund window is 45 days"), memory("m2", "Carrier is DHL")]
  const host = await mount()
  const rows = needs(host)
  assert.equal(host.contains(document.activeElement), false, "nothing on the page has the focus")
  assert.equal(host.querySelector(".x-home-hint")?.getAttribute("data-on"), null)
  // A letter typed now decides nothing: nobody has chosen a row.
  await key(document.body, "y")
  assert.deepEqual(ran, [])
  assert.deepEqual(rows.map((row) => row.tabIndex), [0, -1], "the first row is where Tab enters the list")
  await act(async () => { rows[0]?.focus() })
  assert.equal(host.querySelector(".x-home-hint")?.getAttribute("data-on"), "true")
  await key(rows[0] as HTMLElement, "j")
  assert.equal(document.activeElement === (rows[1] as unknown as Element), true)
  await key(rows[1] as HTMLElement, "n")
  await key(rows[0] as HTMLElement, "k")
  await key(needs(host)[0] as HTMLElement, "y")
  assert.deepEqual(ran, ["reject:m2", "confirm:m1"])
})

test("a decision that is held stays in its row, struck through, with Undo", async () => {
  world.review = [memory("m1", "Refund window is 45 days"), memory("m2", "Carrier is DHL"), memory("m3", "Third")]
  const host = await mount()
  let sent = 0
  await act(async () => { held.hold({ id: "m1", verb: "confirm", text: "Confirmed", commit: () => { sent += 1; return Promise.resolve() } } as never) })
  await settle(5)
  const rows = needs(host)
  assert.equal(rows[0]?.dataset["done"], "true")
  assert.match(rows[0]?.textContent ?? "", /Refund window is 45 days.*Confirmed/u)
  // The next memory to review joined below; the decided one kept its place.
  assert.deepEqual(rows.slice(0, 3).map((row) => row.dataset["row"]), ["memory:m1", "memory:m2", "memory:m3"])
  await click([...rows[0]?.querySelectorAll("button") ?? []].find((button) => button.textContent?.trim() === "Undo"))
  assert.equal(sent, 0)
  assert.equal(needs(host)[0]?.dataset["done"], undefined)
})

test("a correction that is held shows its new text, not struck through, and Undo shows the old one", async () => {
  world.review = [memory("m1", "Refund window is 45 days")]
  const host = await mount()
  await act(async () => { held.hold({ id: "m1", verb: "correct", newText: "Refund window is 30 days", text: "Corrected", commit: () => Promise.resolve() } as never) })
  await settle(5)
  assert.match(needs(host)[0]?.textContent ?? "", /Refund window is 30 days/u)
  assert.doesNotMatch(needs(host)[0]?.textContent ?? "", /45 days/u)
  assert.equal(needs(host)[0]?.dataset["done"], undefined)
  await click([...needs(host)[0]?.querySelectorAll("button") ?? []].find((button) => button.textContent?.trim() === "Undo"))
  assert.match(needs(host)[0]?.textContent ?? "", /Refund window is 45 days/u)
})

test("Ignore takes a failed file off the list and remembers it for the Space", async () => {
  world.failed = [entry("f1", "/in/a.pdf", { knowledge: { state: "failed" } }), entry("f2", "/in/b.pdf", { knowledge: { state: "failed" } })]
  const host = await mount()
  assert.deepEqual(typesOf(host), ["failed", "failed"])
  const row = needs(host)[0]
  assert.equal(row?.querySelector('[data-verb="reprocess"]')?.textContent?.trim(), "Reprocess")
  await click(row?.querySelector('[aria-haspopup="menu"]'))
  await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.trim() === "Ignore"))
  assert.deepEqual(needs(host).map((item) => item.dataset["row"]), ["failed:f2"])
  assert.deepEqual(store.stored<readonly string[]>("ignored.sp_a", [])[0](), ["f1"])
  assert.deepEqual(calls.filter((call) => /delete|trash|reprocess/iu.test(call)), [])
})

test("Reprocess on the rest line runs the file verb over the files that are not drawn", async () => {
  world.failed = ["f1", "f2", "f3", "f4"].map((id) => entry(id, `/in/${id}.pdf`, { knowledge: { state: "failed" } }))
  const host = await mount()
  await click(needs(host).find((row) => row.dataset["type"] === "moreFailed")?.querySelector('[data-verb="reprocess"]'))
  assert.deepEqual(ran, ["reprocess:f3+f4"])
})

test("a Member sees no keys, no agents and no link to Activity, and nothing about them is asked", async () => {
  world.review = [memory("m1", "Refund window is 45 days")]
  world.keys = [{ id: "key_1", name: "ci-deploy", created_at: ago(9000), expires_at: inDays(2) }]
  world.logs = [{ id: "r1", key_id: "key_9", key_name: "support-bot", principal_id: "p", client: "api", status: 500, created_at: today(1), route: "POST /v2/context" }]
  const host = await mount("member")
  assert.deepEqual(typesOf(host), ["memory"])
  assert.equal(host.querySelector('[data-block="activity"] .x-home-head a'), null)
  assert.equal(host.querySelector('[data-testid="feed"] [data-type="agent"]'), null)
  assert.deepEqual(calls.filter((call) => /listKeys|requestLogs|usage|billingAlerts/u.test(call)), [])
  // The same Space for an Owner shows them.
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const owner = await mount("owner")
  assert.deepEqual(typesOf(owner), ["memory", "key", "agent"])
  assert.ok(owner.querySelector('[data-block="activity"] .x-home-head a'))
  assert.ok(owner.querySelector('[data-testid="feed"] [data-type="agent"]'))
})

test("the feed draws the visit line between what is new and what was seen", async () => {
  // Someone who was here 100 minutes ago and comes back now: the visit before this one ended then.
  visitOf.touchVisit(window.localStorage as unknown as Storage, "usr_back", new Date(NOW.getTime() - 100 * 60_000))
  world.entries = [entry("new", "/a/new.md", { created_at: ago(10), file: { path: "/a/new.md", modified_at: ago(10) } }), entry("old", "/b/old.md", { created_at: ago(400), file: { path: "/b/old.md", modified_at: ago(400) } })]
  const host = await mount("owner", { session: { ...session("owner"), principal_id: "usr_back" } })
  const order = [...host.querySelectorAll<HTMLElement>('[data-testid="feed"] > li')].filter((item) => item.dataset["type"] !== undefined || item.dataset["testid"] === "visit-line")
    .map((item) => item.dataset["testid"] ?? item.textContent ?? "")
  assert.equal(order.length, 3)
  assert.match(order[0] ?? "", /new\.md/u)
  assert.equal(order[1], "visit-line")
  assert.match(order[2] ?? "", /old\.md/u)
  assert.match(host.querySelector('[data-testid="home-bar-note"]')?.textContent ?? "", /^Last visit /u)
})

test("the feed counts what agents that only read did in one row, and a link to the log is called by that page's name", async () => {
  const read = (key: string, minutes: number) => ({ id: `${key}${String(minutes)}`, key_id: key, key_name: key, principal_id: "p", client: "api", status: 200, created_at: ago(minutes), route: "POST /v2/retrieval/search" })
  world.logs = [read("nightly", 1), read("nightly", 2), read("helpdesk", 2), { ...read("importer", 3), route: "PUT /v2/spaces/:space_id/files" }]
  // The key of another Space: its search was not about this one.
  world.keys = [{ id: "stranger", name: "stranger", created_at: ago(9000), allowed_space_ids: ["sp_b"] }]
  world.logs.push(read("stranger", 4))
  const host = await mount()
  const rows = [...host.querySelectorAll<HTMLElement>('[data-testid="feed"] > li')]
  assert.match(rows.find((row) => row.dataset["type"] === "readers")?.textContent ?? "", /2 agents made 3 requests.*no errors/u)
  const changed = rows.filter((row) => row.dataset["type"] === "agent")
  assert.equal(changed.length, 1)
  assert.match(changed[0]?.textContent ?? "", /importer made 1 change(?!s)/u)
  assert.ok(changed[0]?.querySelector("a")?.getAttribute("href")?.startsWith(routes.placeHref("activity", { agent: "importer" })))
  assert.equal(host.querySelector('[data-block="activity"] .x-home-head a')?.textContent, "Open Request logs")
})

test("the log is read back to the start of the day of the last visit, so that its numbers are whole", async () => {
  const day = 24 * 60
  visitOf.touchVisit(window.localStorage as unknown as Storage, "usr_away", new Date(NOW.getTime() - 2 * day * 60_000))
  const request = (minutes: number) => ({ id: `r${String(minutes)}`, key_id: "k1", key_name: "importer", principal_id: "p", client: "api", status: 200, created_at: ago(minutes), route: "PUT /v2/spaces/:space_id/files" })
  world.logPages = [[request(day)], [request(2 * day)], [request(3 * day)], [request(4 * day)]]
  const host = await mount("owner", { session: { ...session("owner"), principal_id: "usr_away" } })
  assert.equal(calls.filter((call) => call.startsWith("requestLogs(") && call.includes("api_key")).length, 3, "no further than needed")
  const rows = [...host.querySelectorAll<HTMLElement>('[data-testid="feed"] [data-type="agent"]')].map((row) => row.querySelector(".x-home-feed-text")?.textContent)
  assert.deepEqual(rows.slice(0, 2), ["importer made 1 change", "importer made 1 change"])
  // The third page began on an earlier day and did not reach its start: what happened, no number, and no "no errors".
  const last = [...host.querySelectorAll<HTMLElement>('[data-testid="feed"] [data-type="agent"]')].at(-1)
  assert.equal(last?.querySelector(".x-home-feed-text")?.textContent, "importer made changes")
  assert.doesNotMatch(last?.textContent ?? "", /no errors|\d\+/u)
})

test("the feed that cannot be read says so with Retry, and reads again", async () => {
  world.fail.add("more:entries")
  const host = await mount()
  const alert = host.querySelector('[data-block="activity"] [role="alert"]')
  assert.match(alert?.textContent ?? "", /more:entries is down/u)
  world.fail.clear()
  await click(alert?.querySelector("button"))
  assert.ok(host.querySelector('[data-testid="feed"] [data-type="file"]'))
})

test("checks that cannot be read leave one line with Retry, not an empty promise", async () => {
  world.fail.add("listKeys")
  world.review = [memory("m1", "Refund window is 45 days")]
  const host = await mount()
  assert.deepEqual(typesOf(host), ["memory"])
  const partial = host.querySelector(".x-home-partial")
  assert.ok(partial?.querySelector("button"))
  world.fail.clear()
  world.keys = [{ id: "key_1", name: "ci-deploy", created_at: ago(9000), expires_at: inDays(2) }]
  await click(partial?.querySelector("button"))
  assert.deepEqual(typesOf(host), ["memory", "key"])
  assert.equal(host.querySelector(".x-home-partial"), null)
})

test("needs that could not be read say so at once, and Retry reads them again", async () => {
  world.fail.add("memoriesEverywhere")
  const host = await mount()
  const partial = host.querySelector(".x-home-partial")
  assert.ok(partial, "the line is there without waiting for a timeout")
  world.fail.clear()
  world.review = [memory("m1", "Refund window is 45 days")]
  await click(partial?.querySelector("button"))
  assert.deepEqual(typesOf(host), ["memory"])
  assert.equal(host.querySelector(".x-home-partial"), null)
})

test("Home reads the needs once when it is first opened, and again when it is opened again", async () => {
  const reads = (): number => calls.filter((call) => call.startsWith("memoriesEverywhere(")).length
  const shared = engine()
  await mount("owner", { api: shared })
  assert.equal(reads(), 1)
  act(() => { root?.unmount() })
  root = undefined
  world.review = [memory("m1", "Refund window is 45 days")]
  const host = await mount("owner", { api: shared })
  assert.equal(reads(), 2)
  assert.deepEqual(typesOf(host), ["memory"])
})

test("a file several memories came from is read once", async () => {
  world.review = ["m1", "m2", "m3"].map((id) => memory(id, id, { entry_id: "far" }))
  const host = await mount()
  assert.match(needs(host)[0]?.textContent ?? "", /sources\/far\.md/u)
  assert.match(needs(host)[1]?.textContent ?? "", /sources\/far\.md/u)
  assert.deepEqual(calls.filter((call) => call.startsWith("entry(")), ["entry(far)"])
})

test("a decision that was sent, and files that arrived, read the lists of Home again", async () => {
  const host = await mount()
  const reads = (): number => calls.filter((call) => call.startsWith("more:entries(")).length
  const before = reads()
  await act(async () => { held.hold({ id: "m1", verb: "confirm", text: "Confirmed", commit: () => Promise.resolve() } as never) })
  await act(async () => { await held.flushHeld() })
  await settle(5)
  assert.equal(reads(), before + 1)
  // Two files: read when both have arrived, not after each.
  world.entries = [...world.entries, entry("e2", "/in/a.md", { created_at: ago(1), file: { path: "/in/a.md", modified_at: ago(1) } })]
  await act(async () => { uploads.queueUpload([new File(["a"], "a.md"), new File(["b"], "b.md")], { spaceId: "sp_a", folder: "/" }) })
  const [first, second] = uploads.uploadQueue().items
  await act(async () => { uploads.updateUpload(first?.id ?? "", { state: "done" }) })
  await settle(5)
  assert.equal(reads(), before + 1)
  await act(async () => { uploads.updateUpload(second?.id ?? "", { state: "done" }) })
  await settle(5)
  assert.equal(reads(), before + 2)
  assert.match(host.querySelector('[data-testid="feed"]')?.textContent ?? "", /in\/a\.md/u)
})

test("a file that has just arrived is looked at again until it is ready; an old one that hangs is not", async () => {
  const real = globalThis.setInterval
  let watching = 0
  // The ten seconds between two looks pass at once here.
  globalThis.setInterval = ((run: () => void, ms?: number) => { if (ms === 10_000) watching += 1; return real(run, ms === 10_000 ? 5 : ms) }) as typeof setInterval
  const looks = (): number => calls.filter((call) => call.startsWith("more:entries(")).length
  try {
    world.entries = [entry("old", "/in/hangs.md", { knowledge: { state: "readable" } })]
    await mount()
    assert.equal(watching, 0)
    act(() => { root?.unmount() })
    root = undefined
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
    const arrived = (state: string) => [entry("new", "/in/new.md", { created_at: ago(1), file: { path: "/in/new.md", modified_at: ago(1) }, knowledge: { state } })]
    world.entries = arrived("readable")
    const host = await mount()
    assert.equal(watching, 1)
    world.entries = arrived("indexed")
    await settle(40)
    assert.doesNotMatch(host.querySelector('[data-testid="feed"]')?.textContent ?? "", /Parsing/u)
    const before = looks()
    await settle(40)
    assert.equal(looks(), before, "ready: nothing more is asked")
  } finally { globalThis.setInterval = real }
})

test("who may not confirm a memory, or not write a file, is not asked to", async () => {
  world.review = [memory("m1", "Refund window is 45 days")]
  world.failed = [entry("f1", "/in/a.pdf", { knowledge: { state: "failed" } })]
  world.capabilities = ["knowledge:read", "knowledge:write", "memory:candidate"]
  assert.deepEqual(typesOf(await mount("member")), ["failed"])
  act(() => { root?.unmount() })
  root = undefined
  needsStore.resetNeeds()
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  world.capabilities = ALL_CAPABILITIES
  const reader = { ...SPACE, access_role: "viewer" }
  world.spaces = [reader]
  const host = await mount("member", { space: reader, spaces: "ready" })
  assert.equal(host.querySelector('[data-block="needs"]'), null, "a Space they only read")
})

test("the Ask field has its place from the first frame: disabled while Home is read, then ready", async () => {
  const reading = await mount("owner", { space: undefined, spaces: "reading" })
  assert.equal(reading.querySelector<HTMLInputElement>(".x-home-ask input")?.disabled, true)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  // The lists of the Space do not answer yet: it may still turn out to be a new one.
  let answer: (() => void) | undefined
  const slow = new Proxy(engine(), {
    get: (target, name: string) => name !== "more" ? target[name] : (...args: unknown[]) => new Promise((resolve) => { const go = answer; answer = () => { go?.(); resolve((target["more"] as (...rest: unknown[]) => unknown)(...args)) } }),
  })
  window.history.replaceState(null, "", "/?space=sp_a&q=refunds&run=1")
  const host = await mount("owner", { api: slow })
  const field = (): HTMLInputElement | null => host.querySelector<HTMLInputElement>(".x-home-ask input")
  assert.equal(field()?.disabled, true)
  assert.equal(field()?.placeholder, "Ask Product")
  // A question that came with the address waits for the field; it is not lost.
  assert.match(window.location.search, /run=1/u)
  await act(async () => { answer?.() })
  await settle(5)
  assert.equal(field()?.disabled, false)
  assert.doesNotMatch(window.location.search, /run=1/u)
  assert.ok(calls.some((call) => call.startsWith("fetch(") && /retrieval/u.test(call)), "asked once the field was ready")
})

/** The rail's rows: `memory: 1 | 2 to review`. */
const rail = (host: HTMLElement): Record<string, string> => Object.fromEntries([...host.querySelectorAll<HTMLElement>(".x-home-spine-row")].map((row) => [
  row.dataset["row"], [row.querySelector(".x-home-spine-value")?.textContent, row.querySelector(".x-home-spine-side")?.textContent].filter((part) => part !== "").join(" | "),
]))

test("the rail counts the memories in effect and says how many wait; a count that is not known is a dash", async () => {
  world.memories = [memory("a", "in effect", { status: "confirmed" }), memory("r1", "waits"), memory("r2", "waits")]
  world.review = [memory("r1", "waits"), memory("r2", "waits")]
  world.files = 41
  world.moreEntries = true
  world.week = [{ api_key_id: "k1", requests: 1200 }]
  const counts = rail(await mount())
  assert.equal(counts["memory"], "1 | 2 to review")
  // The list goes on after the batch that was read: a lower bound, not the server's 41, which holds system files too.
  assert.equal(counts["files"], "1+")
  assert.equal(counts["knowledge"], "–")
  assert.equal(counts["context"], "", "the local console's requests carry its key: no number")
})

test("the rail counts the files the Files page lists: no system files, whatever the server's count holds", async () => {
  world.entries = [entry("e1", "/policies/returns.md"), entry("e2", "/.mirabase/tasks/2026-12/task_1.md"), entry("e3", "/notes.md")]
  world.files = 41
  assert.equal(rail(await mount())["files"], "2")
})

test("Context counts the requests of a week for who may see them, and says when they are of every Space", async () => {
  await asEdition("hosted", async () => {
    world.week = [{ api_key_id: "k1", requests: 1200 }, { api_key_id: null, requests: 9000 }]
    assert.equal(rail(await mount())["context"], "1,200 requests | 7 days")
    act(() => { root?.unmount() })
    root = undefined
    resetSpaceStore()
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
    world.spaces = [SPACE, { id: "sp_b", name: "Research", access_role: "owner", created_at: ago(1) }]
    assert.equal(rail(await mount())["context"], "1,200 requests | 7 days, all Spaces")
    act(() => { root?.unmount() })
    root = undefined
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
    calls = []
    assert.equal(rail(await mount("member"))["context"], "")
    assert.deepEqual(calls.filter((call) => call.includes("usage/history")), [], "a Member's console does not ask")
  })
})

test("an empty Space: who sets up sees the three steps; a Member is told who can add files", async () => {
  world.entries = []
  const host = await mount()
  const steps = [...host.querySelectorAll('[data-testid="setup"] .x-home-step')]
  assert.equal(steps.length, 3)
  assert.equal(host.querySelectorAll('[data-primary="true"]').length, 1, "one solid action")
  assert.match(host.querySelector('[data-testid="home-bar-note"]')?.textContent ?? "", /0 of 3/u)
  // The question waits for the first file, and says so.
  const ask = steps[1]?.querySelector("input")
  assert.equal(ask?.disabled, true)
  assert.match(steps[1]?.textContent ?? "", /first file is ready/u)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  world.capabilities = ["knowledge:read", "knowledge:answer"]
  const member = await mount("member")
  assert.equal(member.querySelector('[data-testid="setup"]'), null)
  assert.match(member.querySelector('[data-block="activity"]')?.textContent ?? "", /Space owner/u)
  assert.equal(member.querySelector('[data-block="activity"] button'), null)
})

test("a note written on Home goes under the folder its writer is limited to, and never over another note", async () => {
  world.entries = []
  world.taken = 1
  const space = { ...SPACE, access_role: "editor", write_root: "/team/dana/" }
  world.spaces = [space]
  const host = await mount("owner", { space })
  await click([...host.querySelectorAll('[data-testid="setup"] [role="radio"]')].find((way) => /note/iu.test(way.textContent ?? "")))
  const field = host.querySelector<HTMLTextAreaElement>("#x-home-note")
  assert.ok(field)
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, "value")?.set?.call(field, "Returns go to dock 4.")
    field.dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event)
  })
  await click(host.querySelector('.x-home-note [type="submit"]'))
  const written = calls.filter((call) => call.startsWith("PUT(")).map((call) => decodeURIComponent(call))
  assert.equal(written.length, 2)
  assert.match(written[0] ?? "", /\/team\/dana\/notes\/note-\d{4}-\d\d-\d\d-\d{4}\.md/u)
  assert.match(written[1] ?? "", /\/team\/dana\/notes\/note-\d{4}-\d\d-\d\d-\d{6}\.md/u, "the seconds make it another name")
  assert.equal(host.querySelector('.x-home-note [role="alert"]') === null, true)
})

test("no Space: one action for who may create one, which opens the form; none for a Member", async () => {
  let asked = 0
  const stop = newSpace.onNewSpace(() => { asked += 1 })
  const host = await mount("owner", { space: undefined, spaces: "none" })
  await click(host.querySelector('[data-testid="no-space"] button'))
  stop()
  assert.equal(asked, 1)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const member = await mount("member", { space: undefined, spaces: "none" })
  assert.ok(member.querySelector('[data-testid="no-space"]'))
  assert.equal(member.querySelector('[data-testid="no-space"] :is(a, button)'), null)
})

/** Runs under another edition's name: what a page shows depends on it in a few places. */
async function asEdition(name: string, run: () => Promise<void>): Promise<void> {
  const { edition } = await server.ssrLoadModule("/src/edition/local.tsx") as { edition: { name: string } }
  const before = edition.name
  edition.name = name
  try { await run() } finally { edition.name = before }
}

/** Runs with an edition whose console adds no content (`fileAdds: false`): agents and keys do. */
async function withoutAdds(run: () => Promise<void>): Promise<void> {
  const { edition } = await server.ssrLoadModule("/src/edition/local.tsx") as { edition: { fileAdds?: boolean } }
  edition.fileAdds = false
  try { await run() } finally { delete edition.fileAdds }
}

test("where the console adds no content, the first step leads to connecting an agent and offers no upload or note", async () => {
  await withoutAdds(async () => {
    world.entries = []
    const host = await mount()
    const first = host.querySelector('[data-testid="setup"] [data-step="1"]') as unknown as HTMLElement
    assert.ok(first, "the first step")
    assert.equal(first.querySelector(".x-seg"), null, "no choice between ways that do not work here")
    assert.equal(first.querySelector('input[type="file"], textarea, .x-home-drop'), null)
    assert.ok(![...first.querySelectorAll("button")].some((button) => /Upload files|Save/u.test(button.textContent ?? "")))
    const link = first.querySelector("a") as unknown as HTMLAnchorElement
    assert.equal(link?.getAttribute("href"), routes.placeHref("agents.connect"))
    assert.match(first.textContent ?? "", /agent/iu)
    // The steps are in the order they can be done, and nothing on the page speaks of adding files here.
    assert.deepEqual([...host.querySelectorAll('[data-testid="setup"] h3')].map((title) => title.textContent), ["Connect an agent", "Let an agent write", "Ask a question"])
    assert.equal(host.querySelectorAll('[data-primary="true"]').length, 1, "one solid action")
    assert.match(host.querySelector(".x-home-lead")?.textContent ?? "", /^Connect an agent\./u)
    assert.equal(host.querySelector('[data-row="files"] .x-home-spine-side')?.textContent, "what your agents add")
  })
})

test("?start=add goes where content can be added: Files, a connected agent, or Files without a question", async () => {
  const away = async (props: Props = {}): Promise<string> => {
    act(() => { root?.unmount() })
    root = undefined
    uploads.resetUploads()
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
    window.history.replaceState(null, "", "/?space=sp_a&start=add")
    await mount("member", props)
    return `${window.location.pathname}${uploads.uploadQueue().asking === undefined ? "" : ` asks ${uploads.uploadQueue().asking?.folder ?? ""}`}`
  }
  assert.equal(await away(), "/files asks /")
  assert.equal(await away({ space: { ...SPACE, write_root: "/team/dana" } }), "/files asks /team/dana", "the folder their writes are limited to")
  assert.equal(await away({ space: { ...SPACE, access_role: "viewer" } }), "/files", "who only reads is not asked for files")
  world.capabilities = ["knowledge:read"]
  assert.equal(await away(), "/files")
  world.capabilities = ALL_CAPABILITIES
  await withoutAdds(async () => { assert.equal(await away(), new URL(routes.placeHref("agents.connect"), "http://x").pathname) })
})
