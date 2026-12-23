/**
 * Reading a file in the console, read-only: which way a file is shown (decided from the list's type and name, before
 * any request), how much of it may be read, and the reads behind the preview (`GET /v2/entries/{id}/content` with
 * `view=raw`, a `view=text` window, `view=table` and `view=recognized`, and `GET /v2/entries/{id}/diff`). The page is
 * `pages/files/ContentTab.tsx`.
 *
 * Bytes become a Blob only for the types in `blobTypeOf`: bitmaps, the audio and video the browsers play, and PDF. SVG,
 * HTML and XML never do: opened at the top level, such a blob would run its scripts as the console.
 */
import { ApiError } from "./api.ts"
import { officeFormatOf } from "./office/office-format.ts"
import { UPSTREAM_TYPE_HEADER, TEXT_EDIT_MAX_BYTES, call, isTextType } from "./text-edit.ts"
import type { Transport } from "./upload.ts"

/** Text and Markdown are read whole up to this size (the editor's limit); larger files are read in windows of extracted text. */
export const PREVIEW_TEXT_MAX_BYTES = TEXT_EDIT_MAX_BYTES
export const PREVIEW_IMAGE_MAX_BYTES = 20 * 1024 * 1024
/** PDF, audio and video. */
export const PREVIEW_MEDIA_MAX_BYTES = 50 * 1024 * 1024
/** Word, PowerPoint and Excel files drawn in the browser (`office/OfficeView.tsx`). */
export const PREVIEW_OFFICE_MAX_BYTES = 50 * 1024 * 1024
export const PREVIEW_DOWNLOAD_MAX_BYTES = 100 * 1024 * 1024
/** Characters of extracted text per read (`READ_MAX_CHARS` of the engine). */
export const PREVIEW_TEXT_WINDOW = 100_000

export type PreviewKind = "markdown" | "text" | "table" | "office" | "image" | "pdf" | "audio" | "video" | "extracted"

const BITMAP_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"] as const
const AUDIO_TYPES = ["audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm", "audio/flac"] as const
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/ogg", "video/quicktime"] as const
const BLOB_TYPES: ReadonlySet<string> = new Set<string>([...BITMAP_TYPES, ...AUDIO_TYPES, ...VIDEO_TYPES, "application/pdf"])

const bareType = (mediaType: string): string => (mediaType.split(";")[0] ?? "").trim().toLowerCase()

/** The type a Blob may be given, or nothing: the allowlist is the only source, never the server's header. */
export function blobTypeOf(mediaType: string): string | undefined {
  const type = bareType(mediaType)
  return BLOB_TYPES.has(type) ? type : undefined
}

/** How a file is shown. `file === null` (a URL or conversation entry) has no original, only extracted text. */
export function previewKindOf(entry: { readonly file: { readonly path: string; readonly media_type: string } | null }): PreviewKind {
  if (entry.file === null) return "extracted"
  const type = bareType(entry.file.media_type)
  const name = entry.file.path.toLowerCase()
  if (type === "text/markdown" || type === "text/x-markdown" || name.endsWith(".md") || name.endsWith(".markdown")) return "markdown"
  if (officeFormatOf(type, name) !== undefined) return "office"
  // Before plain text: text/csv is text, and shown as a table.
  if (type === "text/csv" || type === "text/tab-separated-values" || name.endsWith(".csv") || name.endsWith(".tsv")) return "table"
  // Before the images: image/svg+xml is markup, so it is shown as source and never as a picture.
  if (isTextType(type)) return "text"
  if ((BITMAP_TYPES as readonly string[]).includes(type)) return "image"
  if (type === "application/pdf") return "pdf"
  if ((AUDIO_TYPES as readonly string[]).includes(type)) return "audio"
  if ((VIDEO_TYPES as readonly string[]).includes(type)) return "video"
  return "extracted"
}

/** The type of the original as the response says: the page's server names it in a header, since it downgrades the type it serves. */
export function servedTypeOf(headers: Headers, listed: string): string {
  return headers.get(UPSTREAM_TYPE_HEADER) ?? headers.get("content-type") ?? listed
}

/** The body is longer than the cap it was read with. */
export class TooLarge extends Error {
  override readonly name = "TooLarge"
  constructor() {
    super("too_large")
  }
}

/** Reads a body up to `cap` bytes: past it the stream is cancelled and nothing more is read, whatever the list said the size was. */
export async function readCapped(response: Response, cap: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = response.body?.getReader()
  if (reader === undefined) {
    const whole = new Uint8Array(await response.arrayBuffer())
    if (whole.byteLength > cap) throw new TooLarge()
    return whole
  }
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > cap) {
      await reader.cancel()
      throw new TooLarge()
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return bytes
}

