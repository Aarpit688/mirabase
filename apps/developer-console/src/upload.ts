/**
 * Uploading files from the Files page: the same two ways the SDKs write a file.
 *
 * - Up to `PUT_MAX_BYTES` (16 MiB, the limit of `PUT /v2/spaces/{s}/files`): one `PUT` with the bytes.
 * - Larger: `POST /v2/spaces/{s}/uploads` (size, media type, SHA-256), `POST /v2/uploads/{id}/parts` for signed URLs (at
 *   most 128 parts per call), one `PUT` per part of exactly `part_size` bytes (the last one shorter), then
 *   `POST /v2/uploads/{id}/complete` with every part's `ETag`. The part size comes from the API, not from here.
 *
 * A new file never replaces one that is there: every write carries `If-None-Match: *`, and a 412 is reported as
 * `exists` so the page can offer to replace it (the same rule as the classic dashboard's "Save file"). Replacing sends no
 * condition: the last write wins.
 *
 * Nothing here draws anything; `file-writes.tsx` does. The transport is the console's own (`Api.fetch` and `baseUrl`):
 * in the local edition it goes through `mirabase web`, which adds the key.
 */
import { ApiError, errorOf } from "./api.ts"

/** `PUT /v2/spaces/{s}/files` takes at most this many bytes; a larger file goes through an upload. */
export const PUT_MAX_BYTES = 16 * 1024 * 1024

/** `POST /v2/uploads/{id}/parts` signs at most this many parts per call. */
export const PARTS_PER_REQUEST = 128

export type Transport = { readonly baseUrl: string; readonly fetch: typeof fetch }

/** What a finished write left: the file's Entry and the version that holds the bytes. */
export type WriteReceipt = {
  readonly entryId: string
  readonly versionId: string
  /** False when the bytes were the same as the file's current version (nothing new to process). */
  readonly created: boolean
  /** The write became a proposal (an Agent key in `proposal` mode): the file changes when a reviewer approves it. */
  readonly proposal: boolean
}

/** A part of a large file: its number (from 1) and the byte range `[start, end)`. */
export type PartPlan = { readonly number: number; readonly start: number; readonly end: number }

/** The parts of a file of `size` bytes cut at `partSize`: every part `partSize` long except the last. */
export function planParts(size: number, partSize: number): readonly PartPlan[] {
  if (!Number.isSafeInteger(size) || size <= 0) return []
  if (!Number.isSafeInteger(partSize) || partSize <= 0) throw new RangeError("part size must be a positive integer")
  const parts: PartPlan[] = []
  for (let start = 0, number = 1; start < size; start += partSize, number += 1) {
    parts.push({ number, start, end: Math.min(size, start + partSize) })
  }
  return parts
}

/** The part numbers cut into the batches one `parts` call signs. */
export function partBatches(parts: readonly PartPlan[], perRequest = PARTS_PER_REQUEST): readonly (readonly PartPlan[])[] {
  const batches: PartPlan[][] = []
  for (let at = 0; at < parts.length; at += perRequest) batches.push(parts.slice(at, at + perRequest))
  return batches
}

/** Whether a file of this size goes through an upload rather than one `PUT`. */
export function needsUpload(size: number): boolean {
  return size > PUT_MAX_BYTES
}

/** Why a name cannot be a file or folder name here; `undefined` when it can. */
export type NameProblem = "empty" | "slash" | "dots" | "control" | "long"

export function nameProblem(name: string): NameProblem | undefined {
  if (name.trim() === "") return "empty"
  if (name.includes("/") || name.includes("\\")) return "slash"
  if (name === "." || name === "..") return "dots"
  if ([...name].some((char) => { const code = char.charCodeAt(0); return code < 0x20 || code === 0x7f })) return "control"
  if (new TextEncoder().encode(name).length > 255) return "long"
  return undefined
}

/** `folder` (`/` or `/notes`) and a name joined into a path: `/a.md`, `/notes/a.md`. */
export function joinPath(folder: string, name: string): string {
  // Trailing slashes come off without a regular expression: `/+$` retries from every slash of a long run that does
  // not reach the end, which is quadratic.
  let end = folder.length
  while (end > 0 && folder[end - 1] === "/") end -= 1
  return `${folder.slice(0, end)}/${name}`
}

/** The folder a path is in: `/notes/a.md` → `/notes`, `/a.md` → `/`. */
export function folderOf(path: string): string {
  const at = path.lastIndexOf("/")
  return at <= 0 ? "/" : path.slice(0, at)
}

