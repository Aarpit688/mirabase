import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, useState, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import type { Transport } from "./upload.ts"

// Upload, New folder, New file and Edit on the Files page: real clicks, real requests to a fake engine. The environment
// is the one `delete-dom.test.ts` uses. The pages load the hosted edition here (`#edition` without the local condition),
// and the components are driven directly for the local flow; `file-writes-hosted-dom.test.ts` checks the Cloud console's
// Files page, which shows the actions disabled with the reason.

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Writes = typeof import("./file-writes.tsx")

const window = new Window({ url: "https://console.test/files", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "history", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLIFrameElement", "Text", "Event",
  "KeyboardEvent", "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver",
] as const
for (const name of DOM_GLOBALS) {
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let server: ViteDevServer
let resetSpaceStore: () => void = () => {}
let createRoot: typeof import("react-dom/client").createRoot
let i18n: I18n
let writes: Writes

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-file-writes-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  ;({ resetSpaceStore } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts"))
  writes = await server.ssrLoadModule("/src/file-writes.tsx") as Writes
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
})

function withLanguage(language: Language, node: ReactNode): ReactNode {
  const context = i18n.LanguageContext as Context<{ language: Language; t: import("./i18n.ts").Translate; setLanguage: (language: Language) => void }>
  return createElement(context.Provider, { value: { language, t: i18n.translator(language), setLanguage: () => undefined } }, node)
}

async function mount(language: Language, node: ReactNode): Promise<HTMLElement> {
  const host = document.getElementById("root") as unknown as HTMLElement
  root = createRoot(host)
  await act(async () => { root?.render(withLanguage(language, node)) })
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
async function click(target: HTMLElement): Promise<void> {
  await act(async () => { target.click() })
}
async function type(field: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const text = (host: HTMLElement): string => host.textContent ?? ""

// ---- a fake engine ----

type Call = { readonly method: string; readonly path: string; readonly search: string; readonly headers: Record<string, string>; readonly body?: unknown }
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })

function recorder(handler: (call: Call) => Response): { transport: Transport; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => { headers[key] = value })
    const raw = init?.body
    const body = typeof raw === "string" ? JSON.parse(raw) as unknown : raw instanceof Uint8Array ? new TextDecoder().decode(raw) : raw instanceof Blob ? raw.size : undefined
    const call = { method: (init?.method ?? "GET").toUpperCase(), path: url.pathname, search: url.search, headers, ...(body === undefined ? {} : { body }) }
    calls.push(call)
    return handler(call)
  }
  return { transport: { baseUrl: "https://api.test", fetch: fetchImpl }, calls }
}

test("writeReason: the edition first, then the key's capability, the viewer role and the write root", () => {
  assert.equal(writes.writeReason(false, undefined, undefined, "/"), "perm.fileWritesKey")
  assert.equal(writes.writeReason(true, undefined, undefined, "/"), undefined)
  assert.equal(writes.writeReason(true, ["knowledge:read"], undefined, "/"), "perm.needWrite")
  assert.equal(writes.writeReason(true, ["knowledge:write"], { access_role: "viewer" }, "/"), "perm.viewer")
  assert.equal(writes.writeReason(true, ["knowledge:write"], { access_role: "editor", write_root: "/team" }, "/"), "perm.outsideWriteRoot")
  assert.equal(writes.writeReason(true, ["knowledge:write"], { access_role: "editor", write_root: "/team" }, "/team/notes"), undefined)
})

test("droppedFiles skips folders and counts them; dropFolderOf takes the row's folder", () => {
  const file = new File(["x"], "a.md")
  const dropped = writes.droppedFiles({
    items: [
      { kind: "file", getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: false }) },
      { kind: "file", getAsFile: () => null, webkitGetAsEntry: () => ({ isDirectory: true }) },
      { kind: "string", getAsFile: () => null },
    ],
    files: [file],
  })
  assert.deepEqual(dropped, { files: [file], folders: 1 })
  document.body.innerHTML = '<table><tr data-drop-folder="/notes"><td><span id="cell">a.md</span></td></tr></table>'
  assert.equal(writes.dropFolderOf(document.getElementById("cell"), "/"), "/notes")
  assert.equal(writes.dropFolderOf(document.body, "/here"), "/here")
})

// ---- the local console: uploads, folders, edits ----

function UploadHarness({ transport, files, written }: { readonly transport: Transport; readonly files: readonly File[]; readonly written: string[] }) {
  const [folder, setFolder] = useState("/notes")
  const uploads = writes.useUploads(transport, (item) => { written.push(item.path) })
  return createElement("div", null,
    createElement(writes.WriteBar, {
      folder, onFolder: setFolder, reason: undefined, onFiles: (chosen: readonly File[]) => { uploads.add(chosen, "spc_1", folder) },
      onNewFolder: () => undefined, onNewFile: () => undefined,
    }),
    createElement("button", { type: "button", onClick: () => { uploads.add(files, "spc_1", folder) } }, "queue"),
    createElement(writes.UploadList, { uploads, onOpen: () => undefined }))
}

