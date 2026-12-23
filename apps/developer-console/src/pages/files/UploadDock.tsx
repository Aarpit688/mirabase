/**
 * The upload dock, bottom right of main: the queue of `shell/upload-store.ts`, its target line and the code that sends
 * the files. The frame loads this file with the first file (or the first `Upload files`) and gives it the API client.
 *
 * The first line always says where the files go (`Upload to /product/`) and lets the person change it before choosing.
 * Files are sent one after another; a failed file keeps its row with the reason and Retry, a finished one links to its
 * inspector. Collapsed, the dock is one line: `Uploading 3 of 5`. The queue outlives a change of Space: a file that
 * goes to another Space than the one in view names it. Close takes away what is finished; what waits is still sent.
 */
import { edition } from "#edition"
import { useEffect, useId, useRef, useState } from "react"

import type { Api } from "../../api.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import { refreshNeeds } from "../../shell/needs-store.ts"
import { askUpload, clearUploads, queueUpload, updateUpload, uploadCounts, useUploadQueue, type UploadItem } from "../../shell/upload-store.ts"
import { formatBytes } from "../../snippets.ts"
import { useSpaces } from "../../space-store.ts"
import { isExists, joinPath, nameProblem, uploadFile } from "../../upload.ts"
import { reasonOfError } from "../../x/errors.ts"
import { onLinkClick, recordHref } from "../../x/open.ts"
import { folderReason } from "./FileList.tsx"
import { folderPath, folderText } from "./files-model.ts"
import { FILES_STRINGS } from "./strings.ts"
import "./files.css"

/** A file being replaced on purpose: the next send of this row may overwrite. */
const replacing = new Set<string>()

