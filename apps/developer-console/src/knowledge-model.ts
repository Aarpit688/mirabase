/**
 * Pure rules for the Knowledge page: counting honestly, keeping a fact's dates apart, grouping an Inspect result,
 * summarising the Space's processing, and reading a dossier. No requests, no React.
 */
import { formatDecimal, localeOf, type Language } from "./i18n.ts"
import {
  COUNT_CAP,
  type AggregateRequest, type AttentionKind, type ColumnType, type ContextItem, type ContextPack, type Coverage, type DossierJob,
  type DossierRelation, type FactDates, type KnowledgeMap, type KnowledgeTopic, type SpaceProcessing, type TableItem,
} from "./knowledge-api.ts"

// ---- counts ----

/**
 * A count from the server. When it reached the cap (`capped`, or above it) it is a lower bound ("10,000+"), never a
 * total.
 */
export function countText(n: number, language: Language, capped = false): string {
  const atCap = capped || n > COUNT_CAP
  return `${Math.min(n, COUNT_CAP).toLocaleString(localeOf(language))}${atCap ? "+" : ""}`
}

/** A count the server does not cap (the processing summary): the number as it is. */
export function exactText(n: number, language: Language): string {
  return n.toLocaleString(localeOf(language))
}

/**
 * What the topic map draws for a topic. A topic of facts (`facts` present) is sized by its facts and ringed by its
 * source files; a topic from an engine that grouped files is sized by its files and ringed by its independent sources.
 */
export function topicMeasure(topic: Pick<KnowledgeTopic, "facts" | "files" | "sources">): { readonly basis: "facts" | "files"; readonly size: number; readonly depth: number } {
  return topic.facts === undefined
    ? { basis: "files", size: topic.files, depth: topic.sources }
    : { basis: "facts", size: topic.facts, depth: topic.files }
}

/**
 * The legend of the topic map: what area and rings stand for. Fact topics only when every topic has a fact count; a map
 * that mixes in topics from an engine that grouped files says what those are drawn by.
 */
export function topicLegendKey(topics: readonly Pick<KnowledgeTopic, "facts">[]): "kn.topics.legendFacts" | "kn.topics.legend" {
  return topics.every((topic) => topic.facts !== undefined) ? "kn.topics.legendFacts" : "kn.topics.legend"
}

/**
 * The keyword of a neutral topic name (`Topic · interviews` → `interviews`; a bare `Topic` → `""`), or `undefined` for
 * any other name. The engine builds neutral names in English; the page shows them as "Untitled topic: {keyword}".
 */
export function neutralKeyword(topic: Pick<KnowledgeTopic, "label" | "label_source">): string | undefined {
  if (topic.label_source !== "neutral") return undefined
  const match = /^Topic(?:\s*·\s*(.*))?$/u.exec(topic.label.trim())
  return match === null ? topic.label : (match[1] ?? "").trim()
}

/**
 * Topics as the page draws them. Where no fact is counted (the Space has no facts, or extraction is off) a topic's own
 * fact count would describe facts the page cannot show, so it is dropped and the topic is drawn by files.
 */
export function topicsForPage<T extends Pick<KnowledgeTopic, "facts">>(topics: readonly T[], factsCounted: boolean): readonly T[] {
  return factsCounted ? topics : topics.map((topic) => {
    const { facts: _facts, ...rest } = topic
    return rest as T
  })
}

/** A map count by its field name (`facts.count`): "10,000+" when the server listed it in `capped`. */
export function mapCount(map: Pick<KnowledgeMap, "capped">, field: string, n: number, language: Language): string {
  return countText(n, language, map.capped?.includes(field) === true)
}

/**
 * The line under a paged list. `total` is a server count (the map's, or the processing summary's), never what is
 * loaded: 50 loaded of 312 says so; with no total and more pages it is "50+".
 */
