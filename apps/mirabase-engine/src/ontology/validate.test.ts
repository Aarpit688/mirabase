import { describe, expect, test } from "vitest"

import { CORE_ONTOLOGY, isSubtypeOf, ontologyProblems, predicateFor, typeLineage } from "./core-ontology.js"
import type { Ontology } from "./model.js"
import { normalizeIdentityKey, qualifierKey, validateClaim, validateEntry, type ClaimDraft } from "./validate.js"

const person = (ref: string) => ({ ref, type: "Person" })
const company = (ref: string) => ({ ref, type: "Company" })
const contract = (ref: string) => ({ ref, type: "Contract" })

describe("the core ontology", () => {
  test("is a valid declaration", () => {
    expect(ontologyProblems(CORE_ONTOLOGY)).toEqual([])
  })

  test("the structural checks find what is wrong", () => {
    const broken: Ontology = {
      module: "x", version: 1,
      types: [{ name: "A", parent: "B", identityKeys: [], labels: { zh: [], en: [] }, coverage: "extracted" }],
      predicates: [{
        kind: "relation", name: "r", domain: ["A"], range: ["Z"], cardinality: "inverse_single", timeVarying: false,
        qualifiers: {}, labels: { zh: [], en: [] }, coverage: "extracted",
      }],
    }
    expect(ontologyProblems(broken)).toEqual([
      "type A: unknown parent B",
      "relation r: unknown range Z",
      "relation r: inverse_single needs singlePer",
    ])
  })

  test("subtypes, lineage and predicates by subject type", () => {
    expect(typeLineage("Company")).toEqual(["Company", "Organization"])
    expect(isSubtypeOf("Department", "Organization")).toBe(true)
    expect(isSubtypeOf("Person", "Organization")).toBe(false)
    // `title` of a Person is a job title (per organisation); of a Contract, its name.
    expect(predicateFor("title", "Person")?.kind === "property" && predicateFor("title", "Person")?.singlePer).toBe("org")
    expect(predicateFor("title", "Contract")?.singlePer).toBeUndefined()
  })
})

