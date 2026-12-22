/**
 * The Knowledge page, the second link of the chain: what the service
 * extracted from a Space's files. From top to bottom: a thin processing strip, the summary with the processing
 * pipeline, topics, facts (cards, or the graph of facts and relations), entities, tables, and what needs attention. A
 * Space without sources shows one empty state and nothing else. What an agent receives for a question is on the
 * Context page.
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
import { addsContent } from "../edition/types.ts"
import { ApiError, managesTeam, type Api, type Session } from "../api.ts"
import { kindLabel } from "../board.tsx"
import { localeOf, lookup, useI18n, type MessageKey, type Translate } from "../i18n.ts"
import {
  AGGREGATE_OPS, ATTENTION_KINDS, KNOWLEDGE_MAP_FEATURE, KNOWLEDGE_TOPICS_FEATURE, MEMORY_LINKING_FEATURE, SESSION_TABLE_AGGREGATE,
  aggregateRequestText, isKeyOnly, knowledgeApi,
  type AggregateOp, type AggregateRequest, type AttentionItem, type AttentionKind,
  type FactItem, type FailedSource, type KnowledgeAccess, type KnowledgeApi, type KnowledgeMap, type KnowledgeTopic,
  type SpaceProcessing, type TableDetail, type TableItem,
} from "../knowledge-api.ts"
import {
  attentionCount, attentionTotal, columnsShown, countText, exactText, defaultAggregate, extractedShare, extractionGaps, factDateLines, formatPlainDate,
  kindRows, loadedLine, mapCount, neutralKeyword, pipelineRows, processingTotal, sheetIndexOf, spaceState,
  stripCounts, topicsForPage, truncateQuote,
} from "../knowledge-model.ts"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { navigateTo } from "../nav.ts"
import { GetStartedEmpty } from "../modules/kit/GetStartedEmpty.tsx"
import { canReprocess, failureReasonText, FILE_STATE_LABEL, processingSummaryText } from "../processing.ts"
import { CopyButton, ErrorNote, ErrorState, formatDateTime, formatTimestamp, PageHeader, repoDocUrl, Rich, Skeleton, StateBlock, Time, useErrorText, useOverflowMark } from "../ui.tsx"
import { useFeatures } from "../features.ts"
import { keptRead, keptWrite } from "../kept.ts"
import { SpaceMeta } from "../picker.tsx"
import { loadSpaces, setCurrentSpace, useSpaces } from "../space-store.ts"
import { TopicCloudSection, TopicCloudSkeleton } from "../knowledge-cloud.tsx"
import { KnowledgeEntities, useEntities } from "../layers/KnowledgeEntities.tsx"
import { KnowledgeRelations } from "../layers/KnowledgeRelations.tsx"
import { KnowledgeScopeContext, type KnowledgeScope } from "./knowledge-scope.ts"
import { useChain } from "./SourceChain.tsx"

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
  const { language } = useI18n()
  // Under an empty state there is nothing to total: no "0 shown".
  if (paged.items.length === 0 && !paged.more && paged.error === "") return null
  const line = loadedLine(paged.items.length, total, paged.more, language)
  return (
    <div className="view-foot kn-foot" role="status" aria-live="polite">
      <span>{t(line.key, line.values)}</span>
      {paged.error !== "" && <span className="note-error">{paged.error}</span>}
      {paged.more && (
        // The label stays while the next page is read; the button is busy and disabled meanwhile.
        <button type="button" className="button button-small button-quiet" disabled={paged.loading} aria-busy={paged.loading} onClick={paged.loadMore}>
          {t("common.more")}
        </button>
      )}
    </div>
  )
}

// ---- strip ----

function jump(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })
}

/** The event that selects a tab of Needs attention from elsewhere on the page (the strip, the Extracted figure). */
const ATTENTION_EVENT = "kn:attention-tab"

/** Scrolls to Needs attention, with the tab of `kind` selected when given. */
function jumpToAttention(kind?: AttentionKind) {
  if (kind !== undefined) window.dispatchEvent(new CustomEvent<AttentionKind>(ATTENTION_EVENT, { detail: kind }))
  jump("kn-attention")
}

/** A link within the page that runs `onActivate` instead of only moving the address to its fragment. */
function JumpLink({ href, className, onActivate, children }: { readonly href: string; readonly className?: string | undefined; readonly onActivate: () => void; readonly children: ReactNode }) {
  return (
    <a href={href} className={className} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); onActivate() }}>
      {children}
    </a>
  )
}

/**
 * The thin processing strip: processing (queued, parsing or searchable), failed, awaiting fact extraction, each a link
 * to where it is dealt with on this page and showing that place's number (`stripCounts`): with the map, Failed is the
 * Needs attention tab it opens and awaiting extraction the Summary line's; without it, awaiting extraction is left to
 * the Summary's own stat.
 */
