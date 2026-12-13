import { afterAll, beforeAll, describe, expect, test } from "vitest"

import type { Db } from "../db/db-contract.js"
import { openDb } from "../db/db.js"
import { entityCard, type CardGroup } from "./card.js"
import { readableEntries, seedEntry, seedSpace, testTenant } from "./ontology-db-test-support.js"
import type { Viewer } from "./viewer.js"
import { writeFixtureEntry, type FixtureEntity, type FixtureEntry } from "./viewer-test-support.js"

/**
 * Policy rules on cards, against the database: two versions of one policy (one policy number) are one entity whose rule
 * in force is the later version's (v3 500 → v4 600); a department supplement based on the policy that still says 500
 * shows the rule overridden, with the policy's current rule beside it; and only what the caller can read decides.
 */

const T = testTenant("tenant-policy")
const SPACE = `${T}_s`
let db: Db

const POLICY = (label: string): FixtureEntity => ({ label, type: "Policy", name: "差旅与费用报销制度", keys: [{ kind: "policy_no", value: "POL-FIN-003" }] })
const SUPPLEMENT: FixtureEntity = { label: "s", type: "Policy", name: "销售部差旅补充细则", keys: [{ kind: "policy_no", value: "SAL-RULE-2026-02" }] }
const LATER: FixtureEntity = { label: "l", type: "Policy", name: "市场部差旅补充细则", keys: [{ kind: "policy_no", value: "MKT-RULE-2026-11" }] }
const WIDE: FixtureEntity = { label: "w", type: "Policy", name: "采购部审批补充细则", keys: [{ kind: "policy_no", value: "PUR-RULE-2026-03" }] }
const APPROVAL = { rule: "approval|差旅|(30000,)" }
const RULE = { rule: "limit|住宿|一线" }

const entry = (name: string, fixture: Omit<FixtureEntry, "entry" | "space" | "version">): FixtureEntry => ({
  entry: `${T}_${name}`, space: SPACE, version: `${T}_${name}_v1`, kind: "contract", ...fixture,
})

const ids = new Map<string, string>()
const viewer = (...names: readonly string[]): Viewer => ({ tenant: T, scope: readableEntries(names.map((name) => `${T}_${name}`)) })
const limit = (groups: readonly CardGroup[]): CardGroup | undefined => groups.find((group) => group.predicate === "limit_rule")

beforeAll(async () => {
  db = await openDb()
  await seedSpace(db, T, SPACE)
  const fixtures = [
    entry("v3", { entities: [POLICY("p")], claims: [{ s: "p", p: "limit_rule", v: "500元", q: RULE, validFrom: "2025-03-01" }, { s: "p", p: "limit_rule", v: "100元", q: { rule: "limit|伙食|" }, validFrom: "2025-03-01" }] }),
    entry("v4", { entities: [POLICY("p")], claims: [
      { s: "p", p: "limit_rule", v: "600元", q: RULE, validFrom: "2026-10-01" },
      { s: "p", p: "approval_rule", v: "运营副总裁", q: APPROVAL, validFrom: "2026-10-01" },
    ] }),
    // Issued after v4 took effect and saying 550: a deliberate local rule or a stale one; not decided.
    entry("later", {
      entities: [LATER, POLICY("parent")],
      claims: [{ s: "l", p: "limit_rule", v: "550元", q: RULE, docIssuedAt: "2026-11-20" }, { s: "l", p: "based_on", o: "parent" }],
    }),
    // More rules than one card page: `based_on` sorts after them and falls outside the page.
    entry("wide", {
      entities: [WIDE, POLICY("parent")],
      claims: [
        ...Array.from({ length: 45 }, (_, index) => ({ s: "w", p: "approval_rule", v: "部门经理", q: { rule: `approval|物料${String(index)}|(0,5000]` }, docIssuedAt: "2026-03-01" })),
        { s: "w", p: "approval_rule", v: "财务总监", q: APPROVAL, docIssuedAt: "2026-03-01" },
        { s: "w", p: "based_on", o: "parent" },
      ],
    }),
    entry("sup", {
      entities: [SUPPLEMENT, POLICY("parent")],
      claims: [{ s: "s", p: "limit_rule", v: "500元", q: RULE, docIssuedAt: "2026-04-15" }, { s: "s", p: "based_on", o: "parent" }],
    }),
  ]
  for (const fixture of fixtures) {
    await seedEntry(db, T, SPACE, fixture.entry, fixture.version)
    const written = await writeFixtureEntry(db, T, fixture)
    for (const [label, value] of written) ids.set(`${fixture.entry}:${label}`, value)
  }
})

