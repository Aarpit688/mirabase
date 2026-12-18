import { entrySpacePredicate, type EntrySpaceFilter } from "../entries/entry-space-filter.js"

import type { Queryable } from "@mirabase/database"

import { recordMemoryEvent, recordsMemoryEvents, type MemoryOp } from "../change-feed/feed.js"
import { CANDIDATE_REVIEW_STATE, DISTILLED_FACT_ID_PREFIX, entryIdOfDistilledFact } from "../memory-model/distilled-facts.js"
import { syncFactLifecycle } from "../memory-model/fact-lifecycle.js"
import type { Engine } from "../engine.js"
import { EngineError } from "../engine-error.js"
import { dualWriteSemanticKernel } from "./semantic-kernel.js"
import { ACCOUNT_MEMORY_SOURCE_TYPE } from "../entries/source-types.js"
import { normalizeMemoryText } from "../memory-store/fingerprint.js"
import { retireProvenance, syncFactProvenance, WITHDRAWN_CANDIDATE_STATUS, withdrawnAtUserRequestSql, type ProvenanceAnchor } from "./provenance.js"
import { recordFactTransitions, recordsMemoryTransitions } from "./transitions.js"

import {
  MEMORY_FACT_LIFECYCLE_STATUSES, MemoryFactLifecycleStatusSchema, MemoryFactValidFromSchema,
  type MemoryFactInput, type MemoryFactCandidate, type EvoTask,
} from "../memory-model/facts.js"

const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000

export type IngestFactsOptions = {
  /**
   * `manual`: the caller sets the provenance rows itself (a trash keeps the rows of the facts it tombstones). By default
   * facts in effect get their rows from `sources` and tombstoned facts have their rows retired (`memory/provenance.ts`).
   */
  readonly provenance?: "manual"
  /** Recorded on the rows of the facts this call tombstones; `tombstoned` when the caller gives no reason. */
  readonly retireReason?: string
  /**
   * Lets this call bring back facts withdrawn at the user's request. Only the undo of the forget itself passes it
   * (`restoreWithdrawnFacts` in `cloud-api/forget-requests.ts`, used by `POST /v2/forget-requests/{id}/undo` and by
   * restoring a forgotten memory); `facts-write-entrance.test.ts` fails when anything else does. Every other write is
   * held by the gate below.
   */
  readonly releaseWithdrawn?: true
  /**
   * Where the quotes were seen when they were distilled (`ProvenanceAnchor`): a quote is then located inside that
   * window instead of at its first occurrence. Only a distillation of the entry's current version passes it.
   */
  readonly anchors?: readonly ProvenanceAnchor[]
}

/** A pending candidate is stored as `deleted` but is a current result of its entry (`liveFactSql`). */
function tombstoned(fact: MemoryFactInput): boolean {
  return fact.status === "deleted" && fact.reviewState !== CANDIDATE_REVIEW_STATE
}

/** Marks the statement so statement-pinning tests can recognise it; the text after it is the query. */
export const WITHDRAWN_GATE_MARK = "/* fact-withdrawn-gate */"

/**
 * The forgetting gate of the write entrance. A fact withdrawn at the user's request (a forget through
 * the API, or a request to forget that covers it: `withdrawnAtUserRequestSql`) must not come back through any write.
 * Callers used to remember this one by one (`keepWithdrawnAtUserRequest` after a governance undo, the three filters of
 * a distillation); a write path that forgot was a regression. Now `ingestFacts` holds it for every caller.
 *
 * Returns, among the facts this call would put back on record (in effect, or a pending candidate), those whose row is
 * withdrawn and that restate the same sentence (compared as `normalizeMemoryText` does), with the status each is
 * withdrawn with: the status it was written with, or `candidate`. A different sentence under the id of a withdrawn
 * row is not a return of what was forgotten: distillation reuses ids (`withdrawnFactIds` in
 * `consolidation/entry-distillation.ts` explains why such an id is written like any other), and that stays as it was.
 */
