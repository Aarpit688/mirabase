/**
 * Where the projection collections keep their vectors, and how searches read them.
 *
 * Unquantized, Qdrant keeps every 1024-dimension float vector in RAM: 4 KiB per chunk, which for text-dense content is
 * several times the size of the stored file, and RAM is the most expensive resource of the vector index host. With
 * `int8` (the default for new collections):
 *
 * - a scalar-quantized copy (1 byte per dimension, a quarter of the size) stays in RAM (`always_ram`) and drives the
 *   search;
 * - the original vectors move to disk (`on_disk`) and are read only to rescore the top `limit × oversampling`
 *   candidates, so returned scores stay exact cosine similarities;
 * - the sparse lexical index moves to disk: the read path never queries it (`collection.ts`, `SPARSE_VECTOR`).
 *
 * The HNSW graph stays in RAM. With `m: 0, payload_m: 16` it is per tenant and small next to the vectors; in the
 * 2026-12-11 measurement (150,000 points, Qdrant 1.20.3) moving it to disk
 * did not lower the memory a container needs to keep serving (both failed to start at 320 MiB) and raised the p95
 * under a 448 MiB cap from 13 ms to 43 ms. Oversampling 1, 1.5, 2 and 3 gave the same top 24 there; 2 is kept as
 * margin for real embeddings, and costs `limit × 2` reads of original vectors per search.
 *
 * The settings only use fields that exist on both Qdrant versions it is tested on: 1.12.5 and 1.20.3 (tests and
 * self-hosting). 1.20 marks `on_disk` and `always_ram` deprecated in favour of `memory`, but still accepts them and
 * reports them back.
 *
 * The switch decides how collections are created and migrated, not how they are searched. Every dense search asks for
 * rescoring (`denseSearchParams`) whatever the switch says: Qdrant ignores the parameter on a collection without
 * quantization, and on a quantized one, without it, int8 scalar search does not rescore and recall drops (0.96 to 0.97
 * in the 2026-12-11 measurement). So `off` used as a fallback on a collection that was already migrated keeps exact
 * scores; the check below logs `search_projection.collection_quantized_while_off` for it, because to really go back an
 * operator sends `PATCH /collections/{name}` with `{"vectors": {"dense": {"quantization_config": "Disabled"}}}`
 * (`collectionQuantizationRevert` builds it).
 *
 * Existing collections are never changed silently. The check runs in `ensureQdrantCollection`, once per process: when a
 * server process prepares its collections at startup (`startup.ts`), otherwise on the process's first projection write. `MIRABASE_QDRANT_STORAGE_MIGRATION=apply` lets that check
 * send the difference as one `PATCH /collections/{name}`; Qdrant then rebuilds the segments in the background and keeps
 * serving searches. A failed PATCH is logged and does not fail the check, so it never blocks projection writes. The
 * recommended path for production is the operator command (`ops/qdrant-storage-cli.ts`), run once. Both are
 * idempotent: a collection that already matches gets no request.
 */

type EnvMap = Readonly<Record<string, string | undefined>>

export type QdrantVectorStorage = {
  /**
   * How new collections are created and existing ones migrated. `int8`: quantized copy in RAM, originals on disk.
   * `off`: collection bodies exactly as before, no migration. Searches rescore either way (`denseSearchParams`).
   */
  readonly quantization: "int8" | "off"
  /** Candidates rescored with the original vectors, as a multiple of the search limit. */
  readonly oversampling: number
  /**
   * What an existing collection with other storage settings gets: `report` logs the difference, `apply` changes it in
   * place. Only read when `quantization` is `int8`: `off` never changes a collection.
   */
  readonly migration: "report" | "apply"
}

export const QUANTIZATION_ENV = "MIRABASE_QDRANT_QUANTIZATION"
export const OVERSAMPLING_ENV = "MIRABASE_QDRANT_OVERSAMPLING"
export const STORAGE_MIGRATION_ENV = "MIRABASE_QDRANT_STORAGE_MIGRATION"

