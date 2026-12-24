/**
 * 处理进度：一个 Space 里的资料各走到了哪一步，一共还剩多少，大概还要多久。
 *
 * 用户反馈：导入一百个文件后看不出是在处理还是卡住了。所以这里把“能搜到了”和“全部做完了”分开说：
 * 文本抽出来就能按字面搜到（`searchable`），索引和记忆提炼做完才算就绪（`ready`）。
 *
 * 数据有两条来路，界面只认这里的 `ProcessingSummary`：
 * - Space 一级的汇总接口（`GET /v2/spaces/{id}/processing`，另一条分支在做）。有它就用它，计数和预计时间以它为准。
 * - 没有时（404，或会话还不让用的 403 `api_key_required`）按 Entry 列表的 `knowledge.state` 逐条汇总；还在抽文本的
 *   不多时，再逐条问一次处理状态，分出“排队中”和“抽取中”。预计时间按两次轮询之间做完了几份估。
 *
 * 这里只有纯函数和类型，请求和计时在 `progress.tsx`。
 */
import type { EntryProcessing } from "./api.ts"
import type { Translate } from "./i18n.ts"
import type { Entry, KnowledgeState } from "./space-data.ts"
import { localeOf, lookup, translator, type Language, type MessageKey } from "./i18n.ts"
import { tallyOf, tallyText, type Tally } from "./tally.ts"

/** Space 进度条上的五格。 */
export const BUCKETS = ["queued", "processing", "searchable", "ready", "failed"] as const
export type Bucket = (typeof BUCKETS)[number]
export type Counts = Readonly<Record<Bucket, number>>

export type ProcessingSummary = {
  readonly counts: Counts
  /** 排队中和抽取中分不清时为真：两格合成一格“处理中”。 */
  readonly merged: boolean
  /** 预计还要多少秒。只有估得出时才有。 */
  readonly etaSeconds?: number
  /** 汇总来自哪条路：接口给的，还是控制台自己数的。测试和调试用。 */
  readonly source: "space" | "entries"
  /** 自己数时列表没读完（资料太多）：计数只覆盖读到的那些，界面要说出来。 */
  readonly partial?: boolean
  /**
   * Memory extraction, a separate lane after search finds a file (`memory` of the Space endpoint): how many files
   * wait for it, and its own estimate, which for a large import can be hours while `etaSeconds` is minutes. Only from
   * the Space endpoint.
   */
  readonly memory?: { readonly pending: number; readonly etaSeconds?: number }
}

/**
 * Space 汇总接口的回答。字段名以那条分支最后定下的为准；这里宽松地读，读不懂的字段当作没有。
 * 计数接受 `counts` 或 `stages` 两种写法，键名接受下面列出的几个同义词。
 */
export type SpaceProcessingSummary = {
  readonly counts?: Readonly<Record<string, number>>
  readonly stages?: Readonly<Record<string, number>>
  readonly eta_seconds?: number
  readonly eta_at?: string
  readonly memory?: { readonly pending?: number; readonly eta_seconds?: number; readonly files?: string }
}

// `stages` of the Space endpoint: `indexing` is not searchable yet, `enriching` is (`stages.enriching` equals
// `counts.searchable`).
const ALIASES: Readonly<Record<Bucket, readonly string[]>> = {
  queued: ["queued", "accepted", "pending"],
  processing: ["processing", "extracting", "indexing", "parsing", "running"],
  searchable: ["searchable", "enriching"],
  ready: ["ready", "indexed", "published", "done"],
  failed: ["failed"],
}

/** 读汇总接口的回答。一格也读不出来就当没有这条接口，回到逐条汇总。 */
export function fromSpaceSummary(body: SpaceProcessingSummary, now = Date.now()): ProcessingSummary | undefined {
  const raw = body.counts ?? body.stages
  if (raw === undefined || typeof raw !== "object") return undefined
  let found = false
  const counts = Object.fromEntries(BUCKETS.map((bucket) => {
    const value = ALIASES[bucket].reduce((sum, key) => {
      const n = raw[key]
      if (typeof n !== "number" || !Number.isFinite(n)) return sum
      found = true
      return sum + n
    }, 0)
    return [bucket, value]
  })) as Record<Bucket, number>
  if (!found) return undefined
  const eta = typeof body.eta_seconds === "number" ? body.eta_seconds
    : body.eta_at === undefined ? undefined : (Date.parse(body.eta_at) - now) / 1000
  const memory = memoryLaneOf(body.memory)
  return {
    counts, merged: false, source: "space",
    ...(eta === undefined || !Number.isFinite(eta) || eta <= 0 ? {} : { etaSeconds: Math.round(eta) }),
    ...(memory === undefined ? {} : { memory }),
  }
}

