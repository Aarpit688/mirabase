import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import type { Api, ApiKey, McpConnection, Session, Space } from "../api.ts"
import { managesTeam, readAllKeys } from "../api.ts"
import {
  AUTHS, CLIENTS, EMPTY_FILTERS, endpointKey, filtersFromQuery, filtersOf, formatLatency, isErrorCode, isFiltered, playgroundTarget,
  queryOfFilters, RANGES, routeChoices, sharedNameIds, STATUS_CLASSES, statusTone, type KeyRef, type LogFilterForm, type Range,
} from "../observe/logs-model.ts"
import { localeOf, lookup, useI18n } from "../i18n.ts"
import { useBareSpace } from "../space-content.ts"
import { loadSpaces, useSpaces } from "../space-store.ts"
import { useObserveText, type ObserveKey } from "../observe/strings.ts"
import type { RequestLog, RetrievalTrace } from "../observe/types.ts"
import { Picker, type PickerOption } from "../picker.tsx"
import {
  CopyButton, ErrorNote, ErrorState, formatDate, formatLogTime, formatTimestamp, IconButton, PageHeader, RefreshMark, Skeleton, StateBlock,
  useOverflowMark,
} from "../ui.tsx"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { GetStartedEmpty } from "../modules/kit/GetStartedEmpty.tsx"
import { Disclosure } from "../layers/Disclosure.tsx"
import { ruleLabel, TraceStrip } from "../layers/ContextStrip.tsx"
import { useLayerText } from "../layers/strings.ts"
import { useDirectory } from "../use-people.ts"

/** Rows drawn while the first page loads: the table keeps its height instead of growing after the response. */
const SKELETON_ROWS = 8
/** The error code is applied this long after the last keystroke (or at once on Enter). */
const CODE_DEBOUNCE_MS = 400

/** A filter: the visible label above the shared picker, and an optional one-line note under it (its place reserved). */
function Filter<T extends string>({ label, value, options, onChange, note, className }: {
  readonly label: string
  readonly value: T
  readonly options: readonly PickerOption<T>[]
  readonly onChange: (value: T) => void
  readonly note?: ReactNode
  readonly className?: string
}) {
  return (
    <div className={["field", "logs-filter", className].filter(Boolean).join(" ")}>
      <span>{label}</span>
      <Picker label={label} value={value} options={options} onChange={onChange} />
      {note !== undefined && <span className="muted small logs-note">{note}</span>}
    </div>
  )
}

/** One labelled id with its copy button, for the "Technical details" block. */
function IdRow({ label, value }: { readonly label: string; readonly value: string | undefined }) {
  if (value === undefined || value === "") return null
  return (
    <div className="logs-dl-row">
      <dt>{label}</dt>
      <dd><code>{value}</code> <CopyButton value={value} /></dd>
    </div>
  )
}

