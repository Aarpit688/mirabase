import type { Transaction } from "@mirabase/database"

import { EngineError } from "../engine-error.js"
import { hashParts } from "../processing-contracts/hashing.js"

// Claim publication is part of the fact transaction. View reduction lives in consolidation/claim-links.ts.
//
// Publishing rules:
// - The rule table is closed: only registered deterministic rules may publish durable edges. Similarity and embedding
//   distance are not rules and must never become rules; they may only nominate candidates.
// - Both ends of an edge must be existing claims of the same tenant, and the evidence field must not be empty.
// - Edges are immutable and are deleted in cascade with either end. The current view is recomputed by the reducer and
//   never written back.
export const CLAIM_LINK_KINDS = ["supports", "refutes", "updates", "supersedes", "derived_from"] as const
export type ClaimLinkKind = (typeof CLAIM_LINK_KINDS)[number]

// `fact-revision@1`: the revision chain of one fact. When the dual write closes the old claim and opens a new one it
// publishes `updates(new, old)` with the shared `source_fact_id` as evidence; no similarity judgment is involved.
// `attribute-revision@1`: revisions of one single-valued attribute across facts, published deterministically by
// `attribute-revision.ts` from subject, predicate, object and time.
// The registry is a `ReadonlySet` so that it cannot be extended at compile time.
export const ATTRIBUTE_REVISION_RULE = "attribute-revision@1"
export const CLAIM_LINK_RULES: ReadonlySet<string> = new Set(["fact-revision@1", "declared@1", ATTRIBUTE_REVISION_RULE])

// Revision edges must form a DAG. This checks whether the object can reach the subject along existing revision edges;
// if so the new edge would close a cycle, and every claim in a cycle would mark the others stale in the reducer and
// disappear. The BFS is bounded: revision chains are short, and beyond the limit the path is treated as unreachable.
const REVISION_CYCLE_SCAN_LIMIT = 256

export async function revisionPathExists(
  tx: Transaction,
  tenant: string,
  fromClaimId: string,
  toClaimId: string,
): Promise<boolean> {
  const visited = new Set([fromClaimId])
  let frontier = [fromClaimId]
  while (frontier.length > 0 && visited.size < REVISION_CYCLE_SCAN_LIMIT) {
    const rows = await tx.query<{ readonly object_claim_id: string }>(
      `SELECT object_claim_id FROM claim_links
        WHERE tenant = $1 AND kind IN ('updates', 'supersedes') AND subject_claim_id = ANY($2::text[])`,
      [tenant, frontier],
    )
    const next: string[] = []
    for (const row of rows.rows) {
      if (row.object_claim_id === toClaimId) return true
      if (visited.has(row.object_claim_id)) continue
      visited.add(row.object_claim_id)
      next.push(row.object_claim_id)
    }
    frontier = next
  }
  return false
}

export type ClaimLinkInput = {
  readonly kind: ClaimLinkKind
  readonly subjectClaimId: string
  readonly objectClaimId: string
  readonly rule: string
  readonly evidence: Readonly<Record<string, unknown>>
}

export function stableClaimLinkId(tenant: string, input: ClaimLinkInput): string {
  return `clk_${hashParts([
    tenant,
    input.kind,
    input.subjectClaimId,
    input.objectClaimId,
    input.rule,
  ]).slice(0, 32)}`
}

export async function publishClaimLink(
  tx: Transaction,
  tenant: string,
  input: ClaimLinkInput,
): Promise<string> {
  if (!CLAIM_LINK_RULES.has(input.rule)) {
    throw new EngineError(
      "validation_error",
      422,
      `claim link rule must be one of the registered deterministic rules: ${[...CLAIM_LINK_RULES].join(", ")}`,
      "claimLink.rule",
    )
  }
  if (input.subjectClaimId === input.objectClaimId) {
    throw new EngineError("validation_error", 422, "claim link needs two distinct claims", "claimLink")
  }
  if (Object.keys(input.evidence).length === 0) {
    throw new EngineError("validation_error", 422, "claim link requires grounding evidence", "claimLink.evidence")
  }
  const endpoints = await tx.query<{ readonly id: string }>(
    "SELECT id FROM claims WHERE tenant = $1 AND id = ANY($2::text[])",
    [tenant, [input.subjectClaimId, input.objectClaimId]],
  )
  if (endpoints.rows.length !== 2) {
    throw new EngineError(
      "validation_error",
      422,
      "claim link endpoints must be existing claims in the same tenant",
      "claimLink",
    )
  }
  if (
    (input.kind === "updates" || input.kind === "supersedes")
    && await revisionPathExists(tx, tenant, input.objectClaimId, input.subjectClaimId)
  ) {
    throw new EngineError(
      "validation_error",
      422,
      "revision links must stay acyclic: the object already revises the subject",
      "claimLink",
    )
  }
  const [rule, ruleVersion] = input.rule.split("@")
  const id = stableClaimLinkId(tenant, input)
  await tx.query(
    `INSERT INTO claim_links (
       id, tenant, kind, subject_claim_id, object_claim_id, rule, rule_version, evidence
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      tenant,
      input.kind,
      input.subjectClaimId,
      input.objectClaimId,
      rule ?? input.rule,
      ruleVersion ?? "1",
      JSON.stringify(input.evidence),
    ],
  )
  return id
}
