/**
 * The Context page's Test requests tab: search, context and answer requests run as the signed-in user (or, under
 * Options, with an API key), the code that makes the same request, and why each result came back. Codes from the
 * server (branches, rules, reasons) are shown in words with a generic fallback; ids only on copy buttons named after
 * the id or under "Technical details".
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"

import { managesTeam, type Api, type Session } from "../api.ts"
import { localeOf, useI18n } from "../i18n.ts"
import { formatPlainDate } from "../knowledge-model.ts"
import { ContextStrip, ruleLabel, sourceLabel, whyLabel, type Pack } from "../layers/ContextStrip.tsx"
import { Disclosure } from "../layers/Disclosure.tsx"
import { useLayerText } from "../layers/strings.ts"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { holdPlaygroundKey, playgroundKey, readVersionText, runRetrieval, type PlaygroundResult } from "../observe/playground-api.ts"
import {
  buildRequest, EMPTY_FORM, forgetRecentExcept, hitsOf, MODES, PURPOSES, quoteSpan, readRecent, recentKey, rememberRecent, routeOf,
  SOURCES, snippets, summaryOf, TIERS, type FormProblem, type Mode, type PlaygroundForm, type RecentQuery,
} from "../observe/playground-model.ts"
import { AnswerView } from "../observe/AnswerView.tsx"
import { Markdown } from "../observe/Markdown.tsx"
import { useObserveText, type ObserveKey } from "../observe/strings.ts"
import type { ExplainSummary, HitExplain, ResultHit, RouteReport } from "../observe/types.ts"
import { loadSpaces, onSpaceAccountChange, spaceStoreOwner, useSpaces } from "../space-store.ts"
import { CodeBlock, CopyButton, ErrorNote, Skeleton, Time, useErrorText } from "../ui.tsx"
import type { InspectRequest } from "./Context.tsx"
import { useChain } from "./SourceChain.tsx"

const TEST_KEY_DAYS = 7
/** sessionStorage: the id (never the token) of the test key this tab created last, per account. */
const TEST_KEY_SLOT = "mirabase-console-context-test-key"
/** More Spaces than this get a filter above the list. */
const SPACE_FILTER_FROM = 8

/** A request handed over from Inspect context; `seq` changes on every handover, so the same request can come twice. */
export type TestHandoff = InspectRequest & { readonly seq: number }

function localStore(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage
  } catch {
    return undefined
  }
}

function sessionStore(): Storage | undefined {
  try {
    return typeof sessionStorage === "undefined" ? undefined : sessionStorage
  } catch {
    return undefined
  }
}

// Another account (sign-out, an account switch) never sees this one's recent queries or uses its key.
onSpaceAccountChange(() => {
  forgetRecentExcept(localStore(), spaceStoreOwner())
  holdPlaygroundKey(undefined)
})

