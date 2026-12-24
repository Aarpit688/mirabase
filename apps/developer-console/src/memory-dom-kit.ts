// What the Memory page's DOM tests share: a happy-dom window, the page loaded through Vite's module graph (so the page,
// the held store and the address are the same modules), and a fake engine that answers `GET /v2/memories` by the
// engine's rule (candidates and confirmed unless a `status` is asked for, 100 a page; the forgotten ones only under
// `status=forgotten`). `failing` holds what the engine refuses: a list by its status (`default` for the list without
// one), every `review` or `correct`, or the review of one memory (`review:<id>`).
import assert from "node:assert/strict"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import type { Api, Space } from "./api.ts"

type I18n = typeof import("./i18n.ts")
export type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

export const SPACE: Space = { id: "spc_1", name: "Docs", is_default: true, access_role: "owner", created_at: "2026-11-01T00:00:00Z" }
export const ENTRY = {
  id: "ent_a", space_id: SPACE.id, title: "plan.md", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z",
  file: { path: "/notes/plan.md", size: 1200, media_type: "text/markdown" }, knowledge: { state: "indexed" },
}
export type Row = Readonly<Record<string, unknown>> & { readonly id: string; readonly status: string; readonly text: string }
/** One memory; `at` orders them, newest highest, as the engine lists them. */
export const row = (id: string, status: string, text: string, at: number, extra: Readonly<Record<string, unknown>> = {}): Row => {
  const stamp = new Date(Date.parse("2026-11-01T00:00:00Z") + at * 60_000).toISOString()
  return { id, space_id: SPACE.id, kind: "fact", status, text, pinned: false, created_at: stamp, updated_at: stamp, ...extra }
}
export const many = (count: number, prefix: string, status: string, from = 0, extra: Readonly<Record<string, unknown>> = {}): readonly Row[] =>
  Array.from({ length: count }, (_unused, at) => row(`${prefix}${String(at)}`, status, `${prefix} number ${String(at)}`, from + at, extra))

export type Call = { readonly method: string; readonly path: string; readonly search: string; readonly body: unknown }
/** `wait`, when set, is asked before every answer: a promise holds that answer back. */
export type Gate = { wait?: (call: Call) => Promise<void> | undefined }
export type Engine = { readonly api: Api; readonly calls: Call[]; readonly memories: Row[]; readonly failing: Set<string>; readonly gate: Gate }

const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLAnchorElement", "HTMLIFrameElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver", "PopStateEvent", "dispatchEvent", "addEventListener", "removeEventListener",
  "ResizeObserver", "matchMedia", "scrollTo", "CSS", "getSelection",
] as const

export type Kit = Awaited<ReturnType<typeof memoryKit>>

