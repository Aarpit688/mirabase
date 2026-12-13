import { expect, test } from "vitest"

import { resolveIdentity, type IdentityCandidate, type ManualDecision } from "./identity.js"

const person = (id: string, seq: number, keys: IdentityCandidate["keys"] = [], name = "张伟"): IdentityCandidate => ({
  id, type: "Person", seq, names: [{ kind: "name", nameKey: name }], keys,
})
const company = (id: string, seq: number, names: IdentityCandidate["names"], keys: IdentityCandidate["keys"] = []): IdentityCandidate => ({
  id, type: "Company", seq, names, keys,
})
const groupsOf = (candidates: readonly IdentityCandidate[], manual: readonly ManualDecision[] = []): string[][] =>
  resolveIdentity(candidates, manual).groups.map((group) => [...group.members])

test("key@1: the same identity key joins; the group is named by its lowest seq", () => {
  const result = resolveIdentity([person("b", 2, [{ kind: "employee_id", value: "E1023" }]), person("a", 1, [{ kind: "employee_id", value: "E1023" }])])
  expect(result.groups).toEqual([{ id: "a", members: ["a", "b"] }])
  expect(result.applied).toEqual([{ a: "a", b: "b", rule: "key@1" }])
  expect(result.groupOf.get("b")).toBe("a")
})

test("two people named 张伟 without a shared key stay two; different employee ids veto any join", () => {
  expect(groupsOf([person("a", 1), person("b", 2)])).toEqual([["a"], ["b"]])
  // a and c share an email; c and b share an email; a and b hold different employee ids: the veto keeps a and b apart.
  const a = person("a", 1, [{ kind: "employee_id", value: "E1" }, { kind: "email", value: "x@example.com" }])
  const c = person("c", 2, [{ kind: "email", value: "x@example.com" }, { kind: "email", value: "y@example.com" }])
  const b = person("b", 3, [{ kind: "employee_id", value: "E2" }, { kind: "email", value: "y@example.com" }])
  const result = resolveIdentity([a, b, c])
  expect(result.groups.map((group) => group.members)).toEqual([["a", "c"], ["b"]])
  expect(result.vetoed).toEqual([{ a: "c", b: "b", rule: "key@1" }])
})

test("vetoes hold in every input order", () => {
  const items = [
    person("a", 1, [{ kind: "employee_id", value: "E1" }, { kind: "email", value: "x@example.com" }]),
    person("c", 2, [{ kind: "email", value: "x@example.com" }, { kind: "email", value: "y@example.com" }]),
    person("b", 3, [{ kind: "employee_id", value: "E2" }, { kind: "email", value: "y@example.com" }]),
  ]
  const permutations = (list: readonly IdentityCandidate[]): IdentityCandidate[][] =>
    list.length <= 1 ? [[...list]] : list.flatMap((item, index) => permutations([...list.slice(0, index), ...list.slice(index + 1)]).map((rest) => [item, ...rest]))
  for (const order of permutations(items)) expect(groupsOf(order)).toEqual([["a", "c"], ["b"]])
})

test("legal-name@1 and defined-name@1 join companies; a different credit code vetoes a legal-name join", () => {
  const legal = company("c1", 1, [{ kind: "legal", nameKey: "苏州华东联运物流有限公司" }])
  const short = company("c2", 2, [{ kind: "short", nameKey: "华东物流" }, { kind: "defined", nameKey: "华东物流", definedFor: "苏州华东联运物流有限公司" }])
  const sameLegal = company("c3", 3, [{ kind: "legal", nameKey: "苏州华东联运物流有限公司" }])
  const result = resolveIdentity([legal, short, sameLegal])
  expect(result.groups.map((group) => group.members)).toEqual([["c1", "c2", "c3"]])
  // c2's definition names c1's and c3's legal name, so both join by definition before the legal-name rule runs.
  expect(result.applied.map((edge) => edge.rule)).toEqual(["defined-name@1", "defined-name@1"])
  expect(resolveIdentity([legal, sameLegal]).applied.map((edge) => edge.rule)).toEqual(["legal-name@1"])

  const one = company("k1", 1, [{ kind: "legal", nameKey: "上海东华物流有限公司" }], [{ kind: "credit_code", value: "91310115MAD8QW3R5C" }])
  const other = company("k2", 2, [{ kind: "legal", nameKey: "上海东华物流有限公司" }], [{ kind: "credit_code", value: "91320594MAEXK27Q1A" }])
  expect(groupsOf([one, other])).toEqual([["k1"], ["k2"]])
  // A short name alone joins nothing.
  expect(groupsOf([company("s1", 1, [{ kind: "short", nameKey: "华东物流" }]), company("s2", 2, [{ kind: "short", nameKey: "华东物流" }])])).toEqual([["s1"], ["s2"]])
})

test("manual decisions: same_as wins over a key veto; different_from blocks rules; types and invisible ids are ignored", () => {
  const a = person("a", 1, [{ kind: "employee_id", value: "E1" }])
  const b = person("b", 2, [{ kind: "employee_id", value: "E2" }])
  expect(groupsOf([a, b], [{ kind: "same_as", subject: "a", object: "b" }])).toEqual([["a", "b"]])
  const c = person("c", 3, [{ kind: "employee_id", value: "E1" }])
  expect(groupsOf([a, c], [{ kind: "different_from", subject: "a", object: "c" }])).toEqual([["a"], ["c"]])
  const firm = company("f", 4, [{ kind: "legal", nameKey: "x 有限公司" }])
  expect(groupsOf([a, firm], [{ kind: "same_as", subject: "a", object: "f" }])).toEqual([["a"], ["f"]])
  expect(groupsOf([a], [{ kind: "same_as", subject: "a", object: "hidden" }])).toEqual([["a"]])
})

test("merge then split: two 张伟 joined by the owner and parted again are two", () => {
  const a = person("a", 1), b = person("b", 2)
  expect(groupsOf([a, b], [{ kind: "same_as", subject: "a", object: "b" }])).toEqual([["a", "b"]])
  // The split reverts the same_as (it is no longer active) and records different_from.
  expect(groupsOf([a, b], [{ kind: "different_from", subject: "a", object: "b" }])).toEqual([["a"], ["b"]])
})

test("an edge depends only on its two ends: a hidden entity neither adds nor removes a join between two visible ones", () => {
  const a = company("a", 1, [{ kind: "legal", nameKey: "华东物流有限公司" }])
  const b = company("b", 3, [{ kind: "legal", nameKey: "华东物流有限公司" }])
  const hidden = company("h", 2, [{ kind: "legal", nameKey: "华东物流有限公司" }], [{ kind: "credit_code", value: "91310115MAD8QW3R5C" }])
  expect(groupsOf([a, b])).toEqual([["a", "b"]])
  expect(groupsOf([a, hidden, b]).find((group) => group.includes("a"))).toContain("b")
  expect(() => resolveIdentity([a, a])).toThrow(/twice/u)
})