/** Today in the browser's time zone, `YYYY-MM-DD`: the date in a test key's name. */
function localDay(now = new Date()): string {
  return `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
}

const QUESTION_FIELD: Readonly<Record<Mode, string>> = { search: "query", context: "task", answer: "question" }

/**
 * The API key of this tab: pasted, or a 7-day test key with read and answer access created here. The token stays in
 * this tab's memory; the id of the test key is kept for the tab, so creating another revokes the previous one.
 */
function KeyBar({ api, session, onKey }: { readonly api: Api; readonly session: Session; readonly onKey: (key: string | undefined) => void }) {
  const { o } = useObserveText()
  const [draft, setDraft] = useState("")
  const [held, setHeld] = useState(playgroundKey())
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<string | undefined>(undefined)
  const [error, setError] = useState<unknown>(undefined)
  const inputId = useId()
  const use = (key: string | undefined) => {
    holdPlaygroundKey(key)
    setHeld(playgroundKey())
    onKey(playgroundKey())
    setDraft("")
  }
  const create = async () => {
    setBusy(true)
    setError(undefined)
    const store = sessionStore()
    const slot = `${TEST_KEY_SLOT}:${spaceStoreOwner()}`
    let previous: string | undefined
    try {
      previous = store?.getItem(slot) ?? undefined
    } catch {
      previous = undefined
    }
    try {
      const name = o("pg.keyName", { date: localDay() })
      const issued = await api.createKey({
        actor_id: session.principal_id, name, grant_capabilities: ["knowledge:read", "knowledge:answer"],
        expires_at: new Date(Date.now() + TEST_KEY_DAYS * 86_400_000).toISOString(),
      })
      try {
        store?.setItem(slot, issued.id)
      } catch {
        // Without storage the next test key cannot revoke this one; it still expires in 7 days.
      }
      if (previous !== undefined && previous !== issued.id) api.revokeKey(previous).catch(() => undefined)
      if (issued.token !== undefined) {
        use(issued.token)
        setCreated(name)
      }
    } catch (caught) {
      setError(caught)
    } finally {
      setBusy(false)
    }
  }
  if (held !== undefined) {
    return (
      <div className="pg-key pg-key-held" role="status">
        <span className="pixel pixel-ok" aria-hidden="true" />
        <span>{o("pg.keyHeld", { prefix: held.slice(0, 12) })}</span>
        <button type="button" className="button button-small button-quiet" onClick={() => { use(undefined); setCreated(undefined) }}>{o("pg.keyClear")}</button>
        {created !== undefined && (
          <p className="muted small pg-key-note">{o("pg.keyCreated", { name: created })} <NextLink href="/keys">{o("pg.keyManage")}</NextLink></p>
        )}
      </div>
    )
  }
  return (
    <div className="stack pg-key">
      <p className="small" id={`${inputId}-label`}>{managesTeam(session) ? o("pg.keyNeeded") : o("pg.keyMember")}</p>
      <div className="row pg-key-form">
        <label className="field pg-key-field">
          <span>{o("pg.key")}</span>
          <input
            id={inputId} type="password" autoComplete="off" spellCheck={false} placeholder={o("pg.keyPlaceholder")} value={draft}
            onChange={(event) => { setDraft(event.target.value) }}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (draft.trim() !== "") use(draft) } }}
          />
        </label>
        <button type="button" className="button" disabled={draft.trim() === ""} onClick={() => { use(draft) }}>{o("pg.keyUse")}</button>
        {managesTeam(session) && (
          <button type="button" className="button button-quiet" disabled={busy} aria-busy={busy || undefined} onClick={() => { void create() }}>{o("pg.keyCreate")}</button>
        )}
      </div>
      <ErrorNote error={error} />
    </div>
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

function Check({ label, title, checked, onChange }: {
  readonly label: string
  /** The full text where the label is cut to one line (a long Space name). */
  readonly title?: string
  readonly checked: boolean
  readonly onChange: (value: boolean) => void
}) {
  return (
    <label className="check" title={title}>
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

function Options({ form, set, problem, keySection, keyOn }: {
  readonly form: PlaygroundForm
  readonly set: (patch: Partial<PlaygroundForm>) => void
  readonly problem: FormProblem | undefined
  /** The "Use an API key" option: an advanced choice, so it sits here and not above the form. */
  readonly keySection: ReactNode
  readonly keyOn: boolean
}) {
  const { o } = useObserveText()
  const { t } = useI18n()
  const { lookupL } = useLayerText()
  const p = (field: FormProblem["field"]) => problemText(o, problem, field)
  return (
    <details className="pg-options" open={keyOn || (problem !== undefined && problem.field !== "query" && problem.field !== "spaceIds")}>
      <summary>{o("pg.options")}{keyOn && <span className="muted"> · {o("pg.useKey")}</span>}</summary>
      <div className="pg-options-body">
        {keySection}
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
                options={[["", o("pg.default")], ...TIERS.map((tier) => [tier, t(`kn.tier.${tier}`)] as const)]} />
              <Select label={o("pg.purpose")} value={form.purpose} onChange={(purpose) => { set({ purpose }) }}
                options={[["", o("pg.default")], ...PURPOSES.map((purpose) => [purpose, o(`pg.purpose.${purpose}`)] as const)]} />
              <TextField label={t("kn.inspect.budget")} value={form.budgetTokens} inputMode="numeric" problem={p("budgetTokens")} onChange={(budgetTokens) => { set({ budgetTokens }) }} />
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
                <TextField key={source} label={sourceLabel(source, lookupL)} value={form.weights[source] ?? ""} inputMode="decimal" placeholder="0–1"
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

function Chip({ children, tone, title }: { readonly children: ReactNode; readonly tone?: "strong" | "muted" | "accent"; readonly title?: string }) {
  return <span className={`obs-chip${tone === undefined ? "" : ` obs-chip-${tone}`}`} title={title}>{children}</span>
}

function ExplainRows({ explain }: { readonly explain: HitExplain }) {
  const { o, lookupO } = useObserveText()
  const before = explain.fused?.rank
  const after = explain.rerank?.rank
  const lexical = explain.lexical === undefined ? "" : lookupO(`lexical.${explain.lexical}`, "")
  return (
    <dl className="pg-explain">
      {(before !== undefined || after !== undefined) && (
        <><dt>{o("pg.beforeAfter")}</dt><dd>
          <span className="num">{before === undefined ? "—" : `#${String(before)}`}</span>
          <span aria-hidden="true"> → </span>
          <span className="num">{after === undefined ? "—" : `#${String(after)}`}</span>
        </dd></>
      )}
      {explain.found_by.length > 0 && (
        <><dt>{o("pg.foundBy")}</dt><dd className="obs-chips">
          {explain.found_by.map((found) => <Chip key={found.branch} title={found.branch}>{lookupO(`branch.${found.branch}`, o("branch.other"))} #{found.rank}</Chip>)}
        </dd></>
      )}
      {explain.matched_terms !== undefined && (
        <><dt>{o("pg.matched")}</dt><dd className="obs-chips">
          {explain.matched_terms.map((term) => <Chip key={term} tone="accent">{term}</Chip>)}
          {lexical !== "" && <span className="muted small">{lexical}</span>}
        </dd></>
      )}
      {explain.admitted_by !== undefined && <><dt>{o("pg.admitted")}</dt><dd title={explain.admitted_by}>{lookupO(`admit.${explain.admitted_by}`, o("admit.other"))}</dd></>}
      {(explain.boosts !== undefined || explain.computed_table === true) && (
        <><dt>{o("pg.boosts")}</dt><dd className="obs-chips">
          {(explain.boosts ?? []).map((boost) => <Chip key={boost} tone="strong" title={boost}>{
            boost === "newest_first" ? o("boost.newest_first", { date: explain.reordered_by_date ?? "" }) : lookupO(`boost.${boost}`, o("boost.other"))
          }</Chip>)}
          {explain.computed_table === true && <Chip tone="strong">{o("boost.computed")}</Chip>}
        </dd></>
      )}
    </dl>
  )
}

