import { timePhase } from "../../observability/request-phases.js"
import { createHash } from "node:crypto"

import { resolveRecallPolicy, type RecallPolicy } from "@mirabase/retrieval-policy"

import { AGENT_ROLE, type AuthContext } from "../../access/auth/model.js"
import type { MemoryContextResponse, MemoryContextSection } from "../../contracts/memory-context-contract.js"
import { embedQueryShared, QUERY_EMBED_SLOW, queryEmbeddingPartition, queryEmbedWaitMs, withinQueryEmbedWait } from "../query-embedding-cache.js"
import { buildCloudRetrievalFilter, collectCloudCandidates, runBranch } from "../retrieval-candidates.js"
import { tableEvidenceForContextRoute, tableEvidenceProjections, type TableEvidence } from "../table-evidence.js"
import { spaceAccessMode } from "../../access/space-access.js"
import { countContextTokens } from "../../adapters/context-tokenizer.js"
import { contextRerankBudgetMs, rerankerConfigured } from "../../adapters/rerank.js"
import type { Engine } from "../../engine.js"
import { EngineError } from "../../engine-error.js"
import { agentMemoryRef } from "../../entries/agent-memory-policy.js"
import { readRootCandidateScope } from "../../paths/read-root.js"
import type { CandidateAuthority } from "../candidate-authority.js"
import { readPassageTimes, type PassageTimes } from "../../entries/entry-times.js"
import { readEntryCards } from "../../entries/entry-cards.js"
import { readEntryUrls } from "../../entries/entry-urls.js"
import { readEntryPaths, type EntryPath } from "../../paths/resolve.js"
import { readEntryDuplicates } from "../entry-duplicates.js"
import { aggregateIntent, aggregateText, COMPUTED_TABLE_MARKER } from "../../tables/aggregate.js"
import { mergeHitExplains, type ExplainOrigin, type ExplainPlan, type ExplainRecorder, type HitExplain } from "../retrieval-explain.js"
import { carriedFactMemories } from "../carried-facts.js"
import { interleaveClauseHits, lexicalClauses, taskClauses } from "./task-clauses.js"
import { lexicalCandidates } from "./lexical-needs.js"
import { taskLexicalCoverage } from "./task-coverage.js"
import { contextPassages, firstSentence } from "../context-passages.js"
import { WHOLE_TEXT, wholeTextOf, withoutWholeTextWhereMasked } from "./graded-detail.js"
import { chooseByOrigin, contextItemOriginMode, ITEM_ORIGIN, originOf, sameIds, type ItemOrigin, type ItemOriginMode } from "./item-origin.js"
import { applyAfterRetrieveHooks } from "./after-retrieve.js"
import { buildEvidenceLedger, parseQueryIntent } from "../evidence-ledger.js"
import { evidenceSelection, plannedWindowEvidence, recentEvidenceCandidates, type EvidenceRead } from "../evidence-read.js"
import { resolveAnswerTimezone, zonedDate } from "../answer-dates.js"
import { statedDateOf, type StatedDate } from "../passage-dates.js"
import { readEntrySubjects, type EntrySubject } from "../../entries/entry-subjects.js"
import { RECENCY_TOPIC_BAND, sameSubject } from "../recency.js"
import { freshKey, freshTextBranch, settledFreshHits, withFreshTail, type FreshTextAuthority, type FreshTextHit } from "../fresh-text.js"
import { directiveMode, freshTailEnabled, standingContextEnabled, taskMemoryEnabled } from "../../memory/capability-switches.js"
import { maskItemsByDirectives, readDirectives } from "../directive-masking.js"
import {
  agentStartMemoryView, contextMemoryReadLimit, deliveredMemoryIds, deliveredViewStillHeld, readVisibleMemories, type VisibleMemories,
} from "../memory-fusion-read.js"
import { referenceCenterFor, taskMemoriesOf, taskMemoriesStillHeld, type TaskMemoryRead } from "../applicable-memory-read.js"
import { rehydrateAuthorizedRecallCandidates, type RecallAuthorityBoundary } from "../recall-authority.js"
import { ftsBranch, type CandidateRef, type FtsEngine } from "../recall-candidates.js"
import { selectAuthorizedRecallHits, toCandidateRef, type RecallSelection } from "../recall-selection.js"
import { createRerankBudget, type RerankBudget } from "../rerank-budget.js"
import { log } from "../../observability/logger.js"
import type { CandidateFilter } from "../recall-scope.js"
import type { ContextReadSelection } from "../context-scope.js"
import type { ChunkHit } from "../chunk-hit.js"
import { assembleContextPack, type AssembleInput, type ComputedTableOption, type MemoryViewInput, type PackMetering, type RoutedContext, type RoutedFactMemory, type RoutedItem, type WholeSheetOption } from "./assemble.js"
import { contextTierDeadlineMs, CONTEXT_SOURCES, planContext, type ContextPlan, type ContextPlanInput, type ContextTier } from "./plan.js"
import { lexicalNeeds, showsHit, uncoveredNeeds, type CoverageNeed } from "./coverage.js"
import { contextEntryShareLiftEnabled } from "./entry-share-lift.js"
import { knowledgeHits, type KnowledgeFactReader, type KnowledgeMark } from "./knowledge-facts.js"
import { cachedFeedbackMultipliers, contextFeedbackWeightsEnabled } from "./feedback-weights.js"
import { contextPlannerMetrics, contextRerankMetrics } from "./metrics.js"
import { MAX_HITS_PER_NEED, plannerCredential, type ContextNeedsPlan } from "./planner.js"
import { plannerRule, runContextPlanner, type PlannerOutcome } from "./planner-run.js"
import { entityCardSourcesHeld, routeEntities, skippedEntityRoute, type EntityRouteOutcome } from "./entity-route.js"
import { ENTITY_CARD, maskEntityCard } from "./entity-card-item.js"
import type { ContextEntityRouteConfig } from "../../developer-api/knowledge-ontology-config.js"
import { capPerEntry, knobsRerank, type RetrievalKnobs } from "../retrieval-profiles.js"
import { summarizeSkill, type SkillSummary } from "./skill-index.js"
import {
  agentProfileCandidates,
  namedFileCandidates,
  recentChangeCandidates,
  recentChangeLimit,
  skillCandidates,
  type ChangeCandidates,
  type SkillCandidates,
  standingCandidates,
  positionChunkCandidates,
} from "./sources.js"
import { markedByDocument, namesOnlyAPlace, positionalReference, resolvePosition, type PositionalReference } from "./positional.js"

/**
 * Questions that look like aggregation: total, sum, most, average, ranking and the like. Only these get the whole
 * table, because the matched rows cannot produce a total. Questions about a single value get the matched rows, so that
 * one table does not push out other material.
 */
const AGGREGATE_TASK = /一共|总共|合计|总计|总和|总数|总量|多少台|多少个|多少件|多少条|多少笔|多少次|最多|最少|最高|最低|最大|最小|平均|排名|前几|占比|比例|分别|每个|各个|\b(?:total|sum|how many|most|least|highest|lowest|average|count|rank|top|each)\b/iu

export type ContextRouteRequest = Pick<ContextPlanInput, "task" | "purpose" | "weights" | "tier" | "budgetTokens" | "candidateBudgetTokens" | "metering" | "defaultOff" | "detail"> & {
  readonly compactView?: PackMetering["compactView"]
  readonly haveMemoryEtag?: string
  /**
   * Only `/v2/retrieval/answer` passes `false`: the memory source still yields items relevant to the question, but
   * neither memory block is included, the view nor `memory_for_task`. They have no citation ids the answer can use, so
   * giving them to the model only takes budget. When omitted, the behavior equals `context`.
   */
  readonly memoryView?: false
  /**
   * The evidence read path of the developer API (`MIRABASE_MEMORY_EVIDENCE`). Applies only to tiers that use semantics;
   * `fast` is unchanged.
   */
  readonly evidence?: EvidenceRead
  /**
   * Of a set of distilled facts, returns those the caller can read and that are confirmed (evidence read path). Only
   * when given do items get a `memory`: the fact whose projection was hit, or a fact the source chunk itself carries.
   * Visibility is decided by the caller, by the same check as `/v2/memories`; `context` and `answer` pass the same
   * reader.
   */
  readonly factMemories?: (factIds: readonly string[]) => Promise<ReadonlyMap<string, RoutedFactMemory>>
  /**
   * Knowledge items (`MIRABASE_CONTEXT_KNOWLEDGE`, `knowledge-facts.ts`): reads which carried facts are document facts
   * the caller can read, with their quotes and source counts. Only with `factMemories`. When given, a task passage whose
   * carried fact covers it is packed as that fact (its quote, with the statement attached); `selected_by` is
   * `knowledge`. Not used with `asOf` (`knowledge:skipped:as_of`): source counts describe the present. When omitted,
   * packing is unchanged.
   */
  readonly knowledgeFacts?: KnowledgeFactReader
  /**
   * The developer API `filter`: metadata, source type and occurrence time. It is merged into the descriptor all sources
   * share, so candidates, the fresh buffer and the final check see the same narrowing. The memory view does not use
   * this descriptor and is unaffected.
   */
  readonly narrowing?: Pick<CandidateFilter, "labels" | "sourceTypes" | "entryTimeFrom" | "entryTimeTo" | "labelExpression">
  /**
   * The sentence table aggregates are read from (`tables/aggregate.ts`); defaults to `task`. `/v2/retrieval/answer`
   * passes the original question of this turn: for a follow-up, `task` is prefixed with the previous question, and
   * computing from it would merge the conditions of both turns into one filter.
   */
  readonly tableQuestion?: string
  /**
   * The developer API `explain: true`: records candidates, reranking, the floor, boosts and newest-first, and adds
   * `explainItems` to the result. Observation only: when omitted, candidate, selection and packing computations and
   * results are unchanged.
   */
  readonly explain?: ExplainRecorder
  /**
   * Caller controls and retrieval profiles of the developer API (`recall/retrieval-profiles.ts`). The tier is already
   * merged into `tier`. Used here: `rerank: false` skips reranking (and the per-clause passes, which exist only for
   * their own reranking); `min_score` replaces the floor and drops task hits whose rerank score is below it;
   * `max_per_entry` is a hard per-entry cap on task hits; the profile's two widths replace the candidate count and the
   * rerank pool. Named files, recent changes, skills and profiles are unaffected, since they are not fetched by
   * relevance. When omitted or empty, the behavior is unchanged.
   */
  readonly knobs?: RetrievalKnobs
  /**
   * The caller's reference time and time zone (`reference_time`, `timezone`). The planning step computes "today" from
   * it, with the same clock as time words; defaults to now and the deployment time zone.
   */
  readonly clock?: { readonly now: Date; readonly timeZone?: string }
  /**
   * Flag items with `duplicate` (`recall/entry-duplicates.ts`, `docs/duplicate-flag.md`): passed only by
   * `POST /v2/retrieval/context`. Answer citations carry no flag, and without it the extra statement is not run.
   */
  readonly flagDuplicates?: true
  /**
   * The developer API `as_of`: route as of an earlier moment. Every rehydration keeps only chunks of the version each
   * entry had then (`ContextReadSelection.strictAsOf`), whichever source proposed them. Sources that describe the
   * present are not read: the fresh buffer (versions still in flight), recent changes, standing context and the memory
   * view.
   */
  readonly asOf?: string
  /**
   * The entity route (`entity-route.ts`): passed by the developer context route only when the ontology layer is `on`
   * (`MIRABASE_KNOWLEDGE_ONTOLOGY`). The planner is then also asked for the names the task mentions, and typed entities
   * of those names the caller can read are given as cards. When omitted, planning, packing and the response are
   * unchanged.
   */
  readonly entityRoute?: { readonly includeUnverified: boolean; readonly config: ContextEntityRouteConfig }
  /**
   * Only `POST /v2/retrieval/context` passes `true`: the rerank calls of each round share the context rerank budget
   * (`contextRerankBudgetMs`, twice as long at `deep`), after which the whole-task pass keeps the fused order and the
   * pack reports `partial`. `answer` waits for the reranker: the model call dominates its time, and its evidence needs the
   * relevance floor.
   */
  readonly rerankBudget?: true
}

/**
 * What one routing round returns to the caller: the response, plus the references needed for the final check and for
 * writing the trace.
 */