afterAll(async () => {
  await db.close()
})

const id = (name: string, label: string): string => ids.get(`${T}_${name}:${label}`) ?? ""
const AT = "2026-12-12"

describe("policy rules on cards", () => {
  test("two versions of one policy are one entity; the later version's rule is in force, the earlier one's are superseded", async () => {
    const card = await entityCard(db, viewer("v3", "v4"), id("v4", "p"), { validAt: AT, includeHistory: true })
    expect(card.counts.members).toBe(2)
    const rule = limit(card.values.filter((group) => group.qualifier_key === "rule=limit|住宿|一线"))
    expect(rule?.claims.map((claim) => claim.value)).toEqual([{ type: "money", amount: "600.00", currency: "CNY" }])
    expect(rule?.history?.map((claim) => [claim.status, claim.value])).toEqual([["superseded", { type: "money", amount: "500.00", currency: "CNY" }]])
    // A rule v4 no longer states is not in force either.
    const meal = card.values.find((group) => group.qualifier_key === "rule=limit|伙食|")
    expect(meal?.claims ?? []).toEqual([])
    // Before v4 takes effect, v3 is in force.
    const before = await entityCard(db, viewer("v3", "v4"), id("v4", "p"), { validAt: "2026-06-01" })
    expect(limit(before.values.filter((group) => group.qualifier_key === "rule=limit|住宿|一线"))?.claims.map((claim) => claim.value)).toEqual([{ type: "money", amount: "500.00", currency: "CNY" }])
  })

  test("a supplement that still says 500 is overridden by the policy's 600, shown beside it", async () => {
    const card = await entityCard(db, viewer("v3", "v4", "sup"), id("sup", "s"), { validAt: AT })
    const rule = limit(card.values)
    expect(rule?.status).toBe("overridden")
    expect(rule?.claims.map((claim) => [claim.status, claim.value])).toEqual([["overridden", { type: "money", amount: "500.00", currency: "CNY" }]])
    expect(rule?.overridden_by?.map((claim) => [claim.value, claim.source.entry_id])).toEqual([[{ type: "money", amount: "600.00", currency: "CNY" }, `${T}_v4`]])
  })

  test("what the caller cannot read does not decide: without v4 the supplement agrees with v3 and is current", async () => {
    const card = await entityCard(db, viewer("v3", "sup"), id("sup", "s"), { validAt: AT })
    const rule = limit(card.values)
    expect(rule?.status).toBe("current")
    expect(rule?.overridden_by).toBeUndefined()
    expect(JSON.stringify(card)).not.toContain(`${T}_v4`)
  })

  test("a supplement issued after the policy's rule that differs is a conflict: the policy's rule is not shown as in force", async () => {
    const card = await entityCard(db, viewer("v3", "v4", "later"), id("later", "l"), { validAt: AT })
    const rule = limit(card.values)
    expect(rule?.status).toBe("conflict")
    expect(rule?.claims.map((claim) => claim.status)).toEqual(["conflict"])
    expect(rule?.overridden_by?.map((claim) => [claim.status, claim.value])).toEqual([["conflict", { type: "money", amount: "600.00", currency: "CNY" }]])
  })

  test("a capped card still reads its based_on, so a rule the policy overrides is not served as current", async () => {
    const card = await entityCard(db, viewer("v3", "v4", "wide"), id("wide", "w"), { validAt: AT })
    expect(card.capped).toBe(true)
    const approval = card.values.find((group) => group.predicate === "approval_rule" && group.qualifier_key === "rule=approval|差旅|(30000,)")
    expect(approval?.status).toBe("overridden")
    expect(approval?.overridden_by?.map((claim) => claim.value)).toEqual([{ type: "string", text: "运营副总裁" }])
  })
})
