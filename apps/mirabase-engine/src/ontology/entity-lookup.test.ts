import { afterAll, beforeAll, describe, expect, test } from "vitest"

import type { Db, Queryable } from "../db/db-contract.js"
import { openDb } from "../db/db.js"
import { lookupEntities, MAX_GROUPS_PER_NAME, SEEDS_PER_PROBE, type LookupOutcome } from "./entity-lookup.js"
import { loadViewerIdentity, VIEW_GROUP_CAP, withCardScope } from "./identity-store.js"
import { readableEntries, seedEntry, seedSpace, testTenant } from "./ontology-db-test-support.js"
import type { Viewer } from "./viewer.js"
import { writeFixtureEntry, type FixtureEntity } from "./viewer-test-support.js"

/**
 * The entity lookup against the database: aliases (short, legal, English names), identity keys (contract numbers,
 * e-mail, employee ids), containment of a short company name, names found in the task text, and the hard negatives —
 * two people with one name stay two and come back marked ambiguous, 华东物流 never finds 东华物流, 北极光 never finds
 * 北极星, and a piece that reaches too many entities returns none. Every lookup reads only what the caller can read.
 * (Invented names and numbers.)
 */

const T = testTenant("tenant-lookup")
const SPACE = `${T}_s`
let db: Db

const entities: readonly (FixtureEntity & { readonly entry: string })[] = [
  { entry: "people", label: "zw1", type: "Person", name: "张伟", keys: [{ kind: "employee_id", value: "E1001" }] },
  { entry: "people", label: "zw2", type: "Person", name: "张伟", keys: [{ kind: "employee_id", value: "E1002" }] },
  { entry: "people", label: "wl1", type: "Person", name: "王磊", keys: [{ kind: "employee_id", value: "E2001" }] },
  { entry: "people", label: "wl2", type: "Person", name: "王磊", keys: [{ kind: "employee_id", value: "E2002" }] },
  {
    entry: "people", label: "lx", type: "Person", name: "林晓", keys: [{ kind: "employee_id", value: "E3001" }],
    names: [{ kind: "short", surface: "Kevin Lam" }],
  },
  { entry: "companies", label: "hd", type: "Company", name: "华东物流有限公司", names: [{ kind: "short", surface: "华东物流" }] },
  { entry: "companies", label: "dh", type: "Company", name: "东华物流有限公司", names: [{ kind: "short", surface: "东华物流" }] },
  { entry: "companies", label: "jg", type: "Company", name: "北极光传媒有限公司" },
  { entry: "companies", label: "jx", type: "Company", name: "北极星科技有限公司" },
  { entry: "companies", label: "hy", type: "Company", name: "星衡精工机械（苏州）有限公司", names: [{ kind: "legal", surface: "星衡精工机械（苏州）有限公司" }] },
  { entry: "companies", label: "sh", type: "Company", name: "上海市远景物流有限公司" },
  { entry: "contracts", label: "c9", type: "Contract", name: "激光切割机采购合同", keys: [{ kind: "contract_no", value: "XH-2024-207" }] },
  { entry: "contracts", label: "pol", type: "Policy", name: "差旅费用管理办法", keys: [{ kind: "policy_no", value: "ADM-TRV-002" }] },
  {
    entry: "people", label: "lm", type: "Person", name: "刘明", keys: [{ kind: "employee_id", value: "E3002" }],
    names: [{ kind: "short", surface: "大明" }],
  },
  { entry: "hidden", label: "zw3", type: "Person", name: "张伟", keys: [{ kind: "employee_id", value: "E1003" }] },
  { entry: "many", label: "m1", type: "Department", name: "华南一部" },
  { entry: "many", label: "m2", type: "Department", name: "华南二部" },
  { entry: "many", label: "m3", type: "Department", name: "华南三部" },
  { entry: "many", label: "m4", type: "Department", name: "华南四部" },
  { entry: "many", label: "m5", type: "Department", name: "华南五部" },
]

const ids = new Map<string, string>()
const VISIBLE = ["people", "companies", "contracts", "many"]
const viewer = (names: readonly string[] = VISIBLE): Viewer => ({ tenant: T, scope: readableEntries(names.map((name) => `${T}_${name}`)) })
const found = (outcome: LookupOutcome): readonly (readonly [string, boolean])[] =>
  outcome.entities.map((entity) => [[...ids].find(([, value]) => value === entity.id)?.[0] ?? entity.id, entity.ambiguous] as const)