/** Call once per test file, in `before`; `close` in `after`, `reset` in `beforeEach`. */
export async function memoryKit(name: string) {
  const window = new Window({ url: "https://console.test/memory", width: 1280, height: 900 })
  for (const key of DOM_GLOBALS) {
    const value = (window as unknown as Record<string, unknown>)[key]
    Object.defineProperty(globalThis, key, { value: typeof value === "function" && !/^[A-Z]/u.test(key) ? value.bind(window) : value, configurable: true, writable: true })
  }
  Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

  const { createRoot } = await import("react-dom/client")
  const server: ViteDevServer = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: `node_modules/.vite/test-${name}`, resolve: { conditions: ["mirabase-local"] }, ssr: { resolve: { conditions: ["mirabase-local"] } } })
  const i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  const { createApi } = await server.ssrLoadModule("/src/api.ts") as typeof import("./api.ts")
  const { resetSpaceStore } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts")
  const held = await server.ssrLoadModule("/src/shell/held.ts") as typeof import("./shell/held.ts")
  const needs = await server.ssrLoadModule("/src/shell/needs-store.ts") as typeof import("./shell/needs-store.ts")
  const notices = await server.ssrLoadModule("/src/shell/notice-store.ts") as typeof import("./shell/notice-store.ts")
  // The lazy parts are read ahead, so a test does not wait for a module to compile.
  await server.ssrLoadModule("/src/pages/memory/MemoryGraph.tsx")
  await server.ssrLoadModule("/src/layers/MemoryLife.tsx")
  await server.ssrLoadModule("/src/pages/memory/verbs.ts")
  const { Memory } = await server.ssrLoadModule("/src/pages/Memory.tsx") as { Memory: ComponentType<Props> }

  let root: Root | undefined
  const unmount = (): void => {
    if (root !== undefined) act(() => { root?.unmount() })
    root = undefined
  }
  const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
  const until = async (what: string, check: () => boolean): Promise<void> => {
    for (let i = 0; i < 80; i += 1) {
      if (check()) return
      await act(async () => { await pause(50) })
    }
    assert.fail(`timed out waiting for ${what}`)
  }

  function engine(rows: readonly Row[], options: { readonly capabilities?: readonly string[]; readonly entries?: readonly unknown[] } = {}): Engine {
    const calls: Call[] = []
    const memories = [...rows]
    const failing = new Set<string>()
    const gate: Gate = {}
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      const method = (init?.method ?? "GET").toUpperCase()
      const route = `${method} ${url.pathname}`
      const body = init?.body === undefined || init.body === null ? undefined : JSON.parse(String(init.body)) as unknown
      const call: Call = { method, path: url.pathname, search: url.search, body }
      calls.push(call)
      // A test holds an answer back to order two reads as it needs them.
      await gate.wait?.(call)
      if (route === "GET /v2/spaces") return json({ data: [SPACE] })
      if (route === "GET /v2/api-keys" || route === "GET /v2/audit/events" || route === "GET /v2/forget-requests") return json({ data: [] })
      if (route === "GET /v2/whoami") return json({ tenant_id: "t", principal: { id: "prn_me" }, effective_capabilities: options.capabilities ?? ["knowledge:read", "knowledge:write", "memory:confirm"] })
      if (route === `GET /v2/spaces/${SPACE.id}/tree`) return json({ data: [] })
      if (route === "GET /v2/entries") return json({ data: options.entries ?? [ENTRY] })
      if (route === `GET /v2/entries/${ENTRY.id}`) return json(ENTRY)
      const one = /^(GET|DELETE) \/v2\/memories\/([^/]+)$/u.exec(route)
      const review = /^POST \/v2\/memories\/([^/]+)\/(review|correct|restore)$/u.exec(route)
      const at = (id: string | undefined) => memories.findIndex((memory) => memory.id === decodeURIComponent(id ?? ""))
      if (review !== null) {
        const index = at(review[1])
        const now = memories[index]
        if (now === undefined) return json({ error: { code: "not_found", message: route } }, 404)
        if (failing.has(review[2] ?? "") || failing.has(`${review[2] ?? ""}:${now.id}`)) return json({ error: { code: "bad_gateway", message: "unexpected response" } }, 502)
        if (review[2] === "review") memories[index] = { ...now, status: (body as { decision: string }).decision === "reject" ? "rejected" : "confirmed" }
        else if (review[2] === "correct") memories[index] = { ...now, text: (body as { text: string }).text, status: "confirmed" }
        else { const { forgotten_at: _gone, ...rest } = now; memories[index] = rest as Row }
        return json(memories[index])
      }
      if (one !== null) {
        const index = at(one[2])
        const now = memories[index]
        if (now === undefined) return json({ error: { code: "not_found", message: route } }, 404)
        if (one[1] === "GET") return json(now)
        if (failing.has("forget") || failing.has(`forget:${now.id}`)) return json({ error: { code: "bad_gateway", message: "unexpected response" } }, 502)
        // An account memory is erased; any other one is kept as forgotten, and `restore` brings it back.
        const restorable = !now.id.startsWith("mem_")
        if (restorable) memories[index] = { ...now, forgotten_at: "2026-12-20T00:00:00.000Z" }
        else memories.splice(index, 1)
        return json({ memory_id: now.id, status: "forgotten", restorable })
      }
      if (route === "POST /v2/memories") {
        const made = row(`mem_new${String(memories.length)}`, "confirmed", (body as { text: string }).text, 9000 + memories.length, { kind: (body as { kind?: string }).kind ?? "decision", origin: "direct" })
        memories.push(made)
        return json(made, 201)
      }
      if (route === "GET /v2/memories") {
        const status = url.searchParams.get("status")
        if (failing.has(status ?? "default")) return json({ error: { code: "bad_gateway", message: "unexpected response" } }, 502)
        const q = url.searchParams.get("q")?.toLowerCase()
        const kind = url.searchParams.get("kind")
        const found = memories
          .filter((memory) => (memory["forgotten_at"] !== undefined) === (status === "forgotten"))
          .filter((memory) => (status === null ? memory.status === "candidate" || memory.status === "confirmed" : status === "forgotten" || memory.status === status))
          .filter((memory) => q === undefined || memory.text.toLowerCase().includes(q))
          .filter((memory) => kind === null || memory["kind"] === kind)
          .sort((a, b) => String(b["created_at"]).localeCompare(String(a["created_at"])))
        const from = Number(url.searchParams.get("cursor") ?? "0")
        const limit = Number(url.searchParams.get("limit") ?? "100")
        return json({ data: found.slice(from, from + limit), ...(from + limit < found.length ? { next_cursor: String(from + limit) } : {}) })
      }
      return json({ error: { code: "not_found", message: route } }, 404)
    }
    return { api: createApi("https://api.test", fetchImpl), calls, memories, failing, gate }
  }

  /** The page at an address, as the frame mounts it. The Space of the page is the one of the fake engine unless `space` says otherwise. */
  async function mount(api: Api, address: string, more: { readonly language?: Language; readonly space?: Space | undefined; readonly spaces?: "reading" | "none" | "ready"; readonly features?: ReadonlySet<string> } = {}): Promise<HTMLElement> {
    history.replaceState(null, "", address)
    const host = document.getElementById("root") as unknown as HTMLElement
    root = createRoot(host)
    const language = more.language ?? "en"
    const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
    // The page reads the address through a store: a component that renders it again on every change is all it needs.
    const props = { api, session: { role: "owner", email: "me@example.test" }, space: "space" in more ? more.space : SPACE, spaces: more.spaces ?? "ready", features: more.features ?? new Set<string>() }
    const node: ReactNode = createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, createElement(Memory, props))
    await act(async () => { root?.render(node) })
    return host
  }

  const rows = (host: HTMLElement): readonly HTMLElement[] => [...host.querySelectorAll("tbody tr[data-row]")] as unknown as HTMLElement[]
  const texts = (host: HTMLElement): readonly string[] => rows(host).map((line) => line.querySelector(".x-row-link")?.textContent ?? "")
  const button = (host: HTMLElement, label: string): HTMLButtonElement => {
    const found = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)
    assert.ok(found, `no button "${label}"`)
    return found as unknown as HTMLButtonElement
  }
  const click = async (target: Element): Promise<void> => { await act(async () => { (target as HTMLElement).click() }) }
  /** The count in the page bar. */
  const count = (host: HTMLElement): string => (host.querySelector(".x-pagebar-count")?.textContent ?? "").trim()
  /** Opens the filter picker of the bar; the options are in the document's menu until one is chosen. */
  const openPicker = async (host: HTMLElement): Promise<readonly HTMLElement[]> => {
    const face = host.querySelector(".x-filterbar .x-picker button")
    assert.ok(face, "no filter picker")
    await click(face as unknown as Element)
    return [...document.querySelectorAll('[role="menu"] [role="menuitemradio"]')] as unknown as HTMLElement[]
  }
  /** Chooses an option of the filter picker by its label. */
  const pick = async (host: HTMLElement, label: string): Promise<void> => {
    const option = (await openPicker(host)).find((item) => item.textContent?.trim() === label)
    assert.ok(option, `no option "${label}"`)
    await click(option as unknown as Element)
  }
  /** Moves to another address of the page, as Back or a link does. */
  const go = async (address: string): Promise<void> => {
    await act(async () => {
      history.pushState(null, "", address)
      dispatchEvent(new window.PopStateEvent("popstate") as unknown as Event)
    })
  }
  const press = async (key: string, target: Element = document.body as unknown as Element): Promise<void> => {
    await act(async () => { target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }) as unknown as Event) })
  }
  const type = async (field: Element, value: string): Promise<void> => {
    await act(async () => {
      const proto = field.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, value)
      field.dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event)
    })
  }

  return {
    window, server, engine, mount, until, pause, rows, texts, button, click, press, type, held, notices, count, openPicker, pick, go,
    reset: async () => {
      unmount()
      await held.flushHeld()
      notices.dismissNotice()
      // A move to another page forgets which rows were settled on this one.
      for (const path of ["/elsewhere", "/memory"]) {
        history.replaceState(null, "", path)
        dispatchEvent(new window.PopStateEvent("popstate") as unknown as Event)
      }
      needs.resetNeeds()
      resetSpaceStore()
      history.replaceState(null, "", "/memory")
      document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
    },
    close: async () => {
      unmount()
      await held.flushHeld()
      await pause(100)
      await server.close()
      await window.happyDOM.close()
    },
  }
}
