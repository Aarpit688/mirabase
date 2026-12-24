/**
 * The Files page's model: what the address says (view, filters, sort), the rows of the Folders and Flat views, the
 * Summary cell, and the reads behind them.
 *
 * Everything stored is listed: a file under its folder, and what has no path (a note, a conversation, a saved web
 * page) under one last row, `Not in a folder`, and in every flat list.
 *
 * Reads: the Folders view asks for one folder at a time (`api.folder`, a page of 100, when the folder is opened); the
 * Flat view and the Summary column come from the Entry list (`api.more("entries")`, 300 per batch), joined to the tree
 * by entry id. A file row whose Entry is not loaded shows its Modified time and no Summary: there is no per-row read.
 * Once the Entry list is read to its end it also says what every folder holds, before the folder itself is read.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import type { Api, EntryQuery, TrashedEntry } from "../../api.ts"
import { knowledgeApi, type AttentionKind } from "../../knowledge-api.ts"
import { isItem, stateOf, type ItemState } from "../../item-count.ts"
import { isSystemFolderName, isSystemPath } from "../../layers/file-history.ts"
import { canReprocessCode } from "../../processing.ts"
import { modalityOf, MODALITIES, type Entry, type Modality, type TreeItem } from "../../space-data.ts"
import { atLeast, exactly, tallyOf, type Tally } from "../../tally.ts"
import { folderOf } from "../../upload.ts"
import { shownPath } from "../../x/paths.ts"

// ---- The address ----

export type FilesView = "folders" | "flat" | "trash"
export type FileSort = "name" | "newest" | "oldest"
export const ENTRY_STATES = ["failed", "processing", "ready"] as const
export const ATTENTION_STATES = ["duplicate", "superseded", "not_extracted"] as const
export type StateFilter = (typeof ENTRY_STATES)[number] | (typeof ATTENTION_STATES)[number]
export const STATE_FILTERS: readonly StateFilter[] = [...ENTRY_STATES, ...ATTENTION_STATES]

export type FilesAddress = {
  readonly view: FilesView
  readonly q: string
  readonly state: StateFilter | undefined
  readonly type: Modality | undefined
  /** The folder the list is held to (`path=/notes/`), without its trailing slash; `/` for the whole Space. */
  readonly path: string
  readonly sort: FileSort
  /** `new=file|note`: the form for a new text file. */
  readonly create: "file" | "note" | undefined
}

/** A folder path as the model keeps it: a leading slash, no trailing one; `/` is the root. */
export function folderPath(value: string | null | undefined): string {
  if (value === null || value === undefined) return "/"
  let end = value.length
  while (end > 1 && value[end - 1] === "/") end -= 1
  const path = value.slice(0, end)
  return path === "" ? "/" : path.startsWith("/") ? path : `/${path}`
}

/** What the address says. A value it does not know counts as absent. `tab=trash` is the old address of the trash. */
export function readAddress(params: URLSearchParams): FilesAddress {
  const viewParam = params.get("view")
  const view: FilesView = viewParam === "trash" || params.get("tab") === "trash" && params.get("open") === null ? "trash" : viewParam === "flat" ? "flat" : "folders"
  const state = STATE_FILTERS.find((candidate) => candidate === params.get("state"))
  const type = MODALITIES.find((candidate) => candidate === params.get("type"))
  const sortParam = params.get("sort")
  const sort: FileSort = sortParam === "oldest" ? "oldest" : sortParam === "modified" ? "newest" : sortParam === "name" ? "name" : view === "folders" ? "name" : "newest"
  const create = params.get("new")
  return {
    view, q: (params.get("q") ?? "").trim(), state, type, path: folderPath(params.get("path")), sort,
    create: create === "file" || create === "note" ? create : undefined,
  }
}

/** Whether a filter narrows the list: the rows are then the matching files, without their folders. */
export function isFiltered(address: Pick<FilesAddress, "q" | "state" | "type">): boolean {
  return address.q !== "" || address.state !== undefined || address.type !== undefined
}

/** The next sort when the Modified head is pressed: a tree goes name, newest, oldest; a flat list newest, oldest. */
export function nextSort(view: FilesView, sort: FileSort): string | undefined {
  if (view === "folders") return sort === "name" ? "modified" : sort === "newest" ? "oldest" : undefined
  return sort === "newest" ? "oldest" : undefined
}

// ---- Rows ----

/** The media type of a folder standing in the place of an Entry, so that the file verbs can be asked about a folder. */
export const FOLDER_TYPE = "inode/directory"
/** `Load all` stops here: beyond it the list is searched on the server. */
export const FLAT_CAP = 3000
/** The id of the row `Not in a folder`, and its name among the open folders. No path starts like it. */
export const LOOSE_ID = "loose:"
/** Up to this many items a Space opens with its folders unfolded, until the person folds one. */
export const OPEN_ALL_MAX = 50

