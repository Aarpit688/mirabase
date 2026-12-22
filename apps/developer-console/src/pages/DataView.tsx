import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { edition } from "#edition"
import { addsContent } from "../edition/types.ts"
import { SpaceNotice } from "../space-notice.tsx"
import { spaceStoreOwner, useSpaces } from "../space-store.ts"
import { ConfirmPanel, DataActionsContext, NoticeBar, ProgressNote, useCapabilities, type Notice } from "../actions.tsx"
import { ApiError, batchSize, managesTeam, type Api, type ListKind, type Session } from "../api.ts"
import {
  BoardNotice, cardFloats, Detail, kindLabel, LIFE_HINT, LIFE_LABEL, memoryNeighbours, StateMeter, StatusChip, useBoard, type Board, type Selection,
} from "../board.tsx"
import {
  PartialDeletion, permissionsFor, planDelete, runDelete, runUndo, toggleSelection,
  type DeletePlan, type DeleteTarget, type Progress, type UndoToken,
} from "../deletion.ts"
import { useFinder, type Finder } from "../finder.ts"
import { factsOf, FILE_STATE_LABEL, fileStateOf } from "../processing.ts"
import { ProgressStrip, useProcessing } from "../progress.tsx"
import { GraphLegend, GraphView } from "../graph.tsx"
import { localeOf, useI18n, type Language, type MessageKey, type Translate } from "../i18n.ts"
import { setPanel, useMemoryPanels } from "../memory-panels.ts"
import { formatBytes } from "../snippets.ts"
import {
  buildMemoryGraph, MODALITIES, modalityOf, sourceIds,
  type Entry, type KnowledgeState, type Memory, type Modality, type Parsed, type Snapshot, type TreeItem,
} from "../space-data.ts"
import { tallyOf, tallyText, type Tally } from "../tally.ts"
import { ErrorState, IconButton, PageHeader, RefreshMark, Skeleton, StateBlock, Time, useErrorText } from "../ui.tsx"
import { lifeStateOf, type LifeState } from "../layers/memory-life.ts"
import { isSystemFolderName, isSystemPath } from "../layers/file-history.ts"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { GetStartedEmpty } from "../modules/kit/GetStartedEmpty.tsx"
import { extractingFiles, parseRecordParam, readParam, recordHref, recordParam, writeParam } from "../overview-model.ts"
import { navigateTo } from "../nav.ts"
import { FilePreview, ReadError } from "../file-preview.tsx"
import { Trash } from "./Trash.tsx"
import { ChainButton, useChain } from "./SourceChain.tsx"
import { ProfilePanel, RelatedMemoriesPanel } from "./MemoryPanels.tsx"
import { Forgotten } from "./Forgotten.tsx"
import { MemoryLife } from "../layers/MemoryLife.tsx"
import { useLayerText } from "../layers/strings.ts"
import { FileHistory, RecentChanges } from "../layers/FileHistory.tsx"
import { useFeatures } from "../features.ts"
import { SpaceMeta } from "../picker.tsx"
import {
  NewFolderForm, TextEditor, UploadList, WriteBar, useDropZone, useUploads, writeReason, type EditTarget,
} from "../file-writes.tsx"
import { isEditable } from "../text-edit.ts"
import { PUT_MAX_BYTES, type Transport } from "../upload.ts"

export type DataLens = "files" | "memory"

/**
 * 一行就是一个可以选中的东西：整行能点，键盘也能走到。给了 `open` 的行（文件库里读得了内容的文件）：双击，或在已选中的
 * 行上按 Enter，打开它；单击和空格仍然只是选中。
 */
function rowProps(selected: boolean, select: () => void, picked = false, open?: () => void) {
  return {
    className: [selected ? "is-selected" : "", picked ? "is-picked" : ""].filter(Boolean).join(" ") || undefined,
    tabIndex: 0,
    onClick: select,
    ...(open === undefined ? {} : { onDoubleClick: open }),
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault()
        if (event.key === "Enter" && selected && open !== undefined) open()
        else select()
      }
    },
  }
}

/** 路径所在的目录：`/notes/a.md` 是 `/notes`，根下的文件是 `/`。 */
function dirOf(path: string): string {
  const at = path.lastIndexOf("/")
  return at <= 0 ? "/" : path.slice(0, at)
}

/** 一行搜索框。只按字面包含、不分大小写；清空就是不筛。 */
function SearchBox({ value, onChange, label, disabled }: { readonly value: string; readonly onChange: (value: string) => void; readonly label: string; readonly disabled?: boolean }) {
  return (
    <input
      type="search" className="search" value={value} placeholder={label} aria-label={label} disabled={disabled}
      onChange={(event) => { onChange(event.target.value) }}
    />
  )
}

// ---- 文件库：按路径排的传统列表 ----

type FileRow = {
  readonly entry: Entry
  readonly path: string
  readonly name: string
  readonly id: string
  readonly size: number
  readonly modified: string
  readonly modality: Modality
  readonly state: KnowledgeState
}
type FolderRow = { readonly path: string; readonly name: string }
type SortKey = "path" | "size" | "modified"
type Sort = { readonly key: SortKey; readonly desc: boolean }

/** 有路径的 Entry 就是文件库里的一行：路径、大小、类型和处理状态都在 Entry 上，读到一行就有一行的状态。 */
function fileRows(entries: readonly Entry[]): readonly FileRow[] {
  return entries.flatMap((entry) => {
    if (entry.file === null) return []
    const { path } = entry.file
    return [{
      entry, path, name: path.slice(path.lastIndexOf("/") + 1), id: entry.id, size: entry.file.size,
      modified: entry.file.modified_at ?? entry.updated_at, modality: modalityOf(entry), state: entry.knowledge.state,
    }]
  })
}

/** 已加载的来源里没有文件的（链接、对话）：文件库不列它们，但首页和进度行把它们算进来源总数。 */
export function nonFileCount(entries: readonly Entry[]): number {
  return entries.reduce((n, entry) => (entry.file === null ? n + 1 : n), 0)
}

/** Whether a Space has anything the Files table lists: a file, or a folder (an empty one included). */
export function hasFiles(snapshot: Pick<Snapshot, "entries" | "tree">): boolean {
  return snapshot.entries.some((entry) => entry.file !== null) || snapshot.tree.some((item) => item.kind === "dir")
}

/** The paths of the loaded files: the Trash marks a deleted file whose path one of them now takes. */
export function livePaths(entries: readonly Entry[]): ReadonlySet<string> {
  return new Set(entries.flatMap((entry) => (entry.file === null ? [] : [entry.file.path])))
}

/** 勾选的键：文件是路径，目录是路径加 `/`。 */
export function folderKey(path: string): string {
  return `${path}/`
}

/** 勾选的键换成删除目标。 */
export function deleteTargetOf(key: string): DeleteTarget {
  return key.endsWith("/") ? { kind: "dir", path: key.slice(0, -1) } : { kind: "file", path: key }
}

/** The ticked folder a key lies under (a file in it, or a folder inside it), if any: that row is ticked with it. */
export function pickedParent(picked: ReadonlySet<string>, key: string): string | undefined {
  for (const other of picked) if (other !== key && other.endsWith("/") && key.startsWith(other)) return other
  return undefined
}

/** A selection without the keys a ticked folder already covers: deleting the folder takes them with it. */
export function prunePicked(picked: ReadonlySet<string>): ReadonlySet<string> {
  const kept = [...picked].filter((key) => pickedParent(picked, key) === undefined)
  return kept.length === picked.size ? picked : new Set(kept)
}

/**
 * What a selection holds, counted in files: the ticked files, and every file under a ticked folder among `paths`
 * (the files the page knows). `folders` is the number of ticked folders.
 */
export function pickedCounts(picked: ReadonlySet<string>, paths: readonly string[]): { readonly folders: number; readonly files: number } {
  const folders = [...picked].filter((key) => key.endsWith("/"))
  const files = new Set([...picked].filter((key) => !key.endsWith("/")))
  for (const path of paths) if (folders.some((folder) => path.startsWith(folder))) files.add(path)
  return { folders: folders.length, files: files.size }
}

/**
 * The system folders (any top-level dot folder, and `.mirabase/` of Tasks at any depth, such as `/team/.mirabase/`):
 * listed last within their parent and folded at first. `isSystemPath` is also true for everything inside one.
 */
export { isSystemPath }

/** Whether a folder path is itself a system folder (not merely inside one). */
function isSystemFolder(path: string): boolean {
  const parts = path.split("/")
  return isSystemFolderName(parts[parts.length - 1] ?? "", parts.length - 1)
}

/** The name Tasks gives the folder it keeps its records in. */
const TASKS_FOLDER_NAME = ".mirabase"

/**
 * Tree order: segment by segment, so a folder comes before what is in it and its contents stay under it; within one
 * parent, system folders come after everything else, then by name.
 */
function treeOrder(a: { readonly path: string }, b: { readonly path: string }): number {
  const x = a.path.split("/")
  const y = b.path.split("/")
  for (let index = 1; index < Math.min(x.length, y.length); index += 1) {
    const left = x[index] ?? ""
    const right = y[index] ?? ""
    if (left === right) continue
    return Number(isSystemFolderName(left, index)) - Number(isSystemFolderName(right, index)) || left.localeCompare(right)
  }
  return x.length - y.length
}

/** The states the Files table filters by, in processing order (named by `FILE_STATE_LABEL`). */
const STATES: readonly KnowledgeState[] = ["readable", "searchable", "indexed", "failed"]

/** 文件库的筛选条件：搜索词、只看某个处理状态（引导里“查看失败的文件”带过来的是 `failed`）。 */
export type FileFilter = { readonly query: string; readonly state: KnowledgeState | undefined }

/** The selection actions the Files page puts in the table's header row while something is ticked, and the confirmation under it. */
export type PickBar = {
  /** Why the selection cannot be moved to the trash (a role), if so. */
  readonly reason: MessageKey | undefined
  readonly busy: boolean
  /** A confirmation is open: Move to trash waits for it. */
  readonly confirming: boolean
  readonly onDelete: () => void
  readonly deleteRef: React.RefObject<HTMLButtonElement | null>
  /** The confirmation, the count while folders are counted, or the progress of a deletion: drawn directly under the header row. */
  readonly panel: ReactNode
}

const NAME_COLUMNS = 5

/**
 * 文件库就是一个文件管理器：按目录树排，目录能收起，目录行写它下面有几个文件、一共多大。
 * 上面一行搜索和按类型筛选（不选就是都看）；按大小或修改时间排时摊平成一张表，目录写在名字后面。
 *
 * 一次加载 300 个，下面有“加载更多”。还没加载完时，搜索和按状态筛选问服务端，在全部文件里找；
 * 按类型筛选服务端做不了，只作用于已加载的，并且说出来。
 *
 * Every count on the chips is a count of this table's files (after the search): a chip's number is what choosing it
 * lists. System folders (`.mirabase/` of Tasks) come last and start folded.
 */
