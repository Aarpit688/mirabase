/**
 * Reading one file in the console, read-only: the Files page shows it in place of the list. What is drawn depends on the
 * file's type (`previewKindOf`): text and Markdown as text, CSV and TSV as a table, Word, PowerPoint and Excel drawn in
 * the browser (`office/OfficeView.tsx`, loaded only when one is opened), pictures, PDF, audio and video from a Blob,
 * everything else (and any file too large to read whole) as the text the engine extracted, a window at a time. A
 * version can be picked and compared with the one before it, and the original can be downloaded.
 *
 * Nothing here writes HTML: text goes in as React text nodes, Markdown through `<Markdown>`. A Blob is made only for the
 * types of `blobTypeOf`, and its URL is revoked when the file, the version or the page goes away.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { ApiError, type Api } from "./api.ts"
import { StateMeter } from "./board.tsx"
import { failureReasonText } from "./processing.ts"
import { UnifiedDiff } from "./diff.tsx"
import {
  PREVIEW_DOWNLOAD_MAX_BYTES, PREVIEW_IMAGE_MAX_BYTES, PREVIEW_MEDIA_MAX_BYTES, PREVIEW_OFFICE_MAX_BYTES, PREVIEW_TEXT_MAX_BYTES, TooLarge,
  blobTypeOf, decodePreviewText, previewKindOf, previousVersionOf, readDiff, readRaw, readRecognized, readTable, readTextWindow,
  type EngineTable, type PreviewKind, type TextWindow, type VersionDiff,
} from "./file-read.ts"
import { lookup, useI18n } from "./i18n.ts"
import { useFileHistory } from "./layers/FileHistory.tsx"
import { historySteps, writerOf, type HistoryStep, type HistoryVersion } from "./layers/file-history.ts"
import { useLayerText } from "./layers/strings.ts"
import { Markdown } from "./observe/Markdown.tsx"
import { officeFormatOf, type OfficeFormat } from "./office/office-format.ts"
import type { Entry } from "./space-data.ts"
import { formatBytes } from "./snippets.ts"
import { delimiterOf, parseDelimited } from "./table-data.ts"
import { TableGrid } from "./table-view.tsx"
import { ErrorNote, formatDateTime, useErrorText } from "./ui.tsx"
import type { Transport } from "./upload.ts"

const numberLocale = (language: string): string => (language === "zh" ? "zh-CN" : "en-US")

const FAMILY: Readonly<Partial<Record<PreviewKind, string>>> = { image: "image/", pdf: "application/pdf", audio: "audio/", video: "video/" }

type OfficeViewer = typeof import("./office/OfficeView.tsx").OfficeView

/**
 * The Office viewer and its library load only when a Word, PowerPoint or Excel file is opened. When its code cannot be
 * loaded (an asset gone after an upgrade while the page was open, a dropped connection), the file's text is shown
 * instead of the error reaching the page. `load` is a seam for tests.
 */
export const officeViewLoader = { load: (): Promise<OfficeViewer> => import("./office/OfficeView.tsx").then((module) => module.OfficeView) }

const notAvailable = (caught: unknown): boolean => caught instanceof ApiError && caught.status === 422 && caught.code === "view_not_available"

/** Why a read failed, in words, with the way out: retry, wait for processing, or close. */
export function ReadError({ error, retry, onGone }: { readonly error: unknown; readonly retry: () => void; readonly onGone: () => void }) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const again = <button type="button" className="button button-small button-quiet" onClick={retry}>{t("common.retry")}</button>
  if (error instanceof ApiError) {
    if (error.status === 404 && error.code === "content_not_ready") return <div className="row"><p className="note small" role="status">{t("preview.notReady")}</p>{again}</div>
    if (error.status === 422 && error.code === "view_not_available") return <p className="muted small" role="status">{t("preview.noText")}</p>
    if (error.status === 403 && error.code === "api_key_required") return <ErrorNote>{t("preview.keyOnly")}</ErrorNote>
    if (error.status === 404) {
      return (
        <div className="row">
          <p className="note note-error small" role="alert">{t("preview.gone")}</p>
          <button type="button" className="button button-small button-quiet" onClick={onGone}>{t("preview.close")}</button>
        </div>
      )
    }
  }
  return <div className="row"><ErrorNote>{errorText(error)}</ErrorNote>{again}</div>
}

