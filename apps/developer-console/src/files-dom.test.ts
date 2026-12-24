import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"
import type { ComponentType } from "react"

import { click, control, fileOf, has, json, PAGE_PROPS, rowNames, rowOf, SPACE, STAMP, startKit, text, type, until, type Kit, type Props } from "./pages/files/test-kit.ts"

// The Files page mounted against a fake engine: the three views, the Summary column, folders that load when they are
// opened, the partly loaded Flat list, the filters and where each one asks, the states of the list, and what a person
// who may not write sees.

let kit: Kit
let Files: ComponentType<Props>

before(async () => {
  kit = await startKit("files-dom")
  ;({ Files } = await kit.load<{ Files: ComponentType<Props> }>("/src/pages/Files.tsx"))
})
after(async () => { await kit.close() })
beforeEach(() => { kit.reset() })

const FILES = [
  fileOf("ent_a", "/specs/a.md", { summary: "Plans and prices.\n\n## Key points\n- one" }),
  fileOf("ent_b", "/specs/b.md", { knowledge: { state: "readable" } }),
  fileOf("ent_c", "/specs/c.pdf", { knowledge: { state: "failed", error: { code: "parse_failed", message: "x" } } }),
  fileOf("ent_d", "/data/d.csv", { knowledge: { state: "indexed", parsed: { rows: 24, sheets: 2 } } } as never),
  fileOf("ent_e", "/README.md", { summary: "Entry point." }),
]

const summaryOf = (name: string): string => text(rowOf(name).querySelector("td:not(.x-cell-name):not(.x-cell-check)") as unknown as HTMLElement)

test("the Summary column shows the stage, then the failure, then the summary's first paragraph, then the parsed counts", async () => {
  kit.reset("/files?view=flat")
  const { api } = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the flat list", () => rowNames().length === 5)
  assert.equal(summaryOf("b.md"), "Parsing")
  assert.match(summaryOf("c.pdf"), /^Failed · /u)
  assert.equal(summaryOf("a.md"), "Plans and prices.")
  assert.match(summaryOf("d.csv"), /24 rows/u)
  // Flat names each file's folder beside it; the count in the bar is exact because the list was read to its end.
  assert.match(text(rowOf("a.md")), /a\.mdspecs\//u)
  assert.match(text(), /5 items · 5\.9 KiB/u)
})

test("Folders: a small Space opens unfolded with a count on every folder; what the person folds is kept", async () => {
  const { api } = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the unfolded tree", () => rowNames().includes("a.md"))
  assert.deepEqual(rowNames(), ["data/", "d.csv", "specs/", "a.md", "b.md", "c.pdf", "README.md"])
  // A folder says how many files it holds, after how many of them failed.
  assert.match(text(rowOf("specs/")), /3 files/u)
  assert.match(text(rowOf("data/")), /1 file(?!s)/u)
  assert.equal(rowOf("specs/").getAttribute("aria-expanded"), "true")
  assert.equal(document.activeElement?.closest("[data-row]") ?? null, null, "nothing takes the focus on load")
  // Folding one keeps the others as they are, for this Space, and takes its rows away without another read.
  await click(rowOf("specs/").querySelector("a.x-row-link") as unknown as Element)
  assert.deepEqual(rowNames(), ["data/", "d.csv", "specs/", "README.md"])
  assert.match(text(rowOf("specs/")), /1 failed.*3 files/u, "a closed folder keeps its count")
  assert.match(JSON.stringify(Object.keys(localStorage).map((name) => localStorage.getItem(name))), /folders\.col_1[^\]]*\/data/u)
  assert.equal(location.search, "", "a folder's name does not move the address")
})

test("Folders: what the person left folded stays folded, and a folder is read only when it is opened", async () => {
  const first = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api: first.api, ...PAGE_PROPS })
  await until("the unfolded tree", () => rowNames().includes("a.md"))
  await click(rowOf("specs/").querySelector("a.x-row-link") as unknown as Element)
  await click(rowOf("data/").querySelector("a.x-row-link") as unknown as Element)
  assert.deepEqual(rowNames(), ["data/", "specs/", "README.md"])
  kit.unmount()
  const { api, requests } = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the root", () => rowNames().includes("specs/"))
  assert.deepEqual(rowNames(), ["data/", "specs/", "README.md"])
  assert.equal(requests.filter((request) => request.includes("/tree?path=%2Fspecs")).length, 0)
  await click(rowOf("specs/").querySelector("a.x-row-link") as unknown as Element)
  await until("the folder's files", () => rowNames().includes("a.md"))
  assert.equal(requests.filter((request) => request.includes("/tree?path=%2Fspecs")).length, 1)
})

