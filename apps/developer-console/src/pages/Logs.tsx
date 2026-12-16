import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"

import type { Api, ApiKey, Session } from "../api.ts"
import { managesTeam } from "../api.ts"
import {
  EMPTY_FILTERS, filtersOf, formatLatency, formatLogTime, isFiltered, playgroundTarget, RANGES, routeChoices, statusTone,
  type LogFilterForm, type Range,
} from "../observe/logs-model.ts"
import { useI18n } from "../i18n.ts"
import { useObserveText, type ObserveKey } from "../observe/strings.ts"
import type { RequestLog, RetrievalTrace } from "../observe/types.ts"
import { CopyButton, ErrorNote, PageHeader, useErrorText } from "../ui.tsx"
import { TraceStrip } from "../layers/ContextStrip.tsx"

const CLIENTS = ["sdk-typescript", "sdk-python", "cli", "mcp", "console", "curl", "browser", "postman", "python", "node", "go", "other", "unknown"] as const

function FilterSelect({ label, value, options, onChange }: {
  readonly label: string
  readonly value: string
  readonly options: readonly (readonly [string, string])[]
  readonly onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <select id={id} className="select" value={value} onChange={(event) => { onChange(event.target.value) }}>
        {options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
      </select>
    </label>
  )
}

function TraceView({ api, traceId }: { readonly api: Api; readonly traceId: string }) {
  const { o, lookupO } = useObserveText()
  const errorText = useErrorText()
  const [trace, setTrace] = useState<RetrievalTrace | undefined>(undefined)
  const [error, setError] = useState("")
  useEffect(() => {
    api.retrievalTrace(traceId).then(setTrace).catch((caught: unknown) => { setError(errorText(caught)) })
  }, [api, traceId, errorText])
  if (error !== "") return <ErrorNote>{error}</ErrorNote>
  if (trace === undefined) return <p className="muted small" role="status">{o("logs.traceLoading")}</p>
  const { summary } = trace
  return (
    <div className="logs-trace stack">
      <dl className="logs-dl">
        {trace.query !== undefined && <><dt>{o("logs.traceQuery")}</dt><dd>{trace.query}</dd></>}
        {summary.candidates !== undefined && (
          <><dt>{o("pg.candidates")}</dt><dd className="obs-chips">
            {Object.entries(summary.candidates).map(([branch, count]) => <span key={branch} className="obs-chip">{lookupO(`branch.${branch}`, branch)} {count}</span>)}
          </dd></>
        )}
        {summary.fused_count !== undefined && <><dt>{o("pg.fused")}</dt><dd className="num">{summary.fused_count} → {summary.final_count ?? "—"}</dd></>}
        {summary.tier !== undefined && <><dt>{o("pg.tier")}</dt><dd>{summary.tier} · {summary.purpose ?? ""}</dd></>}
        {summary.tokens_used !== undefined && summary.budget_tokens !== undefined && (
          <><dt>Token</dt><dd className="num">{o("pg.tokens", { used: summary.tokens_used, budget: summary.budget_tokens })}</dd></>
        )}
        {summary.rules_fired !== undefined && summary.rules_fired.length > 0 && (
          <><dt>{o("pg.rules")}</dt><dd className="obs-chips">{summary.rules_fired.map((rule) => <code key={rule} className="obs-chip">{rule}</code>)}</dd></>
        )}
        {summary.stages !== undefined && (
          <><dt>{o("logs.traceStages")}</dt><dd className="obs-chips">
            {summary.stages.filter((stage) => stage.duration_ms !== undefined).map((stage, index) => (
              <span key={`${stage.stage}:${String(index)}`} className="obs-chip">{stage.stage} <span className="num">{stage.duration_ms} ms</span></span>
            ))}
          </dd></>
        )}
        <dt>{o("logs.traceCitations")}</dt><dd className="num">{trace.citations.length}</dd>
      </dl>
      {trace.kind !== "search" && (summary.sources !== undefined || summary.rules_fired !== undefined) && (
        <TraceStrip sources={summary.sources?.map((source) => ({ budget: 0, used: 0, picked: 0, omitted: 0, why: "", ...source }))} rules={summary.rules_fired ?? []} used={summary.tokens_used} budget={summary.budget_tokens} />
      )}
    </div>
  )
}

function Detail({ api, log, onClose, navigate }: {
  readonly api: Api
  readonly log: RequestLog
  readonly onClose: () => void
  readonly navigate: (path: string) => void
}) {
  const { o, lookupO } = useObserveText()
  const [showTrace, setShowTrace] = useState(false)
  const panel = useRef<HTMLElement>(null)
  useEffect(() => { panel.current?.focus() }, [log.id])
  const target = playgroundTarget(log)
  const rows: readonly (readonly [string, string | undefined, boolean])[] = [
    [o("logs.time"), new Date(log.created_at).toISOString(), false],
    [o("logs.route"), log.route, false],
    [o("logs.status"), String(log.status), false],
    [o("logs.errorCode"), log.error_code, true],
    [o("logs.latency"), formatLatency(log.duration_ms), false],
    [o("logs.auth"), lookupO(`logs.auth.${log.auth}`, log.auth), false],
    [o("logs.key"), log.key_id === undefined ? undefined : `${log.key_name ?? o("logs.keyDeleted")} · ${log.key_id}`, false],
    [o("logs.principal"), log.principal_id, true],
    [o("logs.space"), log.space_id, true],
    [o("logs.client"), `${log.client}${log.client_version === undefined ? "" : ` ${log.client_version}`}`, false],
    [o("logs.requestId"), log.request_id, true],
    [o("logs.traceId"), log.trace_id, true],
  ]
  return (
    <section className="logs-detail" ref={panel} tabIndex={-1} role="dialog" aria-modal="false" aria-labelledby="logs-detail-title"
      onKeyDown={(event) => { if (event.key === "Escape") onClose() }}>
      <header className="logs-detail-head">
        <h2 id="logs-detail-title">{o("logs.detail")}</h2>
        <button type="button" className="button button-small button-quiet" onClick={onClose}>{o("logs.close")}</button>
      </header>
      <dl className="logs-dl">
        {rows.filter(([, value]) => value !== undefined).map(([label, value, copy]) => (
          <div key={label} className="logs-dl-row">
            <dt>{label}</dt>
            <dd>{copy ? <><code>{value}</code> <CopyButton value={value ?? ""} /></> : value}</dd>
          </div>
        ))}
      </dl>
      <div className="row">
        {log.trace_id !== undefined && (
          <button type="button" className="button button-small button-quiet" aria-expanded={showTrace} onClick={() => { setShowTrace((open) => !open) }}>{o("logs.viewTrace")}</button>
        )}
        {target !== undefined && (
          <a className="button button-small button-primary" href={`/context?trace=${encodeURIComponent(target.trace)}`}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              navigate(`/context?trace=${encodeURIComponent(target.trace)}`)
            }}>{o("logs.openPlayground")}</a>
        )}
      </div>
      {showTrace && log.trace_id !== undefined && <TraceView key={log.trace_id} api={api} traceId={log.trace_id} />}
    </section>
  )
}

