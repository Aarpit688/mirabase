import assert from "node:assert/strict"
import { test } from "node:test"

import { countsOf } from "./item-count.ts"
import {
  allFolders, crumbOf, flatRows, folderPath, folderText, foldersAbove, isLoose, leftList, listed, LOOSE_ID, OPEN_ALL_MAX, isFiltered, matches, nextSort, readAddress, rowOfEntry, summaryLine, summaryOf, toggledFolders, treeRows,
} from "./pages/files/files-model.ts"
import { formatName, whoText } from "./pages/files/names.ts"
import { FILES_STRINGS } from "./pages/files/strings.ts"
import type { Entry, TreeItem } from "./space-data.ts"
import { tallyOf } from "./tally.ts"
import { stringsProblems } from "./x/strings-check.ts"

// The rules of the Files page that need no screen: what the address means, what the Summary cell shows and in which
// order, how the rows of the two views are built, and that every text exists in the three languages.

const STAMP = "2026-12-20T10:00:00.000Z"
function file(id: string, path: string, change: Partial<Entry> = {}): Entry {
  return { id, space_id: "col_1", title: path.slice(path.lastIndexOf("/") + 1), created_at: STAMP, updated_at: STAMP, file: { path, size: 1000, media_type: "text/markdown", modified_at: STAMP }, knowledge: { state: "indexed" }, ...change } as Entry
}
const dir = (path: string): TreeItem => ({ path, name: path.slice(path.lastIndexOf("/") + 1), kind: "dir", updated_at: STAMP })
const leaf = (entry: Entry): TreeItem => ({ path: entry.file?.path ?? "", name: entry.title, kind: "file", entry_id: entry.id, size_bytes: 1000, media_type: "text/markdown", modified_at: STAMP, updated_at: STAMP })

test("every text of the Files page exists in English, Chinese and Spanish with the same variables", () => {
  assert.deepEqual(stringsProblems(FILES_STRINGS), [])
})

test("the address: view, filters, folder and sort, with the defaults of each view", () => {
  assert.deepEqual(readAddress(new URLSearchParams("")), { view: "folders", q: "", state: undefined, type: undefined, path: "/", sort: "name", create: undefined })
  const flat = readAddress(new URLSearchParams("view=flat&q=plan&state=failed&type=pdf&path=/notes/&new=file"))
  assert.deepEqual(flat, { view: "flat", q: "plan", state: "failed", type: "pdf", path: "/notes", sort: "newest", create: "file" })
  assert.equal(readAddress(new URLSearchParams("view=trash")).view, "trash")
  // The old address of the trash (`tab=trash`) still opens it, but not when it is the tab of an open record.
  assert.equal(readAddress(new URLSearchParams("tab=trash")).view, "trash")
  assert.equal(readAddress(new URLSearchParams("tab=trash&open=file:ent_a")).view, "folders")
  // A state or a type the page does not know filters nothing.
  assert.equal(readAddress(new URLSearchParams("state=exploded&type=hologram")).state, undefined)
  assert.equal(readAddress(new URLSearchParams("state=exploded&type=hologram")).type, undefined)
  assert.equal(readAddress(new URLSearchParams("view=flat&sort=oldest")).sort, "oldest")
  assert.equal(folderPath("/a/b///"), "/a/b")
  assert.equal(folderPath(null), "/")
  assert.equal(isFiltered({ q: "", state: undefined, type: undefined }), false)
  assert.equal(isFiltered({ q: "", state: "processing", type: undefined }), true)
})

test("the sort a click on Modified moves to: one step, then back to the view's own order", () => {
  assert.equal(nextSort("folders", "name"), "modified")
  assert.equal(nextSort("folders", "newest"), "oldest")
  assert.equal(nextSort("folders", "oldest"), undefined)
  assert.equal(nextSort("flat", "newest"), "oldest")
  assert.equal(nextSort("flat", "oldest"), undefined)
})