test("a Space of more than fifty items opens with its folders closed", async () => {
  const many = Array.from({ length: 51 }, (_unused, index) => fileOf(`ent_${String(index)}`, `/notes/n${String(index).padStart(3, "0")}.md`))
  const { api } = kit.engine({ entries: many })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the root", () => rowNames().includes("notes/"))
  await until("the count", () => /51 files/u.test(text(rowOf("notes/"))))
  assert.deepEqual(rowNames(), ["notes/"])
})

test("a folder that cannot be read says so on its row", async () => {
  const { api } = kit.engine({ entries: FILES, routes: { [`GET /v2/spaces/${SPACE.id}/tree`]: (url) => (url.searchParams.get("path") === "/specs" ? json({ error: { code: "bad_gateway", message: "x" } }, 502) : undefined) } })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the root", () => rowNames().includes("specs/"))
  await until("the reason", () => /This folder could not be read\./u.test(text(rowOf("specs/"))))
})

test("Flat on a list that is not read to its end says how much is loaded, and that the order is of the loaded files", async () => {
  kit.reset("/files?view=flat")
  const many = Array.from({ length: 350 }, (_unused, index) => fileOf(`ent_${String(index)}`, `/notes/n${String(index).padStart(3, "0")}.md`))
  const { api, requests } = kit.engine({ entries: many, total: 4000 })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the first batch", () => /300 loaded/u.test(text()))
  assert.doesNotMatch(text(), /4,000/u, "the server's count holds system files too: it is not the number of these files")
  assert.match(text(), /in loaded files/u)
  assert.match(text(), /300\+ items/u, "the bar's count is a lower bound")
  assert.doesNotMatch(text(), /300 items ·/u)
  assert.equal(requests.filter((request) => request.startsWith("GET /v2/entries?") && !request.includes("trashed")).length, 3)
  await click(control("Load more"))
  await until("the rest", () => /350 items · /u.test(text()))
  assert.doesNotMatch(text(), /in loaded files/u)
})

test("a name is searched on the server while the list is not read to its end, and among the loaded files once it is", async () => {
  const many = Array.from({ length: 350 }, (_unused, index) => fileOf(`ent_${String(index)}`, `/notes/n${String(index).padStart(3, "0")}.md`))
  const partial = kit.engine({ entries: many })
  const host = await kit.mount("en", Files, { api: partial.api, ...PAGE_PROPS })
  await until("the root", () => rowNames().includes("notes/"))
  await type(host.querySelector('input[aria-label="Filter by name or path"]') as unknown as Element, "n349")
  await until("the match", () => rowNames().join() === "n349.md")
  assert.ok(partial.requests.some((request) => request.startsWith("GET /v2/entries?") && request.includes("q=n349")), "asked the server")
  assert.match(location.search, /q=n349/u)

  kit.reset("/files?q=readme")
  const whole = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api: whole.api, ...PAGE_PROPS })
  await until("the match", () => rowNames().join() === "README.md")
  assert.equal(whole.requests.filter((request) => request.includes("q=")).length, 0, "a complete list is filtered here")
})

test("state=processing is the files being parsed and indexed; the Failed chip filters and counts", async () => {
  kit.reset("/files?state=processing")
  const { api } = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the processing files", () => rowNames().join() === "b.md")
  const failed = control("Failed 1")
  assert.equal(control("Processing 1").getAttribute("aria-pressed"), "true")
  await click(failed)
  await until("the failed files", () => rowNames().join() === "c.pdf")
  assert.match(location.search, /state=failed/u)
})

