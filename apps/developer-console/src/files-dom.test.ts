import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, lazy, Suspense, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import type { Space } from "./api.ts"

// The Files page, its file card and the Trash, mounted for real against a fake engine:
// the empty and no-match states, system folders, empty-folder deletion, the card's rows and failure text, Escape
// with the Sources drawer open, and the Trash's columns, conflicts and paging. Same environment as `delete-dom.test.ts`.

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/files", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLIFrameElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type DataViewModule = typeof import("./pages/DataView.tsx")
type TrashModule = typeof import("./pages/Trash.tsx")
type BoardModule = typeof import("./board.tsx")

let server: ViteDevServer
let resetSpaceStore: () => void = () => {}
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let CONFIRM_GUARD_MS = 350
let data: DataViewModule
let trashPage: TrashModule
let board: BoardModule
// Loaded through Vite with the pages, so `instanceof ApiError` in a page sees the same class.
let createApi: typeof import("./api.ts").createApi

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-files-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ resetSpaceStore } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts"))
  ;({ CONFIRM_GUARD_MS } = await server.ssrLoadModule("/src/ui.tsx") as { CONFIRM_GUARD_MS: number })
  data = await server.ssrLoadModule("/src/pages/DataView.tsx") as DataViewModule
  trashPage = await server.ssrLoadModule("/src/pages/Trash.tsx") as TrashModule
  board = await server.ssrLoadModule("/src/board.tsx") as BoardModule
  ;({ createApi } = await server.ssrLoadModule("/src/api.ts") as typeof import("./api.ts"))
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
  history.replaceState(null, "", "/files")
  resetSpaceStore()
})

function withLanguage(language: Language, node: ReactNode): ReactNode {
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  return createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, node)
}

async function mount(language: Language, component: unknown, props: Props): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(withLanguage(language, createElement(component as ComponentType<Props>, props))) })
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
const buttons = (host: ParentNode, label: string): HTMLButtonElement[] =>
  [...host.querySelectorAll("button")].filter((item) => item.textContent?.trim() === label) as unknown as HTMLButtonElement[]
function button(host: ParentNode, label: string): HTMLButtonElement {
  const found = buttons(host, label)[0]
  assert.ok(found, `no button "${label}"`)
  return found
}
function checkbox(host: HTMLElement, label: string): HTMLInputElement {
  const found = host.querySelector(`input[type="checkbox"][aria-label="${label}"]`)
  assert.ok(found, `no checkbox "${label}"`)
  return found as unknown as HTMLInputElement
}
async function click(target: Element | null | undefined): Promise<void> {
  assert.ok(target, "nothing to click")
  await act(async () => { (target as HTMLElement).click() })
}
async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const text = (host: Element | null): string => (host?.textContent ?? "").replace(/\s+/gu, " ")

// ---- a fake engine ----

const SPACE: Space = { id: "spc_1", name: "Docs", is_default: false, access_role: "owner", created_at: "2026-11-01T00:00:00Z" }
const STAMP = "2026-11-17T08:00:00Z"
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

type Seed = { readonly id: string; readonly path?: string; readonly state?: string; readonly error?: string; readonly searchable?: boolean; readonly url?: string; readonly sha?: string }

function entryOf(seed: Seed) {
  return {
    id: seed.id, space_id: SPACE.id, title: seed.path?.split("/").at(-1) ?? seed.id, created_at: STAMP, updated_at: STAMP,
    file: seed.path === undefined ? null : { path: seed.path, size: 1200, media_type: "text/markdown", modified_at: "2026-11-16T09:30:00Z" },
    knowledge: { state: seed.state ?? "indexed", ...(seed.error === undefined ? {} : { error: { code: seed.error, message: "raw message" } }) },
    ...(seed.url === undefined ? {} : { url: seed.url, source_type: "url" }),
  }
}