function TraceView({ api, traceId }: { readonly api: Api; readonly traceId: string }) {
  const { o, lookupO, language } = useObserveText()
  const { lookupL } = useLayerText()
  const [trace, setTrace] = useState<RetrievalTrace | undefined>(undefined)
  const [error, setError] = useState<unknown>(undefined)
  useEffect(() => {
    api.retrievalTrace(traceId).then(setTrace).catch((caught: unknown) => { setError(caught) })
  }, [api, traceId])
  if (error !== undefined) return <ErrorNote error={error} />
  if (trace === undefined) return <p className="muted small" role="status">{o("logs.traceLoading")}</p>
  const { summary } = trace
  const stages = (summary.stages ?? []).filter((stage) => stage.duration_ms !== undefined)
  const rules = summary.rules_fired ?? []
  const strip = trace.kind !== "search" && (summary.sources !== undefined || summary.rules_fired !== undefined)
  const tier = summary.tier === undefined ? undefined : lookup(language, `kn.tier.${summary.tier}`, lookup(language, "common.unknown", "Unknown"))
  const purpose = summary.purpose === undefined ? undefined : lookupO(`pg.purpose.${summary.purpose}`, "")
  return (
    <div className="logs-trace stack">
      <dl className="logs-dl">
        {trace.query !== undefined && <div className="logs-dl-row"><dt>{o("logs.traceQuery")}</dt><dd>{trace.query}</dd></div>}
        {summary.candidates !== undefined && (
          <div className="logs-dl-row"><dt>{o("pg.candidates")}</dt><dd className="obs-chips">
            {Object.entries(summary.candidates).map(([branch, count]) => <span key={branch} className="obs-chip" title={branch}>{lookupO(`branch.${branch}`, o("branch.other"))} {count}</span>)}
          </dd></div>
        )}
        {summary.fused_count !== undefined && <div className="logs-dl-row"><dt title={o("pg.fused.title")}>{o("pg.fused")}</dt><dd className="num">{summary.fused_count} → {summary.final_count ?? "–"}</dd></div>}
        {tier !== undefined && <div className="logs-dl-row"><dt>{o("pg.tier")}</dt><dd>{[tier, purpose].filter((part) => part !== undefined && part !== "").join(" · ")}</dd></div>}
        {summary.tokens_used !== undefined && summary.budget_tokens !== undefined && (
          <div className="logs-dl-row"><dt>{o("logs.traceTokens")}</dt><dd className="num">{o("pg.tokens", { used: summary.tokens_used.toLocaleString(localeOf(language)), budget: summary.budget_tokens.toLocaleString(localeOf(language)) })}</dd></div>
        )}
        {!strip && rules.length > 0 && (
          <div className="logs-dl-row"><dt>{o("pg.rules")}</dt><dd className="obs-chips">{rules.map((rule) => <span key={rule} className="obs-chip" title={rule}>{ruleLabel(rule, lookupL)}</span>)}</dd></div>
        )}
        {stages.length > 0 && (
          <div className="logs-dl-row"><dt>{o("logs.traceStages")}</dt><dd className="obs-chips">
            {stages.map((stage, index) => (
              <span key={`${stage.stage}:${String(index)}`} className="obs-chip" title={stage.stage}>
                {lookupO(`logs.stage.${stage.stage}`, o("logs.stage.other"))} <span className="num">{stage.duration_ms} ms</span>
              </span>
            ))}
          </dd></div>
        )}
        <div className="logs-dl-row"><dt>{o("logs.traceCitations")}</dt><dd className="num">{trace.citations.length}</dd></div>
      </dl>
      {strip && (
        <TraceStrip sources={summary.sources?.map((source) => ({ budget: 0, used: 0, picked: 0, omitted: 0, why: "", ...source }))} rules={rules} used={summary.tokens_used} budget={summary.budget_tokens} />
      )}
      {(rules.length > 0 || stages.length > 0) && (
        <Disclosure label={o("logs.technical")}>
          <dl className="logs-dl">
            {rules.length > 0 && <div className="logs-dl-row"><dt>{o("logs.ruleIds")}</dt><dd className="obs-chips">{rules.map((rule) => <code key={rule} className="obs-chip">{rule}</code>)}</dd></div>}
            {stages.length > 0 && <div className="logs-dl-row"><dt>{o("logs.stageIds")}</dt><dd className="obs-chips">{stages.map((stage, index) => <code key={`${stage.stage}:${String(index)}`} className="obs-chip">{stage.stage}</code>)}</dd></div>}
          </dl>
        </Disclosure>
      )}
    </div>
  )
}

/** What the page knows about the request's caller, key and Space, to name them instead of showing ids. */
type Names = {
  readonly caller: (log: RequestLog) => string
  readonly key: (log: RequestLog) => string
  readonly space: (id: string) => string
  readonly client: (log: RequestLog) => string
  readonly endpoint: (route: string) => string | undefined
}

