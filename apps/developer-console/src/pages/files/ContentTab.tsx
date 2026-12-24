/**
 * The Content tab of a file: its text (or picture, sound, table, document), the version in view, the changes from the
 * version before, and the marks of what was learned from it.
 *
 * `embeds` decides how a PDF and an Office file are drawn: in a frame and with the viewer where the edition allows
 * framed documents, as their extracted text where its Content-Security-Policy does not. Nothing else differs.
 *
 * A mark is drawn only for evidence this inspector already read: a statement opened from the Learned tab, or the one
 * the address names (`at=`). No read lists the quotes of a file.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react"

import { ApiError, type Api } from "../../api.ts"
import {
  decodePreviewText, previewKindOf, PREVIEW_IMAGE_MAX_BYTES, PREVIEW_MEDIA_MAX_BYTES, PREVIEW_OFFICE_MAX_BYTES, PREVIEW_TEXT_MAX_BYTES,
  readDiff, readRaw, readRecognized, readTable, readTextWindow, TooLarge, blobTypeOf, type PreviewKind, type TextWindow,
} from "../../file-read.ts"
import { officeViewLoader } from "../../file-preview.ts"
import { useI18n, useStrings, lookup } from "../../i18n.ts"
import { isKeyOnly, knowledgeApi, type Evidence, type FactDetail, type VersionProposal } from "../../knowledge-api.ts"
import { Markdown } from "../../observe/Markdown.tsx"
import { officeFormatOf, type OfficeFormat } from "../../office/office-format.ts"
import type { Entry } from "../../space-data.ts"
import { delimiterOf, parseDelimited } from "../../table-data.ts"
import { TableGrid } from "../../table-view.tsx"
import type { Transport } from "../../upload.ts"
import { Skeleton, useErrorText } from "../../ui.tsx"
import { formatBytes } from "../../snippets.ts"
import { ageText } from "../../time.ts"
import { Menu } from "../../x/Menu.tsx"
import { hrefOf, onLinkClick } from "../../x/open.ts"
import { nameOf } from "./files-model.ts"
import { openedOf } from "./LearnedTab.tsx"
import { FILES_STRINGS } from "./strings.ts"

/**
 * A version as the tab names it: `v3`, counted from the list the inspector read. `current`: the file as it stands.
 * `proposal`: the version was written as a proposal, in that state; it is never the current one.
 */
export type VersionRef = { readonly id: string; readonly n: number; readonly at: string; readonly current?: true; readonly proposal?: VersionProposal["status"] }

/** What was learned from a place in the file. */
export type Mark = {
  readonly memoryId: string
  readonly evidenceId: string
  readonly kind: string
  readonly text: string
  readonly status: string
  readonly quote: string
  readonly start: number | undefined
  readonly end: number | undefined
  readonly stale: boolean
  readonly versionId: string
  readonly servedAt: string | undefined
}

/** The marks one fact leaves in one file. */
export function marksOfFact(fact: FactDetail, entryId: string): readonly Mark[] {
  return (fact.evidence ?? []).filter((evidence: Evidence) => evidence.entry_id === entryId && evidence.quote !== undefined && evidence.quote.trim() !== "").map((evidence) => ({
    memoryId: fact.memory_id, evidenceId: evidence.evidence_id, kind: fact.kind, text: fact.text, status: fact.status,
    quote: evidence.quote ?? "", start: evidence.char_start, end: evidence.char_end, stale: evidence.stale, versionId: evidence.version_id,
    servedAt: (fact as { readonly last_served_at?: string }).last_served_at,
  }))
}

