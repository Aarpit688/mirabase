import { describe, expect, test } from "vitest"

import {
  containmentAllowed, contractNumbersIn, dictionaryProbes, emailsIn, employeeIdsIn, maximalHits, quotedNames, substantialName, textPieces,
} from "./name-lookup.js"
import { nameKey } from "./local-key.js"

/** The pure half of the entity lookup: pieces, identity-key shapes, longest hits and containment, with the hard negatives. */

const keys = (text: string): readonly string[] => textPieces(text).map((piece) => piece.key)

describe("textPieces", () => {
  test("every contiguous Han piece of two or more characters, in nameKey form", () => {
    expect(keys("华东物流")).toEqual(["华东", "华东物", "华东物流", "东物", "东物流", "物流"])
  })
  test("Latin pieces only on word boundaries, three letters or more", () => {
    const found = keys("Ask Kevin Lam")
    expect(found).toContain("kevin lam")
    expect(found).toContain("kevin")
    expect(found).toContain("lam")
    expect(found).not.toContain("evi")
    expect(found).not.toContain("evin")
  })
  test("the hard negatives are never pieces of each other", () => {
    expect(keys("华东物流的合同")).not.toContain("东华物流")
    expect(keys("北极光项目")).not.toContain("北极星")
  })
})

describe("identity-key shapes", () => {
  test("contract numbers with separators and short codes", () => {
    expect(contractNumbersIn("合同 XH-2024-207 和 c09 的期限")).toEqual(["XH-2024-207", "C09"])
    expect(contractNumbersIn("2025年")).toEqual([])
  })
  test("e-mail addresses and employee ids", () => {
    expect(emailsIn("发给 Zhang.Wei@Example.com。")).toEqual(["zhang.wei@example.com"])
    expect(employeeIdsIn("工号E1023的人和 E12")).toEqual(["E1023"])
  })
  test("dictionaryProbes gathers all of them", () => {
    const probes = dictionaryProbes("张伟负责XH-2024-207吗")
    expect(probes.pieces.map((piece) => piece.key)).toContain("张伟")
    expect(probes.contractNos).toEqual(["XH-2024-207"])
  })
})

describe("maximalHits", () => {
  test("a name inside a longer stored name at the same place is dropped", () => {
    const pieces = textPieces("星衡精工机械（苏州）有限公司是供应商吗")
    const stored = new Set(["星衡精工", "星衡精工机械（苏州）有限公司"].map(nameKey))
    expect(maximalHits(pieces.filter((piece) => stored.has(piece.key))).map((piece) => piece.key)).toEqual([nameKey("星衡精工机械（苏州）有限公司")])
  })
  test("two overlapping names where neither contains the other are both kept", () => {
    const pieces = textPieces("张伟华东")
    const stored = new Set(["张伟华", "华东"])
    expect(maximalHits(pieces.filter((piece) => stored.has(piece.key))).map((piece) => piece.key).toSorted()).toEqual(["华东", "张伟华"])
  })
  test("the same name at two places is kept when it is not inside a longer hit", () => {
    const pieces = textPieces("张伟和张伟")
    expect(maximalHits(pieces.filter((piece) => piece.key === "张伟")).length).toBe(2)
  })
})

describe("containmentAllowed", () => {
  test("a short company name is contained in its full name", () => {
    expect(containmentAllowed("星衡精工", nameKey("星衡精工机械（苏州）有限公司"))).toBe(true)
  })
  test("hard negatives: reversed characters and one different character are not containment", () => {
    expect(containmentAllowed("华东物流", "东华物流有限公司")).toBe(false)
    expect(containmentAllowed("北极光", "北极星科技有限公司")).toBe(false)
    expect(containmentAllowed("北极星", "北极光传媒")).toBe(false)
  })
  test("equality is not containment, and one Han character or two Latin letters are too short", () => {
    expect(containmentAllowed("张伟", "张伟")).toBe(false)
    expect(containmentAllowed("张", "张伟")).toBe(false)
    expect(containmentAllowed("li", "li ming")).toBe(false)
  })
  test("Latin script only on word boundaries", () => {
    expect(containmentAllowed("kevin", "kevin lam")).toBe(true)
    expect(containmentAllowed("haw", "kevin lam")).toBe(false)
    expect(containmentAllowed("acme", "acme corp.")).toBe(true)
    expect(containmentAllowed("acme", "acmecorp")).toBe(false)
  })
  test("punctuation and digits alone are not names", () => {
    expect(substantialName("（）")).toBe(false)
    expect(substantialName("2025")).toBe(false)
  })
})

describe("quotedNames", () => {
  test("names in quotation and book-title marks", () => {
    expect(quotedNames("“老张”负责《差旅费用管理办法》吗？还有 \"Kevin Lam\"")).toEqual(["老张", "差旅费用管理办法", "Kevin Lam"])
  })
})
