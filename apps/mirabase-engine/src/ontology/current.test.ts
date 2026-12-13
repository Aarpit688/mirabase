import { describe, expect, test } from "vitest"

import { claimVerification, currentValues, type CurrentClaim } from "./current.js"

const claim = (overrides: Partial<CurrentClaim> & Pick<CurrentClaim, "id" | "entryId">): CurrentClaim => ({
  subject: "C", predicate: "expiry_date", valueKey: "d:2026-06-30", qualifierKey: "", polarity: "positive", modality: "stated",
  statedStatus: "current", validationStatus: "accepted", extractorKind: "contract", ...overrides,
})

/** A relation claim: an object and no value key. */
const relation = (overrides: Partial<CurrentClaim> & Pick<CurrentClaim, "id" | "entryId">): CurrentClaim => {
  const { valueKey: _value, ...rest } = claim(overrides)
  return rest
}

const amends = (entryId: string, docIssuedAt?: string): CurrentClaim =>
  relation({ id: `amends_${entryId}`, entryId, subject: `self_${entryId}`, predicate: "amends", object: "C", ...(docIssuedAt === undefined ? {} : { docIssuedAt }) })

const AT = "2026-01-15"

test("served claims: pending, unbound, rejected and closed are never served; confirmed and confirmed tables are verified", () => {
  expect(claimVerification(claim({ id: "a", entryId: "e" }))).toBe("unverified")
  expect(claimVerification(claim({ id: "a", entryId: "e", reviewState: "confirmed" }))).toBe("verified")
  expect(claimVerification(claim({ id: "a", entryId: "e", extractorKind: "table", mappingConfirmed: true }))).toBe("verified")
  expect(claimVerification(claim({ id: "a", entryId: "e", validationStatus: "pending" }))).toBe("not_served")
  expect(claimVerification(claim({ id: "a", entryId: "e", validationStatus: "unbound" }))).toBe("not_served")
  expect(claimVerification(claim({ id: "a", entryId: "e", reviewState: "rejected" }))).toBe("not_served")
  expect(claimVerification(claim({ id: "a", entryId: "e", recordedTo: "2026-01-01T00:00:00Z" }))).toBe("not_served")
  const groups = currentValues([claim({ id: "a", entryId: "e", validationStatus: "pending" }), claim({ id: "b", entryId: "e", valueKey: "d:2027-01-01" })], { validAt: AT })
  expect(groups[0]?.claims.map((item) => item.id)).toEqual(["b"])
  expect(currentValues([claim({ id: "b", entryId: "e" })], { validAt: AT, verifiedOnly: true })).toEqual([])
})

test("an amendment supersedes the original's value; the later-dated amendment wins; undated disagreeing ones conflict", () => {
  const original = claim({ id: "orig", entryId: "e_orig" })
  const a1 = claim({ id: "a1", entryId: "e_a1", valueKey: "d:2027-06-30" })
  const a2 = claim({ id: "a2", entryId: "e_a2", valueKey: "d:2028-06-30" })
  const one = currentValues([original, a1, amends("e_a1", "2026-03-02")], { validAt: AT })
  expect(one).toHaveLength(1)
  expect(one[0]).toMatchObject({ status: "current", claims: [{ id: "a1" }] })
  expect(one[0]?.history).toEqual([{ claim: original, status: "superseded" }])
  const two = currentValues([original, a1, a2, amends("e_a1", "2026-03-02"), amends("e_a2", "2026-09-01")], { validAt: AT })
  expect(two[0]?.claims.map((item) => item.id)).toEqual(["a2"])
  const undated = currentValues([original, a1, a2, amends("e_a1"), amends("e_a2")], { validAt: AT })
  expect(undated[0]).toMatchObject({ status: "conflict" })
  expect(undated[0]?.claims.map((item) => item.id).sort()).toEqual(["a1", "a2"])
  // An amendment the caller cannot read is not an input: the original stays current.
  expect(currentValues([original], { validAt: AT })[0]?.claims.map((item) => item.id)).toEqual(["orig"])
})

test("planned, negative and superseded-in-source claims and ended windows are history, never current", () => {
  const groups = currentValues([
    claim({ id: "plan", entryId: "e", valueKey: "d:2027-01-01", modality: "planned" }),
    claim({ id: "not", entryId: "e", valueKey: "d:2027-02-01", polarity: "negative" }),
    claim({ id: "old", entryId: "e", valueKey: "d:2026-01-01", statedStatus: "superseded_in_source" }),
    claim({ id: "ended", entryId: "e", valueKey: "d:2025-12-31", validTo: "2026-01-01" }),
    claim({ id: "now", entryId: "e" }),
  ], { validAt: AT })
  expect(groups[0]?.claims.map((item) => item.id)).toEqual(["now"])
  expect(groups[0]?.history.map((item) => [item.claim.id, item.status])).toEqual([
    ["plan", "not_current"], ["not", "not_current"], ["old", "not_current"], ["ended", "ended"],
  ])
})

