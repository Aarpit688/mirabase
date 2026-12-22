/**
 * Writing files from the Files page: the bar above the list (the folder you are in, Upload, New folder, New file), the
 * list of uploads with each file's progress and outcome, the new-folder form, the text editor and the drop zone.
 *
 * The requests are in `upload.ts` and `text-edit.ts`. Whether the actions are offered is decided before anything loads
 * (the edition, `Edition.fileWrites`) and narrowed by what the key may do (`writeReason`): an action that would return 403
 * is drawn disabled with the reason, never left to fail.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react"

import { ApiError, type Capability, type Space } from "./api.ts"
import { useI18n, type MessageKey } from "./i18n.ts"
import { NextLink } from "./modules/kit/AppLink.tsx"
import { formatBytes } from "./snippets.ts"
import {
  NotEditableError, TEXT_EDIT_MAX_BYTES, isConflict, newFileType, openText, saveText, type NotEditable, type OpenedText,
} from "./text-edit.ts"
import { ConfirmButton, useErrorText } from "./ui.tsx"
import { useUnsavedWork } from "./unsaved.ts"
import {
  PUT_MAX_BYTES, folderOf, isExists, isWithin, joinPath, makeFolder, nameProblem, needsUpload, uploadFile,
  type NameProblem, type Transport, type WriteReceipt,
} from "./upload.ts"

// ---- who may write ----

/**
 * Why the console cannot add files in `folder` of this Space, or `undefined` when it can. `adds`: whether this console
 * adds content at all (`addsContent`). Capabilities not read yet count as allowed (the server still decides), the same as
 * the delete buttons (`permissionsFor`).
 */
export function writeReason(
  adds: boolean, capabilities: readonly Capability[] | undefined,
  space: Pick<Space, "access_role" | "write_root"> | undefined, folder: string,
): MessageKey | undefined {
  if (!adds) return "perm.fileWritesKey"
  if (capabilities !== undefined && !capabilities.includes("knowledge:write")) return "perm.needWrite"
  if (space?.access_role === "viewer") return "perm.viewer"
  if (space?.write_root !== undefined && !isWithin(folder, space.write_root)) return "perm.outsideWriteRoot"
  return undefined
}

const NAME_PROBLEM: Readonly<Record<NameProblem, MessageKey>> = {
  empty: "name.empty", slash: "name.slash", dots: "name.dots", control: "name.control", long: "name.long",
}

/** Errors of a write in words that fit the place they show up in (an upload row, the editor, the folder form). */
function useWriteErrorText(): (error: unknown) => string {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  return useCallback((error: unknown) => {
    if (error instanceof ApiError) {
      if (error.code === "store_unreachable") return t("upload.storeUnreachable", { limit: formatBytes(PUT_MAX_BYTES, language) })
      if (error.status === 413) return t("upload.tooLarge")
      if (error.code === "outside_write_root") return t("perm.outsideWriteRoot")
      if (error.code === "proposal_required") return t("upload.proposalRequired")
      if (error.code === "path_conflict") return t("folder.conflict")
    }
    return errorText(error)
  }, [t, errorText])
}

// ---- uploads ----

export type UploadState = "queued" | "sending" | "done" | "exists" | "failed"

export type UploadItem = {
  readonly id: number
  readonly spaceId: string
  readonly file: File
  readonly path: string
  readonly state: UploadState
  /** Bytes sent of the whole file. */
  readonly sent: number
  readonly error?: string
  /** A name the API would refuse: not sent at all. */
  readonly problem?: NameProblem
  /** Trying again cannot help (the file is too large for this console). */
  readonly final?: boolean
  readonly receipt?: WriteReceipt
  /** Replace a file that is already at the path (set by "Replace"). */
  readonly replace: boolean
}

export type Uploads = {
  readonly items: readonly UploadItem[]
  /** Queues these files for `folder` of the Space. */
  readonly add: (files: readonly File[], spaceId: string, folder: string) => void
  readonly retry: (id: number, replace: boolean) => void
  readonly clear: () => void
  readonly busy: boolean
}