/** The text the engine extracted from a file, a window at a time; "Show more" asks for the window after the last one. */
function ExtractedText({ transport, entry, version, onGone }: {
  readonly transport: Transport
  readonly entry: Entry
  readonly version: string | undefined
  readonly onGone: () => void
}) {
  const { t, language } = useI18n()
  const [data, setData] = useState<{ readonly text: string; readonly shown: number; readonly total: number; readonly next?: number } | undefined>(undefined)
  const [error, setError] = useState<unknown>(undefined)
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const current = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    const controller = new AbortController()
    current.current = controller
    setData(undefined)
    setError(undefined)
    setBusy(false)
    readTextWindow(transport, entry.id, version, 0, controller.signal).then(
      (window) => { if (!controller.signal.aborted) setData(window) },
      (caught: unknown) => { if (!controller.signal.aborted) setError(caught) },
    )
    return () => { controller.abort() }
    // The state is read again when processing moves on: a file that was not ready then may be now.
  }, [transport, entry.id, entry.knowledge.state, version, attempt])
  const more = async () => {
    const signal = current.current?.signal
    if (data?.next === undefined || busy || signal === undefined) return
    setBusy(true)
    try {
      const window: TextWindow = await readTextWindow(transport, entry.id, version, data.next, signal)
      if (!signal.aborted) {
        setData((now) => now && { text: now.text + window.text, shown: now.shown + window.shown, total: window.total, ...(window.next === undefined ? {} : { next: window.next }) })
      }
    } catch (caught) {
      if (!signal.aborted) setError(caught)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  if (error !== undefined) return <ReadError error={error} retry={() => { setAttempt((current) => current + 1) }} onGone={onGone} />
  if (data === undefined) return <p className="muted small" role="status">{t("common.loading")}</p>
  if (data.text === "") return <p className="muted small" role="status">{t("preview.noText")}</p>
  return (
    <div className="stack">
      <pre className="md-pre preview-text" tabIndex={0}>{data.text}</pre>
      <div className="row">
        <span className="small muted" role="status">{t("preview.window", { shown: data.shown.toLocaleString(numberLocale(language)), total: data.total.toLocaleString(numberLocale(language)) })}</span>
        {data.next !== undefined && <button type="button" className="button button-small button-quiet" disabled={busy} onClick={() => { void more() }}>{t("preview.more")}</button>}
      </div>
    </div>
  )
}

/** A chip that shows or hides a block that is read only when it is opened. */
function Toggle({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="stack">
      <div><button type="button" className="chip-toggle" aria-pressed={open} onClick={() => { setOpen((current) => !current) }}>{label}</button></div>
      {open && children}
    </div>
  )
}

/**
 * A text, Markdown, CSV or TSV file read whole (1 MiB at most). Anything that does not decode as UTF-8 is shown as
 * extracted text instead. Markdown is rendered and CSV drawn as a table, each with its source a click away.
 */
function TextBody({ transport, entry, version, kind, onFallback, onGone, onBytes }: {
  readonly transport: Transport
  readonly entry: Entry
  readonly version: string | undefined
  readonly kind: "markdown" | "text" | "table"
  readonly onFallback: () => void
  readonly onGone: () => void
  readonly onBytes: (bytes: Uint8Array<ArrayBuffer>) => void
}) {
  const { t, language } = useI18n()
  const [text, setText] = useState<string | undefined>(undefined)
  const [error, setError] = useState<unknown>(undefined)
  const [attempt, setAttempt] = useState(0)
  const [rendered, setRendered] = useState(true)
  const path = entry.file?.path ?? ""
  const listedType = entry.file?.media_type ?? ""
  const table = useMemo(() => (kind === "table" && text !== undefined ? parseDelimited(text, delimiterOf(listedType, path)) : undefined), [kind, text, listedType, path])
  useEffect(() => {
    const controller = new AbortController()
    setText(undefined)
    setError(undefined)
    readRaw(transport, entry.id, version, PREVIEW_TEXT_MAX_BYTES, entry.file?.media_type ?? "", controller.signal).then(
      ({ bytes }) => {
        if (controller.signal.aborted) return
        const decoded = decodePreviewText(bytes)
        if (decoded === undefined) { onFallback(); return }
        onBytes(bytes)
        setText(decoded)
      },
      (caught: unknown) => {
        if (controller.signal.aborted) return
        // A URL entry has no original (422), and the list's size may be older than the version: extracted text then.
        if (caught instanceof TooLarge || notAvailable(caught)) onFallback()
        else setError(caught)
      },
    )
    return () => { controller.abort() }
  }, [transport, entry.id, entry.file?.media_type, version, attempt, onFallback, onBytes])
  if (error !== undefined) return <ReadError error={error} retry={() => { setAttempt((current) => current + 1) }} onGone={onGone} />
  if (text === undefined) return <p className="muted small" role="status">{t("common.loading")}</p>
  return (
    <div className="stack">
      {kind !== "text" && (
        <div className="row">
          <button type="button" className="chip-toggle" aria-pressed={rendered} onClick={() => { setRendered(true) }}>{t(kind === "table" ? "preview.table" : "preview.rendered")}</button>
          <button type="button" className="chip-toggle" aria-pressed={!rendered} onClick={() => { setRendered(false) }}>{t("preview.source")}</button>
        </div>
      )}
      {kind === "markdown" && rendered && <div className="preview-text"><Markdown text={text} /></div>}
      {table !== undefined && rendered && (
        <>
          <TableGrid columns={table.header} rows={table.rows} label={path.split("/").pop() ?? entry.title} />
          {table.truncated && <p className="small muted" role="status">{t("preview.rows", { shown: table.rows.length.toLocaleString(numberLocale(language)), total: table.total.toLocaleString(numberLocale(language)) })}</p>}
          {table.columns > table.header.length && <p className="small muted" role="status">{t("preview.columns", { shown: table.header.length.toLocaleString(numberLocale(language)), total: table.columns.toLocaleString(numberLocale(language)) })}</p>}
        </>
      )}
      {(kind === "text" || !rendered) && <pre className="md-pre preview-text" tabIndex={0}>{text}</pre>}
    </div>
  )
}

/** The first rows of the file's table as the engine read it (`view=table`); its extracted text where it read none. */
function EngineTableBody({ transport, entry, version, onGone }: {
  readonly transport: Transport
  readonly entry: Entry
  readonly version: string | undefined
  readonly onGone: () => void
}) {
  const { t, language } = useI18n()
  const [table, setTable] = useState<EngineTable | undefined>(undefined)
  const [error, setError] = useState<unknown>(undefined)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setTable(undefined)
    setError(undefined)
    readTable(transport, entry.id, version, controller.signal).then(
      (found) => { if (!controller.signal.aborted) setTable(found) },
      (caught: unknown) => { if (!controller.signal.aborted) setError(caught) },
    )
    return () => { controller.abort() }
  }, [transport, entry.id, entry.knowledge.state, version, attempt])
  if (notAvailable(error)) return <ExtractedText transport={transport} entry={entry} version={version} onGone={onGone} />
  if (error !== undefined) return <ReadError error={error} retry={() => { setAttempt((current) => current + 1) }} onGone={onGone} />
  if (table === undefined) return <p className="muted small" role="status">{t("common.loading")}</p>
  return (
    <div className="stack">
      <TableGrid columns={table.columns} rows={table.rows} label={entry.file?.path.split("/").pop() ?? entry.title} />
      {table.row_count > table.rows.length && (
        <p className="small muted" role="status">{t("preview.rows", { shown: table.rows.length.toLocaleString(numberLocale(language)), total: table.row_count.toLocaleString(numberLocale(language)) })}</p>
      )}
    </div>
  )
}