export type FileRow = {
  /** The Entry id of a file; `dir:<path>` for a folder; `path:<path>` for a tree item without an Entry. */
  readonly id: string
  readonly kind: "dir" | "file"
  readonly path: string
  readonly name: string
  readonly level: number
  /** The Entry the verbs are asked about: the loaded one, else one made from the tree item (`known` false). */
  readonly entry: Entry
  /** The Entry was read: its state, summary and parsed counts are real. */
  readonly known: boolean
  readonly modified: string | undefined
  /** Folders: open or closed. */
  readonly expanded?: boolean
  /** Folders: how many files are in it and in the folders under it, among the loaded Entries. */
  readonly count?: Tally
  /** The row `Not in a folder`: no path, so no path verbs, no upload and no checkbox of its own. */
  readonly loose?: true
  /** Closed folders: the failed files inside, among the loaded ones. */
  readonly failed?: Tally
  /** Folders: being read. */
  readonly busy?: boolean
  /** Open folders: the read failed; closing and opening the folder reads it again. */
  readonly unread?: boolean
}

export function isFolder(entry: Pick<Entry, "file">): boolean {
  return entry.file?.media_type === FOLDER_TYPE
}

/** The row `Not in a folder` standing in the place of an Entry: no verb is for it. */
export function isLoose(entry: Pick<Entry, "id">): boolean {
  return entry.id === LOOSE_ID
}

export function isTrashed(entry: Entry): entry is TrashedEntry {
  return "trash" in entry && (entry as { readonly trash?: unknown }).trash !== undefined
}

export const nameOfPath = (path: string): string => path.slice(path.lastIndexOf("/") + 1)

/** The name a row shows: the last part of the path; an Entry without a path, its title. */
export function nameOf(entry: Pick<Entry, "file" | "title">): string {
  return entry.file === null ? entry.title : nameOfPath(entry.file.path) || entry.title
}

/** A folder in the place of an Entry (`FOLDER_TYPE`). */
export function folderEntry(path: string, spaceId: string, at = ""): Entry {
  return {
    id: `dir:${path}`, space_id: spaceId, title: nameOfPath(path), created_at: at, updated_at: at,
    file: { path, size: 0, media_type: FOLDER_TYPE }, knowledge: { state: "indexed" },
  }
}

/** A file of the tree whose Entry is not loaded: what the tree says of it. Its state is not known (`known` false). */
export function entryOfItem(item: Pick<TreeItem, "path" | "name" | "entry_id" | "size_bytes" | "media_type" | "modified_at" | "updated_at">, spaceId: string): Entry {
  const modified = item.modified_at ?? item.updated_at
  return {
    id: item.entry_id ?? `path:${item.path}`, space_id: spaceId, title: item.name, created_at: modified, updated_at: modified,
    file: { path: item.path, size: item.size_bytes ?? 0, media_type: item.media_type ?? "application/octet-stream", modified_at: modified },
    knowledge: { state: "indexed" },
  }
}

export const modifiedOf = (entry: Pick<Entry, "file" | "updated_at">): string => entry.file?.modified_at ?? entry.updated_at

export type FolderData = {
  readonly items: readonly TreeItem[]
  readonly next?: string | undefined
  readonly state: "loading" | "ready" | "error"
  readonly error?: unknown
  /** Why the last further page could not be read; the pages read so far stay. */
  readonly moreError?: unknown
}

