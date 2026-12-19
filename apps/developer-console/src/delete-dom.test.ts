import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, createElement, type ComponentType, type Context, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { Window } from "happy-dom"
import { createServer, type ViteDevServer } from "vite"

import { createApi, type Space } from "./api.ts"

// 删除、废纸篓、删 Space、处理进度：真的点、真的看焦点落在哪、真的看发出了什么请求。环境和 `console-dom.test.ts` 相同。

type I18n = typeof import("./i18n.ts")
type Language = import("./i18n.ts").Language
type Props = Readonly<Record<string, unknown>>

const window = new Window({ url: "https://console.test/files", width: 1280, height: 900 })
const DOM_GLOBALS = [
  "window", "document", "location", "sessionStorage", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "Node", "Element", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLIFrameElement", "Text", "Event", "KeyboardEvent",
  "MouseEvent", "FocusEvent", "InputEvent", "MutationObserver",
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
let CONFIRM_GUARD_MS = 350
let pages: {
  DataView: ComponentType<Props>
  Trash: ComponentType<Props>
  Spaces: ComponentType<Props>
  ProgressStrip: ComponentType<Props>
  fromEntries: typeof import("./processing.ts").fromEntries
  fromSpaceSummary: typeof import("./processing.ts").fromSpaceSummary
}

before(async () => {
  ;({ createRoot } = await import("react-dom/client"))
  // 不开 HMR 的 WebSocket：它固定监听 24678，几个测试文件（各一个进程）同时起 Vite 时后来的会卡住，整个 npm test 挂起。
  // Own Vite cache per test file: node --test runs the files in parallel, and on a shared node_modules/.vite/deps two
  // optimizer commits race (ENOTEMPTY on rename), before() fails and the file never finishes.
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true }, cacheDir: "node_modules/.vite/test-delete-dom" })
  i18n = await server.ssrLoadModule("/src/i18n.ts") as I18n
  // Pages share one list of Spaces and keep what they read (`space-store.ts`, `kept.ts`): each case starts from none.
  ;({ resetSpaceStore } = await server.ssrLoadModule("/src/space-store.ts") as typeof import("./space-store.ts"))
  ;({ CONFIRM_GUARD_MS } = await server.ssrLoadModule("/src/ui.tsx") as { CONFIRM_GUARD_MS: number })
  const data = await server.ssrLoadModule("/src/pages/DataView.tsx") as { DataView: ComponentType<Props> }
  const trash = await server.ssrLoadModule("/src/pages/Trash.tsx") as { Trash: ComponentType<Props> }
  const spaces = await server.ssrLoadModule("/src/pages/Spaces.tsx") as { Spaces: ComponentType<Props> }
  const progress = await server.ssrLoadModule("/src/progress.tsx") as { ProgressStrip: ComponentType<Props> }
  const processing = await server.ssrLoadModule("/src/processing.ts") as typeof import("./processing.ts")
  pages = { DataView: data.DataView, Trash: trash.Trash, Spaces: spaces.Spaces, ProgressStrip: progress.ProgressStrip, fromEntries: processing.fromEntries, fromSpaceSummary: processing.fromSpaceSummary }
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

function buttons(host: HTMLElement, text: string): HTMLButtonElement[] {
  return [...host.querySelectorAll("button")].filter((item) => item.textContent?.trim() === text) as unknown as HTMLButtonElement[]
}
function button(host: HTMLElement, text: string, within?: string): HTMLButtonElement {
  const found = buttons(host, text).find((item) => within === undefined || item.closest(within) !== null)
  assert.ok(found, `no button "${text}"${within === undefined ? "" : ` in ${within}`}`)
  return found
}
function checkbox(host: HTMLElement, label: string): HTMLInputElement {
  const found = host.querySelector(`input[type="checkbox"][aria-label="${label}"]`)
  assert.ok(found, `no checkbox "${label}"`)
  return found as unknown as HTMLInputElement
}
async function click(target: HTMLElement): Promise<void> {
  await act(async () => { target.click() })
}
async function key(name: string): Promise<void> {
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })) })
}
const focused = (): Element | null => document.activeElement
const text = (host: HTMLElement): string => host.textContent ?? ""

