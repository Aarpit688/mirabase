import { expect, test } from "vitest"

import { openDb } from "../db/db.js"
import { backwardCompatibilityViolations } from "./backward-compatibility.js"
import {
  KNOWLEDGE_ONTOLOGY_CHECKSUM,
  KNOWLEDGE_ONTOLOGY_INDEXES,
  KNOWLEDGE_ONTOLOGY_MIGRATION,
  KNOWLEDGE_ONTOLOGY_ROLLBACK_SQL,
  KNOWLEDGE_ONTOLOGY_SQL,
  KNOWLEDGE_ONTOLOGY_TENANT_TABLES,
  KNOWLEDGE_ONTOLOGY_VERSION,
} from "./core-knowledge-ontology.js"
import { AGENT_COORDINATION_VERSION } from "./core-agent-coordination.js"
import { CORE_MIGRATIONS } from "./open-registry.js"
import { migrationChecksum } from "./runner.js"

type TestDb = Awaited<ReturnType<typeof openDb>>

const T = "tenant-onto"
const ENT_A = `ent_${"a".repeat(32)}`
const ENT_B = `ent_${"b".repeat(32)}`

test("the knowledge ontology tables (core/16) follow agent-coordination, frozen and declared compatible with an older engine", () => {
  expect(KNOWLEDGE_ONTOLOGY_VERSION).toBe(AGENT_COORDINATION_VERSION + 1)
  expect(migrationChecksum(KNOWLEDGE_ONTOLOGY_SQL)).toBe(KNOWLEDGE_ONTOLOGY_CHECKSUM)
  expect(CORE_MIGRATIONS[KNOWLEDGE_ONTOLOGY_VERSION - 1]).toBe(KNOWLEDGE_ONTOLOGY_MIGRATION)
  expect(KNOWLEDGE_ONTOLOGY_MIGRATION.backwardCompatible).toBe(true)
  expect(backwardCompatibilityViolations(KNOWLEDGE_ONTOLOGY_MIGRATION)).toEqual([])
  // New tables only: no trigger, nothing altered, no foreign key to a table that exists today.
  const withoutPolicies = KNOWLEDGE_ONTOLOGY_SQL.replace(/^ALTER TABLE [a-z_]+ (?:ENABLE|FORCE) ROW LEVEL SECURITY;$/gmu, "")
  expect(withoutPolicies).not.toMatch(/CREATE TRIGGER|ALTER TABLE|DROP /iu)
  const referenced = [...KNOWLEDGE_ONTOLOGY_SQL.matchAll(/REFERENCES\s+([a-z_]+)/gu)].map((match) => match[1])
  expect(new Set(referenced)).toEqual(new Set(["knowledge_entities", "knowledge_claims"]))
  // `claims` (memory claims) and `canonical_entities` are not touched: old ids keep working from the tables they are in.
  expect(KNOWLEDGE_ONTOLOGY_SQL).not.toMatch(/\bcanonical_entities\b|\bON claims\b|\bclaims\s*\(/u)
  expect(KNOWLEDGE_ONTOLOGY_ROLLBACK_SQL.split("\n")).toEqual([...KNOWLEDGE_ONTOLOGY_TENANT_TABLES].reverse().map((table) => `DROP TABLE IF EXISTS ${table};`))
})

async function entity(db: TestDb, id: string, entry: string, type = "Person", key = `n:${id}`): Promise<void> {
  await db.query(
    `INSERT INTO knowledge_entities (id, tenant, entity_type, entry_id, collection_id, local_key, display_name, ontology_version, created_by)
     VALUES ($1, $2, $3, $4, 'col_onto', $5, '张伟', 1, 'user')`,
    [id, T, type, entry, key],
  )
}

function claim(db: TestDb, id: string, overrides: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
  const row = {
    subject: ENT_A, object: null, value: '{"type":"date","date":"2028-02-29","precision":"day"}', value_key: "d:2028-02-29",
    modality: "stated", polarity: "positive", valid_from: null, valid_to: null, validation_status: "accepted", review_state: null,
    ...overrides,
  }
  return db.query(
    `INSERT INTO knowledge_claims
       (id, tenant, entry_id, subject_entity_id, predicate, object_entity_id, value, value_key, polarity, modality, explicitness,
        valid_from, valid_to, statement, content_hash, validation_status, review_state, ontology_version, extractor, extraction_activity)
     VALUES ($1, $2, 'entry_a', $3, 'expiry_date', $4, $5::jsonb, $6, $7, $8, 'explicit', $9, $10, 's', 'h', $11, $12, 1,
             '{"kind":"contract","version":"x"}', 'act')`,
    [id, T, row.subject, row.object, row.value, row.value_key, row.polarity, row.modality, row.valid_from, row.valid_to,
      row.validation_status, row.review_state],
  )
}

test("the tables enforce what the design says: same names coexist, one target per claim, bounded states, local evidence positions", async () => {
  const db = await openDb()
  try {
    for (const table of KNOWLEDGE_ONTOLOGY_TENANT_TABLES) {
      const flags = await db.query<{ readonly rls: boolean; readonly forced: boolean }>(
        "SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class WHERE oid = $1::regclass", [table],
      )
      expect(flags.rows, table).toEqual([{ rls: true, forced: true }])
    }
    const indexes = await db.query<{ readonly indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND indexname = ANY($1::text[])", [KNOWLEDGE_ONTOLOGY_INDEXES])
    expect(indexes.rows.map((row) => row.indexname).toSorted()).toEqual([...KNOWLEDGE_ONTOLOGY_INDEXES].toSorted())

    // Two people called 张伟 are two rows, in the same entry too: identity is the surrogate id, not the name.
    await entity(db, ENT_A, "entry_a", "Person", "r:0:1")
    await entity(db, ENT_B, "entry_a", "Person", "r:0:2")
    await expect(entity(db, `ent_${"c".repeat(32)}`, "entry_a", "Person", "r:0:1")).rejects.toThrow(/knowledge_entities_local_uq/u)

    // A conditional claim with only an end of validity is a claim; a claim has a value or an object, never both or neither.
    await claim(db, "kcl_1", { modality: "conditional", valid_to: "2029-01-01T00:00:00Z" })
    await claim(db, "kcl_2", { value: null, value_key: null, object: ENT_B })
    await expect(claim(db, "kcl_3", { object: ENT_B })).rejects.toThrow(/knowledge_claims_target_ck/u)
    await expect(claim(db, "kcl_4", { value: null, value_key: null })).rejects.toThrow(/knowledge_claims_target_ck/u)
    await expect(claim(db, "kcl_5", { value_key: null })).rejects.toThrow(/knowledge_claims_value_key_ck/u)
    await expect(claim(db, "kcl_6", { modality: "hypothetical" })).rejects.toThrow(/knowledge_claims_modality_ck/u)
    await expect(claim(db, "kcl_7", { validation_status: "maybe" })).rejects.toThrow(/knowledge_claims_validation_ck/u)
    await expect(claim(db, "kcl_8", { review_state: "pending" })).rejects.toThrow(/knowledge_claims_review_ck/u)
    await expect(claim(db, "kcl_9", { valid_from: "2029-01-01T00:00:00Z", valid_to: "2028-01-01T00:00:00Z" })).rejects.toThrow(/knowledge_claims_valid_ck/u)
    await expect(claim(db, "kcl_10", { subject: `ent_${"d".repeat(32)}` })).rejects.toThrow(/knowledge_claims_subject_fkey/u)

    const evidence = (item: number, start: number | null, end: number | null, sheet: number | null): Promise<unknown> => db.query(
      `INSERT INTO knowledge_claim_evidence (tenant, claim_id, set_no, item_no, entry_id, version_id, quote_hash, char_start, char_end, table_sheet, table_row, table_col)
       VALUES ($1, 'kcl_1', 0, $2, 'entry_a', 'ver_a', 'qh', $3, $4, $5, $6, $7)`,
      [T, item, start, end, sheet, sheet === null ? null : 3, sheet === null ? null : 1],
    )
    await evidence(0, 10, 20, null)
    await evidence(1, null, null, 0)
    await expect(evidence(2, 20, 20, null)).rejects.toThrow(/knowledge_claim_evidence_locator_ck/u)
    await expect(evidence(3, null, null, null)).rejects.toThrow(/knowledge_claim_evidence_locator_ck/u)

    const name = (kind: string, definedFor: string | null): Promise<unknown> => db.query(
      `INSERT INTO knowledge_entity_names (tenant, entity_id, collection_id, entity_type, kind, surface, name_key, defined_for)
       VALUES ($1, $2, 'col_onto', 'Company', $3, '甲方', '甲方', $4)`,
      [T, ENT_A, kind, definedFor],
    )
    await name("defined", "party_a")
    await expect(name("name", "party_a")).rejects.toThrow(/knowledge_entity_names_defined_ck/u)
    await expect(name("short", null).then(() => name("nickname", null))).rejects.toThrow(/knowledge_entity_names_kind_ck/u)

    // An identity key value names one entity of a type within one entry.
    const key = (entityId: string, entry: string): Promise<unknown> => db.query(
      `INSERT INTO knowledge_entity_keys (tenant, entity_id, collection_id, entity_type, key_kind, key_value, entry_id, mention_id)
       VALUES ($1, $2, 'col_onto', 'Person', 'employee_id', 'E001', $3, 'kmn_1')`,
      [T, entityId, entry],
    )
    await key(ENT_A, "entry_a")
    await expect(key(ENT_B, "entry_a")).rejects.toThrow(/knowledge_entity_keys_pkey/u)

    // Manual assertions are ordered pairs, and one active decision per pair and kind.
    const assertion = (id: string, subject: string, object: string, kind = "same_as"): Promise<unknown> => db.query(
      `INSERT INTO knowledge_entity_assertions (id, tenant, kind, subject_entity_id, object_entity_id, principal_id)
       VALUES ($1, $2, $3, $4, $5, 'prn_owner')`,
      [id, T, kind, subject, object],
    )
    await assertion("kas_1", ENT_A, ENT_B)
    await expect(assertion("kas_2", ENT_B, ENT_A)).rejects.toThrow(/knowledge_entity_assertions_pair_ck/u)
    await expect(assertion("kas_3", ENT_A, ENT_B)).rejects.toThrow(/knowledge_entity_assertions_active_uq/u)
    await expect(assertion("kas_4", ENT_A, ENT_B, "maybe")).rejects.toThrow(/knowledge_entity_assertions_kind_ck/u)

    // A task records a terminal outcome exactly when it is done.
    const task = (id: string, status: string, outcome: string | null): Promise<unknown> => db.query(
      `INSERT INTO ontology_tasks (tenant, id, kind, entry_id, collection_id, version_id, extractor_version, ontology_version, status, outcome, finished_at)
       VALUES ($1, $2, 'extract', $3, 'col_onto', 'ver_a', 'x@1', 1, $4, $5, CASE WHEN $4 = 'done' THEN now() END)`,
      [T, id, `entry_${id}`, status, outcome],
    )
    await task("otk_1", "queued", null)
    await task("otk_2", "done", "written")
    await expect(task("otk_3", "done", null)).rejects.toThrow(/ontology_tasks_finished_ck/u)

    // Deleting an entity takes everything that hangs from it: names, keys, the assertion, its claims and their evidence.
    await db.query("DELETE FROM knowledge_entities WHERE id = $1", [ENT_A])
    for (const table of ["knowledge_entity_names", "knowledge_entity_keys", "knowledge_entity_assertions", "knowledge_claims", "knowledge_claim_evidence"]) {
      const count = await db.query<{ readonly n: number }>(`SELECT count(*)::int AS n FROM ${table}`)
      expect(count.rows, table).toEqual([{ n: 0 }])
    }
  } finally {
    await db.close()
  }
}, 120_000)

test("verify fails on a database without the tables, and the rollback removes every one of them", async () => {
  const db = await openDb()
  try {
    const outcome = await db.transaction(async (tx) => {
      await KNOWLEDGE_ONTOLOGY_MIGRATION.verify?.(tx)
      await tx.exec(KNOWLEDGE_ONTOLOGY_ROLLBACK_SQL)
      await expect(KNOWLEDGE_ONTOLOGY_MIGRATION.verify?.(tx)).rejects.toThrow(/verification failed/u)
      throw new Error("roll back the drill")
    }).catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
    expect(outcome).toBe("roll back the drill")
    // The transaction above failed on purpose after the rollback; nothing of it stays.
    const present = await db.query<{ readonly n: number }>("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = current_schema() AND tablename = ANY($1::text[])", [KNOWLEDGE_ONTOLOGY_TENANT_TABLES])
    expect(present.rows).toEqual([{ n: KNOWLEDGE_ONTOLOGY_TENANT_TABLES.length }])
  } finally {
    await db.close()
  }
}, 120_000)
