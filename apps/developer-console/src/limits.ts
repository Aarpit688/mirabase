import { localeOf, lookup, type Language, type Translate } from "./i18n.ts"
import { formatBytes } from "./snippets.ts"

// Names and values of the limits the Usage page lists. Shared by both editions, so nothing here belongs to billing.

/**
 * The limit names the engine reports on `GET /v2/limits` (`limitFigures` in the engine's identity routes). Each has a
 * `limit.<name>` label in both languages (`limits.test.ts` checks the engine's list against these labels); a name the
 * console has no label for is not shown at all rather than as its code.
 */
export function limitLabel(name: string, language: Language): string | undefined {
  const label = lookup(language, `limit.${name}`, "")
  return label === "" ? undefined : label
}

/** A limit's value in its unit: bytes as KiB/MiB/GiB, days as days, micro-dollars as dollars, else a plain number. */
export function formatLimit(name: string, value: number, language: Language, t: Translate): string {
  const locale = localeOf(language)
  if (name.endsWith("_bytes")) return formatBytes(value, language)
  if (name.endsWith("_days")) return t("usage.limit.days", { n: value })
  if (name.includes("micro_usd")) return new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(value / 1_000_000)
  return new Intl.NumberFormat(locale).format(value)
}