export function UploadDock({ api }: { readonly api: Api }) {
  const s = useStrings(FILES_STRINGS)
  const { t, language } = useI18n()
  const queue = useUploadQueue()
  const spaces = useSpaces(api).spaces
  const spaceName = (id: string): string | undefined => (id === queue.viewed || !Array.isArray(spaces) ? undefined : (spaces as readonly { readonly id: string; readonly name: string }[]).find((space) => space.id === id)?.name)
  const counts = uploadCounts(queue.items)
  const [open, setOpen] = useState(true)
  const [progress, setProgress] = useState<{ readonly id: string; readonly sent: number; readonly total: number } | undefined>(undefined)
  const [folder, setFolder] = useState<string | undefined>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const field = useId()
  const asking = queue.asking
  useEffect(() => { setFolder(asking === undefined ? undefined : asking.folder === "/" ? "/" : `${asking.folder}/`); if (asking !== undefined) setOpen(true) }, [asking?.spaceId, asking?.folder])

  // One file at a time: the first waiting file is sent when nothing is.
  const sending = queue.items.some((item) => item.state === "sending")
  const next = sending ? undefined : queue.items.find((item) => item.state === "waiting")
  useEffect(() => {
    if (next === undefined) return
    const problem = nameProblem(next.file.name)
    if (problem !== undefined) { updateUpload(next.id, { state: "failed", error: new Error(s(`f.name.${problem}`)) }); return }
    updateUpload(next.id, { state: "sending" })
    const replace = replacing.delete(next.id)
    uploadFile({ baseUrl: api.baseUrl, fetch: api.fetch }, next.target.spaceId, joinPath(next.target.folder, next.file.name), next.file, {
      replace, onProgress: (sent, total) => { setProgress({ id: next.id, sent, total }) },
    }).then(
      (receipt) => { updateUpload(next.id, { state: "done", entryId: receipt.entryId }); refreshNeeds() },
      (error: unknown) => { updateUpload(next.id, { state: "failed", error }) },
    )
  }, [next?.id, api, s])

  // A reload or a closed tab would drop the files still on their way, so the browser asks first. Changing page inside
  // the console does not stop them: the dock belongs to the frame.
  const active = counts.active > 0
  useEffect(() => {
    if (!active) return
    const ask = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener("beforeunload", ask)
    return () => { window.removeEventListener("beforeunload", ask) }
  }, [active])

  const retry = (item: UploadItem, replace: boolean) => {
    if (replace) replacing.add(item.id)
    updateUpload(item.id, { state: "waiting" })
  }
  const problem = folder === undefined ? undefined : folderReason(s, folder)
  const choose = (files: readonly File[]) => {
    if (asking === undefined || folder === undefined || problem !== undefined) return
    queueUpload(files, { spaceId: asking.spaceId, folder: folderPath(folder.trim()) })
  }
  const total = queue.items.length
  const finished = counts.done + counts.failed
  const title = counts.active > 0 ? t("x.uploading", { n: Math.min(total, finished + 1), m: total })
    : total === 0 ? s("f.dock.title")
      : [counts.done > 0 ? s("f.dock.done", { n: counts.done }) : undefined, counts.failed > 0 ? s("f.dock.failed", { n: counts.failed }) : undefined].filter((part) => part !== undefined).join(" · ")
  const close = () => { askUpload(undefined); clearUploads() }
  return (
    <section className="x-f-dock" aria-label={s("f.dock.title")} data-open={open}>
      <header className="x-f-dock-head">
        <span className="x-f-dock-title" role="status">{title}</span>
        <button type="button" className="x-icon-button" aria-expanded={open} aria-label={open ? s("f.dock.collapse") : s("f.dock.expand")} onClick={() => { setOpen(!open) }}>
          <i className="x-icon" data-icon={open ? "down" : "up"} aria-hidden="true" />
        </button>
        <button type="button" className="x-icon-button" aria-label={counts.active > 0 ? s("f.dock.clear") : t("common.close")} onClick={close}>
          <i className="x-icon" data-icon="close" aria-hidden="true" />
        </button>
      </header>
      {open && asking !== undefined && folder !== undefined && (
        <div className="x-f-dock-target">
          <label htmlFor={field}>{t("x.uploadTo", { folder: "" }).trim()}</label>
          <input
            id={field} className="x-mono" value={folder} autoComplete="off" spellCheck={false} aria-invalid={problem !== undefined}
            aria-describedby={problem === undefined ? undefined : `${field}-problem`} onChange={(event) => { setFolder(event.target.value) }}
          />
          <button type="button" className="x-button" data-primary="true" disabled={problem !== undefined} onClick={() => { input.current?.click() }}>{s("f.dock.choose")}</button>
          <input ref={input} type="file" multiple hidden tabIndex={-1} aria-hidden="true" onChange={(event) => { choose([...(event.target.files ?? [])]); event.target.value = "" }} />
          {problem !== undefined && <span id={`${field}-problem`} className="x-f-problem" role="alert">{problem}</span>}
        </div>
      )}
      {open && total > 0 && (
        <ul className="x-f-dock-list">
          {queue.items.map((item) => {
            const exists = item.state === "failed" && isExists(item.error)
            const path = joinPath(item.target.folder, item.file.name)
            const sent = item.state === "sending" && progress?.id === item.id && progress.total > 0 ? Math.round((progress.sent / progress.total) * 100) : undefined
            return (
              <li key={item.id} className="x-f-dock-row" data-state={item.state}>
                <span className="x-f-dock-name" title={path}>{item.file.name}</span>
                <span className="x-f-dock-state">
                  {item.state === "waiting" && s("f.dock.waiting")}
                  {item.state === "sending" && `${s("f.dock.sending")}${sent === undefined ? "" : ` · ${String(sent)}%`}`}
                  {item.state === "done" && (item.entryId === undefined ? s("f.dock.uploaded") : <a className="x-link" href={recordHref({ kind: "file", id: item.entryId }, item.target.spaceId)} onClick={onLinkClick}>{t("x.open")}</a>)}
                  {item.state === "failed" && !exists && <button type="button" className="x-link" onClick={() => { retry(item, false) }}>{t("common.retry")}</button>}
                  {exists && edition.fileWrites && <button type="button" className="x-link" onClick={() => { retry(item, true) }}>{s("f.dock.replace")}</button>}
                </span>
                {item.state !== "sending" && item.state !== "done" && (
                  <button type="button" className="x-icon-button" aria-label={s("f.dock.remove", { name: item.file.name })} onClick={() => { clearUploads(item.id) }}>
                    <i className="x-icon" data-icon="close" data-size="10" aria-hidden="true" />
                  </button>
                )}
                <span className="x-f-dock-path x-mono">{[spaceName(item.target.spaceId), folderText(item.target.folder), formatBytes(item.file.size, language)].filter((part) => part !== undefined).join(" · ")}</span>
                {item.state === "failed" && <span className="x-f-problem" role="alert">{exists ? s("f.dock.exists") : item.error instanceof Error && !("status" in item.error) ? item.error.message : reasonOfError(item.error, t, language)}</span>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

