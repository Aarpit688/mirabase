import { expect, test } from "vitest"

import { openDb } from "../db/db.js"
import { entityIdStore, moveOntologyRows, readEntryKnowledgeRows, replaceEntryKnowledge, storedClaimOf, type EntryKnowledgeInput } from "./claims-store.js"
import { localKey } from "./local-key.js"
import { validateEntry } from "./validate.js"

const T = "tenant-ks"
const CONTRACT = localKey({ identityKey: { kind: "contract_no", value: "HT-001" } })
const BUYER = localKey({ identityKey: { kind: "credit_code", value: "91310000MA1FL0000X" } })
const OWNER = localKey({ tableRow: { sheet: 0, row: 4 } })

function seeded(): (bytes: number) => Buffer {
  let n = 0
  return (bytes) => Buffer.alloc(bytes, (n += 1))
}

const evidence = (entryId = "entry_ks") => [[{ entryId, versionId: "ver_1", quote: "到期日：2026年3月1日", charStart: 10, charEnd: 24 }]]

function input(overrides: Partial<EntryKnowledgeInput> = {}, expiry = "2026年3月1日"): EntryKnowledgeInput {
  const validation = validateEntry([
    { subject: { type: "Contract", ref: CONTRACT }, predicate: "expiry_date", value: expiry },
    { subject: { type: "Company", ref: BUYER }, predicate: "party_to", object: { type: "Contract", ref: CONTRACT }, qualifiers: { role: "甲方" } },
    { subject: { type: "Person", ref: OWNER }, predicate: "responsible_for", object: { type: "Contract", ref: CONTRACT }, qualifiers: { category: "续签" } },
  ])
  expect(validation.rejected).toEqual([])
  return {
    tenant: T, entryId: "entry_ks", spaceId: "col_a", versionId: "ver_1", extractorKind: "contract", extractorVersion: "contract@1",
    extractionActivity: "act_1", createdBy: "test", random: seeded(),
    entities: [
      { type: "Contract", localKey: CONTRACT, displayName: "采购合同", keys: [{ kind: "contract_no", value: "HT-001" }], mentions: [{ surface: "HT-001", charStart: 0, charEnd: 6 }] },
      { type: "Company", localKey: BUYER, displayName: "上海甲方有限公司", names: [{ kind: "defined", surface: "甲方", definedFor: "party_a" }, { kind: "short", surface: "甲方公司" }] },
      { type: "Person", localKey: OWNER, displayName: "张伟", mentions: [{ surface: "张伟", table: { sheet: 0, row: 4, col: 1 } }] },
    ],
    claims: validation.accepted.map(({ claim }) => storedClaimOf(claim, { statement: claim.predicate.name, evidence: evidence(overrides.entryId ?? "entry_ks") })),
    ...overrides,
  }
}