test("the Summary cell: the stage, then the failure, then the summary, then the parsed counts, nothing for a folder", () => {
  const row = (entry: Entry) => rowOfEntry(entry)
  assert.deepEqual(summaryOf(row(file("a", "/a.md", { knowledge: { state: "readable" }, summary: "Words." }))), { kind: "stage", step: 1, label: "proc.parsing" })
  assert.deepEqual(summaryOf(row(file("a", "/a.md", { knowledge: { state: "searchable" }, summary: "Words." }))), { kind: "stage", step: 2, label: "proc.searchable" })
  assert.deepEqual(summaryOf(row(file("a", "/a.md", { knowledge: { state: "failed", error: { code: "parse_failed", message: "x" } }, summary: "Words." }))), { kind: "failed", code: "parse_failed" })
  assert.deepEqual(summaryOf(row(file("a", "/a.md", { summary: "Words.\n\nMore." }))), { kind: "text", text: "Words." })
  assert.deepEqual(summaryOf(row(file("a", "/a.csv", { knowledge: { state: "indexed", parsed: { rows: 3 } } } as never))), { kind: "parsed" })
  assert.deepEqual(summaryOf(row(file("a", "/a.md"))), { kind: "none" })
  assert.deepEqual(summaryOf({ ...row(file("a", "/a.md", { summary: "Words." })), known: false }), { kind: "none" })
})

test("a summary is cut to its first paragraph, before a heading, on one line", () => {
  assert.equal(summaryLine("Plans and\nprices.\n\n## Key points\n- one"), "Plans and prices.")
  assert.equal(summaryLine("One line. ## Heading"), "One line.")
  assert.equal(summaryLine(undefined), "")
})

test("Folders: folders first, an open folder followed by its files, system folders left out, failures counted on a closed folder", () => {
  const a = file("ent_a", "/specs/a.md")
  const broken = file("ent_x", "/specs/x.pdf", { knowledge: { state: "failed" } })
  const readme = file("ent_r", "/README.md")
  const byId = new Map([a, broken, readme].map((entry) => [entry.id, entry]))
  const folders = new Map([
    ["/", { items: [leaf(readme), dir("/specs"), dir("/.mirabase")], state: "ready" as const }],
    ["/specs", { items: [leaf(broken), leaf(a)], state: "ready" as const }],
  ])
  const closed = treeRows({ folders, open: new Set(), byId, spaceId: "col_1", sort: "name", root: "/", entries: [a, broken, readme], complete: true })
  assert.deepEqual(closed.map((row) => row.name), ["specs/", "README.md"])
  assert.deepEqual(closed[0]?.failed, tallyOf(1, true))
  const open = treeRows({ folders, open: new Set(["/specs"]), byId, spaceId: "col_1", sort: "name", root: "/", entries: [a, broken, readme], complete: true })
  assert.deepEqual(open.map((row) => `${String(row.level)} ${row.name}`), ["0 specs/", "1 a.md", "1 x.pdf", "0 README.md"])
  assert.equal(open[0]?.failed, undefined, "an open folder shows its files instead")
  // While the list is not read to its end, the failures counted are a lower bound.
  const partial = treeRows({ folders, open: new Set(), byId, spaceId: "col_1", sort: "name", root: "/", entries: [a, broken, readme], complete: false })
  assert.deepEqual(partial[0]?.failed, tallyOf(1, false))
})

