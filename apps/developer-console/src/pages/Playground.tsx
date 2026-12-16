import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"

import { ApiError, managesTeam, type Api, type Session, type Space } from "../api.ts"
import { holdPlaygroundKey, playgroundKey, readVersionText, runRetrieval, type PlaygroundResult } from "../observe/playground-api.ts"
import {
  buildRequest, EMPTY_FORM, hitsOf, MODES, PURPOSES, quoteSpan, readRecent, rememberRecent, routeOf,
  SOURCES, snippets, summaryOf, TIERS, type FormProblem, type Mode, type PlaygroundForm, type RecentQuery,
} from "../observe/playground-model.ts"
import { Markdown } from "../observe/Markdown.tsx"
import { useObserveText, type ObserveKey } from "../observe/strings.ts"
import type { ExplainSummary, HitExplain, ResultHit, RouteReport } from "../observe/types.ts"
import { useSpaces } from "../space-store.ts"
import { CodeBlock, CopyButton, ErrorNote, formatDateTime, PageHeader, useErrorText } from "../ui.tsx"
import { ContextStrip, type Pack } from "../layers/ContextStrip.tsx"

const TEST_KEY_DAYS = 7

function storage(): Storage | undefined {
  try {
    return localStorage
  } catch {
    return undefined
  }
}

/** 测试台的 Key：贴进来或当场建一把只读、能回答、7 天到期的。只在这个标签页的内存里。 */
function KeyBar({ api, session, onKey }: { readonly api: Api; readonly session: Session; readonly onKey: (key: string | undefined) => void }) {
  const { o } = useObserveText()
  const errorText = useErrorText()
  const [draft, setDraft] = useState("")
  const [held, setHeld] = useState(playgroundKey())
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const inputId = useId()
  const use = (key: string | undefined) => {
    holdPlaygroundKey(key)
    setHeld(playgroundKey())
    onKey(playgroundKey())
    setDraft("")
  }
  const create = async () => {
    setBusy(true)
    setError("")
    try {
      const name = `Playground ${new Date().toISOString().slice(0, 10)}`
      const issued = await api.createKey({
        actor_id: session.principal_id, name, grant_capabilities: ["knowledge:read", "knowledge:answer"],
        expires_at: new Date(Date.now() + TEST_KEY_DAYS * 86_400_000).toISOString(),
      })
      if (issued.token !== undefined) {
        use(issued.token)
        setNote(o("pg.keyCreated", { name }))
      }
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy(false)
    }
  }
  if (held !== undefined) {
    return (
      <div className="pg-key pg-key-held" role="status">
        <span className="pixel pixel-ok" aria-hidden="true" />
        <span>{o("pg.keyHeld", { prefix: held.slice(0, 12) })}</span>
        <button type="button" className="button button-small button-quiet" onClick={() => { use(undefined); setNote("") }}>{o("pg.keyClear")}</button>
        {note !== "" && <p className="muted small pg-key-note">{note}</p>}
      </div>
    )
  }
  return (
    <section className="panel stack pg-key" aria-labelledby={`${inputId}-label`}>
      <p className="small" id={`${inputId}-label`}>{managesTeam(session) ? o("pg.keyNeeded") : o("pg.keyMember")}</p>
      <form className="row pg-key-form" onSubmit={(event) => { event.preventDefault(); if (draft.trim() !== "") use(draft) }}>
        <label className="field pg-key-field">
          <span>{o("pg.key")}</span>
          <input id={inputId} type="password" autoComplete="off" spellCheck={false} placeholder={o("pg.keyPlaceholder")} value={draft} onChange={(event) => { setDraft(event.target.value) }} />
        </label>
        <button type="submit" className="button button-primary" disabled={draft.trim() === ""}>{o("pg.keyUse")}</button>
        {managesTeam(session) && (
          <button type="button" className="button button-quiet" disabled={busy} onClick={() => { void create() }}>{busy ? o("pg.keyCreating") : o("pg.keyCreate")}</button>
        )}
      </form>
      <ErrorNote>{error}</ErrorNote>
    </section>
  )
}

function problemText(o: ReturnType<typeof useObserveText>["o"], problem: FormProblem | undefined, field: FormProblem["field"]): string | undefined {
  return problem?.field === field ? o(`pg.problem.${problem.reason}`) : undefined
}