/** The text recognized in a picture (`view=recognized`); the extracted text where the engine recognized none. */
function RecognizedText({ transport, entry, version, onGone }: {
  readonly transport: Transport
  readonly entry: Entry
  readonly version: string | undefined
  readonly onGone: () => void
}) {
  const { t } = useI18n()
  const [text, setText] = useState<string | undefined>(undefined)
  const [error, setError] = useState<unknown>(undefined)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setText(undefined)
    setError(undefined)
    readRecognized(transport, entry.id, version, controller.signal).then(
      (found) => { if (!controller.signal.aborted) setText(found) },
      (caught: unknown) => { if (!controller.signal.aborted) setError(caught) },
    )
    return () => { controller.abort() }
  }, [transport, entry.id, entry.knowledge.state, version, attempt])
  if (notAvailable(error)) return <ExtractedText transport={transport} entry={entry} version={version} onGone={onGone} />
  if (error !== undefined) return <ReadError error={error} retry={() => { setAttempt((current) => current + 1) }} onGone={onGone} />
  if (text === undefined) return <p className="muted small" role="status">{t("common.loading")}</p>
  if (text === "") return <p className="muted small" role="status">{t("preview.noText")}</p>
  return <pre className="md-pre preview-text" tabIndex={0}>{text}</pre>
}