/** Where a mark's quote is in a text: its offsets where they still hold the quote, else the first place the quote stands. */
export function locate(text: string, mark: Pick<Mark, "quote" | "start" | "end">): { readonly start: number; readonly end: number } | undefined {
  if (mark.start !== undefined && mark.end !== undefined && text.slice(mark.start, mark.end) === mark.quote) return { start: mark.start, end: mark.end }
  const at = text.indexOf(mark.quote)
  if (at >= 0) return { start: at, end: at + mark.quote.length }
  // The text as written may break a line where the extracted text has one space.
  const loose = mark.quote.trim().split(/\s+/)
  if (loose.length < 2) return undefined
  const found = new RegExp(loose.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")).exec(text)
  return found === null ? undefined : { start: found.index, end: found.index + found[0].length }
}

/** The line (from 1) an offset of a text is on. */
export function lineOf(text: string, offset: number): number {
  let line = 1
  for (let index = text.indexOf("\n"); index >= 0 && index < offset; index = text.indexOf("\n", index + 1)) line += 1
  return line
}

export type Piece = { readonly kind: "run"; readonly text: string } | { readonly kind: "line"; readonly n: number; readonly parts: readonly { readonly text: string; readonly mark?: number }[]; readonly marks: readonly number[] }

/** A text cut for drawing: the lines a mark touches one by one with their number, everything between as one run. */
export function piecesOf(text: string, ranges: readonly ({ readonly start: number; readonly end: number } | undefined)[]): readonly Piece[] {
  const lines = text.split("\n")
  const pieces: Piece[] = []
  let run: string[] = []
  let offset = 0
  lines.forEach((line, index) => {
    const from = offset
    const to = offset + line.length
    offset = to + 1
    const touching = ranges.flatMap((range, mark) => (range !== undefined && range.start <= to && range.end > from && !(range.start === to && line.length > 0) ? [mark] : []))
    if (touching.length === 0) { run.push(line); return }
    if (run.length > 0) { pieces.push({ kind: "run", text: run.join("\n") }); run = [] }
    const cuts = [...new Set([0, line.length, ...touching.flatMap((mark) => { const range = ranges[mark]; return range === undefined ? [] : [Math.max(0, range.start - from), Math.min(line.length, range.end - from)] })])].sort((a, b) => a - b)
    const parts = cuts.slice(0, -1).map((cut, part) => {
      const end = cuts[part + 1] ?? line.length
      const mark = touching.find((candidate) => { const range = ranges[candidate]; return range !== undefined && range.start - from <= cut && range.end - from >= end })
      return { text: line.slice(cut, end), ...(mark === undefined ? {} : { mark }) }
    }).filter((part) => part.text !== "")
    pieces.push({ kind: "line", n: index + 1, parts, marks: touching })
  })
  if (run.length > 0) pieces.push({ kind: "run", text: run.join("\n") })
  return pieces
}

type Read<T> = { readonly state: "loading" } | { readonly state: "ready"; readonly value: T } | { readonly state: "error"; readonly error: unknown }

/** One read, done again when `key` changes or `retry` is called; an answer that arrives late is dropped. */
function useRead<T>(key: string, read: (signal: AbortSignal) => Promise<T>): { readonly now: Read<T>; readonly retry: () => void } {
  const [now, setNow] = useState<{ readonly key: string; readonly value: Read<T> }>({ key, value: { state: "loading" } })
  const [turn, setTurn] = useState(0)
  const fn = useRef(read)
  fn.current = read
  useEffect(() => {
    const stop = new AbortController()
    setNow({ key, value: { state: "loading" } })
    fn.current(stop.signal).then(
      (value) => { if (!stop.signal.aborted) setNow({ key, value: { state: "ready", value } }) },
      (error: unknown) => { if (!stop.signal.aborted) setNow({ key, value: { state: "error", error } }) },
    )
    return () => { stop.abort() }
  }, [key, turn])
  return { now: now.key === key ? now.value : { state: "loading" }, retry: useCallback(() => { setTurn((value) => value + 1) }, []) }
}

const Lines = () => <div className="x-f-skel" aria-busy="true"><Skeleton height={12} width="82%" /><Skeleton height={12} width="64%" /><Skeleton height={12} width="74%" /><Skeleton height={12} width="40%" /></div>

type Shared = {
  readonly transport: Transport
  readonly entry: Entry
  readonly version: string | undefined
  /** The read was refused to a console session: the inspector shows Learned instead, without an error. */
  readonly onRefused: () => void
  readonly download: (() => void) | undefined
}

/**
 * Whether the item in view has no path (a conversation, a note). Where its text cannot be read by id the answer is 404:
 * that is no deleted file, the tab is simply not this item's, so it is handled like a refused read.
 */
const Pathless = createContext(false)

/** Why a read gave nothing, in the words of the tab; Retry where trying again can help. */
function Failed({ error, retry, onRefused, download, size, limit }: {
  readonly error: unknown; readonly retry: () => void; readonly onRefused: () => void; readonly download?: (() => void) | undefined
  /** For a file past the cap it was read with: its size and the cap. */
  readonly size?: number | undefined; readonly limit?: number | undefined
}) {
  const s = useStrings(FILES_STRINGS)
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const pathless = useContext(Pathless)
  const refused = isKeyOnly(error) || (pathless && error instanceof ApiError && error.status === 404 && error.code !== "content_not_ready")
  useEffect(() => { if (refused) onRefused() }, [refused, onRefused])
  if (refused) return null
  const again = <button type="button" className="x-link" onClick={retry}>{t("common.retry")}</button>
  if (error instanceof TooLarge) {
    return (
      <p className="x-f-note" role="status">
        {s("f.tooLarge", { size: size === undefined ? "–" : formatBytes(size, language), limit: limit === undefined ? "–" : formatBytes(limit, language) })}
        {download !== undefined && <> <button type="button" className="x-link" onClick={download}>{t("verb.download")}</button></>}
      </p>
    )
  }
  if (error instanceof ApiError) {
    if (error.status === 404 && error.code === "content_not_ready") return <p className="x-f-note" role="status">{s("f.notReady")} {again}</p>
    if (error.status === 422 && error.code === "view_not_available") return <p className="x-f-note" role="status">{s("f.noText")}</p>
    if (error.status === 404) return <p className="x-f-note" role="alert">{s("f.record.gone")}</p>
  }
  return <p className="x-f-note" role="alert">{errorText(error)} {again}</p>
}

/** The text the engine extracted, a window at a time. */
function Extracted({ transport, entry, version, onRefused, label }: Shared & { readonly label: string | undefined }) {
  const s = useStrings(FILES_STRINGS)
  const { language } = useI18n()
  const [more, setMore] = useState<{ readonly windows: readonly TextWindow[]; readonly busy: boolean; readonly error?: unknown }>({ windows: [], busy: false })
  const key = `${entry.id}\n${version ?? ""}`
  const first = useRead(key, (signal) => readTextWindow(transport, entry.id, version, 0, signal))
  useEffect(() => { setMore({ windows: [], busy: false }) }, [key])
  if (first.now.state === "loading") return <Lines />
  if (first.now.state === "error") return <Failed error={first.now.error} retry={first.retry} onRefused={onRefused} />
  const windows = [first.now.value, ...more.windows]
  const last = windows[windows.length - 1] ?? first.now.value
  const shown = windows.reduce((sum, window) => sum + window.shown, 0)
  const text = windows.map((window) => window.text).join("")
  const load = () => {
    if (last.next === undefined || more.busy) return
    setMore({ ...more, busy: true })
    readTextWindow(transport, entry.id, version, last.next).then(
      (window) => { setMore((now) => ({ windows: [...now.windows, window], busy: false })) },
      (error: unknown) => { setMore((now) => ({ ...now, busy: false, error })) },
    )
  }
  if (text.trim() === "") return <p className="x-f-note" role="status">{s("f.noText")}</p>
  return (
    <>
      {label !== undefined && <div className="x-sec"><span className="x-lab">{label}</span></div>}
      <pre className="x-f-text" tabIndex={0} aria-label={label ?? s("f.text")}>{text}</pre>
      {last.next !== undefined && (
        <p className="x-f-more">
          <span className="x-muted">{s("f.shownChars", { shown: shown.toLocaleString(language), total: last.total.toLocaleString(language) })}</span>
          <button type="button" className="x-link" disabled={more.busy} onClick={load}>{s("f.showMore")}</button>
        </p>
      )}
    </>
  )
}

/** The note of a mark: what was learned, its state, and the way to the memory. */
function MarkNote({ mark, line, found, fileId, keep }: { readonly mark: Mark; readonly line: number | undefined; readonly found: boolean; readonly fileId: string; readonly keep: URLSearchParams }) {
  const s = useStrings(FILES_STRINGS)
  const { t, language } = useI18n()
  const state = mark.status === "candidate" ? t("x.status.toReview") : mark.status === "confirmed" ? t("x.status.confirmed") : lookup(language, `status.${mark.status}`, mark.status)
  return (
    <div className="x-f-marknote" data-mark-note={mark.evidenceId}>
      <div className="x-f-marknote-head"><span className="x-tag">{lookup(language, `mkind.${mark.kind}`, mark.kind)}</span><span className="x-f-marknote-text">{mark.text}</span></div>
      <div className="x-f-marknote-foot">
        <span className="x-muted">
          {[line === undefined ? undefined : s("f.mark.line", { n: line }), state, !found ? s("f.mark.stale") : undefined, mark.servedAt === undefined ? undefined : s("f.mark.served", { time: ageText(mark.servedAt, language) })].filter((part) => part !== undefined).join(" · ")}
        </span>
        <a className="x-link" href={hrefOf("/files", { kind: "memory", id: mark.memoryId, from: `file:${fileId}` }, keep)} onClick={onLinkClick}>{s("f.openMemory")}</a>
      </div>
    </div>
  )
}

/** Text as written, with the marked lines numbered and what was learned under them. */
function Source({ text, marks, at, fileId, keep, label }: { readonly text: string; readonly marks: readonly Mark[]; readonly at: string | undefined; readonly fileId: string; readonly keep: URLSearchParams; readonly label: string }) {
  const s = useStrings(FILES_STRINGS)
  const ranges = useMemo(() => marks.map((mark) => locate(text, mark)), [text, marks])
  const pieces = useMemo(() => piecesOf(text, ranges), [text, ranges])
  const target = marks.findIndex((mark) => mark.evidenceId === at || mark.memoryId === at)
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set(target >= 0 ? [target] : marks.length === 1 ? [0] : []))
  useEffect(() => { if (target >= 0) setOpen((now) => (now.has(target) ? now : new Set([...now, target]))) }, [target])
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (target < 0) return
    box.current?.querySelector(`[data-mark="${String(target)}"]`)?.scrollIntoView?.({ block: "center" })
  }, [target, pieces])
  const lost = marks.flatMap((mark, index) => (ranges[index] === undefined ? [mark] : []))
  return (
    <div ref={box} className="x-f-src" data-marked={marks.length > 0 ? "true" : undefined} role="group" aria-label={label}>
      {lost.map((mark) => <MarkNote key={mark.evidenceId} mark={mark} line={undefined} found={false} fileId={fileId} keep={keep} />)}
      {pieces.map((piece, index) => {
        if (piece.kind === "run") return <div key={index} className="x-f-run">{piece.text === "" ? "\n" : piece.text}</div>
        const shown = piece.marks.filter((mark) => open.has(mark))
        const first = piece.marks[0] ?? 0
        return (
          <div key={index} className="x-f-line" data-mark={String(first)}>
            <button
              type="button" className="x-f-ln" aria-expanded={shown.length > 0} aria-label={s("f.mark.show", { n: piece.n })}
              onClick={() => { setOpen((now) => { const next = new Set(now); for (const mark of piece.marks) { if (shown.length > 0) next.delete(mark); else next.add(mark) } return next }) }}
            >
              {piece.n}
            </button>
            <div className="x-f-run">{piece.parts.length === 0 ? "\n" : piece.parts.map((part, at2) => (part.mark === undefined ? part.text : <mark key={at2}>{part.text}</mark>))}</div>
            {shown.filter((mark) => { const range = ranges[mark]; return range !== undefined && lineOf(text, range.start) === piece.n }).map((mark) => {
              const found = marks[mark]
              return found === undefined ? null : <MarkNote key={found.evidenceId} mark={found} line={undefined} found fileId={fileId} keep={keep} />
            })}
          </div>
        )
      })}
    </div>
  )
}