test("Upload: files chosen go to the current folder one by one; an existing name asks to Replace; a bad name is not sent; the next step is a question", async () => {
  let exists = true
  const { transport, calls } = recorder((call) => {
    if (call.method === "PUT" && call.search.includes("b.md") && exists && call.headers["if-none-match"] === "*") {
      return json({ error: { code: "precondition_failed", message: "exists" } }, 412)
    }
    return json({ entry: { id: `ent_${String(calls.length)}` }, version_id: "ver", version_created: true }, 201)
  })
  const written: string[] = []
  const files = [new File(["# a"], "a.md"), new File(["# b"], "b.md"), new File(["x"], "..")]
  const host = await mount("en", createElement(UploadHarness, { transport, files, written }))

  // The bar names the folder, the current part outlined.
  assert.equal(host.querySelector('.folder-crumb[aria-current="location"]')?.textContent, "notes")
  assert.ok(button(host, "Upload files").classList.contains("button-primary"), "Upload is the one solid action")
  assert.ok(!button(host, "New folder").classList.contains("button-primary"))

  // The real file input: what it picks is queued for the current folder.
  const input = host.querySelector('input[type="file"]') as unknown as HTMLInputElement
  assert.equal(input.multiple, true)
  await act(async () => {
    Object.defineProperty(input, "files", { value: [new File(["c"], "c.txt")], configurable: true })
    input.dispatchEvent(new Event("change", { bubbles: true }))
  })
  await until("c.txt written", () => written.includes("/notes/c.txt"))

  await click(button(host, "queue"))
  await until("settled", () => /3 of 4 written|2 of 4 written/u.test(text(host)) && !/Uploading|Queued/u.test(text(host)))
  assert.deepEqual(written, ["/notes/c.txt", "/notes/a.md"])
  assert.match(text(host), /A file with this name already exists here/u)
  assert.match(text(host), /A name cannot be \. or \.\./u)
  assert.equal(calls.filter((call) => call.method === "PUT").length, 3, "the bad name is never sent")
  assert.equal(calls[0]?.headers["content-type"], "text/plain")
  assert.equal(calls[1]?.headers["content-type"], "text/markdown")

  exists = false
  await click(button(host, "Replace"))
  await until("replaced", () => written.includes("/notes/b.md"))
  const replace = calls.at(-1)
  assert.equal(replace?.headers["if-none-match"], undefined, "Replace sends no condition")
  await until("summary", () => /3 of 4 written/u.test(text(host)))
  const next = host.querySelector("a.next-link")
  assert.equal(next?.getAttribute("href"), "/?start=ask")
  assert.equal(next?.textContent, "Ask a question →")
  await click(button(host, "Clear list"))
  assert.equal(host.querySelector(".upload-list"), null, "Clear list drops what is finished; the refused name goes with it")
})

test("a console that only adds files: no New folder, no Replace, and a file over the limit is refused with the way that takes it", async () => {
  const { transport, calls } = recorder(() => json({ error: { code: "precondition_failed", message: "exists" } }, 412))
  const big = new File(["x"], "big.bin")
  Object.defineProperty(big, "size", { value: 17 * 1024 * 1024 })
  function AddOnly() {
    const uploads = writes.useUploads(transport as never, () => undefined, 16 * 1024 * 1024)
    return createElement("div", {},
      createElement(writes.WriteBar, { folder: "/", onFolder: () => undefined, reason: undefined, onFiles: () => undefined, onNewFile: () => undefined }),
      createElement("button", { onClick: () => { uploads.add([new File(["# a"], "a.md"), big], "spc_1", "/") } }, "queue"),
      createElement(writes.UploadList, { uploads, onOpen: () => undefined, replaces: false }))
  }
  const host = await mount("en", createElement(AddOnly))
  assert.deepEqual([...host.querySelectorAll(".write-bar-actions button")].map((item) => item.textContent), ["Upload files", "New file"])
  await click(button(host, "queue"))
  await until("refused", () => /already exists here/u.test(text(host)))
  assert.equal(calls.length, 1, "the large file is never sent")
  assert.equal(calls[0]?.headers["if-none-match"], "*")
  assert.match(text(host), /Upload files over 16 MiB with the CLI or an SDK/u)
  assert.ok(![...host.querySelectorAll(".upload-list button")].some((item) => /Replace|Retry/u.test(item.textContent ?? "")), "nothing offered that cannot work here")
})