/** Whether `path` is `root` or inside it (`root` `/` holds everything). */
export function isWithin(path: string, root: string | undefined): boolean {
  if (root === undefined || root === "/" || root === "") return true
  return path === root || path.startsWith(`${root}/`)
}

/** Media types by extension, for files the browser gives no type (it often has none for `.md` and `.csv`). */
const TYPES: Readonly<Record<string, string>> = {
  md: "text/markdown", markdown: "text/markdown", txt: "text/plain", text: "text/plain", log: "text/plain",
  csv: "text/csv", tsv: "text/tab-separated-values", json: "application/json", jsonl: "application/x-ndjson",
  html: "text/html", htm: "text/html", xml: "application/xml", yaml: "application/yaml", yml: "application/yaml",
  pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", mp4: "video/mp4", mov: "video/quicktime",
}

/** The media type a file is written with: the browser's when it has one, else by extension, else bytes. */
export function mediaTypeOf(file: { readonly name: string; readonly type: string }): string {
  const given = file.type.trim().toLowerCase()
  if (given !== "") return given
  const dot = file.name.lastIndexOf(".")
  const extension = dot < 0 ? "" : file.name.slice(dot + 1).toLowerCase()
  return TYPES[extension] ?? "application/octet-stream"
}

/** Base64 SHA-256 of the whole file, the `checksum_sha256` an upload is checked against on completion. */
export async function sha256Base64(blob: Blob): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))
  let binary = ""
  for (const byte of digest) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** The 412 of a write that would replace a file: the page offers "Replace". */
export function isExists(error: unknown): boolean {
  return error instanceof ApiError && error.status === 412
}

/**
 * The part URLs of an engine that keeps originals itself (`/local-objects/p/…`) point at the API's own address; the
 * console's transport reaches those. A URL anywhere else (an S3 bucket) is fetched as it is, without cookies; a browser
 * policy that forbids it surfaces as `store_unreachable`.
 */
function partFetch(transport: Transport, url: string): typeof fetch {
  return url.startsWith(`${transport.baseUrl}/`) ? transport.fetch : (input, init) => fetch(input, { ...init, credentials: "omit" })
}

type FileWriteBody = { readonly entry?: { readonly id?: string }; readonly version_id?: string; readonly version_created?: boolean }

async function receiptOf(response: Response): Promise<WriteReceipt> {
  const body = await response.json().catch(() => ({})) as FileWriteBody
  if (response.status === 202) return { entryId: "", versionId: "", created: false, proposal: true }
  return { entryId: body.entry?.id ?? "", versionId: body.version_id ?? "", created: body.version_created !== false, proposal: false }
}

async function request(transport: Transport, path: string, init: RequestInit): Promise<Response> {
  try {
    return await transport.fetch(`${transport.baseUrl}${path}`, { credentials: "include", ...init })
  } catch {
    throw new ApiError(0, "network_error", "could not reach the API")
  }
}

async function send(transport: Transport, path: string, init: RequestInit): Promise<Response> {
  const response = await request(transport, path, init)
  if (!response.ok) throw await errorOf(response)
  return response
}

/** How often a write is sent again after the API asked to slow down, and the longest wait it is given each time. */
const RATE_RETRIES = 5
const RATE_WAIT_MAX_S = 60

/**
 * `send`, waiting out the request rate (429 `rate_limited`) for as long as the API says: a folder of small files goes
 * faster than an account may write per minute, and the rest of it should follow, not fail. An exhausted quota is a 429
 * too, and no wait helps it.
 */
async function sendPaced(transport: Transport, path: string, init: RequestInit, wait: (ms: number) => Promise<void>): Promise<Response> {
  for (let left = RATE_RETRIES; ; left -= 1) {
    const response = await request(transport, path, init)
    if (response.ok) return response
    const error = await errorOf(response)
    if (left === 0 || error.status !== 429 || error.code !== "rate_limited") throw error
    const asked = Number(response.headers.get("retry-after") ?? "")
    await wait(Math.min(RATE_WAIT_MAX_S, asked > 0 ? asked : 5) * 1000)
    if (init.signal?.aborted === true) throw error
  }
}

const filesPath = (spaceId: string, path: string): string =>
  `/v2/spaces/${encodeURIComponent(spaceId)}/files?path=${encodeURIComponent(path)}`