/** A Markdown or text file: rendered or as written. */
function TextFile({ transport, entry, version, onRefused, download, kind, marks, at, keep }: Shared & { readonly kind: "markdown" | "text"; readonly marks: readonly Mark[]; readonly at: string | undefined; readonly keep: URLSearchParams }) {
  const s = useStrings(FILES_STRINGS)
  const key = `${entry.id}\n${version ?? ""}`
  const read = useRead(key, async (signal) => {
    const raw = await readRaw(transport, entry.id, version, PREVIEW_TEXT_MAX_BYTES, entry.file?.media_type ?? "", signal)
    return decodePreviewText(raw.bytes)
  })
  const box = useRef<HTMLDivElement>(null)
  const text = read.now.state === "ready" ? read.now.value : undefined
  const rendered = kind === "markdown"
  const target = marks.find((mark) => mark.evidenceId === at || mark.memoryId === at)
  useEffect(() => {
    if (!rendered || target === undefined || text === undefined) return
    const start = target.quote.trim().slice(0, 24).toLowerCase()
    const hit = [...(box.current?.querySelectorAll("mark") ?? [])].find((mark) => (mark.textContent ?? "").toLowerCase().startsWith(start) || start.startsWith((mark.textContent ?? "").toLowerCase()))
    hit?.scrollIntoView?.({ block: "center" })
  }, [rendered, target, text])
  if (read.now.state === "loading") return <Lines />
  // Too large to read whole, or not text after all: the extracted text, a window at a time.
  if (read.now.state === "error" && read.now.error instanceof TooLarge) return <Extracted transport={transport} entry={entry} version={version} onRefused={onRefused} download={download} label={s("f.extracted")} />
  if (read.now.state === "error") return <Failed error={read.now.error} retry={read.retry} onRefused={onRefused} download={download} />
  if (text === undefined) return <Extracted transport={transport} entry={entry} version={version} onRefused={onRefused} download={download} label={s("f.extracted")} />
  if (text.trim() === "") return <p className="x-f-note" role="status">{s("f.noText")}</p>
  return (
    <div ref={box}>
      {rendered
        ? (
          <>
            {marks.map((mark) => { const range = locate(text, mark); return <MarkNote key={mark.evidenceId} mark={mark} line={range === undefined ? undefined : lineOf(text, range.start)} found={range !== undefined} fileId={entry.id} keep={keep} /> })}
            <Markdown text={text} terms={marks.map((mark) => mark.quote)} className="x-f-md" />
          </>
        )
        : <Source text={text} marks={marks} at={at} fileId={entry.id} keep={keep} label={nameOf(entry)} />}
    </div>
  )
}