/**
 * A Word, PowerPoint or Excel file, drawn in the browser from its original. Where it cannot be read whole or drawn,
 * its extracted text instead; the extracted text, and a spreadsheet's cells as text, are always a click away.
 */
function OfficeBody({ transport, entry, version, format, name, onGone, onBytes }: {
  readonly transport: Transport
  readonly entry: Entry
  readonly version: string | undefined
  readonly format: OfficeFormat
  readonly name: string
  readonly onGone: () => void
  readonly onBytes: (bytes: Uint8Array<ArrayBuffer>) => void
}) {
  const { t } = useI18n()
  const [original, setOriginal] = useState<Uint8Array<ArrayBuffer> | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [error, setError] = useState<unknown>(undefined)
  const [attempt, setAttempt] = useState(0)
  const [OfficeView, setOfficeView] = useState<OfficeViewer | undefined>(undefined)
  const listedType = entry.file?.media_type ?? ""
  const onFailed = useCallback(() => { setFailed(true) }, [])
  const wanted = original !== undefined
  useEffect(() => {
    if (!wanted || OfficeView !== undefined) return
    let live = true
    officeViewLoader.load().then(
      (loaded) => { if (live) setOfficeView(() => loaded) },
      () => { if (live) setFailed(true) },
    )
    return () => { live = false }
  }, [wanted, OfficeView])
  useEffect(() => {
    const controller = new AbortController()
    setOriginal(undefined)
    setFailed(false)
    setError(undefined)
    readRaw(transport, entry.id, version, PREVIEW_OFFICE_MAX_BYTES, listedType, controller.signal).then(
      ({ bytes }) => {
        if (controller.signal.aborted) return
        onBytes(bytes)
        setOriginal(bytes)
      },
      (caught: unknown) => {
        if (controller.signal.aborted) return
        // The list's size may be older than the version, and a file may have no original: its text then.
        if (caught instanceof TooLarge || notAvailable(caught)) setFailed(true)
        else setError(caught)
      },
    )
    return () => { controller.abort() }
  }, [transport, entry.id, listedType, version, attempt, onBytes])
  const text = <ExtractedText transport={transport} entry={entry} version={version} onGone={onGone} />
  if (error !== undefined) return <ReadError error={error} retry={() => { setAttempt((current) => current + 1) }} onGone={onGone} />
  if (failed) return <div className="stack"><p className="note small" role="status">{t("preview.office.failed")}</p>{text}</div>
  if (original === undefined || OfficeView === undefined) return <p className="muted small" role="status">{t("common.loading")}</p>
  return (
    <div className="stack">
      <OfficeView format={format} bytes={original} name={name} onFailed={onFailed} />
      {format === "xlsx" && <Toggle label={t("preview.cells")}><EngineTableBody transport={transport} entry={entry} version={version} onGone={onGone} /></Toggle>}
      <Toggle label={t("preview.extracted")}>{text}</Toggle>
    </div>
  )
}

