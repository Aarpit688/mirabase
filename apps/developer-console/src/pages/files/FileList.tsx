/**
 * The list of the Files page in its Folders and Flat views: the columns (Name, Summary, Modified), the Summary cell,
 * the drop target, and the small form the page draws in the place of its filter bar (`Move` on ticked rows, `New
 * folder`).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"

import type { Api } from "../../api.ts"
import { previewKindOf } from "../../file-read.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import { officeFormatOf } from "../../office/office-format.ts"
import { failureReasonText } from "../../processing.ts"
import { queryText } from "../../routes.ts"
import { useDropZone } from "../../shell/drop.ts"
import { notify } from "../../shell/notice-store.ts"
import { modalityOf, type Entry } from "../../space-data.ts"
import { tallyText } from "../../tally.ts"
import { ageText } from "../../time.ts"
import { folderOf, joinPath, makeFolder, nameProblem } from "../../upload.ts"
import { isComposing } from "../../x/composing.ts"
import { reasonOfError } from "../../x/errors.ts"
import { List, type Column, type ListMore } from "../../x/List.tsx"
import { hrefOf } from "../../x/open.ts"
import { parsedSummary } from "../../x/parsed.ts"
import { StageMeter } from "../../x/StageMeter.tsx"
import type { BoardState, IconName } from "../../x/types.ts"
import { crumbOf, folderPath, folderText, LOOSE_ID, nameOf, nextSort, summaryOf, type FileRow, type FilesAddress, type PageForm } from "./files-model.ts"
import { FILES_STRINGS, type FilesKey } from "./strings.ts"

type Say = (key: FilesKey, values?: Readonly<Record<string, string | number>>) => string

/**
 * The Summary cell of a row. A file: the stage, the failure, the summary, or the parsed counts, in that order. A
 * folder: how many files it holds, after how many of them failed.
 */
export function SummaryCell({ row }: { readonly row: FileRow }) {
  const s = useStrings(FILES_STRINGS)
  const { t, language } = useI18n()
  if (row.kind === "dir") {
    if (row.busy === true) return <span>{t("common.loading")}</span>
    if (row.unread === true) return <span className="x-f-bad">{s("f.folderFailed")}</span>
    const count = row.count === undefined ? undefined : { n: tallyText(row.count, language) }
    return (
      <>
        {row.failed !== undefined && <span className="x-f-bad">{s("f.failedInside", { n: tallyText(row.failed, language) })}</span>}
        {count !== undefined && <span className="x-f-held">{s(row.loose === true ? "f.count" : "f.inFolder", count)}</span>}
      </>
    )
  }
  const summary = summaryOf(row)
  switch (summary.kind) {
    case "stage": return <StageMeter step={summary.step} label={t(summary.label)} />
    case "failed": return <span className="x-f-bad" title={failureReasonText(summary.code, language)}>{s("f.failedReason", { reason: failureReasonText(summary.code, language) })}</span>
    case "text": return <span title={summary.text}>{summary.text}</span>
    case "parsed": return <span>{parsedSummary(row.entry.knowledge.parsed, modalityOf(row.entry), t, language)}</span>
    case "none": return null
  }
}

/**
 * The icon of a row: a folder, a table for rows and columns, a PDF, an image, a document otherwise.
 */
export function iconOfRow(row: Pick<FileRow, "kind" | "entry">): IconName {
  if (row.kind === "dir") return "folder"
  // What has no path is named by what it is: a conversation.
  if (row.entry.file === null && modalityOf(row.entry) === "chat") return "ask"
  const kind = previewKindOf(row.entry)
  return kind === "table" || officeFormatOf(row.entry.file?.media_type ?? "", row.entry.file?.path ?? "") === "xlsx" ? "table" : kind === "pdf" ? "pdf" : kind === "image" ? "image" : "file"
}

