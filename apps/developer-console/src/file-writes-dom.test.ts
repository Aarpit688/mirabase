import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, type ComponentType } from "react"

import { click, control, fileOf, has, json, key, PAGE_PROPS, rowNames, rowOf, startKit, text, type, until, type Kit, type Props } from "./pages/files/test-kit.ts"

// What a person writes from the Files page: uploads through the dock (its target line, a folder's Upload here), a new
// folder, a rename, a move of ticked files, and the form of a new file.

let kit: Kit
let Page: ComponentType<Props>

before(async () => {
  kit = await startKit("file-writes-dom")
  const { Files } = await kit.load<{ Files: ComponentType<Props> }>("/src/pages/Files.tsx")
  const { UploadDock } = await kit.load<{ UploadDock: ComponentType<Props> }>("/src/pages/files/UploadDock.tsx")
  Page = kit.together(Files, UploadDock) as ComponentType<Props>
})
after(async () => { await kit.close() })
beforeEach(() => { kit.reset() })

const FILES = [fileOf("ent_a", "/specs/a.md"), fileOf("ent_b", "/specs/b.md"), fileOf("ent_e", "/README.md")]

const dock = (): HTMLElement | null => document.querySelector(".x-f-dock") as unknown as HTMLElement | null
const targetField = (): HTMLInputElement => {
  const field = dock()?.querySelector(".x-f-dock-target input:not([type=file])")
  assert.ok(field, `no target line in the dock: ${text(dock() ?? document.body).slice(0, 300)}`)
  return field as unknown as HTMLInputElement
}

/** Chooses files in the dock's hidden file input, as the browser's picker would. */
async function choose(files: readonly File[]): Promise<void> {
  const input = dock()?.querySelector('input[type="file"]') as unknown as HTMLInputElement
  assert.ok(input, "no file input")
  Object.defineProperty(input, "files", { value: files, configurable: true })
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true }) as unknown as Event) })
}

test("Upload files opens the dock on a target line for the folder in view, and a chosen file is sent there", async () => {
  const sent: string[] = []
  const { api } = kit.engine({ entries: FILES, routes: { "PUT *": (url, init) => { sent.push(`${url.searchParams.get("path") ?? ""} ${new Headers(init?.headers).get("if-none-match") ?? ""}`); return json({ entry: { id: "ent_new" }, version_id: "ver_1" }, 201) } } })
  await kit.mount("en", Page, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().includes("README.md"))
  assert.equal(dock()?.querySelector(".x-f-dock-target") ?? null, null, "the target line is not there before it is asked for")
  await click(document.querySelector('button[data-primary="true"]') as unknown as Element)
  await until("the target line", () => dock()?.querySelector(".x-f-dock-target") != null)
  assert.match(text(dock() as HTMLElement), /Upload to/u)
  assert.equal(targetField().value, "/")
  await type(targetField(), "/specs")
  await choose([new File(["hello"], "hello.md", { type: "text/markdown" })])
  await until("the upload", () => sent.length === 1)
  // The name is joined to the folder that was typed; a file of that name is not replaced unless the person says so.
  assert.deepEqual(sent, ["/specs/hello.md *"])
  await until("the result", () => /1 file uploaded/u.test(text(dock() as HTMLElement)))
  assert.match(control("Open", dock() as HTMLElement).getAttribute("href") ?? "", /open=file(:|%3A)ent_new/u)
  assert.equal(dock()?.querySelector(".x-f-dock-target") ?? null, null, "the target line closes once files are chosen")
})

test("closing the dock takes the finished files away; those still waiting stay in it and are sent, and then it closes empty", async () => {
  const { uploadQueue } = await kit.load<typeof import("./shell/upload-store.ts")>("/src/shell/upload-store.ts")
  const sent: string[] = []
  const answers: (() => void)[] = []
  // Each file is on its way until the test lets it arrive; the first one is refused.
  const { api } = kit.engine({ entries: FILES, routes: { "PUT *": ((url: URL) => {
    const at = sent.push(url.searchParams.get("path") ?? "")
    return new Promise<Response>((resolve) => { answers.push(() => { resolve(at === 1 ? json({ error: { code: "bad_gateway", message: "x" } }, 502) : json({ entry: { id: `ent_new${String(at)}` }, version_id: "ver_1" }, 201)) }) })
  }) as never } })
  await kit.mount("en", Page, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().includes("README.md"))
  await click(document.querySelector('button[data-primary="true"]') as unknown as Element)
  await until("the target line", () => dock()?.querySelector(".x-f-dock-target") != null)
  await choose(["one.md", "two.md", "three.md", "four.md"].map((name) => new File(["hello"], name, { type: "text/markdown" })))
  const queued = () => uploadQueue().items.map((item) => `${item.file.name} ${item.state}`)
  const arrive = async (at: number) => { await until(`file ${String(at + 1)} on its way`, () => answers.length > at); await act(async () => { answers[at]?.() }) }
  await arrive(0)
  await arrive(1)
  await until("the third on its way", () => sent.length === 3)
  assert.deepEqual(queued(), ["one.md failed", "two.md done", "three.md sending", "four.md waiting"])
  await click(control("Clear finished uploads", dock() as HTMLElement))
  assert.deepEqual(queued(), ["three.md sending", "four.md waiting"])
  await arrive(2)
  await arrive(3)
  await until("all sent", () => queued().join() === "three.md done,four.md done")
  assert.deepEqual(sent, ["/one.md", "/two.md", "/three.md", "/four.md"])
  await click(control("Close", dock() as HTMLElement))
  assert.deepEqual(queued(), [], "nothing is left for the dock to show")
})