export type ContextRouteResult = {
  readonly plan: ContextPlan
  readonly packId: string
  readonly context: RoutedContext
  /** Checks once more that these still exist, with the same authorization; there is no second path. */
  readonly finalCheck: () => Promise<void>
  /**
   * Entries that hold one of the Space's standing rules or preferences (`MIRABASE_CONTEXT_STANDING`). In-process only:
   * the `/v2` answer labels their items for the model. Empty when the switch is off.
   */
  readonly standingEntries: ReadonlySet<string>
  /**
   * The distilled facts behind the fact-projection hits of these items (matched by entry, version and returned text).
   * In-process only: when dreaming is on, the `/v2` handlers record them as served. Fresh-buffer items have no fact
   * projection and are not included.
   */
  readonly servedFactIds: (items: readonly { readonly entry_id: string; readonly version_id: string; readonly text: string; readonly freshness?: string; readonly [WHOLE_TEXT]?: string; readonly [ITEM_ORIGIN]?: ItemOrigin }[]) => readonly string[]
  /** Present only when the request set `explain`: how each returned item came about, in the order of the input. */
  readonly explainItems?: (items: readonly Pick<RoutedItem, "entry_id" | "version_id" | "text" | "freshness" | typeof ENTITY_CARD | typeof WHOLE_TEXT | typeof ITEM_ORIGIN>[]) => readonly HitExplain[]
}

/**
 * Matches returned items back to hit chunks with the same test as `servedFactsOf` (same entry, same version, and the
 * item text contains the first sentence of the chunk's passage). Items that do not match (a whole table, narrowed table
 * rows) fall back to all chunks of the same version. A focused excerpt is matched on the passage it was cut from
 * (`WHOLE_TEXT`). Server-computed aggregates are marked separately; fresh-buffer
 * items use their rank in the buffer.
 */
export function explainRoutedItems(
  recorder: ExplainRecorder,
  hits: readonly ChunkHit[],
  fresh: readonly FreshTextHit[],
  mode: ItemOriginMode = "off",
): NonNullable<ContextRouteResult["explainItems"]> {
  const passages = contextPassages(hits).map(({ hit, text }) => ({ hit, sentence: firstSentence(text) }))
  const freshRank = new Map(fresh.map((hit, index) => [entryKey(hit.entryId, hit.versionId), index + 1]))
  return (items) => items.map((item): HitExplain => {
    // An entity card is not a retrieved passage: `selected_by` says why it is here.
    if (item[ENTITY_CARD] !== undefined) return { found_by: [] }
    if (item.freshness !== undefined) {
      const rank = freshRank.get(entryKey(item.entry_id, item.version_id))
      return { found_by: rank === undefined ? [] : [{ branch: "fresh_buffer", rank }] }
    }
    const sameVersion = passages.filter(({ hit }) => hit.entry_id === item.entry_id && hit.version_id === item.version_id)
    const origin = originOf(item)
    const chunks = chooseByOrigin(mode, "explain", () => {
      const matched = sameVersion.filter(({ sentence }) => sentence !== "" && wholeTextOf(item).includes(sentence))
      return (matched.length > 0 ? matched : sameVersion).map(({ hit }) => hit.chunk_id)
    }, origin === undefined ? undefined : () => {
      const matched = hits.filter((hit) => hit.version_id === item.version_id && origin.chunkIds.includes(hit.chunk_id))
      return (matched.length > 0 ? matched : sameVersion.map(({ hit }) => hit)).map((hit) => hit.chunk_id)
    }, sameIds)
    const parts = [...new Set(chunks)].flatMap((chunkId) => recorder.hit(chunkId) ?? [])
    const merged = mergeHitExplains(parts) ?? { found_by: [] }
    const computed = item.text.startsWith(COMPUTED_TABLE_MARKER) ? { ...merged, computed_table: true as const } : merged
    // The origin is shown only once it decides (`on`): in `shadow` the response stays as before.
    return mode === "on" && origin !== undefined ? { ...computed, origin: explainOriginOf(origin) } : computed
  })
}

/**
 * The distilled facts behind the hits actually returned (the same rule as `servedSearchFacts` in search): hits are
 * matched by entry, version and returned text, instead of counting every fact of the version. Passages come from the
 * same function packing uses (`contextPassages`), so a merged passage is still recognized by its first sentence.
 * A focused excerpt (`graded-detail.ts`) is matched on the passage it was cut from: it may start after the passage's
 * first sentence, and the memory attached to it is in the response all the same. Fresh-buffer items have no fact
 * projection.
 */
export function servedFactsOf(
  hits: readonly ChunkHit[],
  attached?: ReadonlyMap<string, string>,
  mode: ItemOriginMode = "off",
): ContextRouteResult["servedFactIds"] {
  // `attached`: chunk id to the distilled memory returned on the item (evidence read path). Its text is in the
  // response, so it counts as served too.
  const factsOf = (hit: ChunkHit): readonly string[] => {
    const extra = attached?.get(hit.chunk_id)
    return [...new Set([...(hit.projection?.kind === "fact" ? [hit.projection.fact_id] : []), ...(extra === undefined ? [] : [extra])])]
  }
  const carrying = hits.filter((hit) => factsOf(hit).length > 0)
  const passages = contextPassages(carrying).map(({ hit, text }) => ({ hit, sentence: firstSentence(text) }))
  const bySentence = (item: ServedItem): readonly string[] => item.freshness !== undefined ? [] : passages.flatMap(({ hit, sentence }) =>
    sentence !== "" && item.entry_id === hit.entry_id && item.version_id === hit.version_id && wholeTextOf(item).includes(sentence) ? factsOf(hit) : [])
  const byOrigin = (item: ServedItem, origin: ItemOrigin): readonly string[] => item.freshness !== undefined ? []
    : carrying.flatMap((hit) => hit.version_id === item.version_id && origin.chunkIds.includes(hit.chunk_id) ? factsOf(hit) : [])
  return (items) => [...new Set(items.flatMap((item) => {
    const origin = originOf(item)
    return chooseByOrigin(mode, "served_facts", () => bySentence(item), origin === undefined ? undefined : () => byOrigin(item, origin), sameIds)
  }))]
}

type ServedItem = Parameters<ContextRouteResult["servedFactIds"]>[0][number]

function explainOriginOf(origin: ItemOrigin): ExplainOrigin {
  return { chunk_ids: [...origin.chunkIds], ...(origin.textOffset === undefined ? {} : { text_offset: { ...origin.textOffset } }) }
}

/**
 * Applies `min_score` and `max_per_entry` to task hits: when reranking produced scores, hits below the minimum are
 * dropped, then the per-entry cap applies. Named files and recent changes (`pinned`) are neither dropped nor counted
 * toward the cap: they are fetched by presence, not relevance. Without either control, the input is returned unchanged.
 */
function taskHitsWithKnobs(
  hits: readonly ChunkHit[], knobs: RetrievalKnobs | undefined, rerankApplied: boolean, pinned: ReadonlySet<string>,
): readonly ChunkHit[] {
  if (knobs?.minScore === undefined && knobs?.maxPerEntry === undefined) return hits
  const minScore = knobs.minScore
  const scored = minScore === undefined || !rerankApplied ? hits : hits.filter((hit) => pinned.has(hit.chunk_id) || hit.score >= minScore)
  return knobs.maxPerEntry === undefined ? scored
    : capPerEntry(scored, knobs.maxPerEntry, (hit) => hit.entry_id, (hit) => pinned.has(hit.chunk_id))
}

const NO_CHANGES: ChangeCandidates = { refs: [], facts: new Map() }

/** A place in one document version, as a byte range of its stored text (the unit of chunk locators). */
type PlacedRange = { readonly entryId: string; readonly versionId: string; readonly byteStart: number; readonly byteEnd: number }
type PositionPass = {
  readonly hits: readonly ChunkHit[]
  readonly rules: readonly string[]
  readonly place?: PlacedRange
  /** The target is certain (see `positionPass`): the place goes first and may fill its source. */
  readonly certain?: boolean
  /** Chunks to narrow to the place (`clipToPlace`). */
  readonly clip?: ReadonlySet<string>
}

/**
 * A chunk at the edge of a place reaches into the neighbouring section. The hit is narrowed to the part inside the
 * place (text and byte range, as a knowledge item is narrowed to its quote); `contextPassages` extends it to whole
 * sentences. A hit without a text range is left as it is. Only chunks that are in the pack because of the place are
 * narrowed, and only to a place the document's structure bounds: a chunk task retrieval selected is shown as it would
 * have been, and "the beginning" or "the end" has no line to cut at.
 */
function clipToPlace(hit: ChunkHit, place: PlacedRange): ChunkHit {
  const content = hit.context?.content
  const locator = hit.locator
  const from = locator?.charStart
  const to = locator?.charEnd
  if (hit.entry_id !== place.entryId || hit.version_id !== place.versionId || content === undefined || locator === undefined || from == null || to == null) return hit
  const start = Math.max(from, place.byteStart)
  const end = Math.min(to, place.byteEnd)
  if (end <= start || (start === from && end === to)) return hit
  return { ...hit, text: Buffer.from(content).subarray(start, end).toString("utf8"), locator: { ...locator, charStart: start, charEnd: end } }
}
const NO_POSITION: PositionPass = { hits: [], rules: [] }
/** Entries looked at for the target document: files the task names first, then the best-ranked retrieved ones. */
const POSITION_TARGET_PROBES = 3

/**
 * Resolves a positional reference of the task (`positional.ts`) and returns the hits at that place. No model is called.
 *
 * The target document, only in its current version and only among entries the caller holds an authorized hit of: a
 * file the task names; else, of the `POSITION_TARGET_PROBES` best-ranked retrieved files, the first whose own headings
 * mark the place (`markedByDocument`); else the best-ranked file. The place is resolved in that text, the chunks
 * overlapping it are nominated by id (`positionChunkCandidates`) and read through the same authorization as any
 * candidate. A reranker has nothing to go by here (the words of the task name the place), so none is asked and the
 * relevance floor does not apply. Scores only encode the packing order:
 *
 * - The target is certain (named in the task, or its headings mark the place): the place goes ahead of what similarity
 *   found, in document order. The chunks are adjacent and merge into one passage, which `assemble.ts` lets fill its
 *   source. Its first chunk scores highest, so a passage that does not fit keeps its beginning: packing starts a cut
 *   passage at its best-scored chunk (`context-pack.ts`), and retrieval's best chunk may lie anywhere in the place.
 * - Otherwise (a counted paragraph, the beginning or the end, in a file that was only guessed): the chunks retrieval
 *   did not select ride directly behind that file's best retrieved hit, in document order, within the file's ordinary
 *   share. A wrong guess then costs no more than that file would have taken anyway.
 *
 * `rules` are fixed words for `route.rules_fired`.
 */
export async function positionPass(input: {
  readonly reference: PositionalReference
  readonly hits: readonly ChunkHit[]
  readonly namedEntries: ReadonlySet<string>
  /** Chunks that are here only because another source pinned them (recent changes): no sign of which document the task is about. */
  readonly skip: ReadonlySet<string>
  /** Reads chunks through authorization; `source` adds the document text. */
  readonly load: (refs: readonly CandidateRef[], source: boolean) => Promise<readonly ChunkHit[]>
  readonly nominate: (target: PlacedRange) => Promise<readonly CandidateRef[]>
}): Promise<PositionPass> {
  const { reference } = input
  const label = reference.kind === "edge" ? reference.edge : reference.unit
  // Selection hits carry no document text. One chunk of each of the best-ranked entries is read again with its source,
  // and the first that is a document in its current version is the target.
  const ranked = input.hits.filter((hit) => !input.skip.has(hit.chunk_id)).toSorted((left, right) => right.score - left.score)
  // An entry stands where its best hit stands: a file with many hits is not moved behind one with a single middling hit.
  const inOrder = [...input.hits.filter((hit) => input.namedEntries.has(hit.entry_id)), ...ranked]
  const leading = inOrder.filter((hit, index) => inOrder.findIndex((other) => other.entry_id === hit.entry_id) === index).slice(0, POSITION_TARGET_PROBES)
  const sourced = leading.length === 0 ? [] : await input.load(leading.map(toCandidateRef), true)
  const document = (hit: ChunkHit): boolean => hit.context !== undefined && hit.context.memoryKind == null && hit.source_type !== "agent_profile"
    && hit.context.currentVersionId === hit.version_id
  const documents = leading.flatMap((hit) => sourced.find((loaded) => loaded.chunk_id === hit.chunk_id) ?? []).filter(document)
  if (documents.length === 0) return { hits: [], rules: [`position:${label}:no_target`] }
  const resolved = documents.flatMap((hit) => {
    const range = resolvePosition(hit.context?.content ?? "", reference)
    return range === undefined ? [] : [{ hit, range, named: input.namedEntries.has(hit.entry_id) }]
  })
  const found = resolved.find((item) => item.named) ?? resolved.find((item) => markedByDocument(item.range))
    ?? resolved.find((item) => item.hit.chunk_id === documents[0]?.chunk_id)
  if (found === undefined) return { hits: [], rules: [`position:${label}:unresolved`] }
  const { hit: target, range } = found
  const certain = found.named || markedByDocument(range)
  const content = target.context?.content ?? ""
  const place: PlacedRange = {
    entryId: target.entry_id, versionId: target.version_id,
    byteStart: Buffer.byteLength(content.slice(0, range.start)), byteEnd: Buffer.byteLength(content.slice(0, range.end)),
  }
  const candidates = await input.nominate(place)
  const order = new Map(candidates.map((ref, index) => [ref.chunkId, index]))
  // Behind the file's best retrieved hit: a step below its score, small enough not to pass under the next hit.
  const behind = ranked.find((hit) => hit.entry_id === target.entry_id)?.score ?? 0
  const own = new Map(input.hits.map((hit) => [hit.chunk_id, hit.score]))
  const hits = (candidates.length === 0 ? [] : await input.load(candidates, false))
    .filter((hit) => hit.entry_id === target.entry_id && hit.version_id === target.version_id && order.has(hit.chunk_id))
    .toSorted((left, right) => (order.get(left.chunk_id) ?? 0) - (order.get(right.chunk_id) ?? 0))
    // A chunk of the place that retrieval selected keeps its own score when the file was only guessed.
    .map((hit, index) => ({ ...hit, score: certain ? 1 - index * 1e-3 : own.get(hit.chunk_id) ?? behind - (index + 1) * 1e-9, ftsMatch: true }))
  if (hits.length === 0) return { hits: [], rules: [`position:${label}:unresolved`] }
  const selected = new Set(input.hits.map((hit) => hit.chunk_id))
  const clip = new Set(range.how === "edge" ? [] : hits.flatMap((hit) => selected.has(hit.chunk_id) ? [] : [hit.chunk_id]))
  return { hits, rules: [`position:${label}:${range.how}`], place, certain, clip }
}
const NO_SKILLS: SkillCandidates = { refs: [], names: new Map() }

