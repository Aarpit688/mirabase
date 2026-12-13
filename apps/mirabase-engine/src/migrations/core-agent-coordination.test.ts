import { expect, test } from "vitest"

import { openDb } from "../db/db.js"
import { backwardCompatibilityViolations } from "./backward-compatibility.js"
import {
  AGENT_COORDINATION_CHECKSUM,
  AGENT_COORDINATION_MIGRATION,
  AGENT_COORDINATION_SQL,
  AGENT_COORDINATION_VERSION,
} from "./core-agent-coordination.js"
import { MEMORY_TRANSITIONS_VERSION } from "./core-memory-transitions.js"
import { CORE_MIGRATIONS } from "./open-registry.js"
import { migrationChecksum } from "./runner.js"

test("agent coordination (core/15) follows memory-transitions, frozen and declared compatible with an older engine", () => {
  expect(AGENT_COORDINATION_VERSION).toBe(MEMORY_TRANSITIONS_VERSION + 1)
  expect(migrationChecksum(AGENT_COORDINATION_SQL)).toBe(AGENT_COORDINATION_CHECKSUM)
  expect(CORE_MIGRATIONS[AGENT_COORDINATION_VERSION - 1]).toBe(AGENT_COORDINATION_MIGRATION)
  expect(AGENT_COORDINATION_MIGRATION.backwardCompatible).toBe(true)
  expect(backwardCompatibilityViolations(AGENT_COORDINATION_MIGRATION)).toEqual([])
  // No default and no check: an older engine that never writes these columns leaves them NULL, which every reader treats as unset.
  expect(AGENT_COORDINATION_SQL).not.toMatch(/DEFAULT|CHECK|TRIGGER/iu)
  // The index is built concurrently on a live database.
  expect(AGENT_COORDINATION_MIGRATION.steps?.map((step) => step.kind)).toEqual(["transaction", "index", "index"])
})

test("the three columns exist and are nullable on a migrated database", async () => {
  const db = await openDb()
  try {
    const columns = await db.query<{ readonly table_name: string; readonly column_name: string; readonly data_type: string; readonly is_nullable: string }>(
      `SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND (table_name, column_name) IN (('principals', 'display_name'), ('collections', 'require_if_match_for_agents'), ('space_change_events', 'session_id'))
        ORDER BY table_name`,
    )
    expect(columns.rows).toEqual([
      { table_name: "collections", column_name: "require_if_match_for_agents", data_type: "boolean", is_nullable: "YES" },
      { table_name: "principals", column_name: "display_name", data_type: "text", is_nullable: "YES" },
      { table_name: "space_change_events", column_name: "session_id", data_type: "text", is_nullable: "YES" },
    ])
    // Only rows of 412 and 428 answers enter the conflict indexes.
    const indexes = await db.query<{ readonly definition: string }>(
      `SELECT pg_get_indexdef(indexrelid) AS definition FROM pg_index
        WHERE indexrelid IN ('api_request_logs_412_ix'::regclass, 'api_request_logs_428_ix'::regclass) ORDER BY 1`,
    )
    expect(indexes.rows.map((row) => row.definition.replace(/^.* USING btree /u, ""))).toEqual([
      "(tenant, space_id, created_at) WHERE (status = 412)",
      "(tenant, space_id, created_at) WHERE (status = 428)",
    ])
  } finally {
    await db.close()
  }
}, 120_000)