test("a confirmed table beats a document; the later stated valid_from wins; otherwise two values conflict", () => {
  const table = claim({ id: "t", entryId: "e_t", extractorKind: "table", mappingConfirmed: true, valueKey: "d:2026-12-31" })
  expect(currentValues([claim({ id: "d", entryId: "e_d" }), table], { validAt: AT })[0]?.claims.map((item) => item.id)).toEqual(["t"])
  const title = (id: string, value: string, validFrom?: string) => claim({
    id, entryId: `e_${id}`, subject: "P", predicate: "title", valueKey: `s:${value}`, ...(validFrom === undefined ? {} : { validFrom }),
  })
  expect(currentValues([title("x", "经理", "2025-01-01"), title("y", "总监", "2026-01-01")], { validAt: AT })[0]?.claims.map((item) => item.id)).toEqual(["y"])
  expect(currentValues([title("x", "经理", "2025-01-01"), title("y", "总监")], { validAt: AT })[0]).toMatchObject({ status: "conflict" })
  expect(currentValues([title("x", "经理"), title("y", "经理")], { validAt: AT })[0]).toMatchObject({ status: "current" })
})

test("two people responsible for one contract in one category are a conflict for both", () => {
  const responsible = (id: string, subject: string) => relation({ id, entryId: `e_${id}`, subject, predicate: "responsible_for", object: "C", qualifierKey: "category=renewal" })
  const groups = currentValues([responsible("r1", "P1"), responsible("r2", "P2")], { validAt: AT })
  expect(groups.map((group) => [group.subject, group.status])).toEqual([["P1", "conflict"], ["P2", "conflict"]])
  expect(currentValues([responsible("r1", "P1")], { validAt: AT })[0]?.status).toBe("current")
})

test("an amendment of the contract that names a new responsible person replaces the old one, decided per object", () => {
  const responsible = (id: string, entryId: string, subject: string) =>
    relation({ id, entryId, subject, predicate: "responsible_for", object: "C", qualifierKey: "category=renewal" })
  // The original contract (e_orig) names P1; the amendment (e_amend, which amends C) names P2.
  const groups = currentValues([responsible("r1", "e_orig", "P1"), responsible("r2", "e_amend", "P2"), amends("e_amend", "2026-01-01")], { validAt: AT })
  const p1 = groups.find((group) => group.subject === "P1")
  const p2 = groups.find((group) => group.subject === "P2")
  expect(p1).toMatchObject({ status: "current", claims: [] })
  expect(p1?.history).toEqual([{ claim: expect.objectContaining({ id: "r1" }) as unknown, status: "superseded" }])
  expect(p2).toMatchObject({ status: "current", claims: [expect.objectContaining({ id: "r2" })] })
  // Another category of the same contract is not replaced, and another contract's responsibility is not touched.
  const other = currentValues([
    responsible("r1", "e_orig", "P1"), relation({ id: "r3", entryId: "e_orig", subject: "P1", predicate: "responsible_for", object: "D", qualifierKey: "category=renewal" }),
    relation({ id: "r4", entryId: "e_amend", subject: "P2", predicate: "responsible_for", object: "C", qualifierKey: "category=execution" }), amends("e_amend"),
  ], { validAt: AT })
  expect(other.filter((group) => group.status === "current").flatMap((group) => group.claims.map((item) => item.id)).toSorted()).toEqual(["r1", "r3", "r4"])
  // Without the amendment, the two are a conflict as before.
  const clash = currentValues([responsible("r1", "e_orig", "P1"), responsible("r2", "e_amend", "P2")], { validAt: AT })
  expect(clash.map((group) => group.status)).toEqual(["conflict", "conflict"])
  // A planned replacement does not replace anyone.
  const planned = currentValues([responsible("r1", "e_orig", "P1"), { ...responsible("r2", "e_amend", "P2"), modality: "planned" as const }, amends("e_amend")], { validAt: AT })
  expect(planned.find((group) => group.subject === "P1")?.claims.map((item) => item.id)).toEqual(["r1"])
})

