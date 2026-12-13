import { formatDecimal, parseDecimal, type Decimal } from "../tables/aggregate-decimal.js"

/**
 * Normalized values of knowledge claims (ontology design P0b, section 4.1) and their canonical keys.
 *
 * Every parser here is deterministic and refuses what it cannot read exactly: a value it cannot parse is not a value,
 * and the claim goes to `pending` with rule `datatype` (`validate.ts`). Nothing is guessed: no day-month order is
 * inferred from `03/04/2025`, no currency from a bare number, no year from a two-digit year.
 *
 * `value_key` is the canonical string two claims are compared by (a conflict is two different keys for one subject,
 * predicate and qualifier key); it is stored next to the JSON value.
 */

export type DatePrecision = "day" | "month" | "year"
export type DateValue = { readonly type: "date"; readonly date: string; readonly precision: DatePrecision }
export type MoneyValue = { readonly type: "money"; readonly amount: string; readonly currency: string }
export type EnumValue = { readonly type: "enum"; readonly value: string }
export type StringValue = { readonly type: "string"; readonly text: string }
export type DurationValue = { readonly type: "duration"; readonly months: number }
export type BooleanValue = { readonly type: "boolean"; readonly value: boolean }
export type NormalizedValue = DateValue | MoneyValue | EnumValue | StringValue | DurationValue | BooleanValue

/** NFKC, whitespace collapsed to single spaces, trimmed. Case is kept in the text and folded in keys. */
export function normalizeText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim()
}

/** The canonical key of a normalized value. */
export function valueKey(value: NormalizedValue): string {
  switch (value.type) {
    case "date": return `d:${value.date}`
    case "money": return `m:${value.currency}:${value.amount}`
    case "enum": return `e:${value.value}`
    case "string": return `s:${normalizeText(value.text).toLowerCase()}`
    case "duration": return `p:${String(value.months)}m`
    case "boolean": return `b:${String(value.value)}`
  }
}

// ---- dates ---------------------------------------------------------------------------------------------------------

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

function leapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/** Calendar-valid dates from 1900 to 2199, leap years included. */
export function validCalendarDate(year: number, month: number, day?: number): boolean {
  if (!Number.isInteger(year) || year < 1900 || year > 2199 || !Number.isInteger(month) || month < 1 || month > 12) return false
  if (day === undefined) return true
  const days = month === 2 && leapYear(year) ? 29 : DAYS_IN_MONTH[month - 1] ?? 0
  return Number.isInteger(day) && day >= 1 && day <= days
}

const pad = (value: number, width = 2): string => String(value).padStart(width, "0")

function dateValue(year: number, month?: number, day?: number): DateValue | undefined {
  if (month === undefined) return validCalendarDate(year, 1) ? { type: "date", date: pad(year, 4), precision: "year" } : undefined
  if (!validCalendarDate(year, month, day)) return undefined
  return day === undefined
    ? { type: "date", date: `${pad(year, 4)}-${pad(month)}`, precision: "month" }
    : { type: "date", date: `${pad(year, 4)}-${pad(month)}-${pad(day)}`, precision: "day" }
}

const CHINESE_DIGITS: Readonly<Record<string, number>> = {
  "〇": 0, 零: 0, "○": 0, 一: 1, 壹: 1, 二: 2, 贰: 2, 两: 2, 三: 3, 叁: 3, 四: 4, 肆: 4, 五: 5, 伍: 5, 六: 6, 陆: 6,
  七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9,
}

/** 二〇二五 → 2025 (digit by digit, the way years are written). */
function chineseDigitString(text: string): number | undefined {
  if (text.length === 0) return undefined
  let out = 0
  for (const char of text) {
    const digit = CHINESE_DIGITS[char]
    if (digit === undefined) return undefined
    out = out * 10 + digit
  }
  return out
}

/** 三 → 3, 十一 → 11, 二十 → 20, 三十一 → 31 (numbers below 100, as months and days are written). */
function chineseSmallNumber(text: string): number | undefined {
  if (/^\d{1,2}$/u.test(text)) return Number(text)
  const ten = text.indexOf("十") >= 0 ? text.indexOf("十") : text.indexOf("拾")
  if (ten < 0) return text.length === 1 ? CHINESE_DIGITS[text] : undefined
  const head = text.slice(0, ten), tail = text.slice(ten + 1)
  const tens = head === "" ? 1 : head.length === 1 ? CHINESE_DIGITS[head] : undefined
  const ones = tail === "" ? 0 : tail.length === 1 ? CHINESE_DIGITS[tail] : undefined
  return tens === undefined || ones === undefined ? undefined : tens * 10 + ones
}

