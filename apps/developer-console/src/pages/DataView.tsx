import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { edition } from "#edition"
import { SpaceNotice } from "../space-notice.tsx"
import { useSpaces } from "../space-store.ts"
import { ConfirmPanel, DataActionsContext, NoticeBar, ProgressNote, useCapabilities, type Notice } from "../actions.tsx"
import { ApiError, managesTeam, SNAPSHOT_BATCH, type Api, type ListKind, type Session } from "../api.ts"
import { BoardNotice, Detail, kindLabel, StateMeter, StatusChip, useBoard, type Board, type Selection } from "../board.tsx"
import {
  PartialDeletion, permissionsFor, planDelete, runDelete, runUndo, toggleSelection,
  type DeletePlan, type DeleteTarget, type Progress, type UndoToken,
} from "../deletion.ts"
import { useFinder, type Finder } from "../finder.ts"
import { factsOf } from "../processing.ts"
import { ProgressStrip, useProcessing } from "../progress.tsx"
import { GraphLegend, GraphView } from "../graph.tsx"
import { useI18n, type MessageKey, type Translate } from "../i18n.ts"
import { useMemoryPanels } from "../memory-panels.ts"
import { formatBytes } from "../snippets.ts"
import {
  buildMemoryGraph, isLiveMemory, isReplacedMemory, MODALITIES, modalityOf, sourceIds,
  type Entry, type KnowledgeState, type Memory, type Modality, type Parsed, type Snapshot, type TreeItem,
} from "../space-data.ts"
import { tallyOf, tallyText, type Tally } from "../tally.ts"
import { formatDateTime, PageHeader, useErrorText } from "../ui.tsx"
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
import { SpacePicker } from "../picker.tsx"
import {
  NewFolderForm, TextEditor, UploadList, WriteBar, useDropZone, useUploads, writeReason, type EditTarget,
} from "../file-writes.tsx"
import { isEditable } from "../text-edit.ts"
import type { Transport } from "../upload.ts"

export type DataLens = "files" | "memory"