/** Content hash of the view: the same content gives the same value, regardless of who reads it or when. */
export function memoryViewEtag(sections: readonly MemoryContextSection[]): string {
  return `mv1.${createHash("sha256").update(JSON.stringify(sections), "utf8").digest("hex").slice(0, 32)}`
}

type TaskCandidates = {
  /** All candidates entering selection; includes recency candidates when the evidence read path is on. */
  readonly refs: readonly CandidateRef[]
  readonly degraded: boolean
  /** Evidence inputs for selection (fair pool, time window, recency); empty when off or for `fast`. */
  readonly selection: Omit<ReturnType<typeof evidenceSelection>, "candidates">
  /**
   * The lists used for fusion (only for tiers that use a model): selection fuses again over the readable chunks. `fast`
   * scores are lexical scores without ranks and need no recomputation.
   */
  readonly fusion?: readonly (readonly CandidateRef[])[]
}

/**
 * `fast` never calls a model. This is the only fork: authorization, the floor and packing afterwards follow the same
 * path.
 */
async function taskCandidates(options: {
  readonly engine: Engine
  readonly plan: ContextPlan
  readonly policy: RecallPolicy
  readonly traceId: string
  readonly task: string
  readonly lexicalClauses?: readonly string[]
  readonly startedAt: number
  readonly filter: CandidateFilter
  readonly selection: ContextReadSelection
  readonly evidence?: EvidenceRead
  readonly signal?: AbortSignal
  readonly explain?: ExplainRecorder
  readonly authority: CandidateAuthority
  /** Partition of the shared query embedding cache (`queryEmbeddingPartition`). */
  readonly embeddingPartition: string
}): Promise<TaskCandidates> {
  const { engine, plan, policy, traceId, task, filter, selection, evidence, signal, explain } = options
  if (!plan.sources.has("knowledge") && !plan.sources.has("memory")) return { refs: [], degraded: false, selection: {} }
  if (!plan.semantic) {
    // Without a model, lexical coverage is the only floor: a whole question and a sentence with two subjects are also
    // measured per clause (`task-coverage.ts`).
    let degraded = false
    // A profile that keeps fewer candidates than the tier reads would cut off what a lookup adds.
    const clauses = policy.candidatesPerBranch < plan.candidateCount ? [] : options.lexicalClauses ?? []
    const refs = await lexicalCandidates(task, clauses, plan.candidateCount, async (query, limit, matched) => {
      const search = (source: FtsEngine) => ftsBranch(source, query, filter, limit, undefined, selection, query !== task, taskLexicalCoverage(query), (id, words, strength) => {
        matched(id, words)
        explain?.lexical(id, words, strength)
      }, options.authority)
      if (query === task) return search(engine)
      // A lookup for one clause is optional, like a branch of the other tiers: without it the response is partial. It
      // scans the same Spaces again, which can take as long as the first read did, so it gets only what is left of the
      // first half of the tier's time. PostgreSQL ends it: a query that outlives its request would keep a connection.
      const spareMs = (): number => Math.floor((timeLeft("fast", options.startedAt) - MIN_TIME_LEFT) * contextTierDeadlineMs("fast"))
      if (spareMs() <= 0) {
        degraded = true
        return []
      }
      const work = () => engine.db.transaction(async (tx) => {
        // The connection can come late, and 0 would mean no limit.
        await tx.query(`SET LOCAL statement_timeout = ${String(Math.max(1, spareMs()))}`)
        return await search({ db: tx, env: engine.env })
      })
      const found = await runBranch({ branch: "fts", traceId, work, ...(signal === undefined ? {} : { signal }) })
      degraded ||= found.failed
      return found.hits
    }, signal)
    explain?.branch("lexical", refs)
    explain?.fused(refs)
    return { refs, degraded, selection: {} }
  }
  const cancellation = signal === undefined ? {} : { signal }
  const [collected, recent] = await Promise.all([
    collectCloudCandidates({
      engine, traceId, query: task, filter, policy, contextSelection: selection, sharedQueryEmbedding: { partition: options.embeddingPartition }, authority: options.authority,
      ...(evidence === undefined ? {} : { evidence: evidence.candidates }), ...cancellation,
      ...(explain === undefined ? {} : { explain }),
    }),
    recentEvidenceCandidates({ engine, evidence, filter, rerankPool: policy.rerankPool, traceId, ...cancellation }),
  ])
  explain?.branch("recent", recent)
  const { candidates, ...evidenceInput } = evidenceSelection(evidence, collected.hits, recent)
  return { refs: candidates, degraded: collected.degraded, selection: evidenceInput, fusion: collected.fusionBranches }
}

function skillSummaries(hits: readonly ChunkHit[], names: ReadonlyMap<string, string>): ReadonlyMap<string, SkillSummary> {
  const summaries = new Map<string, SkillSummary>()
  for (const hit of hits) {
    const name = names.get(hit.entry_id)
    // A document's text comes back only with its first chunk: `queryDurableChunks` sends one copy per document.
    if (name !== undefined) summaries.set(hit.chunk_id, summarizeSkill(hit.context?.content ?? hit.text, name))
  }
  return summaries
}

/**
 * Puts the whole-table form on the table's first chunk among the hits. Chunks gone after the final check do not count:
 * if the first chunk is gone, the table is not given whole.
 */
function wholeSheetOptions(authorized: readonly ChunkHit[], tables: TableEvidence): readonly WholeSheetOption[] {
  const byChunk = new Map(authorized.map((hit) => [hit.chunk_id, hit]))
  return [...tables.wholeSheets.values()].flatMap((sheet) => {
    const covers = new Set(sheet.chunkIds.filter((chunkId) => byChunk.has(chunkId)))
    const first = [...covers][0]
    const hit = first === undefined ? undefined : byChunk.get(first)
    if (hit === undefined || hit.evidence === undefined) return []
    return [{ hit: { ...hit, text: sheet.snippet, evidence: { ...hit.evidence, locators: [sheet.locator] } }, covers }]
  })
}

/**
 * A server-computed aggregate follows the table's first chunk among the hits: same entry, version and source. If none
 * of the table's chunks survive the final check, there is no aggregate: a result computed from a table the caller
 * cannot read is not given. When one question yields aggregates for several tables, each states that it covers only its
 * own table.
 *
 * Only the current version of a table is computed. A result computed from an old version would carry the
 * server-computed mark next to the one from the current table, and readers could not tell which is current. The rows of
 * the old version are still given (flagged `is_current_version: false`), without an aggregate.
 */
export function computedTableOptions(authorized: readonly ChunkHit[], tables: Pick<TableEvidence, "aggregates">): readonly ComputedTableOption[] {
  const byChunk = new Map(authorized.map((hit) => [hit.chunk_id, hit]))
  const live = [...tables.aggregates.values()].flatMap((table) => {
    const hit = table.chunkIds.flatMap((chunkId) => byChunk.get(chunkId) ?? [])[0]
    return hit === undefined || hit.context?.currentVersionId !== hit.version_id ? [] : [{ hit, aggregate: table.aggregate }]
  })
  return live.map(({ hit, aggregate }) => ({
    hit,
    full: aggregateText(aggregate, { detail: true, tables: live.length }),
    brief: aggregateText(aggregate, { detail: false, tables: live.length }),
  }))
}

function entryKey(entryId: string, versionId: string): string {
  return `${entryId}\0${versionId}`
}

type StatedDateReader = (entryId: string, versionId: string, text: string) => StatedDate | undefined

/**
 * Reads the date stated in a returned text itself. The document text comes back with the hit (read in the final check),
 * so section headings and the document header are visible; a fresh-buffer item has only its own text and is treated as
 * a document. Each text is computed once: packing measures the item shape on every attempt.
 */
function statedDateReader(hits: readonly ChunkHit[], fresh: readonly FreshTextHit[], times: ReadonlyMap<string, { readonly modified_at: string }>): StatedDateReader {
  const documents = new Map<string, string>()
  for (const hit of hits) {
    const content = hit.context?.content
    if (content !== undefined && !documents.has(entryKey(hit.entry_id, hit.version_id))) documents.set(entryKey(hit.entry_id, hit.version_id), content)
  }
  for (const hit of fresh) if (!documents.has(entryKey(hit.entryId, hit.versionId))) documents.set(entryKey(hit.entryId, hit.versionId), hit.text)
  const cache = new Map<string, StatedDate | null>()
  return (entryId, versionId, text) => {
    const key = `${entryKey(entryId, versionId)}\0${text}`
    const cached = cache.get(key)
    if (cached !== undefined) return cached ?? undefined
    const document = documents.get(entryKey(entryId, versionId))
    const notAfter = times.get(versionId)?.modified_at
    const stated = statedDateOf(text, { ...(document === undefined ? {} : { document }), ...(notAfter === undefined ? {} : { notAfter }) })
    cache.set(key, stated ?? null)
    return stated
  }
}

/**
 * For questions about the current state, puts newer hits ahead of older ones within one topic.
 *
 * "One topic" needs both: a rerank score within `RECENCY_TOPIC_BAND` of the top score (the same band as the recency
 * boost in selection), and `sameSubject` recognizing them as the same subject (same entry, same web page or same
 * `subject_key`, see `recency.ts`; similar names do not count). Close scores alone are not enough: content from another
 * project with a slightly lower score and a newer date must not move ahead of the project asked about.
 *
 * Age is the source's own time, or failing that the date stated in the content. Only dated hits on the same topic are
 * reordered: undated hits stay in place, hits outside the band do not move, different topics are reordered separately
 * and nothing is removed. A group with a single date is left alone.
 *
 * Reordering swaps scores, because packing sorts by score. Swaps happen only among passages judged to be the same
 * subject, whose scores are treated as equally relevant; scores never move between topics.
 *
 * The recency boost in selection uses only `occurred_at`, which most files lack, so it cannot order documents uploaded
 * at the same moment that describe different points in time.
 */
export function newestFirstOnTopic(
  hits: readonly ChunkHit[],
  onTopic: (hit: ChunkHit) => boolean,
  dateOf: (hit: ChunkHit) => string | undefined,
  sameTopic: (left: ChunkHit, right: ChunkHit) => boolean,
): readonly ChunkHit[] {
  const candidates = hits.filter(onTopic)
  if (candidates.length < 2) return hits
  const top = Math.max(...candidates.map((hit) => hit.score))
  const dated: { readonly slot: number; readonly hit: ChunkHit; readonly date: string }[] = []
  hits.forEach((hit, slot) => {
    if (!onTopic(hit) || hit.score < top - RECENCY_TOPIC_BAND) return
    const date = dateOf(hit)
    if (date !== undefined) dated.push({ slot, hit, date })
  })
  // Groups by subject: a group requires every pair to be the same subject. Not transitive like connected components: A
  // matching B and B matching C does not make A and C the same subject, and one ambiguous file could otherwise join two
  // projects. Higher scores are placed first.
  const groups: (typeof dated)[] = []
  for (const item of dated.toSorted((left, right) => right.hit.score - left.hit.score)) {
    const home = groups.find((members) => members.every((member) => sameTopic(member.hit, item.hit)))
    if (home === undefined) groups.push([item])
    else home.push(item)
  }
  let reordered: ChunkHit[] | undefined
  for (const members of groups) {
    if (new Set(members.map(({ date }) => date)).size < 2) continue
    // `toSorted` is stable: hits with the same date keep their order.
    const newestFirst = members.toSorted((left, right) => (left.date < right.date ? 1 : left.date > right.date ? -1 : 0))
    // Packing sorts by score (input order only breaks ties) and input order need not be score order. So the group's
    // positions are sorted by score, highest first, and the newest hit takes the highest position and its score.
    const byScore = members.map(({ slot }) => slot).toSorted((left, right) => (hits[right]?.score ?? 0) - (hits[left]?.score ?? 0))
    reordered ??= [...hits]
    const target = reordered
    byScore.forEach((slot, index) => {
      const moved = newestFirst[index], seat = hits[slot]
      if (moved !== undefined && seat !== undefined) target[slot] = { ...moved.hit, score: seat.score }
    })
  }
  return reordered ?? hits
}