/** The row `Not in a folder` in the place of an Entry. */
function looseEntry(name: string, spaceId: string): Entry {
  return { id: LOOSE_ID, space_id: spaceId, title: name, created_at: "", updated_at: "", file: null, knowledge: { state: "indexed" } }
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" })
const within = (path: string, folder: string): boolean => folder === "/" || path.startsWith(`${folder}/`)
const depthOf = (path: string): number => path.split("/").length - 1

function byTime(a: string | undefined, b: string | undefined, newest: boolean): number {
  const order = (a ?? "").localeCompare(b ?? "")
  return newest ? -order : order
}

/** Every folder above a path, nearest last: `/a/b/c.md` gives `/a`, `/a/b`. */
export function foldersAbove(path: string): readonly string[] {
  const parts = path.split("/").slice(1, -1)
  return parts.map((_part, index) => `/${parts.slice(0, index + 1).join("/")}`)
}

/** How many loaded files stand in each folder and the folders under it, and how many of them failed. */
function folderCounts(entries: readonly Entry[], system: boolean): ReadonlyMap<string, { files: number; failed: number }> {
  const counts = new Map<string, { files: number; failed: number }>()
  for (const entry of entries) {
    if (entry.file === null || (!system && isSystemPath(entry.file.path))) continue
    for (const folder of foldersAbove(entry.file.path)) {
      const count = counts.get(folder) ?? { files: 0, failed: 0 }
      count.files += 1
      if (entry.knowledge.state === "failed") count.failed += 1
      counts.set(folder, count)
    }
  }
  return counts
}

/** What a folder holds as far as the loaded Entries say: its files, and the folders that hold a file. */
function itemsOfEntries(entries: readonly Entry[], folder: string): readonly TreeItem[] {
  const prefix = folder === "/" ? "/" : `${folder}/`
  const items = new Map<string, TreeItem>()
  for (const entry of entries) {
    const path = entry.file?.path
    if (path === undefined || !path.startsWith(prefix)) continue
    const rest = path.slice(prefix.length)
    const cut = rest.indexOf("/")
    const modified = modifiedOf(entry)
    if (cut >= 0) {
      const name = rest.slice(0, cut)
      const have = items.get(name)
      if (have === undefined || have.updated_at < modified) items.set(name, { path: `${prefix}${name}`, name, kind: "dir", updated_at: modified })
    } else if (rest !== "") {
      items.set(rest, { path, name: rest, kind: "file", entry_id: entry.id, size_bytes: entry.file?.size ?? 0, media_type: entry.file?.media_type ?? "", modified_at: modified, updated_at: modified })
    }
  }
  return [...items.values()]
}

/** The folders a Space opens unfolded: every folder that holds a file, and `Not in a folder`. */
export function allFolders(entries: readonly Entry[]): readonly string[] {
  const paths = new Set<string>()
  for (const entry of entries) {
    if (entry.file === null) paths.add(LOOSE_ID)
    else if (!isSystemPath(entry.file.path)) for (const folder of foldersAbove(entry.file.path)) paths.add(folder)
  }
  return [...paths]
}

/**
 * The rows of the Folders view under `root`: folders first by name, then files by name (or by Modified inside each
 * folder), an open folder followed by what it holds. System folders (`.mirabase`, a top-level dot folder) are left
 * out unless the view is held to one. A folder says how many files it holds from the first frame: the Entry list
 * knows. At the root the last row is `Not in a folder` with what has no path, when there is any.
 */
export function treeRows(input: {
  readonly folders: ReadonlyMap<string, FolderData>
  readonly open: ReadonlySet<string>
  readonly byId: ReadonlyMap<string, Entry>
  readonly entries: readonly Entry[]
  readonly complete: boolean
  readonly spaceId: string
  readonly root: string
  readonly sort: FileSort
  /** The name of the row `Not in a folder`; without it the row is not drawn. */
  readonly looseName?: string | undefined
}): readonly FileRow[] {
  const { folders, open, byId, spaceId, sort } = input
  const system = isSystemPath(`${input.root}/x`)
  const counts = folderCounts(input.entries, system)
  const rows: FileRow[] = []
  const walk = (folder: string, level: number): void => {
    const read = folders.get(folder)
    // Until the folder itself is read, a list read to its end already says what the folder holds.
    const items = read !== undefined && (read.state !== "loading" || read.items.length > 0) ? read.items : input.complete ? itemsOfEntries(input.entries, folder) : read?.items
    if (items === undefined) return
    const shown = items.filter((item) => system || item.kind !== "dir" || !isSystemFolderName(item.name, depthOf(item.path)))
    const dirs = shown.filter((item) => item.kind === "dir").sort((a, b) => collator.compare(a.name, b.name))
    const files = shown.filter((item) => item.kind !== "dir").sort((a, b) => (sort === "name"
      ? collator.compare(a.name, b.name)
      : byTime(a.modified_at ?? a.updated_at, b.modified_at ?? b.updated_at, sort === "newest") || collator.compare(a.name, b.name)))
    for (const dir of dirs) {
      const child = folders.get(dir.path)
      const expanded = open.has(dir.path)
      const count = counts.get(dir.path) ?? { files: 0, failed: 0 }
      const waits = !input.complete && (child === undefined || (child.state === "loading" && child.items.length === 0))
      rows.push({
        id: `dir:${dir.path}`, kind: "dir", path: dir.path, name: `${dir.name}/`, level, entry: folderEntry(dir.path, spaceId, dir.updated_at), known: true,
        modified: dir.updated_at, expanded,
        ...(input.complete ? { count: exactly(count.files) } : count.files > 0 ? { count: atLeast(count.files) } : {}),
        ...(expanded || count.failed === 0 ? {} : { failed: tallyOf(count.failed, input.complete) }),
        ...(expanded && waits ? { busy: true } : {}),
        ...(expanded && child?.state === "error" ? { unread: true } : {}),
      })
      if (expanded) walk(dir.path, level + 1)
    }
    for (const file of files) {
      const loaded = file.entry_id === undefined ? undefined : byId.get(file.entry_id)
      const entry = loaded ?? entryOfItem(file, spaceId)
      rows.push({ id: entry.id, kind: "file", path: file.path, name: file.name, level, entry, known: loaded !== undefined, modified: file.modified_at ?? file.updated_at })
    }
  }
  walk(input.root, 0)
  const loose = input.root === "/" && input.looseName !== undefined ? input.entries.filter((entry) => entry.file === null) : []
  if (loose.length > 0 && input.looseName !== undefined) {
    const expanded = open.has(LOOSE_ID)
    const failed = loose.filter((entry) => entry.knowledge.state === "failed").length
    rows.push({
      id: LOOSE_ID, kind: "dir", loose: true, path: "", name: input.looseName, level: 0, entry: looseEntry(input.looseName, spaceId), known: true,
      modified: undefined, expanded, count: tallyOf(loose.length, input.complete),
      ...(expanded || failed === 0 ? {} : { failed: tallyOf(failed, input.complete) }),
    })
    if (expanded) {
      const inside = loose.map((entry) => ({ ...rowOfEntry(entry), level: 1 }))
      rows.push(...inside.sort((a, b) => (sort === "name" ? collator.compare(a.name, b.name) : byTime(a.modified, b.modified, sort === "newest") || collator.compare(a.name, b.name))))
    }
  }
  return rows
}

/** A file row of a flat list: the Entry itself. */
export function rowOfEntry(entry: Entry, known = true): FileRow {
  return { id: entry.id, kind: "file", path: entry.file?.path ?? "", name: nameOf(entry), level: 0, entry, known, modified: modifiedOf(entry) }
}

/**
 * Whether an Entry is listed under `root`: everything stored is, at the root; under a folder, the files in it. A
 * system file is listed only when `root` is a system folder.
 */
export function listed(entry: Pick<Entry, "file">, root: string): boolean {
  if (entry.file === null) return root === "/"
  if (root === "/") return isItem(entry)
  if (!within(entry.file.path, root)) return false
  return isSystemPath(`${root}/x`) || !isSystemPath(entry.file.path)
}

/** Whether a loaded Entry passes the filters that can be answered from the list (text, type, the three states). */
export function matches(entry: Entry, filter: Pick<FilesAddress, "q" | "type"> & { readonly state?: StateFilter | undefined }): boolean {
  if (filter.q !== "") {
    const needle = filter.q.toLowerCase()
    if (!(entry.file?.path ?? "").toLowerCase().includes(needle) && !entry.title.toLowerCase().includes(needle)) return false
  }
  if (filter.type !== undefined && modalityOf(entry) !== filter.type) return false
  if (filter.state !== undefined && (ENTRY_STATES as readonly string[]).includes(filter.state) && stateOf(entry) !== filter.state) return false
  return true
}

/** The rows of a flat list, sorted. A flat list has no name sort of its own: `name` is by path. */
export function flatRows(entries: readonly Entry[], root: string, sort: FileSort): readonly FileRow[] {
  const rows = entries.filter((entry) => listed(entry, root)).map((entry) => rowOfEntry(entry))
  // What has no path is ordered by its name, after the paths.
  const key = (row: FileRow): string => (row.path === "" ? row.name : row.path)
  return rows.sort((a, b) => (sort === "name" ? collator.compare(key(a), key(b)) : byTime(a.modified, b.modified, sort === "newest") || collator.compare(key(a), key(b))))
}

// ---- The Summary cell ----

export type Summary =
  /** In progress: the stage meter (`step` squares) and the state's name. */
  | { readonly kind: "stage"; readonly step: 1 | 2; readonly label: "proc.parsing" | "proc.searchable" }
  | { readonly kind: "failed"; readonly code: string | undefined }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "parsed" }
  | { readonly kind: "none" }

