import assert from "node:assert/strict"
import { test } from "node:test"

import { ApiError } from "./api.ts"
import {
  PREVIEW_IMAGE_MAX_BYTES, PREVIEW_MEDIA_MAX_BYTES, PREVIEW_OFFICE_MAX_BYTES, PREVIEW_TEXT_MAX_BYTES, TooLarge, blobTypeOf, contentPath, decodePreviewText,
  diffPath, previewKindOf, previousVersionOf, readCapped, readDiff, readRaw, readRecognized, readTable, readTextWindow, servedTypeOf,
} from "./file-read.ts"
import { officeFormatOf } from "./office/office-format.ts"
import { TEXT_EDIT_MAX_BYTES, UPSTREAM_TYPE_HEADER } from "./text-edit.ts"
import type { Transport } from "./upload.ts"

const file = (path: string, mediaType: string) => ({ file: { path, size: 10, media_type: mediaType } })

test("previewKindOf: decided from the list's type and name, before any request", () => {
  const cases: readonly (readonly [string, string, string])[] = [
    ["/a.md", "text/markdown", "markdown"], ["/a.markdown", "text/plain", "markdown"], ["/a.md", "application/octet-stream", "markdown"],
    ["/a.txt", "text/plain", "text"], ["/a.json", "application/json", "text"],
    ["/a.csv", "text/csv", "table"], ["/a.CSV", "application/octet-stream", "table"], ["/a.tsv", "text/tab-separated-values", "table"], ["/a.tsv", "text/plain", "table"],
    ["/a.html", "text/html", "text"], ["/a.svg", "image/svg+xml", "text"], ["/a.xml", "application/xml", "text"],
    ["/a.png", "image/png", "image"], ["/a.jpg", "image/jpeg", "image"], ["/a.webp", "image/webp", "image"], ["/a.gif", "image/gif", "image"],
    ["/a.avif", "image/avif", "image"], ["/a.bmp", "image/bmp", "image"], ["/a.tiff", "image/tiff", "extracted"],
    ["/a.pdf", "application/pdf", "pdf"],
    ["/a.mp3", "audio/mpeg", "audio"], ["/a.m4a", "audio/x-m4a", "audio"], ["/a.wav", "audio/wav", "audio"], ["/a.aac", "audio/aac", "extracted"],
    ["/a.mp4", "video/mp4", "video"], ["/a.webm", "video/webm", "video"], ["/a.mov", "video/quicktime", "video"], ["/a.avi", "video/x-msvideo", "extracted"],
    ["/a.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "office"],
    ["/a.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "office"],
    ["/a.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "office"],
    ["/a.XLSX", "application/octet-stream", "office"],
    // The older binary formats are not Office Open XML: only their extracted text.
    ["/a.doc", "application/msword", "extracted"], ["/a.ppt", "application/vnd.ms-powerpoint", "extracted"], ["/a.xls", "application/vnd.ms-excel", "extracted"],
    ["/a.bin", "application/octet-stream", "extracted"],
  ]
  for (const [path, type, kind] of cases) assert.equal(previewKindOf(file(path, type)), kind, `${path} ${type}`)
  assert.equal(previewKindOf({ file: null }), "extracted", "a URL or conversation entry has no original to show")
})

test("officeFormatOf: the Office Open XML type first, then the extension; nothing for older or other formats", () => {
  assert.equal(officeFormatOf("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "/a.bin"), "docx")
  assert.equal(officeFormatOf("application/vnd.openxmlformats-officedocument.presentationml.presentation; charset=binary", "/a"), "pptx")
  assert.equal(officeFormatOf("APPLICATION/VND.OPENXMLFORMATS-OFFICEDOCUMENT.SPREADSHEETML.SHEET", "/a"), "xlsx")
  assert.equal(officeFormatOf("application/octet-stream", "/plans/Q4.Docx"), "docx")
  assert.equal(officeFormatOf("", "/deck.pptx"), "pptx")
  // The type wins over the name: a spreadsheet stored as plan.docx is still a spreadsheet.
  assert.equal(officeFormatOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "/plan.docx"), "xlsx")
  for (const [type, path] of [["application/msword", "/a.doc"], ["application/vnd.ms-excel", "/a.xls"], ["application/zip", "/a.zip"], ["text/plain", "/a.docx.txt"], ["application/octet-stream", "/docx"]]) {
    assert.equal(officeFormatOf(type ?? "", path ?? ""), undefined, `${String(type)} ${String(path)}`)
  }
})

test("blobTypeOf: only bitmaps, the listed audio and video, and PDF; never SVG, HTML, XML or an unknown type", () => {
  for (const type of ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp", "application/pdf", "audio/mpeg", "audio/wav", "video/mp4", "video/quicktime"]) {
    assert.equal(blobTypeOf(type), type)
  }
  assert.equal(blobTypeOf("IMAGE/PNG; charset=binary"), "image/png")
  for (const type of ["image/svg+xml", "text/html", "application/xhtml+xml", "application/xml", "text/xml", "application/octet-stream", "text/plain", "", "image/tiff", "audio/aac"]) {
    assert.equal(blobTypeOf(type), undefined, type)
  }
})

test("servedTypeOf: the upstream header first (the page's server downgrades the type), then content-type, then the list", () => {
  const served = new Response("", { headers: { "content-type": "application/octet-stream", [UPSTREAM_TYPE_HEADER]: "image/png" } })
  assert.equal(servedTypeOf(served.headers, "image/jpeg"), "image/png")
  assert.equal(blobTypeOf(servedTypeOf(served.headers, "image/jpeg")), "image/png")
  assert.equal(servedTypeOf(new Response("", { headers: { "content-type": "image/gif" } }).headers, "image/jpeg"), "image/gif")
  assert.equal(servedTypeOf(new Headers(), "image/jpeg"), "image/jpeg")
})

test("the limits: text 1 MiB like the editor, images 20 MiB, media and Office documents 50 MiB", () => {
  assert.equal(PREVIEW_TEXT_MAX_BYTES, TEXT_EDIT_MAX_BYTES)
  assert.equal(PREVIEW_IMAGE_MAX_BYTES, 20 * 1024 * 1024)
  assert.equal(PREVIEW_MEDIA_MAX_BYTES, 50 * 1024 * 1024)
  assert.equal(PREVIEW_OFFICE_MAX_BYTES, 50 * 1024 * 1024)
})

function streamOf(chunks: readonly Uint8Array[]): { response: Response; reads: () => number; cancelled: () => boolean } {
  let read = 0
  let cancelled = false
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[read]
      read += 1
      if (next === undefined) controller.close()
      else controller.enqueue(next)
    },
    cancel() { cancelled = true },
  })
  return { response: new Response(body), reads: () => read, cancelled: () => cancelled }
}

test("readCapped returns every byte within the cap", async () => {
  const { response } = streamOf([new Uint8Array([1, 2]), new Uint8Array([3])])
  assert.deepEqual(await readCapped(response, 3), new Uint8Array([1, 2, 3]))
})

test("readCapped stops reading and cancels the stream once the cap is passed", async () => {
  const chunks = Array.from({ length: 20 }, () => new Uint8Array(4))
  const stream = streamOf(chunks)
  await assert.rejects(readCapped(stream.response, 10), (caught) => caught instanceof TooLarge)
  const readsAtStop = stream.reads()
  assert.equal(stream.cancelled(), true)
  assert.ok(readsAtStop < chunks.length, `stopped early: ${String(readsAtStop)} reads`)
  await new Promise((resolve) => { setTimeout(resolve, 10) })
  assert.equal(stream.reads(), readsAtStop, "no more reads after the cancel")
})

test("decodePreviewText drops a byte-order mark and signals invalid UTF-8", () => {
  const encode = (text: string) => new TextEncoder().encode(text)
  assert.equal(decodePreviewText(encode("﻿# title\n")), "# title\n")
  assert.equal(decodePreviewText(encode("plain\r\ntext")), "plain\r\ntext")
  assert.equal(decodePreviewText(new Uint8Array([0xff, 0xfe, 0xfd])), undefined)
})

test("previousVersionOf: none for the first version, the one before otherwise, whatever the order given", () => {
  const versions = [
    { version_id: "ver_3", written_at: "2026-12-03T00:00:00Z" },
    { version_id: "ver_1", written_at: "2026-12-01T00:00:00Z" },
    { version_id: "ver_2", written_at: "2026-12-02T00:00:00Z" },
  ]
  assert.equal(previousVersionOf(versions, "ver_1"), undefined)
  assert.equal(previousVersionOf(versions, "ver_2"), "ver_1")
  assert.equal(previousVersionOf(versions, "ver_3"), "ver_2")
  assert.equal(previousVersionOf(versions, "ver_x"), undefined)
})

test("paths encode the id and the version; a text window carries both limits", () => {
  assert.equal(contentPath("ent/1", { view: "raw" }), "/v2/entries/ent%2F1/content?view=raw")
  assert.equal(contentPath("ent_1", { view: "raw", version: "ver 1&x" }), "/v2/entries/ent_1/content?view=raw&version=ver%201%26x")
  assert.equal(contentPath("ent_1", { view: "text", offset: 100000 }), "/v2/entries/ent_1/content?view=text&max_chars=100000&offset=100000")
  assert.equal(contentPath("ent_1", { view: "table", version: "ver_1" }), "/v2/entries/ent_1/content?view=table&version=ver_1")
  assert.equal(contentPath("ent_1", { view: "recognized" }), "/v2/entries/ent_1/content?view=recognized")
  assert.equal(diffPath("ent_1", "ver_a", "ver b"), "/v2/entries/ent_1/diff?from=ver_a&to=ver%20b")
})

function recorder(handler: (path: string) => Response): { transport: Transport; paths: string[] } {
  const paths: string[] = []
  return { paths, transport: { baseUrl: "https://api.test", fetch: async (input) => { const url = new URL(String(input)); paths.push(`${url.pathname}${url.search}`); return handler(url.pathname) } } }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

test("readRaw reads the bytes with the served type; an error becomes an ApiError; a body past the cap is TooLarge", async () => {
  const ok = recorder(() => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "application/octet-stream", [UPSTREAM_TYPE_HEADER]: "image/png" } }))
  const raw = await readRaw(ok.transport, "ent_1", "ver_1", 10, "image/jpeg")
  assert.deepEqual(raw.bytes, new Uint8Array([1, 2, 3]))
  assert.equal(raw.type, "image/png")
  assert.deepEqual(ok.paths, ["/v2/entries/ent_1/content?view=raw&version=ver_1"])

  const gone = recorder(() => json({ error: { code: "not_found", message: "gone" } }, 404))
  await assert.rejects(readRaw(gone.transport, "ent_1", undefined, 10, "image/png"), (caught) => caught instanceof ApiError && caught.status === 404 && caught.code === "not_found")
  await assert.rejects(readRaw(ok.transport, "ent_1", undefined, 2, "image/png"), (caught) => caught instanceof TooLarge)
})

