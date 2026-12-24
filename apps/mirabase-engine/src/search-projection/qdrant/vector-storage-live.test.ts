import { afterEach, beforeAll, beforeEach, expect, test } from "vitest"

import { captureLogs } from "../../observability/logger.js"
import { dropTestCollection, requireTestQdrant, testCollectionName } from "../../testing/qdrant-test-config.js"
import { DENSE_VECTOR, SPARSE_VECTOR, ensureQdrantCollection } from "./collection.js"
import type { QdrantRequest, QdrantTransport } from "./transport.js"
import { qdrantCall, qdrantResult } from "./transport.js"
import type { CollectionStorageInfo } from "./vector-storage.js"
import {
  DEFAULT_VECTOR_STORAGE,
  UNQUANTIZED_VECTOR_STORAGE,
  collectionQuantizationRevert,
  collectionStorageDrift,
  denseSearchParams,
} from "./vector-storage.js"

/**
 * Vector placement against a **real Qdrant** (the version in `scripts/dev/docker-compose.test.yml`). The same file
 * passes against the older version: `MIRABASE_TEST_QDRANT_URL=<a 1.12.5 instance>`. Both versions must accept the bodies, report them back
 * in a shape `collectionStorageDrift` reads, and answer rescored searches.
 */

const DIM = 16
const NAMES = { dense: DENSE_VECTOR, sparse: SPARSE_VECTOR } as const

let base: QdrantTransport
let collection: string
let sent: QdrantRequest[]
let transport: QdrantTransport

beforeAll(async () => {
  base = await requireTestQdrant()
})

beforeEach(() => {
  collection = testCollectionName("vector_storage")
  sent = []
  transport = { send: (request) => { sent.push(request); return base.send(request) } }
})

afterEach(async () => {
  await dropTestCollection(base, collection)
})

async function info(): Promise<CollectionStorageInfo> {
  const request = { method: "GET" as const, path: `/collections/${collection}` }
  return qdrantResult(request, await qdrantCall(base, request)) as CollectionStorageInfo
}

async function waitGreen(): Promise<void> {
  for (let i = 0; i < 300; i += 1) {
    const request = { method: "GET" as const, path: `/collections/${collection}` }
    const result = qdrantResult(request, await qdrantCall(base, request)) as { status?: string }
    if (result.status === "green") return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error("collection did not turn green")
}

function vectorOf(seed: number): number[] {
  return Array.from({ length: DIM }, (_, i) => Math.sin(seed * 7.13 + i * 1.7) + (i === seed % DIM ? 1 : 0))
}

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0, y = b[i] ?? 0
    dot += x * y; na += x * x; nb += y * y
  }
  return dot / Math.sqrt(na * nb)
}

test("a new collection is created quantized, reports no drift, and a second ensure sends no PATCH", async () => {
  await ensureQdrantCollection(transport, collection, { dimensions: DIM, storage: DEFAULT_VECTOR_STORAGE })
  expect(collectionStorageDrift(await info(), DEFAULT_VECTOR_STORAGE, NAMES)).toStrictEqual({ differences: [], patch: undefined })
  sent = []
  await ensureQdrantCollection(transport, collection, { dimensions: DIM, storage: { ...DEFAULT_VECTOR_STORAGE, migration: "apply" } })
  expect(sent.filter((request) => request.method === "PATCH")).toEqual([])
})

