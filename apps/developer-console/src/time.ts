/**
 * Dates, times and ages, one way across the console. Everything is shown in the browser's local time zone on a
 * 24-hour clock; only `formatUtcDay` reads a UTC day key (Usage history), and its column says so.
 *
 * | Helper            | Use                                   | EN (ES alike, in `es-ES`)       | ZH                          |
 * |-------------------|---------------------------------------|---------------------------------|-----------------------------|
 * | `formatDate`      | dates in tables and text              | Nov 1, 2026                     | 2026年11月1日               |
 * | `formatDateTime`  | times in tables and cards             | Nov 19, 16:12 (year if not now) | 11月19日 16:12              |
 * | `formatShortDate` | a date beside a name in a diagram     | Nov 19 (year if not now)        | 11月19日                    |
 * | `formatTimestamp` | tooltips, detail panels               | Dec 17, 2026, 13:03:35 GMT+8    | 2026年12月17日 13:03:35 GMT+8 |
 * | `formatLogTime`   | request log rows                      | 13:03:35 today, else Dec 16, 21:56:44 |                       |
 * | `formatAge`       | relative ages written in full         | 3 minutes ago (after 60 days: the date) |                     |
 * | `ageText`         | every list, feed and palette row      | now, 5 min, 2 h, Yesterday, Fri, Dec 3 | 刚刚, 5 分钟前, 昨天, 周五 |
 * | `formatUtcDay`    | UTC day keys (`2026-12-17`)           | Dec 17                          | 12月17日                    |
 * | `formatMonth`     | months (`2026-12`)                    | December 2026                   | 2026年12月                  |
 *
 * Never `toISOString()` or a hand-built string for display.
 */
import { localeOf, type Language, type Translate } from "./i18n.ts"

type DateLike = string | number | Date

function toDate(value: DateLike): Date {
  return value instanceof Date ? value : new Date(value)
}

/** A calendar date: "Nov 1, 2026" / "2026年11月1日". */
export function formatDate(value: DateLike, language: Language): string {
  return toDate(value).toLocaleDateString(localeOf(language), { year: "numeric", month: "short", day: "numeric" })
}

/** Date and minute, 24-hour; the year only when it is not the current year. `now` is for tests. */
export function formatDateTime(value: DateLike, language: Language, now: Date = new Date()): string {
  const date = toDate(value)
  return date.toLocaleString(localeOf(language), {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  })
}

/** Month and day, the year only when it is not the current year: a date beside a name, where room is short. */
export function formatShortDate(value: DateLike, language: Language, now: Date = new Date()): string {
  const date = toDate(value)
  return date.toLocaleDateString(localeOf(language), { ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }), month: "short", day: "numeric" })
}

/**
 * The full moment with seconds and the zone, for a `title` or a detail panel. Built from its parts so the zone always
 * comes last: zh-CN's own pattern puts it between the date and the time ("2026年12月17日 GMT+8 13:03:35").
 */
export function formatTimestamp(value: DateLike, language: Language): string {
  const date = toDate(value)
  const day = formatDate(date, language)
  const time = date.toLocaleTimeString(localeOf(language), { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
  const zone = new Intl.DateTimeFormat(localeOf(language), { timeZoneName: "short" }).formatToParts(date).find((part) => part.type === "timeZoneName")?.value
  const moment = language === "zh" ? `${day} ${time}` : `${day}, ${time}`
  return zone === undefined ? moment : `${moment} ${zone}`
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** A request log row: the time with seconds today, the date and time with seconds before that. */
export function formatLogTime(value: DateLike, language: Language, now: Date = new Date()): string {
  const date = toDate(value)
  const time = { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" } as const
  if (sameDay(date, now)) return date.toLocaleTimeString(localeOf(language), time)
  return date.toLocaleString(localeOf(language), {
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

/** The words of `ageText`. The dates and weekdays are the locale's own. */
export const AGE_WORDS: Readonly<Record<Language, { readonly now: string; readonly minutes: string; readonly hours: string; readonly yesterday: string }>> = {
  en: { now: "now", minutes: "{n} min", hours: "{n} h", yesterday: "Yesterday" },
  zh: { now: "刚刚", minutes: "{n} 分钟前", hours: "{n} 小时前", yesterday: "昨天" },
  es: { now: "ahora", minutes: "hace {n} min", hours: "hace {n} h", yesterday: "ayer" },
}

/** A date's local calendar day as a number: two dates are `n` calendar days apart. */
export function dayNumber(date: Date): number {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY)
}

/**
 * How long ago, short enough for a list column, the same in every list, feed and palette row: `now`, `5 min`, `2 h`
 * (today, or under 12 hours), `Yesterday`, the weekday within a week (`Fri`), then the date (`Dec 3`), with its year
 * when that is not this year (`Dec 3, 2025`). A time that cannot be read is `""`; one ahead of the clock is `now`.
 */
export function ageText(at: DateLike | undefined, language: Language, now: Date = new Date()): string {
  if (at === undefined) return ""
  const date = toDate(at)
  if (Number.isNaN(date.getTime())) return ""
  const words = AGE_WORDS[language]
  const elapsed = now.getTime() - date.getTime()
  if (elapsed < MINUTE) return words.now
  if (elapsed < HOUR) return words.minutes.replace("{n}", String(Math.floor(elapsed / MINUTE)))
  const days = dayNumber(now) - dayNumber(date)
  if (days <= 0 || elapsed < 12 * HOUR) return words.hours.replace("{n}", String(Math.floor(elapsed / HOUR)))
  if (days === 1) return words.yesterday
  if (days < 7) return date.toLocaleDateString(localeOf(language), { weekday: "short" })
  return formatShortDate(date, language, now)
}

/** A UTC day key (`2026-12-17`) as "Dec 17" / "12月17日", read in UTC so the day does not shift with the zone. */
export function formatUtcDay(day: string, language: Language): string {
  const date = new Date(`${day.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return day
  return date.toLocaleDateString(localeOf(language), { month: "short", day: "numeric", timeZone: "UTC" })
}

/** A month (`2026-12` or a date in it) as "December 2026" / "2026年12月". */
export function formatMonth(period: string, language: Language): string {
  const date = new Date(`${period.slice(0, 7)}-01T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return period
  return date.toLocaleDateString(localeOf(language), { year: "numeric", month: "long", timeZone: "UTC" })
}
