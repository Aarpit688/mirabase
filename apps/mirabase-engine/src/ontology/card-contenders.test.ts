import { afterAll, beforeAll, expect, test } from "vitest"

import type { Db } from "../db/db-contract.js"
import { openDb } from "../db/db.js"
import { CARD_CLAIM_LIMIT, entityCard, entityClaims } from "./card.js"
import { readableEntries, seedEntry, seedSpace, testTenant } from "./ontology-db-test-support.js"
import type { Viewer } from "./viewer.js"
import { writeFixtureEntry } from "./viewer-test-support.js"

/**
 * A card's values are decided from every contender the caller can read, not from the rows that happen to be on the
 * card: `responsible_for` is decided per object (a person's card reads the competing responsibilities and the
 * amendments of the contract), and a page cut by the claim limit still sees the rest of the predicate it was cut in.
 */

const T = testTenant("tenant-contenders")
const SPACE = `${T}_s`
let db: Db

const contract = (label: string, no: string) => ({ label, type: "Contract", name: `合同 ${no}`, keys: [{ kind: "contract_no" as const, value: no }] })
const entryId = (name: string): string => `${T}_${name}`
const viewer = (...names: readonly string[]): Viewer => ({ tenant: T, scope: readableEntries(names.map(entryId)) })

async function write(name: string, fixture: Omit<Parameters<typeof writeFixtureEntry>[2], "entry" | "space" | "version">): Promise<ReadonlyMap<string, string>> {
  await seedEntry(db, T, SPACE, entryId(name), `${entryId(name)}_v1`)
  return writeFixtureEntry(db, T, { entry: entryId(name), space: SPACE, version: `${entryId(name)}_v1`, ...fixture })
}

let zhang = ""
let contractId = ""
const LONG = Array.from({ length: CARD_CLAIM_LIMIT }, (_, index) => `long_${String(index).padStart(2, "0")}`)

beforeAll(async () => {
  db = await openDb()
  await seedSpace(db, T, SPACE)
  // The original contract names 张伟 for the renewal; the supplement amends the contract and names 李娜.
  const original = await write("orig", {
    entities: [contract("c", "CY-9"), { label: "z", type: "Person", name: "张伟" }],
    claims: [{ s: "z", p: "responsible_for", o: "c", q: { category: "续签" } }],
  })
  zhang = original.get("z") ?? ""
  contractId = original.get("c") ?? ""
  await write("amend", {
    entities: [contract("s", "CY-9-S1"), contract("c", "CY-9"), { label: "l", type: "Person", name: "李娜" }],
    claims: [{ s: "s", p: "amends", o: "c", docIssuedAt: "2026-01-01" }, { s: "l", p: "responsible_for", o: "c", q: { category: "续签" } }],
  })
  // A contract with more expiry dates than a page holds: the limit's worth agree, the one cut off disagrees.
  for (const [index, name] of LONG.entries()) {
    await write(name, { entities: [contract("c", "LONG-1")], claims: [{ s: "c", p: "expiry_date", v: "2026-06-30", docIssuedAt: `2025-01-${String(index % 28 + 1).padStart(2, "0")}` }] })
  }
  await write("long_last", { entities: [contract("c", "LONG-1")], claims: [{ s: "c", p: "expiry_date", v: "2027-12-31" }] })
}, 240_000)

afterAll(async () => { await db.close() })

test("a person's card: an amendment of the contract that names someone else replaces the person", async () => {
  const both = await entityCard(db, viewer("orig", "amend"), zhang, { includeHistory: true })
  const responsible = both.relations.find((group) => group.predicate === "responsible_for")
  expect(responsible?.claims ?? []).toEqual([])
  expect(responsible?.history?.map((claim) => claim.status)).toEqual(["superseded"])
  // The contract's card says the same: 李娜 is current, 张伟 is history, no conflict.
  const card = await entityCard(db, viewer("orig", "amend"), contractId, { includeHistory: true })
  const onContract = card.relations.filter((group) => group.predicate === "responsible_for")
  expect(onContract.flatMap((group) => group.claims.map((claim) => claim.subject.name))).toEqual(["李娜"])
  expect(onContract.flatMap((group) => group.history ?? []).map((claim) => claim.subject.name)).toEqual(["张伟"])
  expect(card.conflicts).toBe(0)
  // A caller who cannot read the supplement: 张伟 is current, nothing of the supplement shows.
  const alone = await entityCard(db, viewer("orig"), zhang)
  expect(alone.relations.find((group) => group.predicate === "responsible_for")).toMatchObject({ status: "current" })
  expect(JSON.stringify(alone)).not.toContain("李娜")
})

test("a page cut by the limit still decides the cut predicate from all of it: the disagreeing date is a conflict", async () => {
  const anyLong = viewer(...LONG, "long_last")
  const ids = await db.query<{ readonly id: string }>(
    "SELECT id FROM knowledge_entities WHERE tenant = $1 AND entry_id = $2", [T, entryId("long_00")],
  )
  const id = ids.rows[0]?.id ?? ""
  const card = await entityCard(db, anyLong, id)
  expect(card.capped).toBe(true)
  expect(card.values.find((group) => group.predicate === "expiry_date")?.status).toBe("conflict")
  const page = await entityClaims(db, anyLong, id, { limit: CARD_CLAIM_LIMIT })
  expect(page.capped).toBe(true)
  expect(page.data).toHaveLength(CARD_CLAIM_LIMIT)
  expect(page.data.every((claim) => claim.status === "conflict")).toBe(true)
}, 120_000)

test("a sub-second claim is visible only inside its half-open business window", async () => {
  const start = "2024-02-01T06:00:00.123Z"
  const end = "2024-02-01T06:00:00.456Z"
  const ids = await write("timed", {
    entities: [{ label: "p", type: "Person", name: "Dana" }],
    claims: [{ s: "p", p: "title", v: "Director", validFrom: "2024-02-01T08:00:00.123+02:00", validTo: end }],
  })
  const at = async (validAt: string) => {
    const card = await entityCard(db, viewer("timed"), ids.get("p") ?? "", { validAt })
    return card.values.flatMap((group) => group.claims)
  }
  expect(await at("2024-02-01T06:00:00.122Z")).toEqual([])
  expect(await at(start)).toMatchObject([{ valid_from: start, valid_to: end, status: "current" }])
  expect(await at(end)).toEqual([])
})