test("Flat: every file under the folder in view, newest first, by name when asked; filters match the path, the type and the state", () => {
  const old = file("ent_o", "/notes/old.md", { file: { path: "/notes/old.md", size: 10, media_type: "text/markdown", modified_at: "2026-11-01T00:00:00.000Z" } } as never)
  const fresh = file("ent_n", "/notes/zz.md", { file: { path: "/notes/zz.md", size: 10, media_type: "text/markdown", modified_at: "2026-12-22T00:00:00.000Z" } } as never)
  const other = file("ent_p", "/specs/guide.pdf", { file: { path: "/specs/guide.pdf", size: 10, media_type: "application/pdf", modified_at: "2026-12-01T00:00:00.000Z" } } as never)
  assert.deepEqual(flatRows([old, fresh, other], "/", "newest").map((row) => row.name), ["zz.md", "guide.pdf", "old.md"])
  assert.deepEqual(flatRows([old, fresh, other], "/", "name").map((row) => row.name), ["old.md", "zz.md", "guide.pdf"])
  assert.deepEqual(flatRows([old, fresh, other], "/notes", "oldest").map((row) => row.name), ["old.md", "zz.md"])
  assert.equal(matches(other, { q: "GUIDE", type: undefined }), true)
  assert.equal(matches(other, { q: "", type: "pdf" }), true)
  assert.equal(matches(old, { q: "", type: "pdf" }), false)
  assert.equal(matches(old, { q: "", type: undefined, state: "failed" }), false)
  assert.equal(matches(file("f", "/f.md", { knowledge: { state: "readable" } }), { q: "", type: undefined, state: "processing" }), true)
})

test("counts are of the loaded files: how many, their size, and those that failed or are still processed", () => {
  const counts = countsOf([file("a", "/a.md"), file("b", "/b.md", { knowledge: { state: "failed" } }), file("c", "/c.md", { knowledge: { state: "searchable" } })])
  assert.equal(counts.files, 3)
  assert.equal(counts.bytes, 3000)
  assert.equal(counts.failed, 1)
  assert.equal(counts.processing, 1)
})

test("small helpers: a folder closes with those inside it, a crumb is the folder without its leading slash", () => {
  assert.deepEqual(toggledFolders(["/a", "/a/b", "/c"], "/a"), ["/c"])
  assert.deepEqual(toggledFolders(["/c"], "/a"), ["/c", "/a"])
  assert.equal(crumbOf("/specs/a.md"), "specs/")
  assert.equal(crumbOf("/a.md"), "/")
  assert.equal(folderText("/specs/q4"), "specs/q4/")
  assert.equal(folderText("/"), "/")
  assert.deepEqual(foldersAbove("/a/b/c.md"), ["/a", "/a/b"])
  assert.deepEqual(foldersAbove("/c.md"), [])
})

const note = (id: string, title: string, change: Partial<Entry> = {}): Entry => ({ id, space_id: "col_1", title, created_at: STAMP, updated_at: STAMP, file: null, knowledge: { state: "indexed" }, ...change }) as Entry

test("Folders: every folder says how many files it holds before it is opened, and a complete list needs no folder read", () => {
  const entries = [file("a", "/specs/a.md"), file("b", "/specs/deep/b.md", { knowledge: { state: "failed" } }), file("c", "/notes/c.md"), file("r", "/README.md")]
  const input = { folders: new Map(), byId: new Map(entries.map((entry) => [entry.id, entry])), entries, spaceId: "col_1", root: "/", sort: "name" as const, looseName: "Not in a folder" }
  const closed = treeRows({ ...input, open: new Set<string>(), complete: true })
  assert.deepEqual(closed.map((row) => [row.name, row.count?.n, row.count?.exact, row.failed?.n]), [["notes/", 1, true, undefined], ["specs/", 2, true, 1], ["README.md", undefined, undefined, undefined]])
  // Open without a read of the folder: the rows come from the list, and nothing says Loading.
  const open = treeRows({ ...input, open: new Set(["/specs", "/specs/deep"]), complete: true })
  assert.deepEqual(open.map((row) => `${String(row.level)} ${row.name}`), ["0 notes/", "0 specs/", "1 deep/", "2 b.md", "1 a.md", "0 README.md"])
  assert.equal(open.some((row) => row.busy === true), false)
  // A list that is not read to its end counts what it has as a lower bound.
  const partial = treeRows({ ...input, open: new Set<string>(), complete: false, folders: new Map([["/", { state: "ready" as const, items: [dir("/specs"), dir("/notes"), leaf(entries[3] as Entry)] }]]) })
  assert.deepEqual(partial.filter((row) => row.kind === "dir").map((row) => [row.name, row.count?.n, row.count?.exact]), [["notes/", 1, false], ["specs/", 2, false]])
})