/** A picture, PDF, sound or video, from a Blob made from the bytes (only of an allowlisted type), with its text underneath. */
function MediaBody({ transport, entry, version, kind, name, onGone, onBytes }: {
  readonly transport: Transport
  readonly entry: Entry
  readonly version: string | undefined
  readonly kind: "image" | "pdf" | "audio" | "video"
  readonly name: string
  readonly onGone: () => void
  readonly onBytes: (bytes: Uint8Array<ArrayBuffer>) => void
}) {
  const { t } = useI18n()
  const [url, setUrl] = useState<string | undefined>(undefined)
  const [unsupported, setUnsupported] = useState(false)
  const [error, setError] = useState<unknown>(undefined)
  const [attempt, setAttempt] = useState(0)
  const listedType = entry.file?.media_type ?? ""
  useEffect(() => {
    const controller = new AbortController()
    let made: string | undefined
    setUrl(undefined)
    setUnsupported(false)
    setError(undefined)
    readRaw(transport, entry.id, version, kind === "image" ? PREVIEW_IMAGE_MAX_BYTES : PREVIEW_MEDIA_MAX_BYTES, listedType, controller.signal).then(
      ({ bytes, type }) => {
        if (controller.signal.aborted) return
        // The Blob's type comes from the allowlist, never from a header, and must be the family the file was classed as.
        const blobType = blobTypeOf(type) ?? blobTypeOf(listedType)
        const family = FAMILY[kind] ?? ""
        if (blobType === undefined || !blobType.startsWith(family)) { setUnsupported(true); return }
        onBytes(bytes)
        made = URL.createObjectURL(new Blob([bytes], { type: blobType }))
        setUrl(made)
      },
      (caught: unknown) => {
        if (controller.signal.aborted) return
        if (caught instanceof TooLarge) setUnsupported(true)
        else setError(caught)
      },
    )
    return () => {
      controller.abort()
      if (made !== undefined) URL.revokeObjectURL(made)
    }
  }, [transport, entry.id, listedType, version, kind, attempt, onBytes])
  const text = <ExtractedText transport={transport} entry={entry} version={version} onGone={onGone} />
  if (error !== undefined) return <ReadError error={error} retry={() => { setAttempt((current) => current + 1) }} onGone={onGone} />
  if (unsupported) return <div className="stack"><p className="note small" role="status">{t("preview.unsupported")}</p>{text}</div>
  if (url === undefined) return <p className="muted small" role="status">{t("common.loading")}</p>
  if (kind === "image") {
    return (
      <div className="stack">
        <div className="preview-media"><img src={url} alt={name} /></div>
        <Toggle label={t("preview.recognized")}><RecognizedText transport={transport} entry={entry} version={version} onGone={onGone} /></Toggle>
      </div>
    )
  }
  if (kind === "pdf") {
    return (
      <div className="stack">
        {/* No sandbox: Chrome does not run its PDF viewer in a sandboxed frame. The browser's viewer isolates the PDF's own scripts. */}
        <iframe className="preview-frame" title={name} src={url} />
        <div><a className="button button-small button-quiet" href={url} target="_blank" rel="noopener noreferrer">{t("preview.openTab")}</a></div>
        <Toggle label={t("preview.extracted")}>{text}</Toggle>
      </div>
    )
  }
  return (
    <div className="stack">
      <div className="preview-media">{kind === "audio" ? <audio controls src={url} aria-label={name} /> : <video controls src={url} aria-label={name} />}</div>
      <h3 className="small muted">{t("preview.transcript")}</h3>
      {text}
    </div>
  )
}

/** What the file shows, by its type and size, decided before any request is made. */
function ContentBody({ transport, entry, version, onGone, onBytes }: {
  readonly transport: Transport
  readonly entry: Entry
  readonly version: string | undefined
  readonly onGone: () => void
  readonly onBytes: (bytes: Uint8Array<ArrayBuffer>) => void
}) {
  const { t } = useI18n()
  const [fallback, setFallback] = useState(false)
  const useExtracted = useCallback(() => { setFallback(true) }, [])
  const name = entry.file?.path.split("/").pop() ?? entry.title
  const size = entry.file?.size ?? 0
  const kind = fallback ? "extracted" : previewKindOf(entry)
  const limit = kind === "image" ? PREVIEW_IMAGE_MAX_BYTES : kind === "office" ? PREVIEW_OFFICE_MAX_BYTES : PREVIEW_MEDIA_MAX_BYTES
  const text = <ExtractedText transport={transport} entry={entry} version={version} onGone={onGone} />
  if (kind === "markdown" || kind === "text") {
    if (size > PREVIEW_TEXT_MAX_BYTES) return text
    return <TextBody transport={transport} entry={entry} version={version} kind={kind} onFallback={useExtracted} onGone={onGone} onBytes={onBytes} />
  }
  if (kind === "table") {
    // Too large to read whole: the first rows as the engine read them.
    if (size > PREVIEW_TEXT_MAX_BYTES) return <EngineTableBody transport={transport} entry={entry} version={version} onGone={onGone} />
    return <TextBody transport={transport} entry={entry} version={version} kind={kind} onFallback={useExtracted} onGone={onGone} onBytes={onBytes} />
  }
  if (kind === "extracted") {
    const type = entry.file?.media_type ?? ""
    const drawable = /^(image|audio|video)\//u.test(type)
    return <div className="stack">{drawable && <p className="note small" role="status">{t("preview.unsupported")}</p>}{text}</div>
  }
  if (size > limit) {
    return <div className="stack"><p className="note small" role="status">{t("preview.tooLarge", { size: formatBytes(size), limit: formatBytes(limit) })}</p>{text}</div>
  }
  if (kind === "office") {
    const format = officeFormatOf(entry.file?.media_type ?? "", entry.file?.path ?? "") ?? "docx"
    return <OfficeBody transport={transport} entry={entry} version={version} format={format} name={name} onGone={onGone} onBytes={onBytes} />
  }
  return <MediaBody transport={transport} entry={entry} version={version} kind={kind} name={name} onGone={onGone} onBytes={onBytes} />
}