/**
 * A separate retrieval pass after planning (or after fallback): the query, an optional time-window reading, and the
 * plan need it serves (fallback clauses have none).
 */
type ExtraPass = { readonly query: string; readonly evidence?: EvidenceRead; readonly need?: number }

/**
 * Most candidates a clause or need pass sends to the reranker. A need pass merges at most `MAX_HITS_PER_NEED` hits and a
 * clause pass shares the pack with the whole task, so their best fused candidates are enough; each pass sending the
 * full pool made four calls of up to 60 texts at once, and rerank time grows with what is sent. The whole-task pass and
 * the `deep` coverage round keep their pools, and a retrieval profile's `rerank_pool` applies to every pass.
 */
const EXTRA_PASS_RERANK_POOL = 20

/**
 * Optional work runs only when more than this fraction of the tier's time remains: the coverage check of `deep` (a fill
 * pass costs embedding, candidates, reranking and another packing) and the lookups of `fast`.
 */
const MIN_TIME_LEFT = 0.5
const timeLeft = (tier: ContextTier, startedAt: number): number => 1 - (Date.now() - startedAt) / contextTierDeadlineMs(tier)
/** Maximum hits merged from the fill pass of one unsupported need. */
const COVERAGE_HITS_PER_GAP = 2

export async function routeContext(
  engine: Engine,
  auth: AuthContext,
  request: ContextRouteRequest,
  allowedSpaces: readonly string[],
  traceId: string,
  signal?: AbortSignal,
): Promise<ContextRouteResult> {
  const startedAt = Date.now()
  const agentRef = agentMemoryRef(auth)
  const capabilities = { agentCaller: auth.roles.includes(AGENT_ROLE) && agentRef !== undefined }
  const tier = request.tier ?? "standard"
  // Feedback is used only when the deployment enables it (`MIRABASE_CONTEXT_FEEDBACK_WEIGHTS`, default off), only for
  // tiers that use a model (`fast` is unchanged) and not when the caller passes `weights`. The request reads only the
  // cached value and never waits for the database (`feedback-weights.ts`).
  const feedback = tier !== "fast" && request.weights === undefined && contextFeedbackWeightsEnabled(engine.env)
    ? cachedFeedbackMultipliers(engine, auth.tenant_id) : undefined
  const atMoment = request.asOf !== undefined
  const rulePlan = planContext({ ...request, atMoment, allowedSpaces, capabilities, ...(feedback === undefined ? {} : { feedback }) })
  const task = request.task
  // Read root pushdown: in a Space with a root, candidates are taken only from under the root (`readRootPushdown`).
  // Authorization is still decided by the final check.
  const rootScope = await readRootCandidateScope(engine.db, auth, allowedSpaces, agentRef !== undefined)
  const filter: CandidateFilter = {
    ...buildCloudRetrievalFilter(auth, allowedSpaces, undefined), ...rootScope.pushdown,
    ...request.narrowing,
  }
  const selection: ContextReadSelection = {
    documentRefs: new Set(),
    ...(request.asOf === undefined ? {} : { strictAsOf: request.asOf }),
    includeKinds: [
      "passages",
      ...(rulePlan.sources.has("memory") ? ["memory"] as const : []),
      ...(rulePlan.sources.has("agent_profile") ? ["agent_profile"] as const : []),
    ],
  }
  const boundary: RecallAuthorityBoundary = {
    durableFilter: filter, spacePrincipalId: auth.principal_id, spaceAccessMode: spaceAccessMode(auth),
    ...(agentRef === undefined ? {} : { agentGrantId: agentRef }),
    footprintScope: undefined, footprintCandidates: new Map(), context: selection,
  }
  const authority: FreshTextAuthority = {
    principalId: auth.principal_id, spaceAccessMode: spaceAccessMode(auth), ...(agentRef === undefined ? {} : { agentGrantId: agentRef }),
  }
  // The SQL candidate branches of task retrieval carry the same read predicates, so unreadable chunks take no candidate
  // slots.
  const candidateAuthority: CandidateAuthority = { ...authority, includeKinds: selection.includeKinds ?? ["passages"], readScope: rootScope.scoped }
  const knobs = request.knobs
  const count = knobs?.candidatesPerBranch ?? rulePlan.candidateCount
  const pool = knobs?.rerankPool ?? count
  const rerankOn = knobsRerank(knobs)
  const base = resolveRecallPolicy({ profile: "knowledge", sourceProfiles: true, topK: Math.min(count, 50) }, engine.env)
  const policy = { ...base, candidatesPerBranch: count, factCandidatesPerBranch: count, rerankPool: pool, rerankTopN: pool }
  const explain = request.explain
  const cancellation = signal === undefined ? {} : { signal }
  const embeddingPartition = queryEmbeddingPartition(auth)
  const gatherPass = (query: string, evidence?: EvidenceRead, wider?: RecallPolicy): Promise<TaskCandidates> => taskCandidates({
    engine, plan: rulePlan, policy: wider ?? policy, traceId, startedAt, task: query, filter, selection, authority: candidateAuthority, embeddingPartition, ...cancellation,
    ...(evidence === undefined ? {} : { evidence }),
    ...(explain === undefined ? {} : { explain }),
  })

  // Planning (`planner.ts`): for tiers that use a model, when the deployment enables it and reranking is on (each need
  // is judged against the floor by its own rerank score), the model is asked once before retrieval. It runs
  // concurrently with the whole-task retrieval pass; only the per-need passes wait for it. Timeouts, errors and invalid
  // output fall back to the rules below (clauses).
  const planner = engine.contextPlanner
  const planTier = tier === "fast" ? undefined : tier
  const plannerOn = rulePlan.semantic && planTier !== undefined && planner.configured && planner.tiers.has(planTier)
  const planning = !plannerOn || planTier === undefined ? undefined : rerankOn
    ? timePhase("context.planner", () => runContextPlanner({
      planner, tier: planTier, tenant: auth.tenant_id, principal: auth.principal_id, ...cancellation,
      credential: plannerCredential({
        ...(auth.api_key === undefined ? {} : { keyId: auth.api_key.key_id }),
        ...(auth.api_key?.allowed_space_ids === undefined ? {} : { keySpaces: auth.api_key.allowed_space_ids }),
        ...(auth.api_key?.metadata_scope === undefined ? {} : { metadataScope: auth.api_key.metadata_scope }),
        requestSpaces: allowedSpaces,
      }),
      input: {
        task, sources: CONTEXT_SOURCES.filter((source) => rulePlan.sources.has(source)), ...plannerClock(engine, request),
        ...(request.entityRoute === undefined ? {} : { entities: true as const }),
      },
    }))
    : undefined
  // A sentence with several subjects: without planning, tiers that use a model retrieve once per clause
  // (`task-clauses.ts`). With planning, clauses wait for the plan, and a successful plan replaces clause splitting.
  // A clause that only names a place in a document ("小说第二段") is not retrieved on its own: the place is resolved
  // against the target document after selection (`positionPass`).
  const positional = rulePlan.sources.has("knowledge") && request.asOf === undefined ? positionalReference(task) : undefined
  const allClauses = !rulePlan.semantic ? lexicalClauses(task) : rerankOn ? taskClauses(task) : []
  const ruleClauses = positional === undefined ? allClauses : allClauses.filter((clause) => !namesOnlyAPlace(clause))
  // On fast the clauses only guide the lexical window and the local packing trial.
  const earlyClauses = rulePlan.semantic && planning === undefined ? ruleClauses : []
  const present = request.asOf === undefined
  const standingOn = present && rulePlan.sources.has("knowledge") && standingContextEnabled(engine.env)
  // The memories the caller may see do not depend on retrieval, so they are read once, concurrently with the candidate
  // sources, and serve both the memory view and the memories that apply to the task. Without planning the
  // memory budget is final here and the view is cut now; with planning it is cut at packing, because the plan can move
  // budget between sources. With planning and no task memories they are read at packing, as before the task memories.
  const memoryOn = rulePlan.sources.has("memory") && request.memoryView !== false && request.asOf === undefined
  const taskMemoryOn = memoryOn && taskMemoryEnabled(engine.env)
  const visibleRead = memoryOn && (taskMemoryOn || planning === undefined)
    ? timePhase("context.memory", () => readVisibleMemories(engine, auth, allowedSpaces, { limit: contextMemoryReadLimit(engine.env) }))
    : undefined
  const memoryRead = planning === undefined && visibleRead !== undefined
    ? visibleRead.then((visible) => agentStartMemoryView(visible, rulePlan.budgets.memory))
    : undefined
  // The memories that apply to the task (`memory_for_task`). Tiers with a model use the task's query embedding, the
  // same request task retrieval sends (`embedQueryShared`); `fast`, and a failed embedding, match words only. The
  // reference center (once per process) is asked for before the task is embedded, so the two overlap.
  const taskMemoryRead = taskMemoryOn && visibleRead !== undefined
    ? timePhase("context.task_memory", async () => {
      const center = rulePlan.semantic ? referenceCenterFor(engine) : undefined
      // A slow embedding is given up on like a failed one (`MIRABASE_QUERY_EMBED_WAIT_MS`): the task memories match words.
      const embedded = rulePlan.semantic
        ? await withinQueryEmbedWait(embedQueryShared(engine.embedder, task, signal, embeddingPartition).catch(() => undefined), queryEmbedWaitMs(engine.env))
        : undefined
      const taskVector = embedded === QUERY_EMBED_SLOW ? undefined : embedded
      return taskMemoriesOf(engine, auth, { task, visible: await visibleRead, taskVector, signal, center })
    })
    : undefined
  // A failure surfaces where the pack awaits it; until then it must not be reported as unhandled.
  visibleRead?.catch(() => undefined)
  memoryRead?.catch(() => undefined)
  taskMemoryRead?.catch(() => undefined)
  const [gathered, named, changes, skills, profiles, fresh, standing, ...earlyGathered] = await Promise.all([
    taskCandidates({
      engine, plan: rulePlan, policy, traceId, task, filter, selection, authority: candidateAuthority, embeddingPartition,
      lexicalClauses: ruleClauses, startedAt,
      ...(request.evidence === undefined ? {} : { evidence: request.evidence }),
      ...cancellation,
      ...(explain === undefined ? {} : { explain }),
    }),
    rulePlan.sources.has("files") ? namedFileCandidates(engine, filter, rulePlan.namedFiles, count) : Promise.resolve([]),
    present && rulePlan.sources.has("changes") ? recentChangeCandidates(engine, filter, recentChangeLimit(engine.env, rulePlan.purpose, count)) : Promise.resolve(NO_CHANGES),
    rulePlan.sources.has("skills") ? skillCandidates(engine, filter, count) : Promise.resolve(NO_SKILLS),
    rulePlan.sources.has("agent_profile") && agentRef !== undefined ? agentProfileCandidates(engine, filter, agentRef, count) : Promise.resolve([]),
    present && rulePlan.sources.has("knowledge") ? freshTextBranch(engine, { query: task, filter, authority, limit: count }).then((hits) => freshTailEnabled(engine.env) ? withFreshTail(hits) : hits) : Promise.resolve([]),
    standingOn ? standingCandidates(engine, filter) : Promise.resolve([]),
    ...earlyClauses.map((clause) => gatherPass(clause)),
  ])
  const outcome = planning === undefined ? undefined : await planning
  signal?.throwIfAborted()
  const planned = outcome?.status === "planned" ? outcome.plan : undefined
  const plan = planned === undefined ? rulePlan : planContext({
    ...request, atMoment, allowedSpaces, capabilities, ...(feedback === undefined ? {} : { feedback }),
    planned: { kind: planned.kind, weights: planned.weights, needSources: planned.needs.map((need) => need.sources), files: planned.files },
  })
  const plannerRules = outcome !== undefined ? [plannerRule(outcome), ...(singleNeedRule(outcome, planned))]
    : plannerOn && !rerankOn ? ["planner:skipped:rerank_off"] : []
  // The entity route starts once the plan has named the entities and runs beside the late passes; packing waits for it.
  const entityRead = entityRouteRead({ engine, auth, request, allowedSpaces, tier, planned, ...cancellation })
  // A planned time window applies only to the per-need passes (the whole-task pass is already running), and only when
  // the evidence read path is on: it follows the same flag as the reading of time words.
  const windowEvidence = planned?.window !== undefined && request.evidence !== undefined
    ? plannedWindowEvidence(planned.window, plannerClock(engine, request).timeZone) : undefined
  // A single need that the task states explicitly: the whole-task pass already covers it, so no extra pass runs (saves
  // one embedding and one rerank).
  const singleNeed = planned !== undefined && planned.needs.length === 1 && planned.needs[0]?.implicit !== true
  const passes: readonly ExtraPass[] = planned !== undefined
    ? (singleNeed ? [] : planned.needs.map((need, index) => ({ query: need.query, need: index, ...(windowEvidence === undefined ? {} : { evidence: windowEvidence }) })))
    : (planning === undefined ? earlyClauses : ruleClauses).map((query) => ({ query }))
  // Files named by the plan but not by the rules are looked up separately (by name within the same Spaces, with the
  // same function as rule-named files). Only names that appear literally in the task are "named" (pinned and exempt
  // from the relevance floor). A name the model came up with, which may be injected or invented, is an ordinary
  // candidate: it is reranked with the whole task and must pass the floor.
  const plannedNames = plan.namedFiles.filter((name) => !rulePlan.namedFiles.includes(name))
  const taskText = task.toLowerCase()
  const literalNames = plannedNames.filter((name) => taskText.includes(name))
  const suggestedNames = plannedNames.filter((name) => !taskText.includes(name))
  const [lateGathered, plannedNamed, suggested] = await Promise.all([
    planning === undefined ? Promise.resolve(earlyGathered) : Promise.all(passes.map((pass) => gatherPass(pass.query, pass.evidence))),
    plan.sources.has("files") && literalNames.length > 0 ? namedFileCandidates(engine, filter, literalNames, count) : Promise.resolve([]),
    plan.sources.has("files") && suggestedNames.length > 0 ? namedFileCandidates(engine, filter, suggestedNames, count) : Promise.resolve([]),
  ])
  signal?.throwIfAborted()
  const passGathered = lateGathered
  const allNamed = [...new Map([...named, ...plannedNamed].map((ref) => [ref.chunkId, ref])).values()]
  const wholeIds = new Set(gathered.refs.map((ref) => ref.chunkId))
  const suggestedRefs = suggested.filter((ref) => !wholeIds.has(ref.chunkId) && !allNamed.some((pin) => pin.chunkId === ref.chunkId))
  if (explain !== undefined) {
    // The clause passes record terms too; the whole task's terms are recorded last, so the summary shows those.
    explain.query(task, plan.semantic && request.evidence !== undefined)
    if (planned === undefined) explain.clauses(passes.map((pass) => pass.query))
    explain.branch("named_file", allNamed)
    explain.branch("recent_change", changes.refs)
    explain.branch("skill", skills.refs)
    explain.branch("agent_profile", profiles)
  }

  // The path and changes sources only nominate and skip the floor: their share stands for "this file is here", not
  // semantic relevance. Eligibility for redistributed budget is decided at packing. A chunk that is also a task
  // retrieval hit uses that reference: it carries the lexical coverage flag, and rehydration reads only what the
  // candidate itself carries.
  const taskRefs = new Map(gathered.refs.map((ref) => [ref.chunkId, ref]))
  // Standing context is pinned like named files, and always counts as relevant (`ftsMatch`): a rule is carried, not
  // found, so the floor that judges relevance to the task does not apply to it.
  const standingRefs = standing.map((ref) => ({ ...(taskRefs.get(ref.chunkId) ?? ref), ftsMatch: true }))
  const pinned: CandidateRef[] = [...new Map([...allNamed, ...changes.refs].map((ref) => [ref.chunkId, taskRefs.get(ref.chunkId) ?? ref])).values()]
  for (const ref of standingRefs) {
    const at = pinned.findIndex((pin) => pin.chunkId === ref.chunkId)
    if (at < 0) pinned.push(ref)
    else pinned[at] = { ...pinned[at], ...ref }
  }
  const rerankMinScore = knobs?.minScore ?? policy.rerankMinScore ?? undefined
  const perEntry = knobs?.maxPerEntry ?? count
  // The rerank calls of one round share one deadline (`rerank-budget.ts`); only `context` has one (`rerankBudget`).
  const baseBudget = request.rerankBudget === true ? contextRerankBudgetMs(engine.env, engine.reranker) : undefined
  const rerankBudgetMs = baseBudget === undefined ? undefined : tier === "deep" ? baseBudget * 2 : baseBudget
  const budget = createRerankBudget(rerankBudgetMs, signal)
  // A retrieval profile that sets `rerank_pool` sets it for every pass; otherwise clause and need passes send fewer.
  const extraPassPool = knobs?.rerankPool ?? Math.min(count, EXTRA_PASS_RERANK_POOL)
  const selectPass = (pass: ExtraPass, found: TaskCandidates, index: string, round: RerankBudget, wider?: { readonly pool: number; readonly count: number }) => selectAuthorizedRecallHits({
    engine, traceId, query: pass.query, candidates: found.refs, boundary,
    // Passes with a planned time window carry their own selection inputs (in-window boost); clause passes have
    // candidates only.
    ...(pass.evidence === undefined ? {} : found.selection),
    rerankPool: wider?.pool ?? extraPassPool, rerankTopN: (size) => size, rerankMinScore, topK: wider?.count ?? count, maxChunksPerEntry: perEntry,
    ...(found.fusion === undefined ? {} : { readableFusion: found.fusion }),
    rerankBudget: round,
    ...cancellation,
    ...(explain === undefined ? {} : { explain, explainPass: index }),
  })
  // The whole-task pass and the clause (or need) passes are independent and run concurrently. Each is ranked separately
  // and judged against the floor by its own scores. A pass without rerank scores is dropped whole: without relevance
  // scores there is no reason to merge it.
  const [chosen, ...passSelected] = await Promise.all([
    selectAuthorizedRecallHits({
      engine, traceId, query: task, candidates: suggestedRefs.length === 0 ? gathered.refs : [...gathered.refs, ...suggestedRefs],
      ...gathered.selection, boundary, pinned, pinnedBypassFloor: true,
      rerankPool: pool + pinned.length + suggestedRefs.length, rerankTopN: (size) => size, rerankMinScore,
      topK: count + pinned.length, maxChunksPerEntry: perEntry,
      ...(plan.semantic ? rerankOn ? {} : { skipRerank: "caller" as const } : { skipRerank: "budget" as const }),
      ...(gathered.fusion === undefined ? {} : { readableFusion: gathered.fusion }),
      rerankBudget: budget,
      ...cancellation,
      ...(explain === undefined ? {} : { explain, explainPass: "task" }),
    }),
    ...passGathered.map((found, index) => {
      const pass = passes[index] ?? { query: task }
      return selectPass(pass, found, `${pass.need === undefined ? "clause" : "need"}_${String(index + 1)}`, budget)
    }),
  ]).finally(() => budget.dispose())
  const rerankRules = rerankRoundRules([chosen, ...passSelected], budget, traceId)
  // Per-need passes each merge only their top hits (`MAX_HITS_PER_NEED`); fallback clause passes merge everything, as
  // before planning existed.
  const ranked = (hits: readonly ChunkHit[]) => hits.toSorted((left, right) => right.score - left.score)
  const pinnedIds = new Set(pinned.map((ref) => ref.chunkId))
  const passHits = passSelected.map((selected, index) => {
    if (!selected.rerankApplied) return []
    const hits = passes[index]?.need === undefined ? selected.hits : ranked(selected.hits).slice(0, MAX_HITS_PER_NEED)
    // A failed whole-task rerank must not turn off min_score on the independently scored passes.
    return chosen.rerankApplied ? hits : taskHitsWithKnobs(hits, knobs, true, pinnedIds)
  })
  const retrievedHits = taskHitsWithKnobs(interleaveClauseHits(chosen.hits, passHits), knobs, chosen.rerankApplied, pinnedIds)
  // A below-floor lexical hit, or a chunk admitted only because it was pinned, can support a need by
  // its visible terms. Neither is a positive reranker judgment. Keep the same bounded set per need.
  const support = (hits: readonly ChunkHit[]) => ranked(hits.filter((hit) => rerankMinScore === undefined || hit.score >= rerankMinScore))
    .slice(0, MAX_HITS_PER_NEED)
  let needs: readonly CoverageNeed[] = singleNeed
    ? [{ query: planned.needs[0]?.query ?? task, hits: chosen.rerankApplied ? support(chosen.hits.filter((hit) => wholeIds.has(hit.chunk_id))) : [] }]
    : passes.map((pass, index) => ({ query: pass.query, hits: support(passHits[index] ?? []) }))
  if (!plan.semantic && ruleClauses.length > 1) needs = lexicalNeeds(ruleClauses, ranked(retrievedHits))
  // A place named in the task: the chunks there are nominated, authorized, and go in front of the hits similarity found.
  // What task retrieval found by itself. A chunk that is here only because it was pinned says nothing about the target.
  const retrievedIds = new Set(positional === undefined ? [] : [...gathered.refs, ...passGathered.flatMap((found) => found.refs)].map((ref) => ref.chunkId))
  const placed = positional === undefined ? NO_POSITION : await positionPass({
    reference: positional, hits: retrievedHits, namedEntries: new Set(allNamed.map((ref) => ref.entryId)),
    skip: new Set([...pinnedIds].filter((id) => !retrievedIds.has(id))),
    nominate: (target) => positionChunkCandidates(engine, filter, target),
    load: (refs, source) => rehydrateAuthorizedRecallCandidates(engine, refs, source ? { ...boundary, context: { ...selection, includeSource: true as const } } : boundary),
  })
  signal?.throwIfAborted()
  const placedIds = new Set(placed.hits.map((hit) => hit.chunk_id))
  const taskHits = placed.hits.length === 0 ? retrievedHits : [...placed.hits, ...retrievedHits.filter((hit) => !placedIds.has(hit.chunk_id))]
  const positionRules = [...placed.rules, ...(positional !== undefined && ruleClauses.length < allClauses.length ? ["position:clause_dropped"] : [])]
  // A hit that the floor blocked in the whole-task pass but a clause pass admitted is not counted as omitted for low
  // relevance.
  const wholeCandidateIds = new Set(gathered.refs.map((ref) => ref.chunkId))
  const wholeChosenIds = new Set(chosen.hits.map((hit) => hit.chunk_id))
  const rescuedOf = (hits: readonly ChunkHit[]): number => hits.filter((hit) => !wholeChosenIds.has(hit.chunk_id) && wholeCandidateIds.has(hit.chunk_id)).length
  const rerankApplied = chosen.rerankApplied
  const taskChunkIds = new Set([...[...gathered.refs, ...suggestedRefs, ...passGathered.flatMap((found) => found.refs), ...standingRefs].map((ref) => ref.chunkId), ...placedIds])
  const plannedRouting: PlannedEffects = {
    aggregate: planned?.aggregate === true,
    current: planned?.current === true && request.evidence !== undefined,
  }

  // Why each chunk is here (`selected_by`): the first pass that brought it. Fixed words and pass numbers only.
  const selectedBy = new Map<string, string>()
  const note = (chunkIds: Iterable<string>, reason: string): void => { for (const id of chunkIds) if (!selectedBy.has(id)) selectedBy.set(id, reason) }
  note(standingRefs.map((ref) => ref.chunkId), "standing")
  note(allNamed.map((ref) => ref.chunkId), "named_file")
  note(placedIds, "position")
  note(chosen.hits.map((hit) => hit.chunk_id), "task")
  passHits.forEach((hits, index) => {
    const pass = passes[index]
    note(hits.map((hit) => hit.chunk_id), pass?.need === undefined ? `clause:${String(index + 1)}` : `need:${String(pass.need + 1)}`)
  })
  note(suggestedRefs.map((ref) => ref.chunkId), "suggested_file")
  note(changes.refs.map((ref) => ref.chunkId), "recent_change")
  note(profiles.map((ref) => ref.chunkId), "agent_profile")
  const finish = (hits: readonly ChunkHit[], extraRules: readonly string[], chunkIds: ReadonlySet<string>) => finishContextPack({
    engine, auth, request, allowedSpaces, traceId, signal, plan: planWithRules(plan, [...plannerRules, ...rerankRules, ...positionRules, ...extraRules]),
    task, taskHits: hits, coverageNeeds: needs, skills, profiles, changes, named: allNamed, pinned, fresh, boundary, selection, authority, filter,
    standingEntries: new Set(standingRefs.map((ref) => ref.entryId)),
    rerankMinScore, rerankApplied, taskChunkIds: chunkIds, effects: plannedRouting,
    ...(placed.place === undefined ? {} : { place: placed.place, placeCertain: placed.certain === true, placeClip: placed.clip ?? new Set<string>() }),
    partial: gathered.degraded || passGathered.some((found) => found.degraded),
    floorRemoved: Math.max(0, chosen.funnel.score_floor_removed_count - rescuedOf(hits)),
    selectedBy,
    ...(explain === undefined ? {} : { explain }),
    ...(memoryRead === undefined ? {} : { memoryRead }),
    ...(visibleRead === undefined ? {} : { visibleRead }),
    ...(taskMemoryRead === undefined ? {} : { taskMemoryRead }),
    ...(entityRead === undefined ? {} : { entityRead }),
  })
  let finished = await finish(taskHits, [], taskChunkIds)
  // A single wider pass for gaps in the actual pack. Reserve room for its fixed-size result rules
  // before final metering. Only after packing and hooks can we say which gaps were filled.
  const gaps = planned !== undefined && tier === "deep" ? uncoveredNeeds(needs, finished.context.items) : undefined
  let skipped = false
  if (gaps !== undefined) {
    const gapRule = `coverage:gaps:${String(gaps.length)}`
    if (gaps.length === 0) finished = finished.repack([gapRule])
    else if (timeLeft("deep", startedAt) < MIN_TIME_LEFT) {
      skipped = true
      finished = finished.repack([gapRule, "coverage:skipped:deadline"])
    } else {
      const widerCount = Math.min(200, count * 2)
      const wider = { ...policy, candidatesPerBranch: widerCount, factCandidatesPerBranch: widerCount, rerankPool: pool * 2, rerankTopN: pool * 2 }
      const gapPasses = gaps.map((index): ExtraPass => ({ query: needs[index]?.query ?? task, need: index, ...(windowEvidence === undefined ? {} : { evidence: windowEvidence }) }))
      const gapFound = await Promise.all(gapPasses.map((pass) => gatherPass(pass.query, pass.evidence, wider)))
      const gapBudget = createRerankBudget(rerankBudgetMs, signal)
      const gapSelected = await Promise.all(gapPasses.map((pass, index) => {
        const found = gapFound[index] ?? { refs: [], degraded: false, selection: {} }
        return selectPass(pass, found, `coverage_${String(index + 1)}`, gapBudget, { pool: pool * 2, count: widerCount })
      })).finally(() => gapBudget.dispose())
      signal?.throwIfAborted()
      const rules = [gapRule, "coverage:filled:0", ...rerankRoundRules(gapSelected, gapBudget, traceId, "coverage:")]
      const expanded = [...needs]
      const fills = gapSelected.flatMap((selected, slot) => {
        const index = gaps[slot]
        if (!selected.rerankApplied || index === undefined) return []
        const need = needs[index]
        if (need === undefined) return []
        const matched = support(selected.hits)
        expanded[index] = { ...need, hits: [...matched, ...need.hits] }
        // The wider pass may confirm a passage already delivered by a different query.
        if (matched.some((hit) => finished.context.items.some((item) => showsHit(item, hit)))) return []
        const candidates = ranked(selected.hits)
          .filter((hit) => !finished.context.items.some((item) => showsHit(item, hit)))
          .slice(0, COVERAGE_HITS_PER_GAP)
        note(candidates.map((hit) => hit.chunk_id), `coverage:${String(index + 1)}`)
        return candidates
      })
      needs = expanded
      // Keep original scores and task hits. Apply the caller's hard limits across both passes, before
      // final rehydration. A different chunk of an already represented version is still eligible.
      const eligible = taskHitsWithKnobs(fills, knobs, true, pinnedIds)
      const merged = taskHitsWithKnobs(interleaveClauseHits(taskHits, [eligible]), knobs, false, pinnedIds)
      if (eligible.length === 0) finished = finished.repack(rules)
      else {
        const chunkIds = new Set([...taskChunkIds, ...gapFound.flatMap((found) => found.refs.map((ref) => ref.chunkId))])
        const trial = await finish(merged, rules, chunkIds)
        // Refuse a trade of an existing answer for a new one. The fallback repeats the budget
        // check against the same rules, without another search or model call.
        const missing = uncoveredNeeds(needs, trial.context.items)
        finished = missing.length < gaps.length && missing.every((index) => gaps.includes(index)) ? trial : finished.repack(rules)
      }
    }
  }
  const { repack: _repack, ...packed } = finished
  // The deployment's `afterRetrieve` hooks come last, on the finished pack (`after-retrieve.ts`): they can only drop
  // results or rewrite their text. `finalCheck` stays bound to the pack before the hooks (a superset of what is
  // returned), and the in-process matchers get the items as they were, since they match on the engine's text.
  const hooked = await applyAfterRetrieveHooks({
    context: packed.context, packId: packed.packId, plan: { metering: packed.plan.metering, compactView: request.compactView },
    tenant: auth.tenant_id, task: request.task, signal,
  })
  let result = { ...packed, context: hooked?.context ?? packed.context }
  let coverage: ExplainPlan["coverage"]
  if (gaps !== undefined) {
    const missing = uncoveredNeeds(needs, result.context.items)
    const filled = skipped ? 0 : gaps.filter((index) => !missing.includes(index)).length
    // Include any support lost to the final trim or a hook. gaps - filled is the number still missing.
    const total = missing.length + filled
    coverage = { gaps: total, filled, ...(skipped ? { skipped: "deadline" } : {}) }
    const metrics = contextPlannerMetrics().coverage
    if (needs.length > total) metrics.inc({ outcome: "covered" }, needs.length - total)
    if (filled > 0) metrics.inc({ outcome: "filled" }, filled)
    if (missing.length > 0) metrics.inc({ outcome: skipped ? "skipped" : "unfilled" }, missing.length)
    // At most four planned needs. Substituting one digit for another costs exactly one token
    // under the JSON tokenizer, and rules are absent from the compact prompt.
    const update = (rule: string) => rule === "coverage:filled:0" ? `coverage:filled:${String(filled)}`
      : rule.startsWith("coverage:gaps:") ? `coverage:gaps:${String(total)}` : rule
    const { context, plan: finalPlan } = result
    result = {
      ...result, plan: { ...finalPlan, rulesFired: finalPlan.rulesFired.map(update) },
      context: { ...context, route: { ...context.route, rules_fired: context.route.rules_fired.map(update) } },
    }
  }
  if (explain !== undefined && plannerOn) explain.plan(explainPlanOf(outcome, planned, plan, coverage, rerankOn))
  if (hooked === undefined) return result
  const { servedFactIds, explainItems } = result
  type Matchable = Parameters<ContextRouteResult["servedFactIds"]>[0][number] & { readonly citation_id?: string }
  const asPacked = <T extends Matchable>(items: readonly T[]): readonly (T | RoutedItem)[] => items.map((item) => hooked.original(item) ?? item)
  return {
    ...result,
    servedFactIds: (items) => servedFactIds(asPacked(items)),
    ...(explainItems === undefined ? {} : { explainItems: (items) => explainItems(asPacked(items)) }),
  }
}

