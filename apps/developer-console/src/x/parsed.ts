import { localeOf, type Language, type Translate } from "../i18n.ts"
import type { Modality, Parsed } from "../space-data.ts"

/**
 * What was parsed from a file, in the two or three figures that matter for its kind: a recording says its length and
 * speakers, a table its sheets, rows and columns, anything else its passages and characters.
 */
export function parsedSummary(parsed: Parsed | undefined, modality: Modality, t: Translate, language: Language): string {
  if (parsed === undefined) return ""
  const n = (value: number): string => value.toLocaleString(localeOf(language))
  const parts: string[] = []
  if (parsed.duration_ms !== undefined) parts.push(t("parsed.minutes", { n: n(Math.max(1, Math.round(parsed.duration_ms / 60000))) }))
  if (parsed.speakers !== undefined) parts.push(t("parsed.speakers", { n: n(parsed.speakers) }))
  if (parsed.sheets !== undefined) {
    parts.push(t("parsed.sheets", { n: n(parsed.sheets) }), t("parsed.rows", { n: n(parsed.rows ?? 0) }), t("parsed.columns", { n: n(parsed.columns ?? 0) }))
  }
  if (parts.length === 0 || modality === "audio" || modality === "video") parts.push(t("parsed.passages", { n: n(parsed.passages) }))
  if (parts.length === 1) parts.push(t("parsed.characters", { n: n(parsed.characters) }))
  return parts.slice(0, 3).join(" · ")
}
