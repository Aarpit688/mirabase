import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import { createApi, type Api, type Space } from "./api.ts"

// Reading a file in the console: the preview in place of the list, per type, with versions, a diff, a download and the
// keyboard. Real clicks, real requests to a fake engine; the environment is the one `file-writes-dom.test.ts` uses. The
// pages load the local edition (`#edition` resolves to `edition/local.tsx`), which reads files; the case without it
// switches `fileReads` off on that same object.

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/files", width: 1280, height: 900, settings: { disableIframePageLoading: true } })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLIFrameElement", "Text", "Event",
  "KeyboardEvent", "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver", "PopStateEvent", "dispatchEvent", "addEventListener", "removeEventListener",
] as const
for (const name of DOM_GLOBALS) {
  const value = (window as unknown as Record<string, unknown>)[name]
  Object.defineProperty(globalThis, name, { value: typeof value === "function" && !/^[A-Z]/u.test(name) ? value.bind(window) : value, configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// Object URLs: made and revoked are recorded, with the type the Blob was given.
const made: { url: string; type: string; size: number }[] = []
const revoked: string[] = []
URL.createObjectURL = (blob: Blob | MediaSource) => {
  const url = `blob:https://console.test/${String(made.length + 1)}`
  made.push({ url, type: (blob as Blob).type, size: (blob as Blob).size })
  return url
}
URL.revokeObjectURL = (url: string) => { revoked.push(url) }

let server: ViteDevServer
let resetSpaceStore: () => void = () => {}
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let pages: { DataView: ComponentType<Props>; FilePreview: ComponentType<Props>; ChainHost: ComponentType<Props>; SourceLink: ComponentType<Props> }
let edition: { fileReads: boolean }
type OfficeRuntime = typeof import("./office/office-runtime.ts")
let office: OfficeRuntime["officeRuntime"]
let realOpen: OfficeRuntime["officeRuntime"]["open"]

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-file-preview-dom", resolve: { conditions: ["mirabase-local"] }, ssr: { resolve: { conditions: ["mirabase-local"] } } })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ resetSpaceStore } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts"))
  ;({ edition } = await server.ssrLoadModule("/src/edition/local.tsx") as { edition: { fileReads: boolean } })
  ;({ officeRuntime: office } = await server.ssrLoadModule("/src/office/office-runtime.ts") as OfficeRuntime)
  realOpen = office.open
  const data = await server.ssrLoadModule("/src/pages/DataView.tsx") as { DataView: ComponentType<Props> }
  const preview = await server.ssrLoadModule("/src/file-preview.tsx") as { FilePreview: ComponentType<Props> }
  const chain = await server.ssrLoadModule("/src/pages/SourceChain.tsx") as { ChainHost: ComponentType<Props>; SourceLink: ComponentType<Props> }
  pages = { DataView: data.DataView, FilePreview: preview.FilePreview, ChainHost: chain.ChainHost, SourceLink: chain.SourceLink }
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
  resetSpaceStore()
  made.length = 0
  revoked.length = 0
  edition.fileReads = true
  office.open = realOpen
  history.replaceState(null, "", "/files")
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
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 60; i += 1) {
    if (check()) return
    await act(async () => { await pause(50) })
  }
  assert.fail(`timed out waiting for ${what}`)
}
function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)
  assert.ok(found, `no button "${label}"`)
  return found as unknown as HTMLButtonElement
}
const hasButton = (host: HTMLElement, label: string) => [...host.querySelectorAll("button")].some((item) => item.textContent?.trim() === label)
async function click(target: Element): Promise<void> { await act(async () => { (target as HTMLElement).click() }) }
async function key(target: Element | null, name: string): Promise<void> {
  await act(async () => { target?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })) })
}
async function pick(select: HTMLSelectElement, value: string): Promise<void> {
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
}
const text = (host: Element): string => host.textContent ?? ""
const focused = (): Element | null => document.activeElement
const bytes = (value: string) => new TextEncoder().encode(value)

// ---- a fake engine ----