test("New folder: the name is checked, then one mkdir under the current folder", async () => {
  const { transport, calls } = recorder(() => json({ data: [] }))
  const created: string[] = []
  const host = await mount("en", createElement(writes.NewFolderForm, {
    transport, spaceId: "spc_1", folder: "/notes", onCreated: (path: string) => { created.push(path) }, onCancel: () => undefined,
  }))
  const field = host.querySelector("input") as unknown as HTMLInputElement
  assert.equal(document.activeElement, field, "the field has focus")
  await type(field, "a/b")
  await click(button(host, "Create folder"))
  assert.match(text(host), /cannot contain \//u)
  assert.equal(calls.length, 0)
  await type(field, "2026")
  await click(button(host, "Create folder"))
  await until("created", () => created.length === 1)
  assert.deepEqual(created, ["/notes/2026"])
  assert.deepEqual(calls[0]?.body, { operations: [{ op: "mkdir", path: "/notes/2026" }] })
})

test("Edit: opens with the ETag, saves with If-Match; a conflict keeps the text and offers Reload file; after reload the save goes through", async () => {
  let version = 1
  let conflictOnce = true
  const { transport, calls } = recorder((call) => {
    if (call.method === "GET") {
      return new Response(`# Notes v${String(version)}\n`, { headers: { "content-type": "text/plain; charset=utf-8", etag: `"ver_${String(version)}"`, "x-mirabase-upstream-type": "text/markdown" } })
    }
    if (conflictOnce) {
      conflictOnce = false
      version = 2
      return json({ error: { code: "precondition_failed", message: "changed" } }, 412)
    }
    version += 1
    return json({ entry: { id: "ent_1" }, version_id: `ver_${String(version)}`, version_created: true }, 200, { etag: `"ver_${String(version)}"` })
  })
  const saved: string[] = []
  const host = await mount("en", createElement(writes.TextEditor, {
    transport, spaceId: "spc_1", target: { kind: "edit", path: "/notes/a.md" }, onSaved: (_r: unknown, path: string) => { saved.push(path) }, onClose: () => undefined,
  }))
  await until("opened", () => (host.querySelector("textarea") as unknown as HTMLTextAreaElement | null)?.value === "# Notes v1\n")
  const area = host.querySelector("textarea") as unknown as HTMLTextAreaElement
  assert.equal(button(host, "Save").disabled, true, "nothing to save yet")
  assert.ok(button(host, "Save").classList.contains("button-primary"))

  await type(area, "# Notes v1\nmine\n")
  assert.match(text(host), /Unsaved changes/u)
  await click(button(host, "Save"))
  await until("conflict", () => /changed after you opened it/u.test(text(host)))
  assert.equal(calls[1]?.headers["if-match"], '"ver_1"')
  assert.equal(calls[1]?.headers["content-type"], "text/markdown")
  assert.equal(area.value, "# Notes v1\nmine\n", "the text stays in the box")
  assert.equal(saved.length, 0)

  await click(button(host, "Reload file"))
  await until("reloaded", () => (host.querySelector("textarea") as unknown as HTMLTextAreaElement).value === "# Notes v2\n")
  await type(host.querySelector("textarea") as unknown as HTMLTextAreaElement, "# Notes v2\nmine\n")
  await click(button(host, "Save"))
  await until("saved", () => saved.length === 1)
  assert.equal(calls.at(-1)?.headers["if-match"], '"ver_2"')
  assert.equal(calls.at(-1)?.body, "# Notes v2\nmine\n")
  assert.match(text(host), /Saved \/notes\/a\.md/u)
})

test("New file: name and text, created with If-None-Match: * and the type of its name", async () => {
  const { transport, calls } = recorder(() => json({ entry: { id: "ent_9" }, version_id: "ver_1", version_created: true }, 201, { etag: '"ver_1"' }))
  const saved: string[] = []
  const host = await mount("en", createElement(writes.TextEditor, {
    transport, spaceId: "spc_1", target: { kind: "new", folder: "/notes" }, onSaved: (_r: unknown, path: string) => { saved.push(path) }, onClose: () => undefined,
  }))
  const name = host.querySelector(".editor-name input") as unknown as HTMLInputElement
  assert.equal(document.activeElement, name)
  await type(name, "plan.md")
  await type(host.querySelector("textarea") as unknown as HTMLTextAreaElement, "# Plan\n")
  await click(button(host, "Save"))
  await until("saved", () => saved.length === 1)
  assert.deepEqual(saved, ["/notes/plan.md"])
  assert.equal(calls[0]?.search, "?path=%2Fnotes%2Fplan.md")
  assert.equal(calls[0]?.headers["if-none-match"], "*")
  assert.equal(calls[0]?.headers["content-type"], "text/markdown; charset=utf-8")
})

test("Edit refuses a file that is not UTF-8 text, with the reason and no Save", async () => {
  const { transport } = recorder(() => new Response(new Uint8Array([0xff, 0xfe, 0xfd]), { headers: { "content-type": "text/plain", etag: '"v"' } }))
  const host = await mount("zh", createElement(writes.TextEditor, {
    transport, spaceId: "spc_1", target: { kind: "edit", path: "/a.txt" }, onSaved: () => undefined, onClose: () => undefined,
  }))
  await until("refused", () => /不是 UTF-8 文本/u.test(text(host)))
  assert.equal(hasButton(host, "保存"), false)
  assert.equal(hasButton(host, "关闭"), true)
})