beforeAll(async () => {
  db = await openDb()
  await seedSpace(db, T, SPACE)
  for (const entry of new Set(entities.map((entity) => entity.entry))) {
    await seedEntry(db, T, SPACE, `${T}_${entry}`, `${T}_${entry}_v1`)
    const written = await writeFixtureEntry(db, T, {
      entry: `${T}_${entry}`, space: SPACE, version: `${T}_${entry}_v1`, kind: "table",
      entities: entities.filter((entity) => entity.entry === entry), claims: [],
    })
    for (const [label, value] of written) ids.set(label, value)
  }
})

afterAll(async () => {
  await db.close()
})

test("one identity read keeps all names and keys without multiplying rows or including a hidden seed", async () => {
  const entry = `${T}_aliases`
  const version = `${entry}_v1`
  await seedEntry(db, T, SPACE, entry, version)
  const aliases = Array.from({ length: VIEW_GROUP_CAP + 1 }, (_, i) => `alias${String(i)}`)
  const extra = await writeFixtureEntry(db, T, {
    entry, space: SPACE, version, claims: [],
    entities: [{
      label: "extra", type: "Person", name: "Wei Zhang",
      names: aliases.map((surface) => ({ kind: "short", surface })),
      keys: [...aliases.map((alias) => ({ kind: "email" as const, value: `${alias}@example.org` })), { kind: "employee_id", value: "E1001" }],
    }],
  })
  const rowsPerRead: number[] = []
  const measured: Queryable = {
    exec: (sql) => db.exec(sql),
    async query<Row>(sql: string, params?: readonly unknown[]) {
      const result = await db.query<Row>(sql, params)
      rowsPerRead.push(result.rows.length)
      return result
    },
  }
  const first = ids.get("zw1") ?? ""
  const second = extra.get("extra") ?? ""
  const identity = await loadViewerIdentity(measured, T, readableEntries([`${T}_people`, entry]), [second, ids.get("zw3") ?? "", first])
  expect(identity.groups).toEqual([{ id: first, members: [first, second] }])
  // Two visible seeds, no expansion, then two entities with one name and key each plus the extra aliases and emails.
  expect(rowsPerRead).toEqual([2, 0, 6 + 2 * aliases.length])
})

describe("names given by the planner or quoted", () => {
  test("a bounded card read rechecks its sources and drops even ambiguity counts if a grant changed", async () => {
    const readable = [`${T}_people`]
    const scope = readableEntries(readable)
    const outcome = await db.transaction((tx) => withCardScope(tx, T, scope, async (bound) => {
      expect(bound).not.toBe(scope)
      const result = await lookupEntities(tx, { tenant: T, scope: bound }, { names: ["张伟", "华东物流"] })
      expect(found(result)).toEqual([["zw1", true], ["zw2", true]])
      readable.length = 0
      return result
    }))
    expect(outcome).toBeUndefined()
    const full = viewer(["people", "hidden"])
    const unrestricted = await db.transaction((tx) => withCardScope(tx, T, full.scope, (bound) =>
      lookupEntities(tx, { tenant: T, scope: bound }, { names: ["张伟"] })))
    expect(unrestricted?.entities).toHaveLength(3)
  })
  test("two people called 张伟 stay two, both marked ambiguous; the hidden third is not counted", async () => {
    const outcome = await lookupEntities(db, viewer(), { names: ["张伟"] })
    expect(found(outcome)).toEqual([["zw1", true], ["zw2", true]])
    expect(outcome.ambiguousProbes).toBe(1)
    expect(found(await lookupEntities(db, viewer(["people", "hidden"]), { names: ["张伟"] })).length).toBe(3)
  })
  test("two 王磊 stay two", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: ["王磊"] }))).toEqual([["wl1", true], ["wl2", true]])
  })
  test("an employee id resolves to exactly one of them", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: ["E1002"] }))).toEqual([["zw2", false]])
  })
  test("an English alias finds the person by the short name", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: ["Kevin Lam"] }))).toEqual([["lx", false]])
    expect(found(await lookupEntities(db, viewer(), { names: ["kevin  lam"] }))).toEqual([["lx", false]])
  })
  test("a short company name finds the full name exactly; the reversed name is another company", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: ["华东物流"] }))).toEqual([["hd", false]])
    expect(found(await lookupEntities(db, viewer(), { names: ["东华物流"] }))).toEqual([["dh", false]])
  })
  test("北极光 never finds 北极星, and the reverse", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: ["北极光"] }))).toEqual([["jg", false]])
    expect(found(await lookupEntities(db, viewer(), { names: ["北极星"] }))).toEqual([["jx", false]])
  })
  test("a shared prefix reaches both and comes back ambiguous, never a guess", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: ["北极"] }))).toEqual([["jg", true], ["jx", true]])
  })
  test("a short name contained in one full name resolves to it", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: ["星衡精工"] }))).toEqual([["hy", false]])
  })
  test("a contract number finds the contract, in any case and spacing", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: ["xh-2024-207"] }))).toEqual([["c9", false]])
  })
  test("a policy number finds the policy, given or in the text", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: ["adm-trv-002"] }))).toEqual([["pol", false]])
    expect(found(await lookupEntities(db, viewer(), { names: [], text: "ADM-TRV-002里住宿上限是多少" }))).toEqual([["pol", false]])
  })
  test(`a piece that reaches more than ${String(MAX_GROUPS_PER_NAME)} entities returns none`, async () => {
    const outcome = await lookupEntities(db, viewer(), { names: ["华南"] })
    expect(outcome.entities).toEqual([])
    expect(outcome.refusedProbes).toBe(1)
  })
  test("nothing for a name with no match, a blank name, or one character", async () => {
    expect((await lookupEntities(db, viewer(), { names: ["南极", " ", "张"] })).entities).toEqual([])
  })
  test("an entity in an entry the caller cannot read is not found by any route", async () => {
    expect(found(await lookupEntities(db, viewer(["companies"]), { names: ["E1003", "张伟"], text: "E1003 张伟" }))).toEqual([])
  })
})