const MONTHS: Readonly<Record<string, number>> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10,
  november: 11, december: 12, jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
}

/**
 * Reads a date: `2025-03-01`, `2025/3/1`, `2025.03.01`, `2025年3月1日`, `2025年3月`, `2025-03`, `2025年`,
 * `二〇二五年三月一日`, `March 1, 2025`, `Mar. 1 2025`, `1 March 2025`, `March 2025`. Day-month-year with digits only
 * (`01/03/2025`) is refused: the order is ambiguous.
 */
export function parseDate(text: string): DateValue | undefined {
  // White space before a separator is taken only from the start of its run (`(?<!\s)`), so a long run of spaces with no
  // separator after it is scanned once.
  const value = normalizeText(text).replace(/(?:(?<!\s)\s+)?([年月日号\-/.])\s*/gu, "$1")
  let match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})[日号]?$/u.exec(value)
  if (match !== null) return dateValue(Number(match[1]), Number(match[2]), Number(match[3]))
  match = /^(\d{4})(?:[-/.]|年)(\d{1,2})月?$/u.exec(value)
  if (match !== null) return dateValue(Number(match[1]), Number(match[2]))
  match = /^(\d{4})年$/u.exec(value)
  if (match !== null) return dateValue(Number(match[1]))
  match = /^([〇零○一二三四五六七八九]{4})年(?:([一二三四五六七八九十]{1,3})月(?:([一二三四五六七八九十]{1,3})[日号])?)?$/u.exec(value)
  if (match !== null) {
    const year = chineseDigitString(match[1] ?? "")
    const month = match[2] === undefined ? undefined : chineseSmallNumber(match[2])
    const day = match[3] === undefined ? undefined : chineseSmallNumber(match[3])
    if (year === undefined || (match[2] !== undefined && month === undefined) || (match[3] !== undefined && day === undefined)) return undefined
    return dateValue(year, month, day)
  }
  const english = normalizeText(text).toLowerCase().replace(/,/gu, " ").replace(/\.(?=\s|$)/gu, "").replace(/\s+/gu, " ").trim()
  match = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)? (\d{4})$/u.exec(english)
  if (match !== null) {
    const month = MONTHS[match[1] ?? ""]
    return month === undefined ? undefined : dateValue(Number(match[3]), month, Number(match[2]))
  }
  match = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+) (\d{4})$/u.exec(english)
  if (match !== null) {
    const month = MONTHS[match[2] ?? ""]
    return month === undefined ? undefined : dateValue(Number(match[3]), month, Number(match[1]))
  }
  match = /^([a-z]+) (\d{4})$/u.exec(english)
  if (match !== null) {
    const month = MONTHS[match[1] ?? ""]
    return month === undefined ? undefined : dateValue(Number(match[2]), month)
  }
  return undefined
}

// ---- money ---------------------------------------------------------------------------------------------------------

/** Currency markers, longest first so that `US$` wins over `$`. */
const CURRENCY_MARKERS: readonly (readonly [string, string])[] = [
  ["人民币", "CNY"], ["rmb", "CNY"], ["cny", "CNY"], ["港币", "HKD"], ["港元", "HKD"], ["hkd", "HKD"], ["hk$", "HKD"],
  ["美元", "USD"], ["美金", "USD"], ["usd", "USD"], ["us$", "USD"], ["欧元", "EUR"], ["eur", "EUR"], ["€", "EUR"],
  ["日元", "JPY"], ["jpy", "JPY"], ["英镑", "GBP"], ["gbp", "GBP"], ["£", "GBP"], ["新加坡元", "SGD"], ["sgd", "SGD"],
  ["¥", "CNY"], ["$", "USD"], ["元", "CNY"],
]

const CHINESE_UNITS: Readonly<Record<string, bigint>> = { 十: 10n, 拾: 10n, 百: 100n, 佰: 100n, 千: 1000n, 仟: 1000n }
const CHINESE_SECTIONS: Readonly<Record<string, bigint>> = { 万: 10_000n, 萬: 10_000n, 亿: 100_000_000n, 億: 100_000_000n }

