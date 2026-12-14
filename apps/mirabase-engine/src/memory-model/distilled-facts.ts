export const DISTILLED_FACT_ID_PREFIX = "distill:"

/**
 * Stored identity of a fact. Entry ids are globally unique, so tenants cannot collide on the primary key of `facts`.
 */
export function distilledFactId(entryId: string, extractionId: string): string {
  return `${DISTILLED_FACT_ID_PREFIX}${entryId}:${extractionId}`
}

/**
 * Returns the source entry of a fact id. Entry ids contain no colon while the model's id may contain anything, so only
 * the first segment is split off.
 */
export function entryIdOfDistilledFact(factId: string): string | undefined {
  if (!factId.startsWith(DISTILLED_FACT_ID_PREFIX)) return undefined
  const body = factId.slice(DISTILLED_FACT_ID_PREFIX.length)
  const end = body.indexOf(":")
  return end <= 0 || end === body.length - 1 ? undefined : body.slice(0, end)
}

/**
 * Review state of distilled facts nobody has confirmed yet (the default for conversation batches). Like `superseded:`
 * facts, the row is `deleted`, so `fact-projection-recall.ts`, the ledger and the semantic kernel need no change:
 * candidates are not recalled and produce no claims. `review_state` holds the real state and `/v2/memories` reads it.
 * Confirmation brings the fact back through `ingestFacts`.
 */
export const CANDIDATE_REVIEW_STATE = "pending"

/** Shared by `/v2` lists and governance: whether the row still counts as a current result of its entry. */
export function liveFactSql(alias: string): string {
  return `(${alias}.status <> 'deleted' OR ${alias}.review_state = '${CANDIDATE_REVIEW_STATE}')`
}