function backend(seeds: readonly Seed[], dirs: readonly string[] = []) {
  const calls: string[] = []
  const tree = [
    ...dirs.map((path) => ({ path, name: path.split("/").at(-1), kind: "dir", updated_at: STAMP })),
    ...seeds.flatMap((seed) => seed.path === undefined ? [] : [{
      path: seed.path, name: seed.path.split("/").at(-1), kind: "file", entry_id: seed.id, size_bytes: 1200, media_type: "text/markdown",
      updated_at: STAMP, ...(seed.sha === undefined ? {} : { sha256: seed.sha }),
    }]),
  ]
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = (init?.method ?? "GET").toUpperCase()
    const route = `${method} ${url.pathname}`
    if (method !== "GET") calls.push(route)
    if (route === "GET /v2/spaces") return json({ data: [SPACE] })
    if (route === "GET /v2/whoami") return json({ tenant_id: "t", principal: { id: "prn_me" }, effective_capabilities: ["knowledge:read", "knowledge:write", "knowledge:manage"] })
    if (["GET /v2/api-keys", "GET /v2/audit/events", "GET /v2/memories", "GET /v2/team/members"].includes(route)) return json({ data: [] })
    if (route === `GET /v2/spaces/${SPACE.id}/tree`) return json({ data: tree })
    if (route === "GET /v2/entries") return json({ data: url.searchParams.get("trashed") === "true" ? [] : seeds.map(entryOf) })
    const processing = /^GET \/v2\/entries\/([^/]+)\/processing$/u.exec(route)
    if (processing !== null) {
      const seed = seeds.find((item) => item.id === processing[1])
      return json({
        entry_id: seed?.id, version_id: "v", status: seed?.state === "failed" ? "failed" : "published", knowledge_state: seed?.state ?? "indexed",
        ...(seed?.error === undefined ? {} : { error: { code: seed.error, message: "raw message" } }),
        ...(seed?.searchable === undefined ? {} : { write_status: { version_id: "v", state: "failed", searchable: seed.searchable, degraded: false, attempt: 1 } }),
      })
    }
    if (route === `POST /v2/spaces/${SPACE.id}/tree/operations`) return json({})
    return json({ error: { code: "not_found", message: route } }, 404)
  }
  return { api: createApi("https://api.test", fetchImpl), calls }
}

// ---- pure helpers ----

test("selection: a ticked folder covers what is under it, the bar counts files, system paths are told apart", () => {
  const picked = new Set(["/notes/", "/notes/a.md", "/notes/deep/", "/c.md"])
  assert.equal(data.pickedParent(picked, "/notes/a.md"), "/notes/")
  assert.equal(data.pickedParent(picked, "/c.md"), undefined)
  assert.deepEqual([...data.prunePicked(picked)].sort(), ["/c.md", "/notes/"])
  assert.deepEqual(data.pickedCounts(new Set(["/notes/", "/c.md"]), ["/notes/a.md", "/notes/b.md", "/c.md", "/d.md"]), { folders: 1, files: 3 })
  assert.equal(data.isSystemPath("/.mirabase/tasks/a.json"), true)
  assert.equal(data.isSystemPath("/notes/.hidden.md"), false)
  assert.equal(data.isSystemPath("/notes.md"), false)
  // Task records below a member's root are system files too.
  assert.equal(data.isSystemPath("/team/.mirabase/tasks/2026-11/task_5e6f7a8b9c0d1e2f3a4b5c6d.md"), true)
  assert.equal(data.isSystemPath("/team/.mirabase"), true)
  assert.equal(data.isSystemPath("/team/.drafts/a.md"), false)
})

test("the card's helpers: the read command, and related files split into same content and shared memories", () => {
  const command = board.fileReadCommand("https://api.mirabase.io", "spc_1", "/notes/a b.md")
  assert.match(command, /^curl 'https:\/\/api\.mirabase\.io\/v2\/spaces\/spc_1\/files\?path=%2Fnotes%2Fa%20b\.md'/u)
  assert.match(command, /Authorization: Bearer \$MIRABASE_API_KEY/u)
  const tree = [
    { path: "/a.md", name: "a.md", kind: "file", entry_id: "e1", sha256: "x", updated_at: STAMP },
    { path: "/b.md", name: "b.md", kind: "file", entry_id: "e2", sha256: "x", updated_at: STAMP },
    { path: "/c.md", name: "c.md", kind: "file", entry_id: "e3", sha256: "y", updated_at: STAMP },
  ]
  const memory = (id: string, sources: readonly string[], status = "confirmed") => ({
    id, space_id: SPACE.id, kind: "fact", status, text: id, pinned: false, created_at: STAMP, updated_at: STAMP,
    sources: sources.map((entry_id) => ({ memory_id: id, entry_id })),
  })
  const related = board.relatedFiles({ tree, memories: [memory("m1", ["e1", "e2", "e3"]), memory("m2", ["e1", "e4"], "rejected")] } as never, "e1")
  assert.deepEqual(related, { same: ["e2"], shared: ["e3"] })
})