for (const [state, label] of [["duplicate", "Duplicate"], ["superseded", "Replaced"], ["not_extracted", "Nothing learned"]] as const) {
  test(`state=${state} asks the knowledge map for the files and lists them`, async () => {
    kit.reset(`/files?state=${state}`)
    const { api, requests } = kit.engine({
      entries: FILES,
      routes: { [`GET /v2/spaces/${SPACE.id}/knowledge/items`]: (url) => (url.searchParams.get("type") === `attention:${state}`
        ? json({ data: [{ id: `attention:${state}:ent_a`, type: "attention", kind: state, entry_id: "ent_a", path: "/specs/a.md" }, { id: `attention:${state}:ent_z`, type: "attention", kind: state, entry_id: "ent_z", path: "/old/z.md" }] })
        : json({ data: [] })) },
    })
    await kit.mount("en", Files, { api, ...PAGE_PROPS })
    await until("the files", () => rowNames().length === 2)
    assert.deepEqual([...rowNames()].sort(), ["a.md", "z.md"])
    assert.ok(requests.some((request) => request.includes(`type=attention%3A${state}`)))
    // The filter in force is a chip that can be taken away.
    await click(control(`Remove filter ${label}`))
    await until("the whole list", () => rowNames().includes("specs/"))
    assert.equal(location.search, "")
  })
}

test("an empty Space, a filter that matches nothing, a failed read and a refused read each say what they are", async () => {
  const empty = kit.engine({ entries: [] })
  await kit.mount("en", Files, { api: empty.api, ...PAGE_PROPS })
  await until("the empty state", () => /No files yet\./u.test(text()))
  assert.match(text(), /Drop files here/u)

  kit.reset("/files?q=zzz")
  const none = kit.engine({ entries: FILES })
  await kit.mount("en", Files, { api: none.api, ...PAGE_PROPS })
  await until("no match", () => /No items match “zzz”/u.test(text()))
  await click(control("Clear filters"))
  await until("the list again", () => rowNames().includes("README.md"))

  kit.reset()
  const failing = kit.engine({ entries: FILES, routes: { "GET /v2/entries": 502 } })
  await kit.mount("en", Files, { api: failing.api, ...PAGE_PROPS })
  await until("the failure", () => /The files could not be read\./u.test(text()))
  assert.doesNotMatch(text(), /No files yet/u)
  delete failing.routes["GET /v2/entries"]
  await click(control("Retry"))
  await until("the list", () => rowNames().includes("README.md"))

  kit.reset()
  const refused = kit.engine({ entries: FILES, routes: { "GET /v2/entries": { status: 403, code: "forbidden" } } })
  await kit.mount("en", Files, { api: refused.api, ...PAGE_PROPS })
  await until("the refusal", () => /You cannot see files in this Space\./u.test(text()))
  assert.match(text(), /Ask the Space owner for access\./u)
  assert.equal(has("Retry"), false)

  kit.reset()
  await kit.mount("en", Files, { api: kit.engine().api, ...PAGE_PROPS, space: undefined, spaces: "none" })
  await until("no Space", () => /This account has no Space yet\./u.test(text()))
})

test("a person who may only read has no write verbs, and the reason is text", async () => {
  const { api } = kit.engine({ entries: FILES, capabilities: ["knowledge:read"] })
  await kit.mount("en", Files, { api, ...PAGE_PROPS, session: { role: "member" }, space: { ...SPACE, access_role: "viewer" } })
  await until("the root", () => rowNames().includes("README.md"))
  await until("the reason", () => /Read-only · ask the Space owner for access/u.test(text()))
  const upload = document.querySelector('button[data-primary="true"]') as unknown as HTMLButtonElement
  assert.match(text(upload), /^Upload files/u)
  assert.equal(upload.disabled, true)
  assert.equal((control("New") as unknown as HTMLButtonElement).disabled, true)
  await click(rowOf("README.md").querySelector('button[aria-label="More actions"]') as unknown as Element)
  await until("the menu", () => document.querySelector('[role="menu"]') !== null)
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => text(item as unknown as HTMLElement))
  assert.ok(items.some((item) => item.startsWith("Copy path")), items.join(" | "))
  for (const verb of ["Move to trash", "Rename", "Move", "Edit"]) assert.equal(items.some((item) => item.startsWith(verb)), false, `${verb} is offered`)
})

