import type { ChunkHit } from "../chunk-hit.js"
import type { RoutedItem } from "./assemble.js"
import { originOf, type WithItemOrigin } from "./item-origin.js"

/**
 * Coverage check of the `deep` tier (a pure function): after the first packing pass, which needs of the plan have no
 * supporting item in the pack.
 *
 * No model is called. A need is supported when either holds:
 * 1. a chunk selected by the need's own retrieval is visible in the pack;
 * 2. one item contains most of the need's terms, including at least one in its visible text.
 *
 * A model judgment would cost another generation, and the question here is only whether any item is related, not
 * whether the answer is right.
 */

/** A need is supported by an item when at least this share of its content terms occurs in that item. */
export const COVERED_TERM_SHARE = 0.6

const LATIN_STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for", "from", "how", "i", "in", "is", "it", "its", "me", "my",
  "of", "on", "or", "our", "the", "their", "this", "to", "us", "was", "we", "what", "when", "where", "which", "who", "why", "with", "you", "your",
])
const CJK = /[㐀-䶿一-鿿豈-﫿]/u
const LATIN_WORD = /[A-Za-z0-9][A-Za-z0-9_.-]*/gu
/** Chinese characters that only mark the form of a question; they are not content terms. */
const CJK_FUNCTION = /[的了吗呢吧啊是在有和与及或把被给对从向要会能可该么什怎哪谁几多少个这那些我你他她它们]/u

/**
 * The content terms of a query: English non-stopwords (lowercased) and Chinese bigrams (after removing question
 * characters).
 */
export function needTerms(query: string): readonly string[] {
  const latin = (query.match(LATIN_WORD) ?? []).map((word) => word.toLowerCase()).filter((word) => word.length > 1 && !LATIN_STOPWORDS.has(word))
  const cjk = [...query].filter((char) => CJK.test(char) && !CJK_FUNCTION.test(char))
  const bigrams: string[] = []
  for (let index = 0; index + 1 < cjk.length; index += 1) bigrams.push(`${cjk[index] ?? ""}${cjk[index + 1] ?? ""}`)
  return [...new Set([...latin, ...bigrams])]
}

export type CoverageNeed = {
  readonly query: string
  /** Best first, from this need's own reranker. Never serialized. */
  readonly hits: readonly Pick<ChunkHit, "entry_id" | "version_id" | "chunk_id" | "text">[]
}

type EvidenceItem = Pick<RoutedItem, "entry_id" | "version_id" | "title" | "text" | "path"> & WithItemOrigin

/** Merged passages keep all their chunk ids even when trimming or grading cut away the matching chunk.
 * Require the selected text to survive too. Shorter excerpts can still qualify by their visible terms. */
export function showsHit(item: EvidenceItem, hit: CoverageNeed["hits"][number]): boolean {
  const origin = originOf(item)
  if (origin === undefined || item.entry_id !== hit.entry_id || item.version_id !== hit.version_id
      || origin.versionId !== hit.version_id || !origin.chunkIds.includes(hit.chunk_id)) return false
  const text = hit.text.replace(/\s+/gu, " ").trim()
  return text !== "" && item.text.replace(/\s+/gu, " ").includes(text)
}

/** Match Chinese bigrams in running text, but do not count "port" in "report" or "auth" in "oauth". */
function hasTerm(text: string, term: string): boolean {
  if (CJK.test(term)) return text.includes(term)
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
    if (!/[a-z0-9]/u.test(text[at - 1] ?? "") && !/[a-z0-9]/u.test(text[at + term.length] ?? "")) return true
  }
  return false
}

function itemCovers(item: EvidenceItem, terms: readonly string[]): boolean {
  if (terms.length === 0) return false
  const body = item.text.toLowerCase()
  if (!terms.some((term) => hasTerm(body, term))) return false
  const metadata = `${item.title}\n${item.path ?? ""}`.toLowerCase()
  const found = terms.filter((term) => hasTerm(body, term) || hasTerm(metadata, term)).length
  return found / terms.length >= COVERED_TERM_SHARE
}

/** Indexes, in plan order, of the needs with no supporting item in the pack. */
export function uncoveredNeeds(
  needs: readonly CoverageNeed[],
  items: readonly EvidenceItem[],
): readonly number[] {
  return needs.flatMap((need, index) => {
    if (need.hits.some((hit) => items.some((item) => showsHit(item, hit)))) return []
    const terms = needTerms(need.query.replace(/\.(?=\s|$)/gu, ""))
    return items.some((item) => itemCovers(item, terms)) ? [] : [index]
  })
}

/**
 * A pass's second answer can outrank every answer of another pass. Reserve space in the leading full
 * passages for the best eligible chunk of each need. Keep the overall leader, protected hits and the
 * tail, removing only competing hits ahead of the last representative. Scores stay the reranker's.
 * The assembler tries this only on an under-covered pack and checks the result after all cuts.
 */
export function reserveNeedEvidence(
  hits: readonly ChunkHit[], needs: readonly CoverageNeed[], slots: number, protectedIds: ReadonlySet<string>,
): readonly ChunkHit[] {
  const ranked = hits.toSorted((a, b) => b.score - a.score)
  const selected = new Set<string>()
  for (const need of needs) {
    const best = need.hits.find((candidate) => hits.some((hit) => hit.chunk_id === candidate.chunk_id
      && hit.entry_id === candidate.entry_id && hit.version_id === candidate.version_id))
    if (best !== undefined) selected.add(best.chunk_id)
  }
  const last = ranked.findLastIndex((hit) => selected.has(hit.chunk_id))
  if (last < slots || last < 2) return hits
  const drop = new Set<string>()
  for (let index = last - 1; index > 0 && last - drop.size >= slots; index -= 1) {
    const hit = ranked[index]
    if (hit !== undefined && !selected.has(hit.chunk_id) && !protectedIds.has(hit.chunk_id)) drop.add(hit.chunk_id)
  }
  return drop.size === 0 ? hits : hits.filter((hit) => !drop.has(hit.chunk_id))
}