test("one entry's knowledge: stable ids on a re-run, claims closed and reopened, entities retired, nothing deleted", async () => {
  const db = await openDb()
  try {
    const first = await db.transaction((tx) => replaceEntryKnowledge(tx, input()))
    expect(first.claimIds).toHaveLength(3)
    expect(first.entityIds.get(`Contract:${CONTRACT}`)).toBe(`ent_${"01".repeat(16)}`)
    const rows = await readEntryKnowledgeRows(db, T, "entry_ks")
    expect(rows.entities.map((entity) => [entity.entity_type, entity.display_name, entity.status])).toEqual([
      ["Contract", "采购合同", "active"], ["Company", "上海甲方有限公司", "active"], ["Person", "张伟", "active"],
    ])
    expect(rows.claims.find((claim) => claim.predicate === "expiry_date")).toMatchObject({
      value: { type: "date", date: "2026-03-01", precision: "day" }, value_key: "d:2026-03-01", validation_status: "accepted", recorded_to: null,
    })
    const names = await db.query<{ readonly kind: string; readonly name_key: string; readonly defined_for: string | null }>(
      "SELECT kind, name_key, defined_for FROM knowledge_entity_names WHERE tenant = $1 AND entity_type = 'Company' ORDER BY kind, name_key", [T],
    )
    expect(names.rows).toEqual([
      { kind: "defined", name_key: "甲方", defined_for: "party_a" },
      { kind: "name", name_key: "上海甲方有限公司", defined_for: null },
      { kind: "short", name_key: "甲方公司", defined_for: null },
    ])

    // The same version again, with a fresh random source: the same entity ids and claim ids, nothing closed.
    const again = await db.transaction((tx) => replaceEntryKnowledge(tx, input({ random: () => Buffer.alloc(16, 0xee) })))
    expect([...again.entityIds.values()]).toEqual([...first.entityIds.values()])
    expect(again.claimIds).toEqual(first.claimIds)
    expect(again).toMatchObject({ closedClaims: 0, retiredEntities: 0 })

    // A new version moves the date and drops the person: the old date claim is closed, the person retired, not deleted.
    const next = input({ versionId: "ver_2" }, "2027-03-01")
    const third = await db.transaction((tx) => replaceEntryKnowledge(tx, {
      ...next,
      entities: next.entities.filter((entity) => entity.type !== "Person"),
      claims: next.claims.filter((claim) => claim.predicate !== "responsible_for"),
    }))
    expect(third).toMatchObject({ closedClaims: 2, retiredEntities: 1 })
    const after = await readEntryKnowledgeRows(db, T, "entry_ks")
    expect(after.entities.map((entity) => entity.status)).toEqual(["active", "active", "retired"])
    expect(after.claims.filter((claim) => claim.recorded_to === null).map((claim) => claim.value_key ?? claim.predicate).toSorted())
      .toEqual(["d:2027-03-01", "party_to"])
    expect(after.claims).toHaveLength(4)

    // Back to the first version: the first date claim is reopened under its id.
    await db.transaction((tx) => replaceEntryKnowledge(tx, input()))
    const reopened = await readEntryKnowledgeRows(db, T, "entry_ks")
    expect(reopened.claims.filter((claim) => claim.recorded_to === null).map((claim) => claim.id).toSorted()).toEqual([...first.claimIds].toSorted())
    expect(reopened.entities.map((entity) => entity.status)).toEqual(["active", "active", "active"])

    const contractId = first.entityIds.get(`Contract:${CONTRACT}`) ?? ""
    expect(await entityIdStore(db, T, contractId)).toBe("typed")
    expect(await entityIdStore(db, "another-tenant", contractId)).toBe("fact_path")
    expect(await entityIdStore(db, T, "ent_nothex")).toBe("invalid")

    // A move takes the entry's rows to the other Space: entities, names, keys and open tasks.
    await db.query(
      `INSERT INTO ontology_tasks (tenant, id, kind, entry_id, collection_id, version_id, extractor_version, ontology_version)
       VALUES ($1, 'otk_ks', 'extract', 'entry_ks', 'col_a', 'ver_1', 'contract@1', 1)`, [T],
    )
    await db.transaction((tx) => moveOntologyRows(tx, T, { entryIds: ["entry_ks"] }, "col_b"))
    for (const table of ["knowledge_entities", "knowledge_entity_names", "knowledge_entity_keys", "ontology_tasks"]) {
      const spaces = await db.query<{ readonly collection_id: string }>(`SELECT DISTINCT collection_id FROM ${table} WHERE tenant = $1`, [T])
      expect(spaces.rows, table).toEqual([{ collection_id: "col_b" }])
    }
    await db.transaction((tx) => moveOntologyRows(tx, T, { fromSpace: "col_b" }, "col_c"))
    const relocated = await db.query<{ readonly collection_id: string }>("SELECT DISTINCT collection_id FROM knowledge_entity_names WHERE tenant = $1", [T])
    expect(relocated.rows).toEqual([{ collection_id: "col_c" }])
  } finally {
    await db.close()
  }
}, 120_000)