export function KnowledgeStrip({ processing, map }: { readonly processing: SpaceProcessing; readonly map?: KnowledgeMap | undefined }) {
  const { t, language } = useI18n()
  const counts = stripCounts(processing, map)
  const failedCount = counts.failed
  return (
    <p className={counts.busy ? "kn-strip is-busy" : "kn-strip"} role="status" aria-live="polite">
      <span className="kn-strip-mark" aria-hidden="true" />
      <JumpLink href="#kn-pipeline" onActivate={() => { jump("kn-pipeline") }}>{t("kn.strip.processing", { n: exactText(counts.processing, language) })}</JumpLink>
      <span aria-hidden="true">·</span>
      <JumpLink href="#kn-attention" className={failedCount > 0 ? "kn-alert" : undefined} onActivate={() => { jumpToAttention(map === undefined ? undefined : "failed") }}>{t("kn.strip.failed", { n: exactText(failedCount, language) })}</JumpLink>
      {counts.extracting !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          <JumpLink href="#kn-overview" onActivate={() => { jump("kn-overview") }}>{t("kn.strip.extracting", { n: exactText(counts.extracting, language) })}</JumpLink>
        </>
      )}
      <span className="kn-strip-time muted">{t("kn.asOf")} <Time value={processing.as_of} /></span>
    </p>
  )
}

// ---- summary ----

/**
 * Where every source of the Space is now, one row per processing state, from the processing summary. The
 * line above the rows states their own total: the processing summary counts every entry (links and conversations
 * too), the map's Sources only files.
 */
