/**
 * The Knowledge page, the second link of the chain: what the service
 * extracted from a Space's files. From top to bottom: a thin processing strip, the overview with the processing
 * pipeline, topics, facts and figures, tables, and what needs attention. What an agent receives for a question is on
 * the Context page.
 *
 * Three modes, decided by the server (`knowledge-api.ts`, `KnowledgeAccess`). `off`: the deployment's feature list has
 * no `knowledge_map`; the page shows the strip, the pipeline and failed sources, and nothing that depends on the map.
 * `key`: the map answers; the page shows topics (with `knowledge_topics`), facts, tables and attention too. `session`:
 * the deployment has the map but refuses this session (403 `api_key_required`); the page says so in one line and shows
 * 2026-12-01, and it does run with a Key).
 *
 * Every source, fact and table named here opens the Source chain drawer. Counts come from the server (the map, the
 * processing summary), never from what is loaded; at 10,000 they read "10,000+". Lists page by 50.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { edition } from "#edition"
import { ApiError, managesTeam, type Api, type Session } from "../api.ts"
import { kindLabel } from "../board.tsx"
import { lookup, useI18n, type MessageKey, type Translate } from "../i18n.ts"
import {
  AGGREGATE_OPS, ATTENTION_KINDS, KNOWLEDGE_MAP_FEATURE, KNOWLEDGE_TOPICS_FEATURE, MEMORY_LINKING_FEATURE, SESSION_TABLE_AGGREGATE,
  aggregateRequestText, isKeyOnly, knowledgeApi,
  type AggregateOp, type AggregateRequest, type AttentionItem, type AttentionKind,
  type FactItem, type FailedSource, type KnowledgeAccess, type KnowledgeApi, type KnowledgeMap, type KnowledgeTopic,
  type SpaceProcessing, type TableDetail, type TableItem,
} from "../knowledge-api.ts"
import {
  attentionCount, attentionTotal, columnsShown, countText, exactText, defaultAggregate, extractedShare, factDateLines, formatPlainDate,
  kindRows, loadedLine, mapCount, pipelineRows, processingTotal, sheetIndexOf, spaceState,
  stripCounts, truncateQuote, type PipelineRow,
} from "../knowledge-model.ts"
import { navigateTo } from "../nav.ts"
import { GetStartedEmpty } from "../modules/kit/GetStartedEmpty.tsx"
import { CopyButton, ErrorNote, formatDateTime, PageHeader, repoDocUrl, Rich, useErrorText } from "../ui.tsx"
import { useFeatures } from "../features.ts"
import { keptRead, keptWrite } from "../kept.ts"
import { SpacePicker } from "../picker.tsx"
import { setCurrentSpace, useSpaces } from "../space-store.ts"
import { SpaceNotice } from "../space-notice.tsx"
import { TopicCloudSection, TopicCloudSkeleton } from "../knowledge-cloud.tsx"
import { KnowledgeEntities, useEntities } from "../layers/KnowledgeEntities.tsx"
import { KnowledgeRelations } from "../layers/KnowledgeRelations.tsx"
import { KnowledgeScopeContext, type KnowledgeScope } from "./knowledge-scope.ts"
import { SourceLink, useChain } from "./SourceChain.tsx"

/** While anything is still processing, the processing summary is read again this often; idle, never (§3.5). */
const POLL_MS = 10_000

const ScopeContext = KnowledgeScopeContext

/** Renders `children` with the page's scope; used by the page and by the tests. */
export function WithScope({ scope, children }: { readonly scope: KnowledgeScope; readonly children: ReactNode }) {
  return <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>
}

// ---- reads ----

type Load<T> =
  | { readonly state: "loading" }
  | { readonly state: "ready"; readonly value: T }
  /** `session`: the read is API-key only for this console session. `off`: the deployment does not have it. */
  | { readonly state: "session" | "off" }
  | { readonly state: "failed"; readonly error: string }

function useLoadError(): (caught: unknown) => Load<never> {
  const errorText = useErrorText()
  return useCallback((caught: unknown): Load<never> => {
    if (isKeyOnly(caught)) return { state: "session" }
    if (caught instanceof ApiError && (caught.status === 404 || caught.status === 405)) return { state: "off" }
    return { state: "failed", error: errorText(caught) }
  }, [errorText])
}

/** The Space's processing summary, read again every 10 seconds while anything moves and the page is visible. */
function useProcessing(client: KnowledgeApi, spaceId: string | undefined): Load<SpaceProcessing> {
  const failure = useLoadError()
  const keptProcessing = (id: string | undefined): Load<SpaceProcessing> => {
    const value = id === undefined ? undefined : keptRead<SpaceProcessing>(`knowledge-processing:${id}`)
    return value === undefined ? { state: "loading" } : { state: "ready", value }
  }
  const [state, setState] = useState<Load<SpaceProcessing>>(() => keptProcessing(spaceId))
  useEffect(() => {
    if (spaceId === undefined) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      timer = undefined
      if (document.hidden) return
      try {
        const value = await client.processing(spaceId)
        if (stopped) return
        keptWrite(`knowledge-processing:${spaceId}`, value)
        setState({ state: "ready", value })
        if (stripCounts(value).busy) timer = setTimeout(() => { void read() }, POLL_MS)
      } catch (caught) {
        if (!stopped) setState(failure(caught))
      }
    }
    const onVisible = () => { if (!document.hidden && timer === undefined && !stopped) void read() }
    document.addEventListener("visibilitychange", onVisible)
    setState(keptProcessing(spaceId))
    void read()
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [client, spaceId, failure])
  return state
}

/**
 * The knowledge map. Not asked for at all where the deployment does not have it (`enabled` false). Otherwise read once
 * per Space, and again whenever the processing summary changes (so at most once per poll while something moves). Its
 * answer also decides the mode: 403 `api_key_required` is session mode.
 */
