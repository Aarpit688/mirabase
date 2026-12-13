/**
 * Core migration `x6-lineage` (`X6_LINEAGE_VERSION`): the columns that tie the three lineage models together
 *.
 *
 * - `memory_provenance.document_hash`: the content hash of the document the byte range belongs to, equal to the
 *   `content_hash` of that document's lineage artifact (`artifacts(kind = 'document')`). Before it, a range named only
 *   the version, and a version can hold more than one document row over time (a parse retry writes a new one).
 * - `memory_provenance.observation_id`: the observation that holds the quote text (`observations`, keyed by tenant,
 *   entry and quote hash). Provenance kept only the hash; re-anchoring had to read the text from `facts.sources`.
 * - `memory_provenance.span_method`: how the range was found: `window` (inside the distillation window the quote came
 *   from), `first_match` (the first occurrence in the document, the only method before this migration) or `manual`.
 * - `memory_provenance.run_id`: the processing run that wrote the row. Written from phase B on, when distillation
 *   becomes a lineage operation; NULL until then.
 * - `processing_runs.processor_components`: the component versions of the run (parser, chunker and its parameters,
 *   tokenizer, locator, embedder contract), readable. `config_hash` is their hash
 *   (`processing/processor-registry.ts`).
 *
 * Backward compatible, so a rolling upgrade can run it: five nullable columns without default or constraint, nothing
 * else. None of them narrows anything: an older engine never reads them and writes NULL, which every reader of the new
 * code treats as "unknown" and falls back to what it did before (the latest document of the version, the quote from
 * `facts.sources`, a legacy run with unknown versions). `protect_processing_run()` compares a fixed list of columns
 * that does not include the new one, so a running row's components can be written once, at insert, by either engine.
 * No CHECK on `span_method`: adding one is phase B (a downtime migration), together with `distill` in the operations.
 *
 * The number: versions of a track are consecutive, so a branch that merges first takes the lower number. Here that is
 * `X6_LINEAGE_VERSION`, the pins in `core-baseline.test.ts`, `ledger-adoption.test.ts` (the mirror row is the next
 * legacy number) and `core-x6-lineage.test.ts`, the order in `open-registry.ts` and
 * `testing/rollback-track-migrations.ts`, and the changelog entry. The checksum covers the SQL alone and does not
 * change.
 */
import type { Transaction } from "../db/db-contract.js"
import { STORAGE_USAGE_DRIFT_VERSION } from "./core-storage-usage-drift.js"
import { MigrationVerificationError, type Migration } from "./types.js"

export const X6_LINEAGE_VERSION = STORAGE_USAGE_DRIFT_VERSION + 1

export const X6_LINEAGE_SQL = `
ALTER TABLE memory_provenance ADD COLUMN document_hash TEXT;
ALTER TABLE memory_provenance ADD COLUMN observation_id TEXT;
ALTER TABLE memory_provenance ADD COLUMN span_method TEXT;
ALTER TABLE memory_provenance ADD COLUMN run_id TEXT;
ALTER TABLE processing_runs ADD COLUMN processor_components JSONB;
`

/**
 * Undoes this migration's schema changes, for the test drills that take a database back to the moment of the ledger
 * split (`testing/rollback-track-migrations.ts`). Never run against a database that serves.
 */
export const X6_LINEAGE_ROLLBACK_SQL = `
ALTER TABLE IF EXISTS processing_runs DROP COLUMN IF EXISTS processor_components;
ALTER TABLE IF EXISTS memory_provenance DROP COLUMN IF EXISTS run_id;
ALTER TABLE IF EXISTS memory_provenance DROP COLUMN IF EXISTS span_method;
ALTER TABLE IF EXISTS memory_provenance DROP COLUMN IF EXISTS observation_id;
ALTER TABLE IF EXISTS memory_provenance DROP COLUMN IF EXISTS document_hash;
`

// Frozen by core-x6-lineage.test.ts.
export const X6_LINEAGE_CHECKSUM = "a7c18b08f87890291f170025a60665ecb4818e3e9a506fd63cf00a16ae8e94f4"

const COLUMNS: readonly (readonly [string, string])[] = [
  ["memory_provenance", "document_hash"],
  ["memory_provenance", "observation_id"],
  ["memory_provenance", "span_method"],
  ["memory_provenance", "run_id"],
  ["processing_runs", "processor_components"],
]

async function verifyX6Lineage(tx: Transaction): Promise<void> {
  const row = (await tx.query<{ readonly present: number }>(`
    SELECT count(*)::int AS present FROM information_schema.columns
     WHERE table_schema = current_schema() AND is_nullable = 'YES'
       AND (table_name, column_name) IN (SELECT * FROM unnest($1::text[], $2::text[]))
  `, [COLUMNS.map(([table]) => table), COLUMNS.map(([, column]) => column)])).rows[0]
  if (row?.present !== COLUMNS.length) throw new MigrationVerificationError(X6_LINEAGE_VERSION, "x6-lineage")
}

export const X6_LINEAGE_MIGRATION: Migration = {
  version: X6_LINEAGE_VERSION,
  name: "x6-lineage",
  sql: X6_LINEAGE_SQL,
  checksum: X6_LINEAGE_CHECKSUM,
  verify: verifyX6Lineage,
  backwardCompatible: true,
}