/** What changed from `from` to `to`: the unified diff, or why there is none. */
function DiffBody({ transport, entry, from, to, onGone }: {
  readonly transport: Transport
  readonly entry: Entry
  readonly from: string
  readonly to: string
  readonly onGone: () => void
}) {
  const { t, language } = useI18n()
  const [diff, setDiff] = useState<VersionDiff | undefined>(undefined)
  const [error, setError] = useState<unknown>(undefined)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setDiff(undefined)
    setError(undefined)
    readDiff(transport, entry.id, from, to, controller.signal).then(
      (found) => { if (!controller.signal.aborted) setDiff(found) },
      (caught: unknown) => { if (!controller.signal.aborted) setError(caught) },
    )
    return () => { controller.abort() }
  }, [transport, entry.id, from, to, attempt])
  if (error !== undefined) return <ReadError error={error} retry={() => { setAttempt((current) => current + 1) }} onGone={onGone} />
  if (diff === undefined) return <p className="muted small" role="status">{t("common.loading")}</p>
  return (
    <UnifiedDiff
      diff={diff}
      messages={{ identical: t("preview.diff.identical"), omitted: (reason) => lookup(language, `preview.diff.${reason}`, reason), label: t("preview.diff.label") }}
    />
  )
}

function saveBytes(bytes: Uint8Array<ArrayBuffer>, name: string): void {
  // The type only names the download; it is never one a page could render.
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }))
  const link = document.createElement("a")
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => { URL.revokeObjectURL(url) }, 1000)
}

