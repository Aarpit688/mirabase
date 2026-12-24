import assert from "node:assert/strict"
import { test } from "node:test"

import type { TrashedEntry } from "./api.ts"
import { FOLDER_TYPE, LOOSE_ID } from "./pages/files/files-model.ts"
import { FILE_VERBS } from "./pages/files/verbs.ts"
import type { Entry } from "./space-data.ts"
import type { Capabilities, VerbContext } from "./x/types.ts"

// Who is offered which verb of a file: a table over the roles, the write root and what this console can do. A verb
// that is not allowed answers `false` (it is not drawn); a reason is text beside a verb that is drawn.

const STAMP = "2026-12-20T10:00:00.000Z"
const file = (path: string | null, change: Partial<Entry> = {}): Entry => ({
  id: `ent_${path ?? "note"}`, space_id: "col_1", title: path === null ? "A note" : path.slice(path.lastIndexOf("/") + 1), created_at: STAMP, updated_at: STAMP,
  file: path === null ? null : { path, size: 100, media_type: "text/markdown", modified_at: STAMP }, knowledge: { state: "indexed" }, ...change,
}) as Entry
const folder = (path: string): Entry => ({ ...file(path), id: `path:${path}`, file: { path, size: 0, media_type: FOLDER_TYPE, modified_at: STAMP } }) as Entry
const trashed = (path: string): TrashedEntry => ({ ...file(path), file: null, trash: { deleted_at: STAMP, path } }) as unknown as TrashedEntry
const loose = { ...file(null), id: LOOSE_ID } as Entry

const caps = (change: Partial<Capabilities> = {}): Capabilities => ({
  role: "owner", granted: new Set(["knowledge:read", "knowledge:write", "knowledge:manage"]) as Capabilities["granted"], known: true, spaceRole: "owner", writeRoot: undefined,
  fileWrites: true, fileAdds: true, fileReads: true, fileDownload: true, fileRestore: true, pathlessReads: true, ...change,
})
const WRITER = new Set(["knowledge:read", "knowledge:write"]) as Capabilities["granted"]
const READER = new Set(["knowledge:read"]) as Capabilities["granted"]

/** The verbs offered for an entry (drawn at all), by id. */
const offered = (who: Capabilities, entry: Entry): string[] => FILE_VERBS.filter((verb) => verb.allowed(who, entry) !== false).map((verb) => verb.id)

test("a viewer of the Space, and a session without the write capability, are offered no verb that changes a file", () => {
  const changing = ["reprocess", "restore", "edit", "rename", "move", "uploadHere", "trash", "purge"]
  const failed = file("/a.md", { knowledge: { state: "failed", error: { code: "parse_failed", message: "x" } } })
  for (const who of [caps({ spaceRole: "viewer" }), caps({ granted: READER, role: "member", spaceRole: "editor" })]) {
    for (const entry of [file("/a.md"), failed, folder("/specs"), trashed("/old.md") as unknown as Entry, file(null)]) {
      assert.deepEqual(offered(who, entry).filter((id) => changing.includes(id)), [], `${String(who.spaceRole)} on ${entry.id}`)
    }
  }
  // What a reader does keep: the copies, and Download where this console downloads.
  assert.deepEqual(offered(caps({ spaceRole: "viewer", role: "member" }), file("/a.md")), ["download", "copyPath", "copyId"])
  // An editor is offered them.
  assert.deepEqual(offered(caps({ granted: WRITER, spaceRole: "editor" }), file("/a.md")), ["download", "edit", "rename", "move", "copyPath", "copyId", "copyRequest", "trash"])
})

test("outside the folder a person's writes are held to, nothing that writes is offered", () => {
  const held = caps({ granted: WRITER, spaceRole: "editor", writeRoot: "/team" })
  for (const id of ["edit", "rename", "move", "trash"]) {
    assert.equal(offered(held, file("/other/a.md")).includes(id), false, id)
    assert.equal(offered(held, file("/team/a.md")).includes(id), true, id)
  }
  assert.equal(offered(held, folder("/other")).includes("uploadHere"), false)
  assert.equal(offered(held, folder("/team/in")).includes("uploadHere"), true)
  assert.equal(offered(held, folder("/other")).includes("trash"), false)
})

test("Delete permanently is the Space owner's, with the capability to manage; its question counts the files", () => {
  const item = trashed("/old.md") as unknown as Entry
  assert.equal(offered(caps(), item).includes("purge"), true)
  assert.equal(offered(caps({ spaceRole: "editor" }), item).includes("purge"), false)
  assert.equal(offered(caps({ granted: WRITER }), item).includes("purge"), false)
  // A file that is not in the trash is never deleted permanently from here.
  assert.equal(offered(caps(), file("/a.md")).includes("purge"), false)
  const purge = FILE_VERBS.find((verb) => verb.id === "purge")
  const ctx = { language: "en", t: (key: string) => key } as unknown as VerbContext
  assert.match(purge?.confirm?.([item], ctx)?.title ?? "", /Delete 1 file permanently\?/u)
  assert.match(purge?.confirm?.([item, item, item], ctx)?.title ?? "", /Delete 3 files permanently\?/u)
  assert.match(purge?.confirm?.([item, item, item], ctx)?.body ?? "", /Deletes 3 files and everything learned from them/u)
})

test("a folder's Upload here needs a console that adds files", () => {
  assert.equal(offered(caps(), folder("/specs")).includes("uploadHere"), true)
  assert.equal(offered(caps({ fileAdds: false }), folder("/specs")).includes("uploadHere"), false)
  assert.equal(offered(caps(), file("/a.md")).includes("uploadHere"), false)
})

test("the row of what has no folder is no record: no verb is offered for it; an item without a path keeps what needs no path", () => {
  assert.deepEqual(offered(caps(), loose), [])
  const note = offered(caps(), file(null))
  for (const id of ["edit", "rename", "move", "download", "copyPath", "uploadHere"]) assert.equal(note.includes(id), false, id)
  assert.equal(note.includes("trash"), true)
  assert.equal(note.includes("copyId"), true)
})

test("the foot of a file holds what changes it: Reprocess, Download, Move to trash, and no copy", () => {
  assert.deepEqual(FILE_VERBS.filter((verb) => verb.foot === true).map((verb) => verb.id), ["reprocess", "download", "trash"])
  assert.equal(FILE_VERBS.some((verb) => verb.id === "copyLink"), false)
})