/** Where a hit came from, in words: its source (Knowledge, Files, Memory) or its type (File, Web page, Conversation). */
function hitOrigin(hit: ResultHit, lookupL: (key: string, fallback: string) => string, lookupO: (key: string, fallback: string) => string): string | undefined {
  if (hit.source !== undefined) return sourceLabel(hit.source, lookupL)
  if (hit.source_type !== undefined) return lookupO(`pg.sourceType.${hit.source_type}`, "") || undefined
  return undefined
}

function HitCard({ hit, rank, terms, cited, onOpen, focused }: {
  readonly hit: ResultHit
  readonly rank: number
  readonly terms: readonly string[]
  readonly cited: boolean
  /** Only with an API key: a version's full text is read with the key. Without one, the hit opens its sources. */
  readonly onOpen: ((hit: ResultHit) => void) | undefined
  readonly focused: boolean
}) {
  const { o, lookupO, language } = useObserveText()
  const { lookupL } = useLayerText()
  const chain = useChain()
  const where = hit.path ?? hit.url ?? hit.title
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { if (focused) ref.current?.scrollIntoView({ block: "nearest" }) }, [focused])
  const origin = hitOrigin(hit, lookupL, lookupO)
  const freshness = hit.freshness === undefined ? "" : lookupO(`pg.freshness.${hit.index_failed === true ? "index_failed" : hit.freshness}`, "")
  const statedFrom = hit.stated_date_from === undefined ? "" : lookupO(`pg.statedFrom.${hit.stated_date_from}`, "")
  const meta: ReactNode[] = []
  if (origin !== undefined) meta.push(<span key="origin">{origin}</span>)
  if (hit.occurred_at !== undefined) meta.push(<span key="occurred">{o("pg.occurred")} <Time value={hit.occurred_at} /></span>)
  if (hit.stated_date !== undefined) meta.push(<span key="stated">{o("pg.stated")} {formatPlainDate(hit.stated_date, language)}{statedFrom === "" ? "" : ` (${statedFrom})`}</span>)
  if (hit.modified_at !== undefined) meta.push(<span key="modified">{o("pg.modified")} <Time value={hit.modified_at} /></span>)
  return (
    <article className={`pg-hit${focused ? " pg-hit-focused" : ""}`} id={`hit-${hit.citation_id}`} ref={ref} tabIndex={-1} aria-label={`${hit.citation_id} ${where}`}>
      <header className="pg-hit-head">
        <span className="pg-rank num" aria-label={o("pg.rank")}>{String(rank).padStart(2, "0")}</span>
        <code className="pg-cite">{hit.citation_id}</code>
        <span className="pg-where" title={where}>{where}</span>
        {cited && <Chip tone="strong">{o("pg.cited")}</Chip>}
        {freshness !== "" && <Chip>{freshness}</Chip>}
        <span className="pg-score num">
          {hit.explain?.rerank !== undefined ? hit.explain.rerank.score.toFixed(3) : hit.score?.toFixed(3) ?? ""}
        </span>
      </header>
      {meta.length > 0 && <p className="pg-meta small muted">{meta.flatMap((part, index) => (index === 0 ? [part] : [<span key={`sep-${String(index)}`} aria-hidden="true"> · </span>, part]))}</p>}
      {hit.text !== undefined && <blockquote className="pg-text" aria-label={o("pg.quote")}><Markdown text={hit.text} terms={[...terms, ...(hit.explain?.matched_terms ?? [])]} className="md-compact" /></blockquote>}
      {hit.memory !== undefined && <p className="small pg-memory"><strong>{o("pg.memory")}</strong> {hit.memory.text}</p>}
      {hit.explain !== undefined && <ExplainRows explain={hit.explain} />}
      <div className="row">
        {onOpen === undefined
          ? <button type="button" className="button button-small button-quiet" onClick={() => { chain.open({ kind: "file", entryId: hit.entry_id, label: where }) }}>{o("pg.showSources")}</button>
          : <button type="button" className="button button-small button-quiet" onClick={() => { onOpen(hit) }}>{o("pg.openVersion")}</button>}
        <CopyButton value={hit.entry_id} label={o("pg.copyFileId")} />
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
  const { o, language, lookupO } = useObserveText()
  const { lookupL } = useLayerText()
  const traceId = (result.body["trace_id"] ?? result.body["pack_id"]) as string | undefined
  const tokens = result.body["tokens_used"] as number | undefined
  const budget = result.body["budget_tokens"] as number | undefined
  return (
    <section className="panel pg-summary" aria-label={o("pg.results")}>
      <dl className="pg-facts">
        <div><dt>{o("pg.latency")}</dt><dd className="num">{result.ms} ms</dd></div>
        {mode === "context" && tokens !== undefined && budget !== undefined && <div><dt>{o("pg.tokensLabel")}</dt><dd className="num">{o("pg.tokens", { used: tokens.toLocaleString(localeOf(language)), budget: budget.toLocaleString(localeOf(language)) })}</dd></div>}
        {summary !== undefined && (
          <>
            <div><dt>{o("pg.terms")}</dt><dd className="obs-chips">{summary.terms.map((term) => <Chip key={term} tone="accent">{term}</Chip>)}</dd></div>
            <div><dt>{o("pg.candidates")}</dt><dd className="obs-chips">
              {summary.candidates.map((candidate) => <Chip key={candidate.branch} title={candidate.branch}>{lookupO(`branch.${candidate.branch}`, o("branch.other"))} {candidate.count}</Chip>)}
              <span className="muted small" title={o("pg.fused.title")}>{o("pg.fused")} {summary.fused_count}</span>
            </dd></div>
            <div><dt title={o("pg.rerankPool.title")}>{o("pg.rerankPool")}</dt><dd className="num">{summary.rerank.pool} · <span title={o("pg.belowFloor.title")}>{o("pg.belowFloor")} {summary.rerank.below_floor}</span></dd></div>
            {summary.clauses !== undefined && <div><dt>{o("pg.clauses")}</dt><dd>{summary.clauses.join(" / ")}</dd></div>}
          </>
        )}
        {route !== undefined && (
          <>
            <div><dt>{o("pg.rules")}</dt><dd className="obs-chips">{route.rules_fired.map((rule) => <Chip key={rule} title={rule}>{ruleLabel(rule, lookupL)}</Chip>)}</dd></div>
            <div><dt>{o("pg.sources")}</dt><dd className="obs-chips">{route.sources.map((source) => (
              <Chip key={source.source} title={`${source.source} · ${source.why}`}>
                {sourceLabel(source.source, lookupL)} {source.picked}/{source.picked + source.omitted} · {whyLabel(source.why, lookupL)}
              </Chip>
            ))}</dd></div>
          </>
        )}
      </dl>
      {(traceId !== undefined || result.requestId !== undefined) && (
        <Disclosure label={o("pg.technical")}>
          <dl className="pg-facts">
            {traceId !== undefined && <div><dt>{o("pg.trace")}</dt><dd><code>{traceId}</code> <CopyButton value={traceId} /></dd></div>}
            {result.requestId !== undefined && <div><dt>{o("pg.request")}</dt><dd><code>{result.requestId}</code> <CopyButton value={result.requestId} /></dd></div>}
          </dl>
        </Disclosure>
      )}
      {result.body["partial"] === true && <p className="note note-warning small">{o("pg.partial")}</p>}
      {summary !== undefined && !summary.rerank.applied && mode !== "context" && <p className="muted small">{o("pg.rerankOff")}</p>}
    </section>
  )
}