// ---- 一个假的接口：记下发出的写请求 ----

const SPACE: Space = { id: "spc_1", name: "项目资料", is_default: false, access_role: "owner", created_at: "2026-11-01T00:00:00Z" }
const DEFAULT_SPACE: Space = { id: "spc_0", name: "Default", is_default: true, access_role: "owner", created_at: "2026-11-01T00:00:00Z" }
const ALL_CAPS = ["knowledge:read", "knowledge:answer", "knowledge:write", "knowledge:manage", "memory:candidate", "memory:confirm"]
const STAMP = "2026-11-17T08:00:00Z"

function entry(id: string, path: string, state = "indexed") {
  return {
    id, space_id: SPACE.id, title: path.split("/").at(-1), created_at: STAMP, updated_at: STAMP,
    file: { path, size: 1200, media_type: "text/markdown" }, knowledge: { state },
  }
}
function treeItem(path: string, kind: "dir" | "file", entryId?: string) {
  return { path, name: path.split("/").at(-1), kind, updated_at: STAMP, ...(entryId === undefined ? {} : { entry_id: entryId, size_bytes: 1200, media_type: "text/markdown" }) }
}
function trashed(id: string, path: string) {
  return { ...entry(id, path), file: null, trash: { deleted_at: STAMP, path, delete_batch_id: "dbt_old", deleted_by: "prn_me", size: 2048 } }
}

type Call = { readonly method: string; readonly path: string; readonly body: unknown }

function fakeBackend(options: { readonly capabilities?: readonly string[]; readonly spaces?: readonly Space[]; readonly withoutDirs?: boolean } = {}) {
  const calls: Call[] = []
  const trash = [trashed("ent_t1", "/old/one.md"), trashed("ent_t2", "/old/two.md"), trashed("ent_t3", "/three.md")]
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = (init?.method ?? "GET").toUpperCase()
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown
    if (method !== "GET") calls.push({ method, path: url.pathname, body })
    const route = `${method} ${url.pathname}`
    if (route === "GET /v2/spaces") return json({ data: options.spaces ?? [SPACE] })
    if (route === "GET /v2/api-keys" || route === "GET /v2/audit/events" || route === "GET /v2/memories") return json({ data: [] })
    if (route === "GET /v2/whoami") return json({ tenant_id: "t", principal: { id: "prn_me" }, effective_capabilities: options.capabilities ?? ALL_CAPS })
    if (route === "GET /v2/team/members") return json({ data: [{ principal_id: "prn_other", label: "lin", role: "member" }] })
    if (route === `GET /v2/spaces/${SPACE.id}/tree`) {
      const items = [treeItem("/notes", "dir"), treeItem("/notes/a.md", "file", "ent_a"), treeItem("/notes/b.md", "file", "ent_b"), treeItem("/c.md", "file", "ent_c")]
      return json({ data: options.withoutDirs === true ? items.filter((item) => item.kind !== "dir") : items })
    }
    if (route === "GET /v2/entries") {
      return json({ data: url.searchParams.get("trashed") === "true" ? trash : [entry("ent_a", "/notes/a.md"), entry("ent_b", "/notes/b.md"), entry("ent_c", "/c.md")] })
    }
    if (route === `POST /v2/spaces/${SPACE.id}/tree/operations`) return json((body as { operations: { op: string }[] }).operations[0]?.op === "delete" ? { delete_batch_id: "dbt_1" } : {})
    if (/^POST \/v2\/entries\/[^/]+\/restore$/u.test(route)) return json(entry("ent_t1", "/old/one.md"))
    if (/^POST \/v2\/entries\/[^/]+\/purge$/u.test(route)) return json({ job_id: "job_1" }, 202)
    if (route === `POST /v2/spaces/${SPACE.id}/trash/purge`) {
      const purged = trash.splice(0).map((item) => ({ entry_id: item.id, job_id: "job_x" }))
      return json({ purged, has_more: false })
    }
    if (route === `DELETE /v2/spaces/${SPACE.id}`) return json({ space_id: SPACE.id, deleted: true, entries: 4 })
    if (/^GET \/v2\/entries\/[^/]+\/processing$/u.test(route)) return json({ entry_id: "ent_a", version_id: "v", status: "published", knowledge_state: "indexed" })
    return json({ error: { code: "not_found", message: route } }, 404)
  }
  return { api: createApi("https://api.test", fetchImpl), calls }
}