/**
 * Records one rerank round: the texts each call sent, and whether the budget cancelled a call. A round the budget cut
 * short is logged once and named in `route.rules_fired` (`rerank:budget_exceeded`, with `prefix` for the coverage
 * round). Fixed words only.
 */
function rerankRoundRules(selections: readonly RecallSelection[], budget: RerankBudget, traceId: string, prefix = ""): readonly string[] {
  const metrics = contextRerankMetrics()
  const attempted = selections.filter((selection) => selection.funnel.rerank.status !== "skipped")
  for (const selection of attempted) metrics.candidates.observe({}, selection.funnel.rerank_pool_count)
  if (attempted.length === 0) return []
  const cut = budget.exceeded && attempted.some((selection) => selection.funnel.rerank.status === "failed")
  metrics.rounds.inc({ outcome: cut ? "budget_exceeded" : "completed" })
  if (!cut) return []
  log.warn("context.rerank_budget_exceeded", { recall_trace_id: traceId, calls: attempted.length })
  return [`${prefix}rerank:budget_exceeded`]
}

function singleNeedRule(outcome: PlannerOutcome, planned: ContextNeedsPlan | undefined): readonly string[] {
  return outcome.status === "planned" && planned !== undefined && planned.needs.length === 1 && planned.needs[0]?.implicit !== true ? ["plan:single_need"] : []
}

