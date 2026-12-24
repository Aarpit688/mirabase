import {
  isPermanentProcessorError,
  isTransientDependencyFailure,
  isTransientProviderFailure,
  ProviderAccessError,
  ProviderRateLimitError,
} from "../processing-contracts.js"
import type { IndexFailureCode } from "../processing-contracts/index-failure.js"
import { EmbeddingShapeError } from "../processing/lineage-types.js"
import type { JobStage } from "./types.js"

/** The stages that run after the text was read. A failure of `parse` may be a verdict on the content. */
function afterTextWasRead(stage: string): boolean {
  return stage === "index" || stage === "publish"
}

/**
 * The code of a failure that says nothing against the content, or undefined. An allowlist: a permanent failure, a
 * request the embedding service refused because of its input (400, 413, 422; a content check answers that way), and
 * anything unrecognized are left out, and their text leaves the buffer.
 */
export function indexFailureCode(stage: JobStage, error: Error): IndexFailureCode | undefined {
  if (!afterTextWasRead(stage) || isPermanentProcessorError(error)) return undefined
  if (isTransientDependencyFailure(error)) return "indexing_interrupted"
  if (error instanceof ProviderRateLimitError || error instanceof ProviderAccessError || error instanceof EmbeddingShapeError
    || isTransientProviderFailure(error)) return "embedding_unavailable"
  return undefined
}

/** The stored reason when the worker was lost: with the code after the text was read, otherwise unchanged. */
export function interruptedReason(stage: string, reason: string): string {
  return afterTextWasRead(stage) ? `indexing_interrupted: ${reason}` : reason
}