/** A CSV or TSV as rows and columns. */
function Delimited({ transport, entry, version, onRefused, download }: Shared) {
  const s = useStrings(FILES_STRINGS)
  const { language } = useI18n()
  const read = useRead(`${entry.id}\n${version ?? ""}`, async (signal) => {
    const raw = await readRaw(transport, entry.id, version, PREVIEW_TEXT_MAX_BYTES, entry.file?.media_type ?? "", signal)
    const text = decodePreviewText(raw.bytes)
    return text === undefined ? undefined : parseDelimited(text, delimiterOf(entry.file?.media_type ?? "", entry.file?.path ?? ""))
  })
  if (read.now.state === "loading") return <Lines />
  if (read.now.state === "error" && read.now.error instanceof TooLarge) return <Extracted transport={transport} entry={entry} version={version} onRefused={onRefused} download={download} label={s("f.extracted")} />
  if (read.now.state === "error") return <Failed error={read.now.error} retry={read.retry} onRefused={onRefused} download={download} />
  const table = read.now.value
  if (table === undefined) return <Extracted transport={transport} entry={entry} version={version} onRefused={onRefused} download={download} label={s("f.extracted")} />
  if (table.header.length === 0) return <p className="x-f-note" role="status">{s("f.noText")}</p>
  const n = (value: number): string => value.toLocaleString(language)
  return (
    <div className="x-f-table">
      <TableGrid columns={table.header} rows={table.rows} label={nameOf(entry)} />
      {table.truncated && <p className="x-f-note">{s("f.shownRows", { shown: n(table.rows.length), total: n(table.total) })}</p>}
      {table.columns > table.header.length && <p className="x-f-note">{s("f.shownColumns", { shown: n(table.header.length), total: n(table.columns) })}</p>}
    </div>
  )
}

