/**
 * Editing a text file in the console: read it with its `ETag`, change it, write it back with `If-Match`.
 *
 * The rules are the classic dashboard's "Save file" (`clients/mirabase-cli/internal/web/assets/app.js`): only UTF-8 text
 * of at most 1 MiB with one kind of line ending opens for editing; the file keeps its media type and line endings (and
 * a byte-order mark, when it had one); a save replaces the file only if nobody changed it since it was opened (412 →
 * `conflict`, the page offers to reload). A new file is written with `If-None-Match: *`, so it never replaces one.
 */
import { ApiError, errorOf } from "./api.ts"
import type { Transport, WriteReceipt } from "./upload.ts"

/** Larger files are not opened for editing (the same limit as `PATCH files` and the classic dashboard). */
export const TEXT_EDIT_MAX_BYTES = 1024 * 1024

/** `mirabase web` serves every text file as `text/plain` and names the engine's type in this header. */
export const UPSTREAM_TYPE_HEADER = "x-mirabase-upstream-type"

/** Whether a media type is text a person can read and edit as it is: markup, data and code included. */
export function isTextType(mediaType: string): boolean {
  const type = (mediaType.split(";")[0] ?? "").trim().toLowerCase()
  if (type.startsWith("text/") || type.endsWith("+xml") || type.endsWith("+json")) return true
  return [
    "application/json", "application/xml", "application/javascript", "application/ecmascript", "application/x-javascript",
    "application/yaml", "application/x-yaml", "application/toml", "application/x-ndjson", "application/sql", "application/x-sh",
  ].includes(type)
}

/** Whether a file can be opened in the editor, judged from what the list already says (type and size). */
export function isEditable(file: { readonly media_type: string; readonly size: number }): boolean {
  return isTextType(file.media_type) && file.size <= TEXT_EDIT_MAX_BYTES
}

export type LineEnding = "\n" | "\r\n"

/** Why a file did not open for editing. */
export type NotEditable = "too_large" | "not_text" | "mixed_line_endings"

export type DecodedText = { readonly text: string; readonly eol: LineEnding; readonly bom: boolean }

/** UTF-8 bytes as text with one kind of line ending, or why they cannot be edited without changing them. */
export function decodeText(bytes: Uint8Array): DecodedText | NotEditable {
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return "not_text"
  }
  const bom = text.startsWith("﻿")
  if (bom) text = text.slice(1)
  const crlf = (text.match(/\r\n/gu) ?? []).length
  const lf = (text.match(/\n/gu) ?? []).length
  const cr = (text.match(/\r/gu) ?? []).length
  if (crlf > 0 && (crlf !== lf || crlf !== cr)) return "mixed_line_endings"
  if (crlf === 0 && cr > 0) return "mixed_line_endings"
  return { text: crlf > 0 ? text.replace(/\r\n/gu, "\n") : text, eol: crlf > 0 ? "\r\n" : "\n", bom }
}

/** The text as the bytes to write: the file's own line endings and byte-order mark. */
export function encodeText(text: string, eol: LineEnding, bom: boolean): Uint8Array<ArrayBuffer> {
  const normal = text.replace(/\r\n?/gu, "\n")
  const body = eol === "\r\n" ? normal.replace(/\n/gu, "\r\n") : normal
  return new TextEncoder().encode(bom ? `﻿${body}` : body)
}

/** A text file as opened: what to show and what a save needs to send back. */
export type OpenedText = DecodedText & {
  readonly path: string
  /** The `ETag` it was read at, sent as `If-Match`. */
  readonly etag: string
  readonly mediaType: string
}

export class NotEditableError extends Error {
  override readonly name = "NotEditableError"
  readonly reason: NotEditable
  constructor(reason: NotEditable) {
    super(reason)
    this.reason = reason
  }
}

const filesPath = (spaceId: string, path: string): string =>
  `/v2/spaces/${encodeURIComponent(spaceId)}/files?path=${encodeURIComponent(path)}`

export async function call(transport: Transport, path: string, init: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await transport.fetch(`${transport.baseUrl}${path}`, { credentials: "include", ...init })
  } catch {
    throw new ApiError(0, "network_error", "could not reach the API")
  }
  if (!response.ok) throw await errorOf(response)
  return response
}

/** Reads the file at `path` for editing. Throws `NotEditableError` when it is not text the editor can keep intact. */
export async function openText(transport: Transport, spaceId: string, path: string): Promise<OpenedText> {
  const response = await call(transport, filesPath(spaceId, path), { method: "GET" })
  const served = response.headers.get("content-type") ?? ""
  const mediaType = response.headers.get(UPSTREAM_TYPE_HEADER) ?? served
  if (!isTextType(mediaType) && !isTextType(served)) {
    await response.body?.cancel()
    throw new NotEditableError("not_text")
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > TEXT_EDIT_MAX_BYTES) throw new NotEditableError("too_large")
  const decoded = decodeText(bytes)
  if (typeof decoded === "string") throw new NotEditableError(decoded)
  return { ...decoded, path, etag: response.headers.get("etag") ?? "", mediaType: (mediaType.split(";")[0] ?? "").trim() || "text/plain" }
}

/** A save that lost the race: the file changed (or appeared) since it was opened. */
export function isConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 412
}

/**
 * Writes `text` to the file. With `opened`, replaces it only if it is still at that `ETag`; without, creates `path` and
 * fails with 412 if a file is already there. Returns the new receipt and the `ETag` to send on the next save.
 */
export async function saveText(transport: Transport, spaceId: string, path: string, text: string, opened: OpenedText | undefined, newType = "text/markdown"): Promise<WriteReceipt & { readonly etag: string }> {
  const headers: Record<string, string> = opened === undefined
    ? { "content-type": `${newType}; charset=utf-8`, "if-none-match": "*" }
    : { "content-type": opened.mediaType, ...(opened.etag === "" ? {} : { "if-match": opened.etag }) }
  const body = opened === undefined ? encodeText(text, "\n", false) : encodeText(text, opened.eol, opened.bom)
  const response = await call(transport, filesPath(spaceId, path), { method: "PUT", headers, body })
  const data = await response.json().catch(() => ({})) as { entry?: { id?: string }; version_id?: string; version_created?: boolean }
  if (response.status === 202) return { entryId: "", versionId: "", created: false, proposal: true, etag: opened?.etag ?? "" }
  const versionId = data.version_id ?? ""
  return {
    entryId: data.entry?.id ?? "", versionId, created: data.version_created !== false, proposal: false,
    etag: response.headers.get("etag") ?? (versionId === "" ? "" : `"${versionId}"`),
  }
}

/** The media type a new file is created with, by its name. */
export function newFileType(name: string): string {
  const lower = name.toLowerCase()
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "text/markdown"
  if (lower.endsWith(".json")) return "application/json"
  if (lower.endsWith(".csv")) return "text/csv"
  return "text/plain"
}