function Detail({ api, log, names, onClose, navigate }: {
  readonly api: Api
  readonly log: RequestLog
  readonly names: Names
  readonly onClose: () => void
  readonly navigate: (path: string) => void
}) {
  const { o, language } = useObserveText()
  const [showTrace, setShowTrace] = useState(false)
  const panel = useRef<HTMLElement>(null)
  // An open trace stays open on the next request and shows that request's trace (`TraceView` is keyed by it).
  useEffect(() => { panel.current?.focus() }, [log.id])
  const target = playgroundTarget(log)
  const credential = log.auth === "api_key" ? `${o("logs.auth.api_key")} · ${names.key(log)}` : o(`logs.auth.${log.auth}` as ObserveKey)
  const rows: readonly (readonly [string, ReactNode])[] = [
    [o("logs.time"), <time dateTime={log.created_at}>{formatTimestamp(log.created_at, language)}</time>],
    [o("logs.route"), names.endpoint(log.route) ?? <code>{log.route}</code>],
    [o("logs.status"), <span className={`status status-${statusTone(log.status)}`}><span className="pixel" aria-hidden="true" />{log.status}</span>],
    ...(log.error_code === undefined ? [] : [[o("logs.errorCode"), <code>{log.error_code}</code>] as const]),
    [o("logs.latency"), formatLatency(log.duration_ms, language)],
    [o("logs.auth"), credential],
    [o("logs.caller"), names.caller(log)],
    ...(log.space_id === undefined ? [] : [[o("logs.space"), names.space(log.space_id)] as const]),
    [o("logs.client"), names.client(log)],
  ]
  const contextHref = target === undefined ? undefined : `/context?trace=${encodeURIComponent(target.trace)}`
  return (
    <aside className="logs-detail" ref={panel} tabIndex={-1} aria-labelledby="logs-detail-title"
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose() } }}>
      <header className="logs-detail-head">
        <h2 id="logs-detail-title">{o("logs.detail")}</h2>
        <button type="button" className="button button-small button-quiet" onClick={onClose}>{o("logs.close")}</button>
      </header>
      <dl className="logs-dl">
        {rows.map(([label, value]) => (
          <div key={label} className="logs-dl-row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Disclosure label={o("logs.technical")}>
        <dl className="logs-dl">
          <div className="logs-dl-row"><dt>{o("logs.timeUtc")}</dt><dd><code>{new Date(log.created_at).toISOString()}</code></dd></div>
          <div className="logs-dl-row"><dt>{o("logs.route")}</dt><dd><code>{log.route}</code></dd></div>
          <IdRow label={o("logs.requestId")} value={log.request_id} />
          <IdRow label={o("logs.traceId")} value={log.trace_id} />
          <IdRow label={o("logs.keyId")} value={log.key_id} />
          <IdRow label={o("logs.callerId")} value={log.principal_id} />
          <IdRow label={o("logs.spaceId")} value={log.space_id} />
        </dl>
      </Disclosure>
      {(log.trace_id !== undefined || contextHref !== undefined) && (
        <div className="row">
          {log.trace_id !== undefined && (
            <button type="button" className="button button-small button-quiet" aria-expanded={showTrace} onClick={() => { setShowTrace((open) => !open) }}>{o("logs.viewTrace")}</button>
          )}
          {contextHref !== undefined && (
            <a className="text-link next-link" href={contextHref}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                navigate(contextHref)
              }}>{o("logs.openPlayground")}<span aria-hidden="true"> →</span></a>
          )}
        </div>
      )}
      {showTrace && log.trace_id !== undefined && <TraceView key={log.trace_id} api={api} traceId={log.trace_id} />}
    </aside>
  )
}

/** The filters the page address asks for; the defaults where there is no address (server rendering, tests). */
function addressFilters(): LogFilterForm {
  return typeof location === "undefined" ? EMPTY_FILTERS : filtersFromQuery(location.search)
}