function memoryLaneOf(raw: SpaceProcessingSummary["memory"]): ProcessingSummary["memory"] {
  if (raw === undefined || raw === null || typeof raw !== "object") return undefined
  const pending = typeof raw.pending === "number" && Number.isFinite(raw.pending) ? Math.max(0, raw.pending) : 0
  const eta = raw.eta_seconds
  return { pending, ...(pending > 0 && typeof eta === "number" && Number.isFinite(eta) && eta > 0 ? { etaSeconds: Math.round(eta) } : {}) }
}

/**
 * The line under the status that keeps "searchable" apart from "done": how many files search already finds while
 * follow-up processing (relations, summaries, memory extraction) still runs, and the memory lane's own estimate. Only
 * when the counts come from the Space endpoint; counted from the list, `searchable` means not indexed yet.
 */
export function enrichmentNote(summary: ProcessingSummary): { readonly n: number; readonly memoryEtaSeconds?: number } | undefined {
  if (summary.source !== "space" || summary.counts.searchable === 0) return undefined
  const eta = summary.memory?.etaSeconds
  return { n: summary.counts.searchable, ...(eta === undefined ? {} : { memoryEtaSeconds: eta }) }
}

/**
 * 按 Entry 列表汇总。`probed` 是逐条问到的处理状态：问到了就按它分“排队中”和“抽取中”，没问到的
 * `readable` 都算“处理中”，并标 `merged`，界面不假装分得清。
 */
export function fromEntries(entries: readonly Pick<Entry, "id" | "knowledge">[], probed?: ReadonlyMap<string, EntryProcessing>, partial = false): ProcessingSummary {
  const counts: Record<Bucket, number> = { queued: 0, processing: 0, searchable: 0, ready: 0, failed: 0 }
  let merged = false
  for (const entry of entries) {
    const state = entry.knowledge.state
    if (state === "readable") {
      const probe = probed?.get(entry.id)
      if (probe === undefined) merged = true
      counts[probe?.status === "accepted" ? "queued" : "processing"] += 1
    } else {
      counts[BUCKET_OF[state]] += 1
    }
  }
  return { counts, merged: merged && counts.processing > 0, source: "entries", ...(partial ? { partial } : {}) }
}

const BUCKET_OF: Readonly<Record<Exclude<KnowledgeState, "readable">, Bucket>> = { searchable: "searchable", indexed: "ready", failed: "failed" }

/** 没有汇总接口时，进度按列表数，最多读这么多页（每页 100 条）；再多的只能写成“1,000+”。 */
export const PROGRESS_PAGES = 10

/** 逐条问处理状态的上限：还在抽文本的多于这么多份时不问，合成一格。轮询要客气。 */
export const PROBE_LIMIT = 24

/**
 * The Space's summary without the memories that were written as such: each is counted there like a file, but no file list
 * holds it. Where the whole list is loaded, what it lacks is taken off, so two files and a memory are never "3 files".
 * Ready and searchable go first: that is where such a memory is. Anything else is left as the server counted it.
 */
export function filesOnly(summary: ProcessingSummary, entries: readonly Pick<Entry, "id" | "knowledge">[], complete: boolean): ProcessingSummary {
  let extra = total(summary.counts) - entries.length
  if (summary.source !== "space" || !complete || extra <= 0) return summary
  const listed = fromEntries(entries).counts
  const counts: Record<Bucket, number> = { ...summary.counts }
  for (const bucket of ["ready", "searchable"] as const) {
    const over = Math.min(extra, Math.max(0, counts[bucket] - listed[bucket]))
    counts[bucket] -= over
    extra -= over
  }
  return { ...summary, counts }
}

export function total(counts: Counts): number {
  return BUCKETS.reduce((sum, bucket) => sum + counts[bucket], 0)
}

