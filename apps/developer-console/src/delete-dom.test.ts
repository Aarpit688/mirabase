import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import { act, type ComponentType } from "react"

import { click, control, fileOf, json, key, menuItem, PAGE_PROPS, pause, rowNames, rowOf, SPACE, STAMP, startKit, text, until, type Kit, type Props } from "./pages/files/test-kit.ts"

// Deleting from the Files page: a file or a folder goes to the trash at once and can be taken back; deleting for good
// and emptying the trash ask first, in the place of the bar, and only for a person who may.

let kit: Kit
let Files: ComponentType<Props>

before(async () => {
  kit = await startKit("delete-dom")
  ;({ Files } = await kit.load<{ Files: ComponentType<Props> }>("/src/pages/Files.tsx"))
})
after(async () => { await kit.close() })
beforeEach(() => { kit.reset() })

const FILES = [fileOf("ent_a", "/specs/a.md"), fileOf("ent_b", "/specs/b.md"), fileOf("ent_e", "/README.md"), fileOf("ent_f", "/notes.md")]
const TRASHED = [
  { ...fileOf("ent_t1", "/specs/old.md"), file: null, trash: { deleted_at: STAMP, path: "/specs/old.md", deleted_by: "prn_me" } },
  { ...fileOf("ent_t2", "/data/gone.csv"), file: null, trash: { deleted_at: STAMP, path: "/data/gone.csv", deleted_by: "prn_me" } },
]
/** Longer than the guard of a confirmation against a double click. */
const GUARD = 500
const OPERATIONS = `POST /v2/spaces/${SPACE.id}/tree/operations`

async function menuOf(name: string): Promise<string[]> {
  // The button waits for the verbs' own chunk.
  await until("the menu's button", () => rowOf(name).querySelector('button[aria-label="More actions"]:not([disabled])') !== null)
  await click(rowOf(name).querySelector('button[aria-label="More actions"]') as unknown as Element)
  await until("the menu", () => document.querySelector('[role="menu"]') !== null)
  return [...document.querySelectorAll('[role="menuitem"]')].map((item) => text(item as unknown as HTMLElement))
}

test("Move to trash takes the file away at once, says so, and Undo puts it back", async () => {
  const { api, bodies } = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().includes("README.md"))
  await menuOf("README.md")
  await click(menuItem("Move to trash"))
  await until("the request", () => bodies.length === 1)
  assert.deepEqual(bodies[0]?.body, { operations: [{ op: "delete", path: "/README.md" }] })
  await until("the row is gone", () => !rowNames().includes("README.md"))
  assert.equal(kit.notice(), "Moved 1 file to trash")
  assert.equal(document.querySelector('[data-testid="confirm"]'), null, "a move to the trash is not asked about: it can be undone")
  await act(async () => { assert.equal(kit.undo(), true) })
  await until("the restore", () => bodies.length === 2)
  assert.deepEqual(bodies[1]?.body, { operations: [{ op: "restore", delete_batch_id: "batch_1" }] })
})

test("a folder goes with everything in it, counted before it goes", async () => {
  const { api, bodies, requests } = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().includes("specs/"))
  await menuOf("specs/")
  await click(menuItem("Move to trash"))
  await until("the request", () => bodies.length === 1)
  assert.ok(requests.some((request) => request.includes("recursive=true") && request.includes("path=%2Fspecs")), "the folder is counted first")
  assert.deepEqual(bodies[0]?.body, { operations: [{ op: "delete", path: "/specs", recursive: true }] })
  await until("the notice", () => kit.notice() === "Moved 2 files to trash")
  await until("the row is gone", () => !rowNames().includes("specs/"))
})

test("ticked files go to the trash in one request from the selection bar", async () => {
  const { api, bodies } = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().includes("README.md"))
  await click(rowOf("README.md").querySelector('input[type="checkbox"]') as unknown as Element)
  await click(rowOf("notes.md").querySelector('input[type="checkbox"]') as unknown as Element)
  await until("the selection", () => /2 selected/u.test(text()))
  await click(control("Move to trash", document.querySelector(".x-selectionbar") as unknown as HTMLElement))
  await until("the request", () => bodies.length === 1)
  assert.deepEqual(bodies[0]?.body, { operations: [{ op: "delete", path: "/notes.md" }, { op: "delete", path: "/README.md" }] })
  await until("the selection ends", () => !/selected/u.test(text()))
  assert.equal(kit.notice(), "Moved 2 files to trash")
})

