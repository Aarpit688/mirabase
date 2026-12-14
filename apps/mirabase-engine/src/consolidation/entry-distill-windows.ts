import { normalizeForMatch } from "@mirabase/lexical"

import type { FactExtractor } from "../adapters/llm.js"
import type { Engine } from "../engine.js"
import type { MemoryFactInput } from "../memory-model/facts.js"
import { hashParts } from "../processing/lineage-hash.js"
import { llmStageCacheDescriptor, stageCacheFingerprint } from "../processing/stage-cache.js"
import { readCache } from "../processing/meta-cache.js"
import { EXTRACTION_SCHEMA, type DurableExtractionBatch } from "./consolidation-extraction.js"
import {
  distillEntry,
  distillWindowRepliesKey,
  entryDistillationFingerprint,
  entryDistillationPrompt,
  entryDistillationReplyBatch,
  type EntryDistillationInput,
  type ModelUsage,
} from "./entry-distillation.js"
import { normalizeEpisodeRelationText, type EpisodeRelationCandidate } from "./episode-relations.js"

/**
 * Distillation by message window (`/v2` conversation batches with `MIRABASE_MEMORY_EVIDENCE` on, texts too long for
 * one prompt on the developer API, and the `distill_windows` tier of the evaluation tuning, `tuning/eval-tuning.ts`).
 *
 * The text of one conversation batch far exceeds the 2000-character limit of `eventText`, and truncation would cut the
 * newest messages at the end of the batch. The text is split into windows at the message boundaries rendered by
 * `conversations/transcript.ts` and each window is distilled once. Every window text is a verbatim substring of
 * `documents.content`, so quotes from the model can still be found in the current text.
 *
 * Cost: about one model call per window, run serially within one distill concurrency slot.
 */

/**
 * Much lower than `MAX_LEAF_PROMPT_CHARS`: larger input makes the model produce more facts and overrun the output
 * limit.
 */
export const DISTILL_WINDOW_MAX_CHARS = 6_000
/**
 * Evaluation adapter requests carry no timezone and the text is rendered in UTC; dates must be computed in the same timezone as the
 * text.
 */
export const DISTILL_WINDOW_TIMEZONE = "UTC"

/** When an oversized message is cut, a whitespace break is looked for within this many characters. */
const SOFT_BREAK_LOOKBACK = 200
const MESSAGE_SEPARATOR = "\n\n"
/**
 * Line start written by `renderAmlConversation`: `formatAmlTime(ts, true)` or `message time unknown`, followed by the
 * role.
 */
const MESSAGE_BOUNDARY =
  /(?:^|\n\n)(?=\[(?:([+-]?\d{4,6}-\d{2}-\d{2}) \((?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)\) (\d{2}:\d{2})|message time unknown)\] [^\n]+?: )/gu

type MessageSpan = { readonly start: number; readonly end: number; readonly at: string | undefined }

function messageTime(day: string | undefined, time: string | undefined): string | undefined {
  if (day === undefined || time === undefined) return undefined
  const value = new Date(`${day}T${time}:00.000Z`)
  return Number.isNaN(value.getTime()) ? undefined : value.toISOString()
}

/**
 * Splits at message headers. Content before the first header forms its own span; content without headers is one span.
 */
function messageSpans(content: string): readonly MessageSpan[] {
  const heads = [...content.matchAll(MESSAGE_BOUNDARY)].map((match) => ({
    start: match.index + match[0].length,
    at: messageTime(match[1], match[2]),
  }))
  const firstHead = heads[0]?.start
  const preamble: MessageSpan[] = firstHead === 0 ? [] : [{
    start: 0,
    end: firstHead === undefined ? content.length : firstHead - MESSAGE_SEPARATOR.length,
    at: undefined,
  }]
  return [
    ...preamble,
    ...heads.map((head, index) => {
      const next = heads[index + 1]?.start
      return { start: head.start, end: next === undefined ? content.length : next - MESSAGE_SEPARATOR.length, at: head.at }
    }),
  ]
}