test("the browser is asked before a reload while files are on their way, and not once they are written", async () => {
  // Every `beforeunload` listener of the window, as the browser would hold them.
  const asking = new Set<unknown>()
  const add = window.addEventListener.bind(window)
  const remove = window.removeEventListener.bind(window)
  let most = 0
  window.addEventListener = ((type: string, listener: EventListener, options?: boolean | AddEventListenerOptions) => { if (type === "beforeunload") { asking.add(listener); most = Math.max(most, asking.size) } add(type, listener, options) }) as typeof window.addEventListener
  window.removeEventListener = ((type: string, listener: EventListener, options?: boolean | EventListenerOptions) => { if (type === "beforeunload") asking.delete(listener); remove(type, listener, options) }) as typeof window.removeEventListener
  try {
    const { api } = kit.engine({ entries: FILES, routes: { "PUT *": () => json({ entry: { id: "ent_new" }, version_id: "ver_1" }, 201) } })
    await kit.mount("en", Page, { api, ...PAGE_PROPS })
    await until("the list", () => rowNames().includes("README.md"))
    await click(document.querySelector('button[data-primary="true"]') as unknown as Element)
    await until("the target line", () => dock()?.querySelector(".x-f-dock-target") != null)
    assert.equal(asking.size, 0, "nothing is on its way yet")
    await choose([new File(["hello"], "hello.md", { type: "text/markdown" })])
    await until("the result", () => /1 file uploaded/u.test(text(dock() as HTMLElement)))
    assert.equal(most, 1, "one guard was set once a file was on its way")
    await until("the guard is gone", () => asking.size === 0)
  } finally {
    window.addEventListener = add
    window.removeEventListener = remove
  }
})

test("a folder's Upload here opens the target line on that folder", async () => {
  const { api } = kit.engine({ entries: FILES })
  await kit.mount("en", Page, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().includes("a.md"))
  await until("the verbs", () => (rowOf("specs/").querySelector('button[aria-label="More actions"]') as unknown as HTMLButtonElement).disabled === false)
  await click(rowOf("specs/").querySelector('button[aria-label="More actions"]') as unknown as Element)
  await until("the menu", () => document.querySelector('[role="menu"]') !== null)
  await click(control("Upload here"))
  await until("the target line", () => dock()?.querySelector(".x-f-dock-target") != null)
  assert.equal(targetField().value, "/specs/")
})

test("a file that is already there fails with the reason, and Replace sends it again without the guard", async () => {
  const sent: string[] = []
  const { api } = kit.engine({ entries: FILES, routes: { "PUT *": (_url, init) => {
    const guard = new Headers(init?.headers).get("if-none-match")
    sent.push(guard ?? "none")
    return guard === "*" ? json({ error: { code: "precondition_failed", message: "exists" } }, 412) : json({ entry: { id: "ent_a" }, version_id: "ver_2" })
  } } })
  await kit.mount("en", Page, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().includes("README.md"))
  await click(document.querySelector('button[data-primary="true"]') as unknown as Element)
  await until("the target line", () => dock()?.querySelector(".x-f-dock-target") != null)
  await choose([new File(["x"], "README.md", { type: "text/markdown" })])
  await until("the reason", () => /A file with this name is already there\./u.test(text(dock() as HTMLElement)))
  assert.equal(has("Retry", dock() as HTMLElement), false, "trying again would fail the same way")
  await click(control("Replace", dock() as HTMLElement))
  await until("the second request", () => sent.length === 2)
  assert.deepEqual(sent, ["*", "none"])
  await until("the result", () => /1 file uploaded/u.test(text(dock() as HTMLElement)))
})