/** The engine sends at most this many rows of a table (`view=table`). */
const TABLE_ROWS_MAX = 200

/** The tables the engine read from a file, as the file's record counts them: `rows` are rows of data, the header not among them. */
export type SheetCount = { readonly sheet?: string; readonly rows: number }

/**
 * The first table the engine read from a spreadsheet; where it read none, the extracted text. A note says so when rows
 * were left out or the file holds further sheets: nothing is said about a table that is shown whole.
 */
function SheetText(p: Shared & { readonly tables?: readonly SheetCount[] | undefined }) {
  const s = useStrings(FILES_STRINGS)
  const { language } = useI18n()
  const read = useRead(`${p.entry.id}\n${p.version ?? ""}`, (signal) => readTable(p.transport, p.entry.id, p.version, signal))
  if (read.now.state === "loading") return <Lines />
  if (read.now.state === "error" && isKeyOnly(read.now.error)) return <Failed error={read.now.error} retry={read.retry} onRefused={p.onRefused} />
  if (read.now.state === "error" || read.now.value.columns.length === 0) return <Extracted {...p} label={s("f.cells")} />
  const table = read.now.value
  const first = p.tables?.[0]
  const sheets = p.tables?.length ?? 1
  // The answer's own count includes the header row, so it is not compared: rows are missing only at the limit.
  const cut = table.rows.length >= TABLE_ROWS_MAX && (first === undefined || first.rows > table.rows.length)
  const shown = table.rows.length.toLocaleString(language)
  return (
    <div className="x-f-table">
      {sheets > 1 && <p className="x-lab x-f-lab">{first?.sheet === undefined ? s("f.sheetOf", { n: sheets }) : s("f.sheetNamed", { n: sheets, name: first.sheet })}</p>}
      <TableGrid columns={table.columns} rows={table.rows} label={nameOf(p.entry)} />
      {cut && <p className="x-f-note">{first === undefined ? s("f.shownRowsOnly", { shown }) : s("f.shownRows", { shown, total: first.rows.toLocaleString(language) })}</p>}
    </div>
  )
}

type OfficeViewer = ComponentType<{ readonly format: OfficeFormat; readonly bytes: Uint8Array<ArrayBuffer>; readonly name: string; readonly onFailed: (error: unknown) => void }>