function softBreak(content: string, start: number, hardEnd: number): number {
  for (let index = hardEnd; index > Math.max(start, hardEnd - SOFT_BREAK_LOOKBACK); index -= 1) {
    if (/\s/u.test(content.charAt(index - 1))) return index
  }
  const code = content.charCodeAt(hardEnd - 1)
  return code >= 0xd800 && code <= 0xdbff ? hardEnd - 1 : hardEnd
}

/**
 * Cuts an oversized message into several spans. Later spans have no header: the time comes from the window's capturedAt
 * and the speaker is not visible.
 */
function boundedSpans(content: string, span: MessageSpan, maxChars: number): readonly MessageSpan[] {
  const spans: MessageSpan[] = []
  let start = span.start
  while (span.end - start > maxChars) {
    const end = softBreak(content, start, start + maxChars)
    spans.push({ ...span, start, end })
    start = end
  }
  if (span.end > start) spans.push({ ...span, start })
  return spans
}

export type DistillWindow = {
  readonly text: string
  readonly capturedAt: string
  /** Where the window ends in the content (characters, UTF-16 code units). */
  readonly end: number
}

/**
 * Plans the windows: each is at most `maxChars` and adjacent windows overlap by one message. When the overlapping
 * message does not fit there is no overlap; the limit wins. A message with unknown time takes the previous message's
 * time, or `fallbackAt` at the start.
 */
export function planDistillWindows(
  content: string,
  fallbackAt: string,
  maxChars: number = DISTILL_WINDOW_MAX_CHARS,
): readonly DistillWindow[] {
  const spans = messageSpans(content).flatMap((span) => boundedSpans(content, span, maxChars))
  const times: string[] = []
  for (const span of spans) times.push(span.at ?? times.at(-1) ?? fallbackAt)
  const startOf = (index: number): number => spans[index]?.start ?? 0
  const endOf = (index: number): number => spans[index]?.end ?? 0
  const fits = (first: number, last: number): boolean => endOf(last) - startOf(first) <= maxChars
  const windows: DistillWindow[] = []
  let first = 0
  while (first < spans.length) {
    let last = first
    while (last + 1 < spans.length && fits(first, last + 1)) last += 1
    windows.push({ text: content.slice(startOf(first), endOf(last)), capturedAt: times[first] ?? fallbackAt, end: endOf(last) })
    if (last + 1 >= spans.length) break
    first = fits(last, last + 1) ? last : last + 1
  }
  return windows
}

export type DistillWindowRun = {
  readonly input: EntryDistillationInput
  readonly prompt: string
  readonly fingerprint: string
  /** Where the window's text is in the content (characters, UTF-16 code units, `[start, end)`). */
  readonly span?: { readonly start: number; readonly end: number }
}

/**
 * The window runs of an Entry. `limit` (developer API, `ingest/distill-window-limit.ts`) keeps only the first windows:
 * the text after them is not distilled.
 */
export function distillWindowRuns(input: EntryDistillationInput, content: string, limit?: number): readonly DistillWindowRun[] {
  const windows = planDistillWindows(content, input.event.capturedAt)
  return (limit === undefined ? windows : windows.slice(0, limit)).map((window, windowIndex) => {
    const windowInput: EntryDistillationInput = {
      ...input,
      event: { ...input.event, capturedAt: window.capturedAt, content: { kind: "text", text: window.text } },
      textLimit: DISTILL_WINDOW_MAX_CHARS,
      windowIndex,
    }
    const prompt = entryDistillationPrompt(windowInput)
    return {
      input: windowInput, prompt, fingerprint: entryDistillationFingerprint(prompt, input.systemPrompt),
      span: { start: window.end - window.text.length, end: window.end },
    }
  })
}

/** `entry_distillations` still has one row per entry; the fingerprint covers the prompts of all windows. */
export function windowedDistillationFingerprint(runs: readonly DistillWindowRun[]): string {
  return hashParts(["entry-distill-windows-v1", ...runs.map((run) => run.fingerprint)])
}

/**
 * Overlapping windows can differ in casing, whitespace and a final full stop. Keep other punctuation and symbols:
 * merging "C++" with "C#" or "+15%" with "-15%" would also redirect their evidence and relation endpoints.
 * The same sentence at two different times is two facts, so `validFrom` is part of the key.
 */