/**
 * What the Summary cell shows, in this order: the stage while the file is not ready, the failure, the Entry's one-line
 * summary, its parsed counts. Nothing for a row whose Entry is not loaded.
 */
export function summaryOf(row: Pick<FileRow, "entry" | "known" | "kind">): Summary {
  if (row.kind === "dir" || !row.known) return { kind: "none" }
  const { knowledge, summary } = row.entry
  if (knowledge.state === "failed") return { kind: "failed", code: knowledge.error?.code }
  if (knowledge.state === "readable") return { kind: "stage", step: 1, label: "proc.parsing" }
  if (knowledge.state === "searchable") return { kind: "stage", step: 2, label: "proc.searchable" }
  const line = summaryLine(summary)
  if (line !== "") return { kind: "text", text: line }
  return knowledge.parsed === undefined ? { kind: "none" } : { kind: "parsed" }
}

/** The first paragraph of an Entry's summary on one line: what follows a blank line or a heading is not the one-line summary. */
export function summaryLine(summary: string | undefined): string {
  const first = (summary ?? "").trim().split(/\n\s*\n|\n?#{1,6} /)[0] ?? ""
  // A conversation's summary starts with its first turn as it was stored (`[2026-12-14 (Mon) 13:58] user: …`): the words are what is read.
  return first.replace(/\s+/g, " ").trim().replace(/^\[\d{4}-\d{2}-\d{2}[^\]]*\]\s*(?:user|assistant|system):\s*/iu, "")
}

/** Whether Reprocess can help this file: it failed, and not on something the same bytes fail on again. */
export function reprocessHelps(entry: Pick<Entry, "knowledge">): "yes" | "final" | "no" {
  if (entry.knowledge.state !== "failed") return "no"
  return canReprocessCode(entry.knowledge.error?.code) ? "yes" : "final"
}

/** The folder of a path as a row and the inspector's crumb show it: `support/`, `/` for the root. */
export function crumbOf(path: string): string {
  const folder = folderOf(path)
  return folder === "/" ? "/" : `${shownPath(folder)}/`
}

/** A folder as a sentence and a chip name it: `support/`, `/` for the root. */
export const folderText = (folder: string): string => (folder === "/" ? "/" : `${shownPath(folder)}/`)

