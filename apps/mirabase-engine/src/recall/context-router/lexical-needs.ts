import { lexicalQuery } from "@mirabase/lexical"

import type { CandidateRef } from "../recall-candidates.js"
import { answersQuestion } from "./coverage.js"
import { MAX_TASK_CLAUSES } from "./task-clauses.js"

/** All reads use the same authorized FTS branch. The callback records matched lexemes, never document text. */
type Read = (query: string, limit: number, matched: (id: string, terms: readonly string[]) => void) => Promise<readonly CandidateRef[]>

/** A short follow-up can contribute one lead per missing clause. */
const LOOKUP_LIMIT = 4

/**
 * Many reports on one subject can take every lexical slot before packing sees a single hit for the other subjects, and
 * the first read searches only the start of a long task: about 33 Chinese characters, or 64 different ASCII words. So a
 * clause without a hit is searched on its own, at most three of them. Never relax an explicit phrase. The first `limit`
 * refs are the candidates; hits that gave up their place to a lead follow behind them.
 */
export async function lexicalCandidates(
  task: string, clauses: readonly string[], limit: number, read: Read, signal?: AbortSignal,
): Promise<readonly CandidateRef[]> {
  const whole = lexicalQuery(task)
  if (clauses.length < 2 || limit < 2 || whole.phrased) return read(task, limit, () => {})
  const matches = new Map<string, readonly string[]>()
  const first = await read(task, limit, (id, terms) => matches.set(id, terms))
  signal?.throwIfAborted()
  // A window with room holds every passage with one of the searched words: only other words can find more. The search
  // expression has more words than `terms`, but the lexical floor of a task with Chinese counts only `terms`: a hit
  // below that floor may match through one of the others, and its own clause can still lift it.
  const belowFloor = first.some((ref) => ref.ftsMatch !== true)
  const searched = new Set(belowFloor ? whole.terms : whole.match.split(" | "))
  const canFindMore = (terms: readonly string[]): boolean => first.length >= limit || terms.some((term) => !searched.has(term))

  let lookups = 0
  const leads = await Promise.all(clauses.map(async (query) => {
    const { terms } = lexicalQuery(query, undefined, { dropStopwords: true })
    const answers = answersQuestion(query, terms)
    const useful = (ref: CandidateRef, matched: readonly string[]) => ref.ftsMatch === true
      && answers(terms.filter((term) => matched.includes(term)))
    const present = first.find((ref) => useful(ref, matches.get(ref.chunkId) ?? []))
    if (present !== undefined || !canFindMore(terms) || ++lookups > MAX_TASK_CLAUSES) return present
    const extra = new Map<string, readonly string[]>()
    const refs = await read(query, Math.min(limit, LOOKUP_LIMIT), (id, words) => extra.set(id, words))
    return refs.find((ref) => useful(ref, extra.get(ref.chunkId) ?? []))
  }))
  signal?.throwIfAborted()
  // The whole task can leave a hit in the window below its lexical floor. The lookup that found it judged it by its own
  // clause.
  const leadIds = new Set(leads.map((lead) => lead?.chunkId))
  const window = first.map((ref) => leadIds.has(ref.chunkId) ? { ...ref, ftsMatch: true } : ref)
  const protectedIds = new Set(first.slice(0, 1).map((ref) => ref.chunkId))
  // When the window has few places, keep existing representatives before adding any new ones.
  const existing = new Set(first.map((ref) => ref.chunkId))
  for (const lead of leads) {
    if (lead !== undefined && existing.has(lead.chunkId)) protectedIds.add(lead.chunkId)
  }
  const additions: CandidateRef[] = []
  for (const lead of leads) {
    if (lead === undefined || protectedIds.has(lead.chunkId) || protectedIds.size >= limit) continue
    protectedIds.add(lead.chunkId)
    additions.push(lead)
  }
  // The window is ordered by matched words, but the pack ranks by score: the lowest scores give up their place, not the
  // end of the window. Behind the limit they keep their lexical match, which a named file or a recent change needs.
  const spare = window.filter((ref) => !protectedIds.has(ref.chunkId)).toSorted((left, right) => right.score - left.score)
  const released = spare.slice(limit - protectedIds.size)
  return [...window.filter((ref) => !released.includes(ref)), ...additions, ...released]
}