/**
 * The upload queue: one file at a time (a Space takes a few writes at once, and one at a time keeps the order the files
 * were chosen in). `onWritten` runs after each file that was written, so the list and the processing strip catch up.
 * `maxBytes`: the largest file this console sends (a console that only adds files sends one request per file, never an
 * upload in parts); a larger one is refused here, with the way that takes it.
 */
export function useUploads(transport: Transport, onWritten: (item: UploadItem) => void, maxBytes = Number.POSITIVE_INFINITY): Uploads {
  const { t, language } = useI18n()
  const [items, setItems] = useState<readonly UploadItem[]>([])
  const running = useRef(false)
  const next = useRef(1)
  const written = useRef(onWritten)
  written.current = onWritten
  const errorText = useWriteErrorText()
  const update = (id: number, change: Partial<UploadItem>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...change } : item)))
  }

  useEffect(() => {
    if (running.current) return
    const item = items.find((candidate) => candidate.state === "queued")
    if (item === undefined) return
    running.current = true
    update(item.id, { state: "sending", sent: 0 })
    uploadFile(transport, item.spaceId, item.path, item.file, {
      replace: item.replace,
      onProgress: (sent) => { update(item.id, { sent }) },
    }).then((receipt) => {
      const done = { ...item, state: "done" as const, sent: item.file.size, receipt }
      update(item.id, { state: "done", sent: item.file.size, receipt })
      written.current(done)
    }, (error: unknown) => {
      if (isExists(error)) update(item.id, { state: "exists" })
      else update(item.id, { state: "failed", error: errorText(error) })
    }).finally(() => {
      running.current = false
      // Wakes the effect for the next queued file.
      setItems((current) => [...current])
    })
  }, [items, transport, errorText])

  const add = useCallback((files: readonly File[], spaceId: string, folder: string) => {
    const added = files.map((file): UploadItem => {
      const problem = nameProblem(file.name)
      const tooLarge = file.size > maxBytes
      const id = next.current
      next.current += 1
      return {
        id, spaceId, file, path: joinPath(folder, file.name), state: problem === undefined && !tooLarge ? "queued" : "failed", sent: 0, replace: false,
        ...(problem !== undefined ? { problem } : tooLarge ? { error: t("upload.tooLargeHere", { limit: formatBytes(maxBytes, language) }), final: true } : {}),
      }
    })
    setItems((current) => [...current, ...added])
  }, [maxBytes, t, language])
  const retry = useCallback((id: number, replace: boolean) => {
    setItems((current) => current.map((item) => {
      if (item.id !== id) return item
      const { error: _error, ...rest } = item
      return { ...rest, state: "queued", sent: 0, replace }
    }))
  }, [])
  const clear = useCallback(() => {
    setItems((current) => current.filter((item) => item.state === "queued" || item.state === "sending"))
  }, [])
  const busy = items.some((item) => item.state === "queued" || item.state === "sending")
  useUnsavedWork(busy, t("unsaved.leave"))
  return { items, add, retry, clear, busy }
}