test("Trash lists the trashed files with who deleted them and restores one from its menu", async () => {
  kit.reset("/files?view=trash")
  const trashed = [
    { ...fileOf("ent_t1", "/specs/old.md"), file: null, trash: { deleted_at: STAMP, path: "/specs/old.md", deleted_by: "prn_me" } },
    { ...fileOf("ent_t2", "/data/gone.csv"), file: null, trash: { deleted_at: "2026-12-01T10:00:00.000Z", path: "/data/gone.csv", deleted_by: "prn_dana" } },
  ]
  let inTrash = trashed
  const { api, requests } = kit.engine({ entries: FILES, routes: {
    "GET /v2/entries": (url) => (url.searchParams.get("trashed") === "true" ? json({ data: inTrash }) : undefined),
    "POST /v2/entries/ent_t1/restore": () => { inTrash = inTrash.filter((item) => item.id !== "ent_t1"); return json(fileOf("ent_t1", "/specs/old.md")) },
  } })
  await kit.mount("en", Files, { api, ...PAGE_PROPS })
  await until("the trash", () => rowNames().join() === "old.md,gone.csv")
  await until("the names", () => /You/u.test(text(rowOf("old.md"))) && /Dana/u.test(text(rowOf("gone.csv"))))
  assert.doesNotMatch(text(), /prn_/u)
  assert.equal(document.querySelector('button[data-primary="true"]'), null, "the trash offers no upload")
  await click(rowOf("old.md").querySelector('button[aria-label="More actions"]') as unknown as Element)
  await until("the menu", () => document.querySelector('[role="menu"]') !== null)
  assert.deepEqual([...document.querySelectorAll('[role="menuitem"]')].map((item) => text(item as unknown as HTMLElement)), ["Restore", "Copy file ID", "Delete permanently"])
  await click(control("Restore"))
  await until("the restore", () => requests.includes("POST /v2/entries/ent_t1/restore"))
  await until("the count", () => /Trash1/u.test(text()))
  await until("the row is gone", () => rowNames().join() === "gone.csv")
})

test("Empty trash says how many files of which Space before it deletes", async () => {
  kit.reset("/files?view=trash")
  const trashed = ["ent_t1", "ent_t2"].map((id) => ({ ...fileOf(id, `/specs/${id}.md`), file: null, trash: { deleted_at: STAMP, path: `/specs/${id}.md`, deleted_by: "prn_me" } }))
  const { api, requests } = kit.engine({ entries: FILES, routes: { "GET /v2/entries": (url) => (url.searchParams.get("trashed") === "true" ? json({ data: trashed }) : undefined) } })
  await kit.mount("en", Files, { api, ...PAGE_PROPS, space: { ...SPACE, access_role: "owner" } })
  await until("the trash", () => rowNames().length === 2)
  await click(control("Empty trash"))
  assert.ok(text().includes(`Empty the trash of ${SPACE.name}?`), text().slice(0, 600))
  assert.match(text(), /Deletes 2 files and everything learned from them\. This cannot be undone\./u)
  await click(control("Cancel"))
  assert.equal(/cannot be undone/u.test(text()), false)
  assert.equal(requests.some((request) => request.startsWith("POST") || request.startsWith("DELETE")), false, "asking deletes nothing")
})

/** Runs with an edition whose console adds no content (`fileAdds: false`): agents and keys do. */
async function withoutAdds(run: () => Promise<void>): Promise<void> {
  const { edition } = await kit.load<unknown>("/src/edition/local.tsx") as { edition: { fileAdds?: boolean } }
  edition.fileAdds = false
  try { await run() } finally { delete edition.fileAdds }
}

test("where the console adds no content, the empty Space leads to connecting an agent and Upload files and New file do not work", async () => {
  await withoutAdds(async () => {
    const { api } = kit.engine({ entries: [] })
    await kit.mount("en", Files, { api, ...PAGE_PROPS })
    await until("the empty state", () => document.querySelector(".x-list-state .state-block") !== null)
    const empty = document.querySelector(".x-list-state .state-block") as unknown as HTMLElement
    assert.equal(empty.querySelector(".state-title")?.textContent, "No files yet.")
    assert.equal(control("Connect an agent", empty).getAttribute("href"), "/agents?connect=1")
    assert.doesNotMatch(text(empty), /Drop files/u)
    const upload = document.querySelector('button[data-primary="true"]') as unknown as HTMLButtonElement
    assert.equal(upload.disabled, true)
    assert.equal((control("New") as unknown as HTMLButtonElement).disabled, true, "nothing to create here")
    assert.match(text(document.querySelector(".x-f-barreason") as unknown as HTMLElement), /with an API key/u, "the reason is text")
  })
})