/** The open folders after one is opened or closed; closing a folder closes those inside it too. */
export function toggledFolders(open: readonly string[], path: string): readonly string[] {
  return open.includes(path) ? open.filter((other) => other !== path && !other.startsWith(`${path}/`)) : [...open, path]
}

// ---- Reads ----

type EntryList = {
  readonly items: readonly Entry[]
  readonly next: string | undefined
  readonly state: "loading" | "ready" | "error"
  readonly error?: unknown
  /** Why the last further page could not be read; the pages read so far stay. */
  readonly moreError?: unknown
  readonly busy: boolean
}

/**
 * What was taken out of a list at once (moved to the trash, restored from it), so that a read which was already on
 * its way does not bring it back. A read notes `now()` when it starts and drops what `since` that moment says left.
 * A read that starts later is believed again: after Undo the file is back.
 */
export function leftList(): {
  readonly now: () => number
  readonly drop: (ids: readonly string[], paths?: readonly string[]) => void
  readonly since: (at: number) => (id: string | undefined, path: string | undefined) => boolean
} {
  let turn = 0
  const ids = new Map<string, number>()
  const folders: { readonly path: string; readonly turn: number }[] = []
  return {
    now: () => turn,
    drop: (gone, paths = []) => {
      turn += 1
      for (const id of gone) ids.set(id, turn)
      for (const path of paths) folders.push({ path, turn })
    },
    since: (at) => (id, path) => (id !== undefined && (ids.get(id) ?? 0) > at)
      || (path !== undefined && folders.some((folder) => folder.turn > at && (path === folder.path || path.startsWith(`${folder.path}/`)))),
  }
}

export type FilesData = {
  readonly entries: readonly Entry[]
  readonly byId: ReadonlyMap<string, Entry>
  readonly state: "loading" | "ready" | "error"
  readonly error: unknown
  /** The Entry list was read to its end. */
  readonly complete: boolean
  readonly busy: boolean
  /** Why the last `Load more` failed, until the next try. */
  readonly moreError: unknown
  readonly folders: ReadonlyMap<string, FolderData>
  /** Reads the next 300 Entries. */
  readonly loadMore: () => void
  /** Reads on to the end, or to `FLAT_CAP`. */
  readonly loadAll: () => void
  /** Reads a folder if it was not read (and again when `force`). */
  readonly readFolder: (path: string, force?: boolean) => void
  /** Reads the next page of a folder; with `all`, on to its end or to `FLAT_CAP` items. */
  readonly moreOfFolder: (path: string, all?: boolean) => void
  /** Reads everything again, as far as it was read: the Entries and every folder that was read. */
  readonly reload: () => void
  /** Takes rows out at once (moved to the trash); the next read confirms it. */
  readonly drop: (ids: readonly string[], paths: readonly string[]) => void
}

/** How often the Entry list is read again while a loaded file is being processed. */
export const POLL_MS = 10_000

type FilesApi = Pick<Api, "more" | "folder" | "entries">