/** One line per file: name, where it goes, a bar while it is sent, then what happened and what can be done about it. */
export function UploadList({ uploads, onOpen, replaces = true, next = true }: {
  readonly uploads: Uploads
  /** Opens a written file's card (its processing stage is there). */
  readonly onOpen: (item: UploadItem) => void
  /** Whether this console may replace a file that is there; without it a taken name is only reported. */
  readonly replaces?: boolean
  /** Whether to name the next step once files are written. Off where the block around the list has its own. */
  readonly next?: boolean
}) {
  const { t, language } = useI18n()
  const { items } = uploads
  if (items.length === 0) return null
  const done = items.filter((item) => item.state === "done").length
  const settled = !uploads.busy
  const stateText = (item: UploadItem): string => {
    if (item.state === "queued") return t("upload.queued")
    if (item.state === "sending") return needsUpload(item.file.size) ? t("upload.sendingParts", { sent: formatBytes(item.sent, language), total: formatBytes(item.file.size, language) }) : t("upload.sending")
    if (item.state === "exists") return t("upload.exists")
    if (item.state === "failed") return item.problem !== undefined ? t(NAME_PROBLEM[item.problem]) : item.error ?? t("upload.failed")
    if (item.receipt?.proposal === true) return t("upload.proposal")
    return item.receipt?.created === false ? t("upload.unchanged") : t("upload.done")
  }
  return (
    <section className="upload-list" aria-label={t("upload.title")}>
      <header className="upload-head">
        <h2>{t("upload.title")}</h2>
        <span className="muted small" role="status" aria-live="polite">{t("upload.summary", { done, total: items.length })}</span>
        <span className="upload-head-end">
          {next && settled && done > 0 && <NextLink href="/?start=ask">{t("upload.next")}</NextLink>}
          {settled && <button type="button" className="button button-small button-quiet" onClick={uploads.clear}>{t("upload.clear")}</button>}
        </span>
      </header>
      <ul>
        {items.map((item) => {
          const percent = item.file.size === 0 ? 100 : Math.round((item.sent / item.file.size) * 100)
          return (
            <li key={item.id} className="upload-row" data-state={item.state}>
              <span className="upload-name" title={item.path}>{item.file.name}<span className="muted small">{folderOf(item.path)}</span></span>
              <span className="small num muted">{formatBytes(item.file.size, language)}</span>
              {item.state === "sending"
                ? (
                  <span className="upload-bar" role="progressbar" aria-label={item.file.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                    <i style={{ width: `${String(percent)}%` }} />
                  </span>
                )
                : null}
              <span className={item.state === "failed" || item.state === "exists" ? "small upload-state note-error-text" : "small upload-state"}>{stateText(item)}</span>
              <span className="upload-actions">
                {item.state === "exists" && replaces && <button type="button" className="button button-small button-quiet" onClick={() => { uploads.retry(item.id, true) }}>{t("upload.replace")}</button>}
                {item.state === "failed" && item.problem === undefined && item.final !== true && (
                  <button type="button" className="button button-small button-quiet" onClick={() => { uploads.retry(item.id, item.replace) }}>{t("common.retry")}</button>
                )}
                {item.state === "done" && item.receipt !== undefined && item.receipt.entryId !== "" && (
                  <button type="button" className="button button-small button-quiet" onClick={() => { onOpen(item) }}>{t("upload.open")}</button>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// ---- the bar: where you are and what you can do here ----

/** The folder as a row of links, `/` first: each part opens that folder. */
export function FolderPath({ folder, onFolder }: { readonly folder: string; readonly onFolder: (folder: string) => void }) {
  const { t } = useI18n()
  const parts = folder === "/" ? [] : folder.split("/").slice(1)
  return (
    <nav className="folder-path" aria-label={t("files.folderLabel")}>
      <span className="folder-path-key">{t("files.folderLabel")}</span>
      <button type="button" className="folder-crumb" aria-current={parts.length === 0 ? "location" : undefined} onClick={() => { onFolder("/") }}>/</button>
      {parts.map((part, index) => {
        const path = `/${parts.slice(0, index + 1).join("/")}`
        const last = index === parts.length - 1
        return (
          <span key={path} className="folder-path-part">
            <button type="button" className="folder-crumb" aria-current={last ? "location" : undefined} onClick={() => { onFolder(path) }}>{part}</button>
            {!last && <span aria-hidden="true">/</span>}
          </span>
        )
      })}
    </nav>
  )
}

/**
 * Above the file list: the folder new files go to, then Upload (the page's one solid action), New folder and New file.
 * Drawn the same in every state; when the console cannot write here the buttons are disabled and the reason is beside them.
 * Without `onNewFolder` (a console that only adds files) there is no New folder: writing a file creates its folders.
 */
export function WriteBar({ folder, onFolder, reason, ready = true, onFiles, onNewFolder, onNewFile }: {
  readonly folder: string
  readonly onFolder: (folder: string) => void
  readonly reason: MessageKey | undefined
  /** False while the Space is not known yet: the buttons are there, disabled, without a reason. */
  readonly ready?: boolean
  readonly onFiles: (files: readonly File[]) => void
  readonly onNewFolder?: (() => void) | undefined
  readonly onNewFile: () => void
}) {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const reasonId = useId()
  const disabled = reason !== undefined || !ready
  const described = reason !== undefined ? reasonId : undefined
  return (
    <div className="write-bar">
      <FolderPath folder={folder} onFolder={onFolder} />
      <div className="write-bar-actions">
        <input
          ref={input} type="file" multiple hidden tabIndex={-1} aria-hidden="true"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ""
            if (files.length > 0) onFiles(files)
          }}
        />
        <button type="button" className="button button-small button-primary" disabled={disabled} aria-describedby={described} onClick={() => { input.current?.click() }}>
          {t("files.upload")}
        </button>
        {onNewFolder !== undefined && (
          <button type="button" className="button button-small button-quiet" disabled={disabled} aria-describedby={described} onClick={onNewFolder}>{t("files.newFolder")}</button>
        )}
        <button type="button" className="button button-small button-quiet" disabled={disabled} aria-describedby={described} onClick={onNewFile}>{t("files.newFile")}</button>
      </div>
      {reason !== undefined && <p id={reasonId} className="muted small write-bar-reason">{t(reason)}</p>}
    </div>
  )
}

// ---- new folder ----

/** One field and two buttons: the folder is created under the current one (missing parents too). */
export function NewFolderForm({ transport, spaceId, folder, onCreated, onCancel }: {
  readonly transport: Transport
  readonly spaceId: string
  readonly folder: string
  readonly onCreated: (path: string) => void
  readonly onCancel: () => void
}) {
  const { t } = useI18n()
  const errorText = useWriteErrorText()
  const [name, setName] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { field.current?.focus() }, [])
  const create = async () => {
    const trimmed = name.trim()
    const problem = nameProblem(trimmed)
    if (problem !== undefined) {
      setError(t(NAME_PROBLEM[problem]))
      return
    }
    setBusy(true)
    setError("")
    const path = joinPath(folder, trimmed)
    try {
      await makeFolder(transport, spaceId, path)
      onCreated(path)
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="inline-form" aria-label={t("files.newFolder")}
      onSubmit={(event) => { event.preventDefault(); void create() }}
      onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.stopPropagation(); onCancel() } }}
    >
      <label className="field">
        <span>{t("folder.name", { folder })}</span>
        <input ref={field} value={name} autoComplete="off" spellCheck={false} disabled={busy} aria-invalid={error !== ""} onChange={(event) => { setName(event.target.value); setError("") }} />
      </label>
      <div className="row">
        <button type="submit" className="button button-small" disabled={busy}>{t("folder.create")}</button>
        <button type="button" className="button button-small button-quiet" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
      {error !== "" && <p className="field-error" role="alert">{error}</p>}
    </form>
  )
}

// ---- the editor ----

export type EditTarget = { readonly kind: "edit"; readonly path: string } | { readonly kind: "new"; readonly folder: string }

const NOT_EDITABLE: Readonly<Record<NotEditable, MessageKey>> = {
  too_large: "editor.tooLarge", not_text: "editor.notText", mixed_line_endings: "editor.mixed",
}

/**
 * The editor takes the list's place while it is open: the file's path, its text, Save (the one solid action here) and
 * Close. Saving an opened file sends `If-Match`; when the file changed in between the save is refused and the text
 * stays in the box until "Reload file" replaces it with the latest version. A new file is created only where no file is.
 */
export function TextEditor({ transport, spaceId, target, onSaved, onClose }: {
  readonly transport: Transport
  readonly spaceId: string
  readonly target: EditTarget
  readonly onSaved: (receipt: WriteReceipt, path: string) => void
  readonly onClose: () => void
}) {
  const { t, language } = useI18n()
  const errorText = useWriteErrorText()
  const [opened, setOpened] = useState<OpenedText | undefined>(undefined)
  const [loading, setLoading] = useState(target.kind === "edit")
  const [blocked, setBlocked] = useState<string>("")
  const [text, setText] = useState("")
  const [name, setName] = useState("")
  const [saved, setSaved] = useState("")
  const [status, setStatus] = useState<{ readonly text: string; readonly tone: "info" | "error"; readonly conflict?: boolean } | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const path = target.kind === "edit" ? target.path : opened?.path ?? joinPath(target.folder, name.trim())

  const load = useCallback(async (editPath: string) => {
    setLoading(true)
    setBlocked("")
    try {
      const file = await openText(transport, spaceId, editPath)
      setOpened(file)
      setText(file.text)
      setSaved(file.text)
      setStatus(undefined)
    } catch (caught) {
      setBlocked(caught instanceof NotEditableError ? t(NOT_EDITABLE[caught.reason]) : errorText(caught))
    } finally {
      setLoading(false)
    }
  }, [transport, spaceId, t, errorText])

  useEffect(() => { if (target.kind === "edit") void load(target.path) }, [target, load])
  useLayoutEffect(() => {
    if (loading) return
    if (target.kind === "new" && opened === undefined) nameField.current?.focus()
    else area.current?.focus()
  }, [loading, target.kind, opened])

  const dirty = text !== saved || (target.kind === "new" && opened === undefined)
  useUnsavedWork(text !== saved, t("unsaved.leave"))
  const save = async () => {
    if (busy) return
    if (target.kind === "new" && opened === undefined) {
      const problem = nameProblem(name.trim())
      if (problem !== undefined) {
        setStatus({ text: t(NAME_PROBLEM[problem]), tone: "error" })
        return
      }
    }
    setBusy(true)
    setStatus({ text: t("editor.saving"), tone: "info" })
    try {
      const receipt = await saveText(transport, spaceId, path, text, opened, newFileType(name))
      if (receipt.proposal) {
        setStatus({ text: t("editor.proposal"), tone: "info" })
      } else {
        // The next save replaces what was just written, at its new ETag.
        const mediaType = opened?.mediaType ?? newFileType(name)
        setOpened({ text, eol: opened?.eol ?? "\n", bom: opened?.bom ?? false, path, etag: receipt.etag, mediaType })
        setSaved(text)
        setStatus({ text: receipt.created ? t("editor.saved", { path }) : t("editor.unchanged"), tone: "info" })
        onSaved(receipt, path)
      }
    } catch (caught) {
      if (isConflict(caught)) {
        setStatus(opened === undefined ? { text: t("editor.exists"), tone: "error" } : { text: t("editor.conflict"), tone: "error", conflict: true })
      } else {
        setStatus({ text: errorText(caught), tone: "error" })
      }
    } finally {
      setBusy(false)
    }
  }

  let body: ReactNode
  if (loading) body = <p className="muted small" role="status">{t("common.loading")}</p>
  else if (blocked !== "") body = <p className="note note-error small" role="alert">{blocked}</p>
  else {
    body = (
      <>
        {target.kind === "new" && opened === undefined && (
          <label className="field editor-name">
            <span>{t("editor.name", { folder: target.folder })}</span>
            <input ref={nameField} value={name} autoComplete="off" spellCheck={false} placeholder="notes.md" disabled={busy} onChange={(event) => { setName(event.target.value); setStatus(undefined) }} />
          </label>
        )}
        <label className="field editor-field">
          <span className="visually-hidden">{t("editor.content")}</span>
          <textarea
            ref={area} className="editor-text" value={text} spellCheck={false} disabled={busy}
            onChange={(event) => { setText(event.target.value) }}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { event.preventDefault(); void save() }
            }}
          />
        </label>
      </>
    )
  }
  const limit = formatBytes(TEXT_EDIT_MAX_BYTES, language)
  return (
    <section
      className="editor" aria-label={target.kind === "edit" ? t("editor.title", { path: target.path }) : t("editor.newTitle", { folder: target.folder })}
      onKeyDown={(event) => { if (event.key === "Escape" && !busy && !dirty) { event.stopPropagation(); onClose() } }}
    >
      <header className="editor-head">
        <h2><span className="muted">{t(target.kind === "edit" || opened !== undefined ? "editor.editing" : "editor.creating")}</span> <code>{target.kind === "edit" || opened !== undefined ? path : joinPath(target.folder, name.trim() === "" ? "…" : name.trim())}</code></h2>
        {dirty && !loading && blocked === "" && <span className="muted small">{t("editor.unsaved")}</span>}
      </header>
      {body}
      <div className="row editor-actions">
        {blocked === "" && !loading && (
          <button type="button" className="button button-small button-primary" disabled={busy || !dirty} onClick={() => { void save() }}>{t("editor.save")}</button>
        )}
        {text !== saved
          ? <ConfirmButton label={t("editor.close")} confirmLabel={t("editor.discard")} danger disabled={busy} onConfirm={async () => { onClose() }} />
          : <button type="button" className="button button-small button-quiet" disabled={busy} onClick={onClose}>{t("editor.close")}</button>}
        {status?.conflict === true && (
          <button type="button" className="button button-small button-quiet" disabled={busy} onClick={() => { void load(path) }}>{t("editor.reload")}</button>
        )}
        {status !== undefined && <span className={status.tone === "error" ? "small note-error-text" : "small muted"} role={status.tone === "error" ? "alert" : "status"}>{status.text}</span>}
      </div>
      {target.kind === "new" && <p className="muted small">{t("editor.limit", { limit })}</p>}
    </section>
  )
}

// ---- drag and drop ----

/** The folder a drop lands in: the folder row it was dropped on, the folder of the file row, else the current folder. */
export function dropFolderOf(target: EventTarget | null, fallback: string): string {
  const element = target instanceof Element ? target.closest("[data-drop-folder]") : null
  return element?.getAttribute("data-drop-folder") ?? fallback
}

type DroppedEntry = { readonly isDirectory: boolean }
type DroppedItem = { readonly kind: string; getAsFile(): File | null; webkitGetAsEntry?: () => DroppedEntry | null }

/** The files of a drop. Folders are left out (and counted): their contents would need a walk the browser does not give for all of them. */
export function droppedFiles(transfer: { readonly items?: ArrayLike<DroppedItem>; readonly files: ArrayLike<File> }): { readonly files: readonly File[]; readonly folders: number } {
  const items = transfer.items === undefined ? [] : Array.from(transfer.items)
  if (items.length === 0) return { files: Array.from(transfer.files), folders: 0 }
  const files: File[] = []
  let folders = 0
  for (const item of items) {
    if (item.kind !== "file") continue
    if (item.webkitGetAsEntry?.()?.isDirectory === true) {
      folders += 1
      continue
    }
    const file = item.getAsFile()
    if (file !== null) files.push(file)
  }
  return { files, folders }
}

/**
 * Handlers that make an area take dropped files. `over` is the folder the files would land in while something is
 * dragged over it, `undefined` otherwise; only drags that carry files count (dragging text or a row does nothing).
 */
export function useDropZone(
  enabled: boolean,
  folder: string,
  onDrop: (files: readonly File[], folder: string, folders: number) => void,
  /** Writes are off here: a dropped file is refused with this call (and still kept from replacing the console tab). */
  refused?: () => void,
) {
  const [over, setOver] = useState<string | undefined>(undefined)
  const depth = useRef(0)
  const carriesFiles = (event: DragEvent): boolean => event.dataTransfer.types.includes("Files")
  const reset = () => { depth.current = 0; setOver(undefined) }
  return {
    over,
    handlers: enabled
      ? {
        onDragEnter: (event: DragEvent) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          depth.current += 1
          setOver(dropFolderOf(event.target, folder))
        },
        onDragOver: (event: DragEvent) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = "copy"
          const landing = dropFolderOf(event.target, folder)
          setOver((current) => (current === landing ? current : landing))
        },
        onDragLeave: (event: DragEvent) => {
          if (!carriesFiles(event)) return
          depth.current = Math.max(0, depth.current - 1)
          if (depth.current === 0) setOver(undefined)
        },
        onDrop: (event: DragEvent) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          const landing = dropFolderOf(event.target, folder)
          reset()
          const { files, folders } = droppedFiles(event.dataTransfer)
          onDrop(files, landing, folders)
        },
      }
      // The browser opens a file dropped on a page and replaces the console with it. Always take the drop, then say why not.
      : refused === undefined
        ? {}
        : {
          onDragOver: (event: DragEvent) => {
            if (!carriesFiles(event)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = "none"
          },
          onDrop: (event: DragEvent) => {
            if (!carriesFiles(event)) return
            event.preventDefault()
            refused()
          },
        },
  }
}