export function loadedLine(loaded: number, total: number | undefined, more: boolean, language: Language): { readonly key: "kn.list.all" | "kn.list.some" | "kn.list.atLeast"; readonly values: Readonly<Record<string, string>> } {
  const shown = loaded.toLocaleString(localeOf(language))
  if (total === undefined) return more ? { key: "kn.list.atLeast", values: { n: `${shown}+` } } : { key: "kn.list.all", values: { n: shown } }
  if (!more && loaded >= Math.min(total, COUNT_CAP)) return { key: "kn.list.all", values: { n: shown } }
  return { key: "kn.list.some", values: { n: shown, total: countText(total, language) } }
}

// ---- text ----

/** At most `max` code points; the cut is marked with an ellipsis and never splits a surrogate pair. */
export function truncateQuote(text: string, max = 120): string {
  const points = [...text.trim()]
  return points.length <= max ? points.join("") : `${points.slice(0, max).join("").trimEnd()}…`
}

// ---- dates (§7.2) ----

export type DateLine = { readonly key: "stated" | "occurred" | "written"; readonly value: string }

/**
 * The date lines of a fact, in order. The stated date only when the quote itself states it; the write time is only
 * ever labelled as when it was written, never as a date the fact holds from.
 */
export function factDateLines(dates: FactDates): readonly DateLine[] {
  return [
    ...(dates.stated_date === undefined ? [] : [{ key: "stated" as const, value: dates.stated_date }]),
    ...(dates.occurred_at === undefined ? [] : [{ key: "occurred" as const, value: dates.occurred_at }]),
    ...(dates.written_at === undefined ? [] : [{ key: "written" as const, value: dates.written_at }]),
  ]
}

// ---- Inspect ----

/** The first words of the server's computed-table item (`COMPUTED_TABLE_MARKER` in the engine). */
export const COMPUTED_TABLE_PREFIX = "Computed by the server from the complete table"

export type InspectGroups = {
  readonly facts: readonly ContextItem[]
  readonly tables: readonly ContextItem[]
  readonly passages: readonly ContextItem[]
}

/** Facts (memory items, passages carrying a distilled statement), tables (computed or whole tables), passages. */
export function groupInspect(pack: Pick<ContextPack, "items">): InspectGroups {
  const facts: ContextItem[] = []
  const tables: ContextItem[] = []
  const passages: ContextItem[] = []
  for (const item of pack.items) {
    if (item.selected_by === "computed_table" || item.selected_by === "whole_table" || item.text.startsWith(COMPUTED_TABLE_PREFIX)) tables.push(item)
    else if (item.source === "memory" || item.memory !== undefined) facts.push(item)
    else passages.push(item)
  }
  return { facts, tables, passages }
}

/** `selected_by` is a fixed word, sometimes with a number (`clause:2`, `need:1`, `coverage:3`). */
export function selectionOf(selectedBy: string): { readonly reason: string; readonly n?: number } {
  const match = /^(clause|need|coverage):(\d+)$/u.exec(selectedBy)
  return match === null ? { reason: selectedBy } : { reason: match[1] ?? selectedBy, n: Number(match[2]) }
}

/**
 * Why an item was selected, in words: the one label the context strip and the Inspect list both show. `look` is the
 * message lookup (`lookup(language, key, fallback)` from `i18n.ts`); a code without a message reads "Other", never the
 * code. The number of `clause:2` and `need:1` goes into the message's `{n}`.
 */
export function selectionLabel(selectedBy: string, look: (key: string, fallback: string) => string): string {
  const { reason, n } = selectionOf(selectedBy)
  const label = look(`kn.by.${reason}`, "") || look("kn.by.other", "Other")
  return label.replaceAll("{n}", n === undefined ? "" : String(n)).replace(/\s{2,}/gu, " ").trim()
}

/** Where an Inspect item came from: its path, its web address, or its title. */
export function originOf(item: Pick<ContextItem, "path" | "url" | "title">): string {
  return item.path ?? item.url ?? item.title
}

// ---- the map ----

export type SpaceState = "empty" | "off" | "quota" | "extracting" | "ready"

/** Which empty state, if any, the facts section shows (§3.3). */
export function spaceState(map: Pick<KnowledgeMap, "sources" | "coverage" | "facts">): SpaceState {
  if (map.sources.files === 0) return "empty"
  if (map.coverage.extraction !== "on") return "off"
  if (map.coverage.paused_until !== undefined) return "quota"
  if (map.facts.count === 0 && map.coverage.pending > 0) return "extracting"
  return "ready"
}

