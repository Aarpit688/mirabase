import type { Queryable } from "@mirabase/database"
import { expect, test } from "vitest"

import { captureLogs } from "../../observability/logger.js"
import type { CandidateFilter } from "../../recall/recall-scope.js"
import { createQdrantCandidateIndex } from "./candidate-index.js"
import { createQdrantEntryCentroidIndex } from "./centroid-candidate-index.js"
import { collectionBody, ensureQdrantCollection } from "./collection.js"
import type { QdrantRequest, QdrantResponse, QdrantTransport } from "./transport.js"
import {
  DEFAULT_VECTOR_STORAGE,
  UNQUANTIZED_VECTOR_STORAGE,
  collectionQuantizationRevert,
  collectionStorageDrift,
  denseSearchParams,
  resolveQdrantVectorStorage,
} from "./vector-storage.js"

const NAMES = { dense: "dense", sparse: "lexical" } as const

test("switches: int8 by default, off and apply on request, anything else fails at startup", () => {
  expect(resolveQdrantVectorStorage({})).toEqual({ quantization: "int8", oversampling: 2, migration: "report" })
  expect(resolveQdrantVectorStorage({
    MIRABASE_QDRANT_QUANTIZATION: "off", MIRABASE_QDRANT_OVERSAMPLING: "3", MIRABASE_QDRANT_STORAGE_MIGRATION: "apply",
  })).toEqual({ quantization: "off", oversampling: 3, migration: "apply" })
  expect(() => resolveQdrantVectorStorage({ MIRABASE_QDRANT_QUANTIZATION: "binary" })).toThrow(/MIRABASE_QDRANT_QUANTIZATION/)
  expect(() => resolveQdrantVectorStorage({ MIRABASE_QDRANT_STORAGE_MIGRATION: "yes" })).toThrow(/MIRABASE_QDRANT_STORAGE_MIGRATION/)
  for (const bad of ["0.5", "9", "many"]) {
    expect(() => resolveQdrantVectorStorage({ MIRABASE_QDRANT_OVERSAMPLING: bad })).toThrow(/MIRABASE_QDRANT_OVERSAMPLING/)
  }
})

test("quantization off: the collection body is exactly the one before quantization", () => {
  expect(collectionBody(true, 1024, UNQUANTIZED_VECTOR_STORAGE)).toStrictEqual({
    vectors: { dense: { size: 1024, distance: "Cosine", hnsw_config: { m: 0, payload_m: 16 } } },
    sparse_vectors: { lexical: {} },
    hnsw_config: { m: 0, payload_m: 16 },
  })
  expect(collectionBody(false, 1024, UNQUANTIZED_VECTOR_STORAGE)).toStrictEqual({
    vectors: { dense: { size: 1024, distance: "Cosine", hnsw_config: { m: 0, payload_m: 16 } } },
    hnsw_config: { m: 0, payload_m: 16 },
  })
})

test("searches ask for rescoring whatever the switch says, and without a storage setting too", () => {
  expect(denseSearchParams(UNQUANTIZED_VECTOR_STORAGE)).toStrictEqual({ params: { quantization: { rescore: true, oversampling: 1 } } })
  expect(denseSearchParams(resolveQdrantVectorStorage({ MIRABASE_QDRANT_QUANTIZATION: "off" })))
    .toStrictEqual({ params: { quantization: { rescore: true, oversampling: 2 } } })
  expect(denseSearchParams()).toStrictEqual({ params: { quantization: { rescore: true, oversampling: 2 } } })
})

test("int8: originals and the sparse index on disk, quantized copy in RAM, rescored search", () => {
  expect(collectionBody(true, 1024, DEFAULT_VECTOR_STORAGE)).toStrictEqual({
    vectors: {
      dense: {
        size: 1024, distance: "Cosine", hnsw_config: { m: 0, payload_m: 16 },
        on_disk: true, quantization_config: { scalar: { type: "int8", quantile: 0.99, always_ram: true } },
      },
    },
    sparse_vectors: { lexical: { index: { on_disk: true } } },
    hnsw_config: { m: 0, payload_m: 16 },
  })
  expect(denseSearchParams(DEFAULT_VECTOR_STORAGE)).toStrictEqual({ params: { quantization: { rescore: true, oversampling: 2 } } })
})

