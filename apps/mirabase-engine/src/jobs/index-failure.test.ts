import { afterEach, expect, test, vi } from "vitest"

import { createDashscopeEmbedder } from "../adapters/embedding.js"
import { PermanentProcessingError } from "../processing-contracts.js"
import { indexFailureCode, interruptedReason } from "./index-failure.js"

afterEach(() => { vi.unstubAllGlobals() })

async function embedFailure(answer: () => Promise<Response>): Promise<Error> {
  vi.stubGlobal("fetch", vi.fn(answer))
  return createDashscopeEmbedder("key").embed(["only chunk"], "document").then(
    () => { throw new Error("the embedder was expected to fail") },
    (error: unknown) => error instanceof Error ? error : new Error(String(error)),
  )
}

const answered = (status: number, code?: string) => () => Promise.resolve(new Response(
  JSON.stringify({ error: { message: "no", ...(code === undefined ? {} : { code }) } }),
  { status, headers: { "content-type": "application/json" } },
))

test("the embedding service failing or refusing the deployment is embedding_unavailable, as the real adapter reports it", async () => {
  for (const status of [401, 402, 403, 404, 429, 500, 503]) {
    expect(indexFailureCode("index", await embedFailure(answered(status))), String(status)).toBe("embedding_unavailable")
  }
  expect(indexFailureCode("index", await embedFailure(() => Promise.reject(new TypeError("fetch failed"))))).toBe("embedding_unavailable")
  expect(indexFailureCode("index", await embedFailure(() => Promise.reject(new DOMException("timed out", "TimeoutError"))))).toBe("embedding_unavailable")
})

test("an answer that may be about the text itself has no index failure code", async () => {
  for (const [status, code] of [[400, undefined], [413, undefined], [422, undefined], [400, "data_inspection_failed"], [403, "data_inspection_failed"]] as const) {
    expect(indexFailureCode("index", await embedFailure(answered(status, code))), `${String(status)} ${String(code)}`).toBeUndefined()
  }
  expect(indexFailureCode("index", new PermanentProcessingError("no_chunks: x"))).toBeUndefined()
  expect(indexFailureCode("index", new Error("boom"))).toBeUndefined()
})

test("only the index and publish stages count: before them the text was not read", async () => {
  const down = await embedFailure(answered(503))
  expect(indexFailureCode("parse", down)).toBeUndefined()
  expect(interruptedReason("parse", "lease expired")).toBe("lease expired")
  expect(interruptedReason("index", "lease expired")).toBe("indexing_interrupted: lease expired")
  expect(interruptedReason("publish", "lease expired")).toBe("indexing_interrupted: lease expired")
})