// ---- 删除 → 撤销 ----

test("文件库：勾选一个文件移到废纸篓，确认面板说清数量和记忆的去向，焦点在写明动作的按钮上；结果带撤销，撤销按批次恢复", async () => {
  const { api, calls } = fakeBackend()
  const host = await mount("zh", pages.DataView, { api, lens: "files" })
  await until("files table", () => host.querySelector('input[aria-label="选择 a.md"]') !== null)

  const columns = host.querySelectorAll("thead th").length
  await click(checkbox(host, "选择 a.md"))
  // The selection actions take the header row's place: the list does not move down.
  assert.match(host.querySelector("thead .pick-bar")?.textContent ?? "", /已选 1 个文件/u)
  assert.equal(host.querySelectorAll("thead tr").length, 1)
  assert.ok(host.querySelectorAll("thead th").length < columns)
  await click(button(host, "移到废纸篓", ".pick-bar"))
  const panel = host.querySelector(".confirm-panel")
  assert.ok(panel)
  assert.ok(panel.closest("tbody.pick-confirm"), "the confirmation sits right under the header row")
  assert.equal(button(host, "移到废纸篓", ".pick-bar").getAttribute("aria-disabled"), "true", "the bar's button waits while the confirmation is open")
  assert.match(panel.textContent ?? "", /将 1 个文件移到废纸篓/u)
  assert.match(panel.textContent ?? "", /记忆/u)
  assert.equal(focused()?.textContent, "移到废纸篓")
  assert.ok(focused()?.closest(".confirm-panel"), "焦点在确认面板的按钮上")

  await pause(CONFIRM_GUARD_MS + 20)
  await click(button(host, "移到废纸篓", ".confirm-panel"))
  await until("notice", () => /已将 1 个文件移到废纸篓/u.test(host.querySelector(".notice-region")?.textContent ?? ""))
  assert.deepEqual(calls[0], { method: "POST", path: `/v2/spaces/${SPACE.id}/tree/operations`, body: { operations: [{ op: "delete", path: "/notes/a.md" }] } })
  assert.equal(host.querySelector(".notice-region")?.getAttribute("aria-live"), "polite")
  assert.equal(focused()?.textContent, "撤销", "撤销拿到焦点：删除按钮跟着选中的行没了")

  await click(button(host, "撤销"))
  await until("undone", () => /已恢复到原路径/u.test(host.querySelector(".notice-region")?.textContent ?? ""))
  assert.deepEqual(calls.at(-1), { method: "POST", path: `/v2/spaces/${SPACE.id}/tree/operations`, body: { operations: [{ op: "restore", delete_batch_id: "dbt_1" }] } })
})

test("文件库：勾选目录就是删它下面的全部，数量按子树算；Esc 取消后焦点回到删除按钮，没有发出请求；Delete 键也能打开确认", async () => {
  const { api, calls } = fakeBackend()
  const host = await mount("en", pages.DataView, { api, lens: "files" })
  await until("files table", () => host.querySelector('input[aria-label="Select folder notes and everything in it"]') !== null)
  await click(checkbox(host, "Select folder notes and everything in it"))
  // The files in a ticked folder are ticked with it and cannot be unticked alone; the bar counts files.
  assert.equal(checkbox(host, "Select a.md").checked, true)
  assert.equal(checkbox(host, "Select a.md").disabled, true)
  assert.match(host.querySelector(".pick-bar")?.textContent ?? "", /1 folder, 2 files selected/u)
  await click(checkbox(host, "Select a.md"))
  await click(button(host, "Move to trash", ".pick-bar"))
  assert.match(host.querySelector(".confirm-panel")?.textContent ?? "", /Move 2 files to the trash/u)
  await key("Escape")
  assert.equal(host.querySelector(".confirm-panel"), null)
  assert.equal(focused()?.textContent, "Move to trash")
  assert.ok(focused()?.closest(".pick-bar"))
  assert.equal(calls.length, 0)

  await click(checkbox(host, "Select c.md"))
  checkbox(host, "Select c.md").focus()
  await key("Delete")
  assert.match(host.querySelector(".confirm-panel")?.textContent ?? "", /Move 3 files to the trash/u)
})