async function withdrawnRestatements(
  db: Queryable,
  tenant: string,
  facts: readonly MemoryFactInput[],
): Promise<ReadonlyMap<string, string>> {
  const returning = facts.filter((fact) => !tombstoned(fact))
  if (returning.length === 0) return new Map()
  const rows = await db.query<{ readonly id: string; readonly statement: string }>(
    `${WITHDRAWN_GATE_MARK} SELECT f.id, f.statement FROM facts f
      WHERE f.tenant = $1 AND f.id = ANY($2::text[]) AND ${withdrawnAtUserRequestSql("f")}`,
    [tenant, [...new Set(returning.map((fact) => fact.id))]],
  )
  if (rows.rows.length === 0) return new Map()
  const stored = new Map(rows.rows.map((row) => [row.id, normalizeMemoryText(row.statement)]))
  const held = new Map<string, string>()
  for (const fact of returning) {
    if (stored.get(fact.id) !== normalizeMemoryText(fact.statement)) continue
    held.set(fact.id, fact.status === "deleted" ? WITHDRAWN_CANDIDATE_STATUS : fact.status ?? "active")
  }
  return held
}

/**
 * Keeps the held facts withdrawn, with the effect `keepWithdrawnAtUserRequest` has after a write: a fact in effect is
 * stored `deleted` with its review state, and every provenance row of a held fact that is not retired (the rows the
 * write just synced, which had been retired) is retired at the user's request with the status to give back on undo.
 */
async function keepHeldWithdrawn(db: Queryable, tenant: string, held: ReadonlyMap<string, string>): Promise<void> {
  if (held.size === 0) return
  await db.query(
    `UPDATE memory_provenance p
        SET state = 'retired', reason = 'user_request', state_changed_at = now(), memory_status = prior.status
       FROM unnest($2::text[], $3::text[]) AS prior (id, status)
      WHERE p.tenant = $1 AND p.memory_kind = 'fact' AND p.memory_id = prior.id AND p.state <> 'retired'`,
    [tenant, [...held.keys()], [...held.values()]],
  )
}

type StoredFact = { readonly id: string; readonly statement: string; readonly status: string; readonly review_state: string | null }

/**
 * Before facts are written, when the transaction records memory events (`change-feed/feed.ts`): the distilled facts of
 * the batch as they are stored now. Sends no statement otherwise, so the statements of this writer stay as they were
 * with the switch off.
 */
async function storedFacts(tx: Queryable, tenant: string, facts: readonly MemoryFactInput[]): Promise<ReadonlyMap<string, StoredFact> | undefined> {
  if (!recordsMemoryEvents(tx)) return undefined
  const ids = [...new Set(facts.map((fact) => fact.id).filter((id) => id.startsWith(DISTILLED_FACT_ID_PREFIX)))]
  if (ids.length === 0) return new Map()
  const rows = await tx.query<StoredFact>(
    "SELECT id, statement, status, review_state FROM facts WHERE tenant = $1 AND id = ANY($2::text[])", [tenant, ids],
  )
  return new Map(rows.rows.map((row) => [row.id, row]))
}

/**
 * The memory event of one write of a fact: a new fact in effect or a candidate is created; a candidate put in effect as
 * confirmed is confirmed; any other change of wording, status or review state is an update. Rewriting a fact as it is
 * records nothing. A forget is recorded where it happens (`recordForgotten`), and outranks this update.
 */
function memoryEventOf(before: StoredFact | undefined, fact: MemoryFactInput): MemoryOp | undefined {
  const status = fact.status ?? "active"
  const reviewState = fact.reviewState ?? null
  const candidate = status === "deleted" && reviewState === CANDIDATE_REVIEW_STATE
  if (before === undefined) return status !== "deleted" || candidate ? "memory_created" : undefined
  if (before.statement === fact.statement && before.status === status && before.review_state === reviewState) return undefined
  const wasCandidate = before.status === "deleted" && before.review_state === CANDIDATE_REVIEW_STATE
  if (wasCandidate && status !== "deleted" && reviewState === "confirmed") return "memory_confirmed"
  // A tombstone written again as a tombstone with another reason is not news to a reader of memories.
  if (before.status === "deleted" && !wasCandidate && status === "deleted" && !candidate) return undefined
  return "memory_updated"
}