export function FilesTable({ board, selection, onSelect, onOpen, picked, onPick, onDeleteKey, filter, onFilter, failed, folder, onUploadInto, pickBar }: {
  readonly board: Board
  readonly selection: Selection | undefined
  readonly onSelect: (selection: Selection) => void
  /** Reads a file's contents (double click, or Enter on the selected row). Not given where the console cannot read them. */
  readonly onOpen?: ((entry: Entry) => void) | undefined
  /** 多选（勾选框）：键是路径，文件和目录都能选。不给就没有勾选框（概览页）。 */
  readonly picked?: ReadonlySet<string> | undefined
  readonly onPick?: ((next: ReadonlySet<string>) => void) | undefined
  /** 有勾选时按 Delete 或 Backspace：打开“移到废纸篓”的确认。 */
  readonly onDeleteKey?: (() => void) | undefined
  /** 筛选条件由页面持有时传进来（文件库页要读地址栏里的 `?state=`）；不传就自己管。 */
  readonly filter?: FileFilter | undefined
  readonly onFilter?: ((filter: FileFilter) => void) | undefined
  /**
   * The Space's failed count from the processing summary: used for the Failed chip only while the list is not fully
   * loaded (shown as "n+"), since it also counts links and conversations.
   */
  readonly failed?: Tally | undefined
  /** The folder uploads go to (local edition): its row is outlined. Hosted has no such folder. */
  readonly folder?: string | undefined
  /** "Upload here" on a folder row (local edition, where the console can write files). */
  readonly onUploadInto?: ((folder: string) => void) | undefined
  readonly pickBar?: PickBar | undefined
}) {
  const { t, language } = useI18n()
  const { snapshot } = board
  const anchor = useRef<string | undefined>(undefined)
  const [ownFilter, setOwnFilter] = useState<FileFilter>({ query: "", state: undefined })
  const current = filter ?? ownFilter
  const setFilter = onFilter ?? setOwnFilter
  const { query, state } = current
  const [types, setTypes] = useState<ReadonlySet<Modality>>(new Set())
  const [sort, setSort] = useState<Sort>({ key: "path", desc: false })
  // Folders whose folding the user flipped: a system folder starts folded, every other one open.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set())

  const complete = snapshot.more.entries === undefined
  const needle = query.trim()
  const spaceId = board.space?.id
  // 列表没加载完、又要找东西时问服务端：在已加载的里面找，找不到的不一定不存在。
  const serverMode = !complete && spaceId !== undefined && (needle !== "" || state !== undefined)
  const finder = useFinder<Entry>(
    serverMode ? (cursor) => board.api.findEntries(spaceId, { ...(needle === "" ? {} : { q: needle }), ...(state === undefined ? {} : { state }) }, cursor) : undefined,
    `${spaceId ?? ""}|${needle}|${state ?? ""}`,
  )
  const loaded = useMemo(() => fileRows(snapshot.entries), [snapshot.entries])
  const found = useMemo(() => (finder === undefined ? undefined : fileRows(finder.items)), [finder])
  const files = found ?? loaded
  const listComplete = finder === undefined ? complete : !finder.hasMore

  const lower = needle.toLowerCase()
  // 类型的计数跟着搜索和状态筛选走：只看失败的时候，“文档 430”说的不是眼前这张表。
  const matching = useMemo(() => files.filter((file) => (state === undefined || file.state === state)
    && (lower === "" || file.path.toLowerCase().includes(lower))), [files, state, lower])
  const present = useMemo(() => MODALITIES.flatMap((modality) => {
    const count = matching.filter((file) => file.modality === modality).length
    return count === 0 ? [] : [[modality, count] as const]
  }), [matching])
  const shown = matching.filter((file) => types.size === 0 || types.has(file.modality))
  const total = shown.reduce((sum, file) => sum + file.size, 0)

  // 目录树模式：只留下面有命中文件的目录，并算出每个目录下有几个、多大。
  const folders = useMemo(() => {
    const stats = new Map<string, { count: number; size: number; failed: number }>()
    for (const file of shown) {
      const parts = file.path.split("/").slice(1, -1)
      for (let depth = 1; depth <= parts.length; depth += 1) {
        const path = `/${parts.slice(0, depth).join("/")}`
        const stat = stats.get(path) ?? { count: 0, size: 0, failed: 0 }
        stat.count += 1
        stat.size += file.size
        if (file.state === "failed") stat.failed += 1
        stats.set(path, stat)
      }
    }
    return stats
  }, [shown])
  // 目录行从文件路径推出来：只列下面有已加载文件的目录。不筛选时另列目录树里的空目录（刚建的文件夹也在里面）。
  const unfiltered = finder === undefined && needle === "" && state === undefined && types.size === 0
  const folderRows = useMemo((): readonly FolderRow[] => {
    const paths = new Set(folders.keys())
    if (unfiltered) for (const item of snapshot.tree) if (item.kind === "dir") paths.add(item.path)
    return [...paths].map((path) => ({ path, name: path.slice(path.lastIndexOf("/") + 1) }))
  }, [folders, unfiltered, snapshot.tree])
  // A system folder starts folded while nothing is filtered (a search lists what it finds inside it).
  const isFolded = (path: string): boolean => flipped.has(path) !== (unfiltered && isSystemFolder(path))
  const foldedPaths = folderRows.filter((row) => isFolded(row.path)).map((row) => row.path)
  const hidden = (path: string): boolean => foldedPaths.some((folded) => path.startsWith(`${folded}/`))

  const flat = sort.key !== "path"
  const ordered: readonly (FileRow | FolderRow)[] = flat
    ? [...shown].sort((a, b) => {
      const value = (row: FileRow): number => (sort.key === "size" ? row.size : Date.parse(row.modified))
      return (value(a) - value(b)) * (sort.desc ? -1 : 1) || a.path.localeCompare(b.path)
    })
    : [...folderRows, ...shown].sort(treeOrder).filter((row) => !hidden(row.path))

  const toggleType = (modality: Modality) => {
    const next = new Set(types)
    if (!next.delete(modality)) next.add(modality)
    setTypes(next)
  }
  // 勾选：界面上从上到下的顺序决定 Shift 连选的范围。键是路径，目录在末尾多一个 `/`：搜索结果里的行看板不一定读到过，
  // 删除时只凭键就要分得清是文件还是目录。勾了的目录下面的行跟着勾上，不能单独取消。
  const keys = ordered.map((row) => ("id" in row ? row.path : folderKey(row.path)))
  const pick = (key: string, range: boolean) => {
    if (picked === undefined || onPick === undefined || pickedParent(picked, key) !== undefined) return
    onPick(prunePicked(toggleSelection(picked, keys, key, anchor.current, range)))
    anchor.current = key
  }
  const shownKeys = shown.map((file) => file.path)
  const allPicked = picked !== undefined && shownKeys.length > 0 && shownKeys.every((key) => picked.has(key) || pickedParent(picked, key) !== undefined)
  const somePicked = picked !== undefined && !allPicked && picked.size > 0
  const pickBox = (key: string, label: string) => {
    if (picked === undefined) return null
    const parent = pickedParent(picked, key)
    return (
      <td className="col-pick" onClick={(event) => { event.stopPropagation() }}>
        {/* 包一层 label：触屏上点中勾选框四周 44px 也算（shell/touch.css）；原生勾选框自己画不了扩大的点按区。 */}
        <label className="pick-hit">
          <input
            type="checkbox" checked={parent !== undefined || picked.has(key)} disabled={parent !== undefined} aria-label={label}
            onClick={(event) => { event.stopPropagation(); pick(key, event.shiftKey) }}
            onChange={() => undefined}
            onKeyDown={(event) => {
              // 键盘上 Shift+空格连选（点击时浏览器不带 Shift）。
              if (event.key === " " && event.shiftKey) { event.preventDefault(); event.stopPropagation(); pick(key, true) }
              else if (event.key === " " || event.key === "Enter") event.stopPropagation()
            }}
          />
        </label>
      </td>
    )
  }
  const toggleFolder = (path: string) => {
    const next = new Set(flipped)
    if (!next.delete(path)) next.add(path)
    setFlipped(next)
  }
  const headerText = (label: MessageKey) => t(label)
  const header = (label: MessageKey, key?: SortKey, className?: string) => {
    if (key === undefined) return <th className={className}>{t(label)}</th>
    const active = sort.key === key
    return (
      <th className={className} aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}>
        <button
          type="button" className="th-sort"
          onClick={() => { setSort(key === "path" ? { key, desc: false } : { key, desc: active ? !sort.desc : true }) }}
        >
          {t(label)}<span aria-hidden="true">{active && key !== "path" ? (sort.desc ? "↓" : "↑") : ""}</span>
        </button>
      </th>
    )
  }
  // Each state's count: the table's files after the search, so a chip's number is what choosing it lists. Failed
  // falls back to the processing summary (as "n+") only while the list is not all loaded.
  const stateCounts = useMemo(() => {
    const counts = new Map<KnowledgeState, number>()
    for (const file of files) if (lower === "" || file.path.toLowerCase().includes(lower)) counts.set(file.state, (counts.get(file.state) ?? 0) + 1)
    return counts
  }, [files, lower])
  const chipCount = (item: KnowledgeState): Tally => {
    const own = stateCounts.get(item) ?? 0
    if (item !== "failed" || listComplete || failed === undefined || lower !== "") return tallyOf(own, listComplete)
    return tallyOf(Math.max(own, failed.n), false)
  }

  const clearFilters = () => {
    setTypes(new Set())
    setFilter({ query: "", state: undefined })
  }
  const nothing = ordered.length === 0 && !(finder?.loading ?? false)
  const filesPicked = picked === undefined ? undefined : pickedCounts(picked, files.map((file) => file.path))
  const pickedText = filesPicked === undefined ? "" : filesPicked.folders > 0
    ? t("pick.foldersFiles", { folders: filesPicked.folders, n: tallyText(tallyOf(filesPicked.files, listComplete), language) })
    : t("pick.files", { n: filesPicked.files })
  const selecting = picked !== undefined && picked.size > 0 && pickBar !== undefined

  return (
    <div className="files-view">
      <div className="toolbar files-toolbar">
        <SearchBox value={query} onChange={(value) => { setFilter({ ...current, query: value }) }} label={t("search.files")} />
        <div className="state-chips" role="group" aria-label={t("filter.state")}>
          {STATES.map((item) => {
            const count = chipCount(item)
            if (count.n === 0 && state !== item) return null
            return (
              <button
                key={item} type="button" className={item === "failed" ? "chip-toggle chip-failed" : "chip-toggle"} aria-pressed={state === item}
                onClick={() => { setFilter({ ...current, state: state === item ? undefined : item }) }}
              >
                {t(FILE_STATE_LABEL[fileStateOf({ entry: item })])}<span>{tallyText(count, language)}</span>
              </button>
            )
          })}
        </div>
        <div className="chips" role="group" aria-label={t("filter.type")}>
          {present.map(([modality, count]) => (
            <button key={modality} type="button" className="chip-toggle" aria-pressed={types.has(modality)} onClick={() => { toggleType(modality) }}>
              <ModalityIcon modality={modality} />{t(`modality.${modality}`)}<span>{tallyText(tallyOf(count, listComplete), language)}</span>
            </button>
          ))}
        </div>
      </div>
      {!listComplete && types.size > 0 && <p className="muted small">{t("filter.typeLoaded")}</p>}
      {nothing && pickBar?.panel}
      {nothing
        ? (
          <StateBlock
            title={needle === "" ? t("files.noMatchFilter") : t("files.noMatch", { q: needle })}
            action={<button type="button" className="button button-quiet" onClick={clearFilters}>{t("common.clearFilters")}</button>}
          />
        )
        : (
          <div
            className="table-wrap table-cards files-table"
            onKeyDown={(event) => {
              if ((event.key === "Delete" || event.key === "Backspace") && picked !== undefined && picked.size > 0 && !(event.target instanceof HTMLInputElement && event.target.type === "search")) {
                event.preventDefault()
                onDeleteKey?.()
              }
            }}
          >
            <table className="table table-pick">
              <thead>
                <tr className={selecting ? "pick-head-row" : undefined}>
                  {picked !== undefined && (
                    <th className="col-pick">
                      <label className="pick-hit">
                        <input
                          type="checkbox" aria-label={t("pick.all")} checked={allPicked}
                          ref={(input) => { if (input !== null) input.indeterminate = somePicked }}
                          onChange={() => { onPick?.(allPicked ? new Set() : prunePicked(new Set(shownKeys))) }}
                        />
                      </label>
                    </th>
                  )}
                  {selecting
                    ? (
                      <th colSpan={NAME_COLUMNS} className="pick-head">
                        <div className="pick-bar" role="region" aria-label={t("pick.bar")}>
                          <span className="pick-count">{pickedText}</span>
                          <button
                            ref={pickBar.deleteRef} type="button" className="button button-small button-quiet"
                            disabled={pickBar.reason !== undefined} aria-disabled={pickBar.busy || pickBar.confirming ? true : undefined}
                            aria-describedby={pickBar.reason === undefined ? undefined : "pick-perm"}
                            onClick={() => { if (!pickBar.busy && !pickBar.confirming) pickBar.onDelete() }}
                          >
                            {t("delete.toTrash")}
                          </button>
                          <button type="button" className="button button-small button-quiet" onClick={() => { onPick?.(new Set()) }}>{t("pick.clear")}</button>
                          {pickBar.reason !== undefined && <span id="pick-perm" className="muted small">{t(pickBar.reason)}</span>}
                        </div>
                      </th>
                    )
                    : <>{header("common.name", "path", "col-name")}{header("col.kind", undefined, "col-kind")}{header("col.size", "size", "num col-size")}{header("col.state")}{header("col.modified", "modified", "col-time")}</>}
                </tr>
              </thead>
              {pickBar?.panel !== undefined && pickBar.panel !== null && (
                <tbody className="pick-confirm">
                  <tr><td colSpan={NAME_COLUMNS + (picked === undefined ? 0 : 1)}>{pickBar.panel}</td></tr>
                </tbody>
              )}
              <tbody>
                {ordered.map((row) => {
                  if (!("id" in row)) {
                    const depth = row.path.split("/").length - 2
                    const stat = folders.get(row.path)
                    const open = !isFolded(row.path)
                    const count = stat === undefined ? undefined : tallyText(tallyOf(stat.count, listComplete), language)
                    const key = folderKey(row.path)
                    return (
                      <tr
                        key={row.path} data-drop-folder={row.path}
                        className={["row-dir", picked?.has(key) === true || (picked !== undefined && pickedParent(picked, key) !== undefined) ? "is-picked" : "", folder !== undefined && folder !== "/" && folder === row.path ? "is-current" : ""].filter(Boolean).join(" ")}
                      >
                        {pickBox(key, t("pick.folder", { name: row.name }))}
                        <td className="cell-title col-name" data-label={headerText("common.name")} style={{ "--depth": depth } as React.CSSProperties}>
                          <span className="file-cell">
                            <button type="button" className="dir-toggle" aria-expanded={open} title={row.path} onClick={() => { toggleFolder(row.path) }}>
                              <span className="dir-mark" aria-hidden="true">{open ? "−" : "+"}</span><span className="file-name">{row.name}/</span>
                              {count !== undefined && <span className="dir-count" aria-label={t("files.folder", { n: count })}>{count}</span>}
                            </button>
                            {row.name === TASKS_FOLDER_NAME && <span className="dir-note muted small">{t("files.systemFolder")}</span>}
                            {onUploadInto !== undefined && (
                              <button type="button" className="row-action" aria-label={t("files.uploadInto", { folder: row.path })} onClick={() => { onUploadInto(row.path) }}>{t("files.uploadHere")}</button>
                            )}
                          </span>
                        </td>
                        <td className="col-kind" />
                        <td className="small nowrap muted num col-size" data-label={headerText("col.size")}>{stat === undefined ? "" : formatBytes(stat.size, language)}</td>
                        <td className="small nowrap cell-badge">{stat !== undefined && stat.failed > 0 && <span className="dir-failed">{t("files.failedIn", { n: stat.failed })}</span>}</td>
                        <td className="col-time" />
                      </tr>
                    )
                  }
                  const depth = flat ? 0 : row.path.split("/").length - 2
                  return (
                    <tr key={row.path} data-drop-folder={dirOf(row.path)} data-entry-id={row.id} {...rowProps(selection?.kind === "file" && selection.id === row.id, () => { onSelect({ kind: "file", id: row.id, entry: row.entry }) }, picked?.has(row.path) === true || (picked !== undefined && pickedParent(picked, row.path) !== undefined), onOpen === undefined ? undefined : () => { onOpen(row.entry) })}>
                      {pickBox(row.path, t("pick.file", { name: row.name }))}
                      <td className="cell-title col-name" data-label={headerText("common.name")} style={{ "--depth": depth } as React.CSSProperties}>
                        <span className="file-cell" title={row.path}>
                          <ModalityIcon modality={row.modality} /><span className="file-name">{row.name}</span>
                          {flat && <span className="path-dir">{dirOf(row.path)}</span>}
                        </span>
                      </td>
                      <td className="small nowrap muted col-kind" data-label={headerText("col.kind")}>{t(`kind.${row.modality}`)}</td>
                      <td className="small nowrap num col-size" data-label={headerText("col.size")}>{formatBytes(row.size, language)}</td>
                      <td className="small nowrap cell-badge" data-label={headerText("col.state")}><StateMeter state={row.state} /></td>
                      <td className="small nowrap muted col-time" data-label={headerText("col.modified")}><Time value={row.modified} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      {nothing
        ? null
        : finder === undefined
          ? (
            <ListFoot
              text={t(complete ? "files.total" : "files.loaded", { n: shown.length.toLocaleString(localeOf(language)), size: formatBytes(total, language) })}
              board={board} kind="entries"
            />
          )
          : <FinderFoot finder={finder} text={t("files.found", { n: tallyText(tallyOf(shown.length, !finder.hasMore), language) })} />}
    </div>
  )
}

/** The Files table while the Space's first list is read: the same toolbar and columns, skeleton rows in place of files. */
export function FilesTableSkeleton() {
  const { t } = useI18n()
  return (
    <div className="files-view" aria-busy="true">
      <div className="toolbar files-toolbar">
        <SearchBox value="" onChange={() => undefined} label={t("search.files")} disabled />
        {/* The state chips are drawn from the first frame with "–" for the count; the kind chips keep one row. */}
        <div className="state-chips" role="group" aria-label={t("filter.state")}>
          {STATES.map((item) => (
            <button key={item} type="button" className={item === "failed" ? "chip-toggle chip-failed" : "chip-toggle"} aria-pressed={false} disabled>
              {t(FILE_STATE_LABEL[fileStateOf({ entry: item })])}<span>–</span>
            </button>
          ))}
        </div>
        <div className="chips" aria-hidden="true" />
      </div>
      <div className="table-wrap files-table">
        <table className="table table-pick">
          <thead><tr><th className="col-name">{t("common.name")}</th><th className="col-kind">{t("col.kind")}</th><th className="num col-size">{t("col.size")}</th><th>{t("col.state")}</th><th className="col-time">{t("col.modified")}</th></tr></thead>
          <tbody>
            {Array.from({ length: 6 }, (_unused, index) => (
              <tr key={index} aria-hidden="true">
                <td className="col-name"><Skeleton width={`${String(40 + ((index * 23) % 40))}%`} height={14} /></td>
                <td className="col-kind"><Skeleton width={64} height={12} /></td>
                <td className="num col-size"><Skeleton width={48} height={12} /></td>
                <td><Skeleton width={72} height={12} /></td>
                <td className="col-time"><Skeleton width={96} height={12} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="visually-hidden" role="status">{t("common.loading")}</p>
    </div>
  )
}

/**
 * The Files page of a Space with no files and no folders (it may still hold links and conversations, which the Knowledge
 * page lists): the shared get-started state, which says how content gets in on this edition and names the one action. A
 * Member is told whom to ask. A denied read says only that.
 */
export function FilesEmpty({ denied, nonFile, manages = true }: { readonly denied: boolean; readonly nonFile: Tally; readonly manages?: boolean }) {
  const { t, language } = useI18n()
  if (denied) return <p className="muted board-empty">{t("board.denied.short")}</p>
  return (
    <GetStartedEmpty
      title={t("empty.files.title")}
      lead={nonFile.n > 0 ? t("files.nonFileElsewhere", { n: tallyText(nonFile, language) }) : undefined}
      manages={manages} here="files"
    />
  )
}

/**
 * 列表下面一行：写明这是全部还是已加载的部分，没加载完时给“加载更多”。
 *
 * `auto`: the next batch is also read when this line scrolls into view (the memory list). Only a change to "in view"
 * reads: a line that stays in view after a batch arrived (a short list) does not read again by itself, so the list
 * never pages through the whole Space unasked; "Load more" stays for the rest, and after a failed read.
 */
export function ListFoot({ text, note, board, kind, auto = false }: {
  readonly text: string; readonly note?: string | undefined; readonly board: Board; readonly kind: ListKind; readonly auto?: boolean
}) {
  const { t } = useI18n()
  const more = board.snapshot.more[kind] !== undefined
  const busy = board.loadingMore === kind
  const foot = useRef<HTMLDivElement>(null)
  const latest = useRef({ more, idle: board.loadingMore === undefined, failed: board.error !== "", load: () => { board.loadMore(kind) } })
  latest.current = { more, idle: board.loadingMore === undefined, failed: board.error !== "", load: () => { board.loadMore(kind) } }
  useEffect(() => {
    const element = foot.current
    if (!auto || element === null || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver((entries) => {
      const now = latest.current
      if (entries.some((entry) => entry.isIntersecting) && now.more && now.idle && !now.failed) now.load()
    }, { rootMargin: "0px 0px 200px 0px" })
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [auto])
  return (
    <div className="view-foot" ref={foot}>
      <span>{text}</span>
      {note !== undefined && <span className="muted">{note}</span>}
      {more && (
        <>
          <span className="muted">{t("list.batch", { n: batchSize(kind) })}</span>
          <button type="button" className="button button-small button-quiet" disabled={board.loadingMore !== undefined} aria-busy={busy} onClick={() => { board.loadMore(kind) }}>
            {t("common.more")}
          </button>
        </>
      )}
    </div>
  )
}

/** 服务端搜索结果下面一行：找到几个（还有下一页时写成“100+”），能接着往下翻。 */
export function FinderFoot<T>({ finder, text }: { readonly finder: Finder<T>; readonly text: string }) {
  const { t } = useI18n()
  return (
    <div className="view-foot" role="status" aria-live="polite">
      {finder.loading && finder.items.length === 0 ? <span>{t("search.server")}</span> : <span>{text}</span>}
      {finder.error !== "" && <span className="note-error">{finder.error}</span>}
      {finder.hasMore && (
        <button type="button" className="button button-small button-quiet" disabled={finder.loading} aria-busy={finder.loading} onClick={finder.loadMore}>
          {t("common.more")}
        </button>
      )}
    </div>
  )
}

// ---- 资料类型的像素图标与解析概要（文件库、详情卡共用）----

const ICONS: Readonly<Record<Modality, readonly string[]>> = {
  text: ["#######..", "#.....##.", "#.###..##", "#.......#", "#.#####.#", "#.......#", "#.#####.#", "#.......#", "#########"],
  pdf: ["#######..", "#.....##.", "#......##", "#.......#", "#########", "#########", "#.......#", "#.......#", "#########"],
  slides: ["#########", "#.......#", "#.####..#", "#.......#", "#.##....#", "#########", "....#....", "...###...", "........."],
  image: ["#########", "#.....#.#", "#.......#", "#...#...#", "#..###..#", "#.#####.#", "#########", "#########", "........."],
  audio: [".........", "....#....", "..#.#.#..", "..#.#.#..", "#.#.#.#.#", "..#.#.#..", "..#.#.#..", "....#....", "........."],
  video: ["#########", "#.......#", "#..#....#", "#..##...#", "#..###..#", "#..##...#", "#..#....#", "#.......#", "#########"],
  table: ["#########", "#########", "#..#..#.#", "#########", "#..#..#.#", "#########", "#..#..#.#", "#########", "........."],
  database: [".#######.", "#########", ".........", ".#######.", "#########", ".........", ".#######.", "#########", "........."],
  web: [".#######.", "#...#...#", "#...#...#", "#...#...#", "#########", "#...#...#", "#...#...#", "#...#...#", ".#######."],
  chat: ["#########", "#.......#", "#.#.#.#.#", "#.......#", "#########", "..##.....", "..#......", ".........", "........."],
}

/** 每种资料一个 9×9 的像素图标，一格画成两个像素。 */
export function ModalityIcon({ modality }: { readonly modality: Modality }) {
  return (
    <svg className="micon" width={18} height={18} viewBox="0 0 9 9" shapeRendering="crispEdges" aria-hidden="true">
      {ICONS[modality].flatMap((row, y) => [...row].map((cell, x) => (cell === "#" ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} /> : null)))}
    </svg>
  )
}

/** 解析出了什么，按这类资料最要紧的两三项说：录音说时长和说话人，表格说表、行、列，其余说段数和字数。 */
export function parsedSummary(parsed: Parsed | undefined, modality: Modality, t: Translate, language: Language): string {
  if (parsed === undefined) return ""
  const n = (value: number): string => value.toLocaleString(localeOf(language))
  const parts: string[] = []
  if (parsed.duration_ms !== undefined) parts.push(t("parsed.minutes", { n: n(Math.max(1, Math.round(parsed.duration_ms / 60000))) }))
  if (parsed.speakers !== undefined) parts.push(t("parsed.speakers", { n: n(parsed.speakers) }))
  if (parsed.sheets !== undefined) {
    parts.push(t("parsed.sheets", { n: n(parsed.sheets) }), t("parsed.rows", { n: n(parsed.rows ?? 0) }), t("parsed.columns", { n: n(parsed.columns ?? 0) }))
  }
  if (parts.length === 0 || modality === "audio" || modality === "video") parts.push(t("parsed.passages", { n: n(parsed.passages) }))
  if (parts.length === 1) parts.push(t("parsed.characters", { n: n(parsed.characters) }))
  return parts.slice(0, 3).join(" · ")
}

// ---- 记忆：一排状态、一个搜索框，图谱或列表 ----

/** Rows the memory list shows at first, and adds on each "Show more". */
const MEMORY_ROWS = 50

/**
 * The memory list: newest change first, 50 rows at a time. Below 640px each row stacks (`styles.css`): the text, then
 * kind · state · updated on a muted line.
 */
function MemoryTable({ memories, entries, selection, onSelect }: {
  readonly memories: readonly Memory[]
  readonly entries: readonly Entry[]
  readonly selection: Selection | undefined
  readonly onSelect: (selection: Selection) => void
}) {
  const { t, language } = useI18n()
  const [limit, setLimit] = useState(MEMORY_ROWS)
  const nameOf = useMemo(() => new Map(entries.map((entry) => [entry.id, entry.file?.path.slice(entry.file.path.lastIndexOf("/") + 1) ?? entry.title])), [entries])
  const sorted = useMemo(() => [...memories].sort((a, b) => b.updated_at.localeCompare(a.updated_at)), [memories])
  const shown = sorted.slice(0, limit)
  // A memory's sources: the first one loaded, "+n" for the rest; "n sources" when none of them is loaded.
  // Only the name is cut with an ellipsis: the "+n" always shows.
  const sourcesCell = (memory: Memory): ReactNode => {
    const ids = sourceIds(memory)
    if (ids.length === 0) return null
    const name = ids.map((id) => nameOf.get(id)).find((item) => item !== undefined)
    if (name === undefined) return <span className="src-cell"><span className="src-name">{t("memory.sources.count", { n: ids.length })}</span></span>
    return (
      <span className="src-cell">
        <span className="src-name">{name}</span>
        {ids.length > 1 && <span className="src-more">+{ids.length - 1}</span>}
      </span>
    )
  }
  // The cell is cut to one line: its title lists every loaded source name in full.
  const sourcesTitle = (memory: Memory): string | undefined => {
    const names = sourceIds(memory).map((id) => nameOf.get(id)).filter((item) => item !== undefined)
    return names.length === 0 ? undefined : names.join(", ")
  }
  return (
    <>
      <div className="table-wrap memory-table-wrap">
        <table className="table table-pick memory-table">
          <thead><tr><th className="col-memory">{t("col.memory")}</th><th>{t("col.kind")}</th><th>{t("col.state")}</th><th className="col-sources">{t("col.sources")}</th><th aria-sort="descending">{t("col.updated")}</th></tr></thead>
          <tbody>
            {shown.map((memory) => (
              <tr key={memory.id} {...rowProps(selection?.kind === "memory" && selection.id === memory.id, () => { onSelect({ kind: "memory", id: memory.id, memory }) })}>
                <td className="prose col-memory">{memory.text}</td>
                <td className="small nowrap memory-kind">{kindLabel(memory.kind, language)}</td>
                <td className="small nowrap memory-state"><StatusChip state={lifeStateOf(memory)} /></td>
                <td className="small memory-sources" title={sourcesTitle(memory)}>{sourcesCell(memory)}</td>
                <td className="small nowrap muted memory-updated"><Time value={memory.updated_at} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > limit && (
        <div className="view-foot">
          <button type="button" className="button button-small button-quiet" onClick={() => { setLimit((current) => current + MEMORY_ROWS) }}>{t("common.showMore")}</button>
        </div>
      )}
    </>
  )
}

/**
 * The state filter of the memory list and graph: one chip per state of `lifeStateOf` (the Lifecycle tab's names and
 * counts), then every state. All seven are always drawn; a state with no memories is disabled. `closed` is the address's
 * word for the `superseded` state.
 */
type MemoryFilter = "in_effect" | "candidate" | "dormant" | "replaced" | "closed" | "rejected" | "all"
const MEMORY_FILTERS: readonly (readonly [MemoryFilter, LifeState | undefined])[] = [
  ["in_effect", "in_effect"], ["candidate", "candidate"], ["dormant", "dormant"], ["replaced", "replaced"], ["closed", "superseded"], ["rejected", "rejected"], ["all", undefined],
]

function inFilter(filter: MemoryFilter, memory: Memory): boolean {
  const state = MEMORY_FILTERS.find(([id]) => id === filter)?.[1]
  return state === undefined || lifeStateOf(memory) === state
}

/**
 * The filter in the address: `?status=` (the Overview's "to review" links to `?status=candidate`); the older
 * `?filter=live|candidate|all` is still read. Anything else is the default, memories in effect.
 */
export function memoryFilterFromLocation(): MemoryFilter {
  const status = readParam("status")
  if (MEMORY_FILTERS.some(([id]) => id === status)) return status as MemoryFilter
  const legacy = readParam("filter")
  return legacy === "candidate" || legacy === "all" ? legacy : "in_effect"
}

type MemoryView = "graph" | "list"

/** Above this many memories the page opens on the list: a graph of hundreds of nodes is a picture, not a way to read them. */
const LIST_FROM = 150

/** Where the last view chosen for a Space is kept for this tab (per signed-in account, `spaceStoreOwner`). */
function memoryViewKey(spaceId: string): string {
  return `mirabase.memoryView:${spaceStoreOwner()}:${spaceId}`
}

function storedMemoryView(spaceId: string | undefined): MemoryView | undefined {
  if (spaceId === undefined || typeof sessionStorage === "undefined") return undefined
  try {
    const value = sessionStorage.getItem(memoryViewKey(spaceId))
    return value === "graph" || value === "list" ? value : undefined
  } catch {
    return undefined
  }
}

function storeMemoryView(spaceId: string | undefined, view: MemoryView): void {
  if (spaceId === undefined || typeof sessionStorage === "undefined") return
  try {
    sessionStorage.setItem(memoryViewKey(spaceId), view)
  } catch {
    // Storage refused (private mode, quota): the choice lasts for this page only.
  }
}

/** Whether a memory matches a local search (lower-cased `needle`): its text, as the server search matches. */
function memoryMatches(memory: Memory, needle: string): boolean {
  return memory.text.toLowerCase().includes(needle)
}

/**
 * The Memory list's foot. All loaded: how many the state chips, the kind filter and the search leave of all of them
 * ("Showing n of total" under a search). Not all loaded: how many are loaded (a search then asks the server and has
 * the finder's own foot).
 */
function memoryFootText(t: Translate, language: Language, complete: boolean, searching: boolean, shown: number, loaded: number): string {
  const total = loaded.toLocaleString(localeOf(language))
  if (!complete) return t("memories.loaded", { n: total })
  // Nothing narrowed: the plain count. A search says what it left; the state chips and the kind filter say "n of total".
  if (shown === loaded) return t("memories.total", { n: total })
  return t(searching ? "memories.matching" : "memories.shown", { n: shown.toLocaleString(localeOf(language)), total })
}

/**
 * The memories of a Space, with a row of state chips, a kind filter and a search box above them, drawn from the first
 * frame (counts "–" while loading), and a switch between the graph and the list.
 *
 * 记忆一次加载 100 条（`MEMORY_PAGES`），列表滚到底时再读下一页。没加载完时：每种状态的条数写成“下限+”，搜索问服务端
 * （`GET /v2/memories?q=`），图和表只画搜到的那些；种类筛选只作用于已加载的。
 */
export function MemoryGraph({ board, selection, onSelect, loading = false }: {
  readonly board: Board
  readonly selection: Selection | undefined
  readonly onSelect: (selection: Selection | undefined) => void
  readonly loading?: boolean
}) {
  const { t, language } = useI18n()
  const { snapshot } = board
  // The filter, the search and the view live in the address, so going into a record and coming back keeps them.
  const [filter, setFilterState] = useState<MemoryFilter>(memoryFilterFromLocation)
  const [query, setQueryState] = useState(() => readParam("q") ?? "")
  const [kind, setKind] = useState("")
  const [chosenView, setChosenView] = useState<MemoryView | undefined>(() => { const asked = readParam("view"); return asked === "graph" || asked === "list" ? asked : undefined })
  const setFilter = (next: MemoryFilter) => { setFilterState(next); writeParam("filter", undefined); writeParam("status", next === "in_effect" ? undefined : next) }
  const setQuery = (next: string) => { setQueryState(next); writeParam("q", next === "" ? undefined : next) }
  const complete = snapshot.more.memories === undefined
  const spaceId = board.space?.id
  const setView = (next: MemoryView) => { setChosenView(next); writeParam("view", next); storeMemoryView(spaceId, next) }
  // The default view is decided once per Space, on its first frame, and never flips when the memories arrive
  //: the view last chosen for the Space in this tab, else the list while loading (with its skeleton rows),
  // else the list above LIST_FROM memories or when there are more than the first page holds, and the graph below.
  const [defaultView, setDefaultView] = useState(() => ({
    space: spaceId, view: storedMemoryView(spaceId) ?? (loading || !complete || snapshot.memories.length > LIST_FROM ? "list" : "graph") as MemoryView,
  }))
  if (defaultView.space !== spaceId) {
    setDefaultView({ space: spaceId, view: storedMemoryView(spaceId) ?? (loading || !complete || snapshot.memories.length > LIST_FROM ? "list" : "graph") })
  }
  const trimmed = query.trim()
  const finder = useFinder<Memory>(
    !complete && spaceId !== undefined && trimmed !== "" ? (cursor) => board.api.findMemories(spaceId, trimmed, cursor) : undefined,
    `${spaceId ?? ""}|${trimmed}`,
  )
  const needle = trimmed.toLowerCase()
  // With everything loaded the search runs here, on the memory text, and narrows what the chips count, the graph draws
  // and the list shows, as the server search does when not everything is loaded. The kind filter narrows the same way.
  const source = useMemo((): Snapshot => {
    const found = finder !== undefined ? finder.items : needle === "" ? snapshot.memories : snapshot.memories.filter((memory) => memoryMatches(memory, needle))
    const memories = kind === "" ? found : found.filter((memory) => memory.kind === kind)
    return memories === snapshot.memories ? snapshot : { ...snapshot, memories }
  }, [snapshot, finder, needle, kind])
  const kinds = useMemo(() => [...new Set(snapshot.memories.map((memory) => memory.kind))].sort(), [snapshot.memories])
  const shown = useCallback((memory: Memory) => inFilter(filter, memory), [filter])
  const graph = useMemo(() => buildMemoryGraph(source, shown), [source, shown])
  const matches = useMemo(() => (needle === ""
    ? undefined
    : new Set(graph.nodes.filter((node) => node.kind === "memory").map((node) => node.id))), [graph, needle])
  const listed = useMemo(() => source.memories.filter(shown), [source, shown])
  const listComplete = finder === undefined ? complete : !finder.hasMore
  const counts = useMemo(() => {
    const tally = new Map<MemoryFilter, number>()
    for (const [id] of MEMORY_FILTERS) tally.set(id, source.memories.filter((memory) => inFilter(id, memory)).length)
    return tally
  }, [source])
  const view: MemoryView = chosenView ?? defaultView.view
  const searching = finder?.loading === true && finder.items.length === 0
  // Why nothing is listed: a search that found nothing, or a state with no memories in it.
  const none = loading || searching || listed.length > 0 ? undefined
    : needle !== "" || kind !== ""
      ? (
        <StateBlock
          title={needle !== "" ? t("memory.search.none", { q: trimmed }) : t("memory.filter.none")}
          action={<button type="button" className="button button-small button-quiet" onClick={() => { setQuery(""); setKind("") }}>{t(needle !== "" ? "common.clearSearch" : "common.clearFilters")}</button>}
        />
      )
      : (
        <StateBlock
          title={t("memory.filter.none")}
          action={filter === "in_effect" ? undefined : <button type="button" className="button button-small button-quiet" onClick={() => { setFilter("in_effect") }}>{t("memory.filter.showInEffect")}</button>}
        />
      )
  return (
    <>
      <div className="memory-graph">
        <div className="toolbar memory-graph-filters">
          <div className="segments memory-states" role="radiogroup" aria-label={t("memory.filter.label")}>
            {MEMORY_FILTERS.map(([id, state]) => {
              const count = counts.get(id) ?? 0
              // All seven chips are drawn from the first frame ("–" while loading), so the row never reflows;
              // once counted, a state with no memories is disabled rather than removed. The chips add up to All states.
              const empty = !loading && !searching && count === 0 && filter !== id
              return (
                <button
                  key={id} type="button" role="radio" aria-checked={filter === id} title={t(state === undefined ? "status.all.hint" : LIFE_HINT[state])}
                  disabled={empty}
                  onClick={() => { setFilter(id) }}
                >
                  {t(state === undefined ? "status.all" : LIFE_LABEL[state])}<span className="segments-count">{loading ? "–" : tallyText(tallyOf(count, listComplete), language)}</span>
                </button>
              )
            })}
          </div>
        </div>
        {/* The view switch, the kind filter and the search share one row under the chips, at every width. */}
        <div className="toolbar memory-view-row">
          <div className="tabs memory-view-tabs" role="tablist" aria-label={t("memory.view.label")}>
            {(["graph", "list"] as const).map((item) => (
              <button key={item} type="button" role="tab" aria-selected={view === item} onClick={() => { setView(item) }}>{t(`memory.view.${item}`)}</button>
            ))}
          </div>
          <div className="toolbar-end">
            <select className="memory-kind-filter" aria-label={t("memory.kind.label")} value={kind} disabled={loading} onChange={(event) => { setKind(event.target.value) }}>
              <option value="">{t("memory.kind.all")}</option>
              {kinds.map((item) => <option key={item} value={item}>{kindLabel(item, language)}</option>)}
            </select>
            <SearchBox value={query} onChange={setQuery} label={t("search.memories")} />
          </div>
        </div>
        {view === "graph" && (
          <>
            <GraphView
              graph={graph} loading={loading || searching} empty={none}
              matches={finder === undefined ? matches : undefined}
              selected={selection === undefined ? undefined : `${selection.kind}:${selection.id}`}
              viewKey="memory" scanKey={`memory:${spaceId ?? ""}`} onClear={() => { onSelect(undefined) }}
              onSelect={(node) => {
                if (node.entryId !== undefined) onSelect({ kind: "file", id: node.entryId })
                const memory = node.memoryId === undefined ? undefined : source.memories.find((item) => item.id === node.memoryId)
                if (node.memoryId !== undefined) onSelect({ kind: "memory", id: node.memoryId, ...(memory === undefined ? {} : { memory }) })
              }}
            />
            <GraphLegend graph={graph} />
          </>
        )}
      </div>
      {view === "list" && (loading || searching
        ? <div className="table-wrap memory-table-wrap" aria-busy="true"><PagePendingRows /></div>
        : none ?? <MemoryTable memories={listed} entries={snapshot.entries} selection={selection} onSelect={onSelect} />)}
      {/* No totals footer under a no-match state, unless more of the list can still be loaded. */}
      {loading
        ? <div className="view-foot"><span>–</span></div>
        : none !== undefined && (finder !== undefined || complete)
          ? null
          : finder === undefined
          ? <ListFoot text={memoryFootText(t, language, complete, needle !== "", listed.length, snapshot.memories.length)} board={board} kind="memories" auto={view === "list"} />
          : <FinderFoot finder={finder} text={t("memories.found", { n: tallyText(finder.found, language) })} />}
    </>
  )
}

/** Skeleton rows in the place of the memory list while it is read. */
function PagePendingRows() {
  return (
    <div className="memory-table-pending" aria-hidden="true">
      {Array.from({ length: 6 }, (_unused, index) => <span key={index} className="skeleton" />)}
    </div>
  )
}

/**
 * A Space with no memories. With files but no memories yet: what is the case (memories are being extracted from N
 * files, when some are readable), and the Files page as the next step. With no content at all: the shared get-started
 * state, which says how content gets in on this edition and names the one action; a Member is told whom to ask.
 */
function MemoryEmpty({ hasFiles, extracting, manages }: { readonly hasFiles: boolean; readonly extracting: number | undefined; readonly manages: boolean }) {
  const { t } = useI18n()
  if (hasFiles) {
    return (
      <StateBlock title={t("empty.memory.title")} action={<NextLink href="/files">{t("memory.empty.openFiles")}</NextLink>}>
        {extracting === undefined ? t("memory.empty.files") : t("memories.extracting", { n: extracting })}
      </StateBlock>
    )
  }
  return <GetStartedEmpty title={t("empty.memory.title")} lead={t("empty.memory.body")} manages={manages} />
}

/**
 * The board's read failed and left nothing to show for this lens: no files (Files) or no memories (Memory). A failure
 * of "Load more" keeps what was read, so it stays a note above the list instead.
 */
export function boardReadFailed(board: Pick<Board, "error" | "loading" | "snapshot">, lens: DataLens): boolean {
  if (board.error === "" || board.loading) return false
  return lens === "files" ? !hasFiles(board.snapshot) : board.snapshot.memories.length === 0
}

/** 三种看法各自的主体：概览页的三个标签和三个单独的页面都用它。 */
export function LensBody({ lens, board, selection, onSelect, manages = true }: {
  readonly lens: DataLens
  /** A Member cannot connect a tool or add content: the empty state tells them whom to ask. */
  readonly manages?: boolean
  readonly board: Board
  readonly selection: Selection | undefined
  readonly onSelect: (selection: Selection | undefined) => void
}) {
  const { t } = useI18n()
  const { snapshot } = board
  // A failed read is not an empty Space: the error with Retry, in place of the empty state.
  if (boardReadFailed(board, lens)) return <ErrorState error={board.error} onRetry={board.reload} />
  // An account without a Space is drawn by `SpaceNotice`: an empty Space beside it would invite an upload that has nowhere to go.
  if (!board.loading && board.space === undefined && snapshot.entries.length === 0 && snapshot.memories.length === 0) return null
  if (lens === "memory") {
    // The chips, the search box and the graph frame are drawn from the first frame; only the numbers wait.
    if (board.denied) return <p className="muted board-empty">{t("board.denied.short")}</p>
    if (!board.loading && snapshot.memories.length === 0 && snapshot.more.memories === undefined) return <MemoryEmpty hasFiles={snapshot.entries.length > 0} extracting={extractingFiles(snapshot.entries, 0)} manages={manages} />
    return <MemoryGraph board={board} selection={selection} onSelect={onSelect} loading={board.loading} />
  }
  if (board.loading) return <FilesTableSkeleton />
  if (board.denied || !hasFiles(snapshot)) return <FilesEmpty denied={board.denied} nonFile={tallyOf(nonFileCount(snapshot.entries), snapshot.more.entries === undefined)} manages={manages} />
  return <FilesTable board={board} selection={selection} onSelect={onSelect} />
}

// ---- 删除：选中的文件和目录移到废纸篓，带撤销 ----

type PendingDelete =
  | { readonly kind: "paths"; readonly plan: DeletePlan; readonly atLeast: boolean; readonly system: boolean; readonly trigger: HTMLElement | null }
  | { readonly kind: "entry"; readonly entry: Entry; readonly trigger: HTMLElement | null }

/**
 * 删除的整个流程：算出会动到几个文件 → 两步确认 → 发请求（大目录成任务，轮询它，显示进度）→ 播报结果，带撤销。
 * 撤销按批次恢复，回到原路径。
 */
function useDeleteFlow(api: Api, board: Board, onDone: () => void, notify: (notice: Notice) => void) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const [pending, setPending] = useState<PendingDelete | undefined>(undefined)
  const [counting, setCounting] = useState(false)
  const [running, setRunning] = useState<Progress | undefined>(undefined)
  const spaceId = board.space?.id

  const undoer = (undo: UndoToken) => async () => {
    if (spaceId === undefined) return
    await runUndo(api, spaceId, undo)
    board.reload()
  }

  /** 看板的目录树还没读完时，选中的目录要把下面数清楚再问。 */
  const ask = async (targets: readonly DeleteTarget[], trigger: HTMLElement | null) => {
    if (spaceId === undefined || targets.length === 0) return
    let tree: readonly Pick<TreeItem, "path" | "kind">[] = board.snapshot.tree
    let atLeast = false
    const folders = targets.filter((target) => target.kind === "dir")
    if (board.snapshot.more.tree !== undefined && folders.length > 0) {
      setCounting(true)
      try {
        const parts = await Promise.all(folders.map((folder) => api.subtree(spaceId, folder.path)))
        tree = parts.flatMap((part) => part.items)
        atLeast = parts.some((part) => part.truncated)
      } catch (caught) {
        notify({ text: errorText(caught), tone: "error" })
        return
      } finally {
        setCounting(false)
      }
    }
    // Task records among what goes: a ticked system file, or a ticked folder with one inside (such as `/team/`).
    const known = [...tree.map((item) => item.path), ...board.snapshot.entries.flatMap((entry) => (entry.file === null ? [] : [entry.file.path]))]
    const system = targets.some((target) => isSystemPath(target.path))
      || folders.some((folder) => known.some((path) => path.startsWith(`${folder.path}/`) && isSystemPath(path)))
    setPending({ kind: "paths", plan: planDelete(targets, tree), atLeast, system, trigger })
  }

  const confirm = async () => {
    if (pending === undefined || spaceId === undefined) return
    const current = pending
    setPending(undefined)
    if (current.kind === "entry") {
      try {
        await api.trashEntry(current.entry.id)
        onDone()
        notify({ text: t("delete.done", { n: 1 }), undo: undoer({ batches: [], entries: [current.entry.id], files: 1 }) })
      } catch (caught) {
        notify({ text: errorText(caught), tone: "error" })
      }
      return
    }
    setRunning({ done: 0, total: current.plan.nodes })
    try {
      const undo = await runDelete(api, spaceId, current.plan, { onProgress: setRunning })
      onDone()
      notify({ text: t("delete.done", { n: undo.files }), undo: undoer(undo) })
    } catch (caught) {
      if (caught instanceof PartialDeletion) {
        onDone()
        notify({ text: t("delete.partial", { error: errorText(caught.cause) }), tone: "error", undo: undoer(caught.undo) })
      } else {
        notify({ text: errorText(caught), tone: "error" })
      }
    } finally {
      setRunning(undefined)
    }
  }

  let panel: ReactNode = null
  if (counting) panel = <p className="muted small" role="status">{t("delete.counting")}</p>
  if (running !== undefined) panel = <ProgressNote label={t("delete.running", { done: running.done, total: running.total })} done={running.done} total={running.total} />
  if (pending !== undefined) {
    const files = pending.kind === "entry" ? 1 : pending.plan.files
    // Only empty folders: they are removed directly, so nothing is promised back from the trash.
    const onlyFolders = pending.kind === "paths" && files === 0
    const system = pending.kind === "entry" ? isSystemPath(pending.entry.file?.path ?? "") : pending.system
    panel = (
      <ConfirmPanel
        title={onlyFolders ? t("delete.confirm.folders", { n: pending.plan.targets.length }) : t(pending.kind === "paths" && pending.atLeast ? "delete.confirm.atLeast" : "delete.confirm.title", { n: files })}
        confirmLabel={t(onlyFolders ? "delete.folders" : "delete.toTrash")}
        returnTo={pending.trigger}
        onCancel={() => { setPending(undefined) }}
        onConfirm={confirm}
      >
        {!onlyFolders && <p>{t("delete.confirm.memories", { n: files })}</p>}
        {system && <p>{t("delete.confirm.system")}</p>}
        <p>{t(onlyFolders ? "delete.confirm.foldersBody" : "delete.confirm.restore", { n: files })}</p>
      </ConfirmPanel>
    )
  }
  // A file card's "Move to trash" is confirmed in the card, under its button; a picked selection under the table header.
  const inCard = pending?.kind === "entry"
  return {
    panel: inCard ? null : panel,
    cardPanel: inCard ? panel : null,
    confirming: pending !== undefined,
    busy: counting || running !== undefined,
    ask: (targets: readonly DeleteTarget[], trigger: HTMLElement | null) => { void ask(targets, trigger) },
    askEntry: (entry: Entry, trigger: HTMLElement | null) => { setPending({ kind: "entry", entry, trigger }) },
  }
}

/** The Source chain button of a detail card on the Files and Memory pages. */
function DetailChain({ board, selection }: { readonly board: Board; readonly selection: Selection | undefined }) {
  if (selection === undefined) return null
  if (selection.kind === "file") {
    const entry = board.snapshot.entries.find((item) => item.id === selection.id) ?? selection.entry
    if (entry === undefined) return null
    return <ChainButton subject={{ kind: "file", entryId: entry.id, label: entry.file?.path ?? entry.title }} />
  }
  const memory = board.snapshot.memories.find((item) => item.id === selection.id) ?? selection.memory
  if (memory === undefined) return null
  return <ChainButton subject={{ kind: "memory", memoryId: memory.id, text: memory.text, sourceIds: sourceIds(memory), sourceLabels: labelsOf(board, sourceIds(memory)) }} />
}

/** The end of a memory's detail card: the memories related to it (`memory_linking`). */
function DetailRelated({ api, board, selection, onSelect }: {
  readonly api: Api
  readonly board: Board
  readonly selection: Selection | undefined
  readonly onSelect: (selection: Selection | undefined) => void
}) {
  if (selection?.kind !== "memory") return null
  // Memories the card already shows under Replaces and Current value are not listed again.
  const memory = board.snapshot.memories.find((item) => item.id === selection.id) ?? selection.memory
  const { older, successor } = memory === undefined ? { older: undefined, successor: undefined } : memoryNeighbours(board.snapshot.memories, memory)
  const exclude = [older?.id, successor?.id].filter((id): id is string => id !== undefined)
  return (
    <RelatedMemoriesPanel
      api={api} memoryId={selection.id} exclude={exclude}
      onSelect={(id) => { const found = board.snapshot.memories.find((item) => item.id === id); onSelect({ kind: "memory", id, ...(found === undefined ? {} : { memory: found }) }) }}
    />
  )
}

/** The names of loaded Entries, by id: what the Source chain lists for a memory whose evidence it cannot read. */
function labelsOf(board: Board, ids: readonly string[]): Readonly<Record<string, string>> {
  return Object.fromEntries(ids.flatMap((id) => {
    const entry = board.snapshot.entries.find((item) => item.id === id)
    return entry === undefined ? [] : [[id, entry.file?.path ?? entry.title]]
  }))
}

type FilesTab = "files" | "trash"
type MemoryTab = "memories" | "lifecycle" | "forgotten"

/** 地址栏里的 `?state=failed`：引导里“查看失败的文件”带过来的筛选。认不出的值当没有。 */
function stateFromLocation(): KnowledgeState | undefined {
  const value = new URLSearchParams(location.search).get("state")
  return value === "readable" || value === "searchable" || value === "indexed" || value === "failed" ? value : undefined
}

/** 筛选变了就改地址栏（不进历史）：刷新页面还是这个筛选，链接也能发给别人。 */
function syncStateToLocation(state: KnowledgeState | undefined): void {
  const url = new URL(location.href)
  if (state === undefined) url.searchParams.delete("state")
  else url.searchParams.set("state", state)
  history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`)
}

/** Whether the board's lists hold the record a selection names. */
function boardHolds(board: Board, selection: Selection): boolean {
  if (selection.kind === "file") return selection.entry !== undefined || board.snapshot.entries.some((entry) => entry.id === selection.id)
  return selection.memory !== undefined || board.snapshot.memories.some((memory) => memory.id === selection.id)
}

/** The selection with the record read by id attached, so the card can show a record the lists stop short of. */
async function readRecord(api: Api, selection: Selection): Promise<Selection> {
  if (selection.kind === "file") return { ...selection, entry: await api.entry(selection.id) }
  return { ...selection, memory: await api.memory(selection.id) }
}

/**
 * A deep link (`?select=`) to a record beyond the loaded lists (about the first 300): read it by id once the board has
 * loaded, and open its card. A record the session cannot read, or one that is gone, is a 404: the card closes and the
 * address drops the parameter, as for any other missing record.
 */
function useRecordLookup(
  api: Api, board: Board, selection: Selection | undefined, keepOnError: boolean,
  attach: (next: Selection) => void, clear: (next: Selection | undefined) => void,
): { readonly failure: unknown; readonly retry: () => void } {
  const pending = selection !== undefined && !board.loading && !boardHolds(board, selection)
  const kind = selection?.kind
  const id = selection?.id
  const [failure, setFailure] = useState<unknown>(undefined)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    setFailure(undefined)
    if (!pending || kind === undefined || id === undefined) return
    let live = true
    readRecord(api, { kind, id }).then(
      (found) => { if (live) attach(found) },
      (caught: unknown) => {
        if (!live) return
        // Not there, or not for this session: the address drops it. Anything else (a network failure) may pass: while
        // a preview waits for it, the selection stays so that Try again can read it.
        const missing = caught instanceof ApiError && (caught.status === 404 || caught.status === 403)
        if (keepOnError && !missing) setFailure(caught)
        else clear(undefined)
      },
    )
    return () => { live = false }
  }, [api, pending, kind, id, attach, clear, keepOnError, attempt])
  const retry = useCallback(() => { setAttempt((count) => count + 1) }, [])
  return { failure, retry }
}

export function DataView({ api, lens, session }: { readonly api: Api; readonly lens: DataLens; readonly session?: Session | undefined }) {
  const manages = session === undefined || managesTeam(session)
  const { t } = useI18n()
  const { l } = useLayerText()
  const features = useFeatures(api)
  const board = useBoard(api)
  const shared = useSpaces(api)
  // `?select=memory:<id>` (or `file:<id>`) opens that record's card: links from the Overview's activity and graph land
  // here, and the card that is open stays in the address, so Back returns to it.
  const [selection, setSelectionState] = useState<Selection | undefined>(() => parseRecordParam(readParam("select")))
  // `&preview=1` (and `&version=ver_…`) next to `?select=file:<id>` reads that file in place of the list.
  const [previewing, setPreviewing] = useState(() => readParam("preview") === "1")
  const [version, setVersionState] = useState<string | undefined>(() => readParam("version") ?? undefined)
  const setVersion = useCallback((next: string | undefined) => {
    setVersionState(next)
    writeParam("version", next)
  }, [])
  // What is selected now, for `setSelection`: a version picked for one file is not asked of another.
  const selected = useRef(selection)
  useEffect(() => { selected.current = selection }, [selection])
  const setSelection = useCallback((next: Selection | undefined) => {
    const otherFile = next?.kind === "file" && (selected.current?.kind !== "file" || selected.current.id !== next.id)
    selected.current = next
    setSelectionState(next)
    writeParam("select", next === undefined ? undefined : recordParam(next))
    if (next?.kind !== "file") {
      setPreviewing(false)
      setVersionState(undefined)
      writeParam("preview", undefined)
      writeParam("version", undefined)
    } else if (otherFile) {
      // A file opened from the card beside a preview (a related file) is previewed at its own current version.
      setVersionState(undefined)
      writeParam("version", undefined)
    }
  }, [])
  // The address drives the page: a link to this page with other parameters (Open in Files, the sidebar's own entry), and
  // the browser's Back and Forward, change what is selected and previewed without a new page.
  useEffect(() => {
    const follow = () => {
      const next = parseRecordParam(readParam("select"))
      setSelectionState((current) => (current !== undefined && next?.kind === current.kind && next.id === current.id ? current : next))
      setPreviewing(readParam("preview") === "1")
      setVersionState(readParam("version") ?? undefined)
    }
    window.addEventListener("popstate", follow)
    return () => { window.removeEventListener("popstate", follow) }
  }, [])
  // `?tab=trash` opens the Trash: a reload or a link keeps it.
  const [tab, setTabState] = useState<FilesTab>(() => (lens === "files" && readParam("tab") === "trash" ? "trash" : "files"))
  const setTab = useCallback((next: FilesTab) => {
    setTabState(next)
    writeParam("tab", next === "trash" ? "trash" : undefined)
  }, [])
  // `?tab=lifecycle` (or `forgotten`) opens that tab: links from the overview and the docs can point at it.
  const [memoryTab, setMemoryTab] = useState<MemoryTab>(() => {
    const asked = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("tab")
    return asked === "lifecycle" || asked === "forgotten" ? asked : "memories"
  })
  const switchMemoryTab = useCallback((next: MemoryTab) => {
    setMemoryTab(next)
    writeParam("tab", next === "memories" ? undefined : next)
  }, [])
  // The Profile and the card of a selected record take the same place (Memory page only). Opening the Profile closes
  // the card; opening a card closes the Profile and reopens it when the card closes, so the toolbar toggle always says
  // what is on screen.
  const profileOpen = useMemoryPanels().panels.profile
  const profileWasOpen = useRef(profileOpen)
  const profileNow = useRef(profileOpen)
  profileNow.current = profileOpen
  const reopenProfile = useRef(false)
  const recordOpen = lens === "memory" && selection !== undefined
  useEffect(() => {
    if (lens !== "memory") return
    if (recordOpen && profileNow.current) {
      reopenProfile.current = true
      setPanel("profile", false)
    } else if (!recordOpen && reopenProfile.current) {
      reopenProfile.current = false
      setPanel("profile", true)
    }
  }, [recordOpen, lens])
  useEffect(() => {
    if (profileOpen && !profileWasOpen.current && lens === "memory") {
      reopenProfile.current = false
      setSelection(undefined)
    }
    profileWasOpen.current = profileOpen
  }, [profileOpen, lens])
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [notice, setNotice] = useState<Notice | undefined>(undefined)
  const capabilities = useCapabilities(api)
  const permissions = permissionsFor(capabilities, board.space)
  const progress = useProcessing(api, board)
  const facts = factsOf(progress.summary)
  const [fileFilter, setFileFilter] = useState<FileFilter>(() => ({ query: "", state: stateFromLocation() }))
  const closeNotice = useCallback(() => { setNotice(undefined) }, [])
  const flow = useDeleteFlow(api, board, () => {
    setPicked(new Set())
    setSelection(undefined)
    board.reload()
  }, setNotice)
  const deleteButton = useRef<HTMLButtonElement>(null)
  const targets = (): readonly DeleteTarget[] => [...picked].map(deleteTargetOf)
  const askPicked = () => { if (permissions.trash === undefined && !flow.busy && !flow.confirming) flow.ask(targets(), deleteButton.current) }
  const pickBar: PickBar = {
    reason: permissions.trash, busy: flow.busy, confirming: flow.confirming, onDelete: askPicked, deleteRef: deleteButton, panel: flow.panel,
  }
  // "Upload here" on a folder row (local edition): a hidden file input of its own, aimed at that folder.
  const uploadInput = useRef<HTMLInputElement>(null)
  const uploadTarget = useRef("/")
  // ---- writing files (Files page): the folder new files go to, uploads, the new-folder form, the editor ----
  const transport = useMemo((): Transport => ({ baseUrl: api.baseUrl, fetch: api.fetch }), [api])
  const [folder, setFolder] = useState("/")
  const [writing, setWriting] = useState<"folder" | EditTarget | undefined>(undefined)
  const spaceIdNow = board.space?.id
  useEffect(() => { setFolder("/"); setWriting(undefined) }, [spaceIdNow])
  // This console may add files, and may also replace and edit them and make folders (`edition.fileWrites`), or only add.
  const adds = addsContent(edition)
  const reasonAt = (at: string) => writeReason(adds, capabilities, board.space, at)
  const writeBlocked = reasonAt(folder)
  const afterWrite = useCallback(() => { board.reload(); progress.kick() }, [board, progress])
  const uploads = useUploads(transport, afterWrite, edition.fileWrites ? undefined : PUT_MAX_BYTES)
  const [dropNote, setDropNote] = useState("")
  const queueFiles = (files: readonly File[], into: string, folders = 0) => {
    setDropNote(folders > 0 ? t("files.dropFolders", { n: folders }) : "")
    if (spaceIdNow === undefined || files.length === 0) return
    const blocked = reasonAt(into)
    if (blocked !== undefined) {
      setDropNote(t(blocked))
      return
    }
    uploads.add(files, spaceIdNow, into)
  }
  const dropArea = lens === "files" && tab === "files" && writing === undefined
  const drop = useDropZone(dropArea && adds, folder, queueFiles, dropArea ? () => { setDropNote(t("files.dropOff")) } : undefined)
  const editEntry = useCallback((entry: Entry) => {
    if (entry.file === null) return
    setWriting({ kind: "edit", path: entry.file.path })
    setSelection(undefined)
  }, [setSelection])
  const edit = useMemo(() => (edition.fileWrites ? { reason: (path: string) => writeReason(true, capabilities, board.space, path), open: editEntry, editable: isEditable } : undefined), [capabilities, board.space, editEntry])
  const filesLens = lens === "files"
  // Reading a file: from the Files page it replaces the list; the Memory page has no room for it and goes there.
  const chain = useChain()
  const openPreview = useCallback((entry: Entry, at?: string) => {
    // The Source chain drawer belongs to the card the preview replaces; its Esc and focus return would have no card left.
    chain.close()
    if (!filesLens) {
      navigateTo(`${recordHref({ kind: "file", id: entry.id })}&preview=1${at === undefined ? "" : `&version=${encodeURIComponent(at)}`}`)
      return
    }
    setSelectionState({ kind: "file", id: entry.id, entry })
    writeParam("select", recordParam({ kind: "file", id: entry.id }))
    setPreviewing(true)
    setVersionState(at)
    writeParam("preview", "1")
    writeParam("version", at)
  }, [filesLens, chain])
  const preview = useMemo(() => (edition.fileReads ? { open: openPreview } : undefined), [openPreview])
  const actions = useMemo(() => ({
    api, permissions, deleteEntry: flow.askEntry, onReprocessed: progress.kick, ...(edit === undefined ? {} : { edit }), ...(preview === undefined ? {} : { preview }),
  }), [api, permissions, flow.askEntry, progress.kick, edit, preview])
  const selectedEntry = selection?.kind === "file" ? board.snapshot.entries.find((item) => item.id === selection.id) ?? selection.entry : undefined
  const previewOpen = filesLens && edition.fileReads && previewing && selection?.kind === "file"
  // The file's card beside its preview: shown where it docks in a column of its own (1200px and wider), hidden where it
  // would float over the text, and toggled from the preview's header either way.
  // Decided again each time a preview opens: hiding the card once does not hide it for every later preview.
  const [cardBeside, setCardBeside] = useState(() => !cardFloats())
  useEffect(() => { if (previewOpen) setCardBeside(!cardFloats()) }, [previewOpen])
  const previewDetails = useMemo(() => ({ shown: cardBeside, toggle: () => { setCardBeside((shown) => !shown) } }), [cardBeside])
  // Hiding the card from inside it (its close, or Esc where it floats) leaves focus on the preview's Details, which
  // shows it again, rather than on the page.
  const hideCard = useMemo(() => ({
    onHide: () => {
      document.querySelector<HTMLElement>("[data-preview-details]")?.focus()
      setCardBeside(false)
    },
  }), [])
  const lookup = useRecordLookup(api, board, selection, previewOpen, setSelectionState, setSelection)
  // Closing the preview returns to the row it was opened from (or, when that row is not drawn, the card's Preview button).
  const restoreFocus = useRef<string | undefined>(undefined)
  const closePreview = useCallback(() => {
    restoreFocus.current = selection?.id
    setPreviewing(false)
    setVersionState(undefined)
    writeParam("preview", undefined)
    writeParam("version", undefined)
  }, [selection?.id])
  useEffect(() => {
    if (previewOpen || restoreFocus.current === undefined) return
    const id = restoreFocus.current
    restoreFocus.current = undefined
    const row = [...document.querySelectorAll<HTMLElement>("[data-entry-id]")].find((item) => item.getAttribute("data-entry-id") === id)
    ;(row ?? document.querySelector<HTMLElement>("[data-preview-open]"))?.focus()
  }, [previewOpen])
  // Esc closes the preview wherever focus is (the page after a click on the text, the placeholder while it loads), unless a
  // layer opened over it (a dialog, picker or the drawer) took the key.
  useEffect(() => {
    if (!previewOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="listbox"], [role="combobox"]') !== null) return
      closePreview()
    }
    window.addEventListener("keydown", onKey)
    return () => { window.removeEventListener("keydown", onKey) }
  }, [previewOpen, closePreview])
  const showTrash = filesLens && tab === "trash"
  const memoryLens = lens === "memory"
  const showForgotten = memoryLens && memoryTab === "forgotten"
  const showLifecycle = memoryLens && memoryTab === "lifecycle"
  // The Space's lists could not be read: the body shows the error with Retry, so the note above it is not repeated.
  const readFailed = boardReadFailed(board, lens)
  const failedBlock = <ErrorState error={board.error} onRetry={board.reload} />
  // Trash and Forget requests read their own lists: with a Space known they are drawn, so the note stays above them.
  const errorInBody = readFailed && !((showTrash || showForgotten) && board.space !== undefined)
  // Refresh sits in the header's action slot: it reads the processing status again.
  const refresh = filesLens && !showTrash
    ? <IconButton label={t("progress.refreshLabel")} busy={progress.refreshing} onClick={progress.refresh}><RefreshMark /></IconButton>
    : undefined
  // Links and conversations are counted only once the list is read: a count from a list still loading is not exact.
  const nonFile = board.loading ? undefined : tallyOf(nonFileCount(board.snapshot.entries), board.snapshot.more.entries === undefined)

  return (
    <DataActionsContext.Provider value={actions}>
      <PageHeader
        route={lens === "files" ? "/files" : "/memory"}
        space={<SpaceMeta
          spaces={board.loading && board.spaces.length === 0 ? undefined : board.spaces} current={board.space}
          onChange={(id) => { setSelection(undefined); setPicked(new Set()); setWriting(undefined); board.setSpace(id) }}
        />}
        action={refresh}
      />
      {!errorInBody && <BoardNotice board={board} />}
      {!board.loading && board.error === "" && <SpaceNotice api={api} shared={shared} />}
      {filesLens && (
        <div className="segments view-tabs" role="tablist" aria-label={t("files.views")}>
          {(["files", "trash"] as const).map((item) => (
            <button
              key={item} type="button" role="tab" id={`tab-${item}`} aria-controls="files-panel" aria-selected={tab === item}
              onClick={() => { setTab(item); setSelection(undefined) }}
            >
              {t(item === "files" ? "files.tab" : "trash.tab")}
            </button>
          ))}
        </div>
      )}
      {memoryLens && (
        <div className="segments view-tabs" role="tablist" aria-label={t("memory.views")}>
          {(["memories", "lifecycle", "forgotten"] as const).map((item) => (
            <button
              key={item} type="button" role="tab" id={`tab-${item}`} aria-controls="memory-panel" aria-selected={memoryTab === item}
              onClick={() => { switchMemoryTab(item); setSelection(undefined) }}
            >
              {item === "lifecycle" ? l("ml.tab") : t(item === "memories" ? "memory.tab" : "forgotten.tab")}
            </button>
          ))}
        </div>
      )}
      {filesLens && !showTrash && (
        <ProgressStrip state={progress} unavailable={board.space === undefined && (readFailed || !board.loading)} nonFile={nonFile} />
      )}
      {(showForgotten || showLifecycle) && board.space === undefined && readFailed && failedBlock}
      {showForgotten && board.space !== undefined && (
        <div id="memory-panel" role="tabpanel" aria-labelledby="tab-forgotten">
          <Forgotten api={api} space={board.space} notify={setNotice} onChanged={board.reload} />
        </div>
      )}
      {showLifecycle && board.space !== undefined && (
        <div id="memory-panel" role="tabpanel" aria-labelledby="tab-lifecycle">
          {readFailed ? failedBlock : <MemoryLife
            api={api} space={board.space} memories={board.snapshot.memories} loading={board.loading} features={features} notify={setNotice} onChanged={board.reload}
            onOpenRequests={() => { switchMemoryTab("forgotten") }}
          />}
        </div>
      )}
      {showForgotten || showLifecycle ? null : showTrash && board.space !== undefined
        ? (
          <div id="files-panel" role="tabpanel" aria-labelledby="tab-trash">
            <Trash
              api={api} space={board.space} permissions={permissions} notify={setNotice} onChanged={board.reload}
              livePaths={livePaths(board.snapshot.entries)}
            />
          </div>
        )
        : (
          <div
            className={`split split-${lens}${selection !== undefined ? " has-detail" : ""}`}
            {...(filesLens ? { id: "files-panel", role: "tabpanel", "aria-labelledby": "tab-files" } : memoryLens ? { id: "memory-panel", role: "tabpanel", "aria-labelledby": "tab-memories" } : {})}
          >
            <div className={drop.over === undefined ? "split-main" : "split-main is-dropping"} {...drop.handlers}>
              {filesLens && drop.over !== undefined && <p className="drop-hint" aria-hidden="true">{t("files.drop", { folder: drop.over })}</p>}
              {filesLens && writing !== undefined && typeof writing !== "string" && board.space !== undefined && (
                <TextEditor
                  key={writing.kind === "edit" ? `edit:${writing.path}` : `new:${writing.folder}`}
                  transport={transport} spaceId={board.space.id} target={writing}
                  onSaved={(_receipt, path) => {
                    setFolder(dirOf(path))
                    afterWrite()
                    // A console that only adds files cannot save the same file again: the editor closes and says what was written.
                    if (!edition.fileWrites) {
                      setWriting(undefined)
                      setNotice({ text: t("editor.saved", { path }) })
                    }
                  }}
                  onClose={() => { setWriting(undefined) }}
                />
              )}
              {previewOpen && (selectedEntry === undefined
                ? (
                  <div className="row">
                    {lookup.failure === undefined
                      ? <p className="muted small" role="status">{t("common.loading")}</p>
                      : <ReadError error={lookup.failure} retry={lookup.retry} onGone={closePreview} />}
                    <button type="button" className="button button-small button-quiet" onClick={closePreview}>{t("preview.back")}</button>
                  </div>
                )
                : <FilePreview api={api} entry={selectedEntry} version={version} onVersion={setVersion} onClose={closePreview} details={previewDetails} />)}
              {/* Drawn from the first frame (the edition decides it, not a response): disabled until the Space is known. A console
                  that cannot add files gets one line with the next step instead. */}
              {filesLens && !previewOpen && !adds && (board.loading || board.denied || hasFiles(board.snapshot)) && (
                <p className="muted small files-write-note">{t("perm.fileWritesKey")} <NextLink href="/quickstart">{t("empty.openQuickstart")}</NextLink></p>
              )}
              {filesLens && adds && !previewOpen && (writing === undefined || writing === "folder") && (
                <WriteBar
                  folder={folder} onFolder={setFolder} reason={writeBlocked} ready={board.space !== undefined}
                  onFiles={(files) => { queueFiles(files, folder) }}
                  onNewFolder={edition.fileWrites ? () => { setWriting("folder") } : undefined}
                  onNewFile={() => { setWriting({ kind: "new", folder }) }}
                />
              )}
              {filesLens && adds && (
                <input
                  ref={uploadInput} type="file" multiple hidden tabIndex={-1} aria-hidden="true"
                  onChange={(event) => {
                    const files = [...(event.target.files ?? [])]
                    event.target.value = ""
                    if (files.length > 0) queueFiles(files, uploadTarget.current)
                  }}
                />
              )}
              {filesLens && writing === "folder" && board.space !== undefined && (
                <NewFolderForm
                  transport={transport} spaceId={board.space.id} folder={folder}
                  onCreated={(path) => { setWriting(undefined); setFolder(path); afterWrite(); setNotice({ text: t("folder.created", { path }) }) }}
                  onCancel={() => { setWriting(undefined) }}
                />
              )}
              {filesLens && dropNote !== "" && <p className="muted small" role="status">{dropNote}</p>}
              {filesLens && !previewOpen && (writing === undefined || writing === "folder") && (
                <UploadList
                  uploads={uploads} replaces={edition.fileWrites}
                  onOpen={(item) => {
                    const entryId = item.receipt?.entryId
                    if (entryId !== undefined && entryId !== "") setSelection({ kind: "file", id: entryId })
                  }}
                />
              )}
              {!filesLens && flow.panel}
              {filesLens && !previewOpen && writing === undefined && (
                <RecentChanges loading={board.loading} entries={board.snapshot.entries} onOpen={(entry) => { setSelection({ kind: "file", id: entry.id, entry }) }} />
              )}
              {previewOpen || (filesLens && writing !== undefined && typeof writing !== "string")
                ? null
                : filesLens && !board.loading && !board.denied && hasFiles(board.snapshot)
                  ? (
                    <FilesTable
                      board={board} selection={selection} onSelect={setSelection} onOpen={edition.fileReads ? openPreview : undefined} picked={picked} onPick={setPicked} onDeleteKey={askPicked}
                      filter={fileFilter} onFilter={(next) => { setFileFilter(next); setPicked(new Set()); syncStateToLocation(next.state) }} failed={facts.failed}
                      pickBar={pickBar}
                      {...(adds ? { folder, onUploadInto: (into: string) => { uploadTarget.current = into; uploadInput.current?.click() } } : {})}
                    />
                  )
                  : (
                    <>
                      {filesLens && flow.panel}
                      <LensBody lens={lens} board={board} selection={selection} onSelect={setSelection} manages={manages} />
                    </>
                  )}
            </div>
            {memoryLens && (
              <ProfilePanel
                api={api} spaceId={board.space?.id}
                onOpen={(id) => { const memory = board.snapshot.memories.find((item) => item.id === id); setSelection({ kind: "memory", id, ...(memory === undefined ? {} : { memory }) }) }}
              />
            )}
            {(!previewOpen || cardBeside) && (
              <Detail
                board={board} selection={selection} onSelect={setSelection} confirm={flow.cardPanel} notify={setNotice} {...(previewOpen ? { beside: hideCard } : {})}
                action={<><DetailChain board={board} selection={selection} />{selection?.kind === "file" && <FileHistory api={api} entryId={selection.id} versionsReadable={edition.fileReads} {...(preview === undefined || selectedEntry === undefined ? {} : { onOpenVersion: (versionId: string) => { openPreview(selectedEntry, versionId) } })} />}</>}
                footer={<DetailRelated api={api} board={board} selection={selection} onSelect={setSelection} />}
              />
            )}
          </div>
        )}
      <NoticeBar notice={notice} onClose={closeNotice} />
    </DataActionsContext.Provider>
  )
}
