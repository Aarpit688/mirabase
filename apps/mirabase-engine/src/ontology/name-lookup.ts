import { nameKey } from "./local-key.js"
import { normalizeIdentityKey } from "./validate.js"

/**
 * The deterministic half of finding typed entities by what a question calls them (`entity-lookup.ts` is the database
 * half). No model call, no fuzzy similarity: a name matches only as an exact name, an identity key, or a contiguous
 * piece of text, so 华东物流 never finds 东华物流, 北极光 never finds 北极星, and two people called 张伟 stay two.
 *
 * - `dictionaryProbes`: every contiguous piece of a text (in `nameKey` form) that could be a stored name, cut at word
 *   boundaries for Latin script, plus the identity-key shapes in it (contract numbers, e-mail addresses). The database
 *   answers which of them are names it holds, through the existing name index.
 * - `maximalHits`: of the pieces that were names, only those not inside a longer one at the same place: the question
 *   "星衡精工机械（苏州）有限公司是供应商吗" names that company, not the 星衡精工 inside it.
 * - `containmentAllowed`: whether a short name the planner or a quotation gave may find longer stored names that contain
 *   it (星衡精工 → 星衡精工机械（苏州）有限公司). Han text needs two characters, Latin text three letters on word
 *   boundaries. The caller turns more than one hit into an ambiguous answer (every candidate, marked) and too many into
 *   none: a piece of a name is never resolved by guessing.
 * - `quotedNames`: names the question puts in quotation marks or book-title marks.
 */

/** The longest piece of text looked up as one name (code points). */
export const MAX_NAME_CHARS = 48
/** At most this many pieces of one text are looked up (the text is cut to fit). */
export const MAX_PROBES = 2_000
/** The shortest Han name looked up as a piece of a longer text or contained in a longer name. */
export const MIN_HAN_CHARS = 2
/** The shortest Latin name looked up as a piece of a longer text or contained in a longer name. */
export const MIN_LATIN_CHARS = 3

const LATIN_OR_DIGIT = /[\p{Script=Latin}\p{N}]/u
const HAN = /\p{Script=Han}/u

/** A piece of text that holds no letter of a name: punctuation, spaces, digits alone. */
const NAMELESS = /^[\s\p{P}\p{S}\p{N}]*$/u

const isWordChar = (char: string | undefined): boolean => char !== undefined && LATIN_OR_DIGIT.test(char)

/** Whether `piece` (code points `start`..`end` of `chars`) starts and ends on a word boundary for Latin script. */
function onWordBoundary(chars: readonly string[], start: number, end: number): boolean {
  const first = chars[start], last = chars[end - 1]
  if (isWordChar(first) && isWordChar(chars[start - 1])) return false
  if (isWordChar(last) && isWordChar(chars[end])) return false
  return true
}

/** Whether a name key is long enough to be looked up as a piece of a text or inside a longer name. */
export function substantialName(key: string): boolean {
  if (NAMELESS.test(key)) return false
  const han = [...key].filter((char) => HAN.test(char)).length
  if (han >= MIN_HAN_CHARS) return true
  const latin = [...key].filter((char) => /\p{Script=Latin}/u.test(char)).length
  return han === 0 && latin >= MIN_LATIN_CHARS
}

export type Piece = { readonly key: string; readonly start: number; readonly end: number }

/**
 * The pieces of `text` that could be stored names, in `nameKey` form with their code-point positions in `nameKey(text)`.
 * Only substantial pieces on word boundaries, without leading or trailing spaces; at most `MAX_PROBES`.
 */
export function textPieces(text: string): readonly Piece[] {
  const chars = [...nameKey(text)]
  const out: Piece[] = []
  const seen = new Set<string>()
  for (let start = 0; start < chars.length && out.length < MAX_PROBES; start += 1) {
    if (chars[start] === " ") continue
    for (let end = start + 1; end <= Math.min(chars.length, start + MAX_NAME_CHARS) && out.length < MAX_PROBES; end += 1) {
      if (chars[end - 1] === " ") continue
      if (!onWordBoundary(chars, start, end)) continue
      const key = chars.slice(start, end).join("")
      if (!substantialName(key)) continue
      out.push({ key, start, end })
      seen.add(key)
    }
  }
  return out
}