const DEFAULT_OVERSAMPLING = 2
const MAX_OVERSAMPLING = 8

export const DEFAULT_VECTOR_STORAGE: QdrantVectorStorage = { quantization: "int8", oversampling: DEFAULT_OVERSAMPLING, migration: "report" }

/** Storage as it was before quantization: what tests and callers without a runtime compare against. */
export const UNQUANTIZED_VECTOR_STORAGE: QdrantVectorStorage = { quantization: "off", oversampling: 1, migration: "report" }

/** Reads the three switches; an unknown value fails at startup rather than reading as the default. */
export function resolveQdrantVectorStorage(env: EnvMap): QdrantVectorStorage {
  const quantization = pick(env, QUANTIZATION_ENV, ["int8", "off"], "int8")
  const migration = pick(env, STORAGE_MIGRATION_ENV, ["report", "apply"], "report")
  const raw = env[OVERSAMPLING_ENV]?.trim()
  let oversampling = DEFAULT_OVERSAMPLING
  if (raw !== undefined && raw !== "") {
    oversampling = Number(raw)
    if (!Number.isFinite(oversampling) || oversampling < 1 || oversampling > MAX_OVERSAMPLING) {
      throw new Error(`${OVERSAMPLING_ENV}=${raw}: expected a number from 1 to ${String(MAX_OVERSAMPLING)}`)
    }
  }
  return { quantization, oversampling, migration }
}

function pick<T extends string>(env: EnvMap, key: string, allowed: readonly T[], fallback: T): T {
  const value = env[key]?.trim()
  if (value === undefined || value === "") return fallback
  const match = allowed.find((candidate) => candidate === value)
  if (match === undefined) throw new Error(`${key}=${value}: expected one of ${allowed.join(", ")}`)
  return match
}

/** 0.99 drops the most extreme 1 percent of values from the int8 range, Qdrant's recommended setting for text models. */
const SCALAR_INT8 = { scalar: { type: "int8", quantile: 0.99, always_ram: true } } as const

/** Fields added to the dense vector's parameters when the collection is created. Empty when quantization is off. */
export function denseStorageParams(storage: QdrantVectorStorage): Record<string, unknown> {
  if (storage.quantization === "off") return {}
  return { on_disk: true, quantization_config: SCALAR_INT8 }
}

/** Parameters of the sparse lexical vector when the collection is created. */
export function sparseStorageParams(storage: QdrantVectorStorage): Record<string, unknown> {
  if (storage.quantization === "off") return {}
  return { index: { on_disk: true } }
}

/**
 * The `params` member of every dense query, whatever `quantization` says: the switch is about creating collections,
 * while the collection being searched may be quantized either way (created before a fallback to `off`, or migrated by
 * another process). Qdrant ignores the parameter on a collection without quantization (the live test pins this on
 * 1.12.5 and 1.20.3); on a quantized one it is what keeps scores exact, because int8 scalar search does not rescore by
 * default.
 */
export function denseSearchParams(storage: Pick<QdrantVectorStorage, "oversampling"> = DEFAULT_VECTOR_STORAGE): {
  readonly params: { readonly quantization: { readonly rescore: true; readonly oversampling: number } }
} {
  return { params: { quantization: { rescore: true, oversampling: storage.oversampling } } }
}

type ScalarConfig = { readonly scalar?: { readonly type?: string; readonly always_ram?: boolean | null; readonly memory?: string | null } }

export type CollectionStorageInfo = {
  readonly config?: {
    readonly params?: {
      readonly vectors?: Record<string, {
        readonly size?: number
        readonly distance?: string
        readonly hnsw_config?: unknown
        readonly on_disk?: boolean | null
        readonly memory?: string | null
        readonly quantization_config?: ScalarConfig | null
      } | undefined>
      readonly sparse_vectors?: Record<string, {
        readonly index?: { readonly on_disk?: boolean | null; readonly memory?: string | null } | null
      } | undefined>
    }
    readonly quantization_config?: ScalarConfig | null
  }
}