function useMap(client: KnowledgeApi, spaceId: string | undefined, changed: string, enabled: boolean | undefined): readonly [Load<KnowledgeMap>, () => void] {
  const failure = useLoadError()
  const keptMap = (id: string | undefined): Load<KnowledgeMap> => {
    const value = id === undefined ? undefined : keptRead<KnowledgeMap>(`knowledge-map:${id}`)
    return value === undefined ? { state: "loading" } : { state: "ready", value }
  }
  const [state, setState] = useState<Load<KnowledgeMap>>(() => keptMap(spaceId))
  const [generation, setGeneration] = useState(0)
  // Another Space: its kept map (or loading) at once, never the last Space's map under the new name.
  const [shownFor, setShownFor] = useState(spaceId)
  if (shownFor !== spaceId) {
    setShownFor(spaceId)
    setState(keptMap(spaceId))
  }
  const access = useRef<"unknown" | "session">("unknown")
  useEffect(() => { access.current = "unknown" }, [spaceId])
  useEffect(() => {
    if (spaceId === undefined || enabled === undefined) return
    if (!enabled) {
      setState({ state: "off" })
      return
    }
    // A session the map refused once is not asked again on every poll: only a new Space or a retry asks again.
    if (access.current === "session") return
    let stopped = false
    client.map(spaceId).then((value) => {
      if (stopped) return
      keptWrite(`knowledge-map:${spaceId}`, value)
      setState({ state: "ready", value })
    }, (caught: unknown) => {
      if (stopped) return
      const next = failure(caught)
      if (next.state === "session") access.current = "session"
      setState(next)
    })
    return () => { stopped = true }
  }, [client, spaceId, changed, generation, failure, enabled])
  return [state, useCallback(() => { access.current = "unknown"; setGeneration((value) => value + 1) }, [])]
}

type Paged<T> = {
  readonly items: readonly T[]
  readonly more: boolean
  readonly loading: boolean
  readonly error: string
  readonly loadMore: () => void
}

/** A list read page by page. `key` names the query: when it changes the list starts over. */
function usePaged<T>(load: ((cursor?: string) => Promise<{ readonly data: readonly T[]; readonly next_cursor?: string }>) | undefined, key: string): Paged<T> {
  const errorText = useErrorText()
  const [items, setItems] = useState<readonly T[]>([])
  const [cursor, setCursor] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const latest = useRef(load)
  latest.current = load
  const generation = useRef(0)
  const read = useCallback(async (from: string | undefined, reset: boolean) => {
    const run = latest.current
    if (run === undefined) return
    generation.current += 1
    const mine = generation.current
    setLoading(true)
    setError("")
    try {
      const page = await run(from)
      if (mine !== generation.current) return
      setItems((current) => (reset ? page.data : [...current, ...page.data]))
      setCursor(page.next_cursor)
    } catch (caught) {
      if (mine === generation.current) setError(errorText(caught))
    } finally {
      if (mine === generation.current) setLoading(false)
    }
  }, [errorText])
  useEffect(() => {
    setItems([])
    setCursor(undefined)
    void read(undefined, true)
  }, [key, read])
  return { items, more: cursor !== undefined, loading, error, loadMore: () => { void read(cursor, false) } }
}

// ---- small parts ----

/** A link inside the console: a real `href`, navigated without reloading. */
function ConsoleLink({ href, children, className }: { readonly href: string; readonly children: ReactNode; readonly className?: string | undefined }) {
  return (
    <a
      href={href} className={className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigateTo(href)
        scrollTo(0, 0)
      }}
    >
      {children}
    </a>
  )
}

function ListFoot({ paged, total, t }: { readonly paged: Paged<unknown>; readonly total: number | undefined; readonly t: Translate }) {
  const line = loadedLine(paged.items.length, total, paged.more)
  return (
    <div className="view-foot kn-foot" role="status" aria-live="polite">
      <span>{t(line.key, line.values)}</span>
      {paged.error !== "" && <span className="note-error">{paged.error}</span>}
      {paged.more && (
        <button type="button" className="button button-small button-quiet" disabled={paged.loading} aria-busy={paged.loading} onClick={paged.loadMore}>
          {t(paged.loading ? "common.loading" : "common.more")}
        </button>
      )}
    </div>
  )
}

// ---- strip ----

/** The thin processing strip: still processing, failed, facts still being extracted, each a link to where it is dealt with. */
export function KnowledgeStrip({ processing }: { readonly processing: SpaceProcessing }) {
  const { t, language } = useI18n()
  const counts = stripCounts(processing)
  return (
    <p className={counts.busy ? "kn-strip is-busy" : "kn-strip"} role="status" aria-live="polite">
      <span className="kn-strip-mark" aria-hidden="true" />
      <ConsoleLink href="/files">{t("kn.strip.processing", { n: exactText(counts.processing) })}</ConsoleLink>
      <span aria-hidden="true">·</span>
      <ConsoleLink href="/files?state=failed" className={counts.failed > 0 ? "kn-alert" : undefined}>{t("kn.strip.failed", { n: exactText(counts.failed) })}</ConsoleLink>
      <span aria-hidden="true">·</span>
      <a href="#kn-pipeline">{t("kn.strip.extracting", { n: exactText(counts.extracting) })}</a>
      <span className="kn-strip-time muted">{t("kn.asOf", { time: formatDateTime(processing.as_of, language) })}</span>
    </p>
  )
}

// ---- overview ----

function jump(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })
}

const PIPELINE_LABEL: Readonly<Record<PipelineRow, MessageKey>> = {
  queued: "kn.pipe.queued", extracting: "kn.pipe.extracting", indexing: "kn.pipe.indexing", enriching: "kn.pipe.enriching", ready: "kn.pipe.ready", failed: "kn.pipe.failed",
}