/** The version a citation was taken from, with the quote marked. On a narrow screen it rises from the bottom; Esc closes it. */
function VersionPanel({ apiUrl, apiKey, hit, onClose }: { readonly apiUrl: string; readonly apiKey: string; readonly hit: ResultHit; readonly onClose: () => void }) {
  const { o } = useObserveText()
  const [content, setContent] = useState<string | undefined>(undefined)
  const [error, setError] = useState<unknown>(undefined)
  const panel = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    readVersionText(apiUrl, apiKey, hit.entry_id, hit.version_id, controller.signal)
      .then(setContent).catch((caught: unknown) => { if (!controller.signal.aborted) setError(caught) })
    return () => { controller.abort() }
  }, [apiUrl, apiKey, hit.entry_id, hit.version_id])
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
      <p className="row"><CopyButton value={hit.version_id} label={o("pg.copyVersionId")} /></p>
      <ErrorNote error={error} />
      {content === undefined && error === undefined && <p className="muted" role="status">{o("pg.versionLoading")}</p>}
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

type LoadedNote = { readonly from: "trace"; readonly hasQuery: boolean } | { readonly from: "inspect" }

/** The Space choice of a request: all readable Spaces, or the ticked ones (by default the page's current Space). */
function SpaceScope({ spaces, all, picked, problem, onAll, onPicked, loadError, onRetry }: {
  readonly spaces: readonly { readonly id: string; readonly name: string }[] | undefined
  /** The Space list could not be read: said here with Retry, in place of the skeleton. */
  readonly loadError?: string | undefined
  readonly onRetry?: (() => void) | undefined
  readonly all: boolean
  readonly picked: readonly string[]
  readonly problem: string | undefined
  readonly onAll: (all: boolean) => void
  readonly onPicked: (ids: readonly string[]) => void
}) {
  const { o } = useObserveText()
  const { t } = useI18n()
  const [filter, setFilter] = useState("")
  const name = useId()
  if (spaces === undefined && loadError !== undefined) {
    return (
      <fieldset className="field pg-scope">
        <legend>{o("pg.spaces")}</legend>
        <p className="small muted pg-scope-error">
          {loadError}{" "}
          {onRetry !== undefined && <button type="button" className="button button-small button-quiet" onClick={onRetry}>{t("common.retry")}</button>}
        </p>
      </fieldset>
    )
  }
  if (spaces === undefined) {
    return (
      <fieldset className="field pg-scope" aria-busy="true">
        <legend>{o("pg.spaces")}</legend>
        <Skeleton width={260} height={20} />
      </fieldset>
    )
  }
  if (spaces.length <= 1) {
    return (
      <fieldset className="field pg-scope">
        <legend>{o("pg.spaces")}</legend>
        <p className="small" title={spaces[0]?.name}>{spaces[0]?.name ?? "–"}</p>
      </fieldset>
    )
  }
  const wanted = filter.trim().toLowerCase()
  const shown = wanted === "" ? spaces : spaces.filter((space) => space.name.toLowerCase().includes(wanted))
  return (
    <fieldset className="field pg-scope">
      <legend>{o("pg.spaces")}</legend>
      <div className="choice">
        <label><input type="radio" name={name} checked={all} onChange={() => { onAll(true) }} />{o("pg.spacesAll")}</label>
        <label><input type="radio" name={name} checked={!all} onChange={() => { onAll(false) }} />{o("pg.spacesSelected")}</label>
      </div>
      {!all && (
        <div className="pg-space-pick">
          {spaces.length > SPACE_FILTER_FROM && (
            <input type="search" className="pg-space-filter" value={filter} placeholder={o("pg.spacesFilter")} aria-label={o("pg.spacesFilter")} onChange={(event) => { setFilter(event.target.value) }} />
          )}
          <div className="pg-spaces">
            {shown.map((space) => (
              <Check key={space.id} label={space.name} title={space.name} checked={picked.includes(space.id)}
                onChange={(on) => { onPicked(on ? [...picked, space.id] : picked.filter((id) => id !== space.id)) }} />
            ))}
          </div>
        </div>
      )}
      {problem !== undefined && <span className="field-error">{problem}</span>}
    </fieldset>
  )
}