export function FilePreview({ api, entry, version, onVersion, onClose, details }: {
  readonly api: Api
  readonly entry: Entry
  /** The version shown; the current one when absent. */
  readonly version: string | undefined
  readonly onVersion: (version: string | undefined) => void
  readonly onClose: () => void
  /** The file's card beside the preview, and the header button that shows or hides it. */
  readonly details?: { readonly shown: boolean; readonly toggle: () => void }
}) {
  const { t, language } = useI18n()
  const { l } = useLayerText()
  const errorText = useErrorText()
  const transport = useMemo((): Transport => ({ baseUrl: api.baseUrl, fetch: api.fetch }), [api])
  const history = useFileHistory(api, entry.id, true)
  const [compare, setCompare] = useState(false)
  const [note, setNote] = useState("")
  const heading = useRef<HTMLHeadingElement>(null)
  const read = useRef<{ readonly key: string; readonly bytes: Uint8Array<ArrayBuffer> } | undefined>(undefined)
  const name = entry.file?.path.split("/").pop() ?? entry.title
  const titleId = `preview-title-${entry.id}`
  const readKey = `${entry.id}:${version ?? ""}`
  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => { setCompare(false); setNote("") }, [entry.id])
  useEffect(() => { setNote("") }, [version])

  const versions: readonly HistoryVersion[] | undefined = history === undefined || "failed" in history
    ? undefined
    : [...history.versions].sort((a, b) => b.written_at.localeCompare(a.written_at))
  const latest = versions?.[0]?.version_id
  const selected = version ?? latest
  const previous = versions === undefined || selected === undefined ? undefined : previousVersionOf(versions, selected)
  const steps = useMemo(() => new Map<string, HistoryStep>(historySteps(versions ?? []).map((step) => [step.version.version_id, step] as const)), [versions])
  const pair = compare && previous !== undefined && selected !== undefined ? { from: previous, to: selected } : undefined
  const onBytes = useCallback((bytes: Uint8Array<ArrayBuffer>) => { read.current = { key: readKey, bytes } }, [readKey])

  const download = async () => {
    setNote("")
    const size = entry.file?.size ?? 0
    const tooLarge = () => { setNote(t("preview.downloadTooLarge", { size: formatBytes(size), limit: formatBytes(PREVIEW_DOWNLOAD_MAX_BYTES) })) }
    if (size > PREVIEW_DOWNLOAD_MAX_BYTES) { tooLarge(); return }
    try {
      const cached = read.current?.key === readKey ? read.current.bytes : undefined
      saveBytes(cached ?? (await readRaw(transport, entry.id, version, PREVIEW_DOWNLOAD_MAX_BYTES, entry.file?.media_type ?? "")).bytes, name)
    } catch (caught) {
      if (caught instanceof TooLarge) tooLarge()
      else setNote(errorText(caught))
    }
  }

  return (
    <section
      className="preview" aria-labelledby={titleId}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose() } }}
    >
      <header className="editor-head preview-head">
        <h2 id={titleId} ref={heading} tabIndex={-1} aria-label={t("preview.title", { name })}>{name}</h2>
        <StateMeter state={entry.knowledge.state} />
        {details !== undefined && <button type="button" className="chip-toggle" aria-pressed={details.shown} onClick={details.toggle} data-preview-details="">{t("preview.details")}</button>}
        <button type="button" className="button button-small button-quiet" onClick={onClose}>{t("preview.back")}</button>
      </header>
      {entry.knowledge.state === "failed" && entry.knowledge.error !== undefined && (
        <p className="note note-error small">{t("detail.failed")}<br />{failureReasonText(entry.knowledge.error.code, language)} <span className="error-code">{t("error.codeLine", { code: entry.knowledge.error.code })}</span></p>
      )}
      <div className="row preview-tools">
        {versions === undefined || versions.length === 0
          ? <span className="small muted">{t("preview.current")}</span>
          : (
            <label className="field">
              <span className="visually-hidden">{t("preview.version")}</span>
              <select
                aria-label={t("preview.version")} value={selected}
                onChange={(event) => { onVersion(event.target.value === latest ? undefined : event.target.value) }}
              >
                {versions.map((item, index) => {
                  const step = steps.get(item.version_id)
                  const share = step?.changed
                  const who = step === undefined ? undefined : writerOf(step) ?? l("fh.unattributed")
                  const label = (index === 0
                    ? [`${t("preview.current")} · ${formatDateTime(item.written_at, language)}`, who]
                    : [formatDateTime(item.written_at, language), l(`fh.op.${item.operation}` as "fh.op.create"), share === undefined ? undefined : `${share < 0.01 ? "<1" : String(Math.round(share * 100))}%`, who])
                    .filter((part) => part !== undefined).join(" · ")
                  return <option key={item.version_id} value={item.version_id}>{label}</option>
                })}
              </select>
            </label>
          )}
        {versions !== undefined && versions.length > 0 && (
          <>
            <button type="button" className="chip-toggle" aria-pressed={pair !== undefined} disabled={previous === undefined} onClick={() => { setCompare((current) => !current) }}>{t("preview.compare")}</button>
            {previous === undefined && <span className="small muted">{t("preview.diff.first")}</span>}
          </>
        )}
        {entry.file !== null && <button type="button" className="button button-small button-quiet" onClick={() => { void download() }}>{t("preview.download")}</button>}
      </div>
      {note !== "" && <p className="note small" role="status">{note}</p>}
      {pair !== undefined
        ? <DiffBody key={`${pair.from}:${pair.to}`} transport={transport} entry={entry} from={pair.from} to={pair.to} onGone={onClose} />
        : <ContentBody key={readKey} transport={transport} entry={entry} version={version} onGone={onClose} onBytes={onBytes} />}
    </section>
  )
}