/** The files of one Space: the Entry list in batches and the folders read so far. Remount it for another Space. */
export function useFiles(api: FilesApi, spaceId: string | undefined): FilesData {
  const [list, setList] = useState<EntryList>({ items: [], next: undefined, state: "loading", busy: false })
  const [folders, setFolders] = useState<ReadonlyMap<string, FolderData>>(new Map())
  const live = useRef(true)
  const listNow = useRef(list)
  listNow.current = list
  const foldersNow = useRef(folders)
  foldersNow.current = folders
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])

  const left = useRef(leftList())
  const stays = (at: number) => { const gone = left.current.since(at); return (entry: Entry): boolean => !gone(entry.id, entry.file?.path) }

  // Reads the list from its start as far as it was read before: a list of 900 is not cut back to its first 300.
  const readFirst = useCallback(async () => {
    if (spaceId === undefined) return
    const at = left.current.now()
    const want = listNow.current.items.length
    setList((now) => ({ ...now, state: now.items.length === 0 ? "loading" : now.state, busy: true }))
    try {
      let batch: { readonly items: readonly Entry[]; readonly next?: string } = await api.more("entries", spaceId)
      let items = [...batch.items]
      while (batch.next !== undefined && items.length < want) {
        batch = await api.more("entries", spaceId, batch.next)
        if (!live.current) return
        const seen = new Set(items.map((entry) => entry.id))
        items = [...items, ...batch.items.filter((entry) => !seen.has(entry.id))]
      }
      if (live.current) setList({ items: items.filter(stays(at)), next: batch.next, state: "ready", busy: false })
    } catch (error) {
      if (live.current) setList((now) => ({ ...now, state: now.items.length === 0 ? "error" : now.state, error, busy: false }))
    }
  }, [api, spaceId])

  const readMore = useCallback(async (all: boolean) => {
    if (spaceId === undefined || listNow.current.busy) return
    const at = left.current.now()
    let { items, next } = listNow.current
    if (next === undefined) return
    setList((now) => ({ ...now, busy: true, moreError: undefined }))
    try {
      do {
        const batch: { readonly items: readonly Entry[]; readonly next?: string } = await api.more("entries", spaceId, next)
        const seen = new Set(items.map((entry) => entry.id))
        items = [...items, ...batch.items.filter((entry) => !seen.has(entry.id))].filter(stays(at))
        next = batch.next
        if (!live.current) return
        setList({ items, next, state: "ready", busy: all && next !== undefined && items.length < FLAT_CAP })
      } while (all && next !== undefined && items.length < FLAT_CAP)
    } catch (error) {
      if (live.current) setList((now) => ({ ...now, busy: false, moreError: error }))
      return
    }
    if (live.current) setList((now) => ({ ...now, busy: false }))
  }, [api, spaceId])

  const keeps = (at: number) => { const gone = left.current.since(at); return (item: TreeItem): boolean => !gone(item.entry_id, item.path) }

  const readFolder = useCallback((path: string, force = false) => {
    if (spaceId === undefined) return
    const have = foldersNow.current.get(path)
    // A failed read is not asked again by itself (the effect that opens folders runs on every change): opening it again does.
    if (have !== undefined && !force) return
    const at = left.current.now()
    const put = (data: FolderData) => { if (live.current) setFolders((now) => new Map(now).set(path, data)) }
    put({ items: have?.items ?? [], next: have?.next, state: have === undefined || have.state === "error" ? "loading" : have.state })
    // Read again as far as it was read: a folder of 400 files does not fall back to its first page.
    const want = have?.items.length ?? 0
    void (async () => {
      let page = await api.folder(spaceId, path)
      let items = [...page.data]
      while (page.next_cursor !== undefined && items.length < want) {
        page = await api.folder(spaceId, path, page.next_cursor)
        const seen = new Set(items.map((item) => item.path))
        items = [...items, ...page.data.filter((item) => !seen.has(item.path))]
      }
      put({ items: items.filter(keeps(at)), next: page.next_cursor, state: "ready" })
    })().catch((error: unknown) => { put({ items: [], state: "error", error }) })
  }, [api, spaceId])

  const moreOfFolder = useCallback((path: string, all = false) => {
    if (spaceId === undefined) return
    const first = foldersNow.current.get(path)
    if (first === undefined || first.next === undefined || first.state !== "ready") return
    const at = left.current.now()
    const put = (data: FolderData) => { if (live.current) setFolders((now) => new Map(now).set(path, data)) }
    void (async () => {
      let have: FolderData = first
      do {
        put({ items: have.items, next: have.next, state: "loading" })
        try {
          const page = await api.folder(spaceId, path, have.next)
          const seen = new Set(have.items.map((item) => item.path))
          have = { items: [...have.items, ...page.data.filter((item) => !seen.has(item.path))].filter(keeps(at)), next: page.next_cursor, state: "ready" }
        } catch (error) {
          put({ items: have.items, next: have.next, state: "ready", moreError: error })
          return
        }
        if (!live.current) return
      } while (all && have.next !== undefined && have.items.length < FLAT_CAP)
      put(have)
    })()
  }, [api, spaceId])

  const reload = useCallback(() => {
    void readFirst()
    for (const path of foldersNow.current.keys()) readFolder(path, true)
  }, [readFirst, readFolder])

  useEffect(() => { void readFirst() }, [readFirst])

  // While a loaded file is in progress the list is read again, as many pages as are loaded (ten at most).
  const inProgress = list.items.some((entry) => stateOf(entry) === "processing")
  useEffect(() => {
    if (!inProgress || spaceId === undefined) return
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      if (listNow.current.busy) return
      const at = left.current.now()
      const pages = Math.max(1, Math.ceil(listNow.current.items.length / 100))
      api.entries(spaceId, pages).then((fresh) => {
        if (!live.current) return
        // A file that left the list while this read was on its way stays out.
        setList((now) => ({ ...now, items: mergeEntries(now.items, fresh.items.filter(stays(at)), !fresh.truncated) }))
      }, () => undefined)
    }, POLL_MS)
    return () => { clearInterval(timer) }
  }, [inProgress, api, spaceId])

  const drop = useCallback((ids: readonly string[], paths: readonly string[]) => {
    left.current.drop(ids, paths)
    const gone = new Set(ids)
    const under = (path: string): boolean => paths.some((folder) => path === folder || path.startsWith(`${folder}/`))
    setList((now) => ({ ...now, items: now.items.filter((entry) => !gone.has(entry.id) && !(entry.file !== null && under(entry.file.path))) }))
    setFolders((now) => {
      const next = new Map<string, FolderData>()
      for (const [path, data] of now) {
        if (under(path)) continue
        next.set(path, { ...data, items: data.items.filter((item) => !(item.entry_id !== undefined && gone.has(item.entry_id)) && !under(item.path)) })
      }
      return next
    })
  }, [])

  const byId = useMemo(() => new Map(list.items.map((entry) => [entry.id, entry])), [list.items])
  return {
    entries: list.items, byId, state: list.state, error: list.error, complete: list.state === "ready" && list.next === undefined, busy: list.busy,
    moreError: list.moreError, folders,
    loadMore: useCallback(() => { void readMore(false) }, [readMore]),
    loadAll: useCallback(() => { void readMore(true) }, [readMore]),
    readFolder, moreOfFolder, reload, drop,
  }
}