describe("names found in the task text", () => {
  test("name, prefix and key reads never overlap on one transaction connection", async () => {
    let inFlight = 0, peak = 0
    const outcome = await db.transaction((tx) => {
      const measured: Queryable = {
        exec: (sql) => tx.exec(sql),
        async query<Row>(sql: string, params?: readonly unknown[]) {
          inFlight++
          peak = Math.max(peak, inFlight)
          try {
            return await tx.query<Row>(sql, params)
          } finally {
            inFlight--
          }
        },
      }
      return lookupEntities(measured, viewer(), { names: [], text: "华东物流和北极光的合同 XH-2024-207" })
    })
    expect(found(outcome)).toEqual([["c9", false], ["hd", false], ["jg", false]])
    expect(peak).toBe(1)
  })
  test("a stored name in the text, longest at its place", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: [], text: "星衡精工机械（苏州）有限公司是我们的供应商吗？" })))
      .toEqual([["hy", false]])
  })
  test("the hard negatives in a text: each company is found by its own name only", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: [], text: "华东物流的合同什么时候到期" }))).toEqual([["hd", false]])
    expect(found(await lookupEntities(db, viewer(), { names: [], text: "北极星的负责人是谁" }))).toEqual([["jx", false]])
  })
  test("two people with one name in a text are both returned and marked ambiguous", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: [], text: "张伟现在的职位是什么" }))).toEqual([["zw1", true], ["zw2", true]])
  })
  test("identity keys in the text", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: [], text: "合同XH-2024-207谁负责？工号E2002的人呢" })))
      .toEqual(expect.arrayContaining([["c9", false], ["wl2", false]]))
  })
  test("a piece of a person's name is never another person; a piece that starts several names is refused or ambiguous", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: [], text: "华南的销售" }))).toEqual([])
    expect(found(await lookupEntities(db, viewer(), { names: ["伟"] }))).toEqual([])

  })
  test("planner names come first and an entity is returned once", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: ["Kevin Lam"], text: "Kevin Lam和林晓是一个人吗" }))).toEqual([["lx", false]])
  })
})

describe("a person's name inside a longer run of Han text, and short prefixes", () => {
  const partial = (outcome: LookupOutcome): readonly (readonly [string, boolean])[] =>
    outcome.entities.map((entity) => [[...ids].find(([, value]) => value === entity.id)?.[0] ?? entity.id, entity.partial] as const)
  test("张伟 inside 张伟华 is returned marked partial; 张伟 followed by a particle is not", async () => {
    expect(partial(await lookupEntities(db, viewer(), { names: [], text: "张伟华现在的职位是什么" }))).toEqual([["zw1", true], ["zw2", true]])
    expect(partial(await lookupEntities(db, viewer(), { names: [], text: "张伟的职位是什么" }))).toEqual([["zw1", false], ["zw2", false]])
    expect(partial(await lookupEntities(db, viewer(), { names: [], text: "问一下张伟" }))).toEqual([["zw1", false], ["zw2", false]])
  })
  test("a quoted or planner name is whole even when the text also continues it", async () => {
    expect(partial(await lookupEntities(db, viewer(), { names: ["张伟"], text: "张伟华现在的职位是什么" }))).toEqual([["zw1", false], ["zw2", false]])
  })
  test("a person's short name inside a longer word is partial too", async () => {
    expect(partial(await lookupEntities(db, viewer(), { names: [], text: "大明湖的门票多少钱" }))).toEqual([["lm", true]])
  })
  test("a three-character piece that the text runs on past does not find a longer company name; four characters do", async () => {
    expect(found(await lookupEntities(db, viewer(), { names: [], text: "上海市场部的负责人是谁" }))).toEqual([])
    expect(found(await lookupEntities(db, viewer(), { names: [], text: "上海市远景的合同什么时候到期" }))).toEqual([["sh", false]])
  })
})