export function FileList(p: {
  readonly rows: readonly FileRow[]
  readonly state: BoardState
  readonly address: FilesAddress
  /** The parameters a link of the list keeps: the Space, the view and the filters. */
  readonly keep: URLSearchParams
  /** The rows are a tree of folders (the Folders view without a filter). */
  readonly tree: boolean
  readonly openId: string | undefined
  readonly ticked: ReadonlySet<string>
  readonly onTick: (ids: ReadonlySet<string>) => void
  readonly menuOf: (entry: Entry) => ReactNode
  readonly onFocusRow: (row: FileRow | undefined) => void
  readonly focusId: string | undefined
  /** Opens or closes a folder by its path; `LOOSE_ID` for the row `Not in a folder`. */
  readonly onToggle: (path: string) => void
  readonly more: ListMore | undefined
  /** Files can be added here: the list takes a drop. */
  readonly canAdd: boolean
  /** Why not, in words, said when a file is dropped all the same. */
  readonly refusedReason: string | undefined
  readonly onDropFiles: (files: readonly File[], folder: string) => void
  readonly onSort: (sort: string | undefined) => void
  readonly onClear: () => void
}) {
  const s = useStrings(FILES_STRINGS)
  const { language } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const byId = useMemo(() => new Map(p.rows.map((row) => [row.id, row])), [p.rows])

  // A drop lands in the folder row under the pointer, in the folder of a file row, else in the folder in view.
  const stamp = (target: EventTarget | null) => {
    const line = target instanceof Element ? target.closest<HTMLElement>("tr[data-row]") : null
    const row = line === null ? undefined : byId.get(line.dataset["row"] ?? "")
    // What has no path is in no folder: a drop on it lands in the folder in view.
    if (line === null || row === undefined || row.path === "" || line.dataset["dropFolder"] !== undefined) return
    line.dataset["dropFolder"] = row.kind === "dir" ? row.path : folderOf(row.path)
  }
  const drop = useDropZone(
    p.canAdd, p.address.path,
    (files, folder, folders) => {
      if (folders > 0) notify({ tone: "bad", text: s("f.dock.folders", { n: folders }) })
      p.onDropFiles(files, folder)
    },
    p.refusedReason === undefined ? undefined : () => { notify({ tone: "bad", text: s("f.dock.refused", { reason: p.refusedReason ?? "" }) }) },
  )
  // While files are dragged the folder they would land in is outlined; the dock names it once they are dropped.
  const over = drop.over
  useEffect(() => {
    const root = box.current
    if (root === null || over === undefined) return
    const line = root.querySelector<HTMLElement>(`tr[data-row="${CSS.escape(`dir:${over}`)}"]`)
    line?.setAttribute("data-drop-over", "true")
    return () => { line?.removeAttribute("data-drop-over") }
  }, [over])

  const sorted = p.address.sort
  const columns = useMemo((): Column<FileRow>[] => [
    { id: "summary", head: s("f.col.summary"), width: "minmax(0, 3fr)", hideBelow: 560, phone: "line", cell: (row) => <SummaryCell row={row} /> },
    {
      id: "modified", head: s("f.col.modified"), width: "76px", align: "end", phone: "side",
      cell: (row) => (row.modified === undefined || row.modified === "" ? null : <span className="x-num" title={new Date(row.modified).toLocaleString(language)}>{ageText(row.modified, language)}</span>),
      sort: { dir: sorted === "newest" ? "desc" : sorted === "oldest" ? "asc" : undefined, onSort: () => { p.onSort(nextSort(p.address.view, sorted)) } },
    },
  ], [s, language, sorted, p.address.view, p.onSort])

  const idOf = useCallback((row: FileRow) => row.id, [])
  const nameOfRow = useCallback((row: FileRow) => row.name, [])
  const href = useCallback((row: FileRow): string => {
    if (row.loose === true) return `/files${queryText(p.keep)}`
    if (row.kind === "dir") {
      const next = new URLSearchParams(p.keep)
      next.set("path", `${row.path}/`)
      return `/files${queryText(next)}`
    }
    return row.id.startsWith("path:") ? `/files${queryText(p.keep)}` : hrefOf("/files", { kind: "file", id: row.id }, p.keep)
  }, [p.keep])
  const folders = p.tree ? p.rows.filter((row) => row.kind === "dir" && row.level === 0 && row.loose !== true).length : 0
  const toggle = (row: FileRow) => { p.onToggle(row.loose === true ? LOOSE_ID : row.path) }

  return (
    <div
      ref={box} className="x-f-list" data-over={over === undefined ? undefined : over === p.address.path ? "here" : "row"}
      onDragEnterCapture={(event) => { stamp(event.target) }} onDragOverCapture={(event) => { stamp(event.target) }} {...drop.handlers}
      onClickCapture={(event) => {
        // A folder's name opens and closes it, as the rest of its row does; with a modifier key the link is the browser's.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return
        const link = event.target.closest("a.x-row-link")
        const row = byId.get(link?.closest<HTMLElement>("tr[data-row]")?.dataset["row"] ?? "")
        if (link === null || row === undefined) return
        if (row.kind === "dir") { event.preventDefault(); event.stopPropagation(); toggle(row) }
        else if (row.id.startsWith("path:")) { event.preventDefault(); event.stopPropagation() }
      }}
    >
      <List
        rows={p.rows} idOf={idOf} nameOf={nameOfRow} hrefOf={href} columns={columns} label={s("f.title")}
        {...(p.tree ? { tree: { levelOf: (row: FileRow) => row.level, expanded: (row: FileRow) => (row.kind === "dir" ? row.expanded === true : undefined), toggle } } : {})}
        openId={p.openId} selected={p.ticked} onSelect={p.onTick} state={p.state} more={p.more}
        iconOf={iconOfRow}
        afterName={(row) => (row.kind === "dir" || p.tree || row.path === "" || crumbOf(row.path) === "/" ? null : <span className="x-row-after x-f-where">{crumbOf(row.path)}</span>)}
        menuOf={(row) => p.menuOf(row.entry)} onFocusRow={p.onFocusRow} focusId={p.focusId}
        foot={folders > 0 ? <span>{s("f.folders", { n: folders })}</span> : undefined}
      />
    </div>
  )
}

