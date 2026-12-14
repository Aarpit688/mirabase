import {
  parseProcessingArtifactId,
  parseProcessingRunId,
  type ProcessingArtifactId,
  type ProcessingRunId,
} from "../processing-contracts.js"
import { hashParts } from "../processing-contracts/hashing.js"
import type { ArtifactKind, ArtifactSourceTable, DerivationRelation, LineageOperation } from "./lineage-types.js"

export { hashBytes, hashParts } from "../processing-contracts/hashing.js"

export function stableRunId(input: {
  readonly jobId?: string
  readonly versionId: string
  readonly operation: LineageOperation
  readonly attempt: number
  readonly inputHash: string
}): ProcessingRunId {
  return parseProcessingRunId(
    `run_${hashParts([input.jobId ?? input.versionId, input.operation, input.attempt, input.inputHash]).slice(0, 32)}`,
  )
}

export function stableArtifactId(input: {
  readonly kind: ArtifactKind
  readonly sourceTable: ArtifactSourceTable
  readonly sourceId: string
  readonly modelId?: string
}): ProcessingArtifactId {
  return parseProcessingArtifactId(
    `art_${hashParts([input.kind, input.sourceTable, input.sourceId, input.modelId ?? ""]).slice(0, 32)}`,
  )
}

export function stableDerivationId(input: {
  readonly inputArtifactId: ProcessingArtifactId
  readonly outputArtifactId: ProcessingArtifactId
  readonly relation: DerivationRelation
}): string {
  return `drv_${hashParts([input.inputArtifactId, input.outputArtifactId, input.relation]).slice(0, 32)}`
}