/** Where every source of the Space is now, one row per step, from the processing summary. The rows add up to the total. */
export function PipelineView({ processing }: { readonly processing: SpaceProcessing }) {
  const { t } = useI18n()
  const rows = pipelineRows(processing)
  const all = Math.max(1, processingTotal(processing))
  return (
    <div className="kn-pipeline-block" id="kn-pipeline">
      <h3 className="kn-subtitle">{t("kn.pipeline")}</h3>
      <div className="table-wrap">
        <table className="kn-pipeline">
          <caption className="visually-hidden">{t("kn.pipeline")}</caption>
          <thead><tr><th>{t("kn.pipeline.step")}</th><th className="kn-pipeline-bar-col">{t("kn.pipeline.share")}</th><th className="num">{t("kn.pipeline.sources")}</th></tr></thead>
          <tbody>
            {rows.map(({ row, count }) => (
              <tr key={row}>
                <td className="nowrap">{t(PIPELINE_LABEL[row])}</td>
                <td className="kn-pipeline-bar-col">
                  <span className="kn-bar" aria-hidden="true">
                    {count > 0 && <i className={row === "failed" ? "kn-bar-failed" : row === "ready" ? "kn-bar-done" : "kn-bar-pending"} style={{ flexGrow: count / all }} />}
                    <i className="kn-bar-rest" style={{ flexGrow: 1 - count / all }} />
                  </span>
                </td>
                <td className={row === "failed" && count > 0 ? "num small kn-alert" : "num small"}>{exactText(count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="kn-pipeline-facts small">
        <div><dt>{t("kn.pipe.memory")}</dt><dd>{exactText(processing.memory.pending)}</dd></div>
        <div><dt>{t("kn.pipe.fileFacts")}</dt><dd>{t(processing.memory.files === "distill" ? "kn.pipe.on" : "kn.pipe.off")}</dd></div>
      </dl>
    </div>
  )
}

function Stat({ label, value, target, extra, tone }: { readonly label: MessageKey; readonly value: string; readonly target?: string; readonly extra?: string | undefined; readonly tone?: string | undefined }) {
  const { t } = useI18n()
  return (
    <div className={tone}>
      <dt>{t(label)}</dt>
      <dd>
        {target === undefined ? <span className="kn-stat">{value}</span> : <button type="button" className="kn-stat" onClick={() => { jump(target) }}>{value}</button>}
        {extra !== undefined && <span className="kn-stat-extra small muted">{extra}</span>}
      </dd>
    </div>
  )
}

/** The overview with the map: sources, facts, tables, attention, extraction coverage, the kinds of sources. */
export function Overview({ map }: { readonly map: KnowledgeMap }) {
  const { t, language } = useI18n()
  const attention = attentionTotal(map)
  const { coverage } = map
  const share = extractedShare(coverage)
  const kinds = kindRows(map)
  return (
    <>
      <dl className="stats kn-stats">
        <Stat label="kn.stat.sources" value={mapCount(map, "sources.files", map.sources.files)} target="kn-attention" extra={t("kn.stat.independent", { n: countText(map.sources.independent) })} />
        <Stat label="kn.stat.facts" value={mapCount(map, "facts.count", map.facts.count)} target="kn-facts" />
        <Stat label="kn.stat.tables" value={mapCount(map, "tables.count", map.tables.count)} target="kn-tables" />
        <Stat label="kn.stat.attention" value={countText(attention)} target="kn-attention" tone={map.attention.failed > 0 ? "is-alert" : undefined} />
        {share !== undefined && <Stat label="kn.stat.extracted" value={countText(share.extracted)} target="kn-attention" extra={t("kn.stat.of", { n: countText(share.of) })} />}
      </dl>
      {kinds.length > 0 && (
        <p className="kn-kinds small">
          {kinds.map(({ kind, count }) => <span key={kind}>{lookup(language, `kn.kind.${kind}`, kind)} <b>{countText(count)}</b></span>)}
        </p>
      )}
      <p className="kn-watermark small">
        {map.as_of !== undefined && <span>{t("kn.watermark.asOf", { time: formatDateTime(map.as_of, language) })}</span>}
        {map.sources.last_written_at !== undefined && <span>{t("kn.watermark.latest", { time: formatDateTime(map.sources.last_written_at, language) })}</span>}
        {coverage.pending > 0 && (
          <span>{coverage.oldest_pending_at === undefined
            ? t("kn.watermark.pending", { n: countText(coverage.pending) })
            : t("kn.watermark.pendingSince", { n: countText(coverage.pending), time: formatDateTime(coverage.oldest_pending_at, language) })}
          </span>
        )}
        {coverage.paused_until !== undefined && <span className="kn-alert">{t("kn.empty.quota", { time: formatDateTime(coverage.paused_until, language) })}</span>}
        {coverage.extraction !== "on" && <span>{t("kn.empty.off")}</span>}
      </p>
    </>
  )
}

/** The overview without the map: the processing summary only. */
export function SessionOverview({ processing }: { readonly processing: SpaceProcessing | undefined }) {
  return (
    <>
      {processing !== undefined && (
        <dl className="stats kn-stats">
          <Stat label="kn.stat.sources" value={exactText(processingTotal(processing))} />
          <Stat label="kn.stat.searchable" value={exactText(processing.counts.searchable + processing.counts.ready)} />
          <Stat label="kn.stat.extracting" value={exactText(processing.memory.pending)} target="kn-pipeline" />
          <Stat label="kn.stat.failed" value={exactText(processing.counts.failed)} target="kn-attention" tone={processing.counts.failed > 0 ? "is-alert" : undefined} />
        </dl>
      )}
    </>
  )
}

// ---- facts ----

function DateLines({ dates }: { readonly dates: FactItem["dates"] }) {
  const { t, language } = useI18n()
  const lines = factDateLines(dates)
  if (lines.length === 0) return null
  return (
    <p className="kn-dates small muted">
      {lines.map((line) => (
        <span key={line.key}>
          {line.key === "stated" && t("kn.date.stated", { date: formatPlainDate(line.value, language) })}
          {line.key === "occurred" && t("kn.date.occurred", { date: formatPlainDate(line.value.slice(0, 10), language) })}
          {line.key === "written" && t("kn.date.written", { time: formatDateTime(line.value, language) })}
        </span>
      ))}
    </p>
  )
}

/** The last segment of a path, as the page names a file; undefined without a path. */
function fileName(path: string | undefined): string | undefined {
  if (path === undefined || path === "") return undefined
  return path.slice(path.lastIndexOf("/") + 1) || path
}

export function FactCard({ fact }: { readonly fact: FactItem }) {
  const { t, language } = useI18n()
  const chain = useChain()
  return (
    <li className="kn-fact">
      <div className="kn-fact-head">
        <span className="kn-tag">{kindLabel(fact.kind, language)}</span>
        {fact.status === "candidate" && <span className="kn-tag kn-tag-quiet">{t("kn.fact.candidate")}</span>}
        <span className="kn-fact-sources small muted">{t("kn.fact.sources", { n: countText(fact.sources.files), m: countText(fact.sources.independent) })}</span>
      </div>
      {/* The clamp clips its box, so it sits inside: the button itself can reach past it for a fingertip (shell/touch.css). */}
      <button type="button" className="kn-fact-text" onClick={() => { chain.open({ kind: "fact", memoryId: fact.memory_id, text: fact.text }) }}><span className="kn-fact-clamp">{fact.text}</span></button>
      {fact.quote !== undefined && <blockquote className="kn-quote">{truncateQuote(fact.quote)}</blockquote>}
      {fact.files !== undefined && fact.files.length > 0 && (
        <p className="small kn-fact-files">
          <span className="muted">{t("kn.fact.files")}</span>
          {fact.files.map((file) => <SourceLink key={file.entry_id} entryId={file.entry_id} label={fileName(file.path) ?? file.entry_id} />)}
        </p>
      )}
      <DateLines dates={fact.dates} />
    </li>
  )
}

const FACT_KINDS = ["decision", "fact", "commitment", "workflow", "preference", "profile", "summary", "event", "lesson"] as const

function Facts({ client, map, manages }: { readonly client: KnowledgeApi; readonly map: KnowledgeMap; readonly manages: boolean }) {
  const { t, language } = useI18n()
  const { spaceId } = useContext(ScopeContext)
  const [query, setQuery] = useState("")
  const [needle, setNeedle] = useState("")
  const [figures, setFigures] = useState(false)
  const [kind, setKind] = useState("")
  const [sort, setSort] = useState<"sources" | "recent">("sources")
  useEffect(() => {
    const timer = setTimeout(() => { setNeedle(query.trim()) }, 300)
    return () => { clearTimeout(timer) }
  }, [query])
  const paged = usePaged<FactItem>(
    (cursor) => client.facts(spaceId, { q: needle, figures, kind, sort, ...(cursor === undefined ? {} : { cursor }) }),
    `${spaceId}|${needle}|${String(figures)}|${kind}|${sort}`,
  )
  // The map counts every fact; a filtered list has no total of its own.
  const total = needle !== "" || kind !== "" || figures ? undefined : map.facts.count
  const state = spaceState(map)
  return (
    <>
      {state === "empty" && <EmptySources manages={manages} />}
      {state === "off" && <p className="empty">{t("kn.empty.off")}</p>}
      {state === "extracting" && <p className="empty" role="status">{t("kn.empty.extracting", { n: countText(map.sources.files) })}</p>}
      {(state === "ready" || state === "quota") && (
        <>
          {state === "quota" && map.coverage.paused_until !== undefined && <p className="note note-warning small">{t("kn.empty.quota", { time: formatDateTime(map.coverage.paused_until, language) })}</p>}
          <div className="toolbar kn-toolbar">
            <input type="search" className="search" value={query} placeholder={t("kn.facts.filter")} aria-label={t("kn.facts.filter")} onChange={(event) => { setQuery(event.target.value) }} />
            <div className="segments" role="radiogroup" aria-label={t("kn.facts.show")}>
              <button type="button" role="radio" aria-checked={!figures} onClick={() => { setFigures(false) }}>{t("kn.facts.all")}</button>
              <button type="button" role="radio" aria-checked={figures} onClick={() => { setFigures(true) }}>{t("kn.facts.figures")}</button>
            </div>
            <label className="kn-select">
              <span className="visually-hidden">{t("kn.facts.kind")}</span>
              <select value={kind} onChange={(event) => { setKind(event.target.value) }}>
                <option value="">{t("kn.facts.anyKind")}</option>
                {FACT_KINDS.map((item) => <option key={item} value={item}>{kindLabel(item, language)}</option>)}
              </select>
            </label>
            <div className="segments toolbar-end" role="radiogroup" aria-label={t("sort.label")}>
              <button type="button" role="radio" aria-checked={sort === "sources"} onClick={() => { setSort("sources") }}>{t("kn.sort.sources")}</button>
              <button type="button" role="radio" aria-checked={sort === "recent"} onClick={() => { setSort("recent") }}>{t("kn.sort.recent")}</button>
            </div>
          </div>
          {paged.items.length === 0 && !paged.loading && paged.error === "" && <p className="muted board-empty">{total === undefined ? t("common.noMatch") : t("kn.empty.noFacts")}</p>}
          {paged.loading && paged.items.length === 0 && <p className="muted board-empty" role="status">{t("common.loading")}</p>}
          {paged.items.length > 0 && <ol className="kn-facts">{paged.items.map((fact) => <FactCard key={fact.id} fact={fact} />)}</ol>}
          <ListFoot paged={paged} total={total} t={t} />
        </>
      )}
    </>
  )
}

function EmptySources({ message = "kn.empty.sources", manages }: { readonly message?: MessageKey; readonly manages: boolean }) {
  const { t } = useI18n()
  return <GetStartedEmpty lead={t(message)} manages={manages} />
}

// ---- tables ----

/**
 * The aggregate of a table, as a request: the console does not run aggregates, so the
 * form builds the request and copies it, with the REST and the MCP form. Column types come from the table item.
 */
export function AggregateBuilder({ client, table }: { readonly client: KnowledgeApi; readonly table: TableItem }) {
  const { t, language } = useI18n()
  const { baseUrl, spaceId } = useContext(ScopeContext)
  const [detail, setDetail] = useState<TableDetail | undefined>(undefined)
  const [op, setOp] = useState<AggregateOp>("count")
  const [column, setColumn] = useState(table.column_names[0] ?? "")
  const [filterColumn, setFilterColumn] = useState("")
  const [filterValue, setFilterValue] = useState("")
  useEffect(() => {
    let stopped = false
    client.table(table.id).then((found) => {
      if (stopped) return
      setDetail(found)
      const initial = defaultAggregate(table, found.column_types, sheetIndexOf(table.id))
      setOp(initial.op)
      if (initial.column !== undefined) setColumn(initial.column)
    }, () => undefined)
    return () => { stopped = true }
  }, [client, table])
  const types = new Map((detail?.column_types ?? []).map((type) => [type.name, type.type]))
  const request: AggregateRequest = {
    version_id: table.version_id, sheet: table.sheet ?? sheetIndexOf(table.id), op,
    ...(op === "count" ? {} : { column }),
    ...(filterColumn === "" || filterValue.trim() === "" ? {} : { filter: [{ column: filterColumn, equals: filterValue.split(",").map((value) => value.trim()).filter((value) => value !== "") }] }),
  }
  return (
    <form className="kn-aggregate" onSubmit={(event) => { event.preventDefault() }}>
      <label><span className="small muted">{t("kn.agg.op")}</span>
        <select value={op} onChange={(event) => { setOp(event.target.value as AggregateOp) }}>
          {AGGREGATE_OPS.map((item) => <option key={item} value={item}>{t(`kn.agg.${item}`)}</option>)}
        </select>
      </label>
      <label><span className="small muted">{t("kn.agg.column")}</span>
        <select value={column} disabled={op === "count"} onChange={(event) => { setColumn(event.target.value) }}>
          {table.column_names.map((name) => <option key={name} value={name}>{types.get(name) === undefined ? name : `${name} (${lookup(language, `kn.type.${types.get(name) ?? ""}`, types.get(name) ?? "")})`}</option>)}
        </select>
      </label>
      <label><span className="small muted">{t("kn.agg.where")}</span>
        <select value={filterColumn} onChange={(event) => { setFilterColumn(event.target.value) }}>
          <option value="">{t("kn.agg.noFilter")}</option>
          {table.column_names.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      <label><span className="small muted">{t("kn.agg.equals")}</span>
        <input value={filterValue} disabled={filterColumn === ""} placeholder={t("kn.agg.values")} onChange={(event) => { setFilterValue(event.target.value) }} />
      </label>
      <div className="row kn-aggregate-actions">
        <button type="button" className="button button-small button-primary" disabled={!SESSION_TABLE_AGGREGATE} aria-describedby="kn-agg-note">{t("kn.agg.run")}</button>
        <CopyButton value={aggregateRequestText(baseUrl, spaceId, table.entry_id, request)} label={t("kn.copyRequest")} />
      </div>
      {!SESSION_TABLE_AGGREGATE && <p id="kn-agg-note" className="small muted">{t("kn.agg.keyOnly")}</p>}
    </form>
  )
}

export function TableRow({ table, open, onToggle, children }: {
  readonly table: TableItem
  readonly open: boolean
  readonly onToggle: () => void
  readonly children?: ReactNode
}) {
  const { t, language } = useI18n()
  const { shown, more } = columnsShown(table.column_names)
  const name = table.path ?? table.entry_id
  return (
    <>
      <tr>
        <td className="kn-table-name">
          <SourceLink entryId={table.entry_id} label={name} />
          {table.sheet !== undefined && <span className="small muted kn-sheet">{table.sheet}</span>}
        </td>
        <td className="num small nowrap">{t("kn.tables.size", { rows: table.rows.toLocaleString("en-US"), columns: table.columns.toLocaleString("en-US") })}</td>
        <td><div className="kn-columns">
          {!table.header_detected && <span className="kn-tag kn-tag-warn">{t("kn.tables.noHeader")}</span>}
          {shown.map((column, index) => <span key={`${column}-${String(index)}`} className="kn-column">{column}</span>)}
          {more > 0 && <span className="small muted">{t("kn.tables.more", { n: more })}</span>}
        </div></td>
        <td className="small muted nowrap col-time">{table.written_at === undefined ? "" : formatDateTime(table.written_at, language)}</td>
        <td className="kn-table-action">
          <button type="button" className="button button-small button-quiet" aria-expanded={open} onClick={onToggle}>{t("kn.tables.aggregate")}</button>
        </td>
      </tr>
      {open && <tr className="kn-table-expand"><td colSpan={5}>{children}</td></tr>}
    </>
  )
}

function Tables({ client, map }: { readonly client: KnowledgeApi; readonly map: KnowledgeMap }) {
  const { t } = useI18n()
  const { spaceId } = useContext(ScopeContext)
  const [open, setOpen] = useState<string | undefined>(undefined)
  const paged = usePaged<TableItem>((cursor) => client.tables(spaceId, cursor === undefined ? {} : { cursor }), spaceId)
  if (map.tables.count === 0 && paged.items.length === 0) return <p className="empty">{t("kn.empty.tables")}</p>
  return (
    <>
      <div className="table-wrap">
        <table className="kn-tables">
          <thead><tr><th>{t("kn.tables.table")}</th><th className="num">{t("kn.tables.shape")}</th><th>{t("kn.tables.columns")}</th><th className="col-time">{t("kn.tables.written")}</th><th><span className="visually-hidden">{t("common.actions")}</span></th></tr></thead>
          <tbody>
            {paged.items.map((table) => (
              <TableRow key={table.id} table={table} open={open === table.id} onToggle={() => { setOpen(open === table.id ? undefined : table.id) }}>
                <AggregateBuilder client={client} table={table} />
              </TableRow>
            ))}
          </tbody>
        </table>
      </div>
      <ListFoot paged={paged} total={map.tables.count} t={t} />
    </>
  )
}

// ---- needs attention ----

const ATTENTION_LABEL: Readonly<Record<AttentionKind, MessageKey>> = {
  failed: "kn.att.failed", duplicate: "kn.att.duplicate", superseded: "kn.att.superseded", not_extracted: "kn.att.notExtracted",
}

export function AttentionRow({ item }: { readonly item: AttentionItem }) {
  const { t } = useI18n()
  const others = (item.related ?? []).map((other, index) => (
    <span key={other.entry_id}>{index > 0 && ", "}<SourceLink entryId={other.entry_id} label={other.path ?? other.entry_id} /></span>
  ))
  let reason: ReactNode = null
  if (item.kind === "failed") reason = t("kn.att.failedReason")
  if (item.kind === "duplicate") reason = <>{t("kn.att.sameAs")} {others}</>
  if (item.kind === "superseded") reason = others.length > 0 ? <>{t("kn.att.replacedBy")} {others}</> : t("kn.att.replacedHidden")
  if (item.kind === "not_extracted") {
    reason = item.extraction === "failed" ? t("kn.att.extractFailed") : item.extraction === "skipped" ? t("kn.att.skipped") : t("kn.att.queued")
  }
  const filesHref = item.kind === "failed" ? "/files?state=failed" : "/files"
  return (
    <li className="kn-att">
      <div className="kn-att-main">
        <SourceLink entryId={item.entry_id} label={item.path ?? item.entry_id} />
        <p className={item.kind === "failed" ? "small kn-alert" : "small muted"}>{reason}</p>
      </div>
      <div className="kn-att-actions">
        <ConsoleLink href={filesHref} className="button button-small button-quiet">{t("kn.att.openFiles")}</ConsoleLink>
      </div>
    </li>
  )
}

/** A failed source as a console session reads it (`GET /v2/entries?state=failed`): name, reason and code, when. */
export function FailedRow({ source }: { readonly source: FailedSource }) {
  const { t, language } = useI18n()
  const error = source.knowledge.error
  const name = source.file?.path ?? source.url ?? source.title
  return (
    <li className="kn-att">
      <div className="kn-att-main">
        <span className="kn-source is-static" title={name}>{name}</span>
        <p className="small kn-alert">{error === undefined ? t("kn.att.failedReason") : `${lookup(language, `failure.${error.code}`, error.message)} (${error.code})`}</p>
      </div>
      <div className="kn-att-actions">
        <span className="small muted nowrap">{formatDateTime(source.file?.modified_at ?? source.updated_at, language)}</span>
        <ConsoleLink href="/files?state=failed" className="button button-small button-quiet">{t("kn.att.openFiles")}</ConsoleLink>
      </div>
    </li>
  )
}

function AttentionTabs({ kind, counts, disabled, onPick }: {
  readonly kind: AttentionKind
  readonly counts: Readonly<Partial<Record<AttentionKind, string>>>
  readonly disabled: ReadonlySet<AttentionKind>
  readonly onPick: (kind: AttentionKind) => void
}) {
  const { t } = useI18n()
  return (
    <div className="segments kn-att-tabs" role="tablist" aria-label={t("kn.attention")}>
      {ATTENTION_KINDS.map((item) => (
        <button
          key={item} type="button" role="tab" id={`kn-tab-${item}`} aria-controls="kn-att-panel" aria-selected={kind === item}
          disabled={disabled.has(item)} title={disabled.has(item) ? t("kn.locked.tab") : undefined}
          onClick={() => { onPick(item) }}
        >
          {t(ATTENTION_LABEL[item])}{counts[item] !== undefined && <span className="segments-count">{counts[item]}</span>}
        </button>
      ))}
    </div>
  )
}

function Attention({ client, map }: { readonly client: KnowledgeApi; readonly map: KnowledgeMap }) {
  const { t } = useI18n()
  const { spaceId } = useContext(ScopeContext)
  const first = ATTENTION_KINDS.find((kind) => attentionCount(map, kind) > 0) ?? "failed"
  const [kind, setKind] = useState<AttentionKind>(first)
  const paged = usePaged<AttentionItem>((cursor) => client.attention(spaceId, kind, cursor === undefined ? {} : { cursor }), `${spaceId}|${kind}`)
  if (attentionTotal(map) === 0) return <p className="empty">{t("kn.empty.attention")}</p>
  const counts = Object.fromEntries(ATTENTION_KINDS.map((item) => [item, countText(attentionCount(map, item))]))
  // `duplicate` counts groups, the list lists documents: no "n of total" for it.
  const total = kind === "duplicate" ? undefined : attentionCount(map, kind)
  return (
    <>
      <AttentionTabs kind={kind} counts={counts} disabled={new Set()} onPick={setKind} />
      <div id="kn-att-panel" role="tabpanel" aria-labelledby={`kn-tab-${kind}`}>
        {paged.items.length === 0 && !paged.loading && paged.error === "" && <p className="muted board-empty">{t("kn.empty.attentionKind")}</p>}
        {paged.items.length > 0 && <ul className="kn-att-list">{paged.items.map((item) => <AttentionRow key={item.id} item={item} />)}</ul>}
        <ListFoot paged={paged} total={total} t={t} />
      </div>
    </>
  )
}

/** Needs attention without the map: failed sources only, which a session reads (`GET /v2/entries?state=failed`). */
function FailedSources({ client, processing }: { readonly client: KnowledgeApi; readonly processing: SpaceProcessing | undefined }) {
  const { t } = useI18n()
  const { spaceId } = useContext(ScopeContext)
  const paged = usePaged<FailedSource>((cursor) => client.failed(spaceId, cursor), spaceId)
  return (
    <div id="kn-att-panel">
      {paged.items.length === 0 && !paged.loading && paged.error === "" && <p className="muted board-empty">{t("kn.empty.failed")}</p>}
      {paged.items.length > 0 && <ul className="kn-att-list">{paged.items.map((source) => <FailedRow key={source.id} source={source} />)}</ul>}
      <ListFoot paged={paged} total={processing?.counts.failed} t={t} />
    </div>
  )
}

// ---- topics ----

/**
 * Topics (`knowledge_topics`): the groupings of sources the service computed. A name the service generated is marked
 * as such: it is not a statement of any source. Only the topics in the map are listed (up to 30).
 */
export function TopicsView({ topics, swatch, selected, onSelect }: {
  readonly topics: NonNullable<KnowledgeMap["topics"]>
  /** What leads a topic's name: the small blob of the topic map. */
  readonly swatch?: ((topic: KnowledgeTopic) => ReactNode) | undefined
  /** With `onSelect`, a name that has facts to show is a button that selects its topic; `selected` is pressed. */
  readonly selected?: string | undefined
  readonly onSelect?: ((id: string | undefined) => void) | undefined
}) {
  const { t } = useI18n()
  if (topics.items.length === 0) return <p className="empty">{t("kn.topics.empty")}</p>
  return (
    <>
      <ul className="kn-topics">
        {topics.items.map((topic: KnowledgeTopic) => (
          <li key={topic.id} className="kn-topic">
            <p className="kn-topic-name">
              {swatch?.(topic)}
              {onSelect !== undefined && topic.facts !== undefined
                ? (
                  <button
                    type="button" className="kn-topic-pick" aria-pressed={selected === topic.id} aria-label={t("kn.topics.select", { name: topic.label })}
                    onClick={() => { onSelect(selected === topic.id ? undefined : topic.id) }}
                  >
                    {topic.label}
                  </button>
                )
                : <span>{topic.label}</span>}
              {topic.label_source !== "owner" && <span className="kn-tag kn-tag-quiet">{t("kn.topics.generated")}</span>}
            </p>
            {topic.description !== undefined && <p className="small muted kn-topic-text">{topic.description}</p>}
            <p className="small muted kn-topic-counts">
              {topic.facts === undefined
                ? t("kn.topics.counts", { files: countText(topic.files), sources: countText(topic.sources) })
                : t("kn.topics.countsFacts", { facts: countText(topic.facts), files: countText(topic.files) })}
            </p>
          </li>
        ))}
      </ul>
      {topics.count > topics.items.length && <p className="small muted">{t("kn.topics.more", { shown: countText(topics.items.length), n: countText(topics.count) })}</p>}
    </>
  )
}

/**
 * The facts of one topic (`GET …/knowledge/items?type=fact&topic=`), in the page's own fact list: statement, short
 * quote, source files. Only what this account can read is listed; the total is the topic's own fact count.
 */
export function TopicFacts({ client, topic }: { readonly client: KnowledgeApi; readonly topic: KnowledgeTopic }) {
  const { t } = useI18n()
  const { spaceId } = useContext(ScopeContext)
  const paged = usePaged<FactItem>(
    (cursor) => client.facts(spaceId, { topic: topic.id, ...(cursor === undefined ? {} : { cursor }) }),
    `${spaceId}|topic|${topic.id}`,
  )
  return (
    <div className="kn-topic-facts">
      <p className="kn-topic-facts-title">{t("kn.topics.factsTitle")}</p>
      {paged.items.length === 0 && !paged.loading && paged.error === "" && <p className="muted board-empty">{t("kn.topics.noFacts")}</p>}
      {paged.loading && paged.items.length === 0 && <p className="muted board-empty" role="status">{t("common.loading")}</p>}
      {paged.items.length > 0 && <ol className="kn-facts">{paged.items.map((fact) => <FactCard key={fact.id} fact={fact} />)}</ol>}
      <ListFoot paged={paged} total={topic.facts} t={t} />
    </div>
  )
}

// ---- sections ----

function Section({ id, title, count, children }: { readonly id: string; readonly title: string; readonly count?: string | undefined; readonly children: ReactNode }) {
  return (
    <section className="kn-section" id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="section-title">{title}{count !== undefined && <span className="kn-count">{count}</span>}</h2>
      {children}
    </section>
  )
}

/** Everything below the strip, given what was read. Rendered on its own in the tests. */
export function KnowledgeBody({ client, map, processing, topics = false, manages = true }: {
  /** A Member cannot connect a tool or add content: the empty state tells them whom to ask. */
  readonly manages?: boolean
  readonly client: KnowledgeApi
  /** `undefined` where the map is not read: in session mode, and where the deployment has no knowledge map. */
  readonly map: KnowledgeMap | undefined
  readonly processing: SpaceProcessing | undefined
  /** Whether the deployment has `knowledge_topics`: without it there is no Topics section. */
  readonly topics?: boolean
}) {
  const { t } = useI18n()
  const { access } = useContext(ScopeContext)
  const hasSources = map === undefined ? processing === undefined || processingTotal(processing) > 0 : map.sources.files > 0
  const mapTopics = map !== undefined && topics && hasSources ? map.topics : undefined
  // With topics, the topic map leads the page; with none yet, the section keeps its place under the overview.
  const topicsSection = mapTopics !== undefined && (
    <Section id="kn-topics" title={t("kn.topics")} count={countText(mapTopics.count)}>
      {mapTopics.items.length === 0
        ? <TopicsView topics={mapTopics} />
        : (
          <TopicCloudSection
            topics={mapTopics.items}
            more={mapTopics.count > mapTopics.items.length ? t("kn.topics.more", { shown: countText(mapTopics.items.length), n: countText(mapTopics.count) }) : undefined}
            list={({ only, swatch, selected, onSelect }) => (
              <TopicsView topics={only === undefined ? mapTopics : { count: 1, items: [only] }} swatch={swatch} selected={selected} onSelect={onSelect} />
            )}
            facts={(topic) => <TopicFacts key={topic.id} client={client} topic={topic} />}
          />
        )}
    </Section>
  )
  const topicsFirst = mapTopics !== undefined && mapTopics.items.length > 0
  return (
    <>
      {topicsFirst && topicsSection}
      <Section id="kn-overview" title={t("kn.overview")}>
        {map === undefined ? <SessionOverview processing={processing} /> : <Overview map={map} />}
        {access === "session" && <p className="small muted kn-session-note">{t("kn.sessionNote")}</p>}
        {/* A self-hosted engine has the layer off by default: name the setting, where its operator would look for it. */}
        {access === "off" && edition.name === "local" && (
          <p className="note kn-off-note">
            <Rich text={t("kn.off.local")} />{" "}
            <a href={repoDocUrl("configuration.md#optional-layers")} target="_blank" rel="noreferrer">{t("kn.off.local.link")}</a>
          </p>
        )}
        {processing !== undefined && processingTotal(processing) > 0 && <PipelineView processing={processing} />}
        {map === undefined && !hasSources && <EmptySources message="kn.empty.sourcesOnly" manages={manages} />}
      </Section>
      {!topicsFirst && topicsSection}
      {map !== undefined && (
        <Section id="kn-facts" title={t("kn.facts")} count={mapCount(map, "facts.count", map.facts.count)}>
          <Facts client={client} map={map} manages={manages} />
        </Section>
      )}
      {map !== undefined && hasSources && (
        <Section id="kn-tables" title={t("kn.tables")} count={mapCount(map, "tables.count", map.tables.count)}>
          <Tables client={client} map={map} />
        </Section>
      )}
      {hasSources && (
        <Section id="kn-attention" title={t("kn.attention")} count={map === undefined ? undefined : countText(attentionTotal(map))}>
          {map === undefined ? <FailedSources client={client} processing={processing} /> : <Attention client={client} map={map} />}
        </Section>
      )}
    </>
  )
}

// ---- the page ----

export function Knowledge({ api, session }: { readonly api: Api; readonly session?: Session | undefined }) {
  const manages = session === undefined || managesTeam(session)
  const { t } = useI18n()
  const client = useMemo(() => knowledgeApi(api), [api])
  const features = useFeatures(api)
  const shared = useSpaces(api)
  const spaces = shared.spaces ?? []
  const spaceId = shared.current?.id
  const processingState = useProcessing(client, spaceId)
  const processing = processingState.state === "ready" ? processingState.value : undefined
  // The map is read again when the processing numbers change, not on every poll.
  const changed = processing === undefined ? "" : JSON.stringify([processing.counts, processing.memory.pending])
  const [mapState, reload] = useMap(client, spaceId, changed, features === undefined ? undefined : features.has(KNOWLEDGE_MAP_FEATURE))
  const map = mapState.state === "ready" ? mapState.value : undefined
  const access: KnowledgeAccess = mapState.state === "ready" ? "key" : mapState.state === "off" ? "off" : "session"
  const scope = useMemo(() => ({ access, baseUrl: api.baseUrl, spaceId: spaceId ?? "" }), [access, api.baseUrl, spaceId])
  const entities = useEntities(client, spaceId, mapState.state === "ready")
  // Everything under the title is drawn together: the processing strip
  // used to land above the placeholder and push it down, and the entity list to appear and then take itself away.
  const settled = mapState.state !== "loading" && processingState.state !== "loading" && entities.state !== "loading"
  return (
    <WithScope scope={scope}>
      <PageHeader
        title={t("knowledge.title")}
        subtitle={t("knowledge.purpose")}
        action={spaces.length > 1 ? <SpacePicker spaces={spaces} current={shared.current} onChange={setCurrentSpace} /> : undefined}
      />
      <SpaceNotice api={api} shared={shared} />
      {spaceId === undefined && shared.spaces === undefined && shared.error === undefined && <p className="muted" role="status">{t("common.loading")}</p>}
      {spaceId !== undefined && (
        <div className="kn-page">
          {settled && processing !== undefined && processingTotal(processing) > 0 && <KnowledgeStrip processing={processing} />}
          {!settled && (features?.has(KNOWLEDGE_TOPICS_FEATURE) === true ? <TopicCloudSkeleton /> : <p className="muted" role="status">{t("common.loading")}</p>)}
          {mapState.state === "failed" && (
            <div className="row">
              <ErrorNote>{mapState.error}</ErrorNote>
              <button type="button" className="button button-small button-quiet" onClick={reload}>{t("common.retry")}</button>
            </div>
          )}
          {processingState.state === "failed" && <ErrorNote>{processingState.error}</ErrorNote>}
          {/* The fact/source/relation graph (`src/layers/`), first under the processing strip. */}
          {settled && map !== undefined && map.facts.count > 0 && <KnowledgeRelations client={client} spaceId={spaceId} linking={features?.has(MEMORY_LINKING_FEATURE) === true} />}
          {settled && map !== undefined && <KnowledgeEntities client={client} spaceId={spaceId} read={entities} />}
          {settled && (mapState.state === "ready" || mapState.state === "session" || mapState.state === "off") && (
            <KnowledgeBody client={client} map={map} processing={processing} manages={manages} topics={features?.has(KNOWLEDGE_TOPICS_FEATURE) === true} />
          )}
        </div>
      )}
    </WithScope>
  )
}
