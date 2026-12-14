import type { Queryable } from "@mirabase/database"

import { DISTILLED_FACT_ID_PREFIX } from "./distilled-facts.js"

/**
 * Who owns a fact and where it is in its life, as columns.
 *
 * Two strings carried this until now: the fact id (`distill:<entryId>:<extractionId>`, so twenty-odd readers split it
 * with `split_part(f.id, ':', 2)`, some without checking the `distill:` prefix) and `review_state`, which holds both the
 * review verdict and, after a supersession, a pointer (`superseded[-candidate]:<entryId | dream:<run> | edit:<fact>>`).
 *
 * This module is the one derivation from those strings, in SQL (`factLifecycleSetSql`) and in TS
 * (`deriveFactLifecycle`, the reference the SQL is tested against). Every writer of `id` or `review_state` calls
 * `syncFactLifecycle` in the same transaction (`fact-lifecycle.test.ts` scans the sources for it); the operator backfill
 * (`ops/column-backfill.ts`, kind `facts`) uses the same SQL and picks every row whose columns differ from the
 * derivation, so it also puts right the rows an older engine wrote during a rolling upgrade: run it once after the
 * rollout. Readers stay on the old strings in this phase; when they move (phase 2), no result changes, because the
 * columns are a function of the strings.
 *
 * What `lifecycle` does NOT say: it is derived from the `review_state` prefix alone. A fact closed another way
 * (`status = 'superseded'`, `'rejected'`, a forgotten or withdrawn fact, a ledger removal) is still `open` here;
 * readers that move to the column must keep their `status` and ledger conditions.
 *
 * Phase-2 warnings. `entry_id` is trusted only because it is derived from a `distill:` id; ids are client-supplied on
 * some write paths (imports, `/v1` ingest), so a reader that joins `facts.entry_id` to `entries` must keep
 * `f.tenant = e.tenant` (and the caller's visibility predicate on `e`): a crafted id can name another tenant's Entry.
 */

export const SUPERSEDED_PREFIX = "superseded:"
export const SUPERSEDED_CANDIDATE_PREFIX = "superseded-candidate:"

export type FactLifecycle = "open" | "closed"
export type FactClosedFrom = "live" | "candidate"
/** What replaced a superseded fact: an Entry, a dreaming run, the fact an edit wrote, or the legacy `superseded:deleted`. */
export type FactSupersededByKind = "entry" | "dream" | "edit" | "deleted"

export type FactLifecycleColumns = {
  readonly entry_id: string | null
  readonly lifecycle: FactLifecycle
  readonly closed_from: FactClosedFrom | null
  readonly superseded_by_kind: FactSupersededByKind | null
  readonly superseded_by_ref: string | null
}

function pointerOf(reviewState: string | null): { readonly from: FactClosedFrom; readonly pointer: string } | undefined {
  if (reviewState === null) return undefined
  if (reviewState.startsWith(SUPERSEDED_PREFIX)) return { from: "live", pointer: reviewState.slice(SUPERSEDED_PREFIX.length) }
  if (reviewState.startsWith(SUPERSEDED_CANDIDATE_PREFIX)) {
    return { from: "candidate", pointer: reviewState.slice(SUPERSEDED_CANDIDATE_PREFIX.length) }
  }
  return undefined
}

function emptyToNull(value: string): string | null {
  return value === "" ? null : value
}

/** The reference derivation. `split_part` semantics: the text between the first and second `:`. */
export function deriveFactLifecycle(fact: { readonly id: string; readonly review_state: string | null }): FactLifecycleColumns {
  const entryId = fact.id.startsWith(DISTILLED_FACT_ID_PREFIX) ? emptyToNull(fact.id.split(":")[1] ?? "") : null
  const closed = pointerOf(fact.review_state)
  if (closed === undefined) {
    return { entry_id: entryId, lifecycle: "open", closed_from: null, superseded_by_kind: null, superseded_by_ref: null }
  }
  const { pointer } = closed
  const [kind, ref]: readonly [FactSupersededByKind, string | null] = pointer.startsWith("dream:") ? ["dream", emptyToNull(pointer.slice(6))]
    : pointer.startsWith("edit:") ? ["edit", emptyToNull(pointer.slice(5))]
    : pointer === "deleted" ? ["deleted", null]
    : ["entry", emptyToNull(pointer)]
  return { entry_id: entryId, lifecycle: "closed", closed_from: closed.from, superseded_by_kind: kind, superseded_by_ref: ref }
}