/** 还在路上的：排队、抽取、能搜但没做完。失败的不算，它们停下了。 */
export function inFlight(counts: Counts): number {
  return counts.queued + counts.processing + counts.searchable
}

/** 已经能搜到的：能按字面搜到的加上做完的。 */
export function searchableNow(counts: Counts): number {
  return counts.searchable + counts.ready
}

/**
 * 只剩后台步骤：汇总来自 Space 接口、没有排队和抽取的，`searchable` 那一格是已经索引好（列表里每行写“已索引”）、只有摘要、
 * 分类、关系、记忆提炼还在跑的。这时不能说“正在处理 2 / 2”：行上写着已索引，横幅却说在处理、已就绪 0。
 * 按列表数的 `searchable` 是还没索引好的（行上写“已解析”），不算。
 */
export function onlyBackgroundSteps(summary: ProcessingSummary): boolean {
  const { counts } = summary
  return summary.source === "space" && counts.queued + counts.processing === 0 && counts.searchable > 0
}

/** 状态行要的几个数，文字在 i18n：“正在处理 37 / 120，已可检索 80”。 */
export function statusLine(summary: ProcessingSummary): {
  readonly key: "progress.line.busy" | "progress.line.background" | "progress.line.done" | "progress.line.empty"
  readonly values: Readonly<Record<string, number>>
} {
  const { counts } = summary
  const all = total(counts)
  if (all === 0) return { key: "progress.line.empty", values: {} }
  if (inFlight(counts) === 0) return { key: "progress.line.done", values: { total: all, ready: counts.ready, failed: counts.failed } }
  if (onlyBackgroundSteps(summary)) return { key: "progress.line.background", values: { indexed: searchableNow(counts), total: all, n: counts.searchable, failed: counts.failed } }
  return { key: "progress.line.busy", values: { busy: inFlight(counts), total: all, searchable: searchableNow(counts) } }
}

// ---- 预计时间：按做完的速度估 ----

export type Sample = { readonly at: number; readonly settled: number }

/** 最多看最近这么久的样本；更早的速度和现在关系不大。 */
const ETA_WINDOW_MS = 5 * 60_000
/** 两份样本至少隔这么久才估：太近的两次轮询算出来的速度全是噪声。 */
const ETA_MIN_SPAN_MS = 10_000

/** 记一份样本：`settled` 是不再变化的份数（做完的加失败的）。只留窗口里的。 */
export function addSample(samples: readonly Sample[], sample: Sample): readonly Sample[] {
  return [...samples.filter((item) => sample.at - item.at <= ETA_WINDOW_MS && item.settled <= sample.settled), sample]
}

/** 最近这么久没有一份做完，就不报预计时间：停住时按旧的速度算，数字只会越报越大（本机实测从 2 小时涨到 4 小时）。 */
const ETA_STALL_MS = 60_000

/**
 * 剩下的份数按窗口里的平均速度要多少秒。还没有进展、样本太近、最近停住了，都估不出，回 undefined。
 * 和汇总接口的 `eta_seconds` 同一个意思：`settled` 数的是已经检索得到（或失败停下）的，`remaining` 是还检索不到的。
 */
export function estimateEta(samples: readonly Sample[], remaining: number): number | undefined {
  const first = samples[0]
  const last = samples.at(-1)
  if (first === undefined || last === undefined || remaining <= 0) return undefined
  const span = last.at - first.at
  const done = last.settled - first.settled
  if (span < ETA_MIN_SPAN_MS || done <= 0) return undefined
  // 最后一次有进展的样本：离最新一份太久就是停住了。
  const moved = samples.findLast((sample, at) => at > 0 && sample.settled > (samples[at - 1]?.settled ?? sample.settled))
  if (moved === undefined || last.at - moved.at > ETA_STALL_MS) return undefined
  return Math.max(1, Math.round(remaining / (done / span) / 1000))
}

// ---- 轮询的节奏 ----

export const POLL_START_MS = 3_000
export const POLL_MAX_MS = 30_000
/** How often an empty Space that is waiting for its first content is read (only while the tab is visible). */
export const AWAIT_FIRST_MS = 10_000