/** Contract numbers in a text: letters and digits joined by `-`, `_`, `/` or `.` with a digit (XH-2024-207), or C09. */
export function contractNumbersIn(text: string): readonly string[] {
  const out = new Set<string>()
  const normalized = text.normalize("NFKC")
  for (const match of normalized.matchAll(/(?<![\p{Script=Latin}\p{N}])[A-Za-z][A-Za-z0-9]*(?:[-_/.][A-Za-z0-9]+)+(?![\p{Script=Latin}\p{N}])/gu)) {
    const raw = match[0].replace(/(?<![.])[.]+$/u, "")
    if (!/\d/u.test(raw)) continue
    const key = normalizeIdentityKey("contract_no", raw)
    if (key !== undefined) out.add(key)
  }
  for (const match of normalized.matchAll(/(?<![\p{Script=Latin}\p{N}])[A-Za-z]{1,8}\d{2,}(?![\p{Script=Latin}\p{N}])/gu)) {
    const key = normalizeIdentityKey("contract_no", match[0])
    if (key !== undefined) out.add(key)
  }
  return [...out]
}

/** E-mail addresses in a text, in identity-key form. */
export function emailsIn(text: string): readonly string[] {
  const out = new Set<string>()
  for (const match of text.normalize("NFKC").matchAll(/(?<![^\s@，。；：（）()<>"“”])[^\s@，。；：（）()<>"“”]+@[^\s@，。；：（）()<>"“”]+\.[A-Za-z]{2,}/gu)) {
    const key = normalizeIdentityKey("email", match[0])
    if (key !== undefined) out.add(key)
  }
  return [...out]
}

/** Employee ids in a text (E1023, E017): a capital letter and three or more digits standing alone. */
export function employeeIdsIn(text: string): readonly string[] {
  const out = new Set<string>()
  for (const match of text.normalize("NFKC").matchAll(/(?<![\p{Script=Latin}\p{N}])[A-Z]\d{3,6}(?![\p{Script=Latin}\p{N}])/gu)) out.add(match[0])
  return [...out]
}

export type DictionaryProbes = {
  readonly pieces: readonly Piece[]
  readonly contractNos: readonly string[]
  readonly emails: readonly string[]
  readonly employeeIds: readonly string[]
}

/** Everything of `text` that is looked up in the name and key index. */
export function dictionaryProbes(text: string): DictionaryProbes {
  return { pieces: textPieces(text), contractNos: contractNumbersIn(text), emails: emailsIn(text), employeeIds: employeeIdsIn(text) }
}

/**
 * Of the pieces that are stored names, those not strictly inside a longer stored name that overlaps them: the longest
 * name at each place wins. Two names that overlap without one containing the other are both kept (the text is
 * ambiguous there; the caller shows both or neither, it does not choose).
 */
export function maximalHits<T extends Piece>(hits: readonly T[]): readonly T[] {
  return hits.filter((hit) => !hits.some((other) => other !== hit && other.start <= hit.start && other.end >= hit.end
    && other.end - other.start > hit.end - hit.start))
}

/**
 * Whether a stored name (`stored`, in `nameKey` form) contains the looked-up name `probe` as a piece: substantial,
 * shorter than the stored name, and on word boundaries for Latin script. Exact equality is not containment.
 */
export function containmentAllowed(probe: string, stored: string): boolean {
  if (probe === stored || !substantialName(probe)) return false
  const chars = [...stored], wanted = [...probe]
  for (let start = 0; start + wanted.length <= chars.length; start += 1) {
    if (chars.slice(start, start + wanted.length).join("") !== probe) continue
    if (onWordBoundary(chars, start, start + wanted.length)) return true
  }
  return false
}

const QUOTED = /[“"「『《‘]([^”"」』》’\n]{1,60})[”"」』》’]/gu

/** Names a text puts in quotation marks or book-title marks (“老张”, 《差旅费用管理办法》, "Kevin Lam"). */
export function quotedNames(text: string): readonly string[] {
  const out: string[] = []
  for (const match of text.normalize("NFKC").matchAll(QUOTED)) {
    const name = (match[1] ?? "").trim()
    if (name !== "" && !out.includes(name)) out.push(name)
  }
  return out
}