export function Playground({ api, session, handoff, spacesErrorShown = false }: {
  readonly api: Api
  readonly session: Session
  readonly handoff?: TestHandoff | undefined
  /** The page already shows the Space list's error with Retry above the tabs: the scope only names it (ctx-dup-error). */
  readonly spacesErrorShown?: boolean
}) {
  const { o, lookupO } = useObserveText()
  const [form, setForm] = useState<PlaygroundForm>(EMPTY_FORM)
  const [apiKey, setApiKey] = useState(playgroundKey())
  // Requests run as the signed-in user by default; "Use an API key" (under Options) runs them with that key only.
  const [useKey, setUseKey] = useState(playgroundKey() !== undefined)
  const runKey = useKey ? apiKey : undefined
  // The shared Space list and current Space (`space-store.ts`), set by the page header's Space control.
  const shared = useSpaces(api)
  const errorText = useErrorText()
  const spaces = shared.spaces
  const currentId = shared.current?.id
  const [allSpaces, setAllSpaces] = useState(false)
  const [picked, setPicked] = useState<readonly string[]>(() => (currentId === undefined ? [] : [currentId]))
  // The selection follows the header's Space while it is just that Space.
  const followed = useRef<string | undefined>(currentId)
  useEffect(() => {
    if (currentId === undefined) return
    // Read the ref before queueing the update: React runs the updater later, after the ref has moved on.
    const previous = followed.current
    followed.current = currentId
    setPicked((now) => (now.length === 0 || (now.length === 1 && now[0] === previous) ? [currentId] : now))
  }, [currentId])
  const known = useMemo(() => (spaces === undefined ? undefined : new Set(spaces.map((space) => space.id))), [spaces])
  const spaceIds = useMemo<readonly string[]>(() => {
    if (spaces !== undefined && spaces.length === 1) return spaces.map((space) => space.id)
    if (allSpaces) return []
    return known === undefined ? picked : picked.filter((id) => known.has(id))
  }, [allSpaces, picked, known, spaces])
  const scopeMissing = !allSpaces && spaces !== undefined && spaces.length > 1 && spaceIds.length === 0
  const [problem, setProblem] = useState<FormProblem | undefined>(undefined)
  const [result, setResult] = useState<PlaygroundResult | undefined>(undefined)
  const [resultMode, setResultMode] = useState<Mode>("search")
  const [streamed, setStreamed] = useState("")
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<unknown>(undefined)
  const [loaded, setLoaded] = useState<LoadedNote | undefined>(undefined)
  const owner = spaceStoreOwner()
  const [recentTick, setRecentTick] = useState(0)
  const recent = useMemo<readonly RecentQuery[]>(() => readRecent(localStore(), recentKey(owner), known), [owner, known, recentTick])
  const [open, setOpen] = useState<ResultHit | undefined>(undefined)
  const [focusCite, setFocusCite] = useState<string | undefined>(undefined)
  const [codeTab, setCodeTab] = useState<"curl" | "typescript" | "python">("curl")
  const controller = useRef<AbortController | undefined>(undefined)
  const queryId = useId()
  const set = useCallback((patch: Partial<PlaygroundForm>) => { setForm((current) => ({ ...current, ...patch })) }, [])

  // From a request log ("Open in Context"): the trace gives the mode and, for searches only, the question. The address
  // is cleaned afterwards, so a later render does nothing.
  useEffect(() => {
    const trace = initialTrace()
    if (trace === undefined) return
    history.replaceState(history.state, "", location.pathname === "/playground" ? "/context" : location.pathname)
    api.retrievalTrace(trace).then((found) => {
      setForm((current) => ({ ...current, mode: found.kind, query: found.query ?? current.query }))
      setLoaded({ from: "trace", hasQuery: found.query !== undefined })
    }).catch((caught: unknown) => { setError(caught) })
  }, [api])

  // From Inspect context ("Test this request"): the same question, tier, budget and Space, as a context request.
  useEffect(() => {
    if (handoff === undefined) return
    setForm((current) => ({
      ...current, mode: "context", query: handoff.question, tier: handoff.tier,
      budgetTokens: handoff.budget === undefined ? "" : String(handoff.budget),
    }))
    setAllSpaces(false)
    setPicked([handoff.spaceId])
    followed.current = handoff.spaceId
    setProblem(undefined)
    setLoaded({ from: "inspect" })
  }, [handoff])

  const effective = useMemo<PlaygroundForm>(() => ({ ...form, spaceIds }), [form, spaceIds])
  const built = useMemo(() => buildRequest(effective), [effective])
  const placeholder = o(`pg.queryPlaceholder.${form.mode}` as ObserveKey)
  // The code panel is always drawn: an incomplete form shows the request with an example question.
  const code = useMemo(() => {
    if (built.ok) return snippets(api.baseUrl, form.mode, built.body)
    const example = buildRequest({ ...effective, query: effective.query.trim() === "" ? placeholder : effective.query })
    return snippets(api.baseUrl, form.mode, example.ok ? example.body : { [QUESTION_FIELD[form.mode]]: placeholder })
  }, [built, effective, form.mode, api.baseUrl, placeholder])

  const run = useCallback(async () => {
    if (scopeMissing) {
      setProblem({ field: "spaceIds", reason: "spaces" })
      return
    }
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
    setError(undefined)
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
      rememberRecent(localStore(), { mode: form.mode, query: form.query.trim(), spaceIds, at: new Date().toISOString() }, recentKey(owner))
      setRecentTick((tick) => tick + 1)
    } catch (caught) {
      if (!current.signal.aborted) setError(caught)
    } finally {
      if (controller.current === current) {
        setRunning(false)
        controller.current = undefined
      }
    }
  }, [api.baseUrl, api.fetch, built, form.mode, form.query, form.stream, useKey, scopeMissing, spaceIds, owner])

  useEffect(() => () => { controller.current?.abort() }, [])

  const onQueryKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      if (form.query.trim() !== "") void run()
    }
  }

  const applyRecent = (item: RecentQuery) => {
    set({ mode: item.mode, query: item.query })
    setAllSpaces(item.spaceIds.length === 0)
    if (item.spaceIds.length > 0) setPicked(item.spaceIds)
    setLoaded(undefined)
  }

  const hits = result === undefined ? [] : hitsOf(resultMode, result.body)
  const summary = result === undefined ? undefined : summaryOf(result.body)
  const route = result === undefined ? undefined : routeOf(result.body)
  const cited = new Set(resultMode === "answer" && result !== undefined
    ? ((result.body["citations"] as readonly ResultHit[] | undefined) ?? []).map((citation) => citation.citation_id) : [])
  const answerText = result === undefined ? streamed : (result.body["answer"] as string | undefined) ?? ""
  const status = result?.body["status"] as string | undefined
  const abstainReason = String(result?.body["reason"] ?? "")
  const rendered = (result?.body["rendered"] as { text?: string } | undefined)?.text

  const cite = (id: string) => {
    setFocusCite(id)
    document.getElementById(`hit-${id}`)?.focus()
  }

  const keySection = (
    <section className="pg-advanced" aria-label={o("pg.useKey")}>
      <label className="check">
        <input type="checkbox" checked={useKey} aria-describedby="pg-use-key-hint" onChange={(event) => { setUseKey(event.target.checked) }} />
        <span className="small">{o("pg.useKey")}</span>
      </label>
      <p className="muted small" id="pg-use-key-hint">{o("pg.useKeyHint")}</p>
      {useKey && <KeyBar api={api} session={session} onKey={setApiKey} />}
    </section>
  )

  return (
    <>
      <div className="pg-layout">
        <form className="panel stack pg-form" aria-labelledby={`${queryId}-label`} onSubmit={(event) => { event.preventDefault(); void run() }}>
          <fieldset className="field">
            <legend>{o("pg.mode")}</legend>
            <div className="pg-mode-row">
              <div className="choice" role="radiogroup">
                {MODES.map((mode) => (
                  <label key={mode}>
                    <input type="radio" name="pg-mode" value={mode} checked={form.mode === mode} onChange={() => { set({ mode }) }} />
                    {o(`mode.${mode}` as ObserveKey)}
                  </label>
                ))}
              </div>
              <Disclosure help label={o("pg.mode.help")} className="help-pop help-pop-end">
                <p>{o("pg.mode.help.search")}</p>
                <p>{o("pg.mode.help.context")}</p>
                <p>{o("pg.mode.help.answer")}</p>
              </Disclosure>
            </div>
          </fieldset>
          <label className="field" htmlFor={queryId}>
            <span id={`${queryId}-label`}>{o(`pg.query.${form.mode}` as ObserveKey)}</span>
            <textarea id={queryId} className="pg-query" rows={3} value={form.query} spellCheck={false}
              placeholder={placeholder}
              aria-invalid={problem?.field === "query" ? true : undefined}
              aria-describedby={`${queryId}-hint`}
              onKeyDown={onQueryKey} onChange={(event) => { set({ query: event.target.value }) }} />
            <span className="field-hint" id={`${queryId}-hint`}>{problem?.field === "query" ? o("pg.problem.required") : o("pg.shortcut")}</span>
          </label>
          <SpaceScope
            spaces={spaces} all={allSpaces} picked={picked}
            loadError={spaces === undefined && shared.error !== undefined ? (spacesErrorShown ? o("pg.spacesUnavailable") : errorText(shared.error)) : undefined}
            onRetry={spacesErrorShown ? undefined : () => { void loadSpaces(api, { force: true }).catch(() => undefined) }}
            problem={problem?.field === "spaceIds" ? o("pg.problem.spaces") : undefined}
            onAll={(all) => { setAllSpaces(all); setProblem(undefined) }}
            onPicked={(ids) => { setPicked(ids); setProblem(undefined) }}
          />
          <Options form={form} set={set} problem={problem} keySection={keySection} keyOn={useKey} />
          <div className="row">
            <button type="submit" className="button button-primary" disabled={form.query.trim() === "" || (useKey && apiKey === undefined) || running} aria-busy={running || undefined}>
              {o(`pg.run.${form.mode}` as ObserveKey)}
            </button>
            {running && <button type="button" className="button button-quiet" onClick={() => { controller.current?.abort(); setRunning(false) }}>{o("pg.stop")}</button>}
          </div>
          {loaded !== undefined && (
            <p className="muted small" role="status">
              {loaded.from === "inspect" ? o("pg.fromInspect") : loaded.hasQuery ? o("pg.fromTrace") : o("pg.traceNoQuery")}
            </p>
          )}
        </form>
        <aside className="pg-side stack">
          <section className="panel stack">
            <h2>{o("pg.recent")}</h2>
            {recent.length === 0 ? <p className="muted small">{o("pg.recentEmpty")}</p> : (
              <ul className="pg-recent">
                {recent.map((item) => (
                  <li key={`${item.mode}:${item.query}:${item.at}`}>
                    <button type="button" className="pg-recent-item" onClick={() => { applyRecent(item) }}>
                      <span className="pg-recent-mode">{o(`mode.${item.mode}` as ObserveKey)}</span>
                      <span className="pg-recent-query">{item.query}</span>
                      <span className="muted small"><Time value={item.at} /></span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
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
            {/* Drawn always, shown only while the form is incomplete, so the panel never changes height. */}
            <p className="muted small pg-code-note" data-shown={!built.ok || undefined} aria-hidden={built.ok || undefined}>{o("pg.codeNote")}</p>
          </section>
        </aside>
      </div>
      <ErrorNote error={error} />
      {result !== undefined && <Summary result={result} summary={summary} route={route} mode={resultMode} />}
      {result !== undefined && resultMode === "context" && Array.isArray(result.body["items"]) && route !== undefined && (
        <ContextStrip pack={{
          items: result.body["items"] as Pack["items"], route,
          tokens_used: Number(result.body["tokens_used"] ?? 0), budget_tokens: Number(result.body["budget_tokens"] ?? 0),
        }} />
      )}
      {resultMode === "answer" && (running || result !== undefined) && (
        status === "abstained"
          ? <p className="note">{o("pg.abstained", { reason: lookupO(`pg.abstain.${abstainReason}`, o("pg.abstain.other")) })}</p>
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
