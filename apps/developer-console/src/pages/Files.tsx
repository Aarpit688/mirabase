/**
 * Files (`/files`): the entry of the page. `App.tsx` mounts `Files` with `PageProps` and never changes.
 *
 * One list with three views (Folders, Flat, Trash), one inspector for the open file, and the records opened from a
 * file's Learned tab (a memory, a fact, a table) in the same place. Everything a person set is in the address: the
 * view, the filters, the sort, the open record and its tab. Everything stored is listed, what has no path too.
 *
 * A key or the palette acts on the ticked rows, else on the open record, else on the row the person moved to: never
 * on a row nobody chose.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"

import { ApiError } from "../api.ts"
import { useI18n, useStrings } from "../i18n.ts"
import { countsOf } from "../item-count.ts"
import { KNOWLEDGE_MAP_FEATURE } from "../knowledge-api.ts"
import { placeHref, queryText } from "../routes.ts"
import { writeReason } from "../shell/drop.ts"
import { useKeys } from "../shell/keys.ts"
import { askNewSpace } from "../shell/new-space.ts"
import { useStored } from "../shell/store.ts"
import { askUpload, queueUpload, useUploads } from "../shell/upload-store.ts"
import { formatBytes } from "../snippets.ts"
import { MODALITIES, modalityOf, type Entry, type Modality } from "../space-data.ts"
import { atLeast, exactly, tallyOf, tallyText, type Tally } from "../tally.ts"
import { useErrorText } from "../ui.tsx"
import { ConfirmFoot } from "../x/ConfirmFoot.tsx"
import { FilterBar } from "../x/FilterBar.tsx"
import { FilterChip, FilterPicker, type PickGroup } from "../x/FilterPicker.tsx"
import { Menu } from "../x/Menu.tsx"
import { adoptRecordSpace, followLink, hrefOf, onLinkClick, readRecord, useAddress, useOpen, type OpenRef } from "../x/open.ts"
import { PageBar } from "../x/PageBar.tsx"
import { RadioGroup } from "../x/RadioGroup.tsx"
import { mayWrite, offerVerbs, useVerbContext, useVerbs, verbSetOf, type VerbScope } from "../x/registry.ts"
import { SelectionBar } from "../x/SelectionBar.tsx"
import type { BoardState, CountChip, PageProps, RecordInspectorProps, VerbChange } from "../x/types.ts"
import { useCaps } from "../x/use-caps.ts"
import { VerbButtons, type VerbAsk } from "../x/VerbButtons.tsx"
import { FileInspector, NewFile } from "./files/FileInspector.tsx"
import { FileList, PageFormBar } from "./files/FileList.tsx"
import {
  allFolders, askForm, ATTENTION_STATES, FLAT_CAP, flatRows, folderText, foldersAbove, formNow, isFiltered, listed, LOOSE_ID, matches, OPEN_ALL_MAX,
  readAddress, toggledFolders, treeRows, useFiles, useFound, useTrash, watchForm, type FileRow, type StateFilter,
} from "./files/files-model.ts"
import "./files/files.css"
import { FILES_STRINGS } from "./files/strings.ts"
import { TrashView } from "./files/TrashView.tsx"

export type FilesProps = PageProps

const MemoryInspector = lazy(() => import("./memory/MemoryInspector.tsx").then((module) => ({ default: module.MemoryInspector })))
const FactInspector = lazy(() => import("./knowledge/FactInspector.tsx").then((module) => ({ default: module.FactInspector })))
const TableInspector = lazy(() => import("./knowledge/TableInspector.tsx").then((module) => ({ default: module.TableInspector })))

const NO_FOLDERS: readonly string[] = []
/** Stands for "the person has not folded or unfolded anything in this Space yet": never written, compared by identity. */
const UNSET: readonly string[] = []
const NO_ROWS: readonly FileRow[] = []
/** How many further pages of a search are read by themselves while none of them holds a row of the type or folder in view. */
const EMPTY_PAGES_MAX = 8

