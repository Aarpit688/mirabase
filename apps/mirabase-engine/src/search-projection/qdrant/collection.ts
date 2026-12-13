import { EMBED_DIM } from "../../db/db.js"
import { log } from "../../observability/logger.js"
import type { QdrantTransport } from "./transport.js"
import { qdrantCall, qdrantResult } from "./transport.js"
import type { CollectionStorageInfo, QdrantVectorStorage } from "./vector-storage.js"
import {
  DEFAULT_VECTOR_STORAGE,
  QUANTIZATION_ENV,
  STORAGE_MIGRATION_ENV,
  collectionQuantizationRevert,
  collectionStorageDrift,
  denseStorageParams,
  sparseStorageParams,
} from "./vector-storage.js"

/**
 * Collection shape and payload field names. This is a wire format: renaming a field makes every existing point fail to
 * match its filters, which silently drops recall results. Any change requires a projection rebuild.
 */

/** The dense channel. A named vector, because it coexists with the sparse vector. */
export const DENSE_VECTOR = "dense"

/**
 * The lexical channel. Points carry a sparse vector tokenized the same way as PostgreSQL FTS (`sparse.ts`), and it is
 * written here. The read path has no sparse port (`DenseCandidateIndex` is dense only), so lexical candidates still
 * come from PostgreSQL FTS. Writing it now avoids a full projection rebuild later.
 */
export const SPARSE_VECTOR = "lexical"

export const FIELD = {
  pointId: "point_id",
  tenant: "tenant",
  entryId: "entry_id",
  sourceVersionId: "source_version_id",
  projectionVersion: "projection_version",
  chunkId: "chunk_id",
  sequence: "seq",
  textHash: "text_hash",
  vectorHash: "vector_hash",
  modelId: "model_id",
  chunkArtifactId: "chunk_artifact_id",
  embeddingArtifactId: "embedding_artifact_id",
  tier: "tier",
  collectionId: "collection_id",
  sourceType: "source_type",
  language: "language",
  tagCollection: "tag_collection",
  topics: "topics",
  entryTime: "entry_time",
  entryTimeMicros: "entry_time_us",
  pathAncestors: "path_ancestors",
  labels: "labels",
} as const

type PayloadIndex = {
  readonly field: string
  readonly schema: unknown
}

/**
 * Indexed fields are exactly the fields used in filter expressions.
 *
 * `tenant` uses `is_tenant`, which co-locates a tenant's points in storage. It works together with the HNSW settings
 * `m: 0` and `payload_m: 16` below; one without the other is pointless.
 *
 * `point_id`, `chunk_id` and the artifact ids are only read by `listPoints` and never filtered, so they have no index:
 * every payload index costs resident memory.
 */
const PAYLOAD_INDEXES: readonly PayloadIndex[] = [
  { field: FIELD.tenant, schema: { type: "keyword", is_tenant: true } },
  // The filter key for whole-entry replace and delete on the write path.
  { field: FIELD.entryId, schema: "keyword" },
  // The read path must narrow by model: cosine distance across embedding spaces is noise.
  { field: FIELD.modelId, schema: "keyword" },
  { field: FIELD.tier, schema: "keyword" },
  { field: FIELD.collectionId, schema: "keyword" },
  { field: FIELD.sourceType, schema: "keyword" },
  { field: FIELD.language, schema: "keyword" },
  { field: FIELD.tagCollection, schema: "keyword" },
  { field: FIELD.topics, schema: "keyword" },
  { field: FIELD.entryTimeMicros, schema: "integer" },
]

/**
 * Only developer API filter expressions use these two fields. App collections do not get them: creating a payload index
 * on an existing collection scans every point.
 */
const DEVELOPER_PAYLOAD_INDEXES: readonly PayloadIndex[] = [
  { field: FIELD.pathAncestors, schema: "keyword" },
  { field: FIELD.labels, schema: "keyword" },
]

/**
 * The body of `PUT /collections/{name}`. Vector placement and quantization come from `vector-storage.ts`; with
 * quantization off the body is exactly the one used before quantization existed.
 */
export function collectionBody(sparse: boolean, dimensions: number, storage: QdrantVectorStorage = DEFAULT_VECTOR_STORAGE): unknown {
  return {
    vectors: {
      [DENSE_VECTOR]: {
        size: dimensions,
        // `DenseCandidate.score` is a cosine similarity where higher is closer, and Qdrant's Cosine distance returns
        // exactly that. Dot or Euclid would silently change the meaning of the score.
        distance: "Cosine",
        hnsw_config: { m: 0, payload_m: 16 },
        ...denseStorageParams(storage),
      },
    },
    // The centroid collection has no lexical channel: sparse vectors are tokenized from chunk text, and a centroid is a
    // mean of chunk vectors with no text.
    ...(sparse ? { sparse_vectors: { [SPARSE_VECTOR]: sparseStorageParams(storage) } } : {}),
    // Also set at the collection level. A named vector's `hnsw_config` overrides it, but keeping both equal prevents a
    // future second dense channel from falling back to the global graph, which would ruin tenant-isolated search
    // performance.
    hnsw_config: { m: 0, payload_m: 16 },
  }
}

type CollectionInfo = {
  readonly config?: {
    readonly params?: {
      readonly vectors?: Record<string, { readonly size?: number; readonly distance?: string }>
    }
  }
}

/**
 * Creates the collection if it is missing and pushes the payload indexes. Idempotent; every process may call it at
 * startup.
 *
 * An existing collection is not recreated, but its key parameters are verified. A collection built with another
 * `EMBED_DIM` would fail every upsert with a 400, and a wrong distance function would silently change the meaning of
 * the score, so both fail here.
 *
 * `sparse` defaults to `true` (the chunk collection). The centroid collection passes `false`. Both collections share
 * the dimension, distance and HNSW checks and the payload index list.
 */
