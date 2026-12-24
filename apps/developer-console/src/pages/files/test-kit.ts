/**
 * What the Files page's DOM tests share: a happy-dom window, the page loaded through Vite (so `instanceof ApiError`
 * sees one class), a fake engine that answers the routes the page reads, and the small steps of a test (mount, wait,
 * click, type). Import this file first: the window must exist before React's DOM is loaded.
 */
import assert from "node:assert/strict"
import { act, createElement, Fragment, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import type { Space, TrashedEntry } from "../../api.ts"
import type { Dossier } from "../../knowledge-api.ts"
import type { Entry, Memory, TreeItem } from "../../space-data.ts"

type I18n = typeof import("../../i18n.ts")
export type Language = import("../../i18n.ts").Language
export type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/files", width: 1440, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLAnchorElement", "HTMLIFrameElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver", "PopStateEvent", "CSS", "getSelection", "File", "DataTransfer",
] as const
for (const name of DOM_GLOBALS) {
  const value = (window as unknown as Record<string, unknown>)[name]
  if (value !== undefined) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}
if ((globalThis as { CSS?: { escape?: unknown } }).CSS?.escape === undefined) {
  Object.defineProperty(globalThis, "CSS", { value: { escape: (text: string) => text.replace(/["\\]/g, "\\$&") }, configurable: true, writable: true })
}
for (const name of ["dispatchEvent", "addEventListener", "removeEventListener"] as const) {
  Object.defineProperty(globalThis, name, { value: (window[name] as (...args: unknown[]) => unknown).bind(window), configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
Object.defineProperty(globalThis, "scrollTo", { value: () => undefined, configurable: true, writable: true })

/** The window's width as the style sheet's queries see it: 1440 unless a test narrows it. */
export const view = { width: 1440 }
Object.defineProperty(globalThis, "matchMedia", {
  configurable: true, writable: true,
  value: (query: string) => {
    const max = /max-width: (\d+)px/u.exec(query)
    return { get matches() { return max !== null && view.width <= Number(max[1]) }, addEventListener: () => undefined, removeEventListener: () => undefined }
  },
})
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

export const STAMP = "2026-12-20T10:00:00.000Z"
export const SPACE: Space = { id: "col_1", name: "Docs", is_default: true, access_role: "owner" } as Space

/** A ready Markdown file at `path`. */
export function fileOf(id: string, path: string, change: Partial<Entry> = {}): Entry {
  const name = path.slice(path.lastIndexOf("/") + 1)
  const type = name.endsWith(".pdf") ? "application/pdf" : name.endsWith(".csv") ? "text/csv" : name.endsWith(".docx") ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : name.endsWith(".png") ? "image/png" : "text/markdown"
  return {
    id, space_id: SPACE.id, title: name, created_at: STAMP, updated_at: STAMP,
    file: { path, size: 1200, media_type: type, modified_at: STAMP }, knowledge: { state: "indexed" }, ...change,
  } as Entry
}

export function treeOf(entries: readonly Entry[], folder: string): TreeItem[] {
  const prefix = folder === "/" ? "/" : `${folder}/`
  const items = new Map<string, TreeItem>()
  for (const entry of entries) {
    const path = entry.file?.path
    if (path === undefined || !path.startsWith(prefix)) continue
    const rest = path.slice(prefix.length)
    const name = rest.split("/")[0] ?? rest
    if (rest.includes("/")) items.set(name, { path: `${prefix}${name}`, name, kind: "dir", updated_at: STAMP })
    else items.set(name, { path, name, kind: "file", entry_id: entry.id, size_bytes: entry.file?.size ?? 0, media_type: entry.file?.media_type ?? "", modified_at: STAMP, updated_at: STAMP })
  }
  return [...items.values()]
}

export function dossierOf(entry: Entry, change: Partial<Dossier> = {}): Dossier {
  return {
    entry_id: entry.id, space_id: SPACE.id, version_id: "ver_3",
    stored_by: { versions: 3, data: [
      { version_id: "ver_3", written_at: "2026-12-20T10:00:00.000Z", operation: "update", key_name: "Claude Code" },
      { version_id: "ver_2", written_at: "2026-12-10T10:00:00.000Z", operation: "update" },
      { version_id: "ver_1", written_at: "2026-12-01T10:00:00.000Z", operation: "create" },
    ] },
    metadata: { title: entry.title, media_type: entry.file?.media_type ?? "", labels: {}, memory_exclude: false },
    processing: { knowledge_state: entry.knowledge.state, jobs: [], outputs: { chunks: 4, summary: "present", outline: 2, facts: { count: 2, confirmed: 1, candidate: 1, superseded: 0 } } },
    relations: [],
    usage: { window_days: 30, scope: "all", reads: { total: 6, by: [] }, retrievals: { total: 41, scanned: 41, by: [{ key_id: "key_1", key_name: "support-widget", count: 22, last_at: STAMP }, { key_id: "key_2", client_name: "Claude Code", key_name: "Dana", count: 19, last_at: STAMP }] }, memory_served: { count: 118 } },
    ...change,
  } as unknown as Dossier
}

export type EngineOptions = {
  readonly entries?: readonly Entry[]
  /** Entries per page of `GET /v2/entries`; the list goes on with a cursor while there are more. */
  readonly pageSize?: number
  readonly trash?: readonly TrashedEntry[]
  readonly dossiers?: Readonly<Record<string, Dossier>>
  readonly memories?: Readonly<Record<string, readonly Memory[]>>
  /** How many Entries the processing summary counts, system files among them (`GET spaces/{id}/processing`); absent: the route is 404. */
  readonly total?: number
  readonly capabilities?: readonly string[]
  /** Answers by `METHOD path`, checked first: a status is an error reply, a function answers itself. */
  readonly routes?: { [route: string]: number | { readonly status: number; readonly code: string } | ((url: URL, init: RequestInit | undefined) => Response | undefined) }
}

export type Kit = {
  readonly server: ViteDevServer
  readonly i18n: I18n
  readonly load: <T>(path: string) => Promise<T>
  readonly mount: (language: Language, component: unknown, props: Props) => Promise<HTMLElement>
  readonly unmount: () => void
  readonly reset: (url?: string) => void
  /** The text of the notice on screen, if there is one. */
  readonly notice: () => string | undefined
  /** Runs the Undo of the notice on screen; `false` when it has none. */
  readonly undo: () => boolean
  /** Several components side by side under one language, as the frame mounts the page and the dock. */
  readonly together: (...parts: readonly unknown[]) => unknown
  readonly engine: (options?: EngineOptions) => { readonly api: import("../../api.ts").Api; readonly requests: string[]; readonly bodies: { route: string; body: unknown }[]; readonly routes: NonNullable<EngineOptions["routes"]>; entries: Entry[] }
  readonly close: () => Promise<void>
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })

/** The local edition, whatever tree the tests run in; `own` takes the edition that tree builds. */
export async function startKit(name: string, edition: "local" | "own" = "local"): Promise<Kit> {
  const { createRoot } = await import("react-dom/client")
  const conditions = edition === "local" ? ["mirabase-local"] : []
  const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: `node_modules/.vite/test-${name}`, resolve: { conditions }, ssr: { resolve: { conditions } } })
  const load = async <T>(path: string): Promise<T> => await server.ssrLoadModule(path) as T
  const i18n = await load<I18n>("/src/i18n.ts")
  const { createApi } = await load<typeof import("../../api.ts")>("/src/api.ts")
  const spaceStore = await load<typeof import("../../space-store.ts")>("/src/space-store.ts")
  const notices = await load<typeof import("../../shell/notice-store.ts")>("/src/shell/notice-store.ts")
  const uploads = await load<typeof import("../../shell/upload-store.ts")>("/src/shell/upload-store.ts")
  const kept = await load<typeof import("../../shell/store.ts")>("/src/shell/store.ts")
  let root: Root | undefined
  const unmount = () => { if (root !== undefined) act(() => { root?.unmount() }); root = undefined }
  const reset = (url = "/files") => {
    unmount()
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
    kept.clearStore()
    for (const item of uploads.uploadQueue().items) uploads.clearUploads(item.id)
    notices.dismissNotice()
    uploads.askUpload(undefined)
    localStorage.clear()
    kept.bindStore("acct_test", localStorage as unknown as Parameters<typeof kept.bindStore>[1])
    history.replaceState(null, "", url)
    spaceStore.resetSpaceStore()
  }
  const mount = async (language: Language, component: unknown, props: Props): Promise<HTMLElement> => {
    const host = document.getElementById("root") as unknown as HTMLElement
    const context = i18n.LanguageContext as Context<{ language: Language; t: import("../../i18n.ts").Translate; setLanguage: (language: Language) => void }>
    const node: ReactNode = createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, createElement(component as ComponentType<Props>, props))
    root = createRoot(host)
    await act(async () => { root?.render(node) })
    return host
  }
  const engine = (options: EngineOptions = {}) => {
    const requests: string[] = []
    const bodies: { route: string; body: unknown }[] = []
    const routes = { ...options.routes }
    const state = { entries: [...(options.entries ?? [])] }
    const size = options.pageSize ?? 100
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      const route = `${(init?.method ?? "GET").toUpperCase()} ${url.pathname}`
      requests.push(`${route}${url.search}`)
      if (typeof init?.body === "string") { try { bodies.push({ route, body: JSON.parse(init.body) }) } catch { bodies.push({ route, body: init.body }) } }
      // `METHOD *` answers every path of a method that has no route of its own.
      const special = routes[route] ?? routes[`${(init?.method ?? "GET").toUpperCase()} *`]
      if (typeof special === "number") return json({ error: { code: "bad_gateway", message: "unexpected response" } }, special)
      if (typeof special === "function") { const answer = special(url, init); if (answer !== undefined) return answer }
      else if (special !== undefined) return json({ error: { code: special.code, message: special.code } }, special.status)
      const entry = /^\/v2\/entries\/([^/]+)/u.exec(url.pathname)?.[1]
      if (route === "GET /v2/whoami") return json({ tenant_id: "t", principal: { id: "prn_me" }, effective_capabilities: options.capabilities ?? ["knowledge:read", "knowledge:write", "knowledge:manage"] })
      if (route === "GET /v2/team/members") return json({ data: [{ principal_id: "prn_dana", label: "Dana" }] })
      if (route === `GET /v2/spaces/${SPACE.id}/tree` && url.searchParams.get("recursive") === "true") {
        const under = `${url.searchParams.get("path") ?? ""}/`
        return json({ data: state.entries.filter((item) => (item.file?.path ?? "").startsWith(under)).map((item) => ({ path: item.file?.path, name: item.title, kind: "file", entry_id: item.id, updated_at: STAMP })) })
      }
      if (route === `GET /v2/spaces/${SPACE.id}/tree`) return json({ data: treeOf(state.entries, url.searchParams.get("path") ?? "/") })
      if (route === `GET /v2/spaces/${SPACE.id}/processing`) return options.total === undefined ? json({ error: { code: "not_found", message: route } }, 404) : json({ space_id: SPACE.id, counts: { queued: 0, processing: 0, indexed: options.total, failed: 0 } })
      if (route === "GET /v2/entries" && url.searchParams.get("trashed") === "true") return json({ data: options.trash ?? [] })
      if (route === "GET /v2/entries") {
        const q = url.searchParams.get("q")?.toLowerCase()
        const wanted = url.searchParams.get("state")
        const all = state.entries.filter((item) => (q === undefined || (item.file?.path ?? item.title).toLowerCase().includes(q)) && (wanted === null || item.knowledge.state === wanted))
        const from = Number(url.searchParams.get("cursor") ?? "0")
        const page = all.slice(from, from + size)
        return json({ data: page, ...(from + size < all.length ? { next_cursor: String(from + size) } : {}) })
      }
      if (route === "GET /v2/memories") return json({ data: options.memories?.[url.searchParams.get("entry_id") ?? ""] ?? [] })
      if (entry !== undefined && route === `GET /v2/entries/${entry}/dossier`) {
        const dossier = options.dossiers?.[entry]
        return dossier === undefined ? json({ error: { code: "not_found", message: route } }, 404) : json(dossier)
      }
      if (entry !== undefined && route === `GET /v2/entries/${entry}`) {
        const found = state.entries.find((item) => item.id === entry)
        return found === undefined ? json({ error: { code: "not_found", message: route } }, 404) : json(found)
      }
      if (entry !== undefined && route === `DELETE /v2/entries/${entry}`) { state.entries = state.entries.filter((item) => item.id !== entry); return new Response(null, { status: 204 }) }
      if (route === `POST /v2/spaces/${SPACE.id}/tree/operations`) {
        const operations = (bodies.at(-1)?.body as { operations?: { op: string; path?: string; from?: string; to?: string }[] }).operations ?? []
        for (const operation of operations) {
          if (operation.op === "delete") state.entries = state.entries.filter((item) => item.file?.path !== operation.path && !(item.file?.path ?? "").startsWith(`${operation.path ?? ""}/`))
          if (operation.op === "move") state.entries = state.entries.map((item) => (item.file?.path === operation.from ? { ...item, file: { ...item.file, path: operation.to ?? "" } } as Entry : item))
        }
        return json({ results: operations.map((operation) => ({ op: operation.op, path: operation.path ?? operation.to, status: "ok", delete_batch_id: "batch_1" })), delete_batch_id: "batch_1" })
      }
      return json({ error: { code: "not_found", message: route } }, 404)
    }
    return { api: createApi("https://api.test", fetchImpl), requests, bodies, routes, get entries() { return state.entries }, set entries(next: Entry[]) { state.entries = next } }
  }
  const together = (...parts: readonly unknown[]) => (props: Props) => createElement(Fragment, null, ...parts.map((part, index) => createElement(part as ComponentType<Props>, { key: String(index), ...props })))
  return { server, i18n, load, mount, unmount, reset, together, engine, notice: () => notices.currentNotice()?.text, undo: () => notices.undoNotice(), close: async () => { unmount(); await server.close(); await window.happyDOM.close() } }
}

export const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })

export async function until(what: string, check: () => boolean, tries = 80): Promise<void> {
  for (let i = 0; i < tries; i += 1) {
    if (check()) return
    await act(async () => { await pause(25) })
  }
  assert.fail(`timed out waiting for ${what}\n${document.body.textContent?.replace(/\s+/g, " ").slice(0, 1500) ?? ""}`)
}

export const text = (host: ParentNode = document.body): string => (host.textContent ?? "").replace(/\s+/g, " ").trim()

/** The first button or link whose text or accessible name is `label`. */
export function control(label: string, host: ParentNode = document.body): HTMLElement {
  const found = [...host.querySelectorAll("button, a, [role=menuitem], [role=tab]")].find((item) => item.textContent?.replace(/\s+/g, " ").trim() === label || item.getAttribute("aria-label") === label)
  assert.ok(found, `no control "${label}" in: ${text(host).slice(0, 600)}`)
  return found as unknown as HTMLElement
}
export const has = (label: string, host: ParentNode = document.body): boolean =>
  [...host.querySelectorAll("button, a, [role=menuitem], [role=tab]")].some((item) => item.textContent?.replace(/\s+/g, " ").trim() === label || item.getAttribute("aria-label") === label)

/** The item of the open menu whose label is `label` (an item may carry its key after the label). */
export function menuItem(label: string): HTMLElement {
  const items = [...document.querySelectorAll('[role="menuitem"]')]
  const found = items.find((item) => item.textContent?.trim() === label) ?? items.find((item) => item.textContent?.trim().startsWith(label))
  assert.ok(found, `no menu item "${label}" among: ${items.map((item) => item.textContent?.trim()).join(" | ")}`)
  return found as unknown as HTMLElement
}

export async function click(target: Element): Promise<void> {
  await act(async () => { target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }) as unknown as Event) })
}

export async function key(target: Element, name: string, init: KeyboardEventInit = {}): Promise<void> {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }) as unknown as Event) })
}

/** Types into a field the way React hears it. */
export async function type(field: Element, value: string): Promise<void> {
  const input = field as unknown as HTMLInputElement
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input) as object, "value")?.set
    if (setter !== undefined) setter.call(input, value)
    else input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }) as unknown as Event)
  })
}

/** The rows of the list as their names, in order. */
export const rowNames = (host: ParentNode = document.body): string[] => [...host.querySelectorAll("tr[data-row] a.x-row-link")].map((link) => link.textContent?.trim() ?? "")
export const rowOf = (name: string, host: ParentNode = document.body): HTMLElement => {
  const row = [...host.querySelectorAll("tr[data-row]")].find((item) => item.querySelector("a.x-row-link")?.textContent?.trim() === name)
  assert.ok(row, `no row "${name}" among: ${rowNames(host).join(", ")}`)
  return row as unknown as HTMLElement
}

export const PAGE_PROPS = { session: { role: "owner" }, space: SPACE, spaces: "ready", features: new Set(["knowledge_map"]) } as const
