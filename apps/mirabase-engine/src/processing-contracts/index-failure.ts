/**
 * Failures after the text was read, when a service or the worker gave up and nothing was decided about the content.
 * The code is stored as the prefix of `versions.error`; a version that failed with one of them keeps its row in the
 * fresh-text buffer and stays findable by words (`fresh-text/buffer.ts`).
 *
 * - `embedding_unavailable`: the embedding service did not answer, was over its rate limit, refused this deployment's
 *   key or model, or returned vectors of the wrong shape.
 * - `indexing_interrupted`: the worker died while indexing (out of memory, for one), or the vector index or the object
 *   store did not answer.
 */
export const INDEX_FAILURE_CODES = ["embedding_unavailable", "indexing_interrupted"] as const
export type IndexFailureCode = (typeof INDEX_FAILURE_CODES)[number]