function recordFactEvents(tx: Queryable, stored: ReadonlyMap<string, StoredFact> | undefined, written: readonly MemoryFactInput[]): void {
  if (stored === undefined) return
  // The write keeps the last of a duplicate id, and so does the event.
  for (const fact of new Map(written.map((item) => [item.id, item])).values()) {
    const entryId = entryIdOfDistilledFact(fact.id)
    if (entryId === undefined) continue
    const op = memoryEventOf(stored.get(fact.id), fact)
    if (op !== undefined) recordMemoryEvent(tx, { entryId, memoryId: fact.id, op, memoryKind: fact.kind ?? "summary" })
  }
}

export async function ingestFacts(
  engine: Engine,
  facts: readonly MemoryFactCandidate[],
  options: IngestFactsOptions = {},
): Promise<number> {
  for (const [index, fact] of facts.entries()) {
    const status = fact?.status
    if (status != null && !MemoryFactLifecycleStatusSchema.safeParse(status).success) {
      throw new EngineError(
        "validation_error",
        422,
        `fact status must be one of: ${MEMORY_FACT_LIFECYCLE_STATUSES.join(", ")}`,
        `memoryFacts.${index}.status`,
      )
    }
    const validFrom = fact?.validFrom
    if (validFrom != null && !MemoryFactValidFromSchema.safeParse(validFrom).success) {
      throw new EngineError(
        "validation_error",
        422,
        "fact validFrom must be a complete ISO datetime with Z or an explicit UTC offset",
        `memoryFacts.${index}.validFrom`,
      )
    }
  }
  // The type guard checks only `id` and `statement`; a missing `kind` falls back to "summary" when stored. Do not
  // tighten it: existing callers depend on it.
  //
  // Sorted by id so every batch takes row locks in the same order. Two overlapping batches in opposite order would
  // deadlock and one would be rolled back. The sort is stable, so the last duplicate id in a batch still wins.
  const valid = facts
    .filter((fact): fact is MemoryFactInput => typeof fact?.id === "string" && typeof fact?.statement === "string")
    .sort((left, right) => left.id.localeCompare(right.id))
  if (valid.length === 0) return 0

  await engine.db.transaction(async (tx) => {
    const held = options.releaseWithdrawn === true ? new Map<string, string>() : await withdrawnRestatements(tx, engine.tenant, valid)
    // A held fact in effect is written as `deleted`; a held candidate is already stored `deleted`.
    const written = held.size === 0
      ? valid
      : valid.map((fact): MemoryFactInput => held.has(fact.id) && fact.status !== "deleted" ? { ...fact, status: "deleted" } : fact)
    // What each existing fact was before this write, for reads at a moment (`memory/transitions.ts`).
    if (recordsMemoryTransitions(engine)) await recordFactTransitions(tx, engine.tenant, written)
    // And for memory events (`change-feed/feed.ts`), when they are on.
    const stored = await storedFacts(tx, engine.tenant, written)
    for (const fact of written) {
      await tx.query(
        `INSERT INTO facts (id, tenant, kind, statement, status, review_state, valid_from, sources)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE
           SET tenant = $2, kind = $3, statement = $4, status = $5,
               review_state = $6, valid_from = $7, sources = $8`,
        [
          fact.id,
          engine.tenant,
          fact.kind ?? "summary",
          fact.statement,
          fact.status ?? "active",
          fact.reviewState ?? null,
          fact.validFrom ?? null,
          JSON.stringify(fact.sources ?? []),
        ],
      )
    }
    // The owner and lifecycle columns follow `id` and `review_state` in the same transaction.
    await syncFactLifecycle(tx, engine.tenant, valid.map((fact) => fact.id))
    // Claims and observations commit in the same transaction as the fact projection that shares their identity. The
    // fact upsert above runs first so the foreign-key targets exist.
    await dualWriteSemanticKernel(tx, engine.tenant, written)
    if (options.provenance !== "manual") {
      // Decided on what the caller asked for: a held fact gets its rows synced like any restated fact, then retired
      // again at the user's request below, which is what a governance undo did by hand before the gate.
      await syncFactProvenance(tx, engine.tenant, valid.filter((fact) => !tombstoned(fact)).map((fact) => fact.id), options.anchors)
      await retireProvenance(tx, engine.tenant, {
        memoryIds: valid.filter(tombstoned).map((fact) => fact.id),
        reason: options.retireReason ?? "tombstoned",
      })
    }
    await keepHeldWithdrawn(tx, engine.tenant, held)
    recordFactEvents(tx, stored, written)
  })
  return valid.length
}