describe("per-claim rules", () => {
  test.each([
    [person("p"), "email", " Kai@Example.org ", "kai@example.org"],
    [contract("c"), "contract_no", " ab 007 ", "AB007"],
    [company("a"), "credit_code", "91310000ma1fl 0000x", "91310000MA1FL0000X"],
    [person("p"), "employee_id", " e001 ", "e001"],
  ] as const)("validates raw and structured identity values alike for %s %s", (subject, predicate, text, canonical) => {
    const raw = validateClaim({ subject, predicate, value: text })
    const structured = validateClaim({ subject, predicate, value: { type: "string", text } })
    expect(raw).toMatchObject({ status: "valid", claim: { value: { text: canonical } } })
    expect(structured).toEqual(raw)
  })

  test("compares valid business times across offsets and accepts a leap day", () => {
    const claim = { subject: person("p"), predicate: "reports_to", object: person("m") }
    expect(validateClaim({ ...claim, validFrom: "2024-02-29", validTo: "2024-03-01T07:00:00+08:00" }).status).toBe("valid")
    expect(validateClaim({ ...claim, validFrom: "2024-02-29", validTo: "2024-02-29T06:00:00+08:00" }).status).toBe("invalid")
  })

  test.each([
    "0000-01-01", "2024-01-01T12:00:00+16:00", "2024-01-01T12:00:00-20:00",
    "2024-01-01T12:00:00.000001Z", "2024-01-01T12:00:00.1234+02:00",
    "0001-01-01T00:00:00+01:00", "9999-12-31T23:59:59-01:00",
  ])("rejects a bound that cannot round-trip through the store and card: %s", (bound) => {
    const draft = { subject: person("p"), predicate: "title", value: "Director" }
    expect(validateClaim({ ...draft, validFrom: bound }).status).toBe("invalid")
    expect(validateClaim({ ...draft, validTo: bound }).status).toBe("invalid")
  })

  test("millisecond windows remain distinct across offsets and trailing zeroes", () => {
    const draft = { subject: person("p"), predicate: "title", value: "Director" }
    const start = "2024-01-01T12:00:00.123000+02:00"
    const end = "2024-01-01T10:00:00.124Z"
    expect(validateClaim({ ...draft, validFrom: start, validTo: end }).status).toBe("valid")
    expect(validateClaim({ ...draft, validFrom: end, validTo: start }).status).toBe("invalid")
    expect(validateEntry([{ ...draft, validTo: end }, { ...draft, value: "Manager", validFrom: start }]).rejected).toHaveLength(2)
  })

  test("a valid property claim is normalized, with canonical keys", () => {
    const check = validateClaim({ subject: contract("c1"), predicate: "amount", value: "人民币壹佰万元整", qualifiers: { kind: "总价" } })
    expect(check.status).toBe("valid")
    if (check.status !== "valid") return
    expect(check.claim.value).toEqual({ type: "money", amount: "1000000.00", currency: "CNY" })
    expect(check.claim.valueKey).toBe("m:CNY:1000000.00")
    expect(check.claim.qualifiers).toEqual({ kind: "total" })
    expect(check.claim.qualifierKey).toBe("kind=total")
    expect(check.claim.modality).toBe("stated")
  })

  test("types and predicates outside the ontology are unbound, not violations", () => {
    expect(validateClaim({ subject: { ref: "x", type: "Spaceship" }, predicate: "name", value: "Enterprise" }).status).toBe("unbound")
    expect(validateClaim({ subject: person("p"), predicate: "favourite_colour", value: "blue" }).status).toBe("unbound")
    expect(validateClaim({ subject: { ref: "t", type: "Term" }, predicate: "name", value: "x" }).status).toBe("unbound")
    expect(validateClaim({ subject: { ref: "o", type: "Organization" }, predicate: "name", value: "x" }).status).toBe("unbound")
  })

  test.each<[string, ClaimDraft, string]>([
    ["domain", { subject: person("p"), predicate: "credit_code", value: "91310000MA1FL0000X" }, "domain_range"],
    ["range", { subject: person("p"), predicate: "member_of", object: contract("c") }, "domain_range"],
    ["subtype ok, wrong range", { subject: company("a"), predicate: "party_to", object: company("b"), qualifiers: { role: "甲方" } }, "domain_range"],
    ["date", { subject: contract("c"), predicate: "expiry_date", value: "2025-02-30" }, "datatype"],
    ["format", { subject: company("a"), predicate: "credit_code", value: "1234" }, "datatype"],
    ["relation with value", { subject: person("p"), predicate: "reports_to", value: "王芳" }, "datatype"],
    ["property with object", { subject: contract("c"), predicate: "amount", object: person("p") }, "datatype"],
    ["enum value", { subject: contract("c"), predicate: "status", value: "half-signed" }, "enum"],
    ["enum qualifier", { subject: company("a"), predicate: "party_to", object: contract("c"), qualifiers: { role: "friend" } }, "enum"],
    ["undeclared qualifier", { subject: contract("c"), predicate: "expiry_date", value: "2025-01-01", qualifiers: { mood: "x" } }, "enum"],
    ["missing category", { subject: person("p"), predicate: "responsible_for", object: contract("c") }, "enum"],
    ["window", { subject: person("p"), predicate: "title", value: "经理", validFrom: "2025-02-01", validTo: "2025-01-01" }, "datatype"],
    ["structured email", { subject: person("p"), predicate: "email", value: { type: "string", text: "missing-at" } }, "datatype"],
    ["invalid start", { subject: person("p"), predicate: "reports_to", object: person("m"), validFrom: "2025-02-29" }, "datatype"],
    ["invalid end", { subject: person("p"), predicate: "reports_to", object: person("m"), validTo: "next Tuesday" }, "datatype"],
    ["invalid timestamp", { subject: person("p"), predicate: "reports_to", object: person("m"), validTo: "2025-03-01T25:00:00Z" }, "datatype"],
  ])("%s", (_name, draft, rule) => {
    const check = validateClaim(draft)
    expect(check.status).toBe("invalid")
    if (check.status === "invalid") expect(check.violations.map((violation) => violation.rule)).toContain(rule)
  })

  test("identity keys are canonical and shaped", () => {
    expect(normalizeIdentityKey("credit_code", "91310000ma1fl0000x")).toBe("91310000MA1FL0000X")
    expect(normalizeIdentityKey("credit_code", "91310000MA1FL0000I")).toBeUndefined()
    expect(normalizeIdentityKey("contract_no", " ht-2025 001 ")).toBe("HT-2025001")
    expect(normalizeIdentityKey("email", "Zhang.Wei@Example.COM")).toBe("zhang.wei@example.com")
    expect(normalizeIdentityKey("email", "not-an-address")).toBeUndefined()
    expect(normalizeIdentityKey("employee_id", " E001 ")).toBe("E001")
  })

  test("qualifier keys are sorted and folded", () => {
    expect(qualifierKey({ org: "采购部", kind: "total" })).toBe("kind=total;org=采购部")
    expect(qualifierKey({ primary: true })).toBe("primary=true")
    expect(qualifierKey({})).toBe("")
  })
})

