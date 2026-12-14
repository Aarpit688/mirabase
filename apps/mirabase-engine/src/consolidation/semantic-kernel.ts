import { runAcrossAllTenants } from "@mirabase/database"

import { withEngineTenant, type Engine } from "../engine.js"
import type { MemoryFactInput, MemoryFactLifecycleStatus } from "../memory-model/facts.js"
import { dualWriteSemanticKernel } from "../memory/semantic-kernel.js"

export {
  claimContentHash, dualWriteSemanticKernel, semanticQuoteHash, stableClaimId, stableObservationId,
  SEMANTIC_KERNEL_ACTIVITY, typedClaimFields, type TypedClaimFields,
} from "../memory/semantic-kernel.js"

type BackfillFactRow = {
  readonly id: string
  readonly kind: string
  readonly statement: string
  readonly status: MemoryFactLifecycleStatus
  readonly valid_from: string | null
  readonly sources: readonly { readonly rawEventId?: string; readonly quote?: string }[] | null
  readonly created_at: string
}

export const BACKFILL_CURSOR_KEY_PREFIX = "semantic-kernel-backfill:"

type BackfillCursor = { readonly createdAt: string; readonly id: string }

async function loadBackfillCursor(engine: Engine): Promise<BackfillCursor | undefined> {
  const stored = await engine.db.query<{ readonly value: string }>(
    "SELECT value FROM meta WHERE key = $1",
    [`${BACKFILL_CURSOR_KEY_PREFIX}${engine.tenant}`],
  )
  const value = stored.rows[0]?.value
  if (value === undefined) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch (error) {
    // A corrupt cursor counts as absent: the backfill is idempotent, so scanning from the start is only slower.
    if (error instanceof SyntaxError) return undefined
    throw error
  }
  if (
    typeof parsed !== "object" || parsed === null
    || !("createdAt" in parsed) || typeof parsed.createdAt !== "string"
    || !("id" in parsed) || typeof parsed.id !== "string"
  ) return undefined

  // Validated with PostgreSQL's own input rules so that a bad date cannot abort the backfill in the later
  // `::timestamptz` cast. It is not converted to a JS `Date`: the microsecond precision of a valid cursor must be kept.
  // Database failures are still thrown to the caller.
  const valid = await engine.db.query<{ readonly valid: boolean }>(
    "SELECT pg_input_is_valid($1, 'timestamp with time zone') AS valid",
    [parsed.createdAt],
  )
  return valid.rows[0]?.valid ? { createdAt: parsed.createdAt, id: parsed.id } : undefined
}

async function saveBackfillCursor(engine: Engine, cursor: BackfillCursor): Promise<void> {
  await engine.db.query(
    "INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2",
    [`${BACKFILL_CURSOR_KEY_PREFIX}${engine.tenant}`, JSON.stringify(cursor)],
  )
}

// Backfill of a rebuildable projection: facts stored before the dual write existed and facts written directly have no
// Claims, and startup fills them in with a keyset cursor. The cursor is persisted in `meta`, so facts that can never
// yield a Claim are not scanned again at every restart; newer facts are covered by the dual write in `ingestFacts`, and
// only rows with a later `created_at` follow the cursor. Derivation is deterministic and idempotent, so a scan from the
// start after a corrupt cursor is harmless.
export async function backfillSemanticKernel(engine: Engine, batchSize = 64): Promise<number> {
  // The backfill runs tenant by tenant. The process engine's tenant (on a cloud worker the fallback `tenant_local`)
  // does not see the facts of real tenants. The tenants that have facts are listed across tenants first (a background
  // full scan, a legitimate use of `runAcrossAllTenants`), then each is filled in through its own view; the cursor is
  // keyed by tenant.
  const tenants = await runAcrossAllTenants("due-work-scan", () =>
    engine.db.query<{ readonly tenant: string }>(
      "SELECT DISTINCT tenant FROM facts WHERE status NOT IN ('deleted','superseded') ORDER BY tenant",
    ))
  let total = 0
  for (const { tenant } of tenants.rows) {
    total += await backfillSemanticKernelForTenant(withEngineTenant(engine, tenant), batchSize)
  }
  return total
}

async function backfillSemanticKernelForTenant(engine: Engine, batchSize: number): Promise<number> {
  let total = 0
  let cursor = await loadBackfillCursor(engine)
  for (;;) {
    const stale = await engine.db.query<BackfillFactRow>(
      // `created_at` must be read as text. The driver parses timestamptz into a JS `Date` with millisecond precision,
      // while PostgreSQL's `now()` has microseconds; a cursor that lost them would never exclude the last row in
      // `(created_at, id) > cursor`, and the batch loop would not end. `::text` keeps full precision and
      // `$2::timestamptz` parses it back unchanged.
      `SELECT id, kind, statement, status, valid_from, sources, created_at::text AS created_at
         FROM facts
        WHERE tenant = $1 AND status NOT IN ('deleted','superseded')
          AND NOT EXISTS (
            SELECT 1 FROM claims c
             WHERE c.tenant = $1 AND c.source_fact_id = facts.id AND c.recorded_to IS NULL
          )
          AND ($2::timestamptz IS NULL OR (created_at, id) > ($2::timestamptz, $3::text))
        ORDER BY created_at, id
        LIMIT $4`,
      [engine.tenant, cursor?.createdAt ?? null, cursor?.id ?? "", batchSize],
    )
    if (stale.rows.length === 0) return total
    const facts = stale.rows.map((row): MemoryFactInput => ({
      id: row.id,
      kind: row.kind,
      statement: row.statement,
      status: row.status,
      ...(row.valid_from === null ? {} : { validFrom: row.valid_from }),
      ...(row.sources === null ? {} : { sources: row.sources }),
    }))
    await engine.db.transaction((tx) => dualWriteSemanticKernel(tx, engine.tenant, facts))
    total += stale.rows.length
    const last = stale.rows[stale.rows.length - 1]
    if (last === undefined) return total
    cursor = { createdAt: last.created_at, id: last.id }
    await saveBackfillCursor(engine, cursor)
  }
}