/** 壹佰万 → 1000000, 一千二百三十四 → 1234, 十二 → 12. Integers only. */
export function parseChineseInteger(text: string): bigint | undefined {
  if (text.length === 0) return undefined
  let total = 0n, section = 0n, digit: bigint | undefined
  for (const char of text) {
    const value = CHINESE_DIGITS[char]
    if (value !== undefined) { digit = BigInt(value); continue }
    const unit = CHINESE_UNITS[char]
    if (unit !== undefined) { section += (digit ?? 1n) * unit; digit = undefined; continue }
    const big = CHINESE_SECTIONS[char]
    if (big !== undefined) {
      const part = section + (digit ?? 0n)
      // 一亿二千万: the section multiplier applies to what came after the previous larger multiplier.
      total = big > 10_000n ? (total + part) * big : total + part * big
      section = 0n; digit = undefined
      continue
    }
    return undefined
  }
  return total + section + (digit ?? 0n)
}

const MULTIPLIERS: Readonly<Record<string, number>> = {
  万: 4, 萬: 4, 亿: 8, 億: 8, 千: 3, 百万: 6, 千万: 7, 万亿: 12,
  thousand: 3, k: 3, million: 6, mn: 6, m: 6, billion: 9, bn: 9,
}

function shift(value: Decimal, exponent: number): Decimal {
  return exponent >= value.scale
    ? { digits: value.digits * 10n ** BigInt(exponent - value.scale), scale: 0 }
    : { digits: value.digits, scale: value.scale - exponent }
}

/** Two decimal places exactly; a value with non-zero digits beyond the cent is refused. */
function toCents(value: Decimal): string | undefined {
  if (value.digits < 0n) return undefined
  if (value.scale <= 2) return formatDecimal({ digits: value.digits * 10n ** BigInt(2 - value.scale), scale: 2 })
  const drop = 10n ** BigInt(value.scale - 2)
  if (value.digits % drop !== 0n) return undefined
  return formatDecimal({ digits: value.digits / drop, scale: 2 })
}

/** 人民币壹佰万元整, 壹拾万零伍仟元, 伍佰元伍角 → the amount in the currency's main unit, cents included. */
function parseChineseMoneyWords(text: string): Decimal | undefined {
  const match = /^([零〇一二三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟萬億两]+)[元圆](?:([零〇一二三四五六七八九壹贰叁肆伍陆柒捌玖两])角)?(?:([零〇一二三四五六七八九壹贰叁肆伍陆柒捌玖两])分)?整?$/u.exec(text)
  if (match === null) return undefined
  const yuan = parseChineseInteger((match[1] ?? "").replace(/[零〇]/gu, ""))
  if (yuan === undefined) return undefined
  const jiao = match[2] === undefined ? 0 : CHINESE_DIGITS[match[2]] ?? -1
  const fen = match[3] === undefined ? 0 : CHINESE_DIGITS[match[3]] ?? -1
  if (jiao < 0 || fen < 0) return undefined
  return { digits: yuan * 100n + BigInt(jiao * 10 + fen), scale: 2 }
}

/**
 * Reads an amount with its currency: `人民币壹佰万元整`, `100万元`, `¥1,000,000.00`, `RMB 1,000,000`,
 * `USD 1.2 million`, `1,200.50 美元`. `defaultCurrency` (a table column or the owner's choice) applies only when the
 * text names none; without either, the amount is refused. Several different currency markers in one text are refused.
 */
export function parseMoney(text: string, defaultCurrency?: string): MoneyValue | undefined {
  let rest = normalizeText(text).toLowerCase().replace(/[（(]大写[)）]|[（(]小写[)）]/gu, "").replace(/^(?:金额|合同金额|总价|总额)[:：]?/u, "")
  const found = new Set<string>()
  for (const [marker, currency] of CURRENCY_MARKERS) {
    if (rest.includes(marker)) {
      // 元 is also the unit of the Chinese words; it names CNY only when nothing else was named.
      if (marker === "元" && found.size > 0) continue
      found.add(currency)
      if (marker !== "元") rest = rest.split(marker).join(" ")
    }
  }
  if (found.size > 1) return undefined
  const currency = [...found][0] ?? defaultCurrency?.toUpperCase()
  if (currency === undefined || !/^[A-Z]{3}$/u.test(currency)) return undefined
  rest = rest.replace(/\s+/gu, "").replace(/整$/u, "")
  const words = parseChineseMoneyWords(rest.endsWith("元") || rest.endsWith("圆") || /[角分]$/u.test(rest) ? rest : `${rest}元`)
  if (words !== undefined && /[零〇一二三四五六七八九十百千壹贰叁肆伍陆柒捌玖拾佰仟两]/u.test(rest)) {
    const amount = toCents(words)
    return amount === undefined ? undefined : { type: "money", amount, currency }
  }
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(万亿|百万|千万|万|萬|亿|億|千|thousand|million|billion|mn|bn|k|m)?[元圆]?$/u.exec(rest)
  if (match === null) return undefined
  const number = parseDecimal(`${(match[1] ?? "").replace(/,/gu, "")}${match[2] === undefined ? "" : `.${match[2]}`}`)
  if (number === undefined) return undefined
  const exponent = match[3] === undefined ? 0 : MULTIPLIERS[match[3]] ?? 0
  const amount = toCents(shift(number, exponent))
  return amount === undefined ? undefined : { type: "money", amount, currency }
}