test("who deleted an item is a name, You, API key or Unknown, never a shortened id", () => {
  const words = { you: "You", key: "API key", unknown: "Unknown" }
  const names = new Map([["prn_lin", "lin"]])
  assert.equal(trashPage.deletedByText("prn_me", "prn_me", names, words), "You")
  assert.equal(trashPage.deletedByText("prn_lin", "prn_me", names, words), "lin")
  assert.equal(trashPage.deletedByText("key_0123456789abcdef", "prn_me", names, words), "API key")
  assert.equal(trashPage.deletedByText("prn_gone0000000", "prn_me", names, words), "Unknown")
  assert.equal(trashPage.deletedByText(undefined, "prn_me", names, words), "")
})

// ---- the Files page ----

test("Files: a Space with only links and conversations shows the files empty state with the count elsewhere and the next step", async () => {
  const { api } = backend([{ id: "e1", url: "https://example.com/a" }, { id: "e2", url: "https://example.com/b" }])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("empty state", () => host.querySelector(".state-block") !== null)
  const block = text(host.querySelector(".state-block"))
  assert.match(block, /^No files in this Space/u)
  assert.equal(host.querySelector(".files-write-note"), null, "the empty state says how files are written: not twice")
  assert.match(block, /2 links and conversations are listed on the Knowledge page\./u)
  // The next step is the upload bar right above (this console uploads files): no link away, no second button.
  assert.match(block, /Upload files here, or write them from a connected agent or with an API key\./u)
  assert.equal(host.querySelector(".state-block a, .state-block button"), null)
  assert.doesNotMatch(text(host), /Nothing matches/u)
})

