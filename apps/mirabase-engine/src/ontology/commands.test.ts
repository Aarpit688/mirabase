import { afterAll, beforeAll, expect, test } from "vitest"

import type { Db } from "../db/db-contract.js"
import { openDb } from "../db/db.js"
import { EngineError } from "../engine-error.js"
import { replaceEntryKnowledge, type LocalEntityInput } from "./claims-store.js"
import { identityHistory, markNotSame, mergeEntities, splitEntity, type OwnerCommandContext } from "./commands.js"
import { loadViewerIdentity, VIEW_GROUP_CAP, visibleEntityIds, type EntryScope } from "./identity-store.js"
import { localKey } from "./local-key.js"
import { readableEntries, seedEntry, seedSpace, setCurrentVersion, testTenant } from "./ontology-db-test-support.js"

/**
 * Read-time identity and the owner's identity decisions against the database: visibility before any limit, the order
 * of checks (403 before lookup, an invisible id answered as an unknown id, nothing written), and the audit record of
 * merges and splits.
 */

const T = testTenant("tenant-idc")
const SPACE = "col_idc"
let db: Db

const person = (name: string, keys: LocalEntityInput["keys"] = []): LocalEntityInput => ({
  type: "Person", localKey: keys[0] === undefined ? localKey({ name }) : localKey({ identityKey: keys[0] }), displayName: name, keys,
  mentions: [{ surface: name, table: { sheet: 0, row: 2, col: 1 } }],
})

async function state(entry: string, version: string, entities: readonly LocalEntityInput[]): Promise<ReadonlyMap<string, string>> {
  const result = await db.transaction((tx) => replaceEntryKnowledge(tx, {
    tenant: T, entryId: entry, spaceId: SPACE, versionId: version, extractorKind: "table", extractorVersion: "table@1",
    extractionActivity: "act", createdBy: "test", entities, claims: [],
  }))
  return result.entityIds
}

const idOf = (ids: ReadonlyMap<string, string>, entity: LocalEntityInput): string => ids.get(`${entity.type}:${entity.localKey}`) ?? ""

const ALL = ["e_a", "e_b", "e_c", "e_d"]
let a = "", b = "", c = "", keyedA = "", keyedB = "", keyedHidden = ""

beforeAll(async () => {
  db = await openDb()
  await seedSpace(db, T, SPACE)
  for (const entry of ALL) await seedEntry(db, T, SPACE, entry, `${entry}_v1`)
  const zhangA = person("张伟"), zhangB = person("张伟")
  const keyA = person("赵敏", [{ kind: "employee_id", value: "E1010" }])
  const keyB = person("Min Zhao", [{ kind: "employee_id", value: "E1010" }])
  const keyC = person("赵敏", [{ kind: "employee_id", value: "E1010" }])
  const idsA = await state("e_a", "e_a_v1", [zhangA, keyA])
  const idsB = await state("e_b", "e_b_v1", [zhangB, keyB])
  const idsC = await state("e_c", "e_c_v1", [person("张伟"), keyC])
  a = idOf(idsA, zhangA); b = idOf(idsB, zhangB); c = idOf(idsC, person("张伟"))
  keyedA = idOf(idsA, keyA); keyedB = idOf(idsB, keyB); keyedHidden = idOf(idsC, keyC)
})

afterAll(async () => {
  await db.close()
})

const viewer: EntryScope = readableEntries(["e_a", "e_b"])
const context = (overrides: Partial<OwnerCommandContext> = {}): OwnerCommandContext => ({
  tenant: T, principalId: "prn_owner", authorize: () => Promise.resolve(true), scope: viewer, note: "same person", ...overrides,
})
const assertions = async (): Promise<readonly Record<string, unknown>[]> =>
  (await db.query<Record<string, unknown>>(
    "SELECT kind, subject_entity_id, object_entity_id, principal_id, note, status, reverted_reason, reverted_at IS NOT NULL AS reverted FROM knowledge_entity_assertions WHERE tenant = $1 ORDER BY recorded_at, id",
    [T],
  )).rows

const failure = async (run: () => Promise<unknown>): Promise<{ status: number; code: string; message: string }> => {
  try { await run() } catch (error) {
    if (error instanceof EngineError) return { status: error.status, code: error.code, message: error.message }
    throw error
  }
  throw new Error("expected a failure")
}

test("visibility: only entities of readable, live entries with a mention in the current version", async () => {
  expect(await visibleEntityIds(db, T, viewer, [a, b, c])).toEqual([a, b])
  expect(await visibleEntityIds(db, T, readableEntries(ALL), [a, b, c])).toEqual([a, b, c])
  // A new current version that no longer mentions the entity hides it; so does the trash.
  await seedEntry(db, T, SPACE, "e_tmp", "e_tmp_v1")
  const ids = await state("e_tmp", "e_tmp_v1", [person("李娜")])
  const tmp = [...ids.values()][0] ?? ""
  expect(await visibleEntityIds(db, T, readableEntries(["e_tmp"]), [tmp])).toEqual([tmp])
  await setCurrentVersion(db, "e_tmp", "e_tmp_v2")
  expect(await visibleEntityIds(db, T, readableEntries(["e_tmp"]), [tmp])).toEqual([])
  await db.query("UPDATE entries SET current_version_id = 'e_tmp_v1', deleted = TRUE WHERE id = 'e_tmp'")
  expect(await visibleEntityIds(db, T, readableEntries(["e_tmp"]), [tmp])).toEqual([])
})

