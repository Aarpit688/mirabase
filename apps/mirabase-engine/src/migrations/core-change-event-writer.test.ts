import { expect, test } from "vitest"

import { openDb } from "../db/db.js"
import { backwardCompatibilityViolations } from "./backward-compatibility.js"
import {
  CHANGE_EVENT_WRITER_CHECKSUM, CHANGE_EVENT_WRITER_MIGRATION, CHANGE_EVENT_WRITER_SQL, CHANGE_EVENT_WRITER_VERSION,
} from "./core-change-event-writer.js"
import { CORE_MIGRATIONS } from "./open-registry.js"
import { migrationChecksum } from "./runner.js"

test("core/19 `change-event-writer` is frozen, registered in order and backward compatible: it only adds nullable columns", () => {
  expect(CHANGE_EVENT_WRITER_VERSION).toBe(19)
  expect(migrationChecksum(CHANGE_EVENT_WRITER_SQL)).toBe(CHANGE_EVENT_WRITER_CHECKSUM)
  expect(CORE_MIGRATIONS[CHANGE_EVENT_WRITER_VERSION - 1]).toBe(CHANGE_EVENT_WRITER_MIGRATION)
  // An engine from before never writes or reads the new columns, so it keeps serving during a rolling upgrade
  // (`migrate-rolling.js`) and after a rollback.
  expect(CHANGE_EVENT_WRITER_MIGRATION.backwardCompatible).toBe(true)
  expect(backwardCompatibilityViolations(CHANGE_EVENT_WRITER_MIGRATION)).toEqual([])
  // No data is written: events from before keep NULL and read as "writer not recorded".
  expect(CHANGE_EVENT_WRITER_SQL).not.toMatch(/UPDATE|INSERT|DEFAULT|CONSTRAINT/iu)
})

test("the writer columns of the change feed are nullable text", async () => {
  const db = await openDb()
  try {
    const columns = await db.query<{ readonly column_name: string; readonly data_type: string; readonly is_nullable: string }>(
      `SELECT column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'space_change_events'
          AND column_name IN ('connection_id', 'key_id', 'writer_name')
        ORDER BY column_name`,
    )
    expect(columns.rows).toEqual(["connection_id", "key_id", "writer_name"]
      .map((column_name) => ({ column_name, data_type: "text", is_nullable: "YES" })))
  } finally {
    await db.close()
  }
}, 120_000)
