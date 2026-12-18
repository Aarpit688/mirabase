/**
 * Core migration `change-event-writer` (`CHANGE_EVENT_WRITER_VERSION`): who wrote each change of the change feed, as
 * migration `version-writer` records it for each version.
 *
 * - `space_change_events.connection_id`: the connection the change came through (MCP OAuth grant, delegation grant or
 *   key), the same value `versions.connection_id` holds (`entries/version-writer.ts`).
 * - `space_change_events.key_id`: the key, shown to admins only.
 * - `space_change_events.writer_name`: the key's name, frozen when the event is written.
 *
 * The change feed fills them in the statement that appends the events (`change-feed/feed.ts`) when the transaction has
 * an actor that is the request's own principal; background jobs and a person signed in without a key leave them NULL.
 * Nothing is backfilled: events from before read as "writer not recorded". Readers see the name and a grant's
 * connection; a key's id only a tenant admin (`cloud-api/lineage.ts`, `seesWriters`).
 *
 * Backward compatible, so a rolling upgrade can run it: three nullable text columns without default or constraint. An
 * engine from before neither writes nor reads them, and its events read as "writer not recorded". The columns describe
 * an event; they never decide access. Retention and purge are unchanged: an event's row goes with its retention, and
 * the name is the key's, not user text from the content.
 *
 * Renumbering: as in `core-capture-size-columns.ts`.
 */
import { API_KEY_REVEAL_VERSION } from "./core-api-key-reveal.js"
import type { Transaction } from "../db/db-contract.js"
import { MigrationVerificationError, type Migration } from "./types.js"

export const CHANGE_EVENT_WRITER_VERSION = API_KEY_REVEAL_VERSION + 1

export const CHANGE_EVENT_WRITER_SQL = `
ALTER TABLE space_change_events ADD COLUMN connection_id TEXT;
ALTER TABLE space_change_events ADD COLUMN key_id TEXT;
ALTER TABLE space_change_events ADD COLUMN writer_name TEXT;
`

// Frozen by core-change-event-writer.test.ts.
export const CHANGE_EVENT_WRITER_CHECKSUM = "d48f1a9dfa5665f4d6d472f62ca6ab4dbf4b1b09b64964e084f62c51effe6593"

async function verifyChangeEventWriter(tx: Transaction): Promise<void> {
  const row = (await tx.query<{ readonly columns: number }>(`
    SELECT count(*)::int AS columns FROM information_schema.columns
      WHERE table_schema = current_schema() AND is_nullable = 'YES' AND data_type = 'text'
        AND table_name = 'space_change_events' AND column_name IN ('connection_id', 'key_id', 'writer_name')
  `)).rows[0]
  if (row?.columns !== 3) throw new MigrationVerificationError(CHANGE_EVENT_WRITER_VERSION, "change-event-writer")
}

export const CHANGE_EVENT_WRITER_MIGRATION: Migration = {
  version: CHANGE_EVENT_WRITER_VERSION,
  name: "change-event-writer",
  sql: CHANGE_EVENT_WRITER_SQL,
  checksum: CHANGE_EVENT_WRITER_CHECKSUM,
  verify: verifyChangeEventWriter,
  backwardCompatible: true,
}
