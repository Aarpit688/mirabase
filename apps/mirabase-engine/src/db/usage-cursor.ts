import { EngineError } from "../engine-error.js"

/**
 * SQL for a time column as UTC text with microseconds. Formatted in SQL only: a JS Date would drop the microseconds.
 */
export function utcTimestampText(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
}

export const CREATED_AT_TEXT = utcTimestampText("created_at")
const CURSOR_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.\d{6}Z$/
const CURSOR_ALPHABET = /^[A-Za-z0-9_-]{1,512}$/
export const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/u
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

function invalidCursor(): EngineError {
  return new EngineError("validation_error", 422, "after is not a cursor this service issued", "after")
}

export function encodeUsageCursor(createdAt: string, id: string): string {
  return Buffer.from(`${createdAt}|${id}`, "utf8").toString("base64url")
}

/**
 * Checks that the timestamp exists on the calendar. Validation only; PostgreSQL parses the value. Rejects input such as
 * `2026-02-30`, which would make `::timestamptz` throw, as a forged cursor (422).
 */
function isCalendarTimestamp(match: RegExpExecArray): boolean {
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [
    number, number, number, number, number, number,
  ]
  if (year < 1 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const days = month === 2 && leap ? 29 : DAYS_IN_MONTH[month - 1]!
  return day >= 1 && day <= days
}

/**
 * Decodes a cursor issued by this service. Anything else is a 422; never restart silently from the beginning, which
 * would make the caller replay the whole ledger.
 */
export function decodeUsageCursor(cursor: string): { readonly createdAt: string; readonly id: string } {
  if (!CURSOR_ALPHABET.test(cursor)) throw invalidCursor()
  const text = Buffer.from(cursor, "base64url").toString("utf8")
  // Node replaces invalid UTF-8 bytes and drops surplus trailing bits when decoding, so the text must encode back to
  // the identical string.
  if (Buffer.from(text, "utf8").toString("base64url") !== cursor) throw invalidCursor()
  const separator = text.indexOf("|")
  if (separator <= 0) throw invalidCursor()
  const createdAt = text.slice(0, separator)
  const id = text.slice(separator + 1)
  if (id === "" || id.length > 256 || CONTROL_CHARACTER.test(id)) throw invalidCursor()
  const match = CURSOR_TIMESTAMP.exec(createdAt)
  if (match === null || !isCalendarTimestamp(match)) throw invalidCursor()
  return { createdAt, id }
}