test("大 Space 里没读到目录节点时，目录行从文件路径推出来，照样能勾选、按目录删", async () => {
  const { api, calls } = fakeBackend({ withoutDirs: true })
  const host = await mount("zh", pages.DataView, { api, lens: "files" })
  await until("inferred folder", () => host.querySelector('input[aria-label="选择文件夹 notes 及其中全部内容"]') !== null)
  await click(checkbox(host, "选择文件夹 notes 及其中全部内容"))
  await click(button(host, "移到废纸篓", ".pick-bar"))
  assert.match(host.querySelector(".confirm-panel")?.textContent ?? "", /将 2 个文件移到废纸篓/u)
  await pause(CONFIRM_GUARD_MS + 20)
  await click(button(host, "移到废纸篓", ".confirm-panel"))
  await until("request", () => calls.length === 1)
  assert.deepEqual(calls[0]?.body, { operations: [{ op: "delete", path: "/notes", recursive: true }] })
})

// ---- 废纸篓 → 恢复、永久删除 ----

const FULL = { trash: undefined, purge: undefined, deleteSpace: undefined }

test("废纸篓：列出原路径、删除者和大小；勾选后恢复，逐个按 id 恢复并播报", async () => {
  const { api, calls } = fakeBackend()
  const notices: string[] = []
  let changed = 0
  const host = await mount("zh", pages.Trash, { api, space: SPACE, permissions: FULL, notify: (notice: { text: string }) => { notices.push(notice.text) }, onChanged: () => { changed += 1 } })
  await until("trash rows", () => host.querySelectorAll("tbody tr").length === 3)
  assert.match(text(host), /\/old\/one\.md/u)
  assert.match(text(host), /你/u)
  assert.match(text(host), /2\.0 KiB/u)
  // Restore and Delete permanently are drawn from the start, disabled until a row is ticked.
  assert.equal(button(host, "恢复").disabled, true)
  assert.equal(button(host, "永久删除").disabled, true)
  assert.ok(host.querySelector('button[aria-label="恢复 /old/two.md"]'), "every row has its own Restore")

  await click(checkbox(host, "选择 /old/one.md"))
  await click(button(host, "恢复"))
  await until("restored", () => notices.length === 1)
  assert.deepEqual(calls, [{ method: "POST", path: "/v2/entries/ent_t1/restore", body: undefined }])
  assert.equal(notices[0], "已将 1 项恢复到原路径。")
  assert.equal(changed, 1)
})