/** 有进展就回到最快；没有进展每次放慢一半，最慢半分钟一次。 */
export function nextDelay(previous: number, progressed: boolean): number {
  return progressed ? POLL_START_MS : Math.min(POLL_MAX_MS, Math.round(previous * 1.5))
}

export function countsEqual(a: Counts, b: Counts): boolean {
  return BUCKETS.every((bucket) => a[bucket] === b[bucket])
}

// ---- 单个文件走到哪一步 ----

export const STAGES = ["queued", "extracting", "searchable", "memories", "ready", "failed"] as const
export type Stage = (typeof STAGES)[number]

/**
 * 一份资料的阶段。只有列表里的状态时，`readable` 分不出排队还是抽取，按“抽取中”说；问到了处理状态就照它分，
 * 索引做完而记忆还在提炼时说“提炼记忆中”。
 */
export function stageOf(state: KnowledgeState, processing?: EntryProcessing): Stage {
  const known = processing?.knowledge_state ?? state
  if (known === "failed" || processing?.status === "failed") return "failed"
  if (known === "readable") return processing?.status === "accepted" ? "queued" : "extracting"
  if (known === "searchable") return "searchable"
  return processing?.memory?.state === "pending" ? "memories" : "ready"
}

/**
 * 失败了能不能重试：版本失败是 `reprocess` 管的；被丢弃的版本（`discarded`）不能。
 * With a failure code alone (`canReprocess(code)`): whether a second try can help (`canReprocessCode`).
 */
export function canReprocess(code: string): boolean
export function canReprocess(processing: EntryProcessing | undefined, state: KnowledgeState): boolean
export function canReprocess(processing: EntryProcessing | string | undefined, state?: KnowledgeState): boolean {
  if (typeof processing === "string") return canReprocessCode(processing)
  if (processing !== undefined) return processing.status === "failed"
  return state === "failed"
}

/** 预计时间写成人话：不到一分钟、几分钟、几小时几分钟。 */
export function etaParts(seconds: number): { readonly key: "progress.eta.lessMinute" | "progress.eta.minutes" | "progress.eta.hours"; readonly values: Readonly<Record<string, number>> } {
  if (seconds < 60) return { key: "progress.eta.lessMinute", values: {} }
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return { key: "progress.eta.minutes", values: { n: minutes } }
  return { key: "progress.eta.hours", values: { h: Math.floor(minutes / 60), m: minutes % 60 } }
}

// ---- 给人看的状态：引导第 4 步、概览的计数、第 5、6 步的提示共用 ----

/**
 * 一个 Space 处理到哪了，换成界面上的几个数。五格是一个划分：可检索（含还在提炼的）、处理中、排队中、失败，加起来就是总数。
 * 汇总来自服务端时是总数；控制台自己数、又没数完时（`partial`）每个数都只是下限。
 */
export type ProcessingFacts = {
  readonly total: Tally
  /** 检索已经找得到：`searchable` 加 `ready`。 */
  readonly searchable: Tally
  /** 还检索不到、已经开始处理的。分不清排队和处理时（`merged`）也含排队的。 */
  readonly processing: Tally
  /** 还没开始的。分不清时没有这一格。 */
  readonly queued: Tally | undefined
  /** 检索已经找得到、索引或记忆还在做的。 */
  readonly enriching: Tally
  readonly failed: Tally
  /** 还检索不到的：排队的加处理中的。 */
  readonly waiting: Tally
}

export function factsOf(summary: ProcessingSummary): ProcessingFacts {
  const { counts } = summary
  const complete = summary.partial !== true
  const tally = (n: number): Tally => tallyOf(n, complete)
  return {
    total: tally(total(counts)),
    searchable: tally(searchableNow(counts)),
    processing: tally(summary.merged ? counts.processing + counts.queued : counts.processing),
    queued: summary.merged ? undefined : tally(counts.queued),
    enriching: tally(counts.searchable),
    failed: tally(counts.failed),
    waiting: tally(counts.queued + counts.processing),
  }
}

/** 处理做完了：有文件、没有在路上的、而且数的是全部。失败的也算做完（它们停下了，另有一行说）。 */
export function processingComplete(summary: ProcessingSummary): boolean {
  return summary.partial !== true && total(summary.counts) > 0 && inFlight(summary.counts) === 0
}