export function Logs({ api, session, navigate }: { readonly api: Api; readonly session: Session; readonly navigate: (path: string) => void }) {
  const { o, language } = useObserveText()
  const { t } = useI18n()
  const errorText = useErrorText()
  const [filters, setFilters] = useState<LogFilterForm>(EMPTY_FILTERS)
  const [logs, setLogs] = useState<readonly RequestLog[]>([])
  const [cursor, setCursor] = useState<string | undefined>(undefined)
  const [retention, setRetention] = useState<number | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [keys, setKeys] = useState<readonly ApiKey[]>([])
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const close = () => {
    const id = selected
    setSelected(undefined)
    // 关掉之后焦点回到打开它的那一行。
    if (id !== undefined) requestAnimationFrame(() => { document.querySelector<HTMLButtonElement>(`[data-log="${id}"]`)?.focus() })
  }
  const generation = useRef(0)
  const set = (patch: Partial<LogFilterForm>) => { setFilters((current) => ({ ...current, ...patch })) }

  const load = useCallback(async (from?: string) => {
    generation.current += 1
    const mine = generation.current
    setLoading(true)
    setError("")
    try {
      const page = await api.requestLogs(filtersOf(filters), from)
      if (mine !== generation.current) return
      setLogs((current) => from === undefined ? page.data : [...current, ...page.data])
      setCursor(page.next_cursor)
      setRetention(page.retention_days)
    } catch (caught) {
      if (mine === generation.current) setError(errorText(caught))
    } finally {
      if (mine === generation.current) setLoading(false)
    }
  }, [api, filters, errorText])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    api.listKeys().then((page) => { setKeys(page.data) }).catch(() => { /* 列不出 Key 时下拉里只有“全部”。 */ })
  }, [api])

  const routes = useMemo(() => routeChoices(logs, filters.route), [logs, filters.route])
  const selectedLog = logs.find((log) => log.id === selected)

  if (!managesTeam(session)) {
    return (
      <>
        <PageHeader title={o("logs.title")} />
        <p className="note">{o("logs.adminOnly")}</p>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={o("logs.title")}
        subtitle={`${o("logs.subtitle")}${retention === undefined ? "" : `${language === "zh" ? "" : " "}${o("logs.retention", { days: retention })}`}`}
        action={<button type="button" className="button button-quiet" onClick={() => { void load() }}>{o("logs.refresh")}</button>}
      />
      <form className="logs-filters" aria-label={o("logs.title")} onSubmit={(event) => { event.preventDefault(); void load() }}>
        <FilterSelect label={o("logs.range")} value={filters.range} onChange={(range) => { set({ range: range as Range }) }}
          options={RANGES.map((range) => [range, o(`logs.range.${range}` as ObserveKey)] as const)} />
        <FilterSelect label={o("logs.source")} value={filters.auth} onChange={(auth) => { set({ auth: auth as LogFilterForm["auth"] }) }}
          options={[["api_key", o("logs.source.api_key")], ["console", o("logs.source.console")], ["", o("logs.source.all")]]} />
        <FilterSelect label={o("logs.status")} value={filters.statusClass} onChange={(statusClass) => { set({ statusClass: statusClass as LogFilterForm["statusClass"] }) }}
          options={[["", o("logs.any")], ["2xx", "2xx"], ["3xx", "3xx"], ["4xx", "4xx"], ["5xx", "5xx"]]} />
        <FilterSelect label={o("logs.route")} value={filters.route} onChange={(route) => { set({ route }) }}
          options={[["", o("logs.any")], ...routes.map((route) => [route, route] as const)]} />
        <FilterSelect label={o("logs.key")} value={filters.keyId} onChange={(keyId) => { set({ keyId }) }}
          options={[["", o("logs.any")], ...keys.map((key) => [key.id, `${key.name} · ${key.prefix}`] as const)]} />
        <FilterSelect label={o("logs.client")} value={filters.client} onChange={(client) => { set({ client }) }}
          options={[["", o("logs.any")], ...CLIENTS.map((client) => [client, client] as const)]} />
        <label className="field">
          <span>{o("logs.errorCode")}</span>
          <input type="search" value={filters.errorCode} placeholder="not_found" spellCheck={false}
            onChange={(event) => { set({ errorCode: event.target.value }) }} />
        </label>
        {isFiltered(filters) && <button type="button" className="button button-small button-link logs-clear" onClick={() => { setFilters(EMPTY_FILTERS) }}>{o("logs.clear")}</button>}
      </form>
      <ErrorNote>{error}</ErrorNote>
      <div className="logs-body">
        <div className="table-wrap logs-table">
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
              {logs.map((log) => (
                <tr key={log.id} className={log.id === selected ? "is-selected" : undefined}
                  onClick={() => { setSelected(log.id === selected ? undefined : log.id) }}>
                  <td className="nowrap num">
                    <button type="button" className="logs-open" data-log={log.id} aria-expanded={log.id === selected} aria-haspopup="dialog"
                      onClick={(event) => { event.stopPropagation(); setSelected(log.id === selected ? undefined : log.id) }}>
                      {formatLogTime(log.created_at, language)}
                    </button>
                  </td>
                  <td className="nowrap">
                    <span className={`status status-${statusTone(log.status)}`}><span className="pixel" aria-hidden="true" />{log.status}</span>
                    {log.error_code !== undefined && <span className="small muted logs-code"> {log.error_code}</span>}
                  </td>
                  <td className="logs-route"><code>{log.route}</code></td>
                  <td className="nowrap num num-col">{formatLatency(log.duration_ms)}</td>
                  <td className="small logs-key">{log.key_name ?? (log.auth === "console" ? o("logs.auth.console") : log.key_id ?? "")}</td>
                  <td className="small nowrap">{log.client}{log.client_version === undefined ? "" : ` ${log.client_version}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && logs.length === 0 && error === "" && <p className="empty muted">{o("logs.empty")}</p>}
        </div>
        {selectedLog !== undefined && <Detail api={api} log={selectedLog} onClose={close} navigate={navigate} />}
      </div>
      {loading && <p className="muted" role="status">{t("common.loading")}</p>}
      {cursor !== undefined && !loading && <button type="button" className="button button-quiet" onClick={() => { void load(cursor) }}>{t("common.more")}</button>}
    </>
  )
}