/** The pointer after the closing prefix, in SQL; NULL when the row is not closed by a supersession. */
function pointerSql(alias: string): string {
  const state = `${alias}.review_state`
  return `CASE WHEN left(${state}, ${String(SUPERSEDED_PREFIX.length)}) = '${SUPERSEDED_PREFIX}'
                 THEN substr(${state}, ${String(SUPERSEDED_PREFIX.length + 1)})
               WHEN left(${state}, ${String(SUPERSEDED_CANDIDATE_PREFIX.length)}) = '${SUPERSEDED_CANDIDATE_PREFIX}'
                 THEN substr(${state}, ${String(SUPERSEDED_CANDIDATE_PREFIX.length + 1)}) END`
}

/** The five derived values of a `facts` row, in column order. */
function derivedSql(alias: string): readonly [string, string, string, string, string] {
  const pointer = pointerSql(alias)
  return [
    `CASE WHEN left(${alias}.id, ${String(DISTILLED_FACT_ID_PREFIX.length)}) = '${DISTILLED_FACT_ID_PREFIX}' THEN NULLIF(split_part(${alias}.id, ':', 2), '') END`,
    `CASE WHEN (${pointer}) IS NULL THEN 'open' ELSE 'closed' END`,
    `CASE WHEN left(${alias}.review_state, ${String(SUPERSEDED_PREFIX.length)}) = '${SUPERSEDED_PREFIX}' THEN 'live'
          WHEN left(${alias}.review_state, ${String(SUPERSEDED_CANDIDATE_PREFIX.length)}) = '${SUPERSEDED_CANDIDATE_PREFIX}' THEN 'candidate' END`,
    `CASE WHEN (${pointer}) IS NULL THEN NULL WHEN left(${pointer}, 6) = 'dream:' THEN 'dream'
          WHEN left(${pointer}, 5) = 'edit:' THEN 'edit' WHEN (${pointer}) = 'deleted' THEN 'deleted' ELSE 'entry' END`,
    `CASE WHEN (${pointer}) IS NULL OR (${pointer}) = 'deleted' THEN NULL WHEN left(${pointer}, 6) = 'dream:' THEN NULLIF(substr(${pointer}, 7), '')
          WHEN left(${pointer}, 5) = 'edit:' THEN NULLIF(substr(${pointer}, 6), '') ELSE NULLIF(${pointer}, '') END`,
  ]
}

const COLUMNS = ["entry_id", "lifecycle", "closed_from", "superseded_by_kind", "superseded_by_ref"] as const

/** The `SET` list of an `UPDATE facts AS <alias>` that writes the five columns from the row's own strings. */
export function factLifecycleSetSql(alias: string): string {
  const values = derivedSql(alias)
  return COLUMNS.map((column, index) => `${column} = ${values[index] ?? "NULL"}`).join(", ")
}

/** True when a row's columns differ from its derivation (never written, or an older engine changed the strings). */
export function factLifecycleStaleSql(alias: string): string {
  const values = derivedSql(alias)
  return `(${COLUMNS.map((column, index) => `${alias}.${column} IS DISTINCT FROM ${values[index] ?? "NULL"}`).join(" OR ")})`
}

/**
 * Writes the columns of the given facts from their strings, in the caller's transaction, right after it wrote `id` or
 * `review_state`. Rows already in step are not touched. Tagged so the statement-parity pins can set it aside.
 */
export async function syncFactLifecycle(tx: Queryable, tenant: string, factIds: readonly string[]): Promise<void> {
  if (factIds.length === 0) return
  await tx.query(
    `/* fact-lifecycle */ UPDATE facts AS f SET ${factLifecycleSetSql("f")}
      WHERE f.tenant = $1 AND f.id = ANY($2::text[]) AND ${factLifecycleStaleSql("f")}`,
    [tenant, [...new Set(factIds)].sort()],
  )
}

/** For the statement-parity pins: the statement `syncFactLifecycle` sends. */
export function isFactLifecycleSync(sql: string): boolean {
  return sql.trimStart().startsWith("/* fact-lifecycle */")
}