type StatusKey =
  | "process.empty" | "process.none" | "process.partly" | "process.partlyFailed" | "process.all" | "process.settled" | "process.unknown"

/**
 * 第 4 步的那句话。`eta`：这句话里要不要接“预计还需……”（只有还在处理时，并且估得出来）。
 * 另两行：还在提炼的有几个、失败的有几个，没有就不给。
 */
export type ProcessingStatus = {
  readonly headline: { readonly key: StatusKey; readonly values: Readonly<Record<string, string>> }
  readonly eta: number | undefined
  readonly enriching: string | undefined
  /** The memory lane's own estimate while files are still being enriched: often far longer than `eta`. */
  readonly memoryEta: number | undefined
  readonly failed: string | undefined
}

export function processingStatus(summary: ProcessingSummary, etaSeconds: number | undefined, language: Language): ProcessingStatus {
  const facts = factsOf(summary)
  const text = tallyText
  const n = text(facts.total, language)
  const values = { n, x: text(facts.searchable, language), y: text(facts.waiting, language) }
  let key: StatusKey
  if (facts.waiting.n > 0) {
    if (facts.searchable.n === 0) key = "process.none"
    else key = facts.failed.n > 0 ? "process.partlyFailed" : "process.partly"
  } else if (!facts.total.exact) {
    key = "process.unknown"
  } else if (facts.total.n === 0) {
    key = "process.empty"
  } else {
    key = facts.failed.n > 0 ? "process.settled" : "process.all"
  }
  return {
    headline: { key, values },
    eta: facts.waiting.n > 0 ? etaSeconds : undefined,
    enriching: facts.enriching.n > 0 ? text(facts.enriching, language) : undefined,
    memoryEta: facts.enriching.n > 0 ? summary.memory?.etaSeconds : undefined,
    failed: facts.failed.n > 0 ? text(facts.failed, language) : undefined,
  }
}

/**
 * 第 5、6 步（提问、连接 Agent）上的一行：处理还没做完时说清楚回答会缺什么。不拦人，只提醒。
 * 还检索不到的优先说；都检索得到了、只是记忆还在提炼时说记忆不完整。
 */
export function pendingNote(summary: ProcessingSummary, language: Language): { readonly key: "onboard.pending.search" | "onboard.pending.memory"; readonly n: string } | undefined {
  const facts = factsOf(summary)
  if (facts.waiting.n > 0) return { key: "onboard.pending.search", n: tallyText(facts.waiting, language) }
  if (facts.enriching.n > 0) return { key: "onboard.pending.memory", n: tallyText(facts.enriching, language) }
  return undefined
}