/** The two effects of planning used at packing: whether to prepare whole tables and whether to apply newest-first. */
type PlannedEffects = { readonly aggregate: boolean; readonly current: boolean }

function planWithRules(plan: ContextPlan, rules: readonly string[]): ContextPlan {
  return rules.length === 0 ? plan : { ...plan, rulesFired: [...plan.rulesFired, ...rules] }
}

/**
 * "Today" as the planner sees it: the request's reference time and time zone (the same clock as time words), or now and
 * the deployment time zone.
 */
function plannerClock(engine: Engine, request: ContextRouteRequest): { readonly today: string; readonly timeZone: string } {
  const timeZone = resolveAnswerTimezone(request.clock?.timeZone, engine.env)
  return { today: zonedDate(request.clock?.now ?? new Date(), timeZone), timeZone }
}

function explainPlanOf(
  outcome: PlannerOutcome | undefined,
  planned: ContextNeedsPlan | undefined,
  plan: ContextPlan,
  coverage: ExplainPlan["coverage"],
  rerankOn: boolean,
): ExplainPlan {
  if (outcome === undefined) return { status: "skipped", reason: rerankOn ? "off" : "rerank_off", latency_ms: 0 }
  if (planned === undefined || outcome.status !== "planned") {
    return { status: "fallback", reason: outcome.status === "fallback" ? outcome.reason : "error", latency_ms: outcome.latencyMs }
  }
  return {
    status: outcome.cached ? "cached" : "planned", latency_ms: outcome.latencyMs, task_kind: planned.kind,
    needs: planned.needs.map((need) => ({ query: need.query, sources: need.sources, implicit: need.implicit })),
    time_window: planned.window !== undefined, aggregate: planned.aggregate, current: planned.current,
    named_files: plan.namedFiles.length,
    ...(coverage === undefined ? {} : { coverage }),
  }
}

/**
 * Everything after selection: rehydration (authorization), tables, ledger, memory view, paths and times, carried
 * memories, newest-first and packing. Rules, planning and the `deep` coverage fill share it: a fill only runs it again
 * with different task hits, under the same authorization, table and packing rules.
 */