/** 三个数据页只写标题，不再在下面写一句说明：内容自己说明自己。 */
const TITLES: Readonly<Record<DataLens, MessageKey>> = { files: "files.title", memory: "memory.title" }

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
function SearchBox({ value, onChange, label }: { readonly value: string; readonly onChange: (value: string) => void; readonly label: string }) {
  return (
    <input
      type="search" className="search" value={value} placeholder={label} aria-label={label}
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

function nonFileNote(n: number, t: Translate): string | undefined {
  if (n === 0) return undefined
  return t("files.nonFile", { n: n.toLocaleString("en-US") })
}

/** 勾选的键：文件是路径，目录是路径加 `/`。 */
export function folderKey(path: string): string {
  return `${path}/`
}

/** 勾选的键换成删除目标。 */
export function deleteTargetOf(key: string): DeleteTarget {
  return key.endsWith("/") ? { kind: "dir", path: key.slice(0, -1) } : { kind: "file", path: key }
}

/** 文件库按处理状态筛选的四格，顺序同处理的先后。 */
const STATES: readonly KnowledgeState[] = ["readable", "searchable", "indexed", "failed"]

/** 文件库的筛选条件：搜索词、只看某个处理状态（引导里“查看失败的文件”带过来的是 `failed`）。 */
export type FileFilter = { readonly query: string; readonly state: KnowledgeState | undefined }

/**
 * 文件库就是一个文件管理器：按目录树排，目录能收起，目录行写它下面有几个文件、一共多大。
 * 上面一行搜索和按类型筛选（不选就是都看）；按大小或修改时间排时摊平成一张表，目录写在名字后面。
 *
 * 一次加载 300 个，下面有“加载更多”。还没加载完时，搜索和按状态筛选问服务端，在全部文件里找；
 * 按类型筛选服务端做不了，只作用于已加载的，并且说出来。
 */
export function FilesTable({ board, selection, onSelect, onOpen, picked, onPick, onDeleteKey, filter, onFilter, failed, folder, onFolder }: {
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
  /** 这个 Space 一共有几个失败的（来自处理进度）。有失败的才显示“只看失败”的筛选。 */
  readonly failed?: Tally | undefined
  /** The folder new files go to (Files page): its row is outlined, and opening a folder row makes it the current one. */
  readonly folder?: string | undefined
  readonly onFolder?: ((folder: string) => void) | undefined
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
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())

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
  // 首页和进度行数的是全部来源（含链接、对话），这里只列有文件的；差多少写在底下，两边的数对得上（站点检查 P1）。
  const nonFile = useMemo(() => nonFileCount(snapshot.entries), [snapshot.entries])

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
  const hidden = (path: string): boolean => [...folded].some((folder) => path.startsWith(`${folder}/`))
  // 目录行从文件路径推出来：只列下面有已加载文件的目录。不筛选时另列目录树里的空目录（刚建的文件夹也在里面）。
  const unfiltered = finder === undefined && needle === "" && state === undefined && types.size === 0
  const folderRows = useMemo((): readonly FolderRow[] => {
    const paths = new Set(folders.keys())
    if (unfiltered) for (const item of snapshot.tree) if (item.kind === "dir") paths.add(item.path)
    return [...paths].map((path) => ({ path, name: path.slice(path.lastIndexOf("/") + 1) }))
  }, [folders, unfiltered, snapshot.tree])

  const flat = sort.key !== "path"
  const ordered: readonly (FileRow | FolderRow)[] = flat
    ? [...shown].sort((a, b) => {
      const value = (row: FileRow): number => (sort.key === "size" ? row.size : Date.parse(row.modified))
      return (value(a) - value(b)) * (sort.desc ? -1 : 1) || a.path.localeCompare(b.path)
    })
    : [...folderRows, ...shown]
      .sort((a, b) => a.path.localeCompare(b.path))
      .filter((row) => !hidden(row.path))

  const toggleType = (modality: Modality) => {
    const next = new Set(types)
    if (!next.delete(modality)) next.add(modality)
    setTypes(next)
  }
  // 勾选：界面上从上到下的顺序决定 Shift 连选的范围。键是路径，目录在末尾多一个 `/`：搜索结果里的行看板不一定读到过，
  // 删除时只凭键就要分得清是文件还是目录。
  const keys = ordered.map((row) => ("id" in row ? row.path : folderKey(row.path)))
  const pick = (key: string, range: boolean) => {
    if (picked === undefined || onPick === undefined) return
    onPick(toggleSelection(picked, keys, key, anchor.current, range))
    anchor.current = key
  }
  const shownKeys = shown.map((file) => file.path)
  const allPicked = picked !== undefined && shownKeys.length > 0 && shownKeys.every((key) => picked.has(key))
  const somePicked = picked !== undefined && !allPicked && keys.some((key) => picked.has(key))
  const pickBox = (key: string, label: string) => picked === undefined ? null : (
    <td className="col-pick" onClick={(event) => { event.stopPropagation() }}>
      {/* 包一层 label：触屏上点中勾选框四周 44px 也算（shell/touch.css）；原生勾选框自己画不了扩大的点按区。 */}
      <label className="pick-hit">
        <input
          type="checkbox" checked={picked.has(key)} aria-label={label}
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
  const toggleFolder = (path: string) => {
    const next = new Set(folded)
    if (!next.delete(path)) next.add(path)
    setFolded(next)
  }
  // With a current folder (Files page): the first click makes a folder current and shows what is in it; a click on the
  // current folder folds or unfolds it. Without one, a click folds or unfolds.
  const openFolder = (path: string) => {
    if (onFolder === undefined || folder === path) {
      toggleFolder(path)
      return
    }
    onFolder(path)
    if (folded.has(path)) {
      const next = new Set(folded)
      next.delete(path)
      setFolded(next)
    }
  }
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
  const showFailedFilter = state === "failed" || (failed !== undefined && failed.n > 0)
  // 每个状态有几份：跟着搜索走，不跟着状态自己走（选了“失败”，其余几格的数照旧）。
  const stateCounts = useMemo(() => {
    const counts = new Map<KnowledgeState, number>()
    for (const file of files) if (lower === "" || file.path.toLowerCase().includes(lower)) counts.set(file.state, (counts.get(file.state) ?? 0) + 1)
    return counts
  }, [files, lower])

  return (
    <div className="files-view">
      <div className="toolbar">
        <SearchBox value={query} onChange={(value) => { setFilter({ ...current, query: value }) }} label={t("search.files")} />
        {/* 处理状态的筛选：待解析、待索引、已索引、失败。
            失败的数来自处理进度（总数）；其余按已加载的数，没加载完时写成“300+”，选中后问服务端。 */}
        <div className="state-chips" role="group" aria-label={t("filter.state")}>
          {STATES.map((item) => {
            const count = item === "failed" && failed !== undefined ? failed : tallyOf(stateCounts.get(item) ?? 0, listComplete)
            if (count.n === 0 && state !== item && !(item === "failed" && showFailedFilter)) return null
            return (
              <button
                key={item} type="button" className={item === "failed" ? "chip-toggle chip-failed" : "chip-toggle"} aria-pressed={state === item}
                onClick={() => { setFilter({ ...current, state: state === item ? undefined : item }) }}
              >
                {t(item === "failed" ? "filter.failed" : `pipeline.${item}`)}<span>{tallyText(count)}</span>
              </button>
            )
          })}
        </div>
        <div className="chips" role="group" aria-label={t("filter.type")}>
          {present.map(([modality, count]) => (
            <button key={modality} type="button" className="chip-toggle" aria-pressed={types.has(modality)} onClick={() => { toggleType(modality) }}>
              <ModalityIcon modality={modality} />{t(`modality.${modality}`)}<span>{tallyText(tallyOf(count, listComplete))}</span>
            </button>
          ))}
        </div>
      </div>
      {!listComplete && types.size > 0 && <p className="muted small">{t("filter.typeLoaded")}</p>}
      <div
        className="table-wrap"
        onKeyDown={(event) => {
          if ((event.key === "Delete" || event.key === "Backspace") && picked !== undefined && picked.size > 0 && !(event.target instanceof HTMLInputElement && event.target.type === "search")) {
            event.preventDefault()
            onDeleteKey?.()
          }
        }}
      >
        <table className="table table-pick">
          <thead><tr>{picked !== undefined && (
            <th className="col-pick">
              <label className="pick-hit">
                <input
                  type="checkbox" aria-label={t("pick.all")} checked={allPicked}
                  ref={(input) => { if (input !== null) input.indeterminate = somePicked }}
                  onChange={() => { onPick?.(allPicked ? new Set() : new Set(shownKeys)) }}
                />
              </label>
            </th>
          )}{header("common.name", "path")}{header("col.kind", undefined, "col-kind")}{header("col.size", "size", "num")}{header("col.state")}{header("col.modified", "modified", "col-time")}</tr></thead>
          <tbody>
            {ordered.map((row) => {
              if (!("id" in row)) {
                const depth = row.path.split("/").length - 2
                const stat = folders.get(row.path)
                const open = !folded.has(row.path)
                const count = stat === undefined ? undefined : tallyText(tallyOf(stat.count, listComplete))
                return (
                  <tr
                    key={row.path} data-drop-folder={row.path}
                    className={["row-dir", picked?.has(folderKey(row.path)) === true ? "is-picked" : "", folder === row.path ? "is-current" : ""].filter(Boolean).join(" ")}
                  >
                    {pickBox(folderKey(row.path), t("pick.folder", { name: row.name }))}
                    <td style={{ paddingLeft: 12 + depth * 18 }}>
                      <button type="button" className="dir-toggle" aria-expanded={open} onClick={() => { openFolder(row.path) }}>
                        <span className="dir-mark" aria-hidden="true">{open ? "−" : "+"}</span>{row.name}/
                        {count !== undefined && <span className="dir-count" aria-label={t("files.folder", { n: count })}>{count}</span>}
                      </button>
                    </td>
                    <td className="col-kind" />
                    <td className="small nowrap muted num">{stat === undefined ? "" : formatBytes(stat.size)}</td>
                    <td className="small nowrap">{stat !== undefined && stat.failed > 0 && <span className="dir-failed">{t("files.failedIn", { n: stat.failed })}</span>}</td>
                    <td className="col-time" />
                  </tr>
                )
              }
              const depth = flat ? 0 : row.path.split("/").length - 2
              return (
                <tr key={row.path} data-drop-folder={dirOf(row.path)} data-entry-id={row.id} {...rowProps(selection?.kind === "file" && selection.id === row.id, () => { onSelect({ kind: "file", id: row.id, entry: row.entry }); onFolder?.(dirOf(row.path)) }, picked?.has(row.path) === true, onOpen === undefined ? undefined : () => { onOpen(row.entry) })}>
                  {pickBox(row.path, t("pick.file", { name: row.name }))}
                  <td className="prose" style={{ paddingLeft: 12 + depth * 18 }}>
                    <ModalityIcon modality={row.modality} />{row.name}
                    {flat && <span className="path-dir">{dirOf(row.path)}</span>}
                  </td>
                  <td className="small nowrap muted col-kind">{t(`modality.${row.modality}`)}</td>
                  <td className="small nowrap num">{formatBytes(row.size)}</td>
                  <td className="small nowrap"><StateMeter state={row.state} /></td>
                  <td className="small nowrap muted col-time">{formatDateTime(row.modified, language)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {shown.length === 0 && ordered.length === 0 && !(finder?.loading ?? false) && <p className="muted board-empty">{t("common.noMatch")}</p>}
      </div>
      {finder === undefined
        ? (
          <ListFoot
            text={t(complete ? "files.total" : "files.loaded", { n: shown.length.toLocaleString("en-US"), size: formatBytes(total) })}
            note={nonFileNote(nonFile, t)}
            board={board} kind="entries"
          />
        )
        : <FinderFoot finder={finder} text={t("files.found", { n: tallyText(tallyOf(shown.length, !finder.hasMore)) })} />}
    </div>
  )
}

/** 列表下面一行：写明这是全部还是已加载的部分，没加载完时给“加载更多”。 */
export function ListFoot({ text, note, board, kind }: { readonly text: string; readonly note?: string | undefined; readonly board: Board; readonly kind: ListKind }) {
  const { t } = useI18n()
  const more = board.snapshot.more[kind] !== undefined
  const busy = board.loadingMore === kind
  return (
    <div className="view-foot">
      <span>{text}</span>
      {note !== undefined && <span className="muted">{note}</span>}
      {more && (
        <>
          <span className="muted">{t("list.batch", { n: SNAPSHOT_BATCH })}</span>
          <button type="button" className="button button-small button-quiet" disabled={board.loadingMore !== undefined} aria-busy={busy} onClick={() => { board.loadMore(kind) }}>
            {t(busy ? "common.loading" : "common.more")}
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
          {t(finder.loading ? "common.loading" : "common.more")}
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
export function parsedSummary(parsed: Parsed | undefined, modality: Modality, t: Translate): string {
  if (parsed === undefined) return ""
  const n = (value: number): string => value.toLocaleString("en-US")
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

// ---- 记忆：脑图在上，清单在下 ----

function MemoryTable({ memories, entries, selection, onSelect }: {
  readonly memories: readonly Memory[]
  readonly entries: readonly Entry[]
  readonly selection: Selection | undefined
  readonly onSelect: (selection: Selection) => void
}) {
  const { t, language } = useI18n()
  const nameOf = useMemo(() => new Map(entries.map((entry) => [entry.id, entry.title])), [entries])
  // 种类按界面语言写（fact 写成“事实”）。
  return (
    <table className="table table-pick">
      <thead><tr><th>{t("col.memory")}</th><th>{t("col.kind")}</th><th>{t("col.state")}</th><th>{t("col.sources")}</th><th>{t("col.updated")}</th></tr></thead>
      <tbody>
        {memories.map((memory) => {
          const sources = sourceIds(memory)
          return (
            <tr key={memory.id} {...rowProps(selection?.kind === "memory" && selection.id === memory.id, () => { onSelect({ kind: "memory", id: memory.id, memory }) })}>
              <td className="prose">{memory.text}</td>
              <td className="small nowrap">{kindLabel(memory.kind, language)}</td>
              <td className="small nowrap"><StatusChip status={isReplacedMemory(memory) ? "superseded" : memory.status} /></td>
              <td className="small">{sources[0] === undefined ? "" : nameOf.get(sources[0])}{sources.length > 1 ? ` +${sources.length - 1}` : ""}</td>
              <td className="small nowrap muted">{formatDateTime(memory.updated_at, language)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

const MEMORY_FILTERS: readonly (readonly [string, MessageKey, (memory: Memory) => boolean])[] = [
  ["live", "filter.live", isLiveMemory],
  ["confirmed", "status.confirmed", (memory) => memory.status === "confirmed"],
  ["candidate", "status.candidate", (memory) => memory.status === "candidate"],
  ["all", "filter.history", (memory) => memory.status !== "rejected"],
]

/**
 * 记忆的脑图，带一排按状态的筛选和一个搜索框：搜到的记忆和它们的来源亮着，其余变淡。概览页和记忆页用的是同一个；
 * 记忆页另在下面列成表（`withTable`）。
 *
 * 记忆一次加载 300 条。没加载完时：每种状态的条数写成“下限+”，搜索问服务端（`GET /v2/memories?q=`），图和表
 * 只画搜到的那些。
 */
/** Whether a memory matches a local search (lower-cased `needle`): its text or its kind contains it. */
function memoryMatches(memory: Memory, needle: string): boolean {
  return memory.text.toLowerCase().includes(needle) || memory.kind.toLowerCase().includes(needle)
}

/** The memory filter in the address (`?filter=`): an unknown value is the default. */
function filterFromLocation(): string {
  const asked = readParam("filter")
  return MEMORY_FILTERS.some(([id]) => id === asked) ? asked ?? "live" : "live"
}

/** The Memory list's foot: with a search narrowing what is loaded, how many it leaves of all of them; otherwise the count. */
function memoryFootText(t: Translate, complete: boolean, searching: boolean, matching: number, loaded: number): string {
  const count = loaded.toLocaleString("en-US")
  // A search over a Space that is not fully loaded asks the server instead (the finder's own foot), so this is complete.
  if (searching && complete) return t("memories.matching", { n: matching.toLocaleString("en-US"), total: count })
  return t(complete ? "memories.total" : "memories.loaded", { n: count })
}

export function MemoryGraph({ board, selection, onSelect, withTable = false }: {
  readonly board: Board
  readonly selection: Selection | undefined
  readonly onSelect: (selection: Selection | undefined) => void
  readonly withTable?: boolean
}) {
  const { t } = useI18n()
  const { snapshot } = board
  // The filter and the search live in the address, so going into a record and coming back keeps them.
  const [filter, setFilterState] = useState(filterFromLocation)
  const [query, setQueryState] = useState(() => readParam("q") ?? "")
  const setFilter = (next: string) => { setFilterState(next); writeParam("filter", next === "live" ? undefined : next) }
  const setQuery = (next: string) => { setQueryState(next); writeParam("q", next === "" ? undefined : next) }
  const complete = snapshot.more.memories === undefined
  const spaceId = board.space?.id
  const trimmed = query.trim()
  const finder = useFinder<Memory>(
    !complete && spaceId !== undefined && trimmed !== "" ? (cursor) => board.api.findMemories(spaceId, trimmed, cursor) : undefined,
    `${spaceId ?? ""}|${trimmed}`,
  )
  const needle = trimmed.toLowerCase()
  // With everything loaded the search runs here, on the memory text and kind, and narrows what the tabs count, the
  // graph draws and the table lists, as the server search does when not everything is loaded.
  const source = useMemo((): Snapshot => {
    if (finder !== undefined) return { ...snapshot, memories: finder.items }
    if (needle === "") return snapshot
    return { ...snapshot, memories: snapshot.memories.filter((memory) => memoryMatches(memory, needle)) }
  }, [snapshot, finder, needle])
  const shown = MEMORY_FILTERS.find(([id]) => id === filter)?.[2] ?? isLiveMemory
  const graph = useMemo(() => buildMemoryGraph(source, shown), [source, shown])
  const matches = useMemo(() => (needle === ""
    ? undefined
    : new Set(graph.nodes.filter((node) => node.kind === "memory").map((node) => node.id))), [graph, needle])
  const listed = source.memories.filter(shown)
  // Files are in and being processed, no memory exists yet: say so, instead of a filter that matches nothing.
  const extracting = needle === "" ? extractingFiles(snapshot.entries, snapshot.memories.length) : undefined
  const listComplete = finder === undefined ? complete : !finder.hasMore
  return (
    <>
      <div className="memory-graph">
        <div className="toolbar memory-graph-filters">
          <div className="segments" role="tablist">
            {MEMORY_FILTERS.map(([id, label, test]) => (
              <button key={id} type="button" role="tab" aria-selected={filter === id} onClick={() => { setFilter(id) }}>
                {t(label)}<span className="segments-count">{tallyText(tallyOf(source.memories.filter(test).length, listComplete))}</span>
              </button>
            ))}
          </div>
          <div className="toolbar-end">
            {matches !== undefined && finder === undefined && <span className="muted small" role="status">{t("graph.matches", { n: matches.size })}</span>}
            <SearchBox value={query} onChange={setQuery} label={t("search.memories")} />
          </div>
        </div>
        <GraphView
          graph={graph}
          emptyNote={extracting === undefined ? undefined : t("memories.extracting", { n: extracting })}
          matches={finder === undefined ? matches : undefined}
          selected={selection === undefined ? undefined : `${selection.kind}:${selection.id}`}
          viewKey="memory" onClear={() => { onSelect(undefined) }}
          onSelect={(node) => {
            if (node.entryId !== undefined) onSelect({ kind: "file", id: node.entryId })
            const memory = node.memoryId === undefined ? undefined : source.memories.find((item) => item.id === node.memoryId)
            if (node.memoryId !== undefined) onSelect({ kind: "memory", id: node.memoryId, ...(memory === undefined ? {} : { memory }) })
          }}
        />
        <GraphLegend graph={graph} />
      </div>
      {withTable && listed.length > 0 && (
        <div className="table-wrap">
          <MemoryTable memories={listed} entries={snapshot.entries} selection={selection} onSelect={onSelect} />
        </div>
      )}
      {finder === undefined
        ? <ListFoot text={memoryFootText(t, complete, needle !== "", source.memories.length, snapshot.memories.length)} board={board} kind="memories" />
        : <FinderFoot finder={finder} text={t("memories.found", { n: tallyText(finder.found) })} />}
    </>
  )
}

/** An empty Space: one line on what this page holds, then the one shared way data gets here. A denied read says only that. */
function LensEmpty({ lens, denied, manages }: { readonly lens: DataLens; readonly denied: boolean; readonly manages: boolean }) {
  const { t } = useI18n()
  if (denied) return <p className="muted board-empty">{t("board.denied.short")}</p>
  return <GetStartedEmpty lead={t(lens === "files" ? "files.purpose" : "memory.purpose")} manages={manages} here={lens === "files" ? "files" : "other"} />
}

/** 三种看法各自的主体：概览页的三个标签和三个单独的页面都用它。 */
export function LensBody({ lens, board, selection, onSelect, withTable = false, manages = true }: {
  readonly lens: DataLens
  /** A Member cannot connect a tool or add content: the empty state tells them whom to ask. */
  readonly manages?: boolean
  readonly board: Board
  readonly selection: Selection | undefined
  readonly onSelect: (selection: Selection | undefined) => void
  readonly withTable?: boolean
}) {
  const { t } = useI18n()
  const { snapshot } = board
  if (board.loading) return <p className="muted board-empty" role="status">{t("common.loading")}</p>
  // A failed read is drawn by `BoardNotice` with its retry, an account without a Space by `SpaceNotice`: an empty Space
  // beside either would say the files are gone, or invite an upload that has nowhere to go.
  if ((board.error !== "" || board.space === undefined) && snapshot.entries.length === 0 && snapshot.memories.length === 0) return null
  if (snapshot.entries.length === 0 && snapshot.memories.length === 0) return <LensEmpty lens={lens} denied={board.denied} manages={manages} />
  if (lens === "files") return <FilesTable board={board} selection={selection} onSelect={onSelect} />
  return <MemoryGraph board={board} selection={selection} onSelect={onSelect} withTable={withTable} />
}

// ---- 删除：选中的文件和目录移到废纸篓，带撤销 ----

type PendingDelete =
  | { readonly kind: "paths"; readonly plan: DeletePlan; readonly atLeast: boolean; readonly trigger: HTMLElement | null }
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
    setPending({ kind: "paths", plan: planDelete(targets, tree), atLeast, trigger })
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
    const onlyFolders = pending.kind === "paths" && files === 0
    panel = (
      <ConfirmPanel
        title={onlyFolders ? t("delete.confirm.folders", { n: pending.plan.targets.length }) : t(pending.kind === "paths" && pending.atLeast ? "delete.confirm.atLeast" : "delete.confirm.title", { n: files })}
        confirmLabel={t("delete.toTrash")}
        returnTo={pending.trigger}
        onCancel={() => { setPending(undefined) }}
        onConfirm={confirm}
      >
        {!onlyFolders && <p>{t("delete.confirm.memories")}</p>}
        <p>{t("delete.confirm.restore")}</p>
      </ConfirmPanel>
    )
  }
  return {
    panel,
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
  return (
    <RelatedMemoriesPanel
      api={api} memoryId={selection.id}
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
  const setSelection = useCallback((next: Selection | undefined) => {
    setSelectionState(next)
    writeParam("select", next === undefined ? undefined : recordParam(next))
    if (next?.kind !== "file") {
      setPreviewing(false)
      setVersionState(undefined)
      writeParam("preview", undefined)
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
  const [tab, setTab] = useState<FilesTab>("files")
  // `?tab=lifecycle` (or `forgotten`) opens that tab: links from the overview and the docs can point at it.
  const [memoryTab, setMemoryTab] = useState<MemoryTab>(() => {
    const asked = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("tab")
    return asked === "lifecycle" || asked === "forgotten" ? asked : "memories"
  })
  // Opening the Profile puts it where the card of a selected memory sits, so the card closes (Memory page only).
  const profileOpen = useMemoryPanels().panels.profile
  const profileWasOpen = useRef(profileOpen)
  useEffect(() => {
    if (profileOpen && !profileWasOpen.current && lens === "memory") setSelection(undefined)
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
  const askPicked = () => { if (permissions.trash === undefined && !flow.busy) flow.ask(targets(), deleteButton.current) }
  // ---- writing files (Files page): the folder new files go to, uploads, the new-folder form, the editor ----
  const transport = useMemo((): Transport => ({ baseUrl: api.baseUrl, fetch: api.fetch }), [api])
  const [folder, setFolder] = useState("/")
  const [writing, setWriting] = useState<"folder" | EditTarget | undefined>(undefined)
  const spaceIdNow = board.space?.id
  useEffect(() => { setFolder("/"); setWriting(undefined) }, [spaceIdNow])
  const reasonAt = (at: string) => writeReason(edition.fileWrites, capabilities, board.space, at)
  const writeBlocked = reasonAt(folder)
  const afterWrite = useCallback(() => { board.reload(); progress.kick() }, [board, progress])
  const uploads = useUploads(transport, afterWrite)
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
  const drop = useDropZone(dropArea && edition.fileWrites, folder, queueFiles, dropArea ? () => { setDropNote(t("files.dropOff")) } : undefined)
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

  return (
    <DataActionsContext.Provider value={actions}>
      <PageHeader
        title={t(TITLES[lens])}
        subtitle={t(lens === "files" ? "files.purpose" : "memory.purpose")}
        action={board.spaces.length > 1
          ? <SpacePicker spaces={board.spaces} current={board.space} onChange={(id) => { setSelection(undefined); setPicked(new Set()); setWriting(undefined); board.setSpace(id) }} />
          : undefined}
      />
      <BoardNotice board={board} />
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
              onClick={() => { setMemoryTab(item); setSelection(undefined) }}
            >
              {item === "lifecycle" ? l("ml.tab") : t(item === "memories" ? "memory.tab" : "forgotten.tab")}
            </button>
          ))}
        </div>
      )}
      {!showTrash && lens !== "memory" && !board.loading && <ProgressStrip state={progress} onRefresh={progress.refresh} />}
      {showForgotten && board.space !== undefined && (
        <div id="memory-panel" role="tabpanel" aria-labelledby="tab-forgotten">
          <Forgotten api={api} space={board.space} notify={setNotice} onChanged={board.reload} />
        </div>
      )}
      {showLifecycle && board.space !== undefined && (
        <div id="memory-panel" role="tabpanel" aria-labelledby="tab-lifecycle">
          <MemoryLife api={api} space={board.space} memories={board.snapshot.memories} features={features} notify={setNotice} onChanged={board.reload} />
        </div>
      )}
      {showForgotten || showLifecycle ? null : showTrash && board.space !== undefined
        ? (
          <div id="files-panel" role="tabpanel" aria-labelledby="tab-trash">
            <Trash api={api} space={board.space} permissions={permissions} notify={setNotice} onChanged={board.reload} />
          </div>
        )
        : (
          <div
            className={`split split-${lens}`}
            {...(filesLens ? { id: "files-panel", role: "tabpanel", "aria-labelledby": "tab-files" } : memoryLens ? { id: "memory-panel", role: "tabpanel", "aria-labelledby": "tab-memories" } : {})}
          >
            <div className={drop.over === undefined ? "split-main" : "split-main is-dropping"} {...drop.handlers}>
              {filesLens && drop.over !== undefined && <p className="drop-hint" aria-hidden="true">{t("files.drop", { folder: drop.over })}</p>}
              {filesLens && writing !== undefined && typeof writing !== "string" && board.space !== undefined && (
                <TextEditor
                  key={writing.kind === "edit" ? `edit:${writing.path}` : `new:${writing.folder}`}
                  transport={transport} spaceId={board.space.id} target={writing}
                  onSaved={(_receipt, path) => { setFolder(dirOf(path)); afterWrite() }}
                  onClose={() => { setWriting(undefined) }}
                />
              )}
              {/* Drawn from the first frame (the edition decides it, not a response): disabled until the Space is known. */}
              {previewOpen && (selectedEntry === undefined
                ? (
                  <div className="row">
                    {lookup.failure === undefined
                      ? <p className="muted small" role="status">{t("common.loading")}</p>
                      : <ReadError error={lookup.failure} retry={lookup.retry} onGone={closePreview} />}
                    <button type="button" className="button button-small button-quiet" onClick={closePreview}>{t("preview.back")}</button>
                  </div>
                )
                : <FilePreview api={api} entry={selectedEntry} version={version} onVersion={setVersion} onClose={closePreview} />)}
              {filesLens && !previewOpen && (writing === undefined || writing === "folder") && (
                <WriteBar
                  folder={folder} onFolder={setFolder} reason={writeBlocked} ready={board.space !== undefined}
                  onFiles={(files) => { queueFiles(files, folder) }}
                  onNewFolder={() => { setWriting("folder") }}
                  onNewFile={() => { setWriting({ kind: "new", folder }) }}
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
                  uploads={uploads}
                  onOpen={(item) => {
                    const entryId = item.receipt?.entryId
                    if (entryId !== undefined && entryId !== "") setSelection({ kind: "file", id: entryId })
                  }}
                />
              )}
              {filesLens && picked.size > 0 && (
                <div className="pick-bar" role="region" aria-label={t("pick.bar")}>
                  <span>{t("pick.count", { n: picked.size })}</span>
                  <button
                    ref={deleteButton} type="button" className="button button-small button-quiet"
                    disabled={permissions.trash !== undefined || flow.busy} aria-describedby={permissions.trash === undefined ? undefined : "pick-perm"}
                    onClick={askPicked}
                  >
                    {t("delete.toTrash")}
                  </button>
                  <button type="button" className="button button-small button-quiet" onClick={() => { setPicked(new Set()) }}>{t("pick.clear")}</button>
                  {permissions.trash !== undefined && <span id="pick-perm" className="muted small">{t(permissions.trash)}</span>}
                </div>
              )}
              {flow.panel}
              {filesLens && !previewOpen && !board.loading && writing === undefined && (
                <RecentChanges entries={board.snapshot.entries} onOpen={(entry) => { setSelection({ kind: "file", id: entry.id, entry }) }} />
              )}
              {previewOpen || (filesLens && writing !== undefined && typeof writing !== "string")
                ? null
                : filesLens && !board.loading && (board.snapshot.entries.length > 0 || board.snapshot.tree.some((item) => item.kind === "dir"))
                  ? (
                    <FilesTable
                      board={board} selection={selection} onSelect={setSelection} onOpen={edition.fileReads ? openPreview : undefined} picked={picked} onPick={setPicked} onDeleteKey={askPicked}
                      filter={fileFilter} onFilter={(next) => { setFileFilter(next); setPicked(new Set()); syncStateToLocation(next.state) }} failed={facts.failed}
                      folder={folder} onFolder={setFolder}
                    />
                  )
                  : <LensBody lens={lens} board={board} selection={selection} onSelect={setSelection} withTable manages={manages} />}
            </div>
            {memoryLens && (
              <ProfilePanel
                api={api} spaceId={board.space?.id}
                onOpen={(id) => { const memory = board.snapshot.memories.find((item) => item.id === id); setSelection({ kind: "memory", id, ...(memory === undefined ? {} : { memory }) }) }}
              />
            )}
            {!previewOpen && (
              <Detail
                board={board} selection={selection} onSelect={setSelection} notify={setNotice}
                action={<><DetailChain board={board} selection={selection} />{selection?.kind === "file" && <FileHistory api={api} entryId={selection.id} {...(preview === undefined || selectedEntry === undefined ? {} : { onOpenVersion: (versionId: string) => { openPreview(selectedEntry, versionId) } })} />}</>}
                footer={<DetailRelated api={api} board={board} selection={selection} onSelect={setSelection} />}
              />
            )}
          </div>
        )}
      <NoticeBar notice={notice} onClose={closeNotice} />
    </DataActionsContext.Provider>
  )
}
