/**
 * Core migration `version-writer` (`VERSION_WRITER_VERSION`): who wrote each version, on what base, and why.
 *
 * - `versions.principal_id`, `versions.connection_id`, `versions.writer_name`: the principal, the connection (MCP
 *   OAuth grant, delegation grant or key) and the display name frozen at write time (`entries/version-writer.ts`).
 *   Several agents connected as one person share the principal; the connection and its name tell them apart.
 * - `versions.base_version_id`: the version the writer said it read (`If-Match`, or `base_version_id`). Recorded, not
 *   enforced; a base that is not the version the write replaced (`parent_version_ids[1]`) reads as `stale_base`.
 * - `tree_jobs.connection_id`: the connection of the request that started a job, so the versions the job writes name
 *   the same connection as the request's own writes (`cloud-api/tree-jobs/runner.ts`). NULL: the key, if any.
 *
 * A change message sent with the write goes into the existing `versions.message` with `message_by` NULL: the writer
 * columns say who wrote it, and `user` stays the Space owner's note added later. The message checks are unchanged.
 *
 * Writers fill the columns in the statement that inserts the version (`entries/entry-version.ts`). Nothing is
 * backfilled: versions from before keep NULL and read as "writer not recorded".
 *
 * Backward compatible, so a rolling upgrade can run it: five nullable text columns without default or constraint. An
 * engine from before neither writes nor reads them; versions it writes during the rollout read as "writer not
 * recorded", and the jobs it starts name their key as the connection. The columns describe a version, they never decide
 * access.
 *
 * Renumbering: as in `core-capture-size-columns.ts`.
 */
import { KNOWLEDGE_ONTOLOGY_VERSION } from "./core-knowledge-ontology.js"
import type { Transaction } from "../db/db-contract.js"
import { MigrationVerificationError, type Migration } from "./types.js"

export const VERSION_WRITER_VERSION = KNOWLEDGE_ONTOLOGY_VERSION + 1

export const VERSION_WRITER_SQL = `
ALTER TABLE versions ADD COLUMN principal_id TEXT;
ALTER TABLE versions ADD COLUMN connection_id TEXT;
ALTER TABLE versions ADD COLUMN writer_name TEXT;
ALTER TABLE versions ADD COLUMN base_version_id TEXT;
ALTER TABLE tree_jobs ADD COLUMN connection_id TEXT;
`

// Frozen by core-version-writer.test.ts.
export const VERSION_WRITER_CHECKSUM = "40cb741118d81db42960723ed94f5158e107daf2c632cd74ac1b20ef9d238930"

async function verifyVersionWriter(tx: Transaction): Promise<void> {
  const row = (await tx.query<{ readonly columns: number }>(`
    SELECT count(*)::int AS columns FROM information_schema.columns
      WHERE table_schema = current_schema() AND is_nullable = 'YES' AND data_type = 'text'
        AND ((table_name = 'versions' AND column_name IN ('principal_id', 'connection_id', 'writer_name', 'base_version_id'))
          OR (table_name = 'tree_jobs' AND column_name = 'connection_id'))
  `)).rows[0]
  if (row?.columns !== 5) throw new MigrationVerificationError(VERSION_WRITER_VERSION, "version-writer")
}

export const VERSION_WRITER_MIGRATION: Migration = {
  version: VERSION_WRITER_VERSION,
  name: "version-writer",
  sql: VERSION_WRITER_SQL,
  checksum: VERSION_WRITER_CHECKSUM,
  verify: verifyVersionWriter,
  backwardCompatible: true,
}