describe("limits count identity groups, never rows", () => {
  const BIG = ["zm_late", ...Array.from({ length: 20 }, (_, index) => `zm_${String(index)}`), "fin", "rd"]
  const bigViewer = (): Viewer => viewer([...VISIBLE, ...BIG])
  beforeAll(async () => {
    const write = async (entry: string, list: readonly FixtureEntity[]): Promise<void> => {
      await seedEntry(db, T, SPACE, `${T}_${entry}`, `${T}_${entry}_v1`)
      const written = await writeFixtureEntry(db, T, { entry: `${T}_${entry}`, space: SPACE, version: `${T}_${entry}_v1`, kind: "table", entities: list, claims: [] })
      for (const [label, value] of written) if (!ids.has(label)) ids.set(label, value)
    }
    // One 周敏 (E4001) named in twenty files, written first; another 周敏 (E4002) in one later file.
    for (let index = 0; index < 20; index += 1) await write(`zm_${String(index)}`, [{ label: "zm1", type: "Person", name: "周敏", keys: [{ kind: "employee_id", value: "E4001" }] }])
    await write("zm_late", [{ label: "zm2", type: "Person", name: "周敏", keys: [{ kind: "employee_id", value: "E4002" }] }])
    // A department name with more rows than a probe reads, and one with fewer that still fills the group cap with 周敏.
    await write("fin", Array.from({ length: SEEDS_PER_PROBE + 5 }, (_, index) => ({ label: `fin${String(index)}`, type: "Department", name: "财务部" })))
    await write("rd", Array.from({ length: VIEW_GROUP_CAP - 20 }, (_, index) => ({ label: `rd${String(index)}`, type: "Department", name: "研发部" })))
  })
  test("one person in twenty files and another with the same name in one later file are two, marked ambiguous", async () => {
    const outcome = await lookupEntities(db, bigViewer(), { names: ["周敏"] })
    expect(found(outcome)).toEqual([["zm1", true], ["zm2", true]])
    expect(outcome.entities.find((entity) => ids.get("zm1") === entity.id)?.members).toBe(20)
  })
  test("a name reaching more rows than a probe reads is refused, not cut", async () => {
    const outcome = await lookupEntities(db, bigViewer(), { names: ["财务部"] })
    expect(outcome.entities).toEqual([])
    expect(outcome.refusedProbes).toBe(1)
  })
  test("when a graph exceeds the card cache limit every lookup uses the full predicate", async () => {
    const full = bigViewer()
    const result = await db.transaction((tx) => withCardScope(tx, T, full.scope, (bound) => {
      expect(bound).toBe(full.scope)
      return lookupEntities(tx, { tenant: T, scope: bound }, { names: ["周敏", "财务部"] })
    }))
    expect(result?.refusedProbes).toBe(1)
    expect(result?.ambiguousProbes).toBe(1)
  })
  test("one exact-name read preserves input order, visibility and a separate limit for every name", async () => {
    let reads = 0
    const measured: Queryable = {
      exec: (sql) => db.exec(sql),
      query<Row>(sql: string, params?: readonly unknown[]) {
        if (sql.includes("/* ontology-lookup-names */")) reads++
        return db.query<Row>(sql, params)
      },
    }
    const outcome = await lookupEntities(measured, bigViewer(), { names: ["华东物流", "财务部", "张伟", "Kevin Lam", "华东物流"] })
    expect(found(outcome)).toEqual([["hd", false], ["zw1", true], ["zw2", true], ["lx", false]])
    expect(outcome.refusedProbes).toBe(1)
    expect(outcome.ambiguousProbes).toBe(1)
    expect(reads).toBe(1)
  })
  test("in a text, a name with many rows takes no other name's place", async () => {
    const outcome = await lookupEntities(db, bigViewer(), { names: [], text: "财务部的周敏是谁" })
    expect(found(outcome)).toEqual([["zm1", true], ["zm2", true]])
    expect(outcome.refusedProbes).toBe(1)
  })
  test("seeds beyond the group cap are grouped per name, so the second 周敏 is still seen", async () => {
    const outcome = await lookupEntities(db, bigViewer(), { names: [], text: "研发部的周敏是谁" })
    expect(found(outcome)).toEqual([["zm1", true], ["zm2", true]])
    // 研发部: one department row per entity, none grouped, so too many groups to answer with.
    expect(outcome.refusedProbes).toBe(1)
  })
})
