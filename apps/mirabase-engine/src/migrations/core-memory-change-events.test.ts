import { expect, test } from "vitest"

import { openDb } from "../db/db.js"
import { MEMORY_OPS } from "../change-feed/feed.js"
import { WEBHOOK_ALL_OPS } from "../webhooks/store.js"
import { backwardCompatibilityViolations } from "./backward-compatibility.js"
import {
  MEMORY_CHANGE_EVENTS_CHECKSUM, MEMORY_CHANGE_EVENTS_MIGRATION, MEMORY_CHANGE_EVENTS_SQL, MEMORY_CHANGE_EVENTS_VERSION,
} from "./core-memory-change-events.js"
import { CORE_MIGRATIONS } from "./open-registry.js"
import { migrationChecksum } from "./runner.js"

test("core/20 `memory-change-events` is frozen, registered in order and not backward compatible: it changes two checks and adds an index", () => {
  expect(MEMORY_CHANGE_EVENTS_VERSION).toBe(20)
  expect(migrationChecksum(MEMORY_CHANGE_EVENTS_SQL)).toBe(MEMORY_CHANGE_EVENTS_CHECKSUM)
  expect(CORE_MIGRATIONS[MEMORY_CHANGE_EVENTS_VERSION - 1]).toBe(MEMORY_CHANGE_EVENTS_MIGRATION)
  // A downtime upgrade: an engine from before would deliver memory events it does not know.
  expect(MEMORY_CHANGE_EVENTS_MIGRATION.backwardCompatible).toBeUndefined()
  expect(backwardCompatibilityViolations({ ...MEMORY_CHANGE_EVENTS_MIGRATION, backwardCompatible: true })).not.toEqual([])
  // The SQL names every op the code writes and every op a webhook may subscribe to; the cap is their number.
  for (const op of [...MEMORY_OPS, ...WEBHOOK_ALL_OPS]) expect(MEMORY_CHANGE_EVENTS_SQL).toContain(`'${op}'`)
  expect(MEMORY_CHANGE_EVENTS_SQL).toContain(`cardinality(ops) <= ${String(WEBHOOK_ALL_OPS.length)}`)
  expect(MEMORY_CHANGE_EVENTS_SQL).toContain("CREATE INDEX space_change_events_memory_ix ON space_change_events (tenant, entry_id)")
})

test("the change feed and webhooks accept the memory events and still refuse an unknown op", async () => {
  const db = await openDb()
  try {
    const definitions = (await db.query<{ readonly name: string; readonly definition: string }>(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE connamespace = current_schema()::regnamespace AND conname IN ('space_change_events_op_ck', 'webhooks_ops_ck')
        ORDER BY conname`,
    )).rows
    expect(definitions.map((row) => row.name)).toEqual(["space_change_events_op_ck", "webhooks_ops_ck"])
    for (const row of definitions) {
      for (const op of MEMORY_OPS) expect(row.definition, row.name).toContain(`'${op}'`)
      expect(row.definition, row.name).toContain("NOT VALID")
    }
    expect(definitions[1]?.definition).toContain("cardinality(ops) <= 12")
    // The memory events of an entry are found by an index (`eraseMemoryIdsOfChanges`): it holds memory events only, so
    // it stays empty while they have never been on.
    const index = (await db.query<{ readonly definition: string }>(
      `SELECT indexdef AS definition FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'space_change_events_memory_ix'`,
    )).rows[0]?.definition ?? ""
    expect(index).toContain("space_change_events USING btree (tenant, entry_id) WHERE (op = ANY (ARRAY[")
    for (const op of MEMORY_OPS) expect(index).toContain(`'${op}'::text`)
    expect(index).not.toContain("'create'")
  } finally {
    await db.close()
  }
}, 120_000)
