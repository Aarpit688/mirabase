import { expect, test } from "vitest"

import { bindDbToScope } from "@mirabase/database"
import { openDb } from "../db/db.js"
import { backwardCompatibilityViolations } from "./backward-compatibility.js"
import { CORE_MIGRATIONS } from "./open-registry.js"
import { migrationChecksum } from "./runner.js"
import {
  VERSION_WRITER_CHECKSUM, VERSION_WRITER_MIGRATION, VERSION_WRITER_SQL, VERSION_WRITER_VERSION,
} from "./core-version-writer.js"

test("core/17 `version-writer` is frozen, registered in order and backward compatible: it only adds nullable columns", () => {
  expect(VERSION_WRITER_VERSION).toBe(17)
  expect(migrationChecksum(VERSION_WRITER_SQL)).toBe(VERSION_WRITER_CHECKSUM)
  expect(CORE_MIGRATIONS[VERSION_WRITER_VERSION - 1]).toBe(VERSION_WRITER_MIGRATION)
  // An engine from before it never writes or reads the new columns, and the message check is unchanged, so it keeps
  // serving during a rolling upgrade (`migrate-rolling.js`) and after a rollback.
  expect(VERSION_WRITER_MIGRATION.backwardCompatible).toBe(true)
  expect(backwardCompatibilityViolations(VERSION_WRITER_MIGRATION)).toEqual([])
  // No data is written: versions from before keep NULL and read as "writer not recorded".
  expect(VERSION_WRITER_SQL).not.toMatch(/UPDATE|INSERT|DEFAULT|CONSTRAINT/iu)
})

test("the writer columns are nullable text, and a writer's message is stored with message_by NULL", async () => {
  const db = await openDb()
  try {
    const columns = await db.query<{ readonly table_name: string; readonly column_name: string; readonly data_type: string; readonly is_nullable: string }>(
      `SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND ((table_name = 'versions' AND column_name IN ('principal_id', 'connection_id', 'writer_name', 'base_version_id'))
            OR (table_name = 'tree_jobs' AND column_name = 'connection_id'))
        ORDER BY table_name, column_name`,
    )
    expect(columns.rows).toEqual([
      { table_name: "tree_jobs", column_name: "connection_id", data_type: "text", is_nullable: "YES" },
      ...["base_version_id", "connection_id", "principal_id", "writer_name"]
        .map((column_name) => ({ table_name: "versions", column_name, data_type: "text", is_nullable: "YES" })),
    ])

    const admin = bindDbToScope(db, { kind: "all", reason: "test-fixture" })
    await admin.exec(`
      INSERT INTO entries (id, tenant, source_type, input_hash, tier, write_intent, memory_confirmed)
        VALUES ('vw-entry', 'vw-tenant', 'account_memory', 'h', 'memory', 'confirm', TRUE);`)
    await admin.query("INSERT INTO versions (id, entry_id, status, message, writer_name) VALUES ('vw-v1', 'vw-entry', 'accepted', 'Fix it', 'Claude')")
    // The message check is the one from before: an engine from before reads `message_by` as `user` or `pi` only.
    await expect(admin.query("INSERT INTO versions (id, entry_id, status, message, message_by) VALUES ('vw-v2', 'vw-entry', 'accepted', 'x', 'agent')"))
      .rejects.toThrow(/versions_message_by_check/u)
    await expect(admin.query("INSERT INTO versions (id, entry_id, status, message) VALUES ('vw-v3', 'vw-entry', 'accepted', $1)", ["x".repeat(121)]))
      .rejects.toThrow(/versions_message_check/u)
  } finally {
    await db.close()
  }
}, 120_000)
