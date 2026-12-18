/**
 * Core migration `memory-change-events` (`MEMORY_CHANGE_EVENTS_VERSION`): the change feed and webhooks learn the four
 * memory events (`change-feed/feed.ts`, `MEMORY_OPS`), written only with `MIRABASE_DEVELOPER_MEMORY_EVENTS=on`.
 *
 * - `space_change_events_op_ck` accepts `memory_created`, `memory_updated`, `memory_confirmed` and `memory_forgotten`.
 *   Their facts (the memory's id and kind, never its text) go in the existing `detail` column, as for processing events.
 * - `webhooks_ops_ck` accepts them in a subscription, so `ops` holds at most twelve values.
 * - `space_change_events_memory_ix`: the memory events of an entry, for `eraseMemoryIdsOfChanges`, which takes a
 *   memory's id off its events when it is erased or forgotten, whether or not memory events are on. The entry index
 *   (`path IS NOT NULL`) cannot serve it, and the primary key only by reading every event of the tenant. Partial on the
 *   memory events, so it stays empty while they have never been on and the statement is a probe of an empty index.
 *
 * Both checks are dropped and added again, `NOT VALID` as in the baseline: every row already satisfies the narrower
 * check, so nothing is scanned, and new rows are checked. The index is built in the downtime window: it reads the
 * table once.
 *
 * Not backward compatible: it changes two CHECK constraints. An engine from before reads the feed by its own list of
 * operations and would send a memory event it does not know to a webhook subscribed to it, and a subscription with
 * memory events cannot be written back by it. Requires a downtime upgrade.
 *
 * No rolling split was found: the new values are needed in `op` itself (readers and `webhooks.ops` select by it), and a
 * CHECK change, even one that only widens, is outside what `backward-compatibility.ts` lets a migration declare. A
 * rolling path would need that allowlist to accept a widened `op = ANY (ARRAY[...])` (old rows and old writers stay
 * valid; nothing new is written while `MIRABASE_DEVELOPER_MEMORY_EVENTS` is off). It ships as a downtime migration
 * instead: the release that carries it (0.11.5) is a stop-the-world upgrade, as its changelog and
 * `docs/self-hosting.md` ("Upgrading") say.
 *
 * Renumbering: as in `core-capture-size-columns.ts`.
 */
import { CHANGE_EVENT_WRITER_VERSION } from "./core-change-event-writer.js"
import type { Transaction } from "../db/db-contract.js"
import { MigrationVerificationError, type Migration } from "./types.js"

export const MEMORY_CHANGE_EVENTS_VERSION = CHANGE_EVENT_WRITER_VERSION + 1

export const MEMORY_CHANGE_EVENTS_SQL = `
ALTER TABLE space_change_events DROP CONSTRAINT space_change_events_op_ck;
ALTER TABLE space_change_events ADD CONSTRAINT space_change_events_op_ck CHECK (op = ANY (ARRAY[
  'create', 'update', 'move', 'delete', 'restore', 'searchable', 'processed', 'processing_failed',
  'memory_created', 'memory_updated', 'memory_confirmed', 'memory_forgotten'])) NOT VALID;
ALTER TABLE webhooks DROP CONSTRAINT webhooks_ops_ck;
ALTER TABLE webhooks ADD CONSTRAINT webhooks_ops_ck CHECK (cardinality(ops) >= 1 AND cardinality(ops) <= 12 AND ops <@ ARRAY[
  'create', 'update', 'move', 'delete', 'restore', 'searchable', 'processed', 'processing_failed',
  'memory_created', 'memory_updated', 'memory_confirmed', 'memory_forgotten']) NOT VALID;
CREATE INDEX space_change_events_memory_ix ON space_change_events (tenant, entry_id)
  WHERE op IN ('memory_created', 'memory_updated', 'memory_confirmed', 'memory_forgotten');
`

// Frozen by core-memory-change-events.test.ts.
export const MEMORY_CHANGE_EVENTS_CHECKSUM = "55bc51bc2892266d528aa158fdf4dda947976d587b23edc4386d71fe89170757"

async function verifyMemoryChangeEvents(tx: Transaction): Promise<void> {
  const rows = (await tx.query<{ readonly name: string; readonly definition: string }>(
    `SELECT conname AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE connamespace = current_schema()::regnamespace AND conname IN ('space_change_events_op_ck', 'webhooks_ops_ck')`,
  )).rows
  const index = (await tx.query<{ readonly definition: string }>(
    "SELECT indexdef AS definition FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'space_change_events_memory_ix'",
  )).rows[0]?.definition ?? ""
  const ok = rows.length === 2 && rows.every((row) => row.definition.includes("'memory_forgotten'")) && index.includes("'memory_forgotten'")
  if (!ok) throw new MigrationVerificationError(MEMORY_CHANGE_EVENTS_VERSION, "memory-change-events")
}

export const MEMORY_CHANGE_EVENTS_MIGRATION: Migration = {
  version: MEMORY_CHANGE_EVENTS_VERSION,
  name: "memory-change-events",
  sql: MEMORY_CHANGE_EVENTS_SQL,
  checksum: MEMORY_CHANGE_EVENTS_CHECKSUM,
  verify: verifyMemoryChangeEvents,
}