/**
 * The loaded Entries after a fresh read of their first pages: a loaded one is replaced in place, a new one goes first,
 * and when the fresh read reached the end of the list, what it no longer holds is gone.
 */
export function mergeEntries(loaded: readonly Entry[], fresh: readonly Entry[], reachedEnd: boolean): readonly Entry[] {
  const freshById = new Map(fresh.map((entry) => [entry.id, entry]))
  const have = new Set(loaded.map((entry) => entry.id))
  const kept = loaded.filter((entry) => !reachedEnd || freshById.has(entry.id)).map((entry) => freshById.get(entry.id) ?? entry)
  return [...fresh.filter((entry) => !have.has(entry.id)), ...kept]
}

/** The `state=` values of `GET /v2/entries` behind each of the three states. */
export const SERVER_STATES: Readonly<Record<ItemState, readonly NonNullable<EntryQuery["state"]>[]>> = {
  failed: ["failed"], processing: ["readable", "searchable"], ready: ["indexed"],
}

export type Found = {
  /** `undefined` while nothing is asked of the server (the loaded list answers). */
  readonly rows: readonly FileRow[] | undefined
  readonly state: "idle" | "loading" | "ready" | "error"
  readonly error: unknown
  readonly complete: boolean
  readonly busy: boolean
  /** Why the last `Load more` failed, until the next try. */
  readonly moreError: unknown
  readonly more: () => void
  readonly retry: () => void
}

type FindApi = Pick<Api, "findEntries" | "baseUrl" | "fetch">

/**
 * The filters the loaded list cannot answer, asked of the server: a text or one of the three states while the list is
 * not read to its end (`findEntries`), and Duplicate, Replaced and Nothing learned (`attention`), always. A type
 * filter is applied to what comes back. `known` joins loaded Entries to the attention items, which carry only a path.
 */
export function useFound(
  api: FindApi, spaceId: string | undefined, filter: Pick<FilesAddress, "q" | "state" | "type" | "path">,
  listComplete: boolean, known: ReadonlyMap<string, Entry>,
): Found {
  const attention = filter.state !== undefined && (ATTENTION_STATES as readonly string[]).includes(filter.state)
  const asked = spaceId !== undefined && (attention || (!listComplete && (filter.q !== "" || filter.state !== undefined)))
  const key = asked ? `${spaceId}\n${filter.q}\n${filter.state ?? ""}` : ""
  const [result, setResult] = useState<{ readonly key: string; readonly items: readonly Entry[]; readonly stubs: ReadonlySet<string>; readonly cursors: readonly (string | undefined)[]; readonly state: "loading" | "ready" | "error"; readonly error?: unknown; readonly moreError?: unknown; readonly busy: boolean }>(
    { key: "", items: [], stubs: new Set(), cursors: [], state: "loading", busy: false })
  const [round, setRound] = useState(0)
  const now = useRef(result)
  now.current = result

  const read = useCallback(async (from: readonly (string | undefined)[] | undefined): Promise<{ items: Entry[]; stubs: string[]; cursors: (string | undefined)[] }> => {
    if (spaceId === undefined) return { items: [], stubs: [], cursors: [] }
    if (attention) {
      const page = await knowledgeApi(api).attention(spaceId, filter.state as AttentionKind, { ...(filter.q === "" ? {} : { q: filter.q }), ...(from?.[0] === undefined ? {} : { cursor: from[0] }) })
      const items = page.data.map((item) => entryOfItem({ path: item.path ?? item.entry_id, name: nameOfPath(item.path ?? item.entry_id), entry_id: item.entry_id, updated_at: "" }, spaceId))
      return { items, stubs: items.map((item) => item.id), cursors: [page.next_cursor] }
    }
    const states = filter.state === undefined ? [undefined] : SERVER_STATES[filter.state as ItemState]
    const pages = await Promise.all(states.map((state, index) => (from !== undefined && from[index] === undefined
      ? Promise.resolve({ data: [] as readonly Entry[], next_cursor: undefined as string | undefined })
      : api.findEntries(spaceId, { ...(filter.q === "" ? {} : { q: filter.q }), ...(state === undefined ? {} : { state }) }, from?.[index]))))
    return { items: pages.flatMap((page) => [...page.data]), stubs: [], cursors: pages.map((page) => page.next_cursor) }
  }, [api, spaceId, attention, filter.q, filter.state])

  useEffect(() => {
    if (!asked) return
    let stale = false
    setResult({ key, items: [], stubs: new Set(), cursors: [], state: "loading", busy: true })
    // A text is asked for once typing has paused.
    const timer = setTimeout(() => {
      read(undefined).then(
        (page) => { if (!stale) setResult({ key, items: page.items, stubs: new Set(page.stubs), cursors: page.cursors, state: "ready", busy: false }) },
        (error: unknown) => { if (!stale) setResult({ key, items: [], stubs: new Set(), cursors: [], state: "error", error, busy: false }) },
      )
    }, filter.q === "" ? 0 : 250)
    return () => { stale = true; clearTimeout(timer) }
  }, [key, asked, read, round])

  const more = useCallback(() => {
    const have = now.current
    if (have.busy || have.cursors.every((cursor) => cursor === undefined)) return
    setResult({ ...have, busy: true, moreError: undefined })
    read(have.cursors).then(
      (page) => {
        if (now.current.key !== have.key) return
        const seen = new Set(have.items.map((entry) => entry.id))
        setResult({ ...have, items: [...have.items, ...page.items.filter((entry) => !seen.has(entry.id))], stubs: new Set([...have.stubs, ...page.stubs]), cursors: page.cursors, busy: false })
      },
      (error: unknown) => { if (now.current.key === have.key) setResult({ ...have, busy: false, moreError: error }) },
    )
  }, [read])

  const rows = useMemo(() => {
    if (!asked || result.key !== key) return undefined
    return result.items
      .map((entry) => {
        const loaded = known.get(entry.id)
        return loaded !== undefined ? rowOfEntry(loaded) : rowOfEntry(entry, !result.stubs.has(entry.id))
      })
      .filter((row) => listed(row.entry, filter.path) && (filter.type === undefined || !row.known || modalityOf(row.entry) === filter.type))
  }, [asked, result, key, known, filter.path, filter.type])

  return {
    rows: asked ? rows ?? [] : undefined,
    state: !asked ? "idle" : result.key !== key ? "loading" : result.state,
    error: result.error, complete: result.cursors.every((cursor) => cursor === undefined), busy: result.busy, moreError: asked && result.key === key ? result.moreError : undefined, more,
    retry: useCallback(() => { setRound((value) => value + 1) }, []),
  }
}