export type StorageDrift = {
  /** Human-readable differences, for logs and the operator command. Empty when the collection matches. */
  readonly differences: readonly string[]
  /** The `PATCH /collections/{name}` body that removes them; `undefined` when there is nothing to change. */
  readonly patch: Record<string, unknown> | undefined
}

/** Data placement that is not RAM-resident. 1.20 reports `memory`; 1.12 only knows `on_disk`. */
function offRam(field: { readonly on_disk?: boolean | null; readonly memory?: string | null } | null | undefined): boolean {
  if (field === undefined || field === null) return false
  if (field.memory === "cold" || field.memory === "cached") return true
  return field.on_disk === true
}

function int8InRam(config: ScalarConfig | null | undefined): boolean {
  const scalar = config?.scalar
  if (scalar === undefined) return false
  if (scalar.type !== "int8") return false
  return scalar.memory === "pinned" || scalar.always_ram === true
}

/**
 * Compares an existing collection with the target storage. Only the settings this module owns are compared; dimension
 * and distance are checked by `collection.ts`. Nothing differs when quantization is off: `off` never asks to undo a
 * migration (`collectionQuantizationRevert` reports a quantized collection under `off`).
 */
export function collectionStorageDrift(
  info: CollectionStorageInfo,
  storage: QdrantVectorStorage,
  names: { readonly dense: string; readonly sparse: string | undefined },
): StorageDrift {
  if (storage.quantization === "off") return { differences: [], patch: undefined }
  const params = info.config?.params
  const dense = params?.vectors?.[names.dense]
  const differences: string[] = []
  const denseDiff: Record<string, unknown> = {}
  if (!offRam(dense)) {
    differences.push(`${names.dense}: original vectors are held in RAM`)
    denseDiff["on_disk"] = true
  }
  const quantization = dense?.quantization_config ?? info.config?.quantization_config
  if (!int8InRam(quantization)) {
    differences.push(`${names.dense}: no int8 scalar quantization kept in RAM`)
    denseDiff["quantization_config"] = SCALAR_INT8
  }
  let sparseDiff: Record<string, unknown> | undefined
  if (names.sparse !== undefined) {
    const sparse = params?.sparse_vectors?.[names.sparse]
    if (sparse !== undefined && !offRam(sparse.index)) {
      differences.push(`${names.sparse}: sparse index is held in RAM`)
      sparseDiff = { [names.sparse]: { index: { on_disk: true } } }
    }
  }
  if (differences.length === 0) return { differences, patch: undefined }
  return {
    differences,
    patch: {
      ...(Object.keys(denseDiff).length === 0 ? {} : { vectors: { [names.dense]: denseDiff } }),
      ...(sparseDiff === undefined ? {} : { sparse_vectors: sparseDiff }),
    },
  }
}

/**
 * A collection that is still quantized while `MIRABASE_QDRANT_QUANTIZATION=off`: what is left, and the
 * `PATCH /collections/{name}` body that turns quantization off. Never sent by the engine; an operator sends it. Searches
 * stay exact meanwhile (`denseSearchParams` always rescores). Leaving the originals on disk is a separate choice:
 * `{"vectors": {"dense": {"on_disk": false}}}` brings them back to RAM.
 */
export function collectionQuantizationRevert(info: CollectionStorageInfo, dense: string): StorageDrift {
  const vectorLevel = info.config?.params?.vectors?.[dense]?.quantization_config
  const collectionLevel = info.config?.quantization_config
  const differences: string[] = []
  const patch: Record<string, unknown> = {}
  if (vectorLevel !== undefined && vectorLevel !== null && vectorLevel.scalar !== undefined) {
    differences.push(`${dense}: scalar quantization is still configured on the vector`)
    patch["vectors"] = { [dense]: { quantization_config: "Disabled" } }
  }
  if (collectionLevel !== undefined && collectionLevel !== null && collectionLevel.scalar !== undefined) {
    differences.push("scalar quantization is still configured on the collection")
    patch["quantization_config"] = "Disabled"
  }
  return { differences, patch: differences.length === 0 ? undefined : patch }
}