test("a refused move to the trash keeps the row and says why", async () => {
  const { api } = kit.engine({ entries: FILES, routes: { [OPERATIONS]: { status: 403, code: "forbidden" } } })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the list", () => rowNames().includes("README.md"))
  await menuOf("README.md")
  await click(menuItem("Move to trash"))
  await until("the reason", () => kit.notice() !== undefined)
  assert.doesNotMatch(kit.notice() ?? "", /^Moved/u)
  assert.equal(rowNames().includes("README.md"), true)
})

test("Delete permanently asks first; Cancel sends nothing, the confirmation deletes", async () => {
  kit.reset("/files?view=trash")
  let inTrash = TRASHED
  const { api, requests } = kit.engine({ entries: FILES, routes: {
    "GET /v2/entries": (url) => (url.searchParams.get("trashed") === "true" ? json({ data: inTrash }) : undefined),
    "POST /v2/entries/ent_t1/purge": () => { inTrash = inTrash.filter((item) => item.id !== "ent_t1"); return json({ job_id: "job_1" }) },
  } })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the trash", () => rowNames().length === 2)
  await menuOf("old.md")
  await click(menuItem("Delete permanently"))
  await until("the question", () => document.querySelector('[data-testid="confirm"]') !== null)
  const question = () => document.querySelector('[data-testid="confirm"]') as unknown as HTMLElement
  assert.match(text(question()), /Delete 1 file permanently\?/u)
  assert.match(text(question()), /This cannot be undone\./u)
  await click(control("Cancel", question()))
  await until("the question closes", () => document.querySelector('[data-testid="confirm"]') === null)
  assert.equal(requests.filter((request) => request.includes("/purge")).length, 0)

  await menuOf("old.md")
  await click(menuItem("Delete permanently"))
  await until("the question", () => document.querySelector('[data-testid="confirm"]') !== null)
  await act(async () => { await pause(GUARD) })
  await click(control("Delete permanently", question()))
  await until("the request", () => requests.includes("POST /v2/entries/ent_t1/purge"))
  await until("the row is gone", () => rowNames().join() === "gone.csv")
  assert.equal(kit.notice(), "Deleted 1 file permanently")
})

for (const way of ["Escape", "Cancel"] as const) {
  test(`${way} on a question of the trash gives the focus back to the row, or to the button that asked`, async () => {
    kit.reset("/files?view=trash")
    const { api, requests } = kit.engine({ entries: FILES, trash: TRASHED as never })
    await kit.mount("en", Files, { api, ...PAGE_PROPS })
    await until("the trash", () => rowNames().length === 2)
    const question = () => document.querySelector('[data-testid="confirm"]') as unknown as HTMLElement | null
    const focused = () => document.activeElement as unknown as HTMLElement
    const takeBack = async () => {
      await until("the question", () => question() !== null)
      if (way === "Escape") await key(focused(), "Escape")
      else await click(control("Cancel", question() as HTMLElement))
      await until("the question closes", () => question() === null)
    }
    // From a row's menu: the row, so J goes on from there.
    await menuOf("old.md")
    await click(menuItem("Delete permanently"))
    await takeBack()
    assert.equal(focused().dataset["row"], rowOf("old.md").dataset["row"])
    // From the filter bar, which the question replaces: its button, drawn anew.
    await click(control("Empty trash"))
    await takeBack()
    assert.equal(text(focused()), "Empty trash")
    // From the selection bar, which the question replaces in part.
    await click(rowOf("old.md").querySelector('input[type="checkbox"]') as unknown as Element)
    const bar = () => document.querySelector('[data-testid="selection-bar"]') as unknown as HTMLElement
    await until("the bar's verbs", () => /Delete permanently/u.test(text(bar())))
    await click(control("Delete permanently", bar()))
    await takeBack()
    assert.equal(text(focused()), "Delete permanently")
    assert.ok(focused().closest(".x-selectionbar"))
    assert.equal(requests.some((request) => request.includes("purge")), false)
  })
}