describe("entry rules", () => {
  test("two current values of a single property in one entry violate cardinality, and both are rejected", () => {
    const result = validateEntry([
      { subject: contract("c"), predicate: "expiry_date", value: "2026-03-01" },
      { subject: contract("c"), predicate: "expiry_date", value: "2027年3月1日" },
      { subject: contract("c"), predicate: "signed_date", value: "2025-03-01" },
    ])
    expect(result.accepted.map((item) => item.index)).toEqual([2])
    expect(result.rejected.map((item) => [item.index, item.violations.map((violation) => violation.rule)])).toEqual([[0, ["cardinality"]], [1, ["cardinality"]]])
  })

  test("the same value twice, planned or conditional values, superseded statements and disjoint windows do not", () => {
    const result = validateEntry([
      { subject: contract("c"), predicate: "expiry_date", value: "2026-03-01" },
      { subject: contract("c"), predicate: "expiry_date", value: "2026年3月1日" },
      { subject: contract("c"), predicate: "expiry_date", value: "2027-03-01", modality: "conditional" },
      { subject: contract("c"), predicate: "expiry_date", value: "2028-03-01", modality: "planned" },
      { subject: contract("c"), predicate: "expiry_date", value: "2024-03-01", statedStatus: "superseded_in_source" },
      { subject: person("p"), predicate: "title", value: "经理", qualifiers: { org: "采购部" }, validTo: "2025-01-01" },
      { subject: person("p"), predicate: "title", value: "总监", qualifiers: { org: "采购部" }, validFrom: "2025-01-01" },
      { subject: person("p"), predicate: "title", value: "顾问", qualifiers: { org: "董事会" } },
    ])
    expect(result.rejected).toEqual([])
    expect(result.accepted).toHaveLength(8)
  })

  test("responsible_for allows one subject per object and category", () => {
    const result = validateEntry([
      { subject: person("a"), predicate: "responsible_for", object: contract("c"), qualifiers: { category: "续签" } },
      { subject: person("b"), predicate: "responsible_for", object: contract("c"), qualifiers: { category: "renewal" } },
      { subject: person("b"), predicate: "responsible_for", object: contract("c"), qualifiers: { category: "经办人" } },
      { subject: person("a"), predicate: "responsible_for", object: contract("d"), qualifiers: { category: "renewal" } },
    ])
    expect(result.rejected.map((item) => item.index)).toEqual([0, 1])
    expect(result.accepted.map((item) => item.index)).toEqual([2, 3])
  })

  test("an identity key value names one entity in an entry (`unique`)", () => {
    const result = validateEntry([
      { subject: person("a"), predicate: "employee_id", value: "E001" },
      { subject: person("b"), predicate: "employee_id", value: " E001" },
      { subject: person("c"), predicate: "employee_id", value: "E002" },
    ])
    expect(result.rejected.map((item) => [item.index, item.violations[0]?.rule])).toEqual([[0, "unique"], [1, "unique"]])
    expect(result.accepted.map((item) => item.index)).toEqual([2])
  })

  test("indexes in the result are input indexes when unbound and invalid claims come first", () => {
    const result = validateEntry([
      { subject: { ref: "x", type: "Spaceship" }, predicate: "name", value: "x" },
      { subject: contract("c"), predicate: "status", value: "nope" },
      { subject: contract("c"), predicate: "expiry_date", value: "2026-03-01" },
      { subject: contract("c"), predicate: "expiry_date", value: "2027-03-01" },
    ])
    expect(result.unbound.map((item) => item.index)).toEqual([0])
    expect(result.rejected.map((item) => item.index)).toEqual([1, 2, 3])
    expect(result.rejected[1]?.violations[0]?.items).toEqual([2, 3])
  })
})