describe("policy rules", () => {
  const rule = (id: string, entryId: string, subject: string, valueKey: string, validFrom: string | undefined, qualifierKey = "rule=limit|住宿|一线"): CurrentClaim =>
    claim({ id, entryId, subject, predicate: "limit_rule", valueKey, qualifierKey, ...(validFrom === undefined ? {} : { validFrom }) })
  const basedOn = (entryId: string, subject: string, parent: string): CurrentClaim =>
    relation({ id: `based_${entryId}`, entryId, subject, predicate: "based_on", object: parent })

  test("the version in force replaces the earlier version's rules, restated or not", () => {
    const v3 = rule("v3", "e_v3", "P", "m:500", "2025-03-01")
    const v3Only = rule("v3b", "e_v3", "P", "m:300", "2025-03-01", "rule=limit|伙食|")
    const v4 = rule("v4", "e_v4", "P", "m:600", "2026-10-01")
    const now = currentValues([v3, v3Only, v4], { validAt: "2026-12-12" })
    expect(now.find((group) => group.qualifierKey === "rule=limit|住宿|一线")).toMatchObject({ status: "current", claims: [{ id: "v4" }], history: [{ claim: { id: "v3" }, status: "superseded" }] })
    expect(now.find((group) => group.qualifierKey === "rule=limit|伙食|")).toMatchObject({ claims: [], history: [{ claim: { id: "v3b" }, status: "superseded" }] })
    // Before v4 took effect, v3 is in force.
    expect(currentValues([v3, v3Only, v4], { validAt: "2026-06-01" }).find((group) => group.qualifierKey === "rule=limit|住宿|一线"))
      .toMatchObject({ status: "current", claims: [{ id: "v3" }] })
  })

  test("a supplement that still says 500 is overridden by its policy's later 600, not current", () => {
    const groups = currentValues([
      rule("v3", "e_v3", "P", "m:500", "2025-03-01"), rule("v4", "e_v4", "P", "m:600", "2026-10-01"),
      { ...rule("s", "e_s", "S", "m:500", undefined), docIssuedAt: "2026-04-15" }, basedOn("e_s", "S", "P"),
    ], { validAt: "2026-12-12" })
    expect(groups.find((group) => group.subject === "S" && group.predicate === "limit_rule"))
      .toMatchObject({ status: "overridden", claims: [{ id: "s" }], overriddenBy: [{ id: "v4" }] })
    expect(groups.find((group) => group.subject === "P" && group.predicate === "limit_rule")).toMatchObject({ status: "current", claims: [{ id: "v4" }] })
  })

  test("a supplement issued after the policy that differs is a conflict; one that agrees is current", () => {
    const later = currentValues([
      rule("v4", "e_v4", "P", "m:600", "2026-10-01"), { ...rule("s", "e_s", "S", "m:500", undefined), docIssuedAt: "2026-11-01" }, basedOn("e_s", "S", "P"),
    ], { validAt: "2026-12-12" })
    expect(later.find((group) => group.subject === "S" && group.predicate === "limit_rule")).toMatchObject({ status: "conflict", overriddenBy: [{ id: "v4" }] })
    const same = currentValues([
      rule("v4", "e_v4", "P", "m:600", "2026-10-01"), rule("s", "e_s", "S", "m:600", "2026-04-15"), basedOn("e_s", "S", "P"),
    ], { validAt: "2026-12-12" })
    expect(same.find((group) => group.subject === "S" && group.predicate === "limit_rule")).toMatchObject({ status: "current" })
  })

  test("when the policy's own rule is a conflict, a supplement's differing rule is a conflict too, never served alone", () => {
    // Two undated documents of one policy disagree (600 and 700): nothing decides the policy, so nothing decides the supplement.
    const groups = currentValues([
      rule("pa", "e_pa", "P", "m:600", undefined), rule("pb", "e_pb", "P", "m:700", undefined),
      { ...rule("s", "e_s", "S", "m:500", undefined), docIssuedAt: "2026-04-15" }, basedOn("e_s", "S", "P"),
    ], { validAt: "2026-12-12" })
    expect(groups.find((group) => group.subject === "P" && group.predicate === "limit_rule")).toMatchObject({ status: "conflict" })
    expect(groups.find((group) => group.subject === "S" && group.predicate === "limit_rule"))
      .toMatchObject({ status: "conflict", claims: [{ id: "s" }], overriddenBy: [{ id: "pa" }, { id: "pb" }] })
  })

  test("a supplement whose own rule is a conflict stays a conflict even when the policy's rule is later", () => {
    const groups = currentValues([
      rule("v4", "e_v4", "P", "m:600", "2026-10-01"),
      rule("s1", "e_s", "S", "m:500", undefined), rule("s2", "e_s2", "S", "m:550", undefined),
      basedOn("e_s", "S", "P"),
    ], { validAt: "2026-12-12" })
    const supplement = groups.find((group) => group.subject === "S" && group.predicate === "limit_rule")
    expect(supplement?.status).toBe("conflict")
    expect(supplement?.claims.map((item) => item.id).toSorted()).toEqual(["s1", "s2"])
  })
})
