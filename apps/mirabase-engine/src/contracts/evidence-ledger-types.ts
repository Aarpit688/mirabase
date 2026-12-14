export type TemporalMode = "current" | "as_of" | "range" | "unspecified"

export type QueryIntent = {
  readonly query: string
  // The role predicate the question explicitly asks for. Candidates with a different predicate are excluded as
  // `predicate_mismatch`. When undefined, no predicate filtering is applied.
  readonly requiredPredicate?: string
  // `count`: the question asks for a quantity. The denominator of a count answer must come from deduplicated qualifying
  // items.
  readonly aggregation: "count" | "lookup"
  readonly temporalMode: TemporalMode
  readonly timeInterval?: { readonly from?: string; readonly to?: string; readonly matched: string }
}

export type LedgerExclusionReason =
  | "stale_or_superseded"
  | "contradicted"
  | "outside_time"
  | "not_valid_at_time"
  | "duplicate_event"
  | "missing_raw_evidence"
  // The claim's predicate differs from the role the question asks for. Applies to typed claims only: untyped means
  // unknown, not mismatched, and treating unknown as a mismatch would silently exclude most evidence.
  | "predicate_mismatch"
  // A role question requires explicit evidence and the claim's explicitness is `inferred`.
  | "inferred_only"

export type LedgerItem = {
  readonly entryId: string
  readonly chunkId: string
  // The policy plane used to judge this candidate: knowledge-tier hits use the knowledge view, memory and footprint
  // hits use the memory view. The plane follows the candidate, not the request.
  readonly plane: "memory" | "knowledge"
  readonly factId?: string
  readonly claimId?: string
  readonly valid_from?: string
  readonly valid_to?: string
}

export type LedgerExclusion = LedgerItem & { readonly reason: LedgerExclusionReason }

// Cases the ledger cannot decide. The answer must then say it cannot be determined instead of letting the model pick a
// side:
// - `conflict`: two qualifying claims have an unresolved refutes link (a refutation cycle on the memory plane, or a
//   refutation kept for audit on the knowledge plane).
// - `time`: the question has a time bound and all qualifying evidence is derived claims with unknown event time, so
//   none can be placed in the interval.
// - `count`: a count question has candidates excluded because they were not parsed into claims, so the denominator is
//   incomplete.
export type LedgerUndecided = {
  readonly kind: "conflict" | "time" | "count"
  readonly claimIds: readonly string[]
}

export type EvidenceLedger = {
  readonly version: string
  readonly policies: readonly string[]
  readonly intent: QueryIntent
  readonly qualifying: readonly LedgerItem[]
  readonly excluded: readonly LedgerExclusion[]
  readonly duplicateGroups: readonly (readonly string[])[]
  /**
   * Direct refutes links between authorized candidates. Context uses them to build citations within this response;
   * claim ids are not exposed.
   */
  readonly conflictPairs?: readonly (readonly [string, string])[]
  readonly abstention?: string
  readonly undecided?: LedgerUndecided
}

export type UndeterminedReason = "ledger_unavailable" | LedgerUndecided["kind"]