export async function ensureQdrantCollection(
  transport: QdrantTransport,
  collection: string,
  options: {
    readonly sparse?: boolean
    readonly developerFilters?: boolean
    /**
     * Vector dimensions (`MIRABASE_EMBED_DIM`), 1024 by default. An existing collection with a different dimension is
     * rejected.
     */
    readonly dimensions?: number
    /** Vector placement and quantization (`vector-storage.ts`); the default quantizes new collections. */
    readonly storage?: QdrantVectorStorage
  } = {},
): Promise<void> {
  const sparse = options.sparse ?? true
  const dimensions = options.dimensions ?? EMBED_DIM
  const storage = options.storage ?? DEFAULT_VECTOR_STORAGE
  const indexes = options.developerFilters === true ? [...PAYLOAD_INDEXES, ...DEVELOPER_PAYLOAD_INDEXES] : PAYLOAD_INDEXES
  const path = `/collections/${encodeURIComponent(collection)}`
  const existing = await qdrantCall(transport, { method: "GET", path }, [404])
  if (existing.status === 404) {
    // The loser of a concurrent create gets a 409; the desired state already exists.
    await qdrantCall(transport, { method: "PUT", path, body: collectionBody(sparse, dimensions, storage) }, [409])
  } else {
    const info = qdrantResult({ method: "GET", path }, existing)
    assertCollectionShape(collection, info, dimensions)
    await reconcileCollectionStorage(transport, collection, info as CollectionStorageInfo, storage, sparse)
  }

  for (const index of indexes) {
    await qdrantCall(transport, {
      method: "PUT",
      path: `${path}/index?wait=true`,
      body: { field_name: index.field, field_schema: index.schema },
    })
  }
}

/**
 * An existing collection whose vector placement differs from `storage`: logged, or changed in place when
 * `MIRABASE_QDRANT_STORAGE_MIGRATION=apply`. Changing it is one `PATCH`; Qdrant rebuilds the segments in the background
 * and keeps answering searches meanwhile. Idempotent: a matching collection gets no request, so every process runs it
 * once (at startup for server processes, otherwise on the first projection write).
 *
 * Never fails the caller: a failed PATCH is logged as `search_projection.collection_storage_migration_failed` and the
 * next process (or the operator command) tries again. Placement is an optimisation; projection writes must not wait
 * for it, and a rejected PATCH (a 4xx) must not read as a misconfigured collection and stop startup (`startup.ts`).
 *
 * With quantization off nothing is changed, but a collection that is still quantized is logged: searches stay exact
 * (they always rescore), and going back fully needs the `PATCH` in the hint.
 */
async function reconcileCollectionStorage(
  transport: QdrantTransport,
  collection: string,
  info: CollectionStorageInfo,
  storage: QdrantVectorStorage,
  sparse: boolean,
): Promise<void> {
  if (storage.quantization === "off") {
    const revert = collectionQuantizationRevert(info, DENSE_VECTOR)
    if (revert.patch === undefined) return
    log.warn("search_projection.collection_quantized_while_off", {
      collection,
      differences: revert.differences.join("; "),
      hint: `${QUANTIZATION_ENV}=off only affects new collections; searches still rescore. To turn quantization off on this one, send PATCH /collections/${collection} with ${JSON.stringify(revert.patch)}`,
    })
    return
  }
  const drift = collectionStorageDrift(info, storage, { dense: DENSE_VECTOR, sparse: sparse ? SPARSE_VECTOR : undefined })
  if (drift.patch === undefined) return
  const differences = drift.differences.join("; ")
  if (storage.migration !== "apply") {
    log.warn("search_projection.collection_storage_outdated", {
      collection,
      differences,
      hint: `run the qdrant-storage command with --apply, or set ${STORAGE_MIGRATION_ENV}=apply`,
    })
    return
  }
  try {
    await qdrantCall(transport, { method: "PATCH", path: `/collections/${encodeURIComponent(collection)}`, body: drift.patch })
  } catch (error) {
    log.error("search_projection.collection_storage_migration_failed", {
      collection,
      differences,
      hint: "projection writes continue on the current layout; run the qdrant-storage command with --apply",
    }, error)
    return
  }
  log.info("search_projection.collection_storage_migrated", { collection, differences })
}

/**
 * The existing collection cannot be used by this engine: no `dense` vector, or a wrong dimension or distance. This is a
 * configuration error that retrying cannot fix.
 */
export class QdrantCollectionShapeError extends Error {
  override readonly name = "QdrantCollectionShapeError"
}

function assertCollectionShape(collection: string, result: unknown, dimensions: number): void {
  const info = result as CollectionInfo
  const dense = info.config?.params?.vectors?.[DENSE_VECTOR]
  if (dense === undefined) {
    throw new QdrantCollectionShapeError(
      `Qdrant collection ${collection} has no vector named ${DENSE_VECTOR}: it was not created by this engine; set another MIRABASE_QDRANT_COLLECTION`,
    )
  }
  if (dense.size !== dimensions) {
    throw new QdrantCollectionShapeError(
      `Qdrant collection ${collection}: ${DENSE_VECTOR} has ${String(dense.size)} dimensions, this engine is configured for ${String(dimensions)} (MIRABASE_EMBED_DIM, default 1024). `
        + "changing the dimension means a new collection (MIRABASE_QDRANT_COLLECTION) plus re-embedding and re-projecting everything; it is not a runtime setting",
    )
  }
  if (dense.distance !== "Cosine") {
    throw new QdrantCollectionShapeError(
      `Qdrant collection ${collection}: ${DENSE_VECTOR} uses distance ${String(dense.distance)}; the port contract requires Cosine`,
    )
  }
}