test("Files: no match says so with the query and offers Clear filters; no totals under it", async () => {
  const { api } = backend([{ id: "e1", path: "/a.md" }, { id: "e2", path: "/b.md" }])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  await type(host.querySelector('input[type="search"]') as unknown as HTMLInputElement, "zzzz")
  await until("no match", () => /No files match “zzzz”\./u.test(text(host)))
  assert.equal(host.querySelector(".files-table"), null)
  assert.equal(host.querySelector(".files-view .view-foot"), null)
  await click(button(host, "Clear filters"))
  await until("rows back", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
})

test("Files: status chips count the table's files in the one vocabulary; the Kind column is singular", async () => {
  const { api } = backend([{ id: "e1", path: "/a.md" }, { id: "e2", path: "/b.md", state: "failed", error: "document_too_large" }, { id: "e3", url: "https://example.com" }])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  assert.deepEqual([...host.querySelectorAll(".state-chips button")].map((item) => item.textContent), ["Ready1", "Failed1"])
  assert.equal(host.querySelector('.files-table td[data-label="Kind"]')?.textContent, "Document")
  assert.ok(host.querySelector(".files-table td.cell-title[data-label]"), "phone cards: the name cell carries its label")
})

test("Files: the system folder comes last, folded, with its label; deleting it warns that the matching tasks go too", async () => {
  const { api } = backend([{ id: "e1", path: "/.mirabase/tasks/t1.json" }, { id: "e2", path: "/notes/a.md" }], ["/.mirabase", "/.mirabase/tasks", "/notes"])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  const names = [...host.querySelectorAll(".files-table tbody tr .file-name")].map((item) => item.textContent)
  assert.deepEqual(names, ["notes/", "a.md", ".mirabase/"], "the system folder is last and folded")
  assert.match(text(host), /System files used by Tasks/u)
  await click(checkbox(host, "Select folder .mirabase and everything in it"))
  await click(button(host.querySelector(".pick-bar") as Element, "Move to trash"))
  await until("confirm", () => host.querySelector(".confirm-panel") !== null)
  assert.match(text(host.querySelector(".confirm-panel")), /Deleting these files removes the matching task records\./u)
})

test("Files: a .mirabase folder below a member's root is folded, last in its folder, labelled; ticking its parent warns about tasks", async () => {
  const task = "/team/.mirabase/tasks/2026-11/task_5e6f7a8b9c0d1e2f3a4b5c6d.md"
  const { api } = backend(
    [{ id: "e1", path: task }, { id: "e2", path: "/team/a.md" }, { id: "e3", path: "/notes/b.md" }],
    ["/notes", "/team", "/team/.mirabase", "/team/.mirabase/tasks", "/team/.mirabase/tasks/2026-11"],
  )
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  const names = [...host.querySelectorAll(".files-table tbody tr .file-name")].map((item) => item.textContent)
  assert.deepEqual(names, ["notes/", "b.md", "team/", "a.md", ".mirabase/"], "the system folder is last within team/ and folded")
  assert.match(text(host), /System files used by Tasks/u)
  await click(checkbox(host, "Select folder team and everything in it"))
  await click(button(host.querySelector(".pick-bar") as Element, "Move to trash"))
  await until("confirm", () => host.querySelector(".confirm-panel") !== null)
  assert.match(text(host.querySelector(".confirm-panel")), /Deleting these files removes the matching task records\./u)
})

test("Files: moving one file to the trash speaks of it in the singular", async () => {
  const { api } = backend([{ id: "e1", path: "/a.md" }, { id: "e2", path: "/b.md" }])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  await click(checkbox(host, "Select a.md"))
  await click(button(host.querySelector(".pick-bar") as Element, "Move to trash"))
  await until("confirm", () => host.querySelector(".confirm-panel") !== null)
  const panel = text(host.querySelector(".confirm-panel"))
  assert.match(panel, /You can restore it to its original path from the trash\./u)
  assert.doesNotMatch(panel, /restore them|task records/u)
})

test("Files and Memory: a failed read shows the error with one Retry, not an empty Space; Refresh is in the header", async () => {
  const fail: typeof fetch = async (input) => {
    const url = new URL(String(input))
    if (url.pathname === "/v2/spaces") return json({ error: { code: "service_unavailable", message: "down" } }, 503)
    return json({ data: [] })
  }
  const api = createApi("https://api.test", fail)
  let host = await mount("en", data.DataView, { api, lens: "files" })
  await until("error", () => buttons(host, "Retry").length > 0)
  assert.doesNotMatch(text(host), /No files in this Space|Open Quickstart/u)
  assert.equal(buttons(host, "Retry").length, 1)
  assert.equal(host.querySelectorAll('[role="alert"].note-error').length, 0, "the error is said once, in the body")
  assert.equal(host.querySelector(".progress-line")?.textContent, "–")
  assert.ok(host.querySelector('.page-header .page-actions button[aria-label="Refresh processing status"]'))
  assert.equal(host.querySelector('.progress button[aria-label="Refresh processing status"]'), null)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  resetSpaceStore()
  history.replaceState(null, "", "/memory")
  host = await mount("en", data.DataView, { api, lens: "memory" })
  await until("error", () => buttons(host, "Retry").length > 0)
  assert.doesNotMatch(text(host), /No memories in this Space/u)
  assert.equal(buttons(host, "Retry").length, 1)
  await click(host.querySelector("#tab-lifecycle"))
  assert.equal(buttons(host, "Retry").length, 1, "the Lifecycle tab shows the error too, not a blank")
  await click(host.querySelector("#tab-forgotten"))
  assert.equal(buttons(host, "Retry").length, 1, "and so does Forget requests")
})

test("Memory: the first frame draws all seven state chips and the view it keeps; neither changes when the memories arrive", async () => {
  history.replaceState(null, "", "/memory")
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => { release = resolve })
  const memories = [
    { id: "mem_1", kind: "fact", status: "confirmed", text: "First", pinned: false, created_at: STAMP, updated_at: STAMP },
    { id: "mem_2", kind: "fact", status: "candidate", text: "Second", pinned: false, created_at: STAMP, updated_at: STAMP },
  ]
  const api = createApi("https://api.test", async (input) => {
    const url = new URL(String(input))
    if (url.pathname === "/v2/spaces") return json({ data: [SPACE] })
    if (url.pathname === "/v2/memories") {
      await gate
      return json({ data: memories })
    }
    return json({ data: [] })
  })
  const host = await mount("en", data.DataView, { api, lens: "memory" })
  const chips = () => [...host.querySelectorAll('.memory-states [role="radio"]')]
  const selectedView = () => host.querySelector('.memory-view-tabs [aria-selected="true"]')?.textContent
  assert.equal(chips().length, 7)
  assert.ok(chips().every((item) => item.querySelector(".segments-count")?.textContent === "–"))
  const first = selectedView()
  assert.equal(first, "List", "a few memories or many: the list while loading, with its skeleton rows")
  assert.ok(host.querySelector(".memory-table-pending"))
  await act(async () => { release() })
  await until("loaded", () => host.querySelector(".memory-table tbody tr") !== null)
  assert.equal(selectedView(), first, "the view does not switch after the first paint")
  assert.equal(chips().length, 7)
  const dormant = chips().find((item) => /^Dormant/u.test(item.textContent ?? ""))
  assert.ok(dormant)
  assert.equal((dormant as unknown as HTMLButtonElement).disabled, true, "a state with no memories is disabled, not removed")
})