test("永久删除：确认面板写明数量、连同记忆、无法撤销，按钮写明动作；Esc 回到原按钮；确认后逐个彻底删除；清空废纸篓一批批清完", async () => {
  const { api, calls } = fakeBackend()
  const notices: string[] = []
  const host = await mount("zh", pages.Trash, { api, space: SPACE, permissions: FULL, notify: (notice: { text: string }) => { notices.push(notice.text) }, onChanged: () => undefined })
  await until("trash rows", () => host.querySelectorAll("tbody tr").length === 3)
  await click(checkbox(host, "选择 /old/one.md"))
  await click(checkbox(host, "选择 /old/two.md"))
  const trigger = button(host, "永久删除")
  trigger.focus()
  await click(trigger)
  const panel = host.querySelector(".confirm-panel")
  assert.ok(panel)
  assert.match(panel.textContent ?? "", /永久删除 2 项/u)
  assert.match(panel.textContent ?? "", /仅由这些文件支持的记忆将被删除/u)
  assert.match(panel.textContent ?? "", /此操作无法撤销/u)
  assert.equal(focused()?.textContent, "永久删除")
  assert.ok(focused()?.closest(".confirm-panel"))
  await key("Escape")
  assert.equal(focused(), trigger)
  assert.equal(calls.length, 0)

  await click(trigger)
  await pause(CONFIRM_GUARD_MS + 20)
  await click(button(host, "永久删除", ".confirm-panel"))
  await until("purged", () => notices.length === 1)
  assert.deepEqual(calls.map((call) => call.path), ["/v2/entries/ent_t1/purge", "/v2/entries/ent_t2/purge"])
  assert.equal(notices[0], "已永久删除 2 项。")

  await until("rows again", () => host.querySelectorAll("tbody tr").length === 3)
  await click(button(host, "清空废纸篓"))
  assert.match(host.querySelector(".confirm-panel")?.textContent ?? "", /清空废纸篓：永久删除 3 项/u)
  await pause(CONFIRM_GUARD_MS + 20)
  await click(button(host, "清空废纸篓", ".confirm-panel"))
  await until("emptied", () => notices.length === 2)
  assert.equal(calls.at(-1)?.path, `/v2/spaces/${SPACE.id}/trash/purge`)
  assert.equal(notices[1], "已清空废纸篓，永久删除 3 项。")
  await until("empty state", () => /没有已删除的文件/u.test(text(host)))
})

// ---- 按角色收起动作 ----

test("没有 manage：恢复能用，永久删除和清空废纸篓禁用并写明原因", async () => {
  const { api } = fakeBackend()
  const host = await mount("zh", pages.Trash, {
    api, space: SPACE, permissions: { trash: undefined, purge: "perm.needManage", deleteSpace: "perm.needManage" }, notify: () => undefined, onChanged: () => undefined,
  })
  await until("trash rows", () => host.querySelectorAll("tbody tr").length === 3)
  assert.equal(button(host, "清空废纸篓").disabled, true)
  await click(checkbox(host, "选择 /three.md"))
  assert.equal(button(host, "永久删除").disabled, true)
  assert.equal(button(host, "恢复").disabled, false)
  assert.match(text(host), /你的角色无权永久删除文件。/u)
})

test("只读会话（没有 knowledge:write）：文件库里移到废纸篓禁用并写明原因；详情里的删除也一样", async () => {
  const { api, calls } = fakeBackend({ capabilities: ["knowledge:read"] })
  const host = await mount("zh", pages.DataView, { api, lens: "files" })
  await until("files table", () => host.querySelector('input[aria-label="选择 c.md"]') !== null)
  await click(checkbox(host, "选择 c.md"))
  await until("reason", () => /你的角色无权在此 Space 中添加或修改文件。/u.test(host.querySelector(".pick-bar")?.textContent ?? ""))
  const remove = button(host, "移到废纸篓", ".pick-bar")
  assert.equal(remove.disabled, true)
  assert.equal(remove.getAttribute("aria-describedby"), "pick-perm")

  const row = [...host.querySelectorAll("tbody tr")].find((item) => item.textContent?.includes("c.md")) as unknown as HTMLElement
  await click(row)
  await until("detail", () => host.querySelector(".detail") !== null)
  assert.equal(button(host, "移到废纸篓", ".detail").disabled, true)
  assert.equal(calls.length, 0)
})

// ---- 删 Space ----