test("Empty trash asks first and goes on until the trash says it is empty", async () => {
  kit.reset("/files?view=trash")
  let turns = 0
  let inTrash = TRASHED
  const { api } = kit.engine({ entries: FILES, routes: {
    "GET /v2/entries": (url) => (url.searchParams.get("trashed") === "true" ? json({ data: inTrash }) : undefined),
    [`POST /v2/spaces/${SPACE.id}/trash/purge`]: () => { turns += 1; if (turns === 2) inTrash = []; return json({ purged: [], has_more: turns < 2 }) },
  } })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the trash", () => rowNames().length === 2)
  await click(control("Empty trash"))
  await until("the question", () => document.querySelector('[data-testid="confirm"]') !== null)
  assert.equal(turns, 0)
  // A click that lands the moment the question opens is not taken for the answer.
  await click(control("Empty trash", document.querySelector('[data-testid="confirm"]') as unknown as HTMLElement))
  assert.equal(turns, 0)
  await act(async () => { await pause(GUARD) })
  await click(control("Empty trash", document.querySelector('[data-testid="confirm"]') as unknown as HTMLElement))
  await until("both turns", () => turns === 2)
  await until("the empty trash", () => /The trash is empty\./u.test(text()))
  assert.equal(kit.notice(), "Trash emptied")
})

test("a person without the right to delete for good is offered Restore only, and Empty trash says who can", async () => {
  kit.reset("/files?view=trash")
  const { api } = kit.engine({ entries: FILES, trash: TRASHED as never, capabilities: ["knowledge:read", "knowledge:write"] })
  await kit.mount("en", Files, { api, ...PAGE_PROPS, session: { role: "member" }, space: { ...SPACE, access_role: "editor" } })
  await until("the trash", () => rowNames().length === 2)
  const items = await menuOf("old.md")
  assert.equal(items.includes("Restore"), true)
  assert.equal(items.includes("Delete permanently"), false)
  assert.equal((control("Empty trash") as unknown as HTMLButtonElement).disabled, true)
  assert.match(text(), /Only the Space owner can delete permanently\./u)
})

/** A key on what has the focus, or on the page. */
async function press(key: string, target?: Element): Promise<void> {
  if (target !== undefined) await act(async () => { (target as unknown as HTMLElement).focus() })
  const at = (target ?? document.activeElement ?? document.body) as unknown as HTMLElement
  await act(async () => { at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })) })
  await pause(60)
}

test("Backspace and Delete move nothing to the trash until the person chose a row", async () => {
  kit.reset("/files")
  const { api, bodies } = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the rows", () => rowNames().length > 0)
  await pause(60)
  for (const key of ["Backspace", "Delete"]) await press(key)
  assert.deepEqual(bodies.map((sent) => sent.route), [], "a list that only loaded has no chosen row")
  // Moved to by the keyboard, the row is the one the key is about.
  await press("ArrowDown", document.querySelector('[data-row][tabindex="0"]') as unknown as Element)
  const moved = text(document.activeElement?.closest("[data-row]") as unknown as HTMLElement)
  await press("Delete")
  await until("the request", () => bodies.length > 0)
  assert.equal(bodies.length, 1)
  const [operation] = (bodies[0]?.body as { operations: { op: string; path: string }[] }).operations
  assert.equal(operation?.op, "delete")
  assert.ok(moved.startsWith((operation?.path ?? "?").slice((operation?.path ?? "?").lastIndexOf("/") + 1)), `${moved}: ${String(operation?.path)}`)
})

test("a file opened under another Space's address is deleted in its own Space, and the address says which that is", async () => {
  const other = fileOf("ent_o", "/README.md", { space_id: "col_2" })
  kit.reset("/files?open=file:ent_o")
  const { api, bodies } = kit.engine({ entries: FILES, routes: {
    "GET /v2/entries/ent_o": () => json(other),
    "POST /v2/spaces/col_2/tree/operations": () => json({ delete_batch_id: "batch_2", affected_count: 1, operations: [] }),
  } })
  // The Space in view stays `Docs`, which has a README.md of its own: the frame has not followed the address yet.
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the file", () => /README\.md/u.test(document.querySelector(".x-inspector")?.textContent ?? ""))
  await until("the address", () => new URLSearchParams(location.search).get("space") === "col_2")
  const button = () => [...document.querySelectorAll(".x-inspector-foot button")].find((item) => item.textContent === "Move to trash") as unknown as Element | undefined
  await until("the foot", () => button() !== undefined)
  await click(button() as Element)
  await until("the request", () => bodies.length > 0)
  assert.deepEqual(bodies.map((sent) => sent.route), ["POST /v2/spaces/col_2/tree/operations"])
})