test("Files: deleting only empty folders promises no trash and names the action", async () => {
  const { api, calls } = backend([{ id: "e1", path: "/a.md" }], ["/empty"])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("folder row", () => host.querySelector('input[aria-label="Select folder empty and everything in it"]') !== null)
  await click(checkbox(host, "Select folder empty and everything in it"))
  assert.match(text(host.querySelector(".pick-bar")), /1 folder, 0 files selected/u)
  await click(button(host.querySelector(".pick-bar") as Element, "Move to trash"))
  const panel = host.querySelector(".confirm-panel")
  assert.match(text(panel), /Delete 1 empty folder/u)
  assert.match(text(panel), /Empty folders are removed directly and do not go to the trash\./u)
  assert.doesNotMatch(text(panel), /restore them/u)
  assert.ok(buttons(panel as Element, "Delete folders").length === 1)
  await pause(CONFIRM_GUARD_MS + 20)
  await click(button(panel as Element, "Delete folders"))
  await until("request", () => calls.length === 1)
})

test("Files: the card shows the state once, rows in order with the file ID last; a failure reads as words without its code and offers no Reprocess", async () => {
  const { api } = backend([{ id: "e1", path: "/big.pdf", state: "failed", error: "document_too_large" }])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("table", () => host.querySelector('input[aria-label="Select big.pdf"]') !== null)
  await click(host.querySelector(".files-table tbody tr"))
  await until("card", () => host.querySelector(".detail") !== null)
  const card = host.querySelector(".detail") as HTMLElement
  assert.deepEqual([...card.querySelectorAll("dt")].map((item) => item.textContent), ["Path", "Status", "Size", "Created", "Modified", "File ID"])
  assert.match(text(card), /The file is larger than the processing limit\. Split it into smaller files\./u)
  assert.doesNotMatch(text(card), /document_too_large/u)
  assert.doesNotMatch(text(card), /text\/markdown/u)
  await act(async () => { await pause(100) })
  assert.equal(buttons(card, "Reprocess").length, 0, "the same bytes would fail again")
  assert.match(text(card), /Processing failed; no memories were extracted\./u)
  // The read call, behind its named link.
  await click(button(card, "Read this file through the API →"))
  assert.match(card.querySelector(".detail-read")?.textContent ?? "", /\/v2\/spaces\/spc_1\/files\?path=%2Fbig\.pdf/u)
})

test("Files: a file whose indexing failed gives the reason, says it is still found by its words, and offers Reprocess", async () => {
  const { api, calls } = backend([{ id: "e1", path: "/a.md", state: "failed", error: "embedding_unavailable", searchable: true }])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  await click(host.querySelector(".files-table tbody tr"))
  await until("write status", () => /finds it by its words only/u.test(text(host.querySelector(".detail") as HTMLElement)))
  const card = host.querySelector(".detail") as HTMLElement
  assert.match(text(card), /The embedding service did not answer or refused the request\./u)
  assert.doesNotMatch(text(card), /cannot be searched/u)
  await click(button(card, "Reprocess"))
  await until("reprocess", () => calls.includes("POST /v2/entries/e1/reprocess"))
})