const SPACE: Space = { id: "spc_1", name: "Notes", is_default: true, access_role: "owner", created_at: "2026-11-01T00:00:00Z" }
const STAMP = "2026-12-03T08:00:00Z"
type Doc = {
  readonly id: string; readonly path: string; readonly type: string; readonly size: number; readonly state?: string; readonly error?: { code: string; message: string }
  /** More of the Entry as the engine reads it (summary, access, file.modified_at, …). */
  readonly extra?: Readonly<Record<string, unknown>>; readonly modified?: string
}
const DOCS: Record<string, Doc> = {
  md: { id: "ent_md", path: "/notes/readme.md", type: "text/markdown", size: 300 },
  html: { id: "ent_html", path: "/notes/page.html", type: "text/html", size: 120 },
  svg: { id: "ent_svg", path: "/notes/logo.svg", type: "image/svg+xml", size: 120 },
  png: { id: "ent_png", path: "/notes/pic.png", type: "image/png", size: 2048 },
  bigpng: { id: "ent_bigpng", path: "/notes/huge.png", type: "image/png", size: 30 * 1024 * 1024 },
  bigtxt: { id: "ent_bigtxt", path: "/notes/log.txt", type: "text/plain", size: 3 * 1024 * 1024 },
  pdf: { id: "ent_pdf", path: "/notes/paper.pdf", type: "application/pdf", size: 4096 },
  mp3: { id: "ent_mp3", path: "/notes/talk.mp3", type: "audio/mpeg", size: 4096 },
  mp4: { id: "ent_mp4", path: "/notes/clip.mp4", type: "video/mp4", size: 4096 },
  docx: { id: "ent_docx", path: "/notes/plan.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 4096, state: "readable" },
  pptx: { id: "ent_pptx", path: "/notes/deck.pptx", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", size: 4096 },
  xlsx: { id: "ent_xlsx", path: "/notes/budget.xlsx", type: "application/octet-stream", size: 4096 },
  bigdocx: { id: "ent_bigdocx", path: "/notes/huge.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 60 * 1024 * 1024 },
  odt: { id: "ent_odt", path: "/notes/plan.odt", type: "application/vnd.oasis.opendocument.text", size: 4096, state: "readable" },
  csv: { id: "ent_csv", path: "/notes/sales.csv", type: "text/csv", size: 200 },
  bigcsv: { id: "ent_bigcsv", path: "/notes/all.csv", type: "text/csv", size: 5 * 1024 * 1024 },
  report: {
    id: "ent_report", path: "/notes/report.txt", type: "text/plain", size: 900, modified: "2026-12-02T09:30:00Z",
    extra: { created_at: "2026-11-20T10:00:00Z", updated_at: "2026-12-05T11:00:00Z", summary: "Quarterly numbers, by region.", source_type: "file", access: { role: "editor", capabilities: [] } },
  },
  bad: { id: "ent_bad", path: "/notes/broken.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 4096, state: "failed", error: { code: "parse_failed", message: "could not parse" } },
}
const entryOf = (doc: Doc) => ({
  id: doc.id, space_id: SPACE.id, title: doc.path.split("/").at(-1), created_at: STAMP, updated_at: STAMP,
  file: { path: doc.path, size: doc.size, media_type: doc.type, ...(doc.modified === undefined ? {} : { modified_at: doc.modified }) },
  knowledge: { state: doc.state ?? "indexed", ...(doc.error === undefined ? {} : { error: doc.error }) },
  ...doc.extra,
})
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })
const failure = (status: number, code: string) => json({ error: { code, message: code } }, status)
const VERSIONS = [
  { id: "ver_new", entry_id: "x", status: "published", updated_from: "ver_old", created_at: "2026-12-03T08:00:00Z" },
  { id: "ver_old", entry_id: "x", status: "published", created_at: "2026-12-01T08:00:00Z" },
]

type Call = { readonly method: string; readonly path: string; readonly search: string }

/** One Space with `docs`; `answer` sees the content, versions and diff reads first and may answer them. */
function backend(answer: (url: URL) => Response | undefined | Promise<Response | undefined> = () => undefined, options: { readonly dossier?: boolean } = {}) {
  const calls: Call[] = []
  const docs = Object.values(DOCS)
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = (init?.method ?? "GET").toUpperCase()
    calls.push({ method, path: url.pathname, search: url.search })
    const own = await answer(url)
    if (own !== undefined) return own
    const route = `${method} ${url.pathname}`
    if (route === "GET /v2/spaces") return json({ data: [SPACE] })
    if (route === "GET /v2/whoami") return json({ tenant_id: "t", principal: { id: "prn_me" }, effective_capabilities: ["knowledge:read", "knowledge:write", "knowledge:manage"] })
    if (route === "GET /v2/api-keys" || route === "GET /v2/audit/events" || route === "GET /v2/memories") return json({ data: [] })
    if (route === `GET /v2/spaces/${SPACE.id}/tree`) {
      return json({ data: docs.map((doc) => ({ path: doc.path, name: doc.path.split("/").at(-1), kind: "file", updated_at: STAMP, entry_id: doc.id, size_bytes: doc.size, media_type: doc.type })) })
    }
    if (route === "GET /v2/entries") return json({ data: docs.map(entryOf) })
    const one = /^GET \/v2\/entries\/([^/]+)$/u.exec(route)
    if (one !== null) {
      const doc = docs.find((item) => item.id === one[1])
      return doc === undefined ? failure(404, "not_found") : json(entryOf(doc))
    }
    if (/^GET \/v2\/entries\/[^/]+\/processing$/u.test(route)) return json({ entry_id: "x", version_id: "v", status: "published", knowledge_state: "indexed" })
    if (/^GET \/v2\/entries\/[^/]+\/dossier$/u.test(route)) return options.dossier === true ? json(dossier()) : failure(404, "not_found")
    if (/^GET \/v2\/entries\/[^/]+\/versions$/u.test(route)) return json({ data: VERSIONS })
    return failure(404, "not_found")
  }
  return { api: createApi("https://api.test", fetchImpl), calls }
}
function dossier() {
  return {
    metadata: { title: "x" }, stored_by: { versions: 2, data: [{ version_id: "ver_new", written_at: "2026-12-03T08:00:00Z", operation: "update" }, { version_id: "ver_old", written_at: "2026-12-01T08:00:00Z", operation: "create" }] },
    processing: { outputs: { facts: { count: 0 } } }, usage: { retrievals: { total: 0 } },
  }
}
const contentOf = (url: URL, type: string, body: Uint8Array<ArrayBuffer> | string, headers: Record<string, string> = {}): Response | undefined =>
  url.pathname.endsWith("/content") && url.searchParams.get("view") === "raw"
    ? new Response(body, { headers: { "content-type": "application/octet-stream", "x-mirabase-upstream-type": type, ...headers } })
    : undefined
const textWindow = (url: URL, text: string, window?: object): Response | undefined =>
  url.pathname.endsWith("/content") && url.searchParams.get("view") === "text" ? json({ text, ...(window === undefined ? {} : { content_window: window }) }) : undefined

function entryFor(doc: Doc): unknown { return entryOf(doc) }
async function showFile(doc: Doc, api: Api, extra: Props = {}, language: Language = "en"): Promise<HTMLElement> {
  return mount(language, pages.FilePreview, { api, entry: entryFor(doc), version: undefined, onVersion: () => undefined, onClose: () => undefined, ...extra })
}

// ---- what is drawn, by type ----

test("Markdown: HTML and scripts stay text, a javascript link has no href, and Source shows the file as written", async () => {
  const source = "# Title\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) and [ok](https://example.com)\n"
  const { api } = backend((url) => contentOf(url, "text/markdown", source))
  const host = await showFile(DOCS.md as Doc, api)
  await until("rendered", () => host.querySelector(".md") !== null)
  assert.equal(host.querySelector("script"), null)
  assert.equal(host.querySelector("img"), null)
  const links = [...host.querySelectorAll(".md a")]
  assert.equal(host.querySelector('a[href^="javascript"]'), null)
  assert.equal(links.find((link) => link.textContent === "x")?.getAttribute("href") ?? null, null)
  assert.equal(links.find((link) => link.textContent === "ok")?.getAttribute("href"), "https://example.com/")
  await click(button(host, "Source"))
  assert.equal(host.querySelector(".md"), null)
  assert.equal(host.querySelector("pre.preview-text")?.textContent, source)
  assert.equal(button(host, "Source").getAttribute("aria-pressed"), "true")
})

test("HTML and SVG files are shown as source only: no frame, no picture, no object URL", async () => {
  for (const [doc, type, source] of [[DOCS.html, "text/html", "<h1>hi</h1><script>alert(1)</script>"], [DOCS.svg, "image/svg+xml", '<svg onload="alert(1)"></svg>']] as const) {
    const { api } = backend((url) => contentOf(url, type, source))
    const host = await showFile(doc as Doc, api)
    await until("source", () => host.querySelector("pre.preview-text") !== null)
    assert.equal(host.querySelector("pre.preview-text")?.textContent, source)
    for (const tag of ["iframe", "img", "script", "h1", "svg", "object", "embed"]) assert.equal(host.querySelector(tag), null, `${type}: no <${tag}>`)
    assert.equal(made.length, 0, `${type}: no object URL`)
    act(() => { root?.unmount() })
    root = undefined
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  }
})

test("PNG: the picture is a blob of the allowlisted type (the header said octet-stream); it is revoked when the preview closes", async () => {
  const { api, calls } = backend((url) => contentOf(url, "image/png", new Uint8Array([137, 80, 78, 71])))
  const host = await showFile(DOCS.png as Doc, api)
  await until("image", () => host.querySelector("img") !== null)
  const picture = host.querySelector("img") as unknown as HTMLImageElement
  assert.ok(picture.getAttribute("src")?.startsWith("blob:"))
  assert.equal(picture.getAttribute("alt"), "pic.png")
  assert.deepEqual(made.map((item) => item.type), ["image/png"])
  assert.equal(calls.some((call) => call.search.includes("view=text")), false, "the recognized text is read only when it is opened")
  act(() => { root?.unmount() })
  root = undefined
  assert.deepEqual(revoked, [made[0]?.url])
})

test("A 30 MiB picture is not requested: it says why and offers the download", async () => {
  const { api, calls } = backend()
  const host = await showFile(DOCS.bigpng as Doc, api)
  await until("note", () => /more than the 20\.0 MiB|more than the 20 MiB/u.test(text(host)))
  assert.match(text(host), /30\.0 MiB|30 MiB/u)
  assert.equal(calls.some((call) => call.path.endsWith("/content") && call.search.includes("view=raw")), false)
  assert.equal(host.querySelector("img"), null)
  assert.ok(hasButton(host, "Download"))
})

test("A 3 MiB text file is read as extracted text in windows; Show more asks from next_offset", async () => {
  const { api, calls } = backend((url) => {
    const offset = Number(url.searchParams.get("offset"))
    return textWindow(url, offset === 0 ? "first window " : "second window", offset === 0
      ? { offset: 0, returned_chars: 100000, total_chars: 150000, truncated: true, next_offset: 100000 }
      : { offset: 100000, returned_chars: 50000, total_chars: 150000, truncated: false })
  })
  const host = await showFile(DOCS.bigtxt as Doc, api)
  await until("first window", () => text(host).includes("first window"))
  assert.equal(calls.some((call) => call.search.includes("view=raw")), false, "a large text is never read as bytes")
  assert.match(text(host), /100,000 of 150,000 characters shown/u)
  await click(button(host, "Show more"))
  await until("second window", () => text(host).includes("first window second window"))
  assert.ok(calls.some((call) => call.search.includes("offset=100000")))
  assert.match(text(host), /150,000 of 150,000 characters shown/u)
  assert.equal(hasButton(host, "Show more"), false)
})

test("A Show more still in flight when processing moves on does not overwrite the reloaded window", async () => {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => { release = resolve })
  let reads = 0
  const { api } = backend(async (url) => {
    if (url.searchParams.get("view") !== "text") return undefined
    if (Number(url.searchParams.get("offset")) > 0) {
      await gate
      return textWindow(url, "stale tail", { offset: 100000, returned_chars: 10, total_chars: 100010, truncated: false })
    }
    reads += 1
    return reads === 1
      ? textWindow(url, "old window ", { offset: 0, returned_chars: 100000, total_chars: 150000, truncated: true, next_offset: 100000 })
      : textWindow(url, "fresh window", { offset: 0, returned_chars: 12, total_chars: 12, truncated: false })
  })
  const doc = DOCS.bigtxt as Doc
  const host = await showFile(doc, api)
  await until("first window", () => text(host).includes("old window"))
  await click(button(host, "Show more"))
  await act(async () => {
    root?.render(withLanguage("en", createElement(pages.FilePreview, {
      api, entry: entryFor({ ...doc, state: "readable" }), version: undefined, onVersion: () => undefined, onClose: () => undefined,
    })))
  })
  await until("reloaded window", () => text(host).includes("fresh window"))
  await act(async () => { release(); await pause(100) })
  assert.ok(text(host).includes("fresh window"))
  assert.equal(text(host).includes("stale tail"), false)
  assert.equal(text(host).includes("old window"), false)
})