/** An Office file with the viewer; when the viewer cannot draw it, its extracted text with the reason said once. */
function Office(p: Shared & { readonly format: OfficeFormat; readonly tables?: readonly SheetCount[] | undefined }) {
  const s = useStrings(FILES_STRINGS)
  const [broken, setBroken] = useState(false)
  const read = useRead(`${p.entry.id}\n${p.version ?? ""}`, async (signal) => {
    const [raw, View] = await Promise.all([
      readRaw(p.transport, p.entry.id, p.version, PREVIEW_OFFICE_MAX_BYTES, p.entry.file?.media_type ?? "", signal),
      officeViewLoader.load() as Promise<OfficeViewer>,
    ])
    return { bytes: raw.bytes, View }
  })
  const fallback = p.format === "xlsx" ? <SheetText {...p} /> : <Extracted {...p} label={s("f.extracted")} />
  if (read.now.state === "loading") return <Lines />
  if (read.now.state === "error" && (isKeyOnly(read.now.error) || (read.now.error instanceof ApiError && read.now.error.status === 404))) return <Failed error={read.now.error} retry={read.retry} onRefused={p.onRefused} />
  if (read.now.state === "error" && read.now.error instanceof TooLarge) return <><Failed error={read.now.error} retry={read.retry} onRefused={p.onRefused} download={p.download} size={p.entry.file?.size} limit={PREVIEW_OFFICE_MAX_BYTES} />{fallback}</>
  if (read.now.state === "error" || broken) return <><p className="x-lab x-f-lab" role="status">{s("f.cannotDraw")}</p>{fallback}</>
  const { View, bytes } = read.now.value
  return <div className="x-f-office"><View format={p.format} bytes={bytes} name={nameOf(p.entry)} onFailed={() => { setBroken(true) }} /></div>
}

/** A picture, a PDF in a frame, a sound or a film, from the file's own bytes. */
function Embedded(p: Shared & { readonly kind: "image" | "pdf" | "audio" | "video" }) {
  const s = useStrings(FILES_STRINGS)
  const name = nameOf(p.entry)
  const [url, setUrl] = useState<string | undefined>(undefined)
  const cap = p.kind === "image" ? PREVIEW_IMAGE_MAX_BYTES : PREVIEW_MEDIA_MAX_BYTES
  const read = useRead(`${p.entry.id}\n${p.version ?? ""}`, async (signal) => {
    const raw = await readRaw(p.transport, p.entry.id, p.version, cap, p.entry.file?.media_type ?? "", signal)
    // Only a type the console knows is given to the browser; anything else is not drawn.
    const type = p.kind === "pdf" ? "application/pdf" : blobTypeOf(raw.type)
    if (type === undefined) throw new ApiError(422, "view_not_available", "not a type the console draws")
    return new Blob([raw.bytes], { type })
  })
  const blob = read.now.state === "ready" ? read.now.value : undefined
  useEffect(() => {
    if (blob === undefined) { setUrl(undefined); return }
    const made = URL.createObjectURL(blob)
    setUrl(made)
    return () => { URL.revokeObjectURL(made) }
  }, [blob])
  const text = p.kind === "image" ? <Recognized {...p} /> : p.kind === "pdf" ? null : <Extracted {...p} label={s("f.transcript")} />
  if (read.now.state === "loading" || (read.now.state === "ready" && url === undefined)) return <Lines />
  if (read.now.state === "error") {
    if (isKeyOnly(read.now.error)) return <Failed error={read.now.error} retry={read.retry} onRefused={p.onRefused} />
    return <><Failed error={read.now.error} retry={read.retry} onRefused={p.onRefused} download={p.download} size={p.entry.file?.size} limit={cap} />{p.kind === "pdf" ? <Extracted {...p} label={s("f.extracted")} /> : text}</>
  }
  return (
    <>
      {p.kind === "image" && <div className="x-f-media"><img src={url} alt={name} /></div>}
      {p.kind === "pdf" && (
        <>
          {/* No sandbox: a browser does not run its PDF viewer in a sandboxed frame; the viewer isolates the file's scripts. */}
          <iframe className="x-f-frame" title={name} src={url} />
          <p className="x-f-more"><a className="x-link" href={url} target="_blank" rel="noreferrer">{s("f.openTab")}</a></p>
        </>
      )}
      {p.kind === "audio" && <div className="x-f-media"><audio controls src={url} aria-label={name} /></div>}
      {p.kind === "video" && <div className="x-f-media"><video controls src={url} aria-label={name} /></div>}
      {text}
    </>
  )
}

/** The text recognized in a picture, where there is any. */
function Recognized(p: Shared) {
  const s = useStrings(FILES_STRINGS)
  const read = useRead(`${p.entry.id}\n${p.version ?? ""}`, (signal) => readRecognized(p.transport, p.entry.id, p.version, signal))
  if (read.now.state !== "ready" || read.now.value.trim() === "") return null
  return (
    <>
      <div className="x-sec"><span className="x-lab">{s("f.recognized")}</span></div>
      <pre className="x-f-text" tabIndex={0} aria-label={s("f.recognized")}>{read.now.value}</pre>
    </>
  )
}

