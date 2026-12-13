import { describe, expect, test } from "vitest"

import { isNormalizedValue, parseBoolean, parseChineseInteger, parseDate, parseDuration, parseEnum, parseMoney, parseString, valueKey } from "./values.js"

describe("dates", () => {
  test.each([
    ["2025年3月1日", "2025-03-01"], ["2025-3-1", "2025-03-01"], ["2025/03/01", "2025-03-01"], ["2025.03.01", "2025-03-01"],
    ["二〇二五年三月一日", "2025-03-01"], ["二〇二五年十二月三十一日", "2025-12-31"], ["March 1, 2025", "2025-03-01"],
    ["Mar. 1 2025", "2025-03-01"], ["1 March 2025", "2025-03-01"], ["1st March 2025", "2025-03-01"], ["2028-02-29", "2028-02-29"],
    ["２０２５年３月１日", "2025-03-01"], ["2025 年 3 月 1 日", "2025-03-01"],
  ])("%s reads as %s at day precision", (text, date) => {
    expect(parseDate(text)).toEqual({ type: "date", date, precision: "day" })
  })

  test("month and year precision are kept, not filled in", () => {
    expect(parseDate("2025年3月")).toEqual({ type: "date", date: "2025-03", precision: "month" })
    expect(parseDate("March 2025")).toEqual({ type: "date", date: "2025-03", precision: "month" })
    expect(parseDate("2025年")).toEqual({ type: "date", date: "2025", precision: "year" })
  })

  test.each(["2025-02-29", "2025-13-01", "2025-04-31", "01/03/2025", "03/04/25", "next Monday", "", "2025-03-01T10:00", "Smarch 1, 2025"])(
    "%s is refused, not guessed", (text) => {
      expect(parseDate(text)).toBeUndefined()
    },
  )
})

describe("money", () => {
  test.each([
    ["人民币壹佰万元整", "CNY", "1000000.00"], ["100万元", "CNY", "1000000.00"], ["¥1,000,000.00", "CNY", "1000000.00"],
    ["RMB 1,000,000", "CNY", "1000000.00"], ["USD 1.2 million", "USD", "1200000.00"], ["1,200.50 美元", "USD", "1200.50"],
    ["壹拾万零伍仟元", "CNY", "105000.00"], ["伍佰元伍角", "CNY", "500.50"], ["一亿二千万元", "CNY", "120000000.00"],
    ["金额：人民币 3,000 元", "CNY", "3000.00"], ["EUR 99.9", "EUR", "99.90"], ["1.5亿元", "CNY", "150000000.00"],
  ])("%s reads as %s %s", (text, currency, amount) => {
    expect(parseMoney(text)).toEqual({ type: "money", amount, currency })
  })

  test("a bare number needs a currency from somewhere else; two currencies or sub-cent digits are refused", () => {
    expect(parseMoney("1,000,000")).toBeUndefined()
    expect(parseMoney("1,000,000", "cny")).toEqual({ type: "money", amount: "1000000.00", currency: "CNY" })
    expect(parseMoney("USD 100 / EUR 90")).toBeUndefined()
    expect(parseMoney("RMB 1.005")).toBeUndefined()
    expect(parseMoney("about a million")).toBeUndefined()
    expect(parseMoney("1,0000 元")).toBeUndefined()
  })

  test("Chinese integers", () => {
    expect(parseChineseInteger("壹佰万")).toBe(1_000_000n)
    expect(parseChineseInteger("一千二百三十四")).toBe(1234n)
    expect(parseChineseInteger("十二")).toBe(12n)
    expect(parseChineseInteger("三亿四千万五千")).toBe(340_005_000n)
    expect(parseChineseInteger("abc")).toBeUndefined()
  })
})

describe("durations, enums, strings, booleans", () => {
  test.each([["三年", 36], ["3年", 36], ["36个月", 36], ["三十六个月", 36], ["three (3) years", 36], ["3 years", 36], ["18 months", 18], ["半年", 6]])(
    "%s is %d months", (text, months) => {
      expect(parseDuration(text)).toEqual({ type: "duration", months })
    },
  )

  test("a duration whose words and digits disagree, or that is not a duration, is refused", () => {
    expect(parseDuration("three (4) years")).toBeUndefined()
    expect(parseDuration("forever")).toBeUndefined()
    expect(parseDuration("0年")).toBeUndefined()
  })

  test("enums take declared values and declared aliases only", () => {
    expect(parseEnum(" Active ", ["active", "expired"])).toEqual({ type: "enum", value: "active" })
    expect(parseEnum("生效中", ["active"], { 生效中: "active" })).toEqual({ type: "enum", value: "active" })
    expect(parseEnum("pending", ["active"], { pending: "draft" })).toBeUndefined()
    expect(parseEnum("whatever", ["active"])).toBeUndefined()
  })

  test("strings are NFKC with spaces collapsed; booleans have closed forms", () => {
    expect(parseString("  ＡＢＣ   有限公司 ")).toEqual({ type: "string", text: "ABC 有限公司" })
    expect(parseString("   ")).toBeUndefined()
    expect(parseBoolean("是")).toEqual({ type: "boolean", value: true })
    expect(parseBoolean("No")).toEqual({ type: "boolean", value: false })
    expect(parseBoolean("maybe")).toBeUndefined()
  })
})

test("value keys are canonical: the same value written differently has one key", () => {
  expect(valueKey(parseDate("2025年3月1日") ?? parseString("x") ?? { type: "boolean", value: false })).toBe("d:2025-03-01")
  expect(parseMoney("人民币壹佰万元整")).toEqual(parseMoney("¥1,000,000.00"))
  expect(valueKey({ type: "money", amount: "1000000.00", currency: "CNY" })).toBe("m:CNY:1000000.00")
  expect(valueKey({ type: "enum", value: "renewal" })).toBe("e:renewal")
  expect(valueKey({ type: "string", text: "Acme  Ltd" })).toBe(valueKey({ type: "string", text: "acme ltd" }))
  expect(valueKey({ type: "duration", months: 36 })).toBe("p:36m")
})

test("stored values are checked for shape before they are trusted", () => {
  expect(isNormalizedValue({ type: "date", date: "2025-03-01", precision: "day" })).toBe(true)
  expect(isNormalizedValue({ type: "date", date: "2025-03-01", precision: "month" })).toBe(false)
  expect(isNormalizedValue({ type: "money", amount: "1.5", currency: "CNY" })).toBe(false)
  expect(isNormalizedValue({ type: "duration", months: 0 })).toBe(false)
  expect(isNormalizedValue("2025-03-01")).toBe(false)
})
