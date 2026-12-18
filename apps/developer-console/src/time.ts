/**
 * Dates, times and ages, one way across the console. Everything is shown in the browser's local time zone on a
 * 24-hour clock; only `formatUtcDay` reads a UTC day key (Usage history), and its column says so.
 *
 * | Helper            | Use                                   | EN                              | ZH                          |
 * |-------------------|---------------------------------------|---------------------------------|-----------------------------|
 * | `formatDate`      | dates in tables and text              | Nov 1, 2026                     | 2026年11月1日               |
 * | `formatDateTime`  | times in tables and cards             | Nov 19, 16:12 (year if not now) | 11月19日 16:12              |
 * | `formatShortDate` | a date beside a name in a diagram     | Nov 19 (year if not now)        | 11月19日                    |
 * | `formatTimestamp` | tooltips, detail panels               | Dec 17, 2026, 13:03:35 GMT+8    | 2026年12月17日 13:03:35 GMT+8 |
 * | `formatLogTime`   | request log rows                      | 13:03:35 today, else Dec 16, 21:56:44 |                       |
 * | `formatAge`       | relative ages written in full         | 3 minutes ago (after 60 days: the date) |                     |
 * | `formatUtcDay`    | UTC day keys (`2026-12-17`)           | Dec 17                          | 12月17日                    |
 * | `formatMonth`     | months (`2026-12`)                    | December 2026                   | 2026年12月                  |
 *
 * Never `toISOString()` or a hand-built string for display.
 */
import type { Language, Translate } from "./i18n.ts"

type DateLike = string | number | Date

function locale(language: string): string {
  return language === "zh" ? "zh-CN" : "en-US"
}

function toDate(value: DateLike): Date {
  return value instanceof Date ? value : new Date(value)
}

/** A calendar date: "Nov 1, 2026" / "2026年11月1日". */
export function formatDate(value: DateLike, language: string): string {
  return toDate(value).toLocaleDateString(locale(language), { year: "numeric", month: "short", day: "numeric" })
}

/** Date and minute, 24-hour; the year only when it is not the current year. `now` is for tests. */
export function formatDateTime(value: DateLike, language: string, now: Date = new Date()): string {
  const date = toDate(value)
  return date.toLocaleString(locale(language), {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  })
}

/** Month and day, the year only when it is not the current year: a date beside a name, where room is short. */
export function formatShortDate(value: DateLike, language: string, now: Date = new Date()): string {
  const date = toDate(value)
  return date.toLocaleDateString(locale(language), { ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }), month: "short", day: "numeric" })
}

/**
 * The full moment with seconds and the zone, for a `title` or a detail panel. Built from its parts so the zone always
 * comes last: zh-CN's own pattern puts it between the date and the time ("2026年12月17日 GMT+8 13:03:35").
 */
export function formatTimestamp(value: DateLike, language: string): string {
  const date = toDate(value)
  const day = formatDate(date, language)
  const time = date.toLocaleTimeString(locale(language), { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
  const zone = new Intl.DateTimeFormat(locale(language), { timeZoneName: "short" }).formatToParts(date).find((part) => part.type === "timeZoneName")?.value
  const moment = language === "zh" ? `${day} ${time}` : `${day}, ${time}`
  return zone === undefined ? moment : `${moment} ${zone}`
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** A request log row: the time with seconds today, the date and time with seconds before that. */
export function formatLogTime(value: DateLike, language: string, now: Date = new Date()): string {
  const date = toDate(value)
  const time = { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" } as const
  if (sameDay(date, now)) return date.toLocaleTimeString(locale(language), time)
  return date.toLocaleString(locale(language), {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    month: "short", day: "numeric", ...time,
  })
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** After this many days an age reads better as a date. */
export const AGE_DAYS_MAX = 60

/** A relative age written in full ("3 minutes ago", "34 天前"); after 60 days the date. */
export function formatAge(value: DateLike, language: Language, t: Translate, now: Date = new Date()): string {
  const date = toDate(value)
  const elapsed = Math.max(0, now.getTime() - date.getTime())
  if (elapsed < MINUTE) return t("time.lessMinute")
  if (elapsed < HOUR) return t("time.minutes", { n: Math.floor(elapsed / MINUTE) })
  if (elapsed < DAY) return t("time.hours", { n: Math.floor(elapsed / HOUR) })
  const days = Math.floor(elapsed / DAY)
  if (days > AGE_DAYS_MAX) return formatDate(date, language)
  return t("time.days", { n: days })
}

/** A UTC day key (`2026-12-17`) as "Dec 17" / "12月17日", read in UTC so the day does not shift with the zone. */
export function formatUtcDay(day: string, language: string): string {
  const date = new Date(`${day.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return day
  return date.toLocaleDateString(locale(language), { month: "short", day: "numeric", timeZone: "UTC" })
}

/** A month (`2026-12` or a date in it) as "December 2026" / "2026年12月". */
export function formatMonth(period: string, language: string): string {
  const date = new Date(`${period.slice(0, 7)}-01T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return period
  return date.toLocaleDateString(locale(language), { year: "numeric", month: "long", timeZone: "UTC" })
}
