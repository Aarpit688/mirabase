/**
 * Writing files from the Files page: the bar above the list (the folder you are in, Upload, New folder, New file), the
 * list of uploads with each file's progress and outcome, the new-folder form, the text editor and the drop zone.
 *
 * The requests are in `upload.ts` and `text-edit.ts`. Whether the actions are offered is decided before anything loads
 * (the edition, `Edition.fileWrites`) and narrowed by what the key may do (`writeReason`): an action that would return 403
 * is drawn disabled with the reason, never left to fail.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"

import { ApiError } from "./api.ts"
import { useI18n, type MessageKey } from "./i18n.ts"
import { formatBytes } from "./snippets.ts"
import {
  NotEditableError, TEXT_EDIT_MAX_BYTES, isConflict, newFileType, openText, saveText, type NotEditable, type OpenedText,
} from "./text-edit.ts"
import { ConfirmButton, useErrorText } from "./ui.tsx"
import { useUnsavedWork } from "./unsaved.ts"
import {
  PUT_MAX_BYTES, joinPath, nameProblem, type NameProblem, type Transport, type WriteReceipt,
} from "./upload.ts"

// ---- who may write ----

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

// ---- who may write, and drag and drop: `shell/drop.ts` (Home and the new Files page use them too) ----