/** Whether the keyboard focus is in the page's list, or in the inspector beside it. */
function focusIn(part: "list" | "inspector"): boolean {
  return typeof document !== "undefined" && document.activeElement instanceof Element && document.activeElement.closest(`[data-keys~="${part}"]`) !== null
}

/** What was opened from a file's Learned tab: the list Previous and Next step through, and the file's name. */
export type LearnedList = { readonly fileId: string; readonly name: string; readonly refs: readonly Pick<OpenRef, "kind" | "id">[] }

export function Files(props: FilesProps) {
  const { api, session, space, spaces, features } = props
  const s = useStrings(FILES_STRINGS)
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const { params, set } = useAddress()
  const { ref, step } = useOpen()
  const address = useMemo(() => readAddress(params), [params])
  const caps = useCaps(api, session, space)
  const files = useFiles(api, space?.id)
  const trash = useTrash(api, space?.id)
  const [keptFolders, setOpenFolders] = useStored<readonly string[]>(`folders.${space?.id ?? "none"}`, UNSET)
  // A small Space opens with its folders unfolded, until the person folds one: then what they left is kept.
  const openFolders = useMemo(
    () => (keptFolders !== UNSET ? keptFolders : files.complete && files.entries.length <= OPEN_ALL_MAX ? allFolders(files.entries) : NO_FOLDERS),
    [keptFolders, files.complete, files.entries],
  )
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [focusRow, setFocusRow] = useState<FileRow | undefined>(undefined)
  const [ask, setAsk] = useState<VerbAsk | undefined>(undefined)
  const emptyButton = useRef<HTMLButtonElement>(null)
  // A question names files of the Space in view: another Space, or the trash left, takes it back.
  useEffect(() => { setAsk(undefined) }, [space?.id, address.view])
  const [learned, setLearned] = useState<LearnedList | undefined>(undefined)
  const [focusId, setFocusId] = useState<string | undefined>(undefined)
  const form = useSyncExternalStore(watchForm, formNow, () => undefined)
  useEffect(() => () => { askForm(undefined) }, [])
  const mapped = features === undefined || features.has(KNOWLEDGE_MAP_FEATURE)
  const filtered = isFiltered(address)
  const inTrash = address.view === "trash"

  // The root, and every open folder a read folder lists, is read once.
  useEffect(() => {
    if (inTrash) return
    files.readFolder(address.path)
    for (const path of openFolders) {
      if (path === LOOSE_ID) continue
      const parent = files.folders.get(path.slice(0, path.lastIndexOf("/")) || "/")
      if (parent?.state === "ready" && parent.items.some((item) => item.path === path)) files.readFolder(path)
    }
  }, [inTrash, address.path, openFolders, files.folders, files.readFolder])

  // A file that finished uploading is in the list at once.
  const uploaded = useUploads().done
  const seenUploads = useRef(uploaded)
  useEffect(() => {
    if (uploaded > seenUploads.current) files.reload()
    seenUploads.current = uploaded
  }, [uploaded, files.reload])

  const incomplete = files.state === "ready" && !files.complete

  const found = useFound(api, space?.id, address, files.complete, files.byId)
  const rows = useMemo((): readonly FileRow[] => {
    if (inTrash || space === undefined) return NO_ROWS
    const flatSort = address.sort
    if (found.rows !== undefined) {
      const order = flatRows(found.rows.filter((row) => row.known).map((row) => row.entry), address.path, flatSort)
      return [...order, ...found.rows.filter((row) => !row.known)]
    }
    if (filtered) return flatRows(files.entries.filter((entry) => matches(entry, address)), address.path, flatSort)
    if (address.view === "flat") return flatRows(files.entries, address.path, flatSort)
    return treeRows({
      folders: files.folders, open: new Set(openFolders), byId: files.byId, entries: files.entries, complete: files.complete,
      spaceId: space.id, root: address.path, sort: address.sort, looseName: s("f.loose"),
    })
  }, [inTrash, space, found.rows, filtered, files.entries, files.folders, files.byId, files.complete, openFolders, address, s])

  // ---- Verbs ----
  // An open file the list does not hold is read again by its inspector: the list has no newer state for it.
  const [openChanges, setOpenChanges] = useState(0)
  const done = useCallback((change: VerbChange) => {
    const gone = change.removed ?? []
    if (gone.length > 0) {
      const paths = gone.filter((id) => id.startsWith("dir:")).map((id) => id.slice(4))
      files.drop(gone, paths)
      trash.drop(gone)
      setTicked((now) => (gone.some((id) => now.has(id)) ? new Set([...now].filter((id) => !gone.includes(id))) : now))
      if (ref?.kind === "file" && gone.includes(ref.id)) set({ open: undefined, tab: undefined, at: undefined, from: undefined, version: undefined, diff: undefined, do: undefined }, { replace: true })
    }
    if (ref?.kind === "file" && change.changed?.includes(ref.id) === true) setOpenChanges((now) => now + 1)
    if (change.reload === true || (change.changed?.length ?? 0) > 0) { files.reload(); trash.reload() }
  }, [files.drop, files.reload, trash.drop, trash.reload, ref, set])
  const scope = useMemo<VerbScope>(() => ({ api, spaceId: space?.id, caps, done }), [api, space?.id, caps, done])
  const trashRows = trash.items
  // The row `Not in a folder` is no record: a tick on it (Select all) counts for nothing.
  const tickedItems = useMemo((): readonly Entry[] => (inTrash ? trashRows.filter((entry) => ticked.has(entry.id)) : rows.filter((row) => ticked.has(row.id) && row.loose !== true).map((row) => row.entry)), [inTrash, trashRows, rows, ticked])
  const tickedCount = tickedItems.length
  const openEntry = ref?.kind === "file" && ref.id !== "new" ? files.byId.get(ref.id) ?? rows.find((row) => row.id === ref.id)?.entry : undefined
  const [readEntry, setReadEntry] = useState<Entry | undefined>(undefined)
  const shownEntry = openEntry ?? (readEntry?.id === ref?.id ? readEntry : undefined)
  const openItems = useMemo(() => (shownEntry === undefined ? [] : [shownEntry]), [shownEntry])
  const focusItems = useMemo(() => (focusRow === undefined || focusRow.loose === true ? [] : [focusRow.entry]), [focusRow])
  // A file read under another Space's address: the address moves to the file's own Space.
  const ownSpace = shownEntry?.space_id
  useEffect(() => { if (ownSpace !== undefined && space !== undefined && ownSpace !== space.id) adoptRecordSpace(ownSpace) }, [ownSpace, space?.id])
  const openVerbs = useVerbs<Entry>("file", openItems, scope)
  const bulkVerbs = useVerbs<Entry>("file", tickedItems, scope)
  const focusVerbs = useVerbs<Entry>("file", focusItems, scope)
  // The palette's actions are for the ticked rows, else the open record, else the row the person moved to.
  const hasFocusRow = focusItems.length > 0
  useEffect(() => {
    offerVerbs(tickedCount > 0 ? bulkVerbs : shownEntry !== undefined ? openVerbs : hasFocusRow ? focusVerbs : undefined)
    return () => { offerVerbs(undefined) }
  }, [tickedCount, shownEntry, hasFocusRow, bulkVerbs, openVerbs, focusVerbs])
  const rowVerbs = useVerbContext<Entry>("file", scope)
  const menuOf = useCallback((entry: Entry) => (entry.id === LOOSE_ID ? null : <VerbButtons set={verbSetOf("file", rowVerbs.verbs, [entry], rowVerbs.ctx)} list="menu" max={0} onAsk={setAsk} />), [rowVerbs.verbs, rowVerbs.ctx])

  // The folder of the open file is unfolded once, so its row is in sight; the person may fold it again.
  const unfolded = useRef<string | undefined>(undefined)
  const openPath = ref?.kind === "file" && shownEntry !== undefined ? shownEntry.file?.path ?? "" : undefined
  useEffect(() => {
    if (openPath === undefined || shownEntry === undefined || unfolded.current === shownEntry.id || filtered || address.view !== "folders") return
    if (files.state !== "ready") return
    unfolded.current = shownEntry.id
    const wanted = openPath === "" ? [LOOSE_ID] : foldersAbove(openPath)
    const missing = wanted.filter((path) => !openFolders.includes(path))
    if (missing.length > 0) setOpenFolders([...openFolders, ...missing])
  }, [openPath, shownEntry, filtered, address.view, files.state, openFolders, setOpenFolders])

  // The ticks belong to the view they were made in.
  const viewKey = `${address.view}\n${address.q}\n${address.state ?? ""}\n${address.type ?? ""}\n${address.path}`
  useEffect(() => { setTicked(new Set()) }, [viewKey])

  // ---- Adding files ----
  const adds = writeReason(caps.fileAdds, caps.known ? [...caps.granted] : undefined, space, address.path)
  const canAdd = space !== undefined && adds === undefined
  const upload = useCallback((folder?: string) => { if (space !== undefined) askUpload({ spaceId: space.id, folder: folder ?? address.path }) }, [space, address.path])
  const dropFiles = useCallback((dropped: readonly File[], folder: string) => { if (space !== undefined) queueUpload(dropped, { spaceId: space.id, folder }) }, [space])

  useKeys("page", {
    u: () => { if (!canAdd) return false; upload() },
    // Escape closes one thing at a time: the question, the form, the ticks, then the filter.
    Escape: () => {
      if (ask !== undefined) { ask.cancel(); return }
      if (form !== undefined) { askForm(undefined); return }
      if (ticked.size > 0) { setTicked(new Set()); return }
      if (inTrash || (!filtered && address.path === "/")) return false
      set({ q: undefined, state: undefined, type: undefined, path: undefined })
    },
    // Only what the person chose: the ticked rows, the open file while the focus is in its inspector, the row moved to.
    Delete: () => {
      const target = tickedCount > 0 ? bulkVerbs : focusIn("inspector") && shownEntry !== undefined ? openVerbs : focusIn("list") && hasFocusRow ? focusVerbs : undefined
      if (target === undefined) return false
      const verb = (tickedCount > 0 ? target.bulk : target.menu).find((candidate) => candidate.id === "trash")
      if (verb === undefined || target.reasonOf(verb) !== undefined) return false
      void target.run(verb)
    },
  })

  // Adding is off, or not this person's: the address of the New file form leads nowhere, and the bar says why.
  useEffect(() => {
    if (address.create !== undefined && space !== undefined && adds !== undefined && (caps.known || !caps.fileAdds)) set({ new: undefined }, { replace: true })
  }, [address.create, space, adds, caps.known, caps.fileAdds, set])

  // ---- The bars ----
  const counts = useMemo(() => countsOf(files.entries), [files.entries])
  const loadedAll = files.complete
  const pageCount = files.state !== "ready" ? undefined
    : loadedAll ? s("f.countSize", { n: counts.files.toLocaleString(language), size: formatBytes(counts.bytes, language) })
      : s("f.count", { n: tallyText(atLeast(counts.files), language) })
  const tally = (n: number): Tally | undefined => (files.state === "ready" ? tallyOf(n, loadedAll) : undefined)
  const toggleState = (state: StateFilter) => { set({ state: address.state === state ? undefined : state }) }
  const chips: CountChip[] = [
    { id: "failed", label: s("f.state.failed"), count: tally(counts.failed), tone: "bad", on: address.state === "failed", onToggle: () => { toggleState("failed") } },
    { id: "processing", label: s("f.state.processing"), count: tally(counts.processing), tone: "info", on: address.state === "processing", onToggle: () => { toggleState("processing") } },
  ]
  // One picker for Type and State. Types: only those the Space holds (every type while the list is not read to its
  // end). Failed and Processing are the chips beside it, so they are not said twice.
  const pickGroups = useMemo((): readonly PickGroup[] => {
    const held = new Map<Modality, number>()
    for (const entry of files.entries) if (listed(entry, "/")) held.set(modalityOf(entry), (held.get(modalityOf(entry)) ?? 0) + 1)
    const types = MODALITIES.filter((type) => !loadedAll || held.has(type) || type === address.type)
    return [
      { id: "type", label: s("f.filter.type"), options: types.map((type) => ({ id: type, label: s(`f.type.${type}`), count: loadedAll ? exactly(held.get(type) ?? 0) : undefined })) },
      {
        id: "state", label: s("f.filter.state"),
        options: (["ready", ...(mapped ? ATTENTION_STATES : [])] as const).map((state) => ({ id: state, label: s(`f.state.${state}`), count: state === "ready" && loadedAll ? exactly(counts.files - counts.failed - counts.processing) : undefined })),
      },
    ]
  }, [files.entries, loadedAll, address.type, mapped, counts, s])
  const keep = useMemo(() => { const next = new URLSearchParams(params); for (const name of ["open", "tab", "at", "from", "version", "diff", "do", "new"]) next.delete(name); return next }, [params])
  const viewHref = (view: "folders" | "flat" | "trash"): string => {
    const next = new URLSearchParams(keep)
    next.delete("sort")
    if (view === "folders") next.delete("view")
    else next.set("view", view)
    if (view === "trash") for (const name of ["q", "state", "type", "path"]) next.delete(name)
    return `/files${queryText(next)}`
  }
  const trashCount = trash.state === "ready" ? tallyOf(trash.items.length, trash.complete) : undefined
  const sortNote = !inTrash && incomplete && found.rows === undefined && (address.view === "flat" || address.type !== undefined || params.get("sort") !== null) ? t("x.inLoadedFiles") : undefined
  const activeChips = (
    <>
      <FilterPicker
        label={s("f.addFilter")} groups={pickGroups} values={{ type: address.type, state: address.state }}
        onPick={(group, option) => { set({ [group]: option }) }}
      />
      {address.path !== "/" && <FilterChip label={folderText(address.path)} mono onRemove={() => { set({ path: undefined }) }} />}
    </>
  )
  const purgeAll = caps.granted.has("knowledge:manage") && (caps.spaceRole === undefined || caps.spaceRole === "owner")

  // ---- The list's state ----
  const clear = () => { set({ q: undefined, state: undefined, type: undefined }) }
  const clearAll = <button type="button" className="x-link" onClick={() => { set({ q: undefined, state: undefined, type: undefined, path: undefined }) }}>{t("common.clearFilters")}</button>
  const denied = (error: unknown): boolean => error instanceof ApiError && error.status === 403
  const rootData = files.folders.get(address.path)
  // A folder of the address that is gone (moved, renamed, trashed) is no failure: there is nothing to retry.
  const noFolder = !filtered && address.view === "folders" && address.path !== "/" && rootData?.state === "error" && rootData.error instanceof ApiError && rootData.error.status === 404
  const failure = files.state === "error" ? files.error : found.state === "error" ? found.error
    : !filtered && address.view === "folders" && rootData?.state === "error" && !noFolder ? rootData.error : undefined
  // A search whose first pages hold no row of the type or folder in view is read on: it is not empty until its end.
  const emptyPages = useRef({ key: "", read: 0 })
  if (emptyPages.current.key !== viewKey) emptyPages.current = { key: viewKey, read: 0 }
  const searching = found.rows !== undefined && found.state === "ready" && rows.length === 0 && !found.complete && found.moreError === undefined && emptyPages.current.read < EMPTY_PAGES_MAX
  useEffect(() => {
    if (!searching || found.busy) return
    emptyPages.current.read += 1
    found.more()
  }, [searching, found.busy, found.more])
  const reading = files.state === "loading" || found.state === "loading" || searching || (!filtered && address.view === "folders" && (rootData === undefined || (rootData.state === "loading" && rootData.items.length === 0)))
  const owner = t("x.spaceOwner")
  const state: BoardState = spaces === "reading" ? { kind: "loading" }
    : space === undefined ? { kind: "empty", title: s("f.noSpace"), action: <button type="button" className="x-link" onClick={askNewSpace}>{s("f.noSpaceBody")}</button> }
      : failure !== undefined ? (denied(failure)
        ? { kind: "denied", title: s("f.denied"), body: s("f.deniedAsk", { owner }) }
        : { kind: "error", title: s("f.readFailed"), message: errorText(failure), retry: () => { files.reload(); found.retry() } })
        : noFolder ? { kind: "empty", title: s("f.noFolder", { folder: folderText(address.path) }), action: clearAll }
          : reading ? { kind: "loading" }
            // Rows, or a search with pages still unread: the foot offers them.
            : rows.length > 0 || (found.rows !== undefined && !found.complete) ? { kind: "ready" }
              : filtered || address.path !== "/"
                ? { kind: "empty", title: address.q === "" ? s("f.noMatch") : s("f.noMatchQuery", { q: address.q }), action: clearAll }
                // Where this console adds no files, the empty Space leads to connecting an agent, which does.
                : !caps.fileAdds ? { kind: "empty", title: s("f.empty"), action: <a className="x-link" href={placeHref("agents.connect")} onClick={onLinkClick}>{s("f.emptyConnect")}</a> }
                  : { kind: "empty", title: canAdd ? s("f.empty") : s("f.emptyReadOnly", { owner }), action: canAdd ? <span className="x-f-drophint">{t("x.dropFiles")}</span> : undefined }

  const why = (error: unknown): string | undefined => (error === undefined ? undefined : errorText(error))
  const folderWithMore = address.view === "folders" && !filtered ? [...files.folders].find(([path, data]) => data.next !== undefined && (path === address.path || openFolders.includes(path)))?.[0] : undefined
  const folderMore = folderWithMore === undefined ? undefined : files.folders.get(folderWithMore)
  const more = found.rows !== undefined
    ? (found.complete ? undefined : { loaded: rows.length, load: found.more, busy: found.busy, error: why(found.moreError) })
    : filtered || address.view === "flat"
      ? (files.complete || files.state !== "ready" ? undefined : {
        loaded: counts.files,
        load: files.loadMore, loadAll: files.entries.length < FLAT_CAP ? files.loadAll : undefined, busy: files.busy, error: why(files.moreError),
      })
      : folderWithMore === undefined || folderMore === undefined ? undefined : {
        loaded: rows.filter((row) => row.kind === "file").length, load: () => { files.moreOfFolder(folderWithMore) },
        loadAll: folderMore.items.length < FLAT_CAP ? () => { files.moreOfFolder(folderWithMore, true) } : undefined,
        busy: folderMore.state === "loading", error: why(folderMore.moreError),
      }
  // What the filter found, said to a screen reader once the typing rests.
  const foundText = address.q !== "" && !reading && failure === undefined ? s("f.count", { n: tallyText(tallyOf(rows.length, more === undefined), language) }) : undefined

  const toggleFolder = useCallback((path: string) => {
    const next = toggledFolders(openFolders, path)
    setOpenFolders(next)
    if (path !== LOOSE_ID && next.includes(path)) files.readFolder(path, files.folders.get(path)?.state === "error")
  }, [openFolders, setOpenFolders, files.readFolder, files.folders])

  // ---- The open record ----
  const stepFile = (dir: -1 | 1) => {
    if (ref === undefined) return
    const order = (inTrash ? [] : rows).filter((row) => row.kind === "file" && !row.id.startsWith("path:"))
    const at = order.findIndex((row) => row.id === ref.id)
    const next = order[at + dir]
    // The list's tab stop follows the open file; the keyboard focus stays on Previous or Next.
    if (at >= 0 && next !== undefined) { step({ kind: "file", id: next.id, ...(ref.tab === undefined ? {} : { tab: ref.tab }) }); setFocusId(next.id) }
  }
  const from = readRecord(ref?.from)
  const parentFile = from?.kind === "file" ? from.id : undefined
  const parentName = parentFile === undefined ? undefined : learned?.fileId === parentFile ? learned.name : files.byId.get(parentFile)?.file?.path.split("/").pop() ?? t("x.kind.file")
  const recordProps = (): RecordInspectorProps | undefined => {
    if (ref === undefined || ref.kind === "file") return undefined
    const list = learned?.fileId === parentFile ? learned?.refs ?? [] : []
    const at = list.findIndex((item) => item.kind === ref.kind && item.id === ref.id)
    return {
      ...props, id: ref.id, tab: ref.tab,
      parent: parentFile === undefined || parentName === undefined ? undefined : { label: parentName, href: hrefOf("/files", { kind: "file", id: parentFile, tab: "learned" }, keep) },
      onStep: at < 0 ? undefined : (dir) => {
        const next = list[at + dir]
        if (next !== undefined && ref.from !== undefined) step({ kind: next.kind, id: next.id, from: ref.from })
      },
      onChanged: () => undefined,
    }
  }
  const record = recordProps()
  const newFolder = address.create === undefined ? undefined : address.create === "note" && address.path === "/" ? "/notes" : address.path

  const barSlot = ask !== undefined
    ? <div className="x-selectionbar"><ConfirmFoot text={ask.text} danger={ask.danger} onConfirm={ask.confirm} onCancel={ask.cancel} {...(ask.returnTo === undefined ? {} : { returnTo: ask.returnTo })} /></div>
    : form !== undefined && space !== undefined
      ? <PageFormBar api={api} spaceId={space.id} form={form} onDone={(reload) => { askForm(undefined); if (reload) { setTicked(new Set()); files.reload() } }} />
      : tickedCount > 0
        ? <SelectionBar count={tickedCount} set={bulkVerbs} onClear={() => { setTicked(new Set()) }} />
        : inTrash
          ? (
            <FilterBar
              left={<a className="x-link x-f-back" href={viewHref("folders")} onClick={onLinkClick}><span aria-hidden="true">‹ </span>{s("f.backToFiles")}</a>}
              right={(
                <>
                {caps.known && !purgeAll && <span className="x-reason">{s("f.emptyTrashDenied")}</span>}
                <button
                  ref={emptyButton} type="button" className="x-button" data-danger="true" disabled={!purgeAll || trash.items.length === 0}
                  onClick={() => {
                    if (space === undefined) return
                    // How many and of which Space; a trash not read to its end says "at least".
                    const held = trashCount ?? { n: trash.items.length, exact: false }
                    setAsk({
                      text: { title: s("f.emptyTrashTitle", { space: space.name }), body: s("f.emptyTrashBody", { count: tallyText(held, language), n: held.exact ? held.n : held.n + 1 }), confirm: s("f.emptyTrash") }, danger: true,
                      // The question stands in the bar's place: its button is drawn anew when the question closes.
                      cancel: () => { setAsk(undefined) }, returnTo: () => emptyButton.current,
                      confirm: async () => {
                        setAsk(undefined)
                        try {
                          for (let turn = 0; turn < 200; turn += 1) if (!(await api.emptyTrash(space.id)).has_more) break
                          rowVerbs.ctx?.notify({ text: s("f.trashEmptied") })
                        } catch (error) {
                          rowVerbs.ctx?.notify({ tone: "bad", text: errorText(error) })
                        }
                        trash.reload()
                      },
                    })
                  }}
                >
                  {s("f.emptyTrash")}
                </button>
                </>
              )}
            />
          )
          : (
            <FilterBar
              field={{ value: params.get("q") ?? "", onChange: (q) => { set({ q: q === "" ? undefined : q }, { replace: true }) }, label: s("f.filter"), note: sortNote, found: foundText }}
              left={activeChips} chips={chips}
              right={(
                <>
                  <RadioGroup
                    label={s("f.view")} value={address.view === "flat" ? "flat" : "folders"} onChange={(view) => { followLink(viewHref(view)) }}
                    options={[{ id: "folders", label: s("f.view.folders") }, { id: "flat", label: s("f.view.flat") }]}
                  />
                  <a className="x-link x-f-trashlink" href={viewHref("trash")} onClick={onLinkClick}>
                    <i className="x-icon" data-icon="trash" data-size="12" aria-hidden="true" />{s("f.trash")}{trashCount !== undefined && <span className="x-chip-count"> {tallyText(trashCount, language)}</span>}
                  </a>
                </>
              )}
            />
          )

  return (
    <div className="x-page x-f-page">
      <PageBar title={inTrash ? s("f.trash") : s("f.title")} count={inTrash ? (trashCount === undefined ? undefined : trashCount) : pageCount}>
        {!inTrash && (
          <>
            {adds !== undefined && space !== undefined && caps.known && <span className="x-reason x-f-barreason">{mayWrite(caps) ? t(adds) : t("x.readOnly", { owner })}</span>}
            {caps.fileWrites
              ? (
                <Menu
                  label={s("f.new")} align="end"
                  items={canAdd ? [
                    { id: "file", label: s("f.new.file"), onSelect: () => { set({ new: "file" }) } },
                    { id: "folder", label: s("f.new.folder"), onSelect: () => { askForm({ kind: "folder", parent: address.path }) } },
                  ] : []}
                >
                  {s("f.new")}
                </Menu>
              )
              : <button type="button" className="x-button" disabled={!canAdd} onClick={() => { set({ new: "file" }) }}>{s("f.newFile")}</button>}
            <button type="button" className="x-button" data-primary="true" disabled={!canAdd} onClick={() => { upload() }}>
              <i className="x-icon" data-icon="upload" data-size="12" aria-hidden="true" /><span className="x-f-wide">{t("x.uploadFiles")}</span><span className="x-f-narrow">{s("f.upload")}</span>
            </button>
          </>
        )}
      </PageBar>
      {/* The bar under the page bar belongs to the list: the inspector starts right under the page bar. */}
      <div className="x-split">
        <div className="x-split-main">
          {barSlot}
          {inTrash
            ? <TrashView api={api} keep={keep} trash={trash} spaces={spaces} hasSpace={space !== undefined} ticked={ticked} onTick={setTicked} menuOf={menuOf} onFocusRow={setFocusRow} focusId={focusId} />
            : (
              <FileList
                rows={rows} state={state} address={address} keep={keep} tree={address.view === "folders" && !filtered}
                openId={ref?.kind === "file" ? ref.id : parentFile} ticked={ticked} onTick={setTicked} menuOf={menuOf} onFocusRow={setFocusRow} focusId={focusId}
                onToggle={toggleFolder} more={more} canAdd={canAdd} refusedReason={adds === undefined ? undefined : t(adds)} onDropFiles={dropFiles}
                onSort={(next) => { set({ sort: next }, { replace: true }) }} onClear={clear}
              />
            )}
        </div>
        {newFolder !== undefined && space !== undefined && canAdd
          ? <NewFile api={api} spaceId={space.id} folder={newFolder} onClose={() => { set({ new: undefined }) }} onSaved={(id: string | undefined) => { files.reload(); set({ new: undefined, ...(id === undefined ? {} : { open: `file:${id}` }) }) }} />
          : ref?.kind === "file" && ref.id !== "new" && space !== undefined
            ? (
              <FileInspector
                {...props} id={ref.id} openRef={ref} entry={openEntry} changes={openChanges} onEntry={setReadEntry} caps={caps} verbs={openVerbs} mapped={mapped}
                onStep={stepFile} onLearned={setLearned} onChanged={() => { files.reload() }} keep={keep}
              />
            )
            : record !== undefined && (
              <Suspense fallback={null}>
                {ref?.kind === "memory" ? <MemoryInspector {...record} /> : ref?.kind === "fact" ? <FactInspector {...record} /> : ref?.kind === "table" ? <TableInspector {...record} /> : null}
              </Suspense>
            )}
      </div>
    </div>
  )
}