function TextField({ label, value, onChange, problem, placeholder, type = "text", inputMode }: {
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly problem?: string | undefined
  readonly placeholder?: string
  readonly type?: string
  readonly inputMode?: "numeric" | "decimal"
}) {
  const id = useId()
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id} type={type} value={value} placeholder={placeholder} spellCheck={false}
        {...(inputMode === undefined ? {} : { inputMode })}
        aria-invalid={problem === undefined ? undefined : true}
        aria-describedby={problem === undefined ? undefined : `${id}-error`}
        onChange={(event) => { onChange(event.target.value) }}
      />
      {problem !== undefined && <span className="field-error" id={`${id}-error`}>{problem}</span>}
    </label>
  )
}

function Check({ label, checked, onChange }: { readonly label: string; readonly checked: boolean; readonly onChange: (value: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(event) => { onChange(event.target.checked) }} />
      <span className="small">{label}</span>
    </label>
  )
}

function Select<T extends string>({ label, value, options, onChange }: {
  readonly label: string
  readonly value: T
  readonly options: readonly (readonly [T, string])[]
  readonly onChange: (value: T) => void
}) {
  const id = useId()
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <select id={id} className="select" value={value} onChange={(event) => { onChange(event.target.value as T) }}>
        {options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
      </select>
    </label>
  )
}

function Options({ form, set, problem }: {
  readonly form: PlaygroundForm
  readonly set: (patch: Partial<PlaygroundForm>) => void
  readonly problem: FormProblem | undefined
}) {
  const { o } = useObserveText()
  const p = (field: FormProblem["field"]) => problemText(o, problem, field)
  return (
    <details className="pg-options" open={problem !== undefined && problem.field !== "query"}>
      <summary>{o("pg.options")}</summary>
      <div className="pg-options-body">
        <div className="pg-grid">
          {form.mode === "search" && (
            <>
              <TextField label={o("pg.limit")} value={form.limit} inputMode="numeric" placeholder="20" problem={p("limit")} onChange={(limit) => { set({ limit }) }} />
              <TextField label={o("pg.path")} value={form.path} placeholder="/notes" onChange={(path) => { set({ path }) }} />
            </>
          )}
          {form.mode !== "search" && (
            <>
              <Select label={o("pg.tier")} value={form.tier} onChange={(tier) => { set({ tier }) }}
                options={[["", o("pg.default")], ...TIERS.map((tier) => [tier, tier] as const)]} />
              <Select label={o("pg.purpose")} value={form.purpose} onChange={(purpose) => { set({ purpose }) }}
                options={[["", o("pg.default")], ...PURPOSES.map((purpose) => [purpose, purpose] as const)]} />
              <TextField label={o("pg.budget")} value={form.budgetTokens} inputMode="numeric" placeholder="4000" problem={p("budgetTokens")} onChange={(budgetTokens) => { set({ budgetTokens }) }} />
            </>
          )}
          <TextField label={o("pg.referenceTime")} type="datetime-local" value={form.referenceTime} problem={p("referenceTime")} onChange={(referenceTime) => { set({ referenceTime }) }} />
          <TextField label={o("pg.timezone")} value={form.timezone} placeholder="Asia/Shanghai" onChange={(timezone) => { set({ timezone }) }} />
        </div>
        {form.mode !== "search" && (
          <fieldset className="field">
            <legend>{o("pg.weights")}</legend>
            <div className="pg-grid pg-weights">
              {SOURCES.map((source) => (
                <TextField key={source} label={source} value={form.weights[source] ?? ""} inputMode="decimal" placeholder="0–1"
                  problem={p(`weights.${source}`)} onChange={(value) => { set({ weights: { ...form.weights, [source]: value } }) }} />
              ))}
            </div>
          </fieldset>
        )}
        <fieldset className="field">
          <legend>{o("pg.filter")}</legend>
          <div className="pg-grid">
            <TextField label={o("pg.metadata")} value={form.metadata} placeholder='{"status": "draft"}' problem={p("metadata")} onChange={(metadata) => { set({ metadata }) }} />
            <TextField label={o("pg.sourceTypes")} value={form.sourceTypes} placeholder="file, web" onChange={(sourceTypes) => { set({ sourceTypes }) }} />
            <TextField label={o("pg.occurredFrom")} type="datetime-local" value={form.occurredFrom} problem={p("occurredFrom")} onChange={(occurredFrom) => { set({ occurredFrom }) }} />
            <TextField label={o("pg.occurredTo")} type="datetime-local" value={form.occurredTo} problem={p("occurredTo")} onChange={(occurredTo) => { set({ occurredTo }) }} />
          </div>
        </fieldset>
        <div className="row pg-checks">
          {form.mode === "search" && <Check label={o("pg.includeMemory")} checked={form.includeMemory} onChange={(includeMemory) => { set({ includeMemory }) }} />}
          {form.mode === "context" && <Check label={o("pg.render")} checked={form.render} onChange={(render) => { set({ render }) }} />}
          {form.mode === "answer" && <Check label={o("pg.includeEvidence")} checked={form.includeEvidence} onChange={(includeEvidence) => { set({ includeEvidence }) }} />}
          {form.mode === "answer" && <Check label={o("pg.stream")} checked={form.stream} onChange={(stream) => { set({ stream }) }} />}
          <Check label={o("pg.explain")} checked={form.explain} onChange={(explain) => { set({ explain }) }} />
        </div>
      </div>
    </details>
  )
}