test("read-time identity: a shared employee id joins across entries; an entity the viewer cannot read changes nothing", async () => {
  const seen = await loadViewerIdentity(db, T, viewer, [keyedA])
  expect(seen.candidates).toEqual([keyedA, keyedB])
  expect(seen.groups).toEqual([{ id: keyedA, members: [keyedA, keyedB] }])
  expect(seen.truncated).toBe(false)
  const all = await loadViewerIdentity(db, T, readableEntries(ALL), [keyedA])
  expect(all.groups.find((group) => group.id === keyedA)?.members).toEqual([keyedA, keyedB, keyedHidden])
  // Seeds the viewer cannot see are dropped silently: the answer is the same as for an id that does not exist.
  expect((await loadViewerIdentity(db, T, viewer, [keyedHidden])).candidates).toEqual([])
  expect((await loadViewerIdentity(db, T, viewer, ["ent_00000000000000000000000000000000"])).candidates).toEqual([])
  // Two people called 张伟 are two.
  expect((await loadViewerIdentity(db, T, viewer, [a])).groups).toEqual([{ id: a, members: [a] }])
  expect(VIEW_GROUP_CAP).toBe(64)
})

test("commands check the caller first: 403 before any lookup, an unreadable id is answered as an unknown id, nothing written", async () => {
  const before = await assertions()
  const denied = context({ authorize: () => Promise.resolve(false) })
  const forbidden = await failure(() => db.transaction((tx) => mergeEntities(tx, denied, a, b)))
  expect(forbidden).toEqual({ status: 403, code: "forbidden", message: "Only the tenant owner can make identity decisions" })
  expect(await failure(() => db.transaction((tx) => mergeEntities(tx, denied, "nope", "nada")))).toEqual(forbidden)
  const hidden = await failure(() => db.transaction((tx) => mergeEntities(tx, context(), a, c)))
  const unknown = await failure(() => db.transaction((tx) => mergeEntities(tx, context(), a, "ent_00000000000000000000000000000000")))
  expect(hidden).toEqual({ status: 404, code: "not_found", message: "Entity not found" })
  expect(unknown).toEqual(hidden)
  expect(await failure(() => db.transaction((tx) => splitEntity(tx, context(), c)))).toEqual(hidden)
  expect(await failure(() => db.transaction((tx) => identityHistory(tx, context(), c)))).toEqual(hidden)
  expect(await assertions()).toEqual(before)
})

test("merge, then split: reversible, each step recorded with who and why; the reverted row stays as the audit record", async () => {
  const merged = await db.transaction((tx) => mergeEntities(tx, context(), b, a))
  expect(merged).toMatchObject({ written: 1, reverted: 0 })
  expect(merged.groups).toEqual([{ id: a, members: [a, b] }])
  expect((await loadViewerIdentity(db, T, viewer, [b])).groups.find((group) => group.members.includes(b))?.members).toEqual([a, b])
  const [low, high] = a < b ? [a, b] : [b, a]
  expect(await assertions()).toEqual([
    { kind: "same_as", subject_entity_id: low, object_entity_id: high, principal_id: "prn_owner", note: "same person", status: "active", reverted_reason: null, reverted: false },
  ])
  // Merging again writes nothing new.
  expect(await db.transaction((tx) => mergeEntities(tx, context(), a, b))).toMatchObject({ written: 0, reverted: 0 })

  const split = await db.transaction((tx) => splitEntity(tx, context({ note: "two people" }), b))
  expect(split).toMatchObject({ written: 1, reverted: 1 })
  expect(split.groups.map((group) => group.members)).toEqual([[a], [b]])
  expect(await assertions()).toEqual([
    { kind: "same_as", subject_entity_id: low, object_entity_id: high, principal_id: "prn_owner", note: "same person", status: "reverted", reverted_reason: "split by prn_owner", reverted: true },
    { kind: "different_from", subject_entity_id: low, object_entity_id: high, principal_id: "prn_owner", note: "two people", status: "active", reverted_reason: null, reverted: false },
  ])
  const history = await db.transaction((tx) => identityHistory(tx, context(), a))
  expect(history.map((row) => [row.kind, row.status])).toEqual([["same_as", "reverted"], ["different_from", "active"]])
  // A merge undoes the different_from, again keeping the old row.
  expect(await db.transaction((tx) => mergeEntities(tx, context(), a, b))).toMatchObject({ written: 1, reverted: 1 })
})

test("not-same splits a key-joined group for every viewer who sees both; a manual decision beats the key", async () => {
  const result = await db.transaction((tx) => markNotSame(tx, context(), keyedA, keyedB))
  expect(result).toMatchObject({ written: 1, reverted: 0 })
  expect(result.groups.map((group) => group.members)).toEqual([[keyedA], [keyedB]])
  // A viewer who also reads e_c: keyedHidden still joins one of them by the key, never both.
  const wide = await loadViewerIdentity(db, T, readableEntries(ALL), [keyedA, keyedB])
  const groups = wide.groups.filter((group) => group.members.includes(keyedA) || group.members.includes(keyedB))
  expect(groups.map((group) => group.members)).toEqual([[keyedA, keyedHidden], [keyedB]])
  // Types must match.
  const firm = await state("e_d", "e_d_v1", [{ type: "Company", localKey: localKey({ name: "华东物流" }), displayName: "华东物流", mentions: [{ surface: "华东物流", charStart: 0, charEnd: 4 }] }])
  const company = [...firm.values()][0] ?? ""
  const mismatch = await failure(() => db.transaction((tx) => mergeEntities(tx, context({ scope: readableEntries(ALL) }), keyedA, company)))
  expect(mismatch.status).toBe(422)
})