test("drift: an unquantized collection gets one PATCH with all three changes", () => {
  const legacy = {
    config: {
      params: {
        vectors: { dense: { size: 1024, distance: "Cosine", hnsw_config: { m: 0, payload_m: 16 } } },
        sparse_vectors: { lexical: {} },
      },
      quantization_config: null,
    },
  }
  const drift = collectionStorageDrift(legacy, DEFAULT_VECTOR_STORAGE, NAMES)
  expect(drift.differences).toHaveLength(3)
  expect(drift.patch).toStrictEqual({
    vectors: { dense: { on_disk: true, quantization_config: { scalar: { type: "int8", quantile: 0.99, always_ram: true } } } },
    sparse_vectors: { lexical: { index: { on_disk: true } } },
  })
  // The centroid collection has no sparse vector.
  expect(collectionStorageDrift(legacy, DEFAULT_VECTOR_STORAGE, { dense: "dense", sparse: undefined }).differences).toHaveLength(2)
})

test("drift: nothing to do once migrated, whether the version reports on_disk (1.12) or memory (1.20)", () => {
  const v112 = {
    config: {
      params: {
        vectors: { dense: { on_disk: true, quantization_config: { scalar: { type: "int8", quantile: 0.99, always_ram: true } } } },
        sparse_vectors: { lexical: { index: { on_disk: true } } },
      },
    },
  }
  const v120 = {
    config: {
      params: {
        vectors: { dense: { memory: "cold", quantization_config: { scalar: { type: "int8", quantile: 0.99, memory: "pinned" } } } },
        sparse_vectors: { lexical: { index: { memory: "cold" } } },
      },
    },
  }
  // Quantization configured for the whole collection counts too.
  const collectionLevel = {
    config: {
      params: { vectors: { dense: { on_disk: true } }, sparse_vectors: { lexical: { index: { on_disk: true } } } },
      quantization_config: { scalar: { type: "int8", always_ram: true } },
    },
  }
  for (const info of [v112, v120, collectionLevel]) {
    expect(collectionStorageDrift(info, DEFAULT_VECTOR_STORAGE, NAMES)).toStrictEqual({ differences: [], patch: undefined })
  }
})

test("drift: a quantized copy that is not pinned in RAM is corrected; off never asks to undo", () => {
  const notPinned = {
    config: {
      params: {
        vectors: { dense: { on_disk: true, quantization_config: { scalar: { type: "int8" } } } },
        sparse_vectors: { lexical: { index: { on_disk: true } } },
      },
    },
  }
  expect(collectionStorageDrift(notPinned, DEFAULT_VECTOR_STORAGE, NAMES).patch).toStrictEqual({
    vectors: { dense: { quantization_config: { scalar: { type: "int8", quantile: 0.99, always_ram: true } } } },
  })
  expect(collectionStorageDrift(notPinned, UNQUANTIZED_VECTOR_STORAGE, NAMES)).toStrictEqual({ differences: [], patch: undefined })
})

test("off as a fallback: a quantized collection is reported with the PATCH that turns quantization off", () => {
  const migrated = {
    config: {
      params: {
        vectors: { dense: { on_disk: true, quantization_config: { scalar: { type: "int8", quantile: 0.99, always_ram: true } } } },
        sparse_vectors: { lexical: { index: { on_disk: true } } },
      },
    },
  }
  const revert = collectionQuantizationRevert(migrated, "dense")
  expect(revert.differences).toHaveLength(1)
  expect(revert.patch).toStrictEqual({ vectors: { dense: { quantization_config: "Disabled" } } })
  const collectionLevel = { config: { params: { vectors: { dense: {} } }, quantization_config: { scalar: { type: "int8" } } } }
  expect(collectionQuantizationRevert(collectionLevel, "dense").patch).toStrictEqual({ quantization_config: "Disabled" })
  const plain = { config: { params: { vectors: { dense: { quantization_config: null } } }, quantization_config: null } }
  expect(collectionQuantizationRevert(plain, "dense")).toStrictEqual({ differences: [], patch: undefined })
})

const NO_PG: Queryable = {
  query: () => Promise.reject(new Error("this path must not touch PostgreSQL")),
  exec: () => Promise.reject(new Error("this path must not touch PostgreSQL")),
}

const KNOWLEDGE: CandidateFilter = { tenant: "tenant_a", tiers: ["knowledge"] }