test("New folder asks for a name in the place of the filter bar and creates the folder", async () => {
  const { api, bodies } = kit.engine({ entries: FILES })
  await kit.mount("en", Page, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().includes("README.md"))
  await click(control("New"))
  await until("the menu", () => document.querySelector('[role="menu"]') !== null)
  await click(control("Folder"))
  await until("the form", () => document.querySelector(".x-f-formbar") !== null)
  const bar = document.querySelector(".x-f-formbar") as unknown as HTMLElement
  assert.match(text(bar), /New folder in \//u)
  assert.equal(document.querySelector(".x-filterbar"), null, "the form takes the bar's place")
  // A name with a slash is refused in words before anything is sent.
  await type(bar.querySelector("input") as unknown as Element, "a/b")
  await click(control("Create folder", bar))
  await until("the reason", () => bar.querySelector('[role="alert"]') !== null)
  assert.equal(bodies.length, 0)
  await type(bar.querySelector("input") as unknown as Element, "plans")
  await click(control("Create folder", bar))
  await until("the request", () => bodies.length === 1)
  assert.deepEqual(bodies[0]?.body, { operations: [{ op: "mkdir", path: "/plans" }] })
  await until("the bar is back", () => document.querySelector(".x-f-formbar") === null)
  assert.equal(kit.notice(), "Created plans/")
})

test("Rename moves the file to its new name in the same folder; Escape leaves the form", async () => {
  kit.reset("/files?open=file:ent_a&do=rename")
  const { api, bodies } = kit.engine({ entries: FILES, routes: { "GET /v2/entries/ent_a/content": () => new Response("# A\n", { headers: { "content-type": "text/markdown" } }) } })
  await kit.mount("en", Page, { api, ...PAGE_PROPS })
  await until("the form", () => document.querySelector(".x-inspector .x-f-form") !== null)
  const form = document.querySelector(".x-inspector .x-f-form") as unknown as HTMLElement
  const field = form.querySelector("input") as unknown as HTMLInputElement
  assert.equal(field.value, "a.md")
  await type(field, "pricing.md")
  await click(control("Rename", form))
  await until("the request", () => bodies.length === 1)
  assert.deepEqual(bodies[0]?.body, { operations: [{ op: "move", from: "/specs/a.md", to: "/specs/pricing.md" }] })
  await until("the form closes", () => !/do=rename/u.test(location.search))
  assert.equal(kit.notice(), "Renamed to pricing.md")

  kit.reset("/files?open=file:ent_b&do=rename")
  const second = kit.engine({ entries: FILES })
  await kit.mount("en", Page, { api: second.api, ...PAGE_PROPS })
  await until("the form", () => document.querySelector(".x-inspector .x-f-form") !== null)
  await key(document.querySelector(".x-inspector .x-f-form input") as unknown as Element, "Escape")
  await until("the form closes", () => !/do=rename/u.test(location.search))
  assert.match(location.search, /open=file(:|%3A)ent_b/u, "the file stays open")
  assert.equal(second.bodies.length, 0)
})

test("ticked files are moved to a folder in one request", async () => {
  kit.reset("/files?view=flat")
  const { api, bodies } = kit.engine({ entries: FILES })
  await kit.mount("en", Page, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().length === 3)
  await click(rowOf("a.md").querySelector('input[type="checkbox"]') as unknown as Element)
  await click(rowOf("b.md").querySelector('input[type="checkbox"]') as unknown as Element)
  await until("the selection", () => /2 selected/u.test(text()))
  await click(control("Move", document.querySelector(".x-selectionbar") as unknown as HTMLElement))
  await until("the form", () => document.querySelector(".x-f-formbar") !== null)
  const bar = document.querySelector(".x-f-formbar") as unknown as HTMLElement
  assert.equal((bar.querySelector("input") as unknown as HTMLInputElement).value, "/specs")
  await type(bar.querySelector("input") as unknown as Element, "/archive/")
  await click(control("Move", bar))
  await until("the request", () => bodies.length === 1)
  assert.deepEqual(bodies[0]?.body, { operations: [{ op: "move", from: "/specs/a.md", to: "/archive/a.md" }, { op: "move", from: "/specs/b.md", to: "/archive/b.md" }] })
  assert.equal(kit.notice(), "Moved to archive/")
})

test("New file opens its form over the list, in the folder in view, and closing it leaves the address clean", async () => {
  kit.reset("/files?path=/specs/")
  const { api } = kit.engine({ entries: FILES })
  await kit.mount("en", Page, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().includes("a.md"))
  await click(control("New"))
  await until("the menu", () => document.querySelector('[role="menu"]') !== null)
  await click(control("File"))
  await until("the form", () => document.querySelector('section[aria-label="New file"]') !== null)
  assert.match(location.search, /new=file/u)
  const form = document.querySelector('section[aria-label="New file"]') as unknown as HTMLElement
  assert.equal(form.getAttribute("data-width"), "full")
  assert.match(text(form), /\/specs\//u)
  await click(control("Close", form))
  await until("the form closes", () => document.querySelector('section[aria-label="New file"]') === null)
  assert.doesNotMatch(location.search, /new=/u)
})