test("an existing unquantized collection is only reported by default, and changed in place with apply", async () => {
  await ensureQdrantCollection(transport, collection, { dimensions: DIM, storage: UNQUANTIZED_VECTOR_STORAGE })
  const points = Array.from({ length: 40 }, (_, i) => ({
    id: i + 1,
    vector: { [DENSE_VECTOR]: vectorOf(i), [SPARSE_VECTOR]: { indices: [i, i + 100], values: [1, 2] } },
    payload: { tenant: "t1", model_id: "m" },
  }))
  await qdrantCall(base, { method: "PUT", path: `/collections/${collection}/points?wait=true`, body: { points } })

  const logs = captureLogs()
  try {
    sent = []
    await ensureQdrantCollection(transport, collection, { dimensions: DIM, storage: DEFAULT_VECTOR_STORAGE })
    expect(sent.filter((request) => request.method === "PATCH")).toEqual([])
    expect(logs.lines().map((line) => line["event"])).toContain("search_projection.collection_storage_outdated")
    expect(collectionStorageDrift(await info(), DEFAULT_VECTOR_STORAGE, NAMES).differences).toHaveLength(3)

    await ensureQdrantCollection(transport, collection, { dimensions: DIM, storage: { ...DEFAULT_VECTOR_STORAGE, migration: "apply" } })
    expect(sent.filter((request) => request.method === "PATCH")).toHaveLength(1)
    expect(logs.lines().map((line) => line["event"])).toContain("search_projection.collection_storage_migrated")
  } finally {
    logs.restore()
  }
  await waitGreen()
  expect(collectionStorageDrift(await info(), DEFAULT_VECTOR_STORAGE, NAMES)).toStrictEqual({ differences: [], patch: undefined })

  // Idempotent: running it again changes nothing.
  sent = []
  await ensureQdrantCollection(transport, collection, { dimensions: DIM, storage: { ...DEFAULT_VECTOR_STORAGE, migration: "apply" } })
  expect(sent.filter((request) => request.method === "PATCH")).toEqual([])

  // The points survived the rebuild, and a rescored search returns exact cosine similarities.
  const query = vectorOf(3)
  const request = {
    method: "POST" as const,
    path: `/collections/${collection}/points/query`,
    body: { query, using: DENSE_VECTOR, limit: 5, with_payload: false, ...denseSearchParams(DEFAULT_VECTOR_STORAGE) },
  }
  const result = qdrantResult(request, await qdrantCall(base, request)) as { points: { id: number; score: number }[] }
  expect(result.points).toHaveLength(5)
  expect(result.points[0]?.id).toBe(4)
  for (const point of result.points) {
    expect(point.score).toBeCloseTo(cosine(query, vectorOf(point.id - 1)), 5)
  }
})

test("the quantization search parameters are accepted by an unquantized collection (rolling upgrade order)", async () => {
  await ensureQdrantCollection(transport, collection, { dimensions: DIM, storage: UNQUANTIZED_VECTOR_STORAGE })
  await qdrantCall(base, {
    method: "PUT", path: `/collections/${collection}/points?wait=true`,
    body: { points: [{ id: 1, vector: { [DENSE_VECTOR]: vectorOf(1) }, payload: {} }] },
  })
  const request = {
    method: "POST" as const,
    path: `/collections/${collection}/points/query`,
    body: { query: vectorOf(1), using: DENSE_VECTOR, limit: 1, ...denseSearchParams(DEFAULT_VECTOR_STORAGE) },
  }
  const result = qdrantResult(request, await qdrantCall(base, request)) as { points: { id: number; score: number }[] }
  expect(result.points[0]?.score).toBeCloseTo(1, 5)
})

test("falling back to off on a quantized collection: searches stay exact, ensure warns, the revert PATCH is accepted", async () => {
  await ensureQdrantCollection(transport, collection, { dimensions: DIM, storage: DEFAULT_VECTOR_STORAGE })
  const points = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, vector: { [DENSE_VECTOR]: vectorOf(i) }, payload: {} }))
  await qdrantCall(base, { method: "PUT", path: `/collections/${collection}/points?wait=true`, body: { points } })

  const logs = captureLogs()
  try {
    sent = []
    await ensureQdrantCollection(transport, collection, { dimensions: DIM, storage: UNQUANTIZED_VECTOR_STORAGE })
    expect(sent.filter((request) => request.method === "PATCH")).toEqual([])
    expect(logs.lines().map((line) => line["event"])).toContain("search_projection.collection_quantized_while_off")
  } finally {
    logs.restore()
  }

  // What the read path sends under off: still rescored, so scores are the exact cosine similarities.
  const query = vectorOf(7)
  const request = {
    method: "POST" as const,
    path: `/collections/${collection}/points/query`,
    body: { query, using: DENSE_VECTOR, limit: 5, with_payload: false, ...denseSearchParams(UNQUANTIZED_VECTOR_STORAGE) },
  }
  const result = qdrantResult(request, await qdrantCall(base, request)) as { points: { id: number; score: number }[] }
  for (const point of result.points) {
    expect(point.score).toBeCloseTo(cosine(query, vectorOf(point.id - 1)), 5)
  }

  const revert = collectionQuantizationRevert(await info(), DENSE_VECTOR)
  expect(revert.patch).toStrictEqual({ vectors: { [DENSE_VECTOR]: { quantization_config: "Disabled" } } })
  await qdrantCall(base, { method: "PATCH", path: `/collections/${collection}`, body: revert.patch })
  await waitGreen()
  expect(collectionQuantizationRevert(await info(), DENSE_VECTOR)).toStrictEqual({ differences: [], patch: undefined })
})