test("PDF: a titled frame on a blob, a link that opens it in a tab, and its text on request", async () => {
  const { api } = backend((url) => contentOf(url, "application/pdf", bytes("%PDF-1.4")) ?? textWindow(url, "page one text"))
  const host = await showFile(DOCS.pdf as Doc, api)
  await until("frame", () => host.querySelector("iframe") !== null)
  const frame = host.querySelector("iframe") as unknown as HTMLIFrameElement
  assert.equal(frame.getAttribute("title"), "paper.pdf")
  assert.ok(frame.getAttribute("src")?.startsWith("blob:"))
  assert.equal(frame.hasAttribute("sandbox"), false)
  const tab = [...host.querySelectorAll("a")].find((link) => link.textContent === "Open in a new tab")
  assert.equal(tab?.getAttribute("href"), frame.getAttribute("src"))
  assert.equal(tab?.getAttribute("target"), "_blank")
  assert.equal(made[0]?.type, "application/pdf")
  await click(button(host, "Extracted text"))
  await until("text", () => text(host).includes("page one text"))
})

test("Audio and video: a player on a blob, the transcript underneath", async () => {
  for (const [doc, type, tag] of [[DOCS.mp3, "audio/mpeg", "audio"], [DOCS.mp4, "video/mp4", "video"]] as const) {
    const { api } = backend((url) => contentOf(url, type, bytes("data")) ?? textWindow(url, `words of the ${tag}`))
    const host = await showFile(doc as Doc, api)
    await until(tag, () => host.querySelector(tag) !== null)
    assert.ok(host.querySelector(tag)?.getAttribute("src")?.startsWith("blob:"))
    assert.equal(host.querySelector(tag)?.hasAttribute("controls"), true)
    await until("transcript", () => text(host).includes(`words of the ${tag}`))
    assert.match(text(host), /Transcript/u)
    act(() => { root?.unmount() })
    root = undefined
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  }
})

test("A picture's Recognized text reads view=recognized; where nothing was recognized, its extracted text", async () => {
  const { api, calls } = backend((url) => contentOf(url, "image/png", new Uint8Array([137, 80, 78, 71]))
    ?? (url.searchParams.get("view") === "recognized" ? json({ text: "STOP <b>here</b>" }) : undefined))
  const host = await showFile(DOCS.png as Doc, api)
  await until("image", () => host.querySelector("img") !== null)
  await click(button(host, "Recognized text"))
  await until("recognized", () => text(host).includes("STOP <b>here</b>"))
  assert.equal(host.querySelector("b"), null, "text, not HTML")
  assert.ok(calls.some((call) => call.search === "?view=recognized"))
  assert.equal(calls.some((call) => call.search.includes("view=text")), false)

  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const none = backend((url) => contentOf(url, "image/png", new Uint8Array([137, 80, 78, 71]))
    ?? (url.searchParams.get("view") === "recognized" ? failure(422, "view_not_available") : textWindow(url, "caption from the file")))
  const again = await showFile(DOCS.png as Doc, none.api)
  await until("image", () => again.querySelector("img") !== null)
  await click(button(again, "Recognized text"))
  await until("extracted", () => text(again).includes("caption from the file"))
})

// ---- tables ----