function recording(respond: (request: QdrantRequest) => QdrantResponse): { transport: QdrantTransport; sent: QdrantRequest[] } {
  const sent: QdrantRequest[] = []
  return { sent, transport: { send: (request) => { sent.push(request); return Promise.resolve(respond(request)) } } }
}

const EMPTY_QUERY: QdrantResponse = { status: 200, body: { result: { points: [] } } }

test("off as a fallback: both read paths still send the rescore parameter", async () => {
  const off = resolveQdrantVectorStorage({ MIRABASE_QDRANT_QUANTIZATION: "off" })
  const chunks = recording(() => EMPTY_QUERY)
  await createQdrantCandidateIndex({ transport: chunks.transport, collection: "c", db: NO_PG, storage: off })
    .searchDense({ modelId: "hash:v1", vector: [0.1], filter: KNOWLEDGE, limit: 5 })
  const centroids = recording(() => EMPTY_QUERY)
  await createQdrantEntryCentroidIndex({ transport: centroids.transport, collection: "cc", db: NO_PG, storage: off })
    .searchCentroids({ modelId: "hash:v1", vector: [0.1], filter: KNOWLEDGE, limit: 5 })
  // Without a storage setting at all the default oversampling applies.
  const bare = recording(() => EMPTY_QUERY)
  await createQdrantCandidateIndex({ transport: bare.transport, collection: "c", db: NO_PG })
    .searchDense({ modelId: "hash:v1", vector: [0.1], filter: KNOWLEDGE, limit: 5 })
  for (const [sent, oversampling] of [[chunks.sent, 2], [centroids.sent, 2], [bare.sent, 2]] as const) {
    expect(sent).toHaveLength(1)
    expect((sent[0]?.body as { params?: unknown }).params).toStrictEqual({ quantization: { rescore: true, oversampling } })
  }
})

const QUANTIZED_INFO = {
  status: 200,
  body: {
    result: {
      config: {
        params: {
          vectors: { dense: { size: 4, distance: "Cosine", on_disk: true, quantization_config: { scalar: { type: "int8", always_ram: true } } } },
          sparse_vectors: { lexical: { index: { on_disk: true } } },
        },
      },
    },
  },
} as const

const LEGACY_INFO = {
  status: 200,
  body: { result: { config: { params: { vectors: { dense: { size: 4, distance: "Cosine" } }, sparse_vectors: { lexical: {} } } } } },
} as const

test("off as a fallback: ensure logs a still-quantized collection and changes nothing", async () => {
  const { transport, sent } = recording((request) => request.method === "GET" ? QUANTIZED_INFO : { status: 200, body: { result: true } })
  const logs = captureLogs()
  try {
    await ensureQdrantCollection(transport, "c", { dimensions: 4, storage: UNQUANTIZED_VECTOR_STORAGE })
    const line = logs.lines().find((entry) => entry["event"] === "search_projection.collection_quantized_while_off")
    expect(line).toBeDefined()
    expect(String(line?.["hint"])).toContain('"quantization_config":"Disabled"')
  } finally {
    logs.restore()
  }
  expect(sent.filter((request) => request.method === "PATCH")).toEqual([])
})

test("apply: a failed PATCH is logged and does not fail ensure, so projection writes go on", async () => {
  const { transport, sent } = recording((request) => {
    if (request.method === "GET") return LEGACY_INFO
    if (request.method === "PATCH") return { status: 400, body: { status: { error: "Wrong input: not supported" } } }
    return { status: 200, body: { result: true } }
  })
  const logs = captureLogs()
  try {
    await expect(ensureQdrantCollection(transport, "c", { dimensions: 4, storage: { ...DEFAULT_VECTOR_STORAGE, migration: "apply" } }))
      .resolves.toBeUndefined()
    const events = logs.lines().map((entry) => entry["event"])
    expect(events).toContain("search_projection.collection_storage_migration_failed")
    expect(events).not.toContain("search_projection.collection_storage_migrated")
  } finally {
    logs.restore()
  }
  expect(sent.filter((request) => request.method === "PATCH")).toHaveLength(1)
  // The payload indexes after the failed PATCH were still pushed.
  expect(sent.filter((request) => request.method === "PUT" && request.path.endsWith("/index?wait=true")).length).toBeGreaterThan(0)
})