test("Files: Escape with the Sources drawer open leaves the card; with nothing over it, Escape closes the card", async () => {
  const { api } = backend([{ id: "e1", path: "/a.md" }])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  await click(host.querySelector(".files-table tbody tr"))
  await until("card", () => host.querySelector(".detail") !== null)
  const drawer = document.createElement("aside")
  drawer.className = "chain-drawer"
  document.body.appendChild(drawer)
  await act(async () => { window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" })) })
  assert.ok(host.querySelector(".detail"), "the drawer is the top layer: the card stays")
  drawer.remove()
  await act(async () => { window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" })) })
  assert.equal(host.querySelector(".detail"), null)
})

test("Files: opening a file outlines no folder and folds nothing; Upload here only where the console writes files", async () => {
  const { api } = backend([{ id: "e1", path: "/notes/a.md" }], ["/notes"])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("table", () => host.querySelector('input[aria-label="Select a.md"]') !== null)
  const writes = host.querySelector(".write-bar") !== null
  const row = [...host.querySelectorAll(".files-table tbody tr")].find((item) => /a\.md/u.test(item.textContent ?? ""))
  await click(row)
  await until("card", () => host.querySelector(".detail") !== null)
  assert.equal(host.querySelector(".is-current"), null, "opening a file does not make its folder current")
  // The +/− marker folds on the first click.
  await click(host.querySelector(".dir-toggle"))
  assert.equal(host.querySelector(".dir-toggle")?.getAttribute("aria-expanded"), "false")
  assert.equal(host.querySelector('input[aria-label="Select a.md"]'), null)
  assert.equal(host.querySelector('button[aria-label="Upload files to /notes"]') !== null, writes, "Upload here exists exactly where the console writes files")
})

test("Files: the Trash tab is kept in the address", async () => {
  history.replaceState(null, "", "/files?tab=trash")
  const { api } = backend([{ id: "e1", path: "/a.md" }])
  const host = await mount("en", data.DataView, { api, lens: "files" })
  await until("trash", () => host.querySelector("#tab-trash")?.getAttribute("aria-selected") === "true")
  await click(host.querySelector("#tab-files"))
  assert.equal(location.search, "")
  await click(host.querySelector("#tab-trash"))
  assert.equal(location.search, "?tab=trash")
})

// ---- the Trash ----

function trashBackend(rows: readonly { id: string; path: string; by?: string }[], second: readonly { id: string; path: string }[] = []) {
  const calls: string[] = []
  const tomb = (row: { id: string; path: string; by?: string }) => ({
    id: row.id, space_id: SPACE.id, title: row.path, created_at: STAMP, updated_at: STAMP, file: null, knowledge: { state: "indexed" },
    trash: { deleted_at: STAMP, path: row.path, size: 2048, ...(row.by === undefined ? {} : { deleted_by: row.by }) },
  })
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = (init?.method ?? "GET").toUpperCase()
    const route = `${method} ${url.pathname}`
    calls.push(`${route}${url.search}`)
    if (route === "GET /v2/whoami") return json({ tenant_id: "t", principal: { id: "prn_me" }, effective_capabilities: [] })
    if (route === "GET /v2/team/members") return json({ data: [{ principal_id: "prn_lin", label: "lin", role: "member" }] })
    if (route === "GET /v2/entries") {
      return url.searchParams.get("cursor") === "next" ? json({ data: second.map(tomb) }) : json({ data: rows.map(tomb), ...(second.length > 0 ? { next_cursor: "next" } : {}) })
    }
    if (/^POST \/v2\/entries\/[^/]+\/restore$/u.test(route)) return json({ error: { code: "path_conflict", message: "taken" } }, 409)
    return json({ error: { code: "not_found", message: route } }, 404)
  }
  return { api: createApi("https://api.test", fetchImpl), calls }
}

const FULL = { trash: undefined, purge: undefined, deleteSpace: undefined }

test("Trash: no Deleted by column when nobody is recorded; names, You and API key when they are", async () => {
  let { api } = trashBackend([{ id: "t1", path: "/old/a.md" }])
  let host = await mount("en", trashPage.Trash, { api, space: SPACE, permissions: FULL, notify: () => undefined, onChanged: () => undefined })
  await until("rows", () => host.querySelectorAll("tbody tr").length === 1)
  assert.doesNotMatch(text(host.querySelector("thead")), /Deleted by/u)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  ;({ api } = trashBackend([{ id: "t1", path: "/old/a.md", by: "prn_me" }, { id: "t2", path: "/old/b.md", by: "prn_lin" }, { id: "t3", path: "/old/c.md", by: "key_abcdef0123456789" }]))
  host = await mount("en", trashPage.Trash, { api, space: SPACE, permissions: FULL, notify: () => undefined, onChanged: () => undefined })
  await until("names", () => /lin/u.test(text(host.querySelector("tbody"))) && /You/u.test(text(host.querySelector("tbody"))))
  assert.deepEqual([...host.querySelectorAll("tbody td.col-who")].map((item) => item.textContent).sort(), ["API key", "You", "lin"])
  assert.doesNotMatch(text(host), /prn_|key_abc/u)
})

test("Trash: a path a live file now takes is marked, and a failed restore names it; the first page shows at once and Load more reads the next", async () => {
  const { api, calls } = trashBackend([{ id: "t1", path: "/a.md" }, { id: "t2", path: "/old/b.md" }], [{ id: "t3", path: "/old/c.md" }])
  const notices: string[] = []
  const host = await mount("en", trashPage.Trash, {
    api, space: SPACE, permissions: FULL, notify: (notice: { text: string }) => { notices.push(notice.text) }, onChanged: () => undefined, livePaths: new Set(["/a.md"]),
  })
  await until("rows", () => host.querySelectorAll("tbody tr").length === 2)
  assert.equal(calls.filter((call) => call.startsWith("GET /v2/entries")).length, 1, "one page, not twenty")
  const taken = [...host.querySelectorAll("tbody tr")].find((row) => /\/a\.md/u.test(row.textContent ?? ""))
  assert.match(text(taken ?? null), /A file now exists at this path\./u)
  await click(host.querySelector('button[aria-label="Restore /a.md"]'))
  await until("notice", () => notices.length === 1)
  assert.equal(notices[0], "Not restored: a file now exists at /a.md.")
  await click(button(host, "Load more"))
  await until("second page", () => host.querySelectorAll("tbody tr").length === 3)
  assert.equal(buttons(host, "Load more").length, 0)
})

test("a memory's sources: a read under way when the card is mounted again still draws the file; a failed read is retried", async () => {
  let resolve: (entry: unknown) => void = () => undefined
  let reads = 0
  const api = {
    entry: (id: string) => {
      reads += 1
      if (id === "ent_flaky" && reads <= 2) return Promise.reject(new Error("network"))
      return new Promise((done) => { resolve = done })
    },
  }
  const props = { api, ids: ["ent_far"], entries: [], onSelect: () => undefined }
  // Mount, unmount before the read answers, mount again (what StrictMode does on every mount).
  await mount("en", board.MemorySources, props)
  act(() => { root?.unmount() })
  const host = await mount("en", board.MemorySources, props)
  assert.equal(reads, 1, "one read for the id, shared")
  assert.match(host.textContent ?? "", /Source not loaded/u)
  await act(async () => { resolve({ id: "ent_far", title: "Plan", file: { path: "/notes/plan.md" }, knowledge: { state: "indexed" } }) })
  await until("the file name", () => /plan\.md/u.test(host.textContent ?? ""))

  // A failed read is not kept for the tab: the next mount reads again.
  act(() => { root?.unmount() })
  const flaky = { ...props, ids: ["ent_flaky"] }
  const first = await mount("en", board.MemorySources, flaky)
  await act(async () => { await pause(10) })
  assert.match(first.textContent ?? "", /Source not loaded/u)
  act(() => { root?.unmount() })
  await mount("en", board.MemorySources, flaky)
  await act(async () => { await pause(10) })
  assert.equal(reads, 3, "the failed id was read again")
})

test("the memory list reads its next page when its foot scrolls into view: once per arrival, not while a page loads or after a failed read", async () => {
  const loads: string[] = []
  const observers: { readonly callback: (entries: readonly { readonly isIntersecting: boolean }[]) => void; disconnected: boolean }[] = []
  const saved = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver
  ;(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
    readonly entry: (typeof observers)[number]
    constructor(callback: (entries: readonly { readonly isIntersecting: boolean }[]) => void) {
      this.entry = { callback, disconnected: false }
      observers.push(this.entry)
    }
    observe() { /* the test calls the callback itself */ }
    disconnect() { this.entry.disconnected = true }
  }
  try {
    const fakeBoard = (loadingMore: string | undefined, error = "") => ({
      snapshot: { more: { memories: "cursor_1" } }, loadingMore, error, loadMore: (kind: string) => { loads.push(kind) },
    })
    const scrolled = async (intersecting: boolean) => {
      const live = observers.filter((observer) => !observer.disconnected)
      assert.equal(live.length, 1, "one observer for the foot")
      await act(async () => { live[0]?.callback([{ isIntersecting: intersecting }]) })
    }
    const host = await mount("en", data.ListFoot, { text: "100+ memories", board: fakeBoard(undefined), kind: "memories", auto: true })
    assert.match(host.textContent ?? "", /Lists load 100 items at a time/u)
    await scrolled(false)
    assert.deepEqual(loads, [], "out of view: nothing is read")
    await scrolled(true)
    assert.deepEqual(loads, ["memories"])
    act(() => { root?.unmount() })
    assert.equal(observers.every((observer) => observer.disconnected), true, "the observer stops with the list")
    await mount("en", data.ListFoot, { text: "100+ memories", board: fakeBoard("memories"), kind: "memories", auto: true })
    await scrolled(true)
    assert.deepEqual(loads, ["memories"], "a page that is loading is not asked for again")
    act(() => { root?.unmount() })
    await mount("en", data.ListFoot, { text: "100+ memories", board: fakeBoard(undefined, "The next page could not be read."), kind: "memories", auto: true })
    await scrolled(true)
    assert.deepEqual(loads, ["memories"], "after a failed read only Load more reads again")
    act(() => { root?.unmount() })
    // The file list keeps its button only.
    await mount("en", data.ListFoot, { text: "100 files", board: { ...fakeBoard(undefined), snapshot: { more: { entries: "cursor_1" } } }, kind: "entries" })
    assert.equal(observers.filter((observer) => !observer.disconnected).length, 0)
  } finally {
    ;(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = saved
  }
})

test("a page whose chunk cannot be read shows a reload notice instead of a blank console", async () => {
  const { PageBoundary } = await server.ssrLoadModule("/src/page-boundary.tsx") as typeof import("./page-boundary.tsx")
  const quiet = console.error
  console.error = () => undefined
  try {
    for (const [language, title, button] of [["en", "This page could not be loaded.", "Reload page"], ["zh", "此页面未能加载。", "重新加载页面"]] as const) {
      // What a tab opened before an update gets for a page chunk the new build no longer has.
      const Missing = lazy(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/Keys-old.js")))
      const Page = () => createElement(PageBoundary, null, createElement(Suspense, { fallback: null }, createElement(Missing)))
      const host = await mount(language, Page, {})
      await until("the reload notice", () => (host.textContent ?? "").includes(title))
      assert.equal(host.querySelector('[role="alert"]') !== null, true, "the notice is announced")
      assert.equal(buttons(host, button).length, 1)
      act(() => { root?.unmount() })
      root = undefined
    }
  } finally {
    console.error = quiet
  }
})

test("list feet: while the next batch loads, Load more keeps its label, is disabled and marked busy (files-loadmore-label)", async () => {
  const loads: string[] = []
  const fakeBoard = (loadingMore: string | undefined) => ({
    snapshot: { more: { entries: "cursor_1" } }, loadingMore, loadMore: (kind: string) => { loads.push(kind) },
  })
  const host = await mount("en", data.ListFoot, { text: "100 files", board: fakeBoard(undefined), kind: "entries" })
  const idle = button(host, "Load more")
  assert.equal(idle.disabled, false)
  assert.equal(idle.getAttribute("aria-busy"), "false")
  await click(idle)
  assert.deepEqual(loads, ["entries"])
  act(() => { root?.unmount() })
  const busyHost = await mount("en", data.ListFoot, { text: "100 files", board: fakeBoard("entries"), kind: "entries" })
  const busy = button(busyHost, "Load more")
  assert.equal(busy.disabled, true)
  assert.equal(busy.getAttribute("aria-busy"), "true")
  assert.equal(buttons(busyHost, "Loading…").length, 0)
  act(() => { root?.unmount() })
  const finder = { items: [{ id: "a" }], loading: true, error: "", hasMore: true, found: { n: 1, exact: false }, loadMore: () => undefined }
  const finderHost = await mount("zh", data.FinderFoot, { finder, text: "1+" })
  const more = button(finderHost, "加载更多")
  assert.equal(more.disabled, true)
  assert.equal(more.getAttribute("aria-busy"), "true")
})