async function finishContextPack(input: {
  readonly engine: Engine
  readonly auth: AuthContext
  readonly request: ContextRouteRequest
  readonly allowedSpaces: readonly string[]
  readonly traceId: string
  readonly signal: AbortSignal | undefined
  readonly plan: ContextPlan
  readonly task: string
  readonly taskHits: readonly ChunkHit[]
  readonly coverageNeeds: readonly CoverageNeed[]
  readonly skills: SkillCandidates
  readonly profiles: readonly CandidateRef[]
  readonly changes: ChangeCandidates
  readonly named: readonly CandidateRef[]
  readonly pinned: readonly CandidateRef[]
  readonly fresh: readonly FreshTextHit[]
  /** Entries of the standing-context chunks (empty when the switch is off). */
  readonly standingEntries: ReadonlySet<string>
  readonly boundary: RecallAuthorityBoundary
  readonly selection: ContextReadSelection
  readonly authority: FreshTextAuthority
  readonly filter: CandidateFilter
  readonly rerankMinScore: number | undefined
  readonly rerankApplied: boolean
  readonly taskChunkIds: ReadonlySet<string>
  /** The place the task names (`positionPass`): its chunks are not replaced by knowledge items, and `placeClip` are narrowed to it. */
  readonly place?: PlacedRange
  readonly placeCertain?: boolean
  readonly placeClip?: ReadonlySet<string>
  readonly effects: PlannedEffects
  readonly partial: boolean
  readonly floorRemoved: number
  readonly selectedBy: ReadonlyMap<string, string>
  readonly explain?: ExplainRecorder
  /** The memory view, started with retrieval when the plan's memory budget was already final. */
  readonly memoryRead?: Promise<MemoryContextResponse>
  /** The memories the caller may see, read once with retrieval; the view is cut from it when `memoryRead` is absent. */
  readonly visibleRead?: Promise<VisibleMemories>
  /** The memories that apply to the task, started with retrieval. */
  readonly taskMemoryRead?: Promise<TaskMemoryRead>
  /** The entity route, started when the plan resolved (`entityRouteRead`). Never rejects. */
  readonly entityRead?: Promise<EntityRouteOutcome>
}): Promise<FinishedPack> {
  const { engine, auth, request, allowedSpaces, traceId, signal, plan, task, taskHits, skills, profiles, changes, fresh, explain, rerankApplied } = input
  const refs = [...new Map([...taskHits.map(toCandidateRef), ...skills.refs, ...profiles].map((ref) => [ref.chunkId, ref])).values()]
  const { boundary, authority, filter } = input
  const withSource = { ...boundary, context: { ...input.selection, includeSource: true as const } }
  const final = await timePhase("context.rehydrate", () => rehydrateAuthorizedRecallCandidates(engine, refs, withSource))
  // Aggregate questions prepare the whole table: totals, maxima and averages need every row, and the matched rows give
  // wrong results. Packing decides whether to give it (only after redistribution is it known whether it fits); this
  // step only rules out tables that the whole pack cannot hold. When the question reads as a definite operation, the
  // server computes it over the whole table (`tables/aggregate.ts`) and the result is a separate evidence item. In both
  // cases the narrowed rows state that they are partial. A plan that recognizes an aggregate also prepares the whole
  // table.
  const summing = AGGREGATE_TASK.test(task) || input.effects.aggregate
  // A named file's first chunk stands for the file; its table rows are narrowed over the whole sheet.
  const namedChunkIds = new Set(input.named.map((ref) => ref.chunkId))
  const tableQuestion = request.tableQuestion ?? task
  const computing = aggregateIntent(tableQuestion)
  // The four side reads depend only on `final` (the memory view not even on that) and not on each other, so they run
  // concurrently. The last rehydration below still
  // comes after all of them.
  const [tables, ledger, directives, memory, taskMemory] = await Promise.all([
    timePhase("context.tables", async (): Promise<TableEvidence> => summing || computing
      ? tableEvidenceForContextRoute(engine, auth, task, final, {
        ...(summing ? { wholeSheetFits: (snippet: string) => countContextTokens(snippet) <= plan.budgetTokens } : {}),
        ...(computing ? { aggregateQuestion: tableQuestion } : {}), subsetNote: true, wholeFileChunkIds: namedChunkIds,
      })
      : { projections: await tableEvidenceProjections(engine, auth, task, final, { wholeFileChunkIds: namedChunkIds }), wholeSheets: new Map(), aggregates: new Map(), aggregateSkips: [] }),
    timePhase("context.ledger", () => buildEvidenceLedger(engine.db, engine.tenant, parseQueryIntent(task), final)),
    // User directives in effect (`MIRABASE_MEMORY_DIRECTIVES=apply`): sentences they cover are masked in the packed text.
    directiveMode(engine.env) === "apply"
      ? timePhase("context.directives", async () => readDirectives(engine, input.filter, [
        ...final.map((hit) => hit.entry_id), ...fresh.map((hit) => hit.entryId),
        // Entity card lines and heads come from their own entries: name them so each one's reach is known.
        ...(input.entityRead === undefined ? [] : (await input.entityRead).cards.flatMap((card) => card.sources.map((source) => source.entry_id))),
      ]))
      : Promise.resolve([]),
    plan.sources.has("memory") && request.memoryView !== false && request.asOf === undefined
      ? input.memoryRead ?? (input.visibleRead ?? timePhase("context.memory", () => readVisibleMemories(engine, auth, allowedSpaces, { limit: contextMemoryReadLimit(engine.env) })))
        .then((visible) => agentStartMemoryView(visible, plan.budgets.memory))
      : Promise.resolve(undefined),
    plan.sources.has("memory") ? input.taskMemoryRead ?? Promise.resolve(undefined) : Promise.resolve(undefined),
  ])
  // Rehydrates once more after all side reads: after tables and the ledger this is the last authorization by content,
  // and paths are given only for entries still alive here.
  const authorized = await timePhase("context.rehydrate", () => rehydrateAuthorizedRecallCandidates(engine, refs, withSource))
  // Skills and agent profiles do not pass the selection recheck; the readable ones are added to the `explain` counts
  // here.
  explain?.authorized(authorized.map((hit) => hit.chunk_id))
  const projected = authorized.map((hit) => {
    const table = tables.projections.get(hit.chunk_id)
    return table === undefined || hit.evidence === undefined ? hit : { ...hit, text: table.snippet, evidence: { ...hit.evidence, locators: [table.locator] } }
  })
  const wholeSheets = wholeSheetOptions(authorized, tables)
  const computedTables = computedTableOptions(authorized, tables)
  const packedEntryIds = [...new Set([...authorized.map((hit) => hit.entry_id), ...fresh.map((hit) => hit.entryId)])]
  // Newest-first relies only on explicit identity (same entry, same web page or same `subject_key`), see `recency.ts`.
  // Subjects are read only when reordering applies. Reordering also applies when the plan recognizes a question about
  // the current state (only with the evidence read path on, the same flag as time words).
  const reorder = (request.evidence?.current === true || input.effects.current) && rerankApplied
  // The reads packing needs run in one transaction on one connection: as separate top-level statements each would cost
  // three round trips (begin and set tenant, statement, commit) and its own connection checkout. When nothing is
  // packed, no statement is sent and the transaction is not opened.
  const nothingPacked = {
    paths: new Map<string, EntryPath>(), urls: new Map<string, string>(), times: new Map<string, PassageTimes>(), subjects: new Map<string, EntrySubject>(),
    duplicates: undefined, cards: undefined,
  }
  // Seeds of the `duplicate` flag: ordinary passages that can appear in the pack and are the entry's current version.
  // The reader is the same as for the text re-check (`boundary`).
  const duplicateSeeds = request.flagDuplicates !== true ? [] : authorized.flatMap((hit) =>
    hit.context?.memoryKind == null && hit.source_type !== "agent_profile" && hit.context?.currentVersionId === hit.version_id
      ? [{ entryId: hit.entry_id, versionId: hit.version_id }] : [])
  const { paths, urls, times, subjects, duplicates, cards } = packedEntryIds.length === 0 ? nothingPacked : await engine.db.transaction(async (tx) => {
    // Task records are recognized at any depth by the one shared rule, whether or not
    // the experience layer is on: a member with a write root records tasks inside it, and a record written before the
    // switch was turned off is no more knowledge than one written now. The knowledge map uses the same rule.
    const entryPaths = await readEntryPaths(tx, auth.tenant_id, packedEntryIds, { taskDirectories: true })
    return {
      paths: entryPaths,
      // An entry written from a URL has no path: its URL is included so that citations can link to it.
      urls: await readEntryUrls(tx, auth.tenant_id, packedEntryIds.filter((id) => !entryPaths.has(id))),
      // The times of each piece of content: the source's own time and the write time of the version, read per version.
      times: await readPassageTimes(tx, auth.tenant_id, [...authorized.map((hit) => hit.version_id), ...fresh.map((hit) => hit.versionId)]),
      subjects: reorder ? await readEntrySubjects(tx, auth.tenant_id, packedEntryIds) : new Map<string, EntrySubject>(),
      // Cards (`detail: "card"`) only when requested: under `graded` and `full` no statement is sent. Authorized
      // passages only; the fresh buffer has no summary.
      cards: plan.detail === "card" ? await readEntryCards(tx, auth.tenant_id, [...new Set(authorized.map((hit) => hit.entry_id))]) : undefined,
      duplicates: duplicateSeeds.length === 0 ? undefined : await readEntryDuplicates(tx, {
        tenantId: auth.tenant_id, principalId: auth.principal_id, spaceAccessMode: boundary.spaceAccessMode ?? spaceAccessMode(auth),
        ...(boundary.agentGrantId === undefined ? {} : { agentGrantId: boundary.agentGrantId }), spaceIds: allowedSpaces,
      }, duplicateSeeds),
    }
  })
  signal?.throwIfAborted()

  const memoryView: MemoryViewInput | undefined = memory === undefined ? undefined : {
    sections: memory.sections,
    etag: memoryViewEtag(memory.sections),
    unchanged: request.haveMemoryEtag === memoryViewEtag(memory.sections),
  }
  // `partial`: a branch degraded, or a configured reranker gave no scores (failed, timed out, skipped, one candidate).
  // A deployment without a reranker always packs in fusion order; that is its normal answer, not a degraded one.
  const partial = input.partial || (plan.semantic && authorized.length > 0 && !rerankApplied && rerankerConfigured(engine.reranker))
  // The distilled memory each result chunk carries: the one whose projection was hit, or one the chunk itself carries
  // (`carried-facts.ts`).
  const factMemories = request.factMemories === undefined ? undefined : await carriedFactMemories({
    engine, query: task, read: request.factMemories,
    hits: projected.map((hit) => ({ chunkId: hit.chunk_id, factId: hit.projection?.kind === "fact" ? hit.projection.fact_id : undefined })),
  })
  signal?.throwIfAborted()
  // A carried memory that already has an end time (the same attribute got a later value): the item is still given,
  // flagged `stale`.
  const packedAt = Date.now()
  const endedMemoryIds = new Set([...(factMemories?.values() ?? [])]
    .filter((memory) => memory.valid_to !== undefined && Date.parse(memory.valid_to) <= packedAt).map((memory) => memory.id))
  // Knowledge items: task passages whose carried document fact covers them are narrowed to the fact's quote
  // (`knowledge-facts.ts`). Computed tables, table rows, skills, profiles, memories, older versions and timeline tasks
  // keep their passages; at a moment (`as_of`) nothing is replaced, because source counts describe the present.
  const place = input.place
  const placedChunk = (hit: ChunkHit): boolean => place !== undefined && input.selectedBy.get(hit.chunk_id) === "position"
  const clipped = place === undefined ? projected : projected.map((hit) => input.placeClip?.has(hit.chunk_id) === true ? clipToPlace(hit, place) : hit)
  const knowledge = await knowledgeItems({
    request, plan, task, hits: clipped, factMemories, paths,
    eligible: (hit) => input.taskChunkIds.has(hit.chunk_id) && hit.context?.memoryKind == null && hit.source_type !== "agent_profile" && !placedChunk(hit)
      && !skills.names.has(hit.entry_id) && !tables.projections.has(hit.chunk_id)
      && hit.context?.currentVersionId === hit.version_id
      && hit.evidence?.locators.some((locator) => locator.type === "table_cell" || locator.type === "table-cell") !== true,
  })
  signal?.throwIfAborted()
  const knowledgeProjected = knowledge.hits
  const statedDates = statedDateReader(authorized, fresh, times)
  // Questions about the current state: newer first within a topic (see `newestFirstOnTopic`). Only when reranking
  // produced scores; without relevance scores there is no notion of the same topic.
  const taskChunks = input.taskChunkIds
  const ordered = reorder
    ? newestFirstOnTopic(
      knowledgeProjected,
      (hit) => taskChunks.has(hit.chunk_id) && hit.context?.memoryKind == null && hit.source_type !== "agent_profile",
      (hit) => times.get(hit.version_id)?.occurred_at?.slice(0, 10) ?? statedDates(hit.entry_id, hit.version_id, hit.text)?.date,
      (left, right) => sameSubject({ entryId: left.entry_id, ...subjects.get(left.entry_id) }, { entryId: right.entry_id, ...subjects.get(right.entry_id) }),
    )
    : knowledgeProjected
  if (explain !== undefined && ordered !== knowledgeProjected) {
    // For chunks that moved: records the date used for comparison (the source's own time, or failing that the stated
    // date).
    ordered.forEach((hit, slot) => {
      if (knowledgeProjected[slot]?.chunk_id === hit.chunk_id) return
      const date = times.get(hit.version_id)?.occurred_at?.slice(0, 10) ?? statedDates(hit.entry_id, hit.version_id, hit.text)?.date
      if (date !== undefined) explain.reorderedByDate(hit.chunk_id, date)
    })
  }
  const itemOrigin = contextItemOriginMode(engine.env)
  const entities = input.entityRead === undefined ? undefined : await input.entityRead
  const maskItems = (items: readonly RoutedItem[]): RoutedItem[] => {
    // Entity cards were masked line by line already. The item's own Space is only that of its first line.
    const masked = maskItemsByDirectives(items, directives).map((item, index) => items[index]?.[ENTITY_CARD] === undefined ? item : items[index] ?? item)
    return withoutMaskedKnowledge(items, masked)
  }
  const assembleInput: AssembleInput = {
    plan, task, packId: traceId, hits: ordered, statedDates, itemOrigin,
    ...(reorder ? {} : { coverageNeeds: input.coverageNeeds }),
    ...(directives.length === 0 ? {} : { maskItems }),
    taskChunkIds: taskChunks,
    pinnedChunkIds: new Set(input.pinned.map((ref) => ref.chunkId)),
    namedEntryIds: new Set(input.named.map((ref) => ref.entryId)),
    changes: changes.facts,
    skills: skillSummaries(authorized, skills.names),
    profileChunkIds: new Set(profiles.map((ref) => ref.chunkId)),
    // Just-written text is packed without passing the partition above, so task records are dropped from it here.
    fresh: fresh.filter((hit) => paths.get(hit.entryId)?.taskRecord !== true),
    paths, urls, times, memoryView, rerankMinScore: input.rerankMinScore, rerankApplied, wholeSheets, computedTables,
    ...(taskMemory === undefined ? {} : { taskMemory }),
    computedTableRules: tables.aggregateSkips.map((reason) => `table_aggregate:not_computed:${reason}`),
    floorRemoved: input.floorRemoved, selectedBy: input.selectedBy,
    ...(input.placeCertain === true ? { placeFillsSource: true } : {}),
    partial, ledger,
    ...(factMemories === undefined ? {} : { factMemories, endedMemoryIds }),
    ...(knowledge.marks.size === 0 ? {} : { knowledgeMarks: knowledge.marks }),
    // Packs again without the per-entry share; off by default (`entry-share-lift.ts`). When off, the key is not passed
    // and packing is unchanged.
    ...(contextEntryShareLiftEnabled(engine.env) ? { entryShareLift: true } : {}),
    ...(duplicates === undefined || duplicates.size === 0 ? {} : { duplicates }),
    ...(cards === undefined ? {} : { cards }),
    ...(entities === undefined || entities.cards.length === 0 ? {} : {
      // Directives are applied per line, by each line's own Space and reach, before packing (`maskEntityCard`).
      entityCards: entities.cards.flatMap((card) => maskEntityCard(card.item, directives) ?? []),
    }),
  }
  // Packs the same input again with a few more fixed rules (the outcome of the `deep` coverage check). Packing is pure
  // and `tokens_used` must include the rule strings, so they cannot be appended to a finished pack.
  const packed = (packPlan: ContextPlan): FinishedPack => {
    const context = assembleContextPack({ ...assembleInput, plan: { ...packPlan, compactView: request.compactView } })
    return {
      plan: packPlan, packId: traceId, context,
      finalCheck: () => confirmStillAuthorized({
        engine, auth, request, allowedSpaces, filter, authority, boundary, refs, context, fresh, memoryView, plan: packPlan,
        entitySources: entitySourcesOf(context.items, entities),
      }),
      standingEntries: input.standingEntries,
      servedFactIds: servedFactsOf(knowledgeProjected, factMemories === undefined ? undefined : new Map([...factMemories].map(([chunkId, memory]) => [chunkId, memory.id])), itemOrigin),
      ...(explain === undefined ? {} : { explainItems: explainRoutedItems(explain, ordered, fresh, itemOrigin) }),
      repack: (rules) => packed(planWithRules(packPlan, rules)),
    }
  }
  const packRules = [...knowledge.rules, ...(entities?.rules ?? [])]
  return packed(packRules.length === 0 ? plan : planWithRules(plan, packRules))
}

