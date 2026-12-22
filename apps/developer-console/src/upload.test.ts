import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { test } from "node:test"

import { ApiError } from "./api.ts"
import {
  PARTS_PER_REQUEST, PUT_MAX_BYTES, folderOf, isExists, isWithin, joinPath, makeFolder, mediaTypeOf, nameProblem, needsUpload,
  partBatches, planParts, sha256Base64, uploadFile, type Transport,
} from "./upload.ts"

const MiB = 1024 * 1024

test("planParts: every part is part_size long except the last; no parts for an empty file", () => {
  assert.deepEqual(planParts(10, 4), [{ number: 1, start: 0, end: 4 }, { number: 2, start: 4, end: 8 }, { number: 3, start: 8, end: 10 }])
  assert.deepEqual(planParts(8, 4), [{ number: 1, start: 0, end: 4 }, { number: 2, start: 4, end: 8 }])
  assert.deepEqual(planParts(0, 4), [])
  const big = planParts(40 * MiB + 1, 16 * MiB)
  assert.equal(big.length, 3)
  assert.equal(big.at(-1)?.end, 40 * MiB + 1)
  assert.equal(big.reduce((sum, part) => sum + part.end - part.start, 0), 40 * MiB + 1)
  assert.throws(() => planParts(10, 0), RangeError)
})

test("partBatches: at most 128 part numbers per parts call", () => {
  const parts = planParts(300, 1)
  const batches = partBatches(parts)
  assert.deepEqual(batches.map((batch) => batch.length), [PARTS_PER_REQUEST, PARTS_PER_REQUEST, 300 - 2 * PARTS_PER_REQUEST])
  assert.equal(batches[1]?.[0]?.number, PARTS_PER_REQUEST + 1)
})

test("needsUpload: one PUT up to 16 MiB, an upload above", () => {
  assert.equal(needsUpload(PUT_MAX_BYTES), false)
  assert.equal(needsUpload(PUT_MAX_BYTES + 1), true)
})

test("names and paths", () => {
  assert.equal(nameProblem("notes.md"), undefined)
  assert.equal(nameProblem("报告 2026.pdf"), undefined)
  assert.equal(nameProblem("  "), "empty")
  assert.equal(nameProblem("a/b"), "slash")
  assert.equal(nameProblem("a\\b"), "slash")
  assert.equal(nameProblem(".."), "dots")
  assert.equal(nameProblem("a\u0007b"), "control")
  assert.equal(nameProblem("x".repeat(256)), "long")
  assert.equal(joinPath("/", "a.md"), "/a.md")
  assert.equal(joinPath("/notes", "a.md"), "/notes/a.md")
  assert.equal(joinPath("/notes/", "a.md"), "/notes/a.md")
  assert.equal(folderOf("/notes/a.md"), "/notes")
  assert.equal(folderOf("/a.md"), "/")
  assert.equal(isWithin("/team/a", "/team"), true)
  assert.equal(isWithin("/teamwork", "/team"), false)
  assert.equal(isWithin("/anything", undefined), true)
  assert.equal(isWithin("/anything", "/"), true)
})

test("mediaTypeOf: the browser's type first, then the extension, then bytes", () => {
  assert.equal(mediaTypeOf({ name: "a.pdf", type: "application/pdf" }), "application/pdf")
  assert.equal(mediaTypeOf({ name: "a.md", type: "" }), "text/markdown")
  assert.equal(mediaTypeOf({ name: "A.CSV", type: "" }), "text/csv")
  assert.equal(mediaTypeOf({ name: "noext", type: "" }), "application/octet-stream")
})

test("sha256Base64 matches node:crypto", async () => {
  const bytes = new TextEncoder().encode("hello mirabase")
  assert.equal(await sha256Base64(new Blob([bytes])), createHash("sha256").update(bytes).digest("base64"))
})

// ---- the requests ----

type Seen = { readonly method: string; readonly url: string; readonly headers: Record<string, string>; readonly body: unknown; readonly size?: number }

function recorder(handler: (seen: Seen) => Response | Promise<Response>): { transport: Transport; seen: Seen[] } {
  const seen: Seen[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => { headers[key] = value })
    let body: unknown
    let size: number | undefined
    if (typeof init?.body === "string") body = JSON.parse(init.body)
    else if (init?.body instanceof Blob) size = init.body.size
    else if (init?.body instanceof Uint8Array) size = init.body.byteLength
    const item = { method: (init?.method ?? "GET").toUpperCase(), url: String(input), headers, body, ...(size === undefined ? {} : { size }) }
    seen.push(item)
    return handler(item)
  }
  return { transport: { baseUrl: "https://api.test", fetch: fetchImpl }, seen }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })
const fileOf = (size: number, name: string, type = "") => new File([new Uint8Array(size)], name, { type })

