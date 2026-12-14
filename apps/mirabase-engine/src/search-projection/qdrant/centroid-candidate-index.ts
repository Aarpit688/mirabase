import { z } from "zod"

import type { Queryable } from "@mirabase/database"
import type { CandidateFilter } from "../../contracts/candidate-filter.js"
import { DENSE_VECTOR, FIELD } from "./collection.js"
import { resolveEntryTimeMicros } from "./entry-time.js"
import type { EntryTimeBoundsMicros } from "./filter.js"
import { buildQdrantFilter } from "./filter.js"
import type { QdrantTransport } from "./transport.js"
import type { QdrantVectorStorage } from "./vector-storage.js"
import { denseSearchParams } from "./vector-storage.js"
import { qdrantCall, qdrantResult } from "./transport.js"

/**
 * The candidate read path for entry centroids.
 *
 * Like `candidate-index.ts` it returns identity and ranking only, with `entryId` and `sourceVersionId` as the identity.
 * Both uses are best effort and neither is a final authorization:
 *
 * 1. Candidate selection (`entryVectorBranch` in `recall-candidates.ts`) picks entries by centroid similarity.
 * 2. Supersede and relate (`ingest/stage-relate.ts`) finds near-duplicate entries as candidates; the authoritative path
 *    makes the final decision.
 *
 * `searchCentroids` is a nearest-neighbor search narrowed by (tenant, model) with the `CandidateFilter` dimensions
 * pushed down. Thresholds and the choice of a chunk within an entry belong to the callers. It uses the same
 * `buildQdrantFilter` as the chunk branch.
 */
export type EntryCentroidCandidate = {
  readonly entryId: string
  readonly sourceVersionId: string
  /** Cosine similarity; higher is closer. */
  readonly score: number
}

export type EntryCentroidQuery = {
  /** Required: cosine distance across embedding spaces is noise. */
  readonly modelId: string
  readonly vector: readonly number[]
  readonly filter: CandidateFilter
  readonly limit: number
}

export interface EntryCentroidCandidateIndex {
  /** The port bound to another `db` (tenant views, `withEngineTenant`); test doubles without a `db` omit it. */
  withDb?(db: Queryable): EntryCentroidCandidateIndex
  searchCentroids(query: EntryCentroidQuery): Promise<readonly EntryCentroidCandidate[]>
}

export class QdrantEntryCentroidIndex implements EntryCentroidCandidateIndex {
  readonly #transport: QdrantTransport
  readonly #collection: string
  readonly #db: Queryable
  readonly #storage: QdrantVectorStorage | undefined

  constructor(deps: {
    readonly transport: QdrantTransport
    readonly collection: string
    readonly db: Queryable
    /** Sets the oversampling of the rescore every search asks for (`vector-storage.ts`); absent means the default (2). */
    readonly storage?: QdrantVectorStorage
  }) {
    this.#transport = deps.transport
    this.#collection = deps.collection
    this.#db = deps.db
    this.#storage = deps.storage
  }

  /**
   * The same port reading and writing through another `db`; shared
   * caches stay shared.
   */
  withDb(db: Queryable): QdrantEntryCentroidIndex {
    return new QdrantEntryCentroidIndex({
      transport: this.#transport, collection: this.#collection, db,
      ...(this.#storage === undefined ? {} : { storage: this.#storage }),
    })
  }

  async searchCentroids(query: EntryCentroidQuery): Promise<readonly EntryCentroidCandidate[]> {
    // Qdrant answers 422 for limit=0.
    if (query.limit < 1) return []
    const filter = buildQdrantFilter({
      filter: query.filter,
      modelId: query.modelId,
      entryTime: await this.#entryTimeBounds(query.filter.entryTimeFrom, query.filter.entryTimeTo),
    })
    const request = {
      method: "POST" as const,
      path: `/collections/${encodeURIComponent(this.#collection)}/points/query`,
      body: {
        query: [...query.vector],
        using: DENSE_VECTOR,
        filter,
        limit: query.limit,
        with_payload: [FIELD.entryId, FIELD.sourceVersionId],
        with_vector: false,
        // Always: the collection may be quantized whatever this process's switch says (`vector-storage.ts`).
        ...denseSearchParams(this.#storage),
      },
    }
    const response = await qdrantCall(this.#transport, request)
    const result = QuerySchema.parse(qdrantResult(request, response))
    return result.points.map((point) => ({
      entryId: point.payload[FIELD.entryId],
      sourceVersionId: point.payload[FIELD.sourceVersionId],
      score: point.score,
    }))
  }

  async #entryTimeBounds(from: string | undefined, to: string | undefined): Promise<EntryTimeBoundsMicros> {
    if (from === undefined && to === undefined) return {}
    const bounds = [from, to].filter((value): value is string => value !== undefined)
    const micros = await resolveEntryTimeMicros(this.#db, bounds)
    const lookup = (value: string | undefined): number | undefined => {
      if (value === undefined) return undefined
      const resolved = micros.get(value)
      if (resolved === undefined) throw new TypeError(`time-window bound ${value} has no converted value`)
      return resolved
    }
    const fromMicros = lookup(from)
    const toMicros = lookup(to)
    return {
      ...(fromMicros === undefined ? {} : { fromMicros }),
      ...(toMicros === undefined ? {} : { toMicros }),
    }
  }
}

const QuerySchema = z.object({
  points: z.array(
    z.object({
      score: z.number(),
      payload: z.object({
        [FIELD.entryId]: z.string(),
        [FIELD.sourceVersionId]: z.string(),
      }),
    }),
  ),
})

export function createQdrantEntryCentroidIndex(deps: {
  readonly transport: QdrantTransport
  readonly collection: string
  readonly db: Queryable
  readonly storage?: QdrantVectorStorage
}): QdrantEntryCentroidIndex {
  return new QdrantEntryCentroidIndex(deps)
}