// ---- durations -----------------------------------------------------------------------------------------------------

const ENGLISH_NUMBERS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  eighteen: 18, twenty: 20, "twenty-four": 24, thirty: 30, "thirty-six": 36,
}

/** Reads a duration as months: `三年`, `3年`, `36个月`, `三十六个月`, `three (3) years`, `3 years`, `18 months`, `半年`. */
export function parseDuration(text: string): DurationValue | undefined {
  const value = normalizeText(text).toLowerCase()
  if (value === "半年") return { type: "duration", months: 6 }
  let match = /^(\d+|[一二两三四五六七八九十]+)\s*(年|个月|月)$/u.exec(value)
  if (match !== null) {
    const count = /^\d+$/u.test(match[1] ?? "") ? Number(match[1]) : chineseSmallNumber(match[1] ?? "")
    if (count === undefined || count <= 0) return undefined
    return { type: "duration", months: match[2] === "年" ? count * 12 : count }
  }
  match = /^(?:([a-z-]+)\s*)?(?:\(?(\d+)\)?)?\s*(years?|months?)$/u.exec(value)
  if (match !== null && (match[1] !== undefined || match[2] !== undefined)) {
    const word = match[1] === undefined ? undefined : ENGLISH_NUMBERS[match[1]]
    const digits = match[2] === undefined ? undefined : Number(match[2])
    if (match[1] !== undefined && word === undefined) return undefined
    if (word !== undefined && digits !== undefined && word !== digits) return undefined
    const count = digits ?? word
    if (count === undefined || count <= 0) return undefined
    return { type: "duration", months: (match[3] ?? "").startsWith("year") ? count * 12 : count }
  }
  return undefined
}

// ---- enums, strings, booleans --------------------------------------------------------------------------------------

/** A declared enum value, or a declared alias of one (exact after NFKC, whitespace collapse and lowercase). */
export function parseEnum(text: string, values: readonly string[], aliases: Readonly<Record<string, string>> = {}): EnumValue | undefined {
  const key = normalizeText(text).toLowerCase()
  if (values.includes(key)) return { type: "enum", value: key }
  const alias = Object.entries(aliases).find(([surface]) => normalizeText(surface).toLowerCase() === key)?.[1]
  return alias !== undefined && values.includes(alias) ? { type: "enum", value: alias } : undefined
}

export function parseString(text: string): StringValue | undefined {
  const value = normalizeText(text)
  return value === "" ? undefined : { type: "string", text: value }
}

const TRUE_FORMS = new Set(["true", "yes", "y", "是", "主", "主要", "1"])
const FALSE_FORMS = new Set(["false", "no", "n", "否", "非", "0"])

export function parseBoolean(text: string): BooleanValue | undefined {
  const key = normalizeText(text).toLowerCase()
  if (TRUE_FORMS.has(key)) return { type: "boolean", value: true }
  if (FALSE_FORMS.has(key)) return { type: "boolean", value: false }
  return undefined
}

/** Whether a stored JSON value is a well-formed normalized value (used on values handed in already normalized). */
export function isNormalizedValue(value: unknown): value is NormalizedValue {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  switch (record["type"]) {
    case "date": return typeof record["date"] === "string" && ["day", "month", "year"].includes(String(record["precision"]))
      && parseDate(record["date"]) !== undefined && parseDate(record["date"])?.precision === record["precision"]
    case "money": return typeof record["amount"] === "string" && /^\d+\.\d{2}$/u.test(record["amount"])
      && typeof record["currency"] === "string" && /^[A-Z]{3}$/u.test(record["currency"])
    case "enum": return typeof record["value"] === "string" && record["value"] !== ""
    case "string": return typeof record["text"] === "string" && record["text"].trim() !== ""
    case "duration": return typeof record["months"] === "number" && Number.isInteger(record["months"]) && record["months"] > 0
    case "boolean": return typeof record["value"] === "boolean"
    default: return false
  }
}