type FactRow = {
  readonly id: string
  readonly kind: string
  readonly statement: string
  readonly valid_from: string | null
  readonly created_at: string
  readonly sources: { rawEventId?: string }[] | null
  readonly state: string | null
  readonly state_updated_at: string | null
}

export async function listTasks(engine: Engine, space?: EntrySpaceFilter): Promise<EvoTask[]> {
  const params: unknown[] = [engine.tenant]
  const scoped = space === undefined
    ? ""
    : `AND EXISTS (
          SELECT 1
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(f.sources) = 'array' THEN f.sources ELSE '[]'::jsonb END
            ) scoped_source
            JOIN entries scoped_entry
              ON scoped_entry.id = scoped_source->>'rawEventId' AND scoped_entry.tenant = f.tenant
           WHERE scoped_entry.deleted = FALSE
             AND ${entrySpacePredicate(
               "scoped_entry",
               `$${params.push(space.collectionIds)}`,
               `$${params.push(space.includesDefault)}`,
             )}
        )
        AND NOT EXISTS (
          SELECT 1
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(f.sources) = 'array' THEN f.sources ELSE '[]'::jsonb END
            ) outside_source
            LEFT JOIN entries outside_entry
              ON outside_entry.id = outside_source->>'rawEventId' AND outside_entry.tenant = f.tenant
           WHERE outside_entry.id IS NULL OR outside_entry.deleted = TRUE
              OR NOT ${entrySpacePredicate("outside_entry", "$2", "$3")}
        )`
  const result = await engine.db.query<FactRow>(
    `SELECT f.id, f.kind, f.statement, f.valid_from, f.created_at, f.sources,
            ts.state, ts.updated_at AS state_updated_at
      FROM facts f
       LEFT JOIN task_states ts ON ts.fact_id = f.id
      WHERE f.tenant = $1 AND f.kind IN ('task', 'commitment') AND f.status <> 'deleted'
        AND NOT EXISTS (SELECT 1 FROM account_memory_items private_memory
          WHERE private_memory.tenant = f.tenant AND private_memory.fact_id = f.id)
        AND NOT EXISTS (
          SELECT 1
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(f.sources) = 'array' THEN f.sources ELSE '[]'::jsonb END
            ) source
            JOIN entries entry
              ON entry.id = source->>'rawEventId' AND entry.tenant = f.tenant
           WHERE entry.deleted = TRUE
        ) ${scoped}
      ORDER BY f.created_at DESC`,
    params,
  )
  const now = Date.now()
  return result.rows.map((row) => {
    const state = row.state ?? "open"
    const createdAt = new Date(row.valid_from ?? row.created_at).toISOString()
    const stale = state === "open" && now - new Date(createdAt).getTime() > STALE_AFTER_MS
    return {
      id: row.id,
      kind: row.kind,
      statement: row.statement,
      state,
      createdAt,
      stale,
      sourceRawEventIds: (row.sources ?? []).map((s) => s.rawEventId).filter((x): x is string => typeof x === "string"),
    }
  })
}

export async function setTaskState(engine: Engine, factId: string, state: string): Promise<void> {
  await engine.db.query(
    `INSERT INTO task_states (fact_id, tenant, state, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (fact_id) DO UPDATE SET state = $3, updated_at = now()`,
    [factId, engine.tenant, state],
  )
}