export type UploadOptions = {
  /** Replace a file already at the path. Without it a file that is there fails with 412. */
  readonly replace?: boolean
  /** Bytes sent so far of the whole file. */
  readonly onProgress?: (sent: number, total: number) => void
  readonly signal?: AbortSignal
  /** How a wait for the request rate is spent; tests do not sit it out. */
  readonly wait?: (ms: number) => Promise<void>
}

/** Writes `file` at `path` in the Space: one `PUT` when it fits, a multipart upload when it does not. */
export async function uploadFile(transport: Transport, spaceId: string, path: string, file: Blob & { readonly name: string }, options: UploadOptions = {}): Promise<WriteReceipt> {
  const mediaType = mediaTypeOf(file)
  if (!needsUpload(file.size)) {
    const response = await sendPaced(transport, filesPath(spaceId, path), {
      method: "PUT",
      headers: { "content-type": mediaType, ...(options.replace === true ? {} : { "if-none-match": "*" }) },
      body: file,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    }, options.wait ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms) })))
    options.onProgress?.(file.size, file.size)
    return receiptOf(response)
  }
  return uploadInParts(transport, spaceId, path, file, mediaType, options)
}

type Upload = { readonly id: string; readonly part_size: number }
type PartTargets = {
  readonly data: readonly { readonly part_number: number; readonly url: string }[]
  readonly received: readonly { readonly part_number: number; readonly etag: string }[]
  readonly required_headers: Readonly<Record<string, string>>
}

async function uploadInParts(transport: Transport, spaceId: string, path: string, file: Blob, mediaType: string, options: UploadOptions): Promise<WriteReceipt> {
  const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const checksum = await sha256Base64(file)
  const upload = await (await send(transport, `/v2/spaces/${encodeURIComponent(spaceId)}/uploads`, {
    ...json({ path, size: file.size, media_type: mediaType, checksum_sha256: checksum }),
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
  })).json() as Upload
  const uploadPath = `/v2/uploads/${encodeURIComponent(upload.id)}`
  try {
    const parts = planParts(file.size, upload.part_size)
    const etags = new Map<number, string>()
    let sent = 0
    options.onProgress?.(0, file.size)
    for (const batch of partBatches(parts)) {
      const targets = await (await send(transport, `${uploadPath}/parts`, json({ part_numbers: batch.map((part) => part.number) }))).json() as PartTargets
      for (const done of targets.received) etags.set(done.part_number, done.etag)
      for (const part of batch) {
        const target = targets.data.find((item) => item.part_number === part.number)
        if (target !== undefined && !etags.has(part.number)) {
          etags.set(part.number, await putPart(transport, target.url, file.slice(part.start, part.end), targets.required_headers, options.signal))
        }
        sent += part.end - part.start
        options.onProgress?.(sent, file.size)
      }
    }
    const missing = parts.filter((part) => !etags.has(part.number))
    if (missing.length > 0) throw new ApiError(0, "upload_incomplete", `parts ${missing.map((part) => part.number).join(", ")} were not uploaded`)
    const response = await send(transport, `${uploadPath}/complete`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(options.replace === true ? {} : { "if-none-match": "*" }) },
      body: JSON.stringify({ parts: parts.map((part) => ({ part_number: part.number, etag: etags.get(part.number) ?? "" })) }),
    })
    return await receiptOf(response)
  } catch (error) {
    // Nothing was written: let the engine drop the parts it holds. The first error is the one to report.
    await send(transport, `${uploadPath}/abort`, { method: "POST" }).catch(() => undefined)
    throw error
  }
}

async function putPart(transport: Transport, url: string, bytes: Blob, headers: Readonly<Record<string, string>>, signal: AbortSignal | undefined): Promise<string> {
  let response: Response
  try {
    response = await partFetch(transport, url)(url, { method: "PUT", headers: { ...headers }, body: bytes, ...(signal === undefined ? {} : { signal }) })
  } catch (error) {
    if (signal?.aborted === true) throw error
    throw new ApiError(0, "store_unreachable", "the console could not reach the file store for large uploads")
  }
  if (!response.ok) throw await errorOf(response)
  const etag = response.headers.get("etag")
  if (etag === null || etag === "") throw new ApiError(0, "store_unreachable", "the file store returned no ETag for a part")
  return etag
}

/** `POST /v2/spaces/{s}/tree/operations` with one `mkdir` (missing parents too; an existing folder is a success). */
export async function makeFolder(transport: Transport, spaceId: string, path: string): Promise<void> {
  await send(transport, `/v2/spaces/${encodeURIComponent(spaceId)}/tree/operations`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operations: [{ op: "mkdir", path }] }),
  })
}
