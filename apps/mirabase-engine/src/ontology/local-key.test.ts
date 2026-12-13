import { expect, test } from "vitest"

import { normalizeEntityName } from "../consolidation/entity-identity.js"
import { claimId, CLAIM_ID_PATTERN, ENTITY_ID_PATTERN, hashParts, newEntityId } from "./ids.js"
import { localKey, nameKey } from "./local-key.js"

test("the name key is the fact path's normalizer, so a typed name and a term name compare the same way", () => {
  for (const name of ["张伟", "  Zhang   Wei ", "ＡＣＭＥ　有限公司", "Ä̈BC", "line\nbreak", "", "MiXeD Case\t"]) {
    expect(nameKey(name), name).toBe(normalizeEntityName(name))
  }
})

test("local keys prefer an identity key, then a table row, then the name", () => {
  expect(localKey({ identityKey: { kind: "contract_no", value: " HT-001 " }, tableRow: { sheet: 0, row: 3 }, name: "合同" })).toBe("k:contract_no:HT-001")
  expect(localKey({ tableRow: { sheet: 0, row: 3 }, name: "张伟" })).toBe("r:0:3")
  expect(localKey({ name: " 张伟 " })).toBe("n:张伟")
  expect(localKey({ identityKey: { kind: "email", value: "  " }, name: "Zhang Wei" })).toBe("n:zhang wei")
  expect(() => localKey({})).toThrow(/identity key, a table row or a name/u)
  expect(() => localKey({ tableRow: { sheet: -1, row: 0 } })).toThrow(/non-negative/u)
})

test("a table row with a confirmed primary key is keyed by the value, not by its position", () => {
  expect(localKey({ primaryKey: { sheet: 0, value: " S001 " }, tableRow: { sheet: 0, row: 3 } })).toBe("p:0:S001")
  expect(localKey({ primaryKey: { sheet: 0, value: "S001" }, tableRow: { sheet: 0, row: 9 } })).toBe("p:0:S001")
  expect(localKey({ identityKey: { kind: "employee_id", value: "E1" }, primaryKey: { sheet: 0, value: "E1" } })).toBe("k:employee_id:E1")
  expect(localKey({ primaryKey: { sheet: 1, value: " " }, tableRow: { sheet: 1, row: 2 } })).toBe("r:1:2")
  expect(() => localKey({ primaryKey: { sheet: -1, value: "x" } })).toThrow(/non-negative/u)
})

test("entity ids are random surrogates in the shape of today's ids; a seeded source repeats them", () => {
  const a = newEntityId(), b = newEntityId()
  expect(a).toMatch(ENTITY_ID_PATTERN)
  expect(a).not.toBe(b)
  let n = 0
  const seeded = (bytes: number): Buffer => Buffer.alloc(bytes, (n += 1))
  expect(newEntityId(seeded)).toBe(`ent_${"01".repeat(16)}`)
  expect(newEntityId(seeded)).toBe(`ent_${"02".repeat(16)}`)
})

test("claim ids are stable over what the claim says, and differ when any part differs", () => {
  const base = {
    tenant: "t", entryId: "e", subjectLocal: "Contract:k:contract_no:HT-001", predicate: "expiry_date", valueKey: "d:2026-03-01",
    qualifierKey: "", extractorKind: "contract", ontologyVersion: 1,
  }
  const id = claimId(base)
  expect(id).toMatch(CLAIM_ID_PATTERN)
  expect(claimId({ ...base })).toBe(id)
  for (const change of [{ tenant: "t2" }, { entryId: "e2" }, { valueKey: "d:2026-03-02" }, { qualifierKey: "kind=total" }, { extractorKind: "table" }, { ontologyVersion: 2 }]) {
    expect(claimId({ ...base, ...change })).not.toBe(id)
  }
  // An object and a value with the same text are different claims.
  const { valueKey: _value, ...noValue } = base
  void _value
  expect(claimId({ ...noValue, objectLocal: "d:2026-03-01" })).not.toBe(id)
  expect(() => claimId(noValue)).toThrow(/either an object or a value/u)
  // Length-prefixed parts: moving a separator between parts changes the hash.
  expect(hashParts(["ab", "c"])).not.toBe(hashParts(["a", "bc"]))
})