test("inputs the tables would refuse half-way are refused before anything is written", async () => {
  const db = await openDb()
  try {
    const base = input({ entryId: "entry_refused" })
    const firstClaim = base.claims[0]
    if (firstClaim === undefined) throw new Error("no claim")
    const cases: readonly [string, EntryKnowledgeInput, RegExp][] = [
      ["evidence elsewhere", { ...base, claims: [{ ...firstClaim, evidence: evidence("entry_other") }] }, /own entry/u],
      ["no evidence", { ...base, claims: [{ ...firstClaim, evidence: [] }] }, /needs evidence/u],
      ["unknown subject", { ...base, claims: [{ ...firstClaim, subject: { type: "Contract", ref: "k:contract_no:X" } }] }, /subject/u],
      ["no position", { ...base, entities: [{ ...base.entities[0]!, mentions: [{ surface: "HT-001" }] }] }, /no position/u],
      ["twice", { ...base, entities: [base.entities[0]!, base.entities[0]!] }, /given twice/u],
      ["same claim twice", { ...base, claims: [firstClaim, firstClaim] }, /same claim/u],
      ["defined without target", { ...base, entities: [{ ...base.entities[1]!, names: [{ kind: "defined", surface: "甲方" }] }] }, /defined name/u],
    ]
    for (const [name, broken, message] of cases) {
      await expect(db.transaction((tx) => replaceEntryKnowledge(tx, broken)), name).rejects.toThrow(message)
    }
    expect((await readEntryKnowledgeRows(db, T, "entry_refused")).entities).toEqual([])

    // An identity key value belongs to one entity of a type within an entry: the table enforces it as well.
    const keyed = input({ entryId: "entry_dup" })
    const dup = {
      ...keyed,
      entities: [
        ...keyed.entities,
        { type: "Contract", localKey: "n:另一份", displayName: "另一份", keys: [{ kind: "contract_no" as const, value: "HT-001" }] },
      ],
      claims: [],
    }
    await expect(db.transaction((tx) => replaceEntryKnowledge(tx, dup))).rejects.toThrow(/knowledge_entity_keys_pkey/u)
    expect((await readEntryKnowledgeRows(db, T, "entry_dup")).entities).toEqual([])
  } finally {
    await db.close()
  }
}, 120_000)

test("a tenant being deleted refuses the write", async () => {
  const db = await openDb()
  try {
    await db.query("INSERT INTO tenant_lifecycle_state (tenant, state) VALUES ('tenant-gone', 'deleting')")
    await expect(db.transaction((tx) => replaceEntryKnowledge(tx, input({ tenant: "tenant-gone" })))).rejects.toThrow()
    expect((await readEntryKnowledgeRows(db, "tenant-gone", "entry_ks")).entities).toEqual([])
  } finally {
    await db.close()
  }
}, 120_000)

test("a new version that negates or hedges a claim updates it and drops the owner's confirmation; the same statement keeps it", async () => {
  const db = await openDb()
  const tenant = "tenant-ks-polarity"
  try {
    const base = input({ tenant })
    const first = await db.transaction((tx) => replaceEntryKnowledge(tx, base))
    const responsible = first.claimIds[2] ?? ""
    await db.query(
      `UPDATE knowledge_claims SET review_state = 'confirmed', extractor = extractor || '{"review":{"decision":"confirm"}}'::jsonb
        WHERE tenant = $1 AND id = $2`, [tenant, responsible],
    )
    const read = async (): Promise<{ readonly polarity: string; readonly modality: string; readonly review_state: string | null; readonly reviewed: boolean } | undefined> =>
      (await db.query<{ readonly polarity: string; readonly modality: string; readonly review_state: string | null; readonly reviewed: boolean }>(
        "SELECT polarity, modality, review_state, extractor ? 'review' AS reviewed FROM knowledge_claims WHERE tenant = $1 AND id = $2", [tenant, responsible],
      )).rows[0]

    // Stated again unchanged: still confirmed.
    await db.transaction((tx) => replaceEntryKnowledge(tx, input({ tenant, versionId: "ver_2" })))
    expect(await read()).toEqual({ polarity: "positive", modality: "stated", review_state: "confirmed", reviewed: true })

    // The new version says the person is no longer responsible: same id, new polarity, the confirmation no longer applies.
    const negated = input({ tenant, versionId: "ver_3" })
    const changed = await db.transaction((tx) => replaceEntryKnowledge(tx, {
      ...negated, claims: negated.claims.map((claim) => claim.predicate === "responsible_for" ? { ...claim, polarity: "negative" as const } : claim),
    }))
    expect(changed.claimIds).toContain(responsible)
    expect(await read()).toEqual({ polarity: "negative", modality: "stated", review_state: null, reviewed: true })

    // Hedged: the modality changes too.
    const hedged = input({ tenant, versionId: "ver_4" })
    await db.transaction((tx) => replaceEntryKnowledge(tx, {
      ...hedged, claims: hedged.claims.map((claim) => claim.predicate === "responsible_for" ? { ...claim, modality: "planned" as const } : claim),
    }))
    expect(await read()).toMatchObject({ polarity: "positive", modality: "planned" })
  } finally {
    await db.close()
  }
}, 120_000)