/** UTF-8 text without its byte-order mark, or nothing when the bytes are not UTF-8 (the preview then shows the extracted text). */
export function decodePreviewText(bytes: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
    return text.startsWith("﻿") ? text.slice(1) : text
  } catch {
    return undefined
  }
}

/** The version written just before `versionId`, whatever order the list came in; nothing for the first one. */
export function previousVersionOf(versions: readonly { readonly version_id: string; readonly written_at: string }[], versionId: string): string | undefined {
  const oldestFirst = [...versions].sort((a, b) => a.written_at.localeCompare(b.written_at))
  const at = oldestFirst.findIndex((version) => version.version_id === versionId)
  return at > 0 ? oldestFirst[at - 1]?.version_id : undefined
}

export function contentPath(entryId: string, query: { readonly view: "raw" | "text" | "table" | "recognized"; readonly version?: string; readonly offset?: number }): string {
  const parts = [`view=${query.view}`]
  if (query.view === "text") parts.push(`max_chars=${String(PREVIEW_TEXT_WINDOW)}`, `offset=${String(query.offset ?? 0)}`)
  if (query.version !== undefined) parts.push(`version=${encodeURIComponent(query.version)}`)
  return `/v2/entries/${encodeURIComponent(entryId)}/content?${parts.join("&")}`
}

export function diffPath(entryId: string, from: string, to: string): string {
  return `/v2/entries/${encodeURIComponent(entryId)}/diff?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
}

/** A file's original bytes (at `version`, else the current one) and the type they were stored with. Throws `ApiError`, or `TooLarge` past `cap`. */
export async function readRaw(
  transport: Transport, entryId: string, version: string | undefined, cap: number, listedType: string, signal?: AbortSignal,
): Promise<{ readonly bytes: Uint8Array<ArrayBuffer>; readonly type: string }> {
  const response = await call(transport, contentPath(entryId, { view: "raw", ...(version === undefined ? {} : { version }) }), { method: "GET", ...(signal === undefined ? {} : { signal }) })
  const type = servedTypeOf(response.headers, listedType)
  try {
    return { bytes: await readCapped(response, cap), type }
  } catch (caught) {
    if (caught instanceof TooLarge || caught instanceof ApiError) throw caught
    throw new ApiError(0, "network_error", "could not reach the API")
  }
}

/** One window of a file's extracted text. `next` is where the following window starts, when there is one. */
export type TextWindow = { readonly text: string; readonly shown: number; readonly total: number; readonly next?: number }

export async function readTextWindow(transport: Transport, entryId: string, version: string | undefined, offset: number, signal?: AbortSignal): Promise<TextWindow> {
  const response = await call(transport, contentPath(entryId, { view: "text", offset, ...(version === undefined ? {} : { version }) }), { method: "GET", ...(signal === undefined ? {} : { signal }) })
  const body = await response.json() as { text?: string; content_window?: { returned_chars: number; total_chars: number; truncated: boolean; next_offset?: number } }
  const text = body.text ?? ""
  const window = body.content_window
  return {
    text, shown: window?.returned_chars ?? text.length, total: window?.total_chars ?? text.length,
    ...(window?.truncated === true && window.next_offset !== undefined ? { next: window.next_offset } : {}),
  }
}

export type VersionDiff = { readonly identical: boolean; readonly unified_diff?: string; readonly diff_omitted?: string }

export async function readDiff(transport: Transport, entryId: string, from: string, to: string, signal?: AbortSignal): Promise<VersionDiff> {
  const response = await call(transport, diffPath(entryId, from, to), { method: "GET", ...(signal === undefined ? {} : { signal }) })
  return await response.json() as VersionDiff
}

/** The first rows of a file's first table, as the engine parsed it (`view=table`): at most 200 rows; `row_count` is all of them. */
export type EngineTable = { readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[]; readonly row_count: number }

export async function readTable(transport: Transport, entryId: string, version: string | undefined, signal?: AbortSignal): Promise<EngineTable> {
  const response = await call(transport, contentPath(entryId, { view: "table", ...(version === undefined ? {} : { version }) }), { method: "GET", ...(signal === undefined ? {} : { signal }) })
  const body = await response.json() as { table?: Partial<EngineTable> }
  return { columns: body.table?.columns ?? [], rows: body.table?.rows ?? [], row_count: body.table?.row_count ?? 0 }
}

/** The text recognized in a picture or a scan (`view=recognized`). A 422 `view_not_available`: nothing was recognized. */
export async function readRecognized(transport: Transport, entryId: string, version: string | undefined, signal?: AbortSignal): Promise<string> {
  const response = await call(transport, contentPath(entryId, { view: "recognized", ...(version === undefined ? {} : { version }) }), { method: "GET", ...(signal === undefined ? {} : { signal }) })
  const body = await response.json() as { text?: string }
  return body.text ?? ""
}