function Chip({ children, tone }: { readonly children: ReactNode; readonly tone?: "strong" | "muted" | "accent" }) {
  return <span className={`obs-chip${tone === undefined ? "" : ` obs-chip-${tone}`}`}>{children}</span>
}

function ExplainRows({ explain }: { readonly explain: HitExplain }) {
  const { o, lookupO } = useObserveText()
  const before = explain.fused?.rank
  const after = explain.rerank?.rank
  return (
    <dl className="pg-explain">
      {(before !== undefined || after !== undefined) && (
        <><dt>{o("pg.beforeAfter")}</dt><dd>
          <span className="num">{before === undefined ? "—" : `#${String(before)}`}</span>
          <span aria-hidden="true"> → </span>
          <span className="num">{after === undefined ? "—" : `#${String(after)}`}</span>
          {explain.rerank?.pass !== undefined && <span className="muted"> · {explain.rerank.pass}</span>}
        </dd></>
      )}
      {explain.found_by.length > 0 && (
        <><dt>{o("pg.foundBy")}</dt><dd className="obs-chips">
          {explain.found_by.map((found) => <Chip key={found.branch}>{lookupO(`branch.${found.branch}`, found.branch)} #{found.rank}</Chip>)}
        </dd></>
      )}
      {explain.matched_terms !== undefined && (
        <><dt>{o("pg.matched")}</dt><dd className="obs-chips">
          {explain.matched_terms.map((term) => <Chip key={term} tone="accent">{term}</Chip>)}
          {explain.lexical !== undefined && <span className="muted small">{lookupO(`lexical.${explain.lexical}`, explain.lexical)}</span>}
        </dd></>
      )}
      {explain.admitted_by !== undefined && <><dt>{o("pg.admitted")}</dt><dd>{lookupO(`admit.${explain.admitted_by}`, explain.admitted_by)}</dd></>}
      {(explain.boosts !== undefined || explain.computed_table === true) && (
        <><dt>{o("pg.boosts")}</dt><dd className="obs-chips">
          {(explain.boosts ?? []).map((boost) => <Chip key={boost} tone="strong">{
            boost === "newest_first" ? o("boost.newest_first", { date: explain.reordered_by_date ?? "" }) : lookupO(`boost.${boost}`, boost)
          }</Chip>)}
          {explain.computed_table === true && <Chip tone="strong">{o("boost.computed")}</Chip>}
        </dd></>
      )}
    </dl>
  )
}

function HitCard({ hit, rank, terms, cited, onOpen, focused }: {
  readonly hit: ResultHit
  readonly rank: number
  readonly terms: readonly string[]
  readonly cited: boolean
  /** 只在用 Key 时有：文件正文只认 Key。 */
  readonly onOpen: ((hit: ResultHit) => void) | undefined
  readonly focused: boolean
}) {
  const { o, language } = useObserveText()
  const where = hit.path ?? hit.url ?? hit.title
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { if (focused) ref.current?.scrollIntoView({ block: "nearest" }) }, [focused])
  return (
    <article className={`pg-hit${focused ? " pg-hit-focused" : ""}`} id={`hit-${hit.citation_id}`} ref={ref} tabIndex={-1} aria-label={`${hit.citation_id} ${where}`}>
      <header className="pg-hit-head">
        <span className="pg-rank num" aria-label={o("pg.rank")}>{String(rank).padStart(2, "0")}</span>
        <code className="pg-cite">{hit.citation_id}</code>
        <span className="pg-where" title={where}>{where}</span>
        {cited && <Chip tone="strong">{o("pg.cited")}</Chip>}
        {hit.freshness !== undefined && <Chip>{hit.freshness}</Chip>}
        <span className="pg-score num">
          {hit.explain?.rerank !== undefined ? hit.explain.rerank.score.toFixed(3) : hit.score?.toFixed(3) ?? ""}
        </span>
      </header>
      <p className="pg-meta small muted">
        {[hit.source ?? hit.source_type,
          hit.occurred_at === undefined ? undefined : `${o("pg.occurred")} ${formatDateTime(hit.occurred_at, language)}`,
          hit.stated_date === undefined ? undefined : `${o("pg.stated")} ${hit.stated_date}${hit.stated_date_from === undefined ? "" : ` (${hit.stated_date_from})`}`,
          hit.modified_at === undefined ? undefined : `${o("pg.modified")} ${formatDateTime(hit.modified_at, language)}`,
        ].filter((part) => part !== undefined).join(" · ")}
      </p>
      {hit.text !== undefined && <blockquote className="pg-text" aria-label={o("pg.quote")}><Markdown text={hit.text} terms={[...terms, ...(hit.explain?.matched_terms ?? [])]} className="md-compact" /></blockquote>}
      {hit.memory !== undefined && <p className="small pg-memory"><strong>{o("pg.memory")}</strong> {hit.memory.text}</p>}
      {hit.explain !== undefined && <ExplainRows explain={hit.explain} />}
      <div className="row">
        {onOpen === undefined
          ? <button type="button" className="button button-small button-quiet" disabled title={o("pg.versionNeedsKey")} aria-describedby={`needs-key-${hit.citation_id}`}>{o("pg.openVersion")}</button>
          : <button type="button" className="button button-small button-quiet" onClick={() => { onOpen(hit) }}>{o("pg.openVersion")}</button>}
        <CopyButton value={hit.entry_id} label="entry_id" />
        {onOpen === undefined && <span className="muted small" id={`needs-key-${hit.citation_id}`}>{o("pg.versionNeedsKey")}</span>}
      </div>
    </article>
  )
}

function Summary({ result, summary, route, mode }: {
  readonly result: PlaygroundResult
  readonly summary: ExplainSummary | undefined
  readonly route: RouteReport | undefined
  readonly mode: Mode
}) {
  const { o, lookupO } = useObserveText()
  const traceId = (result.body["trace_id"] ?? result.body["pack_id"]) as string | undefined
  const tokens = result.body["tokens_used"] as number | undefined
  const budget = result.body["budget_tokens"] as number | undefined
  return (
    <section className="panel pg-summary" aria-label={o("pg.results")}>
      <dl className="pg-facts">
        <div><dt>{o("pg.latency")}</dt><dd className="num">{result.ms} ms</dd></div>
        {traceId !== undefined && <div><dt>{o("pg.trace")}</dt><dd><code>{traceId}</code> <CopyButton value={traceId} /></dd></div>}
        {result.requestId !== undefined && <div><dt>{o("pg.request")}</dt><dd><code>{result.requestId}</code></dd></div>}
        {mode === "context" && tokens !== undefined && budget !== undefined && <div><dt>Token</dt><dd className="num">{o("pg.tokens", { used: tokens, budget })}</dd></div>}
        {summary !== undefined && (
          <>
            <div><dt>{o("pg.terms")}</dt><dd className="obs-chips">{summary.terms.map((term) => <Chip key={term} tone="accent">{term}</Chip>)}</dd></div>
            <div><dt>{o("pg.candidates")}</dt><dd className="obs-chips">
              {summary.candidates.map((candidate) => <Chip key={candidate.branch}>{lookupO(`branch.${candidate.branch}`, candidate.branch)} {candidate.count}</Chip>)}
              <span className="muted small">{o("pg.fused")} {summary.fused_count}</span>
            </dd></div>
            <div><dt>{o("pg.rerankPool")}</dt><dd className="num">{summary.rerank.pool} · {o("pg.belowFloor")} {summary.rerank.below_floor}</dd></div>
            {summary.clauses !== undefined && <div><dt>{o("pg.clauses")}</dt><dd>{summary.clauses.join(" / ")}</dd></div>}
          </>
        )}
        {route !== undefined && (
          <>
            <div><dt>{o("pg.rules")}</dt><dd className="obs-chips">{route.rules_fired.map((rule) => <code key={rule} className="obs-chip">{rule}</code>)}</dd></div>
            <div><dt>{o("pg.sources")}</dt><dd className="obs-chips">{route.sources.map((source) => <Chip key={source.source}>{source.source} {source.picked}/{source.picked + source.omitted} · {source.why}</Chip>)}</dd></div>
          </>
        )}
      </dl>
      {result.body["partial"] === true && <p className="note note-warning small">{o("pg.partial")}</p>}
      {summary !== undefined && !summary.rerank.applied && mode !== "context" && <p className="muted small">{o("pg.rerankOff")}</p>}
    </section>
  )
}

function AnswerView({ text, streaming, citations, sentences, onCite }: {
  readonly text: string
  /** 回答还在流式到达。 */
  readonly streaming: boolean
  readonly citations: ReadonlySet<string>
  readonly sentences: ExplainSummary["sentences"]
  readonly onCite: (id: string) => void
}) {
  const { o } = useObserveText()
  return (
    <section className="panel stack pg-answer" aria-live="polite">
      <h2>{o("pg.answer")}</h2>
      <Markdown text={text} streaming={streaming} className="pg-answer-text" renderCite={(id, key) => (
        <a key={key} href={`#hit-${id}`} className={`pg-cite-link${citations.has(id) ? "" : " is-unknown"}`}
          onClick={(event) => { event.preventDefault(); onCite(id) }}>[{id}]</a>
      )} />
      {sentences !== undefined && sentences.length > 0 && (
        <div className="table-wrap">
          <table className="pg-sentences">
            <caption className="sr-only">{o("pg.sentences")}</caption>
            <thead><tr><th scope="col">{o("pg.sentences")}</th><th scope="col">{o("pg.evidence")}</th></tr></thead>
            <tbody>
              {sentences.map((sentence, index) => (
                <tr key={index}>
                  <td className="prose-cell">{sentence.text.replaceAll(/\s*\[c[1-9]\d*\]/gu, "")}</td>
                  <td className="nowrap">{sentence.citation_ids.map((id) => (
                    <a key={id} href={`#hit-${id}`} className="pg-cite-link" onClick={(event) => { event.preventDefault(); onCite(id) }}>{id}</a>
                  ))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

/** 打开引文所在的那一版正文，引文标出来。窄屏从底部升起，Esc 关。 */
function VersionPanel({ apiUrl, apiKey, hit, onClose }: { readonly apiUrl: string; readonly apiKey: string; readonly hit: ResultHit; readonly onClose: () => void }) {
  const { o } = useObserveText()
  const errorText = useErrorText()
  const [content, setContent] = useState<string | undefined>(undefined)
  const [error, setError] = useState("")
  const panel = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    readVersionText(apiUrl, apiKey, hit.entry_id, hit.version_id, controller.signal)
      .then(setContent).catch((caught: unknown) => { if (!controller.signal.aborted) setError(errorText(caught)) })
    return () => { controller.abort() }
  }, [apiUrl, apiKey, hit.entry_id, hit.version_id, errorText])
  useEffect(() => { panel.current?.focus() }, [])
  useEffect(() => { mark.current?.scrollIntoView({ block: "center" }) }, [content])
  const span = content === undefined || hit.text === undefined ? undefined : quoteSpan(content, hit.text)
  return (
    <div className="pg-version" role="dialog" aria-modal="false" aria-labelledby="pg-version-title" tabIndex={-1} ref={panel}
      onKeyDown={(event) => { if (event.key === "Escape") onClose() }}>
      <header className="pg-version-head">
        <h2 id="pg-version-title">{hit.path ?? hit.title}</h2>
        <button type="button" className="button button-small button-quiet" onClick={onClose}>{o("pg.closeVersion")}</button>
      </header>
      <p className="muted small"><code>{hit.version_id}</code></p>
      <ErrorNote>{error}</ErrorNote>
      {content === undefined && error === "" && <p className="muted" role="status">{o("pg.versionLoading")}</p>}
      {content !== undefined && span === undefined && hit.text !== undefined && <p className="note small">{o("pg.quoteMissing")}</p>}
      {content !== undefined && (
        <pre className="pg-version-text" tabIndex={0}>
          {span === undefined ? content : <>{content.slice(0, span[0])}<mark ref={mark}>{content.slice(span[0], span[1])}</mark>{content.slice(span[1])}</>}
        </pre>
      )}
    </div>
  )
}

function initialTrace(): string | undefined {
  try {
    return new URL(location.href).searchParams.get("trace") ?? undefined
  } catch {
    return undefined
  }
}

/** `embedded`: shown as a tab of the Context page, which has the page title; no header of its own. */
export function Playground({ api, session, embedded = false }: { readonly api: Api; readonly session: Session; readonly embedded?: boolean }) {
  const { o, language } = useObserveText()
  const errorText = useErrorText()
  const [form, setForm] = useState<PlaygroundForm>(EMPTY_FORM)
  const [apiKey, setApiKey] = useState(playgroundKey())
  // 默认用登录会话跑；“使用 API Key”是高级选项，打开时只用那把 Key。
  const [useKey, setUseKey] = useState(playgroundKey() !== undefined)
  const runKey = useKey ? apiKey : undefined
  // The shared Space list (`space-store.ts`): drawn from the kept copy at once, so the Space choices do not appear late.
  const spaces: readonly Space[] = useSpaces(api).spaces ?? []
  const [problem, setProblem] = useState<FormProblem | undefined>(undefined)
  const [result, setResult] = useState<PlaygroundResult | undefined>(undefined)
  const [resultMode, setResultMode] = useState<Mode>("search")
  const [streamed, setStreamed] = useState("")
  const [running, setRunning] = useState(false)
  const [error, setError] = useState("")
  const [traceNote, setTraceNote] = useState<{ readonly id: string; readonly hasQuery: boolean } | undefined>(undefined)
  const [recent, setRecent] = useState<readonly RecentQuery[]>(() => readRecent(storage()))
  const [open, setOpen] = useState<ResultHit | undefined>(undefined)
  const [focusCite, setFocusCite] = useState<string | undefined>(undefined)
  const [codeTab, setCodeTab] = useState<"curl" | "typescript" | "python">("curl")
  const controller = useRef<AbortController | undefined>(undefined)
  const queryId = useId()
  const set = useCallback((patch: Partial<PlaygroundForm>) => { setForm((current) => ({ ...current, ...patch })) }, [])

  // 从请求日志点“在测试台中打开”进来：按轨迹号读回模式和问题（只有 search 的轨迹存了问题）。读完把地址栏擦掉，
  // 之后换语言重跑这一段时就什么都不做。
  useEffect(() => {
    const trace = initialTrace()
    if (trace === undefined) return
    history.replaceState(history.state, "", location.pathname === "/playground" ? "/context" : location.pathname)
    api.retrievalTrace(trace).then((found) => {
      setForm((current) => ({ ...current, mode: found.kind, query: found.query ?? current.query }))
      setTraceNote({ id: trace, hasQuery: found.query !== undefined })
    }).catch((caught: unknown) => { setError(errorText(caught)) })
  }, [api, errorText])

  const built = useMemo(() => buildRequest(form), [form])
  const code = useMemo(() => built.ok ? snippets(api.baseUrl, form.mode, built.body) : undefined, [built, form.mode, api.baseUrl])

  const run = useCallback(async () => {
    if (!built.ok) {
      setProblem(built.problem)
      return
    }
    setProblem(undefined)
    const key = useKey ? playgroundKey() : undefined
    if (useKey && key === undefined) return
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    setRunning(true)
    setError("")
    setStreamed("")
    setResult(undefined)
    setOpen(undefined)
    setResultMode(form.mode)
    try {
      const outcome = await runRetrieval(api.baseUrl, built.path, built.body, {
        key, signal: current.signal, fetchImpl: api.fetch,
        ...(form.mode === "answer" && form.stream ? {
          stream: {
            onStart: () => undefined,
            onDelta: (text: string) => { setStreamed((before) => before + text) },
            onReplace: () => { setStreamed("") },
          },
        } : {}),
      })
      setResult(outcome)
      setRecent(rememberRecent(storage(), { mode: form.mode, query: form.query.trim(), spaceIds: form.spaceIds, at: new Date().toISOString() }))
    } catch (caught) {
      if (!current.signal.aborted) setError(caught instanceof ApiError ? `${errorText(caught)} (${caught.code})` : errorText(caught))
    } finally {
      if (controller.current === current) {
        setRunning(false)
        controller.current = undefined
      }
    }
  }, [api.baseUrl, api.fetch, built, errorText, form.mode, form.query, form.spaceIds, form.stream, useKey])

  useEffect(() => () => { controller.current?.abort() }, [])

  const onQueryKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void run()
    }
  }

  const hits = result === undefined ? [] : hitsOf(resultMode, result.body)
  const summary = result === undefined ? undefined : summaryOf(result.body)
  const route = result === undefined ? undefined : routeOf(result.body)
  const cited = new Set(resultMode === "answer" && result !== undefined
    ? ((result.body["citations"] as readonly ResultHit[] | undefined) ?? []).map((citation) => citation.citation_id) : [])
  const answerText = result === undefined ? streamed : (result.body["answer"] as string | undefined) ?? ""
  const status = result?.body["status"] as string | undefined
  const rendered = (result?.body["rendered"] as { text?: string } | undefined)?.text

  const cite = (id: string) => {
    setFocusCite(id)
    document.getElementById(`hit-${id}`)?.focus()
  }

  return (
    <>
      {!embedded && <PageHeader title={o("pg.title")} subtitle={o("pg.subtitle")} />}
      <section className="pg-advanced" aria-label={o("pg.useKey")}>
        <label className="check">
          <input type="checkbox" checked={useKey} aria-describedby="pg-use-key-hint" onChange={(event) => { setUseKey(event.target.checked) }} />
          <span className="small">{o("pg.useKey")}</span>
        </label>
        <p className="muted small" id="pg-use-key-hint">{o("pg.useKeyHint")}</p>
        {useKey && <KeyBar api={api} session={session} onKey={setApiKey} />}
      </section>
      <div className="pg-layout">
        <form className="panel stack pg-form" aria-labelledby={`${queryId}-label`} onSubmit={(event) => { event.preventDefault(); void run() }}>
          <fieldset className="field">
            <legend>{o("pg.mode")}</legend>
            <div className="choice" role="radiogroup">
              {MODES.map((mode) => (
                <label key={mode}>
                  <input type="radio" name="pg-mode" value={mode} checked={form.mode === mode} onChange={() => { set({ mode }) }} />
                  {o(`mode.${mode}` as ObserveKey)}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="field" htmlFor={queryId}>
            <span id={`${queryId}-label`}>{o(`pg.query.${form.mode}` as ObserveKey)}</span>
            <textarea id={queryId} className="pg-query" rows={3} value={form.query} spellCheck={false}
              placeholder={o(`pg.queryPlaceholder.${form.mode}` as ObserveKey)}
              aria-invalid={problem?.field === "query" ? true : undefined}
              aria-describedby={`${queryId}-hint`}
              onKeyDown={onQueryKey} onChange={(event) => { set({ query: event.target.value }) }} />
            <span className="field-hint" id={`${queryId}-hint`}>{problem?.field === "query" ? o("pg.problem.required") : o("pg.shortcut")}</span>
          </label>
          {spaces.length > 0 && (
            <fieldset className="field">
              <legend>{o("pg.spaces")}</legend>
              <div className="pg-spaces">
                <Check label={o("pg.spacesAll")} checked={form.spaceIds.length === 0} onChange={(all) => { if (all) set({ spaceIds: [] }) }} />
                {spaces.map((space) => (
                  <Check key={space.id} label={space.name} checked={form.spaceIds.includes(space.id)}
                    onChange={(on) => { set({ spaceIds: on ? [...form.spaceIds, space.id] : form.spaceIds.filter((id) => id !== space.id) }) }} />
                ))}
              </div>
            </fieldset>
          )}
          <Options form={form} set={set} problem={problem} />
          <div className="row">
            <button type="submit" className="button button-primary" disabled={(useKey && apiKey === undefined) || running}>{running ? o("pg.running") : o("pg.run")}</button>
            {running && <button type="button" className="button button-quiet" onClick={() => { controller.current?.abort(); setRunning(false) }}>{o("pg.stop")}</button>}
          </div>
          {traceNote !== undefined && <p className="muted small" role="status">{traceNote.hasQuery ? o("pg.fromTrace", { id: traceNote.id }) : o("pg.traceNoQuery")}</p>}
        </form>
        <aside className="pg-side stack">
          <section className="panel stack">
            <h2>{o("pg.recent")}</h2>
            {recent.length === 0 ? <p className="muted small">{o("pg.recentEmpty")}</p> : (
              <ul className="pg-recent">
                {recent.map((item) => (
                  <li key={`${item.mode}:${item.query}:${item.at}`}>
                    <button type="button" className="pg-recent-item" onClick={() => { set({ mode: item.mode, query: item.query, spaceIds: item.spaceIds }) }}>
                      <span className="pg-recent-mode">{o(`mode.${item.mode}` as ObserveKey)}</span>
                      <span className="pg-recent-query">{item.query}</span>
                      <span className="muted small">{formatDateTime(item.at, language)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {code !== undefined && (
            <section className="stack pg-code" aria-label={o("pg.code")}>
              <div className="choice" role="radiogroup" aria-label={o("pg.code")}>
                {(["curl", "typescript", "python"] as const).map((tab) => (
                  <label key={tab}>
                    <input type="radio" name="pg-code" value={tab} checked={codeTab === tab} onChange={() => { setCodeTab(tab) }} />
                    {tab === "curl" ? "curl" : tab === "typescript" ? "TypeScript" : "Python"}
                  </label>
                ))}
              </div>
              <CodeBlock code={code[codeTab]} label={codeTab === "curl" ? "shell" : codeTab} />
            </section>
          )}
        </aside>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {result !== undefined && <Summary result={result} summary={summary} route={route} mode={resultMode} />}
      {result !== undefined && resultMode === "context" && Array.isArray(result.body["items"]) && route !== undefined && (
        <ContextStrip pack={{
          items: result.body["items"] as Pack["items"], route,
          tokens_used: Number(result.body["tokens_used"] ?? 0), budget_tokens: Number(result.body["budget_tokens"] ?? 0),
        }} />
      )}
      {resultMode === "answer" && (running || result !== undefined) && (
        status === "abstained"
          ? <p className="note">{o("pg.abstained", { reason: String(result?.body["reason"] ?? "") })}</p>
          : answerText !== "" && <AnswerView text={answerText} streaming={result === undefined} citations={new Set(hits.map((hit) => hit.citation_id))} sentences={summary?.sentences} onCite={cite} />
      )}
      {rendered !== undefined && <CodeBlock code={rendered} label={o("pg.rendered")} wrap />}
      {result !== undefined && (
        <section className="stack" aria-label={resultMode === "answer" ? o("pg.evidence") : o("pg.results")}>
          <h2 className="section-title">{resultMode === "answer" ? o("pg.evidence") : o("pg.results")} <span className="muted num">{hits.length}</span></h2>
          {hits.length === 0 ? <p className="empty muted">{o("pg.noResults")}</p> : hits.map((hit, index) => (
            <HitCard key={`${hit.citation_id}:${hit.entry_id}`} hit={hit} rank={index + 1} terms={summary?.terms ?? []}
              cited={cited.has(hit.citation_id)} onOpen={runKey === undefined ? undefined : setOpen} focused={focusCite === hit.citation_id} />
          ))}
        </section>
      )}
      {open !== undefined && runKey !== undefined && <VersionPanel apiUrl={api.baseUrl} apiKey={runKey} hit={open} onClose={() => { setOpen(undefined) }} />}
    </>
  )
}