test("readTextWindow and readDiff read the JSON the engine sends", async () => {
  const windowed = recorder(() => json({ text: "abc", content_window: { offset: 0, returned_chars: 3, total_chars: 9, truncated: true, next_offset: 3 } }))
  assert.deepEqual(await readTextWindow(windowed.transport, "ent_1", undefined, 0), { text: "abc", shown: 3, total: 9, next: 3 })
  assert.deepEqual(windowed.paths, ["/v2/entries/ent_1/content?view=text&max_chars=100000&offset=0"])
  const whole = recorder(() => json({ text: "abcd" }))
  assert.deepEqual(await readTextWindow(whole.transport, "ent_1", "ver_1", 0), { text: "abcd", shown: 4, total: 4 })
  const diff = recorder(() => json({ identical: false, unified_diff: "@@\n-a\n+b" }))
  assert.deepEqual(await readDiff(diff.transport, "ent_1", "ver_1", "ver_2"), { identical: false, unified_diff: "@@\n-a\n+b" })
  assert.deepEqual(diff.paths, ["/v2/entries/ent_1/diff?from=ver_1&to=ver_2"])
})

test("readTable and readRecognized read the engine's table and recognized-text views", async () => {
  const table = recorder(() => json({ entry_id: "ent_1", version_id: "ver_1", view: "table", table: { columns: ["name", "qty"], rows: [["apple", "3"]], row_count: 250 } }))
  assert.deepEqual(await readTable(table.transport, "ent_1", "ver_1"), { columns: ["name", "qty"], rows: [["apple", "3"]], row_count: 250 })
  assert.deepEqual(table.paths, ["/v2/entries/ent_1/content?view=table&version=ver_1"])
  const recognized = recorder(() => json({ entry_id: "ent_1", version_id: "ver_1", view: "recognized", text: "STOP" }))
  assert.equal(await readRecognized(recognized.transport, "ent_1", undefined), "STOP")
  assert.deepEqual(recognized.paths, ["/v2/entries/ent_1/content?view=recognized"])
  const none = recorder(() => json({ error: { code: "view_not_available", message: "no" } }, 422))
  await assert.rejects(readRecognized(none.transport, "ent_1", undefined), (caught) => caught instanceof ApiError && caught.status === 422)
})