/**
 * A tab's count on the map. `duplicate` counts groups of identical documents, not documents. `not_extracted` counts the
 * sources whose extraction was skipped or failed, from the same coverage the Extracted figure comes from: sources only
 * queued for extraction are normal progress, not something to attend to. The engine still lists those
 * under `attention.not_extracted`; the page leaves them out of the list.
 */
export function attentionCount(map: Pick<KnowledgeMap, "attention" | "coverage">, kind: AttentionKind): number {
  if (kind === "duplicate") return map.attention.duplicate_groups
  if (kind === "not_extracted") return map.coverage.failed + map.coverage.skipped
  return map.attention[kind]
}

export function attentionTotal(map: Pick<KnowledgeMap, "attention" | "coverage">): number {
  return attentionCount(map, "failed") + attentionCount(map, "duplicate") + attentionCount(map, "superseded") + attentionCount(map, "not_extracted")
}

/**
 * What Extracted leaves out, in parts that add up to `sources − extracted`: awaiting extraction, skipped, failed. Zero
 * parts are left out.
 */
export function extractionGaps(coverage: Coverage): readonly { readonly part: "pending" | "skipped" | "failed"; readonly count: number }[] {
  return ([["pending", coverage.pending], ["skipped", coverage.skipped], ["failed", coverage.failed]] as const)
    .filter(([, count]) => count > 0).map(([part, count]) => ({ part, count }))
}

/** Source kinds with at least one source, most first. */
export function kindRows(map: Pick<KnowledgeMap, "sources">): readonly { readonly kind: string; readonly count: number }[] {
  return Object.entries(map.sources.kinds).filter(([, count]) => count > 0)
    .map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind))
}

/** Extracted of expected, as the overview writes it, or `undefined` when nothing is to be extracted. */
export function extractedShare(coverage: Coverage): { readonly extracted: number; readonly of: number } | undefined {
  return coverage.sources === 0 ? undefined : { extracted: coverage.extracted, of: coverage.sources }
}

// ---- processing (GET /v2/spaces/{id}/processing, session-readable) ----

/**
 * The thin strip: processing (queued, parsing or searchable: every source neither ready nor failed, the sum of the
 * pipeline's first three rows), failed, awaiting fact extraction. All server counts. A source can be searchable and
 * still await extraction, so the numbers are never added up. The page polls while any of them is moving.
 *
 * Each figure is the number of the place its link opens, so one label never carries two numbers on one screen
 *. With the map, Failed is Needs attention's Failed tab (`attention.failed`) and awaiting
 * extraction is the Summary line's (`coverage.pending`). Without it, Failed is the processing summary's (the link opens
 * the failed sources), and awaiting extraction is `undefined`: the Summary's own stat already shows it.
 */
export function stripCounts(processing: SpaceProcessing, map?: Pick<KnowledgeMap, "attention" | "coverage">): {
  readonly processing: number; readonly failed: number; readonly extracting: number | undefined; readonly busy: boolean
} {
  const { counts } = processing
  const moving = counts.queued + counts.processing + counts.searchable
  return {
    processing: moving,
    failed: map === undefined ? counts.failed : attentionCount(map, "failed"),
    extracting: map === undefined ? undefined : map.coverage.pending,
    busy: moving > 0 || processing.memory.pending > 0,
  }
}

/** The pipeline's rows: the processing states of the glossary, from the summary's buckets. */
export const PIPELINE_ROWS = ["queued", "parsing", "searchable", "ready", "failed"] as const
export type PipelineRow = (typeof PIPELINE_ROWS)[number]

/** Every source in exactly one row, in pipeline order. Rows add up to the Space's total. */
export function pipelineRows(processing: SpaceProcessing): readonly { readonly row: PipelineRow; readonly count: number }[] {
  const { counts } = processing
  const value: Readonly<Record<PipelineRow, number>> = {
    queued: counts.queued, parsing: counts.processing, searchable: counts.searchable, ready: counts.ready, failed: counts.failed,
  }
  return PIPELINE_ROWS.map((row) => ({ row, count: value[row] }))
}