test("a small file is one PUT at the path, with its type and If-None-Match: *", async () => {
  const { transport, seen } = recorder(() => json({ entry: { id: "ent_1" }, version_id: "ver_1", version_created: true }, 201, { etag: '"ver_1"' }))
  const progress: number[] = []
  const receipt = await uploadFile(transport, "spc_1", "/notes/a.md", fileOf(10, "a.md"), { onProgress: (sent) => { progress.push(sent) } })
  assert.deepEqual(receipt, { entryId: "ent_1", versionId: "ver_1", created: true, proposal: false })
  assert.equal(seen.length, 1)
  assert.equal(seen[0]?.method, "PUT")
  assert.equal(seen[0]?.url, "https://api.test/v2/spaces/spc_1/files?path=%2Fnotes%2Fa.md")
  assert.equal(seen[0]?.headers["content-type"], "text/markdown")
  assert.equal(seen[0]?.headers["if-none-match"], "*")
  assert.equal(seen[0]?.size, 10)
  assert.deepEqual(progress, [10])
})

test("a file already at the path fails with 412, which reads as exists; Replace sends no condition", async () => {
  let first = true
  const { transport, seen } = recorder(() => {
    if (first) {
      first = false
      return json({ error: { code: "precondition_failed", message: "a file exists" } }, 412)
    }
    return json({ entry: { id: "ent_1" }, version_id: "ver_2", version_created: true })
  })
  const error = await uploadFile(transport, "spc_1", "/a.md", fileOf(3, "a.md")).catch((caught: unknown) => caught)
  assert.ok(error instanceof ApiError)
  assert.equal(isExists(error), true)
  await uploadFile(transport, "spc_1", "/a.md", fileOf(3, "a.md"), { replace: true })
  assert.equal(seen[1]?.headers["if-none-match"], undefined)
})

/** An engine that keeps parts itself: part URLs point at the API's own address, as with the local object store. */
function multipartEngine(options: { readonly received?: readonly number[]; readonly failPart?: number; readonly completeStatus?: number } = {}) {
  return recorder(({ method, url, body }) => {
    const path = new URL(url).pathname
    if (method === "POST" && path === "/v2/spaces/spc_1/uploads") return json({ id: "upl_1", path: "/big.pdf", part_size: 16 * MiB, expires_at: "x" }, 201)
    if (method === "POST" && path === "/v2/uploads/upl_1/parts") {
      const numbers = (body as { part_numbers: number[] }).part_numbers
      return json({
        data: numbers.map((number) => ({ part_number: number, url: `https://api.test/local-objects/p/tok${String(number)}` })),
        received: numbers.filter((number) => options.received?.includes(number)).map((number) => ({ part_number: number, etag: `"had${String(number)}"` })),
        expires_at: "x",
        required_headers: { "content-type": "application/pdf" },
      })
    }
    if (method === "PUT" && path.startsWith("/local-objects/p/tok")) {
      const number = Number(path.slice("/local-objects/p/tok".length))
      if (number === options.failPart) return json({ error: { code: "upload_integrity_mismatch", message: "bad part" } }, 400)
      return new Response(null, { status: 200, headers: { etag: `"etag${String(number)}"` } })
    }
    if (method === "POST" && path === "/v2/uploads/upl_1/complete") {
      if (options.completeStatus !== undefined) return json({ error: { code: "precondition_failed", message: "exists" } }, options.completeStatus)
      return json({ entry: { id: "ent_big" }, version_id: "ver_big", version_created: true }, 201)
    }
    if (method === "POST" && path === "/v2/uploads/upl_1/abort") return new Response(null, { status: 204 })
    return json({ error: { code: "not_found", message: path } }, 404)
  })
}

test("too many writes a minute: the file waits as long as the API asks and is sent again; an exhausted quota is not retried", async () => {
  const waits: number[] = []
  const answers = (list: readonly (readonly [number, string, string?])[]) => {
    let sent = 0
    const transport: Transport = {
      baseUrl: "https://api.test",
      fetch: async () => {
        const [status, code, after] = list[Math.min(sent, list.length - 1)]!
        sent += 1
        return new Response(JSON.stringify(status < 300 ? { entry: { id: "ent_1" }, version_id: "ver_1", version_created: true } : { error: { code, message: code } }), {
          status, headers: { "content-type": "application/json", ...(after === undefined ? {} : { "retry-after": after }) },
        })
      },
    }
    return { transport, sent: () => sent }
  }
  const options = { wait: async (ms: number) => { waits.push(ms) } }
  const file = new File(["a"], "a.md")
  const paced = answers([[429, "rate_limited", "3"], [429, "rate_limited"], [429, "rate_limited", "600"], [201, ""]])
  assert.equal((await uploadFile(paced.transport, "spc_1", "/a.md", file, options)).entryId, "ent_1")
  assert.deepEqual(waits, [3_000, 5_000, 60_000], "as long as asked, five seconds when it is not said, never more than a minute")
  const quota = answers([[429, "quota_exceeded", "3"]])
  await assert.rejects(uploadFile(quota.transport, "spc_1", "/a.md", file, options), (error) => error instanceof ApiError && error.code === "quota_exceeded")
  assert.equal(quota.sent(), 1)
  const never = answers([[429, "rate_limited", "1"]])
  await assert.rejects(uploadFile(never.transport, "spc_1", "/a.md", file, options))
  assert.equal(never.sent(), 6, "it gives up in the end")
})