/** 队列里的等待时间按人说话：`45 s`、`1 min 35 s`、`1 h 29 min`。没有读数写成破折号；小时以上不再写秒。 */
export function waitText(t: Translate, seconds: number | undefined): string {
  if (seconds === undefined) return "–"
  const whole = Math.max(0, Math.round(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const rest = whole % 60
  if (hours > 0) return minutes > 0 ? t("processing.hoursMinutes", { h: hours, m: minutes }) : t("processing.hours", { h: hours })
  if (minutes > 0) return rest > 0 ? t("processing.minutesSeconds", { m: minutes, s: rest }) : t("processing.minutes", { m: minutes })
  return t("processing.seconds", { n: rest })
}

// ---- One vocabulary for processing states (files and sources) ----

/**
 * The state of a file as the console names it, everywhere: the Files row, the filter chips, the file card, the
 * progress legend, Home, the setup dialog, Quickstart and Knowledge. `parsing` is also the merged cell when queued
 * and parsing cannot be told apart; `searchable` covers memories still being extracted (the file card adds that as a
 * sub-stage).
 */
export const FILE_STATES = ["queued", "parsing", "searchable", "ready", "failed"] as const
export type FileState = (typeof FILE_STATES)[number]

export const FILE_STATE_LABEL: Readonly<Record<FileState, "proc.queued" | "proc.parsing" | "proc.searchable" | "proc.ready" | "proc.failed">> = {
  queued: "proc.queued",
  parsing: "proc.parsing",
  searchable: "proc.searchable",
  ready: "proc.ready",
  failed: "proc.failed",
}

/** The state of one file, from its processing stage, a summary bucket or its entry's knowledge state. */
export function fileStateOf(from: { readonly stage: Stage } | { readonly bucket: Bucket } | { readonly entry: KnowledgeState }): FileState {
  if ("stage" in from) {
    const stage = from.stage
    return stage === "queued" ? "queued" : stage === "extracting" ? "parsing" : stage === "searchable" || stage === "memories" ? "searchable" : stage
  }
  if ("bucket" in from) return from.bucket === "processing" ? "parsing" : from.bucket
  const entry = from.entry
  return entry === "readable" ? "parsing" : entry === "indexed" ? "ready" : entry
}

/**
 * The summary line everywhere a total is stated: disjoint counts in a fixed order (Ready · Searchable · Parsing ·
 * Queued · Failed), zero segments left out. "104 files: 99 ready · 2 searchable · 2 parsing · 1 failed"; all done:
 * "104 files ready". Each segment carries its state so the caller can draw Failed in the error tone. `noun: "sources"`
 * on the Knowledge page.
 */
export function processingSummaryText(counts: Counts, language: Language, options: { readonly noun?: "files" | "sources" } = {}): {
  readonly lead: string
  readonly segments: readonly { readonly state: FileState; readonly text: string }[]
  readonly text: string
} {
  const t = translator(language)
  const sources = options.noun === "sources"
  const all = total(counts)
  const n = (value: number) => value.toLocaleString(localeOf(language))
  if (all === 0) {
    const text = t(sources ? "proc.summary.emptySources" : "proc.summary.empty")
    return { lead: text, segments: [], text }
  }
  if (inFlight(counts) === 0 && counts.failed === 0) {
    const text = t(sources ? "proc.summary.doneSources" : "proc.summary.done", { total: n(all) })
    return { lead: text, segments: [], text }
  }
  const parts: readonly (readonly [FileState, number])[] = [
    ["ready", counts.ready], ["searchable", counts.searchable], ["parsing", counts.processing], ["queued", counts.queued], ["failed", counts.failed],
  ]
  const segments = parts.filter(([, value]) => value > 0).map(([state, value]) => ({ state, text: t(`proc.seg.${state}` as MessageKey, { n: n(value) }) }))
  const lead = t(sources ? "proc.summary.leadSources" : "proc.summary.lead", { total: n(all) })
  return { lead, segments, text: `${lead}${segments.map((segment) => segment.text).join(" · ")}` }
}

/** Failures of the indexing step alone: the text was read, and small text files are still found by their words. */
const INDEX_FAILURES: readonly string[] = ["embedding_unavailable", "indexing_interrupted"]
/** Failure codes a second try can fix (a timeout, a page that did not load, a model that was not set up yet). */
const RETRYABLE_FAILURES: ReadonlySet<string> = new Set(["extraction_timeout", "url_fetch_failed", "not_configured", ...INDEX_FAILURES])
/** Failure codes the same bytes will fail again on: the file itself has to change. */
const FINAL_FAILURES: ReadonlySet<string> = new Set(["document_too_large", "upload_type_mismatch", "unsupported_input", "no_chunks", "url_no_readable_content"])

/**
 * What a file whose indexing failed can still do, said before the reason. `searchable` is the failed
 * version's write status; without it (it is still being read, or an older deployment) the sentence claims less. Nothing for a
 * file that failed another way: "Failed" and the reason say it all.
 */
export function failureLead(code: string | undefined, searchable?: boolean): "detail.indexFailed" | "detail.indexFailedWords" | undefined {
  if (code === undefined || !INDEX_FAILURES.includes(code)) return undefined
  return searchable === true ? "detail.indexFailedWords" : "detail.indexFailed"
}

/** Whether reprocessing can help a failure with this code: yes for transient, unknown and internal codes. */
export function canReprocessCode(code: string | undefined): boolean {
  if (code === undefined) return true
  if (RETRYABLE_FAILURES.has(code)) return true
  return !FINAL_FAILURES.has(code)
}

/**
 * The sentence for a failure code, or "Processing failed." for one the console does not know. Never appends the code
 * (the Sources drawer may show it once as "Error code: …").
 */
export function failureReasonText(code: string | undefined, language: Language): string {
  const generic = lookup(language, "failure.generic", "Processing failed.")
  return code === undefined ? generic : lookup(language, `failure.${code}`, generic)
}