export function PipelineView({ processing }: { readonly processing: SpaceProcessing }) {
  const { t, language } = useI18n()
  const rows = pipelineRows(processing)
  const all = Math.max(1, processingTotal(processing))
  const summary = processingSummaryText(processing.counts, language, { noun: "sources" })
  const scroll = useOverflowMark()
  return (
    <div className="kn-pipeline-block" id="kn-pipeline">
      <h3 className="section-title is-sub">{t("kn.pipeline")}</h3>
      <p className="small kn-pipeline-summary">
        {summary.lead}
        {summary.segments.map((segment, index) => (
          <span key={segment.state}>{index > 0 && " · "}<span className={segment.state === "failed" ? "kn-alert" : undefined}>{segment.text}</span></span>
        ))}
      </p>
      <div ref={scroll} className="table-wrap table-scroll">
        <table className="kn-pipeline">
          <caption className="visually-hidden">{t("kn.pipeline")}</caption>
          <thead><tr><th>{t("kn.pipeline.step")}</th><th className="kn-pipeline-bar-col">{t("kn.pipeline.share")}</th><th className="num">{t("kn.pipeline.sources")}</th></tr></thead>
          <tbody>
            {rows.map(({ row, count }) => (
              <tr key={row}>
                <td className="nowrap">{t(FILE_STATE_LABEL[row])}</td>
                <td className="kn-pipeline-bar-col">
                  <span className="kn-bar" aria-hidden="true">
                    {count > 0 && <i className={row === "failed" ? "kn-bar-failed" : row === "ready" ? "kn-bar-done" : "kn-bar-pending"} style={{ flexGrow: count / all }} />}
                    <i className="kn-bar-rest" style={{ flexGrow: 1 - count / all }} />
                  </span>
                </td>
                <td className={row === "failed" && count > 0 ? "num small kn-alert" : "num small"}>{exactText(count, language)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Awaiting extraction is not repeated here: the strip or the Summary states it once. */}
      <dl className="kn-pipeline-facts small">
        <div><dt>{t("kn.pipe.fileFacts")}</dt><dd>{t(processing.memory.files === "distill" ? "kn.pipe.on" : "kn.pipe.off")}</dd></div>
      </dl>
    </div>
  )
}

/** One figure of the summary: a link to its page, a jump within this page, or plain. */
function Stat({ label, value, href, onActivate, extra, extraTitle, tone }: {
  readonly label: MessageKey
  readonly value: string
  readonly href?: string
  readonly onActivate?: () => void
  readonly extra?: string | undefined
  readonly extraTitle?: string | undefined
  readonly tone?: string | undefined
}) {
  const { t } = useI18n()
  return (
    <div className={tone}>
      <dt>{t(label)}</dt>
      <dd>
        {href !== undefined
          ? <ConsoleLink href={href} className="kn-stat">{value}</ConsoleLink>
          : onActivate === undefined ? <span className="kn-stat">{value}</span> : <button type="button" className="kn-stat" onClick={onActivate}>{value}</button>}
        {extra !== undefined && <span className="kn-stat-extra small muted" title={extraTitle}>{extra}</span>}
      </dd>
    </div>
  )
}

/**
 * The summary with the map: sources, facts, tables, attention, extraction coverage, the kinds of sources. `stripTime`
 * is the moment the strip above states: the map's own moment is written only when it differs.
 */
export function Overview({ map, stripTime }: { readonly map: KnowledgeMap; readonly stripTime?: string | undefined }) {
  const { t, language } = useI18n()
  const attention = attentionTotal(map)
  const { coverage } = map
  const share = extractedShare(coverage)
  const kinds = kindRows(map)
  const gaps = extractionGaps(coverage)
  const asOf = map.as_of !== undefined && (stripTime === undefined || formatDateTime(map.as_of, language) !== formatDateTime(stripTime, language)) ? map.as_of : undefined
  return (
    <>
      <dl className="stats kn-stats">
        <Stat
          label="kn.stat.sources" value={mapCount(map, "sources.files", map.sources.files, language)} href="/files"
          extra={t("kn.stat.independent", { n: mapCount(map, "sources.independent", map.sources.independent, language) })} extraTitle={t("kn.stat.distinctTitle")}
        />
        <Stat label="kn.stat.facts" value={mapCount(map, "facts.count", map.facts.count, language)} onActivate={() => { jump("kn-facts") }} />
        <Stat label="kn.stat.tables" value={mapCount(map, "tables.count", map.tables.count, language)} onActivate={() => { jump("kn-tables") }} />
        <Stat label="kn.stat.attention" value={countText(attention, language)} onActivate={() => { jumpToAttention() }} tone={map.attention.failed > 0 ? "is-alert" : undefined} />
        {share !== undefined && <Stat label="kn.stat.extracted" value={countText(share.extracted, language)} onActivate={() => { jumpToAttention("not_extracted") }} extra={t("kn.stat.of", { n: countText(share.of, language) })} />}
      </dl>
      {share !== undefined && <p className="small muted kn-stat-note">{t("kn.stat.note")}</p>}
      {kinds.length > 0 && (
        <p className="kn-kinds small">
          <span>{t("kn.kinds")}</span>
          {kinds.map(({ kind, count }) => <span key={kind}>{lookup(language, `kn.kind.${kind}`, kind)} <b>{mapCount(map, `sources.kinds.${kind}`, count, language)}</b></span>)}
        </p>
      )}
      {(asOf !== undefined || map.sources.last_written_at !== undefined || gaps.length > 0) && (
        <p className="kn-watermark small">
          {asOf !== undefined && <span>{t("kn.watermark.asOf")} <Time value={asOf} /></span>}
          {map.sources.last_written_at !== undefined && <span>{t("kn.watermark.latest")} <Time value={map.sources.last_written_at} /></span>}
          {gaps.length > 0 && (
            <span>
              {gaps.map(({ part, count }, index) => (
                <span key={part} title={part === "pending" && coverage.oldest_pending_at !== undefined ? t("kn.gap.oldest", { time: formatTimestamp(coverage.oldest_pending_at, language) }) : undefined}>
                  {index > 0 && " · "}{t(`kn.gap.${part}`, { n: countText(count, language) })}
                </span>
              ))}
            </span>
          )}
        </p>
      )}
    </>
  )
}

/** The summary without the map: the processing summary only. */
export function SessionOverview({ processing }: { readonly processing: SpaceProcessing | undefined }) {
  const { language } = useI18n()
  return (
    <>
      {processing !== undefined && (
        <dl className="stats kn-stats">
          <Stat label="kn.stat.sessionSources" value={exactText(processingTotal(processing), language)} />
          <Stat label="kn.stat.searchable" value={exactText(processing.counts.searchable + processing.counts.ready, language)} />
          <Stat label="kn.stat.extracting" value={exactText(processing.memory.pending, language)} onActivate={() => { jump("kn-pipeline") }} />
          <Stat label="kn.stat.failed" value={exactText(processing.counts.failed, language)} onActivate={() => { jumpToAttention() }} tone={processing.counts.failed > 0 ? "is-alert" : undefined} />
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
          {line.key === "written" && <>{t("kn.date.writtenLabel")} <Time value={line.value} /></>}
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

/**
 * A file named on this page: its name, with the folder before it muted, as a button that opens the
 * file's Sources drawer. The full path is its title.
 */
function FileLink({ entryId, path }: { readonly entryId: string; readonly path?: string | undefined }) {
  const chain = useChain()
  const name = fileName(path) ?? entryId
  const folder = path !== undefined && path.length > name.length ? path.slice(0, path.length - name.length) : ""
  const label = path ?? entryId
  return (
    <button type="button" className="kn-source" title={label} onClick={() => { chain.open({ kind: "file", entryId, label }) }}>
      {folder !== "" && <span className="kn-folder">{folder}</span>}{name}
    </button>
  )
}

export function FactCard({ fact }: { readonly fact: FactItem }) {
  const { t, language } = useI18n()
  const chain = useChain()
  return (
    <li className="kn-fact">
      <div className="kn-fact-head">
        <span className="kn-tag">{kindLabel(fact.kind, language)}</span>
        {/* There is no page that confirms facts: the tag says what it means in its title, and links nowhere. */}
        {fact.status === "candidate" && <span className="kn-tag kn-tag-quiet" title={t("kn.fact.candidateTitle")}>{t("kn.fact.candidate")}</span>}
        <span className="kn-fact-sources small muted" title={t("kn.fact.sourcesTitle", { m: countText(fact.sources.independent, language) })}>{t("kn.fact.sources", { n: countText(fact.sources.files, language) })}</span>
      </div>
      {/* The clamp clips its box, so it sits inside: the button itself can reach past it for a fingertip (shell/touch.css). */}
      <button type="button" className="kn-fact-text" onClick={() => { chain.open({ kind: "fact", memoryId: fact.memory_id, text: fact.text }) }}><span className="kn-fact-clamp">{fact.text}</span></button>
      {fact.quote !== undefined && <blockquote className="kn-quote">{truncateQuote(fact.quote)}</blockquote>}
      {fact.files !== undefined && fact.files.length > 0 && (
        <p className="small kn-fact-files">
          <span className="muted">{t("kn.fact.files")}</span>
          {fact.files.map((file) => <FileLink key={file.entry_id} entryId={file.entry_id} path={file.path} />)}
        </p>
      )}
      <DateLines dates={fact.dates} />
    </li>
  )
}

/** Fact cards while the first page is read: the cards' own size, so the list does not jump in. */
function FactsPending() {
  return (
    <ol className="kn-facts" aria-hidden="true">
      {[0, 1, 2].map((index) => <li key={index} className="kn-fact"><Skeleton width={120} height={16} /><Skeleton height={48} /><Skeleton width="60%" height={14} /></li>)}
    </ol>
  )
}

const FACT_KINDS = ["decision", "fact", "commitment", "workflow", "preference", "profile", "summary", "event", "lesson"] as const

type FactsView = "cards" | "graph"

/**
 * The Facts section: an empty state when there is nothing to list (extraction off, or still extracting), otherwise the
 * facts as cards (filters, sort, pages) or, one tab away, as the graph of facts, their sources and relations
 *. Each message is said once, here.
 */
function Facts({ client, map, linking }: { readonly client: KnowledgeApi; readonly map: KnowledgeMap; readonly linking: boolean }) {
  const { t, language } = useI18n()
  const { spaceId } = useContext(ScopeContext)
  const [view, setView] = useState<FactsView>("cards")
  const state = spaceState(map)
  if (state === "off") return <StateBlock title={t("kn.empty.off")} />
  if (state === "extracting") return <StateBlock title={t("kn.empty.extracting", { n: countText(map.sources.files, language) })} />
  const graph = map.facts.count > 0
  return (
    <>
      {state === "quota" && map.coverage.paused_until !== undefined && (
        <p className="note note-warning small kn-quota">
          {t("kn.empty.quota", { time: formatDateTime(map.coverage.paused_until, language) })}{" "}
          <NextLink href="/usage">{t("kn.empty.viewUsage")}</NextLink>
        </p>
      )}
      {graph && (
        <div className="tabs kn-facts-tabs" role="tablist" aria-label={t("kn.facts.view")}>
          {(["cards", "graph"] as const).map((item) => (
            <button key={item} type="button" role="tab" id={`kn-facts-tab-${item}`} aria-controls="kn-facts-panel" aria-selected={view === item} onClick={() => { setView(item) }}>
              {t(item === "cards" ? "kn.facts.cards" : "kn.facts.graph")}
            </button>
          ))}
        </div>
      )}
      <div id="kn-facts-panel" role={graph ? "tabpanel" : undefined} aria-labelledby={graph ? `kn-facts-tab-${view}` : undefined}>
        {view === "graph" && graph
          ? <KnowledgeRelations client={client} spaceId={spaceId} linking={linking} embedded total={mapCount(map, "facts.count", map.facts.count, language)} />
          : <FactCards client={client} map={map} />}
      </div>
    </>
  )
}

function FactCards({ client, map }: { readonly client: KnowledgeApi; readonly map: KnowledgeMap }) {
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
  return (
    <>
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
      {paged.loading && paged.items.length === 0 && <FactsPending />}
      {paged.items.length > 0 && <ol className="kn-facts">{paged.items.map((fact) => <FactCard key={fact.id} fact={fact} />)}</ol>}
      <ListFoot paged={paged} total={total} t={t} />
    </>
  )
}

/**
 * The only thing a Space without sources shows: the shared get-started state. It says what is the case, how content
 * gets in on this edition and names the one action; a Member is told whom to ask.
 */
export function EmptySpace({ manages = true }: { readonly manages?: boolean }) {
  const { t } = useI18n()
  return <GetStartedEmpty title={t("empty.files.title")} manages={manages} />
}

// ---- tables ----

/**
 * The aggregate of a table, as a request: the console does not run aggregates, so the
 * form builds the request and copies it, with the REST and the MCP form. Column types come from the table item. The
 * copy is the area's one primary action.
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
        <CopyButton value={aggregateRequestText(baseUrl, spaceId, table.entry_id, request)} label={t("kn.copyRequest")} primary />
        {!SESSION_TABLE_AGGREGATE && <span className="small muted">{t("kn.agg.keyOnly")}</span>}
        {!SESSION_TABLE_AGGREGATE && <NextLink href="/keys">{t("empty.createKey")}</NextLink>}
      </div>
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
  return (
    <>
      <tr className={open ? "has-note" : undefined}>
        <td className="kn-table-name cell-title">
          <FileLink entryId={table.entry_id} path={table.path} />
          {table.sheet !== undefined && <span className="small muted kn-sheet">{t("kn.tables.sheet", { name: table.sheet })}</span>}
        </td>
        <td className="num small nowrap" data-label={t("kn.tables.shape")}>{t("kn.tables.size", { rows: table.rows.toLocaleString(localeOf(language)), columns: table.columns.toLocaleString(localeOf(language)) })}</td>
        <td data-label={t("kn.tables.columns")}><div className="kn-columns">
          {!table.header_detected && <span className="kn-tag kn-tag-quiet" title={t("kn.tables.noHeaderTitle")}>{t("kn.tables.noHeader")}</span>}
          {shown.map((column, index) => <span key={`${column}-${String(index)}`} className="kn-column">{column}</span>)}
          {more > 0 && <span className="small muted">{t("kn.tables.more", { n: more })}</span>}
        </div></td>
        <td className="small muted nowrap col-time" data-label={t("kn.tables.written")}>{table.written_at === undefined ? "" : <Time value={table.written_at} />}</td>
        <td className="kn-table-action actions">
          <span className="actions-row">
            <button type="button" className="button button-small button-quiet" aria-expanded={open} onClick={onToggle}>{t("kn.tables.aggregate")}</button>
          </span>
        </td>
      </tr>
      {open && <tr className="kn-table-expand row-detail"><td colSpan={5}>{children}</td></tr>}
    </>
  )
}

function Tables({ client, map }: { readonly client: KnowledgeApi; readonly map: KnowledgeMap }) {
  const { t } = useI18n()
  const { spaceId } = useContext(ScopeContext)
  const [open, setOpen] = useState<string | undefined>(undefined)
  const paged = usePaged<TableItem>((cursor) => client.tables(spaceId, cursor === undefined ? {} : { cursor }), spaceId)
  if (map.tables.count === 0 && paged.items.length === 0) {
    return (
      <StateBlock
        title={t("kn.empty.tables")}
        action={addsContent(edition) ? <NextLink href="/files">{t("files.upload")}</NextLink> : <NextLink href="/quickstart">{t("kn.empty.quickstart")}</NextLink>}
      >
        {t("kn.empty.tablesBody")}
      </StateBlock>
    )
  }
  return (
    <>
      {/* On a phone each table is a card, so its "Build request" stays on screen. */}
      <div className="table-wrap table-cards">
        <table className="kn-tables">
          <thead><tr><th>{t("kn.tables.table")}</th><th className="num">{t("kn.tables.shape")}</th><th>{t("kn.tables.columns")}</th><th className="col-time">{t("kn.tables.written")}</th><th><span className="visually-hidden">{t("common.actions")}</span></th></tr></thead>
          <tbody aria-busy={paged.loading && paged.items.length === 0 ? true : undefined}>
            {paged.loading && paged.items.length === 0 && [0, 1, 2].map((index) => (
              <tr key={index} aria-hidden="true"><td colSpan={5}><Skeleton height={20} /></td></tr>
            ))}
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

/** Reprocessing one failed source from its row: the button, and the outcome under the row. */
function useReprocess(entryId: string): { readonly can: boolean; readonly busy: boolean; readonly done: boolean; readonly error: string; readonly run: () => void } {
  const { reprocess } = useContext(ScopeContext)
  const errorText = useErrorText()
  const [state, setState] = useState<"idle" | "busy" | "done">("idle")
  const [error, setError] = useState("")
  const run = () => {
    if (reprocess === undefined || state !== "idle") return
    setState("busy")
    setError("")
    reprocess(entryId).then(() => { setState("done") }, (caught: unknown) => { setState("idle"); setError(errorText(caught)) })
  }
  return { can: reprocess !== undefined, busy: state === "busy", done: state === "done", error, run }
}

function ReprocessButton({ action }: { readonly action: ReturnType<typeof useReprocess> }) {
  const { t } = useI18n()
  if (!action.can) return null
  return (
    <button type="button" className="button button-small button-quiet" disabled={action.busy || action.done} aria-busy={action.busy ? true : undefined} onClick={action.run}>
      {t("stage.reprocess")}
    </button>
  )
}

function ReprocessOutcome({ action }: { readonly action: ReturnType<typeof useReprocess> }) {
  const { t } = useI18n()
  if (action.done) return <p className="small muted kn-att-outcome" role="status">{t("stage.reprocessing")}</p>
  if (action.error !== "") return <p className="small note-error kn-att-outcome" role="alert">{action.error}</p>
  return null
}

/** A named link that opens another source's Sources drawer ("Open original →"). */
function OpenSource({ entryId, path, children }: { readonly entryId: string; readonly path?: string | undefined; readonly children: ReactNode }) {
  const chain = useChain()
  return (
    <button type="button" className="text-link next-link kn-open" onClick={() => { chain.open({ kind: "file", entryId, label: path ?? entryId }) }}>
      {children}<span aria-hidden="true"> →</span>
    </button>
  )
}

/**
 * One row of Needs attention: the source, why it is listed, and the step its kind needs. Failed:
 * Reprocess. Duplicate: open the original. Superseded: open the replacement. The name itself opens the source.
 */
export function AttentionRow({ item }: { readonly item: AttentionItem }) {
  const { t } = useI18n()
  const action = useReprocess(item.entry_id)
  const related = item.related ?? []
  const names = related.map((other) => fileName(other.path) ?? other.entry_id).join(", ")
  const first = related[0]
  let reason = ""
  if (item.kind === "failed") reason = t("kn.att.failedReason")
  if (item.kind === "duplicate") reason = `${t("kn.att.sameAs")} ${names}`
  if (item.kind === "superseded") reason = names === "" ? t("kn.att.replacedHidden") : `${t("kn.att.replacedBy")} ${names}`
  if (item.kind === "not_extracted") reason = item.extraction === "failed" ? t("kn.att.extractFailed") : t("kn.att.skipped")
  return (
    <li className="kn-att">
      <div className="kn-att-main">
        <FileLink entryId={item.entry_id} path={item.path} />
        <p className={item.kind === "failed" ? "small kn-alert" : "small muted"}>{reason}</p>
        <ReprocessOutcome action={action} />
      </div>
      <div className="kn-att-actions">
        {item.kind === "failed" && <ReprocessButton action={action} />}
        {item.kind === "duplicate" && first !== undefined && <OpenSource entryId={first.entry_id} path={first.path}>{t("kn.att.openOriginal")}</OpenSource>}
        {item.kind === "superseded" && first !== undefined && <OpenSource entryId={first.entry_id} path={first.path}>{t("kn.att.openReplacement")}</OpenSource>}
      </div>
    </li>
  )
}

/** A failed source as a console session reads it (`GET /v2/entries?state=failed`): name, reason and code, when. */
export function FailedRow({ source }: { readonly source: FailedSource }) {
  const { t, language } = useI18n()
  const error = source.knowledge.error
  const name = source.file?.path ?? source.url ?? source.title
  const action = useReprocess(source.id)
  return (
    <li className="kn-att">
      <div className="kn-att-main">
        <span className="kn-source is-static" title={name}>{name}</span>
        {/* The reason in words; the code only in the tooltip. */}
        <p className="small kn-alert" title={error?.code}>{error === undefined ? t("kn.att.failedReason") : failureReasonText(error.code, language)}</p>
        <ReprocessOutcome action={action} />
      </div>
      <div className="kn-att-actions">
        <span className="small muted nowrap"><Time value={source.file?.modified_at ?? source.updated_at} /></span>
        {canReprocess(error?.code ?? "") && <ReprocessButton action={action} />}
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
  const { t, language } = useI18n()
  const { spaceId } = useContext(ScopeContext)
  const first = ATTENTION_KINDS.find((kind) => attentionCount(map, kind) > 0) ?? "failed"
  const [kind, setKind] = useState<AttentionKind>(first)
  // The strip's Failed and the Extracted figure open their tab here.
  useEffect(() => {
    const onPick = (event: Event) => { setKind((event as CustomEvent<AttentionKind>).detail) }
    window.addEventListener(ATTENTION_EVENT, onPick)
    return () => { window.removeEventListener(ATTENTION_EVENT, onPick) }
  }, [])
  const paged = usePaged<AttentionItem>((cursor) => client.attention(spaceId, kind, cursor === undefined ? {} : { cursor }), `${spaceId}|${kind}`)
  if (attentionTotal(map) === 0) return <StateBlock title={t("kn.empty.attention")} />
  const counts = Object.fromEntries(ATTENTION_KINDS.map((item) => [item, countText(attentionCount(map, item), language)]))
  // `duplicate` counts groups, the list lists documents: no "n of total" for it.
  const total = kind === "duplicate" ? undefined : attentionCount(map, kind)
  // Sources only queued for extraction are progress, not a problem: the engine still lists them here.
  const items = paged.items.filter((item) => !(item.kind === "not_extracted" && item.extraction === "pending"))
  return (
    <>
      <AttentionTabs kind={kind} counts={counts} disabled={new Set()} onPick={setKind} />
      <div id="kn-att-panel" role="tabpanel" aria-labelledby={`kn-tab-${kind}`}>
        {items.length === 0 && !paged.loading && paged.error === "" && <p className="muted board-empty">{t("kn.empty.attentionKind")}</p>}
        {items.length > 0 && <ul className="kn-att-list">{items.map((item) => <AttentionRow key={item.id} item={item} />)}</ul>}
        <ListFoot paged={{ ...paged, items }} total={total} t={t} />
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
 * Topics (`knowledge_topics`): the groupings of sources the service computed. That names are generated unless the
 * owner set them is said once, next to the legend. Only the topics in the map are listed (up to 30).
 */
export function TopicsView({ topics, swatch, selected, onSelect }: {
  readonly topics: NonNullable<KnowledgeMap["topics"]>
  /** What leads a topic's name: the small blob of the topic map. */
  readonly swatch?: ((topic: KnowledgeTopic) => ReactNode) | undefined
  /** With `onSelect`, a name that has facts to show is a button that selects its topic; `selected` is pressed. */
  readonly selected?: string | undefined
  readonly onSelect?: ((id: string | undefined) => void) | undefined
}) {
  const { t, language } = useI18n()
  if (topics.items.length === 0) return <StateBlock title={t("kn.topics.empty")} />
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
            </p>
            {topic.description !== undefined && <p className="small muted kn-topic-text">{topic.description}</p>}
            <p className="small muted kn-topic-counts">
              {topic.facts === undefined
                ? t("kn.topics.counts", { files: countText(topic.files, language), sources: countText(topic.sources, language) })
                : t("kn.topics.countsFacts", { facts: countText(topic.facts, language), files: countText(topic.files, language) })}
            </p>
          </li>
        ))}
      </ul>
      {topics.count > topics.items.length && <p className="small muted">{t("kn.topics.more", { shown: countText(topics.items.length, language), n: countText(topics.count, language) })}</p>}
    </>
  )
}

/**
 * The facts of one topic (`GET …/knowledge/items?type=fact&topic=`), in the page's own fact list: statement, short
 * quote, source files. Only what this account can read is listed. The topic's own fact count may be larger: once the
 * list is complete and holds fewer, the line under it says how many are visible of how many.
 */
export function TopicFacts({ client, topic }: { readonly client: KnowledgeApi; readonly topic: KnowledgeTopic }) {
  const { t, language } = useI18n()
  const { spaceId } = useContext(ScopeContext)
  const paged = usePaged<FactItem>(
    (cursor) => client.facts(spaceId, { topic: topic.id, ...(cursor === undefined ? {} : { cursor }) }),
    `${spaceId}|topic|${topic.id}`,
  )
  const partial = !paged.more && !paged.loading && paged.error === "" && paged.items.length > 0 && topic.facts !== undefined && paged.items.length < topic.facts
  return (
    <div className="kn-topic-facts">
      <p className="kn-topic-facts-title">{t("kn.topics.factsTitle")}</p>
      {paged.items.length === 0 && !paged.loading && paged.error === "" && <p className="muted board-empty">{t("kn.topics.noFacts")}</p>}
      {paged.loading && paged.items.length === 0 && <FactsPending />}
      {paged.items.length > 0 && <ol className="kn-facts">{paged.items.map((fact) => <FactCard key={fact.id} fact={fact} />)}</ol>}
      {partial
        ? <p className="view-foot kn-foot small muted" role="status">{t("kn.topics.visible", { n: countText(paged.items.length, language), total: countText(topic.facts ?? 0, language) })}</p>
        : <ListFoot paged={paged} total={topic.facts} t={t} />}
    </div>
  )
}

/** A topic's name as the page writes it: a neutral stand-in reads "Untitled topic: {keyword}". */
function topicName(topic: KnowledgeTopic, t: Translate): string {
  const keyword = neutralKeyword(topic)
  if (keyword === undefined) return topic.label
  return keyword === "" ? t("kn.topics.untitledBare") : t("kn.topics.untitled", { keyword })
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

/**
 * Everything below the strip, given what was read, in a fixed order: Summary, Topics, Facts, Entities,
 * Tables, Needs attention. A Space without sources shows its empty state only. Rendered on its own in
 * the tests.
 */
export function KnowledgeBody({ client, map, processing, topics = false, linking = false, entities, mapError, manages = true }: {
  /** A Member cannot connect a tool or add content: the empty state tells them whom to ask. */
  readonly manages?: boolean
  readonly client: KnowledgeApi
  /** `undefined` where the map is not read: in session mode, where the deployment has no knowledge map, or when it failed. */
  readonly map: KnowledgeMap | undefined
  readonly processing: SpaceProcessing | undefined
  /** Whether the deployment has `knowledge_topics`: without it there is no Topics section. */
  readonly topics?: boolean
  /** Whether the deployment has `memory_linking`: the facts graph reads relations between facts. */
  readonly linking?: boolean
  /** The Entities section, drawn after Facts. */
  readonly entities?: ReactNode
  /** The map could not be read: its error and Retry, in the Summary in place of the session note. */
  readonly mapError?: ReactNode
}) {
  const { t, language } = useI18n()
  const { access } = useContext(ScopeContext)
  const hasSources = map === undefined ? processing === undefined || processingTotal(processing) > 0 : map.sources.files > 0
  const offNote = access === "off" && (edition.name === "local"
    // A self-hosted engine has the layer off by default: name the setting, where its operator would look for it.
    ? (
      <p className="note kn-off-note">
        <Rich text={t("kn.off.local")} />{" "}
        <a href={repoDocUrl("configuration.md#optional-layers")} target="_blank" rel="noreferrer">{t("kn.off.local.link")}</a>
      </p>
    )
    : <p className="small muted kn-session-note">{t("kn.off.hosted")}</p>)
  if (!hasSources) {
    return (
      <>
        <EmptySpace manages={manages} />
        {offNote}
      </>
    )
  }
  // Where no fact is counted, topics are drawn by files: their own fact counts would describe facts the page cannot list.
  const factsCounted = map !== undefined && map.facts.count > 0 && map.coverage.extraction === "on"
  const mapTopics = map !== undefined && topics && map.topics !== undefined
    ? { count: map.topics.count, items: topicsForPage(map.topics.items, factsCounted).map((topic) => ({ ...topic, label: topicName(topic, t) })) }
    : undefined
  const generated = mapTopics !== undefined && mapTopics.items.some((topic) => topic.label_source !== "owner") ? t("kn.topics.generated") : undefined
  return (
    <>
      <Section id="kn-overview" title={t("kn.overview")}>
        {map === undefined ? <SessionOverview processing={processing} /> : <Overview map={map} stripTime={processing?.as_of} />}
        {mapError ?? (access === "session" && (
          <p className="small muted kn-session-note">
            {t("kn.sessionNote")} <NextLink href="/keys">{t("empty.createKey")}</NextLink>
          </p>
        ))}
        {mapError === undefined && offNote}
        {processing !== undefined && processingTotal(processing) > 0 && <PipelineView processing={processing} />}
      </Section>
      {mapTopics !== undefined && (
        <Section id="kn-topics" title={t("kn.topics")} count={countText(mapTopics.count, language)}>
          {mapTopics.items.length === 0
            ? <TopicsView topics={mapTopics} />
            : (
              <TopicCloudSection
                topics={mapTopics.items}
                note={generated}
                more={mapTopics.count > mapTopics.items.length ? t("kn.topics.more", { shown: countText(mapTopics.items.length, language), n: countText(mapTopics.count, language) }) : undefined}
                list={({ only, swatch, selected, onSelect }) => (
                  <TopicsView topics={only === undefined ? mapTopics : { count: 1, items: [only] }} swatch={swatch} selected={selected} onSelect={onSelect} />
                )}
                facts={(topic) => <TopicFacts key={topic.id} client={client} topic={topic} />}
              />
            )}
        </Section>
      )}
      {map !== undefined && (
        <Section id="kn-facts" title={t("kn.facts")} count={mapCount(map, "facts.count", map.facts.count, language)}>
          <Facts client={client} map={map} linking={linking} />
        </Section>
      )}
      {map !== undefined && entities}
      {map !== undefined && (
        <Section id="kn-tables" title={t("kn.tables")} count={mapCount(map, "tables.count", map.tables.count, language)}>
          <Tables client={client} map={map} />
        </Section>
      )}
      <Section id="kn-attention" title={t("kn.attention")} count={map === undefined ? undefined : countText(attentionTotal(map), language)}>
        {map === undefined ? <FailedSources client={client} processing={processing} /> : <Attention client={client} map={map} />}
      </Section>
    </>
  )
}

// ---- the page ----

/**
 * What the page holds while the Space and its first reads arrive, in the page's own order: the strip
 * line, the Summary stats, the pipeline rows' height, then the topic map's outline where topics are on. No "Loading…"
 * line.
 */
function KnowledgePending({ topics }: { readonly topics: boolean }) {
  const { t } = useI18n()
  return (
    <div className="kn-pending" role="status">
      <span className="visually-hidden">{t("common.loading")}</span>
      <div aria-hidden="true">
        <Skeleton height={20} />
        <div className="kn-pending-stats">
          {Array.from({ length: 4 }, (_unused, index) => <Skeleton key={index} height={56} />)}
        </div>
        <Skeleton height={160} />
        {topics && <TopicCloudSkeleton />}
      </div>
    </div>
  )
}

export function Knowledge({ api, session }: { readonly api: Api; readonly session?: Session | undefined }) {
  const manages = session === undefined || managesTeam(session)
  const { t } = useI18n()
  const client = useMemo(() => knowledgeApi(api), [api])
  const features = useFeatures(api)
  const shared = useSpaces(api)
  const spaceId = shared.current?.id
  const spaceFailed = shared.spaces === undefined && shared.error !== undefined
  const noSpaces = shared.spaces !== undefined && shared.spaces.length === 0
  const processingState = useProcessing(client, spaceId)
  const processing = processingState.state === "ready" ? processingState.value : undefined
  // The map is read again when the processing numbers change, not on every poll.
  const changed = processing === undefined ? "" : JSON.stringify([processing.counts, processing.memory.pending])
  const [mapState, reload] = useMap(client, spaceId, changed, features === undefined ? undefined : features.has(KNOWLEDGE_MAP_FEATURE))
  const map = mapState.state === "ready" ? mapState.value : undefined
  const access: KnowledgeAccess = mapState.state === "ready" ? "key" : mapState.state === "off" ? "off" : "session"
  const reprocess = useCallback((entryId: string) => api.reprocess(entryId), [api])
  const scope = useMemo(() => ({ access, baseUrl: api.baseUrl, spaceId: spaceId ?? "", reprocess }), [access, api.baseUrl, spaceId, reprocess])
  const entities = useEntities(client, spaceId, mapState.state === "ready")
  // Everything under the title is drawn together: the processing strip
  // used to land above the placeholder and push it down, and the entity list to appear and then take itself away.
  const settled = mapState.state !== "loading" && processingState.state !== "loading" && entities.state !== "loading"
  // A failed map read keeps the rest of the page (summary, pipeline, failed sources) and says so in the Summary.
  const mapError = mapState.state === "failed"
    ? (
      <div className="row kn-map-error">
        <ErrorNote>{mapState.error}</ErrorNote>
        <button type="button" className="button button-small button-quiet" onClick={reload}>{t("common.retry")}</button>
      </div>
    )
    : undefined
  return (
    <WithScope scope={scope}>
      <PageHeader route="/knowledge" space={<SpaceMeta spaces={shared.spaces} current={shared.current} failed={shared.error !== undefined} onChange={setCurrentSpace} />} />
      {spaceFailed && <ErrorState error={shared.error} onRetry={() => { loadSpaces(api, { force: true }).catch(() => undefined) }} />}
      {noSpaces && (
        <StateBlock title={t("quickstart.noSpace")} action={<NextLink href="/spaces">{t("ctx.noSpaces.create")}</NextLink>}>
          {t("kn.noSpaces.body")}
        </StateBlock>
      )}
      {spaceId === undefined && !spaceFailed && !noSpaces && <KnowledgePending topics={features?.has(KNOWLEDGE_TOPICS_FEATURE) === true} />}
      {spaceId !== undefined && (
        <div className="kn-page">
          {settled && processing !== undefined && processingTotal(processing) > 0 && <KnowledgeStrip processing={processing} map={map} />}
          {!settled && <KnowledgePending topics={features?.has(KNOWLEDGE_TOPICS_FEATURE) === true} />}
          {processingState.state === "failed" && <ErrorNote>{processingState.error}</ErrorNote>}
          {settled && (
            <KnowledgeBody
              client={client} map={map} processing={processing} topics={features?.has(KNOWLEDGE_TOPICS_FEATURE) === true}
              linking={features?.has(MEMORY_LINKING_FEATURE) === true} mapError={mapError} manages={manages}
              entities={map === undefined ? undefined : <KnowledgeEntities client={client} spaceId={spaceId} read={entities} />}
            />
          )}
        </div>
      )}
    </WithScope>
  )
}