function factIdentity(fact: MemoryFactInput): string {
  const statement = normalizeForMatch(fact.statement).toLowerCase().trim().replace(/\s+/gu, " ").replace(/([^\s.。])[.。]$/u, "$1")
  return JSON.stringify([statement, fact.validFrom ?? null])
}

function unionSources<T extends { readonly rawEventId?: string; readonly quote?: string }>(
  left: readonly T[],
  right: readonly T[],
): readonly T[] {
  const seen = new Set(left.map((source) => JSON.stringify([source.rawEventId, source.quote])))
  const merged = [...left]
  for (const source of right) {
    const key = JSON.stringify([source.rawEventId, source.quote])
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(source)
  }
  return merged
}

/**
 * Overlapping messages are distilled twice. A repeated fact is kept only from the earliest window with the union of
 * sources, and relation endpoints are redirected to the kept fact; otherwise `ingestEpisodeRelations` finds no endpoint
 * or endpoint evidence and rejects the batch with 422.
 */
export function mergeWindowBatches(batches: readonly DurableExtractionBatch[]): DurableExtractionBatch {
  const kept = new Map<string, MemoryFactInput>()
  const keptIdentity = new Map<string, string>()
  for (const fact of batches.flatMap((batch) => batch.facts)) {
    if (fact.status === "deleted") continue
    const identity = factIdentity(fact)
    keptIdentity.set(fact.id, identity)
    const first = kept.get(identity)
    if (first === undefined) {
      kept.set(identity, fact)
      continue
    }
    const sources = unionSources(first.sources ?? [], fact.sources ?? [])
    kept.set(identity, { ...first, sources })
  }
  const relations = new Map<string, EpisodeRelationCandidate>()
  for (const relation of batches.flatMap((batch) => batch.relations)) {
    const subjectFactId = kept.get(keptIdentity.get(relation.subjectFactId) ?? "")?.id
    const objectFactId = kept.get(keptIdentity.get(relation.objectFactId) ?? "")?.id
    if (subjectFactId === undefined || objectFactId === undefined || subjectFactId === objectFactId) continue
    const key = JSON.stringify([subjectFactId, normalizeEpisodeRelationText(relation.predicate), objectFactId, relation.validFrom ?? ""])
    const first = relations.get(key)
    relations.set(key, first === undefined
      ? { ...relation, subjectFactId, objectFactId }
      : { ...first, sources: unionSources(first.sources, relation.sources) })
  }
  return { facts: [...kept.values()], relations: [...relations.values()] }
}

function addUsage(total: ModelUsage | undefined, usage: ModelUsage | undefined): ModelUsage | undefined {
  if (total === undefined) return usage
  if (usage === undefined) return total
  return {
    modelCalls: total.modelCalls + usage.modelCalls,
    promptChars: total.promptChars + usage.promptChars,
    completionChars: total.completionChars + usage.completionChars,
    estimatedTokens: total.estimatedTokens + usage.estimatedTokens,
  }
}

function replyKey(engine: Engine, entryId: string, run: DistillWindowRun): string {
  return stageCacheFingerprint({
    stage: "distill-window",
    source: { entryId, window: run.input.windowIndex },
    prompt: run.fingerprint,
    schema: EXTRACTION_SCHEMA,
    descriptor: llmStageCacheDescriptor(engine.env),
    correction: "",
    timezone: run.input.timezone,
  })
}

async function readWindowReplies(engine: Engine, entryId: string): Promise<ReadonlyMap<string, string>> {
  const raw = await readCache(engine, distillWindowRepliesKey(entryId))
  if (raw === undefined) return new Map()
  try {
    const decoded: unknown = JSON.parse(raw)
    if (typeof decoded !== "object" || decoded === null) return new Map()
    return new Map(Object.entries(decoded).filter((pair): pair is [string, string] => typeof pair[1] === "string"))
  } catch (error) {
    if (error instanceof SyntaxError) return new Map()
    throw error
  }
}

/**
 * Model replies are text derived from user content. The entry is locked before writing: soft-delete cleanup and purge
 * lock the same row and clear this key, so a call that returns after them must not write the replies back.
 */