test("删 Space：默认 Space 的按钮禁用并写明原因；要原样输入名称才能确认，确认后发出删除", async () => {
  const { api, calls } = fakeBackend({ spaces: [DEFAULT_SPACE, SPACE] })
  const host = await mount("zh", pages.Spaces, { api })
  await until("spaces", () => buttons(host, "删除 Space").length === 2)
  await until("capabilities", () => buttons(host, "删除 Space")[0]?.disabled === true)
  assert.match(text(host), /默认 Space 不能删除/u)

  const trigger = buttons(host, "删除 Space")[1] as HTMLButtonElement
  await click(trigger)
  const panel = host.querySelector(".confirm-panel")
  assert.ok(panel)
  assert.match(panel.textContent ?? "", /删除 Space“项目资料”/u)
  assert.match(panel.textContent ?? "", /此操作无法撤销/u)
  const input = panel.querySelector("input") as unknown as HTMLInputElement
  assert.equal(focused(), input)
  const confirm = button(host, "删除 Space", ".confirm-panel")
  assert.equal(confirm.disabled, true)
  const type = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
  await type("项目")
  assert.equal(button(host, "删除 Space", ".confirm-panel").disabled, true)
  await type("项目资料")
  assert.equal(button(host, "删除 Space", ".confirm-panel").disabled, false)
  await pause(CONFIRM_GUARD_MS + 20)
  await click(button(host, "删除 Space", ".confirm-panel"))
  await until("deleted", () => /已删除 Space“项目资料”/u.test(host.querySelector(".notice-region")?.textContent ?? ""))
  assert.deepEqual(calls, [{ method: "DELETE", path: `/v2/spaces/${SPACE.id}`, body: undefined }])
  assert.equal(focused()?.id, "main", "那一行没了，焦点交给正文")
})

test("Space details: Save with nothing changed sends no request and closes the form", async () => {
  const { api, calls } = fakeBackend({ spaces: [DEFAULT_SPACE, SPACE] })
  const host = await mount("en", pages.Spaces, { api })
  await until("spaces", () => buttons(host, "Edit details").length === 2)
  await click(buttons(host, "Edit details")[1] as HTMLButtonElement)
  const form = host.querySelector("form")
  assert.ok(form, "the details form")
  await click(button(host, "Save Space"))
  await until("the form closed", () => host.querySelector("form") === null)
  assert.deepEqual(calls, [], "the engine refuses an empty update; none is sent")
})

// ---- 处理进度 ----

test("处理进度：从第一帧画出标题和说明（刷新在页头）；读到之前说正在读取；读到后按互不重叠的状态计数，失败用错误色", async () => {
  const state = (entries: readonly { id: string; knowledge: { state: string } }[], options: { etaSeconds?: number; checked?: boolean } = {}) => ({
    summary: pages.fromEntries(entries as never), etaSeconds: options.etaSeconds, checked: options.checked ?? true, refreshing: false, kick: () => undefined, refresh: () => undefined,
  })
  const busy = [
    { id: "1", knowledge: { state: "readable" } }, { id: "2", knowledge: { state: "readable" } }, { id: "3", knowledge: { state: "searchable" } },
    { id: "4", knowledge: { state: "indexed" } }, { id: "5", knowledge: { state: "failed" } },
  ]
  // Not read yet: the section, its help and the bar's place are all there; Refresh is in the page header
  //, not in the section.
  let host = await mount("zh", pages.ProgressStrip, { state: state(busy, { checked: false }), nonFile: { n: 2, exact: true } })
  assert.equal(host.querySelector(".section-title")?.textContent, "处理进度")
  assert.ok(host.querySelector('.lx-disclosure-help button[aria-label="处理状态说明"]'))
  assert.equal(host.querySelector('button[aria-label="刷新处理状态"]'), null)
  assert.ok(host.querySelector(".progress-track"))
  assert.match(host.querySelector(".progress-line")?.textContent ?? "", /正在读取处理状态…/u)
  assert.equal(host.querySelectorAll(".progress-note").length, 1, "the note's line is held while the status is read")
  assert.doesNotMatch(text(host), /含 2 个链接和对话/u)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  // Read, but the list is still loading (no count of links and conversations yet): the line stays held, no number.
  host = await mount("zh", pages.ProgressStrip, { state: state(busy) })
  assert.equal(host.querySelectorAll(".progress-note").length, 1)
  assert.doesNotMatch(text(host), /链接和对话/u)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  // No Space could be read: "–", not "reading" forever.
  host = await mount("zh", pages.ProgressStrip, { state: state(busy, { checked: false }), unavailable: true })
  assert.equal(host.querySelector(".progress-line")?.textContent, "–")
  assert.equal(host.querySelector(".progress-bar"), null)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  host = await mount("zh", pages.ProgressStrip, { state: state(busy, { etaSeconds: 150 }), nonFile: { n: 2, exact: true } })
  const line = host.querySelector(".progress-line")?.textContent ?? ""
  // Disjoint counts that add up to the total, in the one vocabulary.
  assert.match(line, /^共 5 个文件：/u)
  assert.match(line, /已就绪 1/u)
  assert.match(line, /可搜索 1/u)
  assert.match(line, /失败 1/u)
  // The estimate is for the rest to become searchable, not for every step to finish.
  assert.match(line, /预计 3 分钟后全部可搜索/u)
  assert.equal(host.querySelector(".progress-failed")?.textContent?.includes("失败 1"), true)
  assert.equal(host.querySelector(".progress-line")?.getAttribute("role"), "status")
  assert.ok(host.querySelector(".progress-bar"))
  assert.match(text(host), /含 2 个链接和对话。/u)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  host = await mount("en", pages.ProgressStrip, { state: state([busy[3]] as never), nonFile: { n: 0, exact: true } })
  assert.match(host.querySelector(".progress-line")?.textContent ?? "", /^1 file ready$/u)
})

