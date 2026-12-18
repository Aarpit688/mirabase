import { expect, test } from "vitest"

import { openDb } from "../db/db.js"
import { backwardCompatibilityViolations } from "./backward-compatibility.js"
import { CORE_MIGRATIONS } from "./open-registry.js"
import { migrationChecksum } from "./runner.js"
import {
  API_KEY_REVEAL_CHECKSUM, API_KEY_REVEAL_MIGRATION, SEALED_COPIES_SQL, API_KEY_REVEAL_VERSION, KEY_REVEAL_EVENTS_INDEX,
} from "./core-api-key-reveal.js"

test("core/18 `api-key-reveal` is frozen, registered in order and backward compatible: nullable columns and a concurrent index", () => {
  expect(API_KEY_REVEAL_VERSION).toBe(18)
  expect(migrationChecksum(SEALED_COPIES_SQL)).toBe(API_KEY_REVEAL_CHECKSUM)
  expect(CORE_MIGRATIONS[API_KEY_REVEAL_VERSION - 1]).toBe(API_KEY_REVEAL_MIGRATION)
  // An engine from before neither reads nor writes the columns and has no reveal route, so it keeps serving during a
  // rolling upgrade (`migrate-rolling.js`) and after a rollback.
  expect(API_KEY_REVEAL_MIGRATION.backwardCompatible).toBe(true)
  expect(backwardCompatibilityViolations(API_KEY_REVEAL_MIGRATION)).toEqual([])
  // No data is written: keys from before keep NULL and cannot be shown again.
  expect(SEALED_COPIES_SQL).not.toMatch(/UPDATE|INSERT|DEFAULT|CONSTRAINT/iu)
})

test("the reveal columns are nullable and the reveal audit rows have their own partial index", async () => {
  const db = await openDb()
  try {
    const columns = await db.query<{ readonly column_name: string; readonly data_type: string; readonly is_nullable: string }>(
      `SELECT column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'api_keys'
          AND column_name IN ('token_sealed', 'token_seal_kid', 'reveal_opt_out')
        ORDER BY column_name`,
    )
    expect(columns.rows).toEqual([
      { column_name: "reveal_opt_out", data_type: "boolean", is_nullable: "YES" },
      { column_name: "token_seal_kid", data_type: "text", is_nullable: "YES" },
      { column_name: "token_sealed", data_type: "bytea", is_nullable: "YES" },
    ])
    const index = await db.query<{ readonly definition: string }>(
      `SELECT pg_get_indexdef(c.oid) AS definition FROM pg_class c
        WHERE c.relnamespace = current_schema()::regnamespace AND c.relname = $1`,
      [KEY_REVEAL_EVENTS_INDEX],
    )
    expect(index.rows[0]?.definition).toMatch(/ON \S*access_events USING btree \(tenant, created_at, principal_id\) WHERE \(\(action = 'api_key\.reveal'::text\) AND \(outcome = 'allowed'::text\)\)/u)
  } finally {
    await db.close()
  }
}, 120_000)