async function saveWindowReplies(engine: Engine, entryId: string, replies: ReadonlyMap<string, string>): Promise<void> {
  await engine.db.transaction(async (tx) => {
    const alive = await tx.query(
      "SELECT 1 FROM entries WHERE id = $1 AND tenant = $2 AND deleted = FALSE FOR SHARE",
      [entryId, engine.tenant],
    )
    if (alive.rows.length === 0) return
    await tx.query(
      "INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2",
      [distillWindowRepliesKey(entryId), JSON.stringify(Object.fromEntries(replies))],
    )
  })
}

/**
 * The window a quote was taken from, in code points of the content (`[start, end)`, what PostgreSQL's `substr` counts).
 * A quote cited from several windows takes the earliest window that contains it.
 */
export type WindowQuoteAnchor = { readonly quote: string; readonly start: number; readonly end: number }

/** Code-point offsets of UTF-16 offsets into `content`, in one pass. */
function codePointOffsets(content: string, offsets: readonly number[]): ReadonlyMap<number, number> {
  const sorted = [...new Set(offsets)].sort((left, right) => left - right)
  const result = new Map<number, number>()
  let unit = 0
  let points = 0
  for (const target of sorted) {
    while (unit < target && unit < content.length) {
      const code = content.charCodeAt(unit)
      unit += code >= 0xd800 && code <= 0xdbff && unit + 1 < content.length ? 2 : 1
      points += 1
    }
    result.set(target, points)
  }
  return result
}

/**
 * Where each cited quote was seen (X6 A4): for every window, the quotes of its facts that occur verbatim in the
 * window's text. Provenance then locates the quote in that window rather than at its first occurrence in the content.
 */
export function windowQuoteAnchors(
  content: string,
  runs: readonly Pick<DistillWindowRun, "span">[],
  batches: readonly (DurableExtractionBatch | undefined)[],
): readonly WindowQuoteAnchor[] {
  const found: { readonly quote: string; readonly start: number; readonly end: number }[] = []
  const seen = new Set<string>()
  for (const [index, run] of runs.entries()) {
    const batch = batches[index]
    if (batch === undefined || run.span === undefined) continue
    const text = content.slice(run.span.start, run.span.end)
    for (const fact of batch.facts) {
      for (const source of fact.sources ?? []) {
        const quote = source.quote
        if (quote === undefined || quote === "" || seen.has(quote) || !text.includes(quote)) continue
        seen.add(quote)
        found.push({ quote, start: run.span.start, end: run.span.end })
      }
    }
  }
  const points = codePointOffsets(content, found.flatMap((anchor) => [anchor.start, anchor.end]))
  return found.map((anchor) => ({ quote: anchor.quote, start: points.get(anchor.start) ?? 0, end: points.get(anchor.end) ?? 0 }))
}

export type WindowedDistillationAttempt =
  | {
    readonly kind: "extracted"
    readonly batch: DurableExtractionBatch
    readonly usage?: ModelUsage
    /** Present when the caller passed the content the windows were cut from (`windowQuoteAnchors`). */
    readonly anchors?: readonly WindowQuoteAnchor[]
  }
  /** `maxCalls` model calls were sent and windows remain; their replies are saved, and the next run goes on from them. */
  | { readonly kind: "partial"; readonly usage?: ModelUsage }
  | { readonly kind: "not_configured" }
  /**
   * `extractedThisRun`: windows this run extracted and saved before the failure. A run stopped by its time limit
   * (`MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS`) after some of them gives its slot back and goes on later, like `partial`.
   */
  | { readonly kind: "failed"; readonly reason: string; readonly usage?: ModelUsage; readonly extractedThisRun?: number }