const OMITTED = new Set(["too_large", "not_text", "content_not_ready"])

/** What changed from the version before, as added and removed lines. */
function Changes({ transport, entry, from, to, onRefused }: { readonly transport: Transport; readonly entry: Entry; readonly from: VersionRef; readonly to: VersionRef; readonly onRefused: () => void }) {
  const s = useStrings(FILES_STRINGS)
  const read = useRead(`${entry.id}\n${from.id}\n${to.id}`, (signal) => readDiff(transport, entry.id, from.id, to.id, signal))
  if (read.now.state === "loading") return <Lines />
  if (read.now.state === "error") return <Failed error={read.now.error} retry={read.retry} onRefused={onRefused} />
  const diff = read.now.value
  if (diff.identical) return <p className="x-f-note" role="status">{s("f.diff.identical")}</p>
  if (diff.diff_omitted !== undefined) return <p className="x-f-note" role="status">{OMITTED.has(diff.diff_omitted) ? s(`f.diff.${diff.diff_omitted as "too_large" | "not_text" | "content_not_ready"}`) : s("f.diff.not_text")}</p>
  return (
    <pre className="x-f-diff" tabIndex={0} aria-label={s("f.diff.label", { a: from.n, b: to.n })}>
      {(diff.unified_diff ?? "").split("\n").map((line, index) => (
        <span key={index} data-line={line.startsWith("+") && !line.startsWith("+++") ? "added" : line.startsWith("-") && !line.startsWith("---") ? "removed" : line.startsWith("@@") ? "hunk" : undefined}>{line}{"\n"}</span>
      ))}
    </pre>
  )
}

/** The marks of this file the inspector may draw: the statements opened from Learned, and the one the address names. */
export function useMarks(api: Api, entryId: string, at: string | undefined, enabled: boolean): readonly Mark[] {
  const [marks, setMarks] = useState<readonly Mark[]>([])
  const wanted = enabled ? [...new Set([...openedOf(entryId), ...(at === undefined ? [] : [at])])].join("\n") : ""
  useEffect(() => {
    if (wanted === "") { setMarks([]); return }
    let live = true
    const client = knowledgeApi(api)
    const factOf = (id: string) => client.fact(id.startsWith("fact:") ? id : `fact:${id}`).then((fact) => marksOfFact(fact, entryId), () => [] as readonly Mark[])
    void (async () => {
      const found = (await Promise.all(openedOf(entryId).map(factOf))).flat()
      const has = (list: readonly Mark[]) => at === undefined || list.some((mark) => mark.evidenceId === at || mark.memoryId === at)
      if (!has(found)) {
        // `at` is a memory's id, or the id of a quote: then the statements of this file are read until one holds it.
        const own = await factOf(at ?? "")
        found.push(...own)
        if (!has(found)) {
          const page = await client.memoriesOf(entryId).then((body) => body.data, () => [])
          for (const memory of page.slice(0, AT_SCAN)) {
            if (!live) return
            const next = await factOf(memory.id)
            if (has(next)) { found.push(...next.filter((mark) => mark.evidenceId === at)); break }
          }
        }
      }
      const seen = new Set<string>()
      if (live) setMarks(found.filter((mark) => (seen.has(mark.evidenceId) ? false : (seen.add(mark.evidenceId), true))))
    })()
    return () => { live = false }
  }, [api, entryId, at, wanted])
  return marks
}

/** How many statements are read to find the quote an address names. */
export const AT_SCAN = 12

/** Whether a kind is drawn from text the engine extracted when documents cannot be embedded. */
export const textOnly = (kind: PreviewKind): boolean => kind === "pdf" || kind === "office"