test("what has no path is listed: a last row in Folders that opens in place, and a row like any other in Flat and in the counts", () => {
  const entries = [file("a", "/specs/a.md"), note("n1", "Call with Ada"), note("n2", "Budget note", { knowledge: { state: "failed" } })]
  const input = { folders: new Map(), byId: new Map(entries.map((entry) => [entry.id, entry])), entries, spaceId: "col_1", root: "/", sort: "name" as const, complete: true, looseName: "Not in a folder" }
  const closed = treeRows({ ...input, open: new Set<string>() })
  const last = closed.at(-1)
  assert.equal(last?.id, LOOSE_ID)
  assert.equal(last?.loose, true)
  assert.equal(last?.name, "Not in a folder")
  assert.deepEqual([last?.count?.n, last?.expanded, last?.path], [2, false, ""])
  assert.equal(isLoose(last?.entry as Entry), true)
  const open = treeRows({ ...input, open: new Set([LOOSE_ID]) })
  assert.deepEqual(open.slice(-3).map((row) => [row.name, row.level, row.kind]), [["Not in a folder", 0, "dir"], ["Budget note", 1, "file"], ["Call with Ada", 1, "file"]])
  // Inside a folder there is no such row: what has no path is in no folder.
  assert.equal(treeRows({ ...input, root: "/specs", open: new Set<string>() }).some((row) => row.loose === true), false)
  // A Space without such items has no such row.
  assert.equal(treeRows({ ...input, entries: [entries[0] as Entry], open: new Set<string>() }).some((row) => row.loose === true), false)
  assert.equal(listed(entries[1] as Entry, "/"), true)
  assert.equal(listed(entries[1] as Entry, "/specs"), false)
  assert.deepEqual(flatRows(entries, "/", "name").map((row) => row.name), ["a.md", "Budget note", "Call with Ada"])
  assert.equal(matches(entries[2] as Entry, { q: "budget", type: undefined, state: undefined }), true)
  const counts = countsOf(entries)
  assert.deepEqual([counts.files, counts.failed], [3, 1])
  assert.deepEqual([...allFolders(entries)].sort(), ["/specs", LOOSE_ID].sort())
  assert.equal(OPEN_ALL_MAX, 50)
})

test("a read that was on its way when a file left the list does not bring it back; a later read is believed", () => {
  const left = leftList()
  const before = left.now()
  left.drop(["ent_1"], ["/old"])
  const gone = left.since(before)
  assert.equal(gone("ent_1", "/a.md"), true)
  assert.equal(gone("ent_2", "/old/b.md"), true)
  assert.equal(gone("ent_2", "/older/b.md"), false)
  assert.equal(gone("ent_3", undefined), false)
  // A read started after the removal (after Undo, the file is back) keeps what it finds.
  assert.equal(left.since(left.now())("ent_1", "/old/b.md"), false)
})

test("a writer is named once by its product, a format by its name", () => {
  assert.equal(whoText("Agent · claude-code · 2026-12-01", "claude-code", "en"), "Claude Code")
  assert.equal(whoText("Release bot", "claude-code", "en"), "Release bot · Claude Code")
  assert.equal(whoText("Release bot", undefined, "en"), "Release bot")
  assert.equal(whoText(undefined, "my-own-client", "en"), "my-own-client")
  assert.equal(whoText(undefined, undefined, "en"), undefined)
  assert.equal(formatName("text/markdown", "/a.md"), "Markdown")
  assert.equal(formatName("application/x-thing", "/a.xyz"), "XYZ")
  assert.equal(formatName("text/plain", "/a.txt"), "text/plain")
})