export function processingTotal(processing: SpaceProcessing): number {
  const { counts } = processing
  return counts.queued + counts.processing + counts.searchable + counts.ready + counts.failed
}

// ---- dossier ----

/** `340 ms`, `2.4 s` (`2,4 s` in Spanish), `1 min 12 s`. */
export function formatDuration(ms: number, language: Language): string {
  if (ms < 1000) return `${String(Math.max(0, Math.round(ms)))} ms`
  if (ms < 60_000) return `${formatDecimal(ms / 1000, ms < 10_000 ? 1 : 0, language)} s`
  const seconds = Math.round(ms / 1000)
  return `${String(Math.floor(seconds / 60))} min ${String(seconds % 60)} s`
}

/** The order processing runs in. Stages the console does not know go last, in the order they came. */
const STAGE_ORDER = ["parse", "index", "publish", "projection", "relate", "classify", "summarize", "distill"] as const

export function orderedJobs(jobs: readonly DossierJob[]): readonly DossierJob[] {
  const order = (job: DossierJob) => {
    const at = (STAGE_ORDER as readonly string[]).indexOf(job.stage)
    return at < 0 ? STAGE_ORDER.length : at
  }
  return jobs.map((job, index) => ({ job, index })).sort((a, b) => order(a.job) - order(b.job) || a.index - b.index).map(({ job }) => job)
}

/**
 * A processor label as the server gives it (`embedding:1024`, `ocr`, `transcription`): the part before the colon
 * names what it does, the part after is a figure (dimensions). Never a vendor or model name.
 */
export function processorParts(label: string): { readonly name: string; readonly figure?: string } {
  const at = label.indexOf(":")
  return at < 0 ? { name: label } : { name: label.slice(0, at), figure: label.slice(at + 1) }
}

const RELATION_ORDER: readonly DossierRelation["rule"][] = [
  "superseded_by", "supersedes", "same_bytes", "copy_of", "copied_to", "derived_from", "attachment_of", "has_attachment", "shared_facts", "same_session",
]

/** Strongest ties first (what replaced it, exact copies), weakest last (same session). */
export function orderedRelations(relations: readonly DossierRelation[]): readonly DossierRelation[] {
  return [...relations].sort((a, b) => RELATION_ORDER.indexOf(a.rule) - RELATION_ORDER.indexOf(b.rule))
}

/** Labels in `key=value` form, sorted by key. Values that are lists are joined with commas. */
export function labelPairs(labels: Readonly<Record<string, unknown>>): readonly string[] {
  return Object.keys(labels).sort().map((key) => {
    const value = labels[key]
    return `${key}=${Array.isArray(value) ? value.map(String).join(",") : String(value ?? "")}`
  })
}

// ---- tables ----

/** A sensible first aggregate for a table: the sum of its first number column, or a row count. */
export function defaultAggregate(table: Pick<TableItem, "sheet">, types: readonly ColumnType[] | undefined, sheetIndex: number): AggregateRequest {
  const column = types?.find((type) => type.type === "number")?.name
  const sheet = table.sheet ?? sheetIndex
  return column === undefined ? { op: "count", sheet } : { op: "sum", column, sheet }
}

/** The sheet index in a table id (`table:<entry_id>:<index>`). */
export function sheetIndexOf(id: string): number {
  const index = Number(id.slice(id.lastIndexOf(":") + 1))
  return Number.isInteger(index) && index >= 0 ? index : 0
}

/** The first `max` column names, and how many more there are. */
export function columnsShown(names: readonly string[], max = 8): { readonly shown: readonly string[]; readonly more: number } {
  return { shown: names.slice(0, max), more: Math.max(0, names.length - max) }
}

/** A plain `YYYY-MM-DD` date in the interface language, read as a calendar day (no time zone shift). */
export function formatPlainDate(date: string, language: Language): string {
  const parsed = /^\d{4}-\d{2}-\d{2}$/u.test(date) ? new Date(`${date}T00:00:00Z`) : new Date(date)
  if (Number.isNaN(parsed.getTime())) return date
  return parsed.toLocaleDateString(localeOf(language), { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" })
}
