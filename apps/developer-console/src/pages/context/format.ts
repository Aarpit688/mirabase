/** Numbers and names the parts of the Context page write the same way. */
import { localeOf, type Language } from "../../i18n.ts"

export const num = (value: number, language: Language): string => Math.round(value).toLocaleString(localeOf(language))

/** A relevance score from 0 to 1, with two decimals. */
export const scoreText = (value: number, language: Language): string => value.toLocaleString(localeOf(language), { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** A text on one line, for a row. */
export const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim()

/** What a page may show of a key: enough to tell two apart, never the secret part. */
export const keyPrefixOf = (key: string): string => key.slice(0, 12)