export function ContentTab({ api, entry, tables, versions, reserved = false, version, diff, onVersion, onDiff, at, mapped, embeds, download, keep, onRefused }: {
  readonly api: Api
  readonly entry: Entry
  /** The tables read from the file, where its record is read: how many rows and sheets there are. */
  readonly tables?: readonly SheetCount[] | undefined
  /** Newest first; empty where the versions are not known (the pickers then hold their place, disabled). */
  readonly versions: readonly VersionRef[]
  /** The file has versions to pick from, and they are still being read: the controls hold their place. */
  readonly reserved?: boolean
  /** The version in view; the current one when absent. */
  readonly version: string | undefined
  /** Changes from the version before, in place of the text. */
  readonly diff: boolean
  readonly onVersion: (id: string | undefined) => void
  readonly onDiff: (on: boolean) => void
  readonly at: string | undefined
  /** The deployment has the knowledge map: evidence can be read. */
  readonly mapped: boolean
  /** A PDF is drawn in a frame and an Office file with its viewer; `false`: both as extracted text. */
  readonly embeds: boolean
  readonly download: (() => void) | undefined
  readonly keep: URLSearchParams
  readonly onRefused: () => void
}) {
  const s = useStrings(FILES_STRINGS)
  const { language } = useI18n()
  const transport = useMemo<Transport>(() => ({ baseUrl: api.baseUrl, fetch: api.fetch }), [api])
  const kind = previewKindOf(entry)
  const current = versions.find((candidate) => candidate.current === true)
  const shown = versions.find((candidate) => candidate.id === version) ?? current
  // What a version is compared with is a state the file had: a proposal in between never was one.
  const before = shown === undefined ? undefined : versions.slice(versions.indexOf(shown) + 1).find((candidate) => candidate.proposal === undefined)
  const old = shown !== undefined && shown.id !== current?.id
  const read = old ? shown.id : undefined
  const marks = useMarks(api, entry.id, at, mapped && !diff && (kind === "markdown" || kind === "text"))
  const visible = useMemo(() => marks.filter((mark) => !old || mark.versionId === shown.id), [marks, old, shown])
  const shared: Shared = { transport, entry, version: read, onRefused, download }
  const format = officeFormatOf(entry.file?.media_type ?? "", entry.file?.path ?? "")

  let body: ReactNode
  if (diff && before !== undefined && shown !== undefined) body = <Changes transport={transport} entry={entry} from={before} to={shown} onRefused={onRefused} />
  else if (diff && (reserved || (version === undefined && versions.length === 0))) body = <Lines />
  else if (diff) body = <p className="x-f-note" role="status">{s("f.changesFirst")}</p>
  // A file that could not be read has no document to draw: a frame would show the browser's own error. The banner above says why.
  else if (!old && entry.knowledge.state === "failed" && (kind === "pdf" || kind === "office")) body = null
  else if (kind === "markdown" || kind === "text") body = <TextFile {...shared} kind={kind} marks={visible} at={at} keep={keep} />
  else if (kind === "table") body = <Delimited {...shared} />
  else if (kind === "office" && embeds && format !== undefined) body = <Office {...shared} format={format} tables={tables} />
  else if (kind === "office") body = format === "xlsx" ? <SheetText {...shared} tables={tables} /> : <Extracted {...shared} label={s("f.extracted")} />
  else if (kind === "pdf" && !embeds) body = <Extracted {...shared} label={s("f.extracted")} />
  else if (kind === "image" || kind === "pdf" || kind === "audio" || kind === "video") body = <Embedded {...shared} kind={kind} />
  else body = <Extracted {...shared} label={undefined} />

  return (
    <Pathless.Provider value={entry.file === null}>
    <div className="x-f-content">
      {/* One version has nothing to compare and nothing to pick. */}
      {(versions.length >= 2 || reserved) && (
      <div className="x-f-contentbar">
        <span className="x-seg" role="group" aria-label={s("f.tab.content")}>
          <button type="button" aria-pressed={!diff} onClick={() => { onDiff(false) }}>{s("f.text")}</button>
          <button type="button" aria-pressed={diff} disabled={before === undefined || shown === undefined} onClick={() => { onDiff(true) }}>
            {before === undefined || shown === undefined ? s("f.changesNone") : s("f.changes", { a: before.n, b: shown.n })}
          </button>
        </span>
        <span className="x-spacer" />
        <span className="x-f-versions">
          <Menu
            label={s("f.version")} align="end"
            items={versions.map((candidate) => ({
              id: candidate.id,
              label: `${candidate.id === current?.id ? s("f.versionCurrent", { n: candidate.n }) : s("f.versionOld", { n: candidate.n, time: ageText(candidate.at, language) })}${candidate.proposal === undefined ? "" : ` · ${s(`f.proposal.${candidate.proposal}`)}`}`,
              onSelect: () => { onVersion(candidate.id === current?.id ? undefined : candidate.id) },
            }))}
          >
            {shown === undefined ? s("f.version") : old ? s("f.versionOld", { n: shown.n, time: ageText(shown.at, language) }) : s("f.versionCurrent", { n: shown.n })}
            <i className="x-icon" data-icon="down" data-size="10" aria-hidden="true" />
          </Menu>
        </span>
      </div>
      )}
      <div key={`${read ?? ""}\n${String(diff)}`} className="x-f-body" data-kind={kind}>{body}</div>
    </div>
    </Pathless.Provider>
  )
}