/**
 * Runs all windows, one after another unless `concurrency` says otherwise. If any window fails the entry fails and no
 * fact is stored; the caller retries with its usual backoff. Replies of successful windows are saved so a retry resends
 * only the failed ones; they are cleared when the result is stored or retired, and are kept only for the current set of
 * windows.
 *
 * `usage` is the sum of the calls actually sent and is absent when every window hit the cache. `engine` must be the
 * view of the entry's tenant.
 *
 * `maxCalls` (developer API): after that many model calls with windows still to go, it returns `partial` instead of
 * going on, so the job can give its distillation slot back and continue later from the saved replies.
 *
 * `concurrency` is the model server's stated capacity (`LLM_MAX_INFLIGHT`, `FactExtractor.maxInflight`): that many
 * windows are in flight at once. Absent or 1, windows are sent serially, exactly as before the setting existed. After
 * a window fails no further window is started; the ones already in flight finish and their replies are saved, since
 * the server is generating them anyway. The merged batch is in window order whatever order the replies arrive in.
 *
 * Once `signal` is aborted no further window is sent: the run fails with the abort's reason, and `extractedThisRun`
 * counts the windows saved before it.
 */
export async function distillEntryWindows(
  engine: Engine,
  extractor: FactExtractor,
  entryId: string,
  runs: readonly DistillWindowRun[],
  signal?: AbortSignal,
  maxCalls?: number,
  concurrency?: number,
  content?: string,
): Promise<WindowedDistillationAttempt> {
  const stored = await readWindowReplies(engine, entryId)
  const keyed = runs.map((run) => ({ run, key: replyKey(engine, entryId, run) }))
  const replies = new Map(keyed.flatMap(({ key }) => {
    const reply = stored.get(key)
    return reply === undefined ? [] : [[key, reply] as const]
  }))
  const batches: (DurableExtractionBatch | undefined)[] = keyed.map(() => undefined)
  let usage: ModelUsage | undefined
  let calls = 0
  let extracted = 0
  let next = 0
  let partial = false
  let stopped: { readonly kind: "not_configured" } | { readonly kind: "failed"; readonly reason: string } | undefined
  // Saves are chained: each writes the whole map, and two interleaved writes could store the older one last.
  let saving: Promise<void> = Promise.resolve()
  const lane = async (): Promise<void> => {
    while (stopped === undefined && !partial && next < keyed.length) {
      const index = next
      next += 1
      const item = keyed[index]
      if (item === undefined) return
      const reply = replies.get(item.key)
      const reused = reply === undefined ? undefined : entryDistillationReplyBatch(entryId, item.run.input, reply)
      if (reused !== undefined) {
        batches[index] = reused
        continue
      }
      if (maxCalls !== undefined && calls >= maxCalls) {
        partial = true
        return
      }
      // The run was stopped (its time limit, a cancel, a lost lease) while the previous window was answered or saved:
      // no further window is sent. Not left to the model client to refuse an already-aborted signal; the run ends as
      // one stopped mid-call does, keeping the windows it saved.
      if (signal?.aborted === true) {
        stopped ??= { kind: "failed", reason: signal.reason instanceof Error ? signal.reason.message : "aborted" }
        return
      }
      calls += 1
      const attempt = await distillEntry(extractor, entryId, item.run.input, item.run.prompt, signal)
      if (attempt.kind === "not_configured") {
        stopped ??= attempt
        return
      }
      usage = addUsage(usage, attempt.usage)
      if (attempt.kind === "failed") {
        stopped ??= { kind: "failed", reason: attempt.reason }
        return
      }
      batches[index] = attempt.batch
      replies.set(item.key, attempt.reply)
      saving = saving.then(() => saveWindowReplies(engine, entryId, replies))
      await saving
      extracted += 1
    }
  }
  const lanes = Math.max(1, Math.min(concurrency ?? 1, keyed.length))
  const settled = await Promise.allSettled(Array.from({ length: lanes }, () => lane()))
  for (const result of settled) {
    if (result.status === "rejected") throw result.reason
  }
  if (stopped?.kind === "not_configured") return stopped
  if (stopped !== undefined) {
    return {
      kind: "failed", reason: stopped.reason, ...(usage === undefined ? {} : { usage }), ...(extracted === 0 ? {} : { extractedThisRun: extracted }),
    }
  }
  if (partial) return { kind: "partial", ...(usage === undefined ? {} : { usage }) }
  const merged = batches.filter((batch): batch is DurableExtractionBatch => batch !== undefined)
  return {
    kind: "extracted",
    batch: mergeWindowBatches(merged),
    ...(usage === undefined ? {} : { usage }),
    ...(content === undefined ? {} : { anchors: windowQuoteAnchors(content, runs, batches) }),
  }
}