export type TrashData = {
  readonly items: readonly TrashedEntry[]
  readonly state: "loading" | "ready" | "error"
  readonly error: unknown
  readonly complete: boolean
  readonly busy: boolean
  /** Why the last `Load more` failed, until the next try. */
  readonly moreError: unknown
  readonly more: () => void
  readonly reload: () => void
  readonly drop: (ids: readonly string[]) => void
}

/** The trash of one Space, a page of 100 at a time. The first page also gives the count beside the Trash link. */
export function useTrash(api: Pick<Api, "listTrash">, spaceId: string | undefined): TrashData {
  const [data, setData] = useState<{ readonly items: readonly TrashedEntry[]; readonly next: string | undefined; readonly state: "loading" | "ready" | "error"; readonly error?: unknown; readonly moreError?: unknown; readonly busy: boolean }>(
    { items: [], next: undefined, state: "loading", busy: false })
  const now = useRef(data)
  now.current = data
  const live = useRef(true)
  const left = useRef(leftList())
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const reload = useCallback(() => {
    if (spaceId === undefined) return
    const at = left.current.now()
    api.listTrash(spaceId).then(
      (page) => { if (live.current) { const gone = left.current.since(at); setData({ items: page.data.filter((entry) => !gone(entry.id, undefined)), next: page.next_cursor, state: "ready", busy: false }) } },
      (error: unknown) => { if (live.current) setData((have) => ({ ...have, state: have.items.length > 0 ? have.state : "error", error, busy: false })) },
    )
  }, [api, spaceId])
  useEffect(() => { reload() }, [reload])
  const more = useCallback(() => {
    const have = now.current
    if (spaceId === undefined || have.next === undefined || have.busy) return
    const at = left.current.now()
    setData({ ...have, busy: true, moreError: undefined })
    api.listTrash(spaceId, have.next).then(
      (page) => {
        if (!live.current) return
        const gone = left.current.since(at)
        const seen = new Set(have.items.map((entry) => entry.id))
        setData((latest) => ({ items: [...latest.items, ...page.data.filter((entry) => !seen.has(entry.id) && !gone(entry.id, undefined))], next: page.next_cursor, state: "ready", busy: false }))
      },
      (error: unknown) => { if (live.current) setData((latest) => ({ ...latest, busy: false, moreError: error })) },
    )
  }, [api, spaceId])
  const drop = useCallback((ids: readonly string[]) => {
    left.current.drop(ids)
    const gone = new Set(ids)
    setData((have) => ({ ...have, items: have.items.filter((entry) => !gone.has(entry.id)) }))
  }, [])
  return { items: data.items, state: data.state, error: data.error, complete: data.state === "ready" && data.next === undefined, busy: data.busy, moreError: data.moreError, more, reload, drop }
}

// ---- A form the page draws for a verb that needs input on several rows, or on none ----

export type PageForm = { readonly kind: "move"; readonly items: readonly Entry[] } | { readonly kind: "folder"; readonly parent: string }

let form: PageForm | undefined
const formListeners = new Set<() => void>()

/** Asks the page for a form in the place of its filter bar (`Move` on ticked rows, `New folder`); `undefined` closes it. */
export function askForm(next: PageForm | undefined): void {
  form = next
  for (const listener of formListeners) listener()
}
export const formNow = (): PageForm | undefined => form
export function watchForm(listener: () => void): () => void {
  formListeners.add(listener)
  return () => { formListeners.delete(listener) }
}