/** One field with its button, for a verb that needs a name or a folder: Enter saves, Escape leaves. */
export function PathForm({ label, initial, save, validate, onSave, onCancel, mono = true }: {
  readonly label: string
  readonly initial: string
  /** The button: the verb (`Rename`, `Move`, `Create folder`). */
  readonly save: string
  /** Why the value cannot be used, in words; `undefined` when it can. */
  readonly validate: (value: string) => string | undefined
  /** Does it; a failure is thrown and shown under the field. */
  readonly onSave: (value: string) => Promise<void>
  readonly onCancel: () => void
  readonly mono?: boolean
}) {
  const { t, language } = useI18n()
  const [value, setValue] = useState(initial)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  useEffect(() => { field.current?.focus(); field.current?.select() }, [])
  const submit = async () => {
    const reason = validate(value)
    if (reason !== undefined) { setProblem(reason); field.current?.focus(); return }
    setBusy(true)
    try {
      await onSave(value)
    } catch (error) {
      setProblem(reasonOfError(error, t, language))
      setBusy(false)
      field.current?.focus()
    }
  }
  return (
    <form
      className="x-f-form" aria-busy={busy}
      onSubmit={(event) => { event.preventDefault(); void submit() }}
      onKeyDown={(event) => {
        // Enter and Escape that end an input method's composition belong to it, not to the form.
        if (isComposing(event)) { if (event.key === "Enter") event.preventDefault(); return }
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel() }
      }}
    >
      <label htmlFor={id}>{label}</label>
      <input
        ref={field} id={id} className={mono ? "x-mono" : undefined} value={value} autoComplete="off" spellCheck={false} aria-invalid={problem !== undefined}
        aria-describedby={problem === undefined ? undefined : `${id}-problem`} onChange={(event) => { setValue(event.target.value); setProblem(undefined) }}
      />
      <button type="submit" className="x-button" data-primary="true" disabled={busy}>{save}</button>
      <button type="button" className="x-button" onClick={onCancel}>{t("common.cancel")}</button>
      {problem !== undefined && <span id={`${id}-problem`} className="x-f-problem" role="alert">{problem}</span>}
    </form>
  )
}

/** Why a name cannot be given to a file or folder, in words. */
export function nameReason(s: Say, name: string): string | undefined {
  const problem = nameProblem(name.trim())
  return problem === undefined ? undefined : s(`f.name.${problem}`)
}

/** Why a value is not a folder path, in words: it starts with a slash and every part is a usable name. */
export function folderReason(s: Say, value: string): string | undefined {
  const path = value.trim()
  if (!path.startsWith("/")) return s("f.folder.invalid")
  for (const part of folderPath(path).split("/").slice(1)) {
    if (part === "" && path !== "/") return s("f.folder.invalid")
    const reason = part === "" ? undefined : nameReason(s, part)
    if (reason !== undefined) return reason
  }
  return undefined
}

/** The page's form, in the place of the filter bar: `Move` for ticked rows, `New folder`. */
export function PageFormBar({ api, spaceId, form, onDone }: {
  readonly api: Api
  readonly spaceId: string
  readonly form: PageForm
  /** `reload`: something was written, so the list is read again. */
  readonly onDone: (reload: boolean) => void
}) {
  const s = useStrings(FILES_STRINGS)
  if (form.kind === "folder") {
    return (
      <div className="x-selectionbar x-f-formbar">
        <PathForm
          label={s("f.newFolder", { folder: folderText(form.parent) })} initial="" save={s("f.newFolderSave")}
          validate={(value) => nameReason(s, value)} onCancel={() => { onDone(false) }}
          onSave={async (value) => {
            const path = joinPath(form.parent, value.trim())
            await makeFolder({ baseUrl: api.baseUrl, fetch: api.fetch }, spaceId, path)
            notify({ text: s("f.folderCreated", { folder: folderText(path) }) })
            onDone(true)
          }}
        />
      </div>
    )
  }
  const first = form.items[0]
  return (
    <div className="x-selectionbar x-f-formbar">
      <PathForm
        label={s("f.move")} initial={first?.file === null || first === undefined ? "/" : folderOf(first.file.path)} save={s("f.moveSave")}
        validate={(value) => folderReason(s, value)} onCancel={() => { onDone(false) }}
        onSave={async (value) => {
          const folder = folderPath(value.trim())
          const moves = form.items.filter((entry) => entry.file !== null).map((entry) => ({ op: "move" as const, from: entry.file?.path ?? "", to: joinPath(folder, nameOf(entry)) })).filter((move) => move.from !== move.to)
          if (moves.length > 0) await api.treeOperations(spaceId, moves)
          notify({ text: s("f.moved", { folder: folderText(folder) }) })
          onDone(moves.length > 0)
        }}
      />
    </div>
  )
}