function LogsView({ api, session, navigate }: { readonly api: Api; readonly session: Session; readonly navigate: (path: string) => void }) {
  const { o, language, lookupO } = useObserveText()
  const { t } = useI18n()
  const scroll = useOverflowMark()
  const [filters, setFilters] = useState<LogFilterForm>(addressFilters)
  const [codeDraft, setCodeDraft] = useState(filters.errorCode)
  // The error code text the hint judges: it follows the draft after the debounce, so the hint does not flash while typing.
  const [codeSettled, setCodeSettled] = useState(filters.errorCode)
  const [logs, setLogs] = useState<readonly RequestLog[]>([])
  const [cursor, setCursor] = useState<string | undefined>(undefined)
  const [retention, setRetention] = useState<number | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<unknown>(undefined)
  const [keys, setKeys] = useState<readonly ApiKey[]>([])
  const [connections, setConnections] = useState<readonly McpConnection[]>([])
  const [spaces, setSpaces] = useState<readonly Space[]>([])
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const { directory } = useDirectory(api, session.principal_id, keys)
  const close = () => {
    const id = selected
    setSelected(undefined)
    // Focus goes back to the row that opened the details.
    if (id !== undefined) requestAnimationFrame(() => { document.querySelector<HTMLButtonElement>(`[data-log="${id}"]`)?.focus() })
  }
  const generation = useRef(0)
  // The current filters for listeners that outlive a render (the address follower, the debounced error code).
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  const set = (patch: Partial<LogFilterForm>) => { setFilters((current) => ({ ...current, ...patch })) }

  const load = useCallback(async (from?: string) => {
    generation.current += 1
    const mine = generation.current
    setLoading(true)
    setError(undefined)
    try {
      const page = await api.requestLogs(filtersOf(filters), from)
      if (mine !== generation.current) return
      setLogs((current) => from === undefined ? page.data : [...current, ...page.data])
      setCursor(page.next_cursor)
      setRetention(page.retention_days)
    } catch (caught) {
      if (mine === generation.current) setError(caught)
    } finally {
      if (mine === generation.current) { setLoading(false); setLoaded(true) }
    }
  }, [api, filters])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    // Without these lists the filters offer "All" and the rows fall back to the names the log carries.
    readAllKeys(api).then(setKeys).catch(() => undefined)
    api.mcpConnections().then((page) => { setConnections(page.data) }).catch(() => undefined)
    // The shared store reads pages of 100, the engine's largest page (a limit of 200 was refused with 422).
    loadSpaces(api).then(setSpaces, () => undefined)
  }, [api])

  // The filters stay in the address, so a filtered view can be reloaded, shared and reached from other pages.
  useEffect(() => {
    if (typeof location === "undefined" || location.pathname !== "/logs") return
    const search = queryOfFilters(filters)
    if (location.search !== search) history.replaceState(history.state, "", `/logs${search}`)
  }, [filters])
  // A link to /logs with other filters while the page is open (back, forward, a "View requests" link).
  useEffect(() => {
    const follow = () => {
      if (location.pathname !== "/logs" || location.search === queryOfFilters(filtersRef.current)) return
      const next = filtersFromQuery(location.search)
      setFilters(next)
      setCodeDraft(next.errorCode)
      setCodeSettled(next.errorCode)
    }
    addEventListener("popstate", follow)
    return () => { removeEventListener("popstate", follow) }
  }, [])
  // The error code applies after a pause in typing; an invalid code is not applied and the hint says why.
  useEffect(() => {
    if (codeDraft === codeSettled) return
    const timer = setTimeout(() => { applyCode(codeDraft) }, CODE_DEBOUNCE_MS)
    return () => { clearTimeout(timer) }
  }, [codeDraft, codeSettled])
  const applyCode = (text: string) => {
    setCodeSettled(text)
    const code = text.trim()
    if (code === "" || isErrorCode(code)) { if (code !== filtersRef.current.errorCode) set({ errorCode: code }) }
  }
  const codeInvalid = codeSettled === codeDraft && codeDraft.trim() !== "" && !isErrorCode(codeDraft)

  // Keys by id: the account's keys, the MCP connections' keys, then the names the rows carry.
  const keyRefs = useMemo(() => {
    const refs = new Map<string, KeyRef & { readonly connection: boolean }>()
    for (const key of keys) refs.set(key.id, { id: key.id, name: key.name, created_at: key.created_at, connection: false })
    for (const connection of connections) {
      if (!refs.has(connection.key_id)) refs.set(connection.key_id, { id: connection.key_id, name: connection.client.name, created_at: connection.created_at, connection: true })
    }
    for (const log of logs) {
      if (log.key_id !== undefined && log.key_name !== undefined && !refs.has(log.key_id)) refs.set(log.key_id, { id: log.key_id, name: log.key_name, connection: false })
    }
    return refs
  }, [keys, connections, logs])
  const shared = useMemo(() => sharedNameIds([...keyRefs.values()]), [keyRefs])
  const keyName = useCallback((id: string, name: string | undefined): string => {
    const ref = keyRefs.get(id)
    const base = name ?? ref?.name ?? o("logs.keyDeleted")
    if (ref?.created_at === undefined || !shared.has(id)) return base
    return `${base} · ${o(ref.connection ? "logs.keyConnected" : "logs.keyCreated", { date: formatDate(ref.created_at, language) })}`
  }, [keyRefs, shared, o, language])

  const spaceNames = useMemo(() => new Map(spaces.map((space) => [space.id, space.name])), [spaces])
  const names: Names = {
    caller: (log) => {
      const owner = directory.get(log.principal_id)
      if (owner?.self === true || log.principal_id === session.principal_id) return o("logs.caller.you")
      return owner?.name ?? o(owner?.kind === "person" ? "logs.caller.person" : owner?.kind === "agent" ? "logs.caller.agent" : "logs.caller.unknown")
    },
    key: (log) => log.key_id === undefined ? o("logs.keyDeleted") : keyName(log.key_id, log.key_name),
    space: (id) => spaceNames.get(id) ?? o("logs.spaceUnknown"),
    client: (log) => `${lookupO(`logs.client.${log.client}`, o("logs.client.other"))}${log.client_version === undefined ? "" : ` ${log.client_version}`}`,
    endpoint: (route) => {
      const key = endpointKey(route)
      return key === undefined ? undefined : lookupO(key, route)
    },
  }

  const routes = useMemo(() => routeChoices(logs, filters.route), [logs, filters.route])
  const keyOptions = useMemo((): readonly PickerOption<string>[] => {
    const known = [...keyRefs.values()].filter((ref) => keys.some((key) => key.id === ref.id) || ref.connection)
    const options = known.map((ref) => ({ value: ref.id, label: keyName(ref.id, ref.name) }))
    // A key named by the address (a connection's key the key list does not return): offered, so the filter shows it.
    if (filters.keyId !== "" && !options.some((option) => option.value === filters.keyId)) {
      const name = keyRefs.get(filters.keyId)?.name
      options.push({ value: filters.keyId, label: name === undefined ? o("logs.keySelected") : keyName(filters.keyId, name) })
    }
    return [{ value: "", label: o("logs.all") }, ...options]
  }, [keyRefs, keys, filters.keyId, keyName, o])
  const selectedLog = logs.find((log) => log.id === selected)
  const filtered = isFiltered(filters)
  const clear = () => { setFilters(EMPTY_FILTERS); setCodeDraft(""); setCodeSettled("") }
  // No request and nothing in the Space either: the account has not started, so the next step is the one every page names.
  const bare = useBareSpace(api, useSpaces(api).current?.id)
  const empty = loaded && !loading && logs.length === 0 && error === undefined && cursor === undefined
  const firstLoad = !loaded && logs.length === 0

  return (
    <>
      <PageHeader
        route="/logs"
        action={<IconButton label={o("logs.refresh")} busy={loading} onClick={() => { void load() }}><RefreshMark /></IconButton>}
      />
      <form className="logs-filters" aria-label={o("logs.title")} onSubmit={(event) => { event.preventDefault(); applyCode(codeDraft) }}>
        <Filter label={o("logs.range")} value={filters.range} onChange={(range: Range) => { set({ range }) }}
          options={RANGES.map((range) => ({ value: range, label: o(`logs.range.${range}` as ObserveKey) }))}
          note={retention === undefined ? " " : o("logs.retention", { days: retention })} />
        <Filter label={o("logs.source")} value={filters.auth} onChange={(auth) => { set({ auth }) }}
          options={[{ value: "", label: o("logs.all") }, ...AUTHS.map((auth) => ({ value: auth, label: o(`logs.source.${auth}` as ObserveKey) }))]} />
        <Filter label={o("logs.status")} value={filters.statusClass} onChange={(statusClass) => { set({ statusClass }) }}
          options={[{ value: "", label: o("logs.all") }, ...STATUS_CLASSES.map((status) => ({ value: status, label: status }))]} />
        <Filter label={o("logs.route")} value={filters.route} onChange={(route) => { set({ route }) }}
          options={[{ value: "", label: o("logs.all") }, ...routes.map((route) => ({ value: route, label: names.endpoint(route) ?? route }))]} />
        <Filter label={o("logs.key")} value={filters.keyId} onChange={(keyId) => { set({ keyId }) }} options={keyOptions} />
        <Filter label={o("logs.client")} value={filters.client} onChange={(client) => { set({ client }) }}
          options={[{ value: "", label: o("logs.all") }, ...CLIENTS.map((client) => ({ value: client, label: o(`logs.client.${client}` as ObserveKey) }))]} />
        <label className="field logs-filter logs-code-filter">
          <span>{o("logs.errorCode")}</span>
          <input type="search" value={codeDraft} placeholder={o("logs.errorCodePlaceholder")} spellCheck={false} autoComplete="off"
            aria-invalid={codeInvalid ? true : undefined} aria-describedby="logs-code-hint"
            onChange={(event) => { setCodeDraft(event.target.value) }} />
          <span id="logs-code-hint" className={codeInvalid ? "small field-error logs-note" : "small logs-note"} data-shown={codeInvalid || undefined}>
            {codeInvalid ? o("logs.errorCodeInvalid") : " "}
          </span>
        </label>
        <div className="field logs-filter logs-clear-slot">
          <span aria-hidden="true">{"\u00a0"}</span>
          {filtered && <button type="button" className="button button-small button-quiet" onClick={clear}>{o("logs.clear")}</button>}
        </div>
      </form>
      <div className="logs-body" data-detail={selectedLog === undefined ? undefined : true}>
        <div className="logs-main">
          <div ref={scroll} className="table-wrap table-scroll logs-table" aria-busy={loading ? true : undefined} data-reloading={loading && logs.length > 0 ? true : undefined}>
            <table>
              <caption className="sr-only">{o("logs.title")}</caption>
              <thead>
                <tr>
                  <th scope="col">{o("logs.time")}</th>
                  <th scope="col">{o("logs.status")}</th>
                  <th scope="col">{o("logs.route")}</th>
                  <th scope="col" className="num-col">{o("logs.latency")}</th>
                  <th scope="col">{o("logs.key")}</th>
                  <th scope="col">{o("logs.client")}</th>
                </tr>
              </thead>
              <tbody>
                {firstLoad && Array.from({ length: SKELETON_ROWS }, (_unused, index) => (
                  <tr key={`skeleton-${String(index)}`} className="logs-skeleton" aria-hidden="true">
                    {[72, 56, 160, 48, 96, 96].map((width, cell) => <td key={cell}><Skeleton width={width} height={14} /></td>)}
                  </tr>
                ))}
                {logs.map((log) => {
                  const endpoint = names.endpoint(log.route)
                  return (
                    <tr key={log.id} className={log.id === selected ? "is-selected" : undefined}
                      onClick={() => { setSelected(log.id === selected ? undefined : log.id) }}>
                      <td className="nowrap logs-time">
                        <button type="button" className="logs-open" data-log={log.id} aria-expanded={log.id === selected}
                          onClick={(event) => { event.stopPropagation(); setSelected(log.id === selected ? undefined : log.id) }}>
                          <time dateTime={log.created_at} title={formatTimestamp(log.created_at, language)}>{formatLogTime(log.created_at, language)}</time>
                        </button>
                      </td>
                      <td className="nowrap">
                        <span className={`status status-${statusTone(log.status)}`}><span className="pixel" aria-hidden="true" />{log.status}</span>
                        {log.error_code !== undefined && <span className="small muted logs-code"> {log.error_code}</span>}
                      </td>
                      <td className="logs-route" title={log.route}>{endpoint ?? <code>{log.route}</code>}</td>
                      <td className="nowrap num-col logs-latency">{formatLatency(log.duration_ms, language)}</td>
                      <td className="small logs-key" title={log.auth === "api_key" ? names.key(log) : undefined}>
                        {log.auth === "api_key" ? names.key(log) : o(`logs.auth.${log.auth}` as ObserveKey)}
                      </td>
                      <td className="small nowrap">{names.client(log)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {error !== undefined && logs.length === 0 && <ErrorState error={error} onRetry={() => { void load() }} />}
          {empty && (filtered
            ? <StateBlock title={o("logs.empty.filtered")} action={<button type="button" className="button button-quiet" onClick={clear}>{o("logs.clear")}</button>} />
            : bare === undefined
              ? null
              : bare
                ? <GetStartedEmpty title={o("logs.empty.title")} lead={o("logs.empty.body")} />
                : <StateBlock title={o("logs.empty.title")} action={<NextLink href="/keys">{t("empty.createKey")}</NextLink>}>{o("logs.empty.body")}</StateBlock>)}
          <div className="logs-foot">
            {/* A failed reload or "Load more" keeps the rows; its error takes the status line, so nothing is inserted above them. */}
            {error !== undefined && logs.length > 0
              ? <ErrorNote error={error} />
              : <span className="muted small" role="status">{logs.length > 0 ? o("logs.shown", { n: logs.length.toLocaleString(localeOf(language)) }) : " "}</span>}
            <button type="button" className="button button-quiet" disabled={loading || cursor === undefined} aria-busy={loading && logs.length > 0 ? true : undefined}
              onClick={() => { if (cursor !== undefined) void load(cursor) }}>{t("common.more")}</button>
          </div>
        </div>
        {selectedLog !== undefined && <Detail api={api} log={selectedLog} names={names} onClose={close} navigate={navigate} />}
      </div>
    </>
  )
}

/**
 * Request logs. Only a team Owner or Admin reads them: a Member sees the page's purpose line and who can open it, and the
 * page sends no request for them.
 */
export function Logs({ api, session, navigate }: { readonly api: Api; readonly session: Session; readonly navigate: (path: string) => void }) {
  const { t } = useI18n()
  if (!managesTeam(session)) {
    const team = session.team_name
    return (
      <>
        <PageHeader route="/logs" />
        <StateBlock tone="limited" title={t("route.limited.title")} action={<NextLink href="/">{t("route.goOverview")}</NextLink>}>
          {team === undefined || team === "" ? t("route.limited.bodyTeam") : t("route.limited.body", { team })}
        </StateBlock>
      </>
    )
  }
  return <LogsView api={api} session={session} navigate={navigate} />
}