test("CSV: a table of text cells with a header row; Source shows the file as written", async () => {
  const source = 'region,total\nNorth,"1,200"\n"<img src=x onerror=alert(1)>",=SUM(A1)\n'
  const { api } = backend((url) => contentOf(url, "text/csv", source))
  const host = await showFile(DOCS.csv as Doc, api)
  await until("table", () => host.querySelector(".table-grid table") !== null)
  assert.deepEqual([...host.querySelectorAll(".table-grid thead th")].map((cell) => cell.textContent), ["", "region", "total"])
  assert.deepEqual([...host.querySelectorAll(".table-grid tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent)), [
    ["North", "1,200"], ["<img src=x onerror=alert(1)>", "=SUM(A1)"],
  ])
  assert.equal(host.querySelector(".table-grid img"), null)
  assert.equal(button(host, "Table").getAttribute("aria-pressed"), "true")
  await click(button(host, "Source"))
  assert.equal(host.querySelector(".table-grid"), null)
  assert.equal(host.querySelector("pre.preview-text")?.textContent, source)
})

test("A CSV with a very wide header draws only the first columns and says how many there are", async () => {
  const source = `${Array.from({ length: 5000 }, (_, index) => `c${String(index)}`).join(",")}\n1,2\n`
  const { api } = backend((url) => contentOf(url, "text/csv", source))
  const host = await showFile(DOCS.csv as Doc, api)
  await until("table", () => host.querySelector(".table-grid table") !== null)
  assert.equal(host.querySelectorAll(".table-grid thead th").length, 201, "the index column and the first 200 columns")
  assert.equal(host.querySelectorAll(".table-grid tbody td").length, 200)
  assert.match(text(host), /Showing the first 200 of 5,000 columns\./u)
})

test("A CSV over 1 MiB shows the engine's first rows and says how many there are; without a table view, its text", async () => {
  const { api, calls } = backend((url) => url.searchParams.get("view") === "table"
    ? json({ entry_id: "ent_bigcsv", version_id: "v", view: "table", table: { columns: ["a", "b"], rows: [["1", "2"], ["3", "4"]], row_count: 90000 } })
    : undefined)
  const host = await showFile(DOCS.bigcsv as Doc, api)
  await until("table", () => host.querySelectorAll(".table-grid tbody tr").length === 2)
  assert.match(text(host), /Showing the first 2 of 90,000 rows\./u)
  assert.equal(calls.some((call) => call.search.includes("view=raw")), false, "a large file is never read as bytes")

  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  const none = backend((url) => url.searchParams.get("view") === "table" ? failure(422, "view_not_available") : textWindow(url, "a,b 1,2"))
  const again = await showFile(DOCS.bigcsv as Doc, none.api)
  await until("text", () => text(again).includes("a,b 1,2"))
})

// ---- Word, PowerPoint and Excel, drawn in the browser ----

type Opened = { format: string; bytes: number[]; zooms: string[]; goes: number[]; destroyed: number; container: Element }

/** Replaces the Office runtime: records what it was given and reports `total` pages, slides or sheets. */
function fakeOffice(total: number, options: { readonly fail?: boolean } = {}): Opened[] {
  const opened: Opened[] = []
  office.open = async (container, format, data, onPosition) => {
    const record: Opened = { format, bytes: [...new Uint8Array(data)], zooms: [], goes: [], destroyed: 0, container }
    opened.push(record)
    if (options.fail === true) throw new Error("could not parse")
    container.append(Object.assign(document.createElement("canvas") as unknown as HTMLElement, { className: "drawn" }))
    onPosition(0, total)
    return {
      goTo: (index) => { record.goes.push(index); onPosition(index, total) },
      zoom: (step) => { record.zooms.push(step) },
      destroy: () => { record.destroyed += 1 },
    }
  }
  return opened
}

test("Word: the original is drawn in the browser with a page bar and zoom; its text is a click away; closing takes the viewer down", async () => {
  const opened = fakeOffice(3)
  const { api, calls } = backend((url) => contentOf(url, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", new Uint8Array([80, 75, 3, 4])) ?? textWindow(url, "plan text"))
  const host = await showFile(DOCS.docx as Doc, api)
  await until("drawn", () => host.querySelector(".office-view .drawn") !== null)
  assert.deepEqual(opened.map((item) => [item.format, item.bytes]), [["docx", [80, 75, 3, 4]]])
  assert.equal(host.querySelector(".office-view")?.getAttribute("aria-label"), "plan.docx")
  await until("position", () => text(host).includes("Page 1 of 3"))
  assert.equal(button(host, "Previous page").disabled, true)
  await click(button(host, "Next page"))
  assert.deepEqual(opened[0]?.goes, [1])
  assert.match(text(host), /Page 2 of 3/u)
  await click(host.querySelector('button[aria-label="Zoom in"]') as Element)
  await click(host.querySelector('button[aria-label="Zoom out"]') as Element)
  await click(button(host, "Fit width"))
  assert.deepEqual(opened[0]?.zooms, ["in", "out", "fit"])
  assert.equal(calls.some((call) => call.search.includes("view=text")), false, "the text is read only when it is opened")
  await click(button(host, "Extracted text"))
  await until("text", () => text(host).includes("plan text"))
  act(() => { root?.unmount() })
  root = undefined
  assert.equal(opened[0]?.destroyed, 1)
})

test("PowerPoint and Excel: slides and sheets in the bar; a spreadsheet has no zoom and offers its cells as text", async () => {
  const opened = fakeOffice(2)
  const { api } = backend((url) => contentOf(url, "application/octet-stream", new Uint8Array([80, 75]))
    ?? (url.searchParams.get("view") === "table" ? json({ entry_id: "ent_xlsx", version_id: "v", view: "table", table: { columns: ["item", "cost"], rows: [["rent", "900"]], row_count: 1 } }) : undefined))
  let host = await showFile(DOCS.pptx as Doc, api)
  await until("slides", () => text(host).includes("Slide 1 of 2"))
  assert.ok(hasButton(host, "Next slide"))
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'

  host = await showFile(DOCS.xlsx as Doc, api)
  await until("sheets", () => text(host).includes("Sheet 1 of 2"))
  assert.deepEqual(opened.map((item) => item.format), ["pptx", "xlsx"], "an .xlsx listed as octet-stream is still a spreadsheet")
  assert.equal(host.querySelector('button[aria-label="Zoom in"]'), null)
  assert.equal(hasButton(host, "Fit width"), false)
  await click(button(host, "Next sheet"))
  assert.deepEqual(opened[1]?.goes, [1])
  await click(button(host, "Cells as text"))
  await until("cells", () => host.querySelector(".table-grid td") !== null)
  assert.deepEqual([...host.querySelectorAll(".table-grid td")].map((cell) => cell.textContent), ["rent", "900"])
})

test("An Office file that cannot be drawn shows its text, and one over 50 MiB is not read", async () => {
  const opened = fakeOffice(1, { fail: true })
  const { api } = backend((url) => contentOf(url, "application/octet-stream", new Uint8Array([1, 2])) ?? textWindow(url, "the words inside"))
  let host = await showFile(DOCS.docx as Doc, api)
  await until("fallback", () => text(host).includes("could not be drawn here") && text(host).includes("the words inside"))
  assert.equal(opened.length, 1)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'

  const big = backend((url) => textWindow(url, "big text"))
  host = await showFile(DOCS.bigdocx as Doc, big.api)
  await until("note", () => /more than the 50/u.test(text(host)) && text(host).includes("big text"))
  assert.equal(big.calls.some((call) => call.search.includes("view=raw")), false)
  assert.equal(opened.length, 1, "not opened")
})

test("An Office viewer whose code cannot be loaded (a stale asset after an upgrade, a dropped connection) shows the text, not a blank page", async () => {
  const opened = fakeOffice(1)
  const module = await server.ssrLoadModule("/src/file-preview.tsx") as typeof import("./file-preview.tsx")
  const load = module.officeViewLoader.load
  module.officeViewLoader.load = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module"))
  try {
    const { api } = backend((url) => contentOf(url, "application/octet-stream", new Uint8Array([80, 75])) ?? textWindow(url, "the words inside"))
    const host = await showFile(DOCS.docx as Doc, api)
    await until("fallback", () => text(host).includes("could not be drawn here") && text(host).includes("the words inside"))
    assert.equal(opened.length, 0)
  } finally {
    module.officeViewLoader.load = load
  }
})

test("A viewer still opening when the preview closes is taken down once it opens", async () => {
  let finish: () => void = () => undefined
  let destroyed = 0
  office.open = (_container, _format, _bytes, onPosition) => new Promise((resolve) => {
    finish = () => { onPosition(0, 1); resolve({ goTo: () => undefined, zoom: () => undefined, destroy: () => { destroyed += 1 } }) }
  })
  const { api } = backend((url) => contentOf(url, "application/octet-stream", new Uint8Array([1])))
  const host = await showFile(DOCS.docx as Doc, api)
  await until("opening", () => host.querySelector(".office-view") !== null)
  await pause(20)
  act(() => { root?.unmount() })
  root = undefined
  await act(async () => { finish(); await pause(10) })
  assert.equal(destroyed, 1)
})

// ---- files that are not ready, or not there ----

test("A document still being processed: a note and Retry; once the text is there, Retry shows it", async () => {
  let ready = false
  const { api } = backend((url) => url.searchParams.get("view") === "text" ? (ready ? json({ text: "now readable" }) : failure(404, "content_not_ready")) : undefined)
  const host = await showFile(DOCS.odt as Doc, api)
  await until("note", () => text(host).includes("once processing finishes"))
  ready = true
  await click(button(host, "Retry"))
  await until("text", () => text(host).includes("now readable"))
})

test("A failed file shows why, with the code, and still offers its original", async () => {
  const { api } = backend((url) => textWindow(url, "") ?? undefined)
  const host = await showFile(DOCS.bad as Doc, api)
  assert.match(text(host), /parse_failed/u)
  assert.ok(host.querySelector(".note-error"))
  assert.ok(hasButton(host, "Download"))
})

test("422 view_not_available says there is no text; 404 not_found says the file is gone and closes", async () => {
  const none = backend((url) => url.searchParams.get("view") === "text" ? failure(422, "view_not_available") : undefined)
  let host = await showFile(DOCS.odt as Doc, none.api)
  await until("no text", () => text(host).includes("no text to show"))
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  let closed = 0
  const gone = backend((url) => url.searchParams.get("view") === "text" ? failure(404, "not_found") : undefined)
  host = await showFile(DOCS.odt as Doc, gone.api, { onClose: () => { closed += 1 } })
  await until("gone", () => text(host).includes("no longer exists"))
  await click(button(host, "Close"))
  assert.equal(closed, 1)
})

// ---- versions and the difference between them ----

test("Versions: picking the old one reads it by version; Compare reads the diff from the one before; identical and too large are said", async () => {
  const picked: (string | undefined)[] = []
  const { api, calls } = backend((url) => {
    if (url.pathname.endsWith("/diff")) {
      return url.searchParams.get("to") === "ver_new"
        ? json({ identical: false, unified_diff: "--- a\n+++ b\n@@ -1 +1 @@\n-old line\n+new line" })
        : json({ identical: false, diff_omitted: "too_large" })
    }
    return contentOf(url, "text/plain", `body at ${url.searchParams.get("version") ?? "current"}`)
  }, { dossier: true })
  let version: string | undefined
  const props = () => ({ api, entry: entryOf(DOCS.html as Doc), version, onVersion: (next: string | undefined) => { picked.push(next); version = next }, onClose: () => undefined })
  const rerender = async (language: Language) => { await act(async () => { root?.render(withLanguage(language, createElement(pages.FilePreview, props()))) }) }
  const host = await mount("en", pages.FilePreview, props())
  await until("versions", () => host.querySelector("select") !== null)
  const select = host.querySelector("select") as unknown as HTMLSelectElement
  assert.deepEqual([...select.options].map((item) => item.value), ["ver_new", "ver_old"])
  assert.match(select.options[0]?.textContent ?? "", /^Current/u)
  await until("current", () => text(host).includes("body at current"))

  await pick(select, "ver_old")
  assert.deepEqual(picked, ["ver_old"])
  await rerender("en")
  await until("old body", () => text(host).includes("body at ver_old"))
  assert.ok(calls.some((call) => call.search.includes("view=raw") && call.search.includes("version=ver_old")))
  assert.equal(button(host, "Compare with previous").disabled, true, "the first version has no previous one")
  assert.match(text(host), /first version/u)

  await pick(select, "ver_new")
  assert.deepEqual(picked, ["ver_old", undefined], "the newest version is the current one: no version in the address")
  await rerender("en")
  await click(button(host, "Compare with previous"))
  await until("diff", () => host.querySelector(".review-diff") !== null)
  assert.ok(calls.some((call) => call.path.endsWith("/diff") && call.search === "?from=ver_old&to=ver_new"))
  assert.equal(host.querySelector('.review-diff span[data-line="added"]')?.textContent, "+new line\n")
  assert.equal(host.querySelector('.review-diff span[data-line="removed"]')?.textContent, "-old line\n")
  assert.equal(button(host, "Compare with previous").getAttribute("aria-pressed"), "true")
})

test("Versions name who wrote them: the connection from the version list, joined to the dossier; the writer is not invented", async () => {
  const listed = [
    { ...VERSIONS[0], written_by: { writer_name: "Claude", client_name: "claude-code", client_version: "2.3.1" } },
    { ...VERSIONS[1], written_by: null },
  ]
  const { api, calls } = backend((url) => url.pathname.endsWith("/versions") ? json({ data: listed }) : contentOf(url, "text/plain", "x"), { dossier: true })
  const host = await showFile(DOCS.html as Doc, api)
  await until("versions", () => host.querySelector("select") !== null)
  const options = [...(host.querySelector("select") as unknown as HTMLSelectElement).options].map((item) => item.textContent ?? "")
  assert.match(options[0] ?? "", /^Current · .+ · Claude · claude-code 2\.3\.1$/u)
  assert.match(options[1] ?? "", /Created · Writer not shown$/u)
  assert.ok(calls.some((call) => call.path.endsWith("/dossier")))
  assert.ok(calls.some((call) => call.path.endsWith("/versions")), "the version list is read beside the dossier for its writers")
})

test("A diff of identical versions, and one that is too large, say so", async () => {
  for (const [answer, expected] of [[{ identical: true }, /identical to the previous/u], [{ identical: false, diff_omitted: "too_large" }, /too large to compare/u]] as const) {
    const { api } = backend((url) => url.pathname.endsWith("/diff") ? json(answer) : contentOf(url, "text/plain", "x"), { dossier: true })
    const host = await showFile(DOCS.html as Doc, api)
    await until("versions", () => host.querySelector("select") !== null)
    await click(button(host, "Compare with previous"))
    await until("answer", () => expected.test(text(host)))
    act(() => { root?.unmount() })
    root = undefined
    document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  }
})

// ---- the Files page ----

const FILE_ROW = (host: HTMLElement, id: string): HTMLElement => {
  const row = host.querySelector(`tr[data-entry-id="${id}"]`)
  assert.ok(row, `no row ${id}`)
  return row as HTMLElement
}

test("Files page: the Preview button opens it in place of the list and writes preview to the address; Esc closes it, returns focus, leaves the card, and clears the address", async () => {
  const { api } = backend((url) => contentOf(url, "text/markdown", "# Hello\n"), { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  assert.ok(host.querySelector(".detail"))
  await click(button(host, "Preview"))
  await until("preview", () => host.querySelector(".preview .md") !== null)
  assert.ok(host.querySelector(".split > .detail"), "the card stays beside the text")
  assert.equal(host.querySelector("table"), null, "the list is replaced")
  assert.equal(new URLSearchParams(location.search).get("preview"), "1")
  assert.equal(new URLSearchParams(location.search).get("select"), "file:ent_md")
  assert.equal(focused()?.tagName, "H2")

  await key(focused(), "Escape")
  await until("closed", () => host.querySelector(".preview") === null)
  assert.ok(host.querySelector(".detail"), "the same Esc did not also close the card")
  assert.equal(new URLSearchParams(location.search).get("preview"), null)
  assert.equal(new URLSearchParams(location.search).get("version"), null)
  assert.equal(new URLSearchParams(location.search).get("select"), "file:ent_md")
  assert.equal(focused(), FILE_ROW(host, "ent_md"))
})

test("Files page: Enter on the selected row and a double click open it; Enter on another row only selects", async () => {
  const { api } = backend((url) => contentOf(url, "text/markdown", "# Hello\n"), { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await key(FILE_ROW(host, "ent_md"), "Enter")
  assert.equal(host.querySelector(".preview"), null, "Enter on a row that was not selected selects it")
  assert.ok(host.querySelector(".detail"))
  await key(FILE_ROW(host, "ent_md"), "Enter")
  await until("open", () => host.querySelector(".preview") !== null)
  await key(focused(), "Escape")
  await until("closed", () => host.querySelector(".preview") === null)
  await act(async () => { FILE_ROW(host, "ent_html").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })) })
  await until("open by double click", () => host.querySelector(".preview") !== null)
  assert.match(text(host.querySelector(".preview h2") as Element), /page\.html/u)
})

test("Files page: a link with preview and version opens that version; closing drops both", async () => {
  history.replaceState(null, "", "/files?select=file%3Aent_md&preview=1&version=ver_old")
  const { api, calls } = backend((url) => contentOf(url, "text/markdown", "# Old\n"), { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("preview", () => host.querySelector(".preview") !== null)
  await until("old version read", () => calls.some((call) => call.search.includes("view=raw") && call.search.includes("version=ver_old")))
  assert.equal((host.querySelector(".preview select") as unknown as HTMLSelectElement | null)?.value, "ver_old")
  await click(button(host, "Back to files"))
  assert.equal(new URLSearchParams(location.search).get("version"), null)
})

test("Files page: each version in the card says who wrote it without being opened", async () => {
  const listed = [{ ...VERSIONS[0], written_by: { writer_name: "Cursor" } }, { ...VERSIONS[1], written_by: null }]
  const { api } = backend((url) => url.pathname.endsWith("/versions") ? json({ data: listed }) : undefined, { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await until("writers", () => host.querySelectorAll(".fh-by").length === 2)
  assert.deepEqual([...host.querySelectorAll(".fh-by")].map((item) => item.textContent), ["Written by Cursor", "Writer not shown"])
  assert.equal([...host.querySelectorAll(".fh-by")].every((item) => item.closest("[hidden]") === null), true, "shown, not folded away")
})

// ---- the card: what the file is, one modification time, its memories asked by file, and how processing ended ----

const memoryOf = (id: string, entryId: string) => ({ id, entry_id: entryId, kind: "fact", status: "confirmed", text: `memory ${id}`, pinned: false, created_at: STAMP, updated_at: STAMP })

test("The card names the file's summary, source, creation, one modification time and the reader's role", async () => {
  const { api } = backend()
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_report"]') !== null)
  await click(FILE_ROW(host, "ent_report"))
  const card = host.querySelector(".detail") as Element
  assert.equal(card.querySelector(".detail-summary")?.textContent, "Quarterly numbers, by region.")
  const facts = Object.fromEntries([...card.querySelectorAll("dt")].map((term) => [term.textContent, term.nextElementSibling?.textContent ?? ""]))
  assert.equal(facts["Source type"], "File")
  assert.equal(facts["Your role"], "Space editor")
  const { formatDateTime } = await server.ssrLoadModule("/src/ui.tsx") as typeof import("./ui.tsx")
  assert.equal(facts.Created, formatDateTime("2026-11-20T10:00:00Z", "en"))
  // Modified is when the current version was written (file.modified_at), as in the list, not the Entry's updated_at.
  assert.equal(facts.Modified, formatDateTime("2026-12-02T09:30:00Z", "en"))
  assert.notEqual(formatDateTime("2026-12-02T09:30:00Z", "en"), formatDateTime("2026-12-05T11:00:00Z", "en"))
})

test("The card copies a link that opens this file's card", async () => {
  const written: string[] = []
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard")
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async (value: string) => { written.push(value) } }, configurable: true })
  try {
    const { api } = backend()
    const host = await mount("en", pages.DataView, { api, lens: "files" })
    await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
    await click(FILE_ROW(host, "ent_md"))
    await click(button(host.querySelector(".detail") as unknown as HTMLElement, "Copy link"))
    assert.deepEqual(written, ["https://console.test/files?select=file%3Aent_md"])
    await until("copied", () => text(host.querySelector(".detail") as Element).includes("Copied"))
  } finally {
    if (clipboard === undefined) Reflect.deleteProperty(navigator, "clipboard")
    else Object.defineProperty(navigator, "clipboard", clipboard)
  }
})

test("The card counts the file's memories by asking for them by file, not from the memories loaded for the Space", async () => {
  const { api, calls } = backend((url) => url.pathname === "/v2/memories" && url.searchParams.get("entry_id") === "ent_md"
    ? json({ data: [memoryOf("mem_1", "ent_md"), memoryOf("mem_2", "ent_md")], next_cursor: "c2" })
    : undefined)
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await until("count", () => text(host.querySelector(".detail") as Element).includes("Memories extracted (2+)"))
  // Each memory's text follows its life mark.
  const listed = [...host.querySelectorAll(".detail .detail-list button")]
  assert.deepEqual(listed.map((item) => item.lastChild?.textContent), ["memory mem_1", "memory mem_2"])
  assert.ok(calls.some((call) => call.path === "/v2/memories" && call.search.includes("entry_id=ent_md")))
  await click(listed[1] as Element)
  await until("memory card", () => text(host.querySelector(".detail") as Element).includes("memory mem_2"))
  assert.equal(new URLSearchParams(location.search).get("select"), "memory:mem_2")
})

test("The card says how processing of the current version ended, and why no facts were taken from it", async () => {
  const { api } = backend((url) => url.pathname.endsWith("/processing")
    ? json({ entry_id: "ent_md", version_id: "ver_new", status: "no_recallable_content", knowledge_state: "indexed", memory: { state: "skipped", reason: "memory_excluded" } })
    : undefined)
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await until("result", () => text(host.querySelector(".detail") as Element).includes("Result: Completed. No searchable content."))
  assert.match(text(host.querySelector(".detail") as Element), /Fact extraction skipped: excluded from memory by the writer/u)
})

// ---- the card beside the preview ----

test("Files page: the preview keeps the card beside it, without its Preview button; Details hides and shows it; its View switches the version in place", async () => {
  const { api, calls } = backend((url) => contentOf(url, "text/markdown", `# at ${url.searchParams.get("version") ?? "current"}\n`), { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await click(button(host, "Preview"))
  await until("preview", () => host.querySelector(".preview .md") !== null)
  const card = host.querySelector(".split > .detail")
  assert.ok(card, "the card stays, beside the preview")
  assert.ok([...card.querySelectorAll("code")].some((item) => item.textContent === "ent_md"))
  assert.equal([...card.querySelectorAll("button")].some((item) => item.textContent === "Preview"), false, "no Preview button on the card of the file previewed")
  assert.equal(focused()?.tagName, "H2", "the preview's heading has focus, not the card's")
  assert.equal(button(host, "Details").getAttribute("aria-pressed"), "true")

  await until("history", () => card.querySelectorAll(".fh-steps li").length === 2)
  const views = [...card.querySelectorAll(".fh-steps button")].filter((item) => item.textContent === "View")
  await click(views[1] as Element)
  await until("old version", () => calls.some((call) => call.search.includes("version=ver_old") && call.search.includes("view=raw")))
  assert.equal((host.querySelector(".preview select") as unknown as HTMLSelectElement).value, "ver_old")
  assert.ok(host.querySelector(".preview"), "still the preview")

  await click(button(host, "Details"))
  assert.equal(host.querySelector(".detail"), null)
  assert.equal(button(host, "Details").getAttribute("aria-pressed"), "false")
  await click(button(host, "Details"))
  assert.ok(host.querySelector(".detail"))
  await click(button(host.querySelector(".detail") as HTMLElement, "Close"))
  assert.equal(host.querySelector(".detail"), null, "the card's close hides it")
  assert.ok(host.querySelector(".preview"), "and leaves the preview open")
  assert.equal(new URLSearchParams(location.search).get("select"), "file:ent_md")
})

test("Files page: a related file opened from the card beside a preview of an old version is read at its own current version", async () => {
  // One memory cites both files, so the card of ent_md lists ent_report as related.
  const shared = { ...memoryOf("mem_both", "ent_md"), sources: [{ entry_id: "ent_md" }, { entry_id: "ent_report" }] }
  const { api, calls } = backend((url) => (url.pathname === "/v2/memories" ? json({ data: [shared] }) : undefined)
    ?? contentOf(url, url.pathname.includes("ent_md") ? "text/markdown" : "text/plain", "words"), { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await click(button(host, "Preview"))
  await until("history", () => host.querySelectorAll(".detail .fh-steps li").length === 2)
  const views = [...host.querySelectorAll(".detail .fh-steps button")].filter((item) => item.textContent === "View")
  await click(views[1] as Element)
  await until("old version", () => calls.some((call) => call.path.includes("ent_md") && call.search.includes("version=ver_old")))
  await until("related", () => [...host.querySelectorAll(".detail .detail-list button")].some((item) => item.textContent === "/notes/report.txt"))
  await click([...host.querySelectorAll(".detail .detail-list button")].find((item) => item.textContent === "/notes/report.txt") as Element)
  await until("the other file", () => calls.some((call) => call.path.includes("ent_report") && call.path.endsWith("/content")))
  const reads = calls.filter((call) => call.path.includes("ent_report") && call.path.endsWith("/content"))
  assert.equal(reads.some((call) => call.search.includes("version=")), false, "no version of the file previewed before")
  assert.equal(new URLSearchParams(location.search).get("version"), null)
  assert.equal(new URLSearchParams(location.search).get("select"), "file:ent_report")
})

test("Files page: Esc with the card beside the preview closes only the preview, and the card stays", async () => {
  const { api } = backend((url) => contentOf(url, "text/markdown", "# Hello\n"), { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await click(button(host, "Preview"))
  await until("preview", () => host.querySelector(".preview .md") !== null)
  const inCard = host.querySelector(".detail button") as unknown as HTMLElement
  await act(async () => { inCard.focus() })
  await key(inCard, "Escape")
  await until("closed", () => host.querySelector(".preview") === null)
  assert.ok(host.querySelector(".detail"))
  assert.equal(new URLSearchParams(location.search).get("select"), "file:ent_md")
})

test("Files page: the card's close beside the preview moves focus to Details, and the next preview shows the card again", async () => {
  const { api } = backend((url) => contentOf(url, "text/markdown", "# Hello\n"), { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await click(button(host, "Preview"))
  await until("preview", () => host.querySelector(".preview .md") !== null)
  const close = button(host.querySelector(".detail") as HTMLElement, "Close")
  await act(async () => { close.focus() })
  await click(close)
  assert.ok(host.querySelector(".detail") === null)
  assert.ok(focused() === button(host, "Details"), `focus does not drop to the page (it is on ${focused()?.tagName ?? "nothing"})`)

  await click(button(host, "Back to files"))
  await until("list", () => host.querySelector(".preview") === null)
  await click(FILE_ROW(host, "ent_md"))
  await click(button(host, "Preview"))
  await until("preview again", () => host.querySelector(".preview .md") !== null)
  assert.ok(host.querySelector(".split > .detail"), "hiding the card once does not hide it for every later preview")
  assert.equal(button(host, "Details").getAttribute("aria-pressed"), "true")
})

test("Files page: below 1200px the card beside the preview starts hidden, floats as a dialog when shown, and Esc inside it hides it", async () => {
  const floats = (query: string) => ({ matches: query.includes("max-width: 1199px"), addEventListener: () => undefined, removeEventListener: () => undefined })
  Object.defineProperty(globalThis, "matchMedia", { value: floats, configurable: true, writable: true })
  try {
    const { api } = backend((url) => contentOf(url, "text/markdown", "# Hello\n"), { dossier: true })
    const host = await mount("en", pages.DataView, { api, lens: "files" })
    await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
    await click(FILE_ROW(host, "ent_md"))
    await click(button(host, "Preview"))
    await until("preview", () => host.querySelector(".preview .md") !== null)
    assert.ok(host.querySelector(".detail") === null, "it would float over the text")
    await click(button(host, "Details"))
    const card = host.querySelector('.detail[role="dialog"]')
    assert.ok(card, "shown, as a dialog")
    const inCard = card.querySelector("button") as unknown as HTMLElement
    await act(async () => { inCard.focus() })
    await key(inCard, "Escape")
    assert.ok(host.querySelector(".detail") === null, "Esc in the card hides it")
    assert.ok(host.querySelector(".preview"), "and leaves the preview open")
    assert.ok(focused() === button(host, "Details"), `focus is on ${focused()?.tagName ?? "nothing"}`)
    await key(focused(), "Escape")
    await until("closed", () => host.querySelector(".preview") === null)
  } finally {
    Reflect.deleteProperty(globalThis, "matchMedia")
  }
})

test("Files page: the card's version list has a View button that opens that version", async () => {
  const { api, calls } = backend((url) => contentOf(url, "text/markdown", "# V\n"), { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await until("history", () => host.querySelectorAll(".fh-steps li").length === 2)
  const views = [...host.querySelectorAll(".fh-steps button")].filter((item) => item.textContent === "View")
  assert.equal(views.length, 2)
  await click(views[1] as Element)
  await until("version read", () => calls.some((call) => call.search.includes("version=ver_old") && call.search.includes("view=raw")))
  assert.equal(new URLSearchParams(location.search).get("version"), "ver_old")
})

test("Without file reads (a Cloud console session): no Preview button, no View buttons, no content, version or diff request", async () => {
  edition.fileReads = false
  history.replaceState(null, "", "/files?select=file%3Aent_md&preview=1")
  const { api, calls } = backend(undefined, { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("card", () => host.querySelector(".detail") !== null)
  await until("history", () => host.querySelectorAll(".fh-steps li").length === 2)
  assert.equal(hasButton(host, "Preview"), false)
  assert.equal(hasButton(host, "View"), false)
  assert.equal(host.querySelector(".preview"), null, "a stale preview link is ignored")
  await key(FILE_ROW(host, "ent_md"), "Enter")
  await act(async () => { FILE_ROW(host, "ent_md").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })) })
  assert.equal(host.querySelector(".preview"), null)
  assert.equal(calls.filter((call) => /\/(content|versions|diff)$/u.test(call.path)).length, 0)
})

test("The Source chain of a file links to it in the Files page, with the preview open", async () => {
  const { api } = backend(undefined, { dossier: true })
  const host = await mount("en", pages.ChainHost, { api, children: createElement(pages.SourceLink, { entryId: "ent_md", label: "readme.md" }) })
  await click(host.querySelector("button.kn-source") as Element)
  await until("drawer", () => host.querySelector(".chain-drawer") !== null)
  const link = [...host.querySelectorAll(".chain-drawer a")].find((item) => item.textContent === "Open in Files")
  assert.ok(link)
  assert.equal(link.getAttribute("href"), "/files?select=file%3Aent_md&preview=1")
  edition.fileReads = false
  await act(async () => { root?.render(withLanguage("en", createElement(pages.ChainHost, { api, children: createElement(pages.SourceLink, { entryId: "ent_md", label: "readme.md" }) }))) })
  assert.equal([...host.querySelectorAll(".chain-drawer a")].find((item) => item.textContent === "Open in Files")?.getAttribute("href"), "/files?select=file%3Aent_md")
})

test("The labels exist in Chinese too", async () => {
  const { api } = backend((url) => contentOf(url, "text/markdown", "# 你好\n"), { dossier: true })
  const host = await mount("zh", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await click(button(host, "预览"))
  await until("preview", () => host.querySelector(".preview .md") !== null)
  assert.ok(hasButton(host, "渲染"))
  assert.ok(hasButton(host, "源码"))
  assert.ok(hasButton(host, "下载"))
  assert.ok(hasButton(host, "返回文件列表"))
})

test("Download: reads the original once and saves it as a file of its own name; what was already read is not read again", async () => {
  const { api, calls } = backend((url) => contentOf(url, "image/png", new Uint8Array([1, 2, 3])))
  const saved: string[] = []
  const original = window.HTMLAnchorElement.prototype.click
  window.HTMLAnchorElement.prototype.click = function save(this: HTMLAnchorElement) { saved.push(`${this.download}|${this.href}`) }
  try {
    const host = await showFile(DOCS.png as Doc, api)
    await until("image", () => host.querySelector("img") !== null)
    await click(button(host, "Download"))
    await until("saved", () => saved.length === 1)
    assert.match(saved[0] ?? "", /^pic\.png\|blob:/u)
    assert.equal(made.at(-1)?.type, "application/octet-stream")
    assert.equal(calls.filter((call) => call.search.includes("view=raw")).length, 1)
  } finally {
    window.HTMLAnchorElement.prototype.click = original
  }
})

// ---- Esc, the Source chain drawer and the address ----

const withChain = (api: Api) => createElement(pages.ChainHost, { api, children: createElement(pages.DataView, { api, lens: "files" }) })
async function mountWithChain(api: Api): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(withLanguage("en", withChain(api))) })
  return host
}
const openLink = (host: HTMLElement) => [...host.querySelectorAll(".chain-drawer a")].find((item) => item.textContent === "Open in Files") as unknown as HTMLAnchorElement

test("Esc closes the preview when focus is on the page and not inside it (after a click on the text, or while it loads)", async () => {
  const { api } = backend((url) => contentOf(url, "text/markdown", "# Hello\n"), { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await click(button(host, "Preview"))
  await until("preview", () => host.querySelector(".preview .md") !== null)
  await act(async () => { (document.getElementById("main") as HTMLElement).focus() })
  await key(document.body, "Escape")
  await until("closed", () => host.querySelector(".preview") === null)
  assert.ok(host.querySelector(".detail"))
  assert.equal(new URLSearchParams(location.search).get("preview"), null)
})

test("Opening a preview from the card closes the Source chain drawer, and Esc then closes the preview", async () => {
  const { api } = backend((url) => contentOf(url, "text/markdown", "# Hello\n"), { dossier: true })
  const host = await mountWithChain(api)
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await click(button(host, "Show sources"))
  await until("drawer", () => host.querySelector(".chain-drawer") !== null)
  await until("history", () => host.querySelectorAll(".fh-steps li").length === 2)
  await click([...host.querySelectorAll(".fh-steps button")].find((item) => item.textContent === "View") as Element)
  await until("preview", () => host.querySelector(".preview") !== null)
  assert.equal(host.querySelector(".chain-drawer"), null, "the drawer belonged to the card the preview replaced")
  await key(document.body, "Escape")
  await until("closed", () => host.querySelector(".preview") === null)
})

test("Open in Files from the drawer on the Files page opens the preview in place, and the drawer closes", async () => {
  const { api } = backend((url) => contentOf(url, "text/markdown", "# Hello\n"), { dossier: true })
  const host = await mountWithChain(api)
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await click(FILE_ROW(host, "ent_md"))
  await click(button(host, "Show sources"))
  await until("drawer", () => host.querySelector(".chain-drawer a") !== null)
  await click(openLink(host))
  await until("preview", () => host.querySelector(".preview .md") !== null)
  assert.equal(host.querySelector(".chain-drawer"), null)
  assert.equal(new URLSearchParams(location.search).get("preview"), "1")
})

test("The address drives the page: a link to another file's preview, and a plain /files, switch the preview in place", async () => {
  const nav = await server.ssrLoadModule("/src/nav.ts") as typeof import("./nav.ts")
  const { api } = backend((url) => contentOf(url, "text/html", "<p>x</p>") ?? contentOf(url, "text/markdown", "# Hello\n"), { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("rows", () => host.querySelector('tr[data-entry-id="ent_md"]') !== null)
  await act(async () => { nav.navigateTo("/files?select=file%3Aent_md&preview=1") })
  await until("preview", () => host.querySelector(".preview") !== null)
  assert.match(text(host.querySelector(".preview h2") as Element), /readme\.md/u)
  await act(async () => { nav.navigateTo("/files?select=file%3Aent_html&preview=1") })
  await until("other file", () => /page\.html/u.test(text(host.querySelector(".preview h2") ?? host)))
  await act(async () => { nav.navigateTo("/files") })
  await until("list", () => host.querySelector(".preview") === null)
  assert.equal(host.querySelector(".detail"), null, "no selection left")
  assert.ok(host.querySelector("table"))
})

test("A deep link whose record cannot be read keeps the preview address and offers Retry and Back; Esc leaves", async () => {
  history.replaceState(null, "", "/files?select=file%3Aent_far&preview=1")
  let reads = 0
  const far = { ...DOCS.md as Doc, id: "ent_far" }
  const { api } = backend((url) => {
    if (url.pathname === "/v2/entries/ent_far") {
      reads += 1
      return reads === 1 ? failure(500, "internal") : json(entryOf(far))
    }
    return contentOf(url, "text/markdown", "# Far\n")
  }, { dossier: true })
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("failure", () => hasButton(host, "Retry"))
  assert.ok(hasButton(host, "Back to files"))
  assert.equal(new URLSearchParams(location.search).get("select"), "file:ent_far", "the address still names the file")
  await click(button(host, "Retry"))
  await until("preview", () => host.querySelector(".preview .md") !== null)
  await key(document.body, "Escape")
  await until("closed", () => host.querySelector(".preview") === null)
})