test("a file over 16 MiB: create the upload with size, type and SHA-256, PUT each part with the required headers, complete with every ETag", async () => {
  const { transport, seen } = multipartEngine()
  const file = fileOf(40 * MiB + 5, "big.pdf", "application/pdf")
  const progress: number[] = []
  const receipt = await uploadFile(transport, "spc_1", "/big.pdf", file, { onProgress: (sent) => { progress.push(sent) } })
  assert.equal(receipt.entryId, "ent_big")

  const create = seen[0]
  assert.equal(create?.url, "https://api.test/v2/spaces/spc_1/uploads")
  const created = create?.body as { path: string; size: number; media_type: string; checksum_sha256: string }
  assert.deepEqual({ path: created.path, size: created.size, media_type: created.media_type }, { path: "/big.pdf", size: 40 * MiB + 5, media_type: "application/pdf" })
  assert.equal(created.checksum_sha256, createHash("sha256").update(new Uint8Array(40 * MiB + 5)).digest("base64"))
  assert.ok((create?.headers["idempotency-key"] ?? "").length > 0, "the create carries an Idempotency-Key")

  const puts = seen.filter((item) => item.method === "PUT")
  assert.deepEqual(puts.map((item) => item.size), [16 * MiB, 16 * MiB, 8 * MiB + 5])
  assert.ok(puts.every((item) => item.headers["content-type"] === "application/pdf"))
  const complete = seen.find((item) => item.url.endsWith("/complete"))
  assert.deepEqual((complete?.body as { parts: unknown }).parts, [
    { part_number: 1, etag: '"etag1"' }, { part_number: 2, etag: '"etag2"' }, { part_number: 3, etag: '"etag3"' },
  ])
  assert.equal(complete?.headers["if-none-match"], "*")
  assert.equal(progress.at(-1), 40 * MiB + 5)
  assert.equal(seen.some((item) => item.url.endsWith("/abort")), false)
})

test("parts the store already has (received) are not sent again; their ETags go into complete", async () => {
  const { transport, seen } = multipartEngine({ received: [2] })
  await uploadFile(transport, "spc_1", "/big.pdf", fileOf(40 * MiB, "big.pdf", "application/pdf"))
  const puts = seen.filter((item) => item.method === "PUT").map((item) => new URL(item.url).pathname)
  assert.deepEqual(puts, ["/local-objects/p/tok1", "/local-objects/p/tok3"])
  const complete = seen.find((item) => item.url.endsWith("/complete"))
  assert.equal((complete?.body as { parts: { etag: string }[] }).parts[1]?.etag, '"had2"')
})

test("a failed part aborts the upload and reports the part's error", async () => {
  const { transport, seen } = multipartEngine({ failPart: 2 })
  const error = await uploadFile(transport, "spc_1", "/big.pdf", fileOf(40 * MiB, "big.pdf", "application/pdf")).catch((caught: unknown) => caught)
  assert.ok(error instanceof ApiError)
  assert.equal(error.code, "upload_integrity_mismatch")
  assert.equal(seen.at(-1)?.url, "https://api.test/v2/uploads/upl_1/abort")
  assert.equal(seen.some((item) => item.url.endsWith("/complete")), false)
})

test("a file that appeared at the path while the parts were sent: complete is 412 → exists, and the upload is aborted", async () => {
  const { transport, seen } = multipartEngine({ completeStatus: 412 })
  const error = await uploadFile(transport, "spc_1", "/big.pdf", fileOf(17 * MiB, "big.pdf", "application/pdf")).catch((caught: unknown) => caught)
  assert.equal(isExists(error), true)
  assert.ok(seen.at(-1)?.url.endsWith("/abort"))
})

test("part URLs elsewhere (a bucket) that the browser cannot reach read as store_unreachable", async () => {
  const { transport } = recorder(({ method, url }) => {
    const path = new URL(url).pathname
    if (method === "POST" && path === "/v2/spaces/spc_1/uploads") return json({ id: "upl_1", part_size: 16 * MiB }, 201)
    if (method === "POST" && path === "/v2/uploads/upl_1/parts") {
      return json({ data: [{ part_number: 1, url: "http://127.0.0.1:9/bucket/x" }, { part_number: 2, url: "http://127.0.0.1:9/bucket/y" }], received: [], required_headers: {} })
    }
    return new Response(null, { status: 204 })
  })
  const error = await uploadFile(transport, "spc_1", "/big.bin", fileOf(17 * MiB, "big.bin")).catch((caught: unknown) => caught)
  assert.ok(error instanceof ApiError)
  assert.equal(error.code, "store_unreachable")
})

test("makeFolder sends one mkdir tree operation", async () => {
  const { transport, seen } = recorder(() => json({ data: [] }))
  await makeFolder(transport, "spc_1", "/notes/2026")
  assert.equal(seen[0]?.url, "https://api.test/v2/spaces/spc_1/tree/operations")
  assert.deepEqual(seen[0]?.body, { operations: [{ op: "mkdir", path: "/notes/2026" }] })
})