/** The entry versions behind the entity cards that are in the pack. */
function entitySourcesOf(items: readonly RoutedItem[], entities: EntityRouteOutcome | undefined): readonly { readonly entry_id: string; readonly version_id: string }[] {
  if (entities === undefined) return []
  const packed = new Set(items.flatMap((item) => item[ENTITY_CARD]?.id ?? []))
  return entities.cards.flatMap((card) => {
    const id = card.item[ENTITY_CARD]?.id
    return id !== undefined && packed.has(id) ? card.sources : []
  })
}

/**
 * Starts the entity route for this request, or says why it adds nothing (design section 11.2). Only on the developer
 * context route with the ontology on, for tiers that plan; not at a moment (cards describe the present) nor with a
 * caller filter or metadata scope (cards are not narrowed by labels, source types or times). Without a plan (planner
 * off, failed or skipped) the route reads candidate names from the task alone (`taskNameSources`); with one, the
 * planner's names are an extra source. Undefined when the request has no entity route at all: no rule, no metric.
 */
function entityRouteRead(input: {
  readonly engine: Engine
  readonly auth: AuthContext
  readonly request: ContextRouteRequest
  readonly allowedSpaces: readonly string[]
  readonly tier: ContextPlan["tier"]
  readonly planned: ContextNeedsPlan | undefined
  readonly signal?: AbortSignal
}): Promise<EntityRouteOutcome> | undefined {
  const { request, planned } = input
  const route = request.entityRoute
  if (route === undefined) return undefined
  if (request.asOf !== undefined) return Promise.resolve(skippedEntityRoute("as_of"))
  if (request.narrowing !== undefined) return Promise.resolve(skippedEntityRoute("filter"))
  if (input.tier === "fast") return Promise.resolve(skippedEntityRoute("tier"))
  return routeEntities({
    db: input.engine.db, auth: input.auth, allowedSpaces: input.allowedSpaces, task: request.task, names: planned?.entities ?? [],
    ...(planned === undefined ? {} : { plannedKind: planned.kind }), includeUnverified: route.includeUnverified, config: route.config,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  })
}

/**
 * The knowledge items of a pack (`knowledge-facts.ts`): reads which carried facts of the eligible hits are document
 * facts the caller can read and replaces the hits they cover. Returns the hits unchanged, no marks and no rules when the
 * request has no reader, carries no facts, or routes at a moment.
 */
async function knowledgeItems(input: {
  readonly request: ContextRouteRequest
  readonly plan: ContextPlan
  readonly task: string
  readonly hits: readonly ChunkHit[]
  readonly factMemories: ReadonlyMap<string, RoutedFactMemory> | undefined
  readonly paths: ReadonlyMap<string, EntryPath>
  readonly eligible: (hit: ChunkHit) => boolean
}): Promise<{ readonly hits: readonly ChunkHit[]; readonly marks: ReadonlyMap<string, KnowledgeMark>; readonly rules: readonly string[] }> {
  const { request, plan, hits, factMemories } = input
  const unchanged = { hits, marks: new Map<string, KnowledgeMark>(), rules: [] as readonly string[] }
  const reader = request.knowledgeFacts
  if (reader === undefined || factMemories === undefined) return unchanged
  if (request.asOf !== undefined) return { ...unchanged, rules: ["knowledge:skipped:as_of"] }
  if (plan.time === "timeline") return { ...unchanged, rules: ["knowledge:skipped:timeline"] }
  const wanted = hits.flatMap((hit) => {
    const memory = input.eligible(hit) ? factMemories.get(hit.chunk_id) : undefined
    return memory === undefined ? [] : [{ factId: memory.id, entryId: hit.entry_id }]
  })
  if (wanted.length === 0) return unchanged
  const facts = await timePhase("context.knowledge", () => reader(wanted))
  const replaced = knowledgeHits({
    task: input.task, hits, factMemories, facts, eligible: input.eligible,
    label: (hit) => `${input.paths.get(hit.entry_id)?.path ?? ""}\n${hit.title ?? ""}`,
  })
  return { ...replaced, rules: replaced.marks.size === 0 ? [] : [`knowledge:items:${String(replaced.marks.size)}`] }
}

/**
 * A knowledge item whose quote a forget request masked loses its statement too: the statement restates the masked
 * sentence. A masked excerpt also loses the passage it was cut from (`withoutWholeTextWhereMasked`). Other items are as
 * masking left them.
 */
function withoutMaskedKnowledge(before: readonly RoutedItem[], masked: readonly RoutedItem[]): RoutedItem[] {
  const after = withoutWholeTextWhereMasked(before, masked)
  return after.map((item, index) => {
    if (item.selected_by !== "knowledge" || item.memory === undefined || before[index]?.text === item.text) return item
    const { memory: _memory, ...rest } = item
    return rest
  })
}

/** A finished pack, plus a function that packs the same input again with additional rules. */
type FinishedPack = ContextRouteResult & { readonly repack: (rules: readonly string[]) => FinishedPack }

/**
 * Writing the trace is the last asynchronous window (same reason as in `recall-routes.ts`). Nothing is packed again
 * here: refilling a partial result would rerun reranking, and the window is only one or two statements long. A change
 * in this window returns 409 and the caller retries, with the same error code as `/v1/retrieval/recall`.
 */
async function confirmStillAuthorized(input: {
  readonly engine: Engine
  readonly auth: AuthContext
  readonly request: ContextRouteRequest
  readonly allowedSpaces: readonly string[]
  readonly filter: CandidateFilter
  readonly authority: FreshTextAuthority
  readonly boundary: RecallAuthorityBoundary
  readonly refs: readonly CandidateRef[]
  readonly context: RoutedContext
  readonly fresh: readonly FreshTextHit[]
  readonly memoryView: MemoryViewInput | undefined
  readonly plan: ContextPlan
  /** The entry versions behind the entity cards in the pack (`entity-route.ts`); checked on their own. */
  readonly entitySources?: readonly { readonly entry_id: string; readonly version_id: string }[]
}): Promise<void> {
  const { engine, auth, request, allowedSpaces, filter, authority, boundary, refs, context, fresh, memoryView, plan } = input
  const freshItems = context.items.filter((item) => item.freshness !== undefined)
  const viewSent = memoryView !== undefined && context.memory_view !== undefined
  // With a bounded memory read (`MIRABASE_CONTEXT_MEMORY_READ_LIMIT`) only the memories this pack delivered are read
  // back and checked: a bounded re-read of everything could leave one out, and nothing else is in the response.
  // Without it, everything is read again and the whole view compared by its ETag, as before.
  const deliveredOnly = contextMemoryReadLimit(engine.env) !== undefined
  const delivered = deliveredOnly ? deliveredMemoryIds([...(viewSent ? context.memory_view?.sections ?? [] : []), ...(context.memory_for_task?.sections ?? [])]) : undefined
  const [current, currentFresh, currentVisible, entitiesHeld] = await Promise.all([
    rehydrateAuthorizedRecallCandidates(engine, refs, boundary),
    freshItems.length === 0 ? Promise.resolve([]) : freshTextBranch(engine, {
      query: request.task, filter: { ...filter, entryIds: freshItems.map((item) => item.entry_id) }, authority, limit: fresh.length,
    }),
    !viewSent && context.memory_for_task === undefined ? Promise.resolve(undefined)
      : readVisibleMemories(engine, auth, allowedSpaces, delivered === undefined ? {} : { only: delivered }),
    entityCardSourcesHeld(engine.db, auth, allowedSpaces, input.entitySources ?? []),
  ])
  const currentMemory = viewSent && currentVisible !== undefined && delivered === undefined ? agentStartMemoryView(currentVisible, plan.budgets.memory) : undefined
  const stillFresh = new Set(currentFresh.map((hit) => entryKey(hit.entryId, hit.versionId)))
  // A fresh entry that finished processing during packing and became the current version has unchanged content and does
  // not count as changed evidence (`settledFreshHits`).
  const settled = await settledFreshHits(engine, {
    filter, authority,
    hits: freshItems.filter((item) => !stillFresh.has(entryKey(item.entry_id, item.version_id)))
      .map((item) => ({ entryId: item.entry_id, versionId: item.version_id })),
  })
  const live = new Set([
    ...current.map((hit) => entryKey(hit.entry_id, hit.version_id)),
    ...stillFresh,
    ...freshItems.filter((item) => settled.has(freshKey(item.entry_id, item.version_id))).map((item) => entryKey(item.entry_id, item.version_id)),
  ])
  const viewChanged = delivered === undefined
    ? currentMemory !== undefined && memoryViewEtag(currentMemory.sections) !== memoryView?.etag
    : viewSent && currentVisible !== undefined && !deliveredViewStillHeld(context.memory_view?.sections ?? [], currentVisible)
  // A task memory forgotten, corrected or no longer visible in this window: its text is in the response.
  const taskMemoryChanged = context.memory_for_task !== undefined && currentVisible !== undefined
    && !taskMemoriesStillHeld(context.memory_for_task.sections, currentVisible, auth)
  // An attached distilled memory that was forgotten, corrected or rejected in this window also counts as changed
  // evidence: its text is in the response.
  const attached = context.items.flatMap((item) => item.memory ?? [])
  const currentFacts = attached.length === 0 || request.factMemories === undefined ? undefined : await request.factMemories(attached.map((memory) => memory.id))
  const factChanged = currentFacts !== undefined && attached.some((memory) => currentFacts.get(memory.id)?.text !== memory.text)
  // Entity cards are not passages: their own sources are checked above (`entityCardSourcesHeld`).
  const passageChanged = context.items.some((item) => item[ENTITY_CARD] === undefined && !live.has(entryKey(item.entry_id, item.version_id)))
  if (viewChanged || taskMemoryChanged || factChanged || !entitiesHeld || passageChanged) {
    throw new EngineError("evidence_changed", 409, "Evidence changed before the context pack completed.")
  }
}