export async function setTaskStateForSpace(
  engine: Engine,
  factId: string,
  state: string,
  space: EntrySpaceFilter,
): Promise<boolean> {
  const result = await engine.db.query<{ readonly fact_id: string }>(
    `INSERT INTO task_states (fact_id, tenant, state, updated_at)
     SELECT f.id, f.tenant, $3, now()
       FROM facts f
      WHERE f.id = $1 AND f.tenant = $2
        AND f.kind IN ('task', 'commitment') AND f.status <> 'deleted'
        AND NOT EXISTS (SELECT 1 FROM account_memory_items private_memory
          WHERE private_memory.tenant = f.tenant AND private_memory.fact_id = f.id)
        AND EXISTS (
          SELECT 1
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(f.sources) = 'array' THEN f.sources ELSE '[]'::jsonb END
            ) source
            JOIN entries entry
              ON entry.id = source->>'rawEventId' AND entry.tenant = f.tenant
           WHERE entry.deleted = FALSE
             AND ${entrySpacePredicate("entry", "$4", "$5")}
        )
        AND NOT EXISTS (
          SELECT 1
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(f.sources) = 'array' THEN f.sources ELSE '[]'::jsonb END
            ) source
            LEFT JOIN entries entry
              ON entry.id = source->>'rawEventId' AND entry.tenant = f.tenant
           WHERE entry.id IS NULL OR entry.deleted = TRUE
              OR NOT ${entrySpacePredicate("entry", "$4", "$5")}
        )
     ON CONFLICT (fact_id) DO UPDATE SET state = $3, updated_at = now()
     RETURNING fact_id`,
    [factId, engine.tenant, state, space.collectionIds, space.includesDefault],
  )
  return result.rows.length === 1
}

export async function memoryOverview(engine: Engine, space?: EntrySpaceFilter): Promise<Record<string, unknown>> {
  const params: unknown[] = [engine.tenant]
  const scopedFact = space === undefined
    ? ""
    : `AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(f.sources) = 'array' THEN f.sources ELSE '[]'::jsonb END
          ) scoped_source
          JOIN entries scoped_entry
            ON scoped_entry.id = scoped_source->>'rawEventId' AND scoped_entry.tenant = f.tenant
         WHERE scoped_entry.deleted = FALSE
           AND ${entrySpacePredicate(
             "scoped_entry",
             `$${params.push(space.collectionIds)}`,
             `$${params.push(space.includesDefault)}`,
           )}
       )
       AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(f.sources) = 'array' THEN f.sources ELSE '[]'::jsonb END
          ) outside_source
          LEFT JOIN entries outside_entry
            ON outside_entry.id = outside_source->>'rawEventId' AND outside_entry.tenant = f.tenant
         WHERE outside_entry.id IS NULL OR outside_entry.deleted = TRUE
            OR NOT ${entrySpacePredicate("outside_entry", "$2", "$3")}
       )`
  const facts = await engine.db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
       FROM facts f
      WHERE f.tenant = $1 AND f.status <> 'deleted'
        AND NOT EXISTS (SELECT 1 FROM account_memory_items private_memory
          WHERE private_memory.tenant = f.tenant AND private_memory.fact_id = f.id)
        AND NOT EXISTS (
          SELECT 1
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(f.sources) = 'array' THEN f.sources ELSE '[]'::jsonb END
            ) source
            JOIN entries entry
              ON entry.id = source->>'rawEventId' AND entry.tenant = f.tenant
           WHERE entry.deleted = TRUE
        ) ${scopedFact}`,
    params,
  )
  const entryScope = space === undefined
    ? ""
    : `AND ${entrySpacePredicate("entries", "$2", "$3")}`
  const entries = await engine.db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM entries WHERE tenant = $1 AND deleted = FALSE
      AND source_type <> '${ACCOUNT_MEMORY_SOURCE_TYPE}' ${entryScope}`,
    params,
  )
  return {
    facts: [],
    entities: [],
    relationships: [],
    duplicateGroups: [],
    rawEventCount: Number.parseInt(entries.rows[0]?.count ?? "0", 10),
    pendingReviewCount: 0,
    processedRawEventIds: [],
    factCount: Number.parseInt(facts.rows[0]?.count ?? "0", 10),
  }
}