test("处理进度：可搜索不等于处理完——另起一行说后续处理还在进行的文件数，和记忆提炼自己的预计时间", async () => {
  const state = (body: Parameters<typeof pages.fromSpaceSummary>[0]) => ({
    summary: pages.fromSpaceSummary(body), etaSeconds: body.eta_seconds, checked: true, refreshing: false, kick: () => undefined, refresh: () => undefined,
  })
  // A large import: the rest is searchable in minutes, memory extraction takes hours.
  const importing = {
    counts: { queued: 40, processing: 4, searchable: 60, ready: 8, failed: 0 },
    eta_seconds: 150,
    memory: { pending: 60, eta_seconds: 7_500, files: "distill" },
  }
  let host = await mount("en", pages.ProgressStrip, { state: state(importing), nonFile: { n: 0, exact: true } })
  assert.match(host.querySelector(".progress-line")?.textContent ?? "", /60 searchable/u)
  assert.match(host.querySelector(".progress-line")?.textContent ?? "", / · all searchable in about 3 min$/u)
  assert.equal(
    host.querySelector(".progress-enriching")?.textContent,
    "Search already finds 60 files whose follow-up processing, such as memory extraction, is still running. Memory extraction: about 2 h 5 min left.",
  )
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  // Only background steps left, without an estimate from the memory lane: the count alone.
  host = await mount("zh", pages.ProgressStrip, {
    state: state({ counts: { queued: 0, processing: 0, searchable: 1, ready: 3, failed: 0 }, memory: { pending: 0, files: "index_only" } }),
    nonFile: { n: 0, exact: true },
  })
  assert.equal(host.querySelector(".progress-enriching")?.textContent, "1 个文件已可搜索，后续处理（如记忆提炼）仍在进行。")
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  // Everything done: no such line.
  host = await mount("en", pages.ProgressStrip, { state: state({ counts: { queued: 0, processing: 0, searchable: 0, ready: 4, failed: 0 } }), nonFile: { n: 0, exact: true } })
  assert.equal(host.querySelector(".progress-enriching"), null)
  act(() => { root?.unmount() })
  root = undefined
  document.body.innerHTML = '<main id="main" tabindex="-1"><div id="root"></div></main>'
  // Counted from the list, `searchable` is not indexed yet: no enrichment line.
  host = await mount("en", pages.ProgressStrip, {
    state: { summary: pages.fromEntries([{ id: "1", knowledge: { state: "searchable" } }] as never), etaSeconds: undefined, checked: true, refreshing: false, kick: () => undefined, refresh: () => undefined },
    nonFile: { n: 0, exact: true },
  })
  assert.equal(host.querySelector(".progress-enriching"), null)
})
