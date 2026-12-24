/** One request: what the log holds of it and, for a retrieval, what its trace holds. */
import { useEffect, useMemo, useState, type ReactNode } from "react"

import { ApiError, type Api } from "../../api.ts"
import { localeOf, useI18n, useStrings } from "../../i18n.ts"
import { useLayerText } from "../../layers/strings.ts"
import { formatLatency, playgroundTarget } from "../../observe/logs-model.ts"
import { TIERS } from "../../observe/playground-model.ts"
import { useObserveText } from "../../observe/strings.ts"
import type { RequestLog, RetrievalTrace } from "../../observe/types.ts"
import type { Entry } from "../../space-data.ts"
import { Skeleton, StateBlock } from "../../ui.tsx"
import { reasonOfError } from "../../x/errors.ts"
import { Inspector } from "../../x/Inspector.tsx"
import { onLinkClick, recordHref } from "../../x/open.ts"
import { offerVerbs, useVerbs, type VerbScope } from "../../x/registry.ts"
import type { RecordInspectorProps } from "../../x/types.ts"
import { useCaps } from "../../x/use-caps.ts"
import { agentHref } from "../agents/address.ts"
import type { AgentSource } from "../agents/contract.ts"
import { useAgentSources } from "../agents/use-agent-sources.ts"
import { clientText, helpOf, isFailed, memoriesFirst, receivedOf, tokensOf } from "./activity-model.ts"
import { momentText } from "./shared.tsx"
import { ACTIVITY_STRINGS } from "./strings.ts"
import { useRead, type Read } from "./use-read.ts"
import { usePeople, useWho } from "./use-who.ts"
import "./activity.css"

export type RequestInspectorProps = RecordInspectorProps & {
  /** The row of the list, when it is loaded: the log is not asked for it again. */
  readonly log?: RequestLog | undefined
  /** The rows of the Agents page, when the page around has read them. */
  readonly sources?: readonly AgentSource[] | undefined
  /** The page around reads the rows (they may still be on their way): they are not read here. */
  readonly sourcesRead?: boolean | undefined
}

const NONE: readonly RequestLog[] = []
const NO_ROWS: readonly AgentSource[] = []

export function RequestInspector(p: RequestInspectorProps) {
  const { api, session, space, id } = p
  const s = useStrings(ACTIVITY_STRINGS)
  const { t, language } = useI18n()
  const [read, again] = useRead<RequestLog>(p.log === undefined ? id : undefined, () => api.requestLog(id))
  const log = p.log ?? (read.state === "ready" ? read.value : undefined)
  const caps = useCaps(api, session, space)
  const spaceId = space?.id
  const scope = useMemo<VerbScope>(() => ({ api, spaceId, caps }), [api, spaceId, caps])
  const trace = useRead<RetrievalTrace>(log?.trace_id, () => api.retrievalTrace(log?.trace_id ?? ""))
  const gone = trace[0].state === "gone"
  // The log keeps the id of a trace longer than the trace: without one there is no run to open.
  const items = useMemo(() => {
    if (log === undefined) return NONE
    if (!gone) return [log]
    const { trace_id: _gone, ...rest } = log
    return [rest]
  }, [log, gone])
  const verbs = useVerbs("request", items, scope)
  useEffect(() => {
    if (log === undefined) return
    offerVerbs(verbs)
    return () => { offerVerbs(undefined) }
  }, [verbs, log])
  const mode = log === undefined ? undefined : playgroundTarget({ ...log, trace_id: log.trace_id ?? "none" })?.mode
  const title = mode !== undefined ? s(`r.title.${mode}`) : log?.route === "POST /mcp" ? s("r.title.mcp") : s("r.title.other")
  return (
    <Inspector
      icon="request" title={title} crumb={log?.request_id ?? id} parent={p.parent} onStep={p.onStep} verbs={log === undefined ? undefined : verbs}
      meta={log === undefined ? undefined : (
        <>
          <span className="x-act-status" data-bad={isFailed(log) ? "true" : undefined}><i className="x-dot" data-tone={isFailed(log) ? "bad" : "ok"} aria-hidden="true" />{log.status}</span>
          <span aria-hidden="true">·</span><time dateTime={log.created_at}>{momentText(log.created_at, language)}</time>
          <span aria-hidden="true">·</span><span>{formatLatency(log.duration_ms, language)}</span>
        </>
      )}
    >
      {log !== undefined ? <Body key={log.id} {...p} log={log} trace={trace[0]} again={trace[1]} />
        : read.state === "gone" ? <StateBlock title={s("r.gone")} />
          : read.state === "failed" ? <StateBlock tone="error" title={s("r.failed")} action={<button type="button" className="x-button" onClick={again}>{t("common.retry")}</button>}>{reasonOfError(read.error, t, language)}</StateBlock>
            : <Skeleton height={96} />}
    </Inspector>
  )
}

function Section({ title, after, children }: { readonly title: string; readonly after?: string | undefined; readonly children?: ReactNode }) {
  return (
    <section className="x-act-sec">
      <h3><span aria-hidden="true">/ </span>{title}{after !== undefined && <span className="x-act-sec-n"> {after}</span>}</h3>
      {children}
    </section>
  )
}

const TONES = 5

function Body({ api, session, log, sources, sourcesRead, trace, again }: RequestInspectorProps & { readonly log: RequestLog; readonly trace: Read<RetrievalTrace>; readonly again: () => void }) {
  const s = useStrings(ACTIVITY_STRINGS)
  const { t, language } = useI18n()
  const { lookupO } = useObserveText()
  const { l, lookupL } = useLayerText()
  const own = useAgentSources(api, session, sources === undefined && sourcesRead === undefined && log.key_id !== undefined)
  const rows = sources ?? (own.state === "ready" ? own.read.rows : NO_ROWS)
  const people = usePeople(api, session.principal_id, log.auth === "console" && log.principal_id !== session.principal_id)
  const words = useWho(session, rows, people)(log)
  const value = log.trace_id !== undefined && trace.state === "ready" ? trace.value : undefined
  const number = (n: number): string => n.toLocaleString(localeOf(language))
  const summary = value?.summary
  const tokens = summary === undefined ? undefined : tokensOf(summary)
  const stages = summary?.stages ?? []
  const tier = TIERS.find((one) => one === summary?.tier)
  const client = clientText(log, true)
  const first = value === undefined ? 0 : memoriesFirst(value)
  const source = (id: string): string => lookupL(`cx.src.${id}`, l("cx.src.other"))
  const agent = log.key_id === undefined ? undefined : agentHref(words.who.agent ?? { kind: "key", id: log.key_id })
  return (
    <>
      {isFailed(log) && (
        <Section title={s("r.error")}>
          {log.error_code !== undefined && <dl className="x-kv"><dt>{s("r.code")}</dt><dd className="x-mono">{log.error_code}</dd></dl>}
          <p className="x-act-help">{s(`help.${helpOf(log)}`)}</p>
        </Section>
      )}
      <Section title={s("r.request")}>
        <dl className="x-kv">
          <dt>{log.auth === "console" ? s("r.sentBy") : s("r.agent")}</dt>
          <dd>
            {agent === undefined ? words.name : <a className="x-link" href={agent} onClick={onLinkClick}>{words.name}</a>}
            {!words.who.console && words.person !== undefined && ` · ${words.person}`} · {s(`r.signIn.${log.auth}`)}
          </dd>
          <dt>{s("col.operation")}</dt><dd className="x-mono">{log.route}</dd>
          {summary?.budget_tokens !== undefined && <><dt>{s("r.budget")}</dt><dd>{s("r.tokens", { n: number(summary.budget_tokens) })}{summary.tier !== undefined && ` · ${tier === undefined ? summary.tier : s(`r.tier.${tier}`)}`}</dd></>}
          {client !== undefined && <><dt>{s("col.client")}</dt><dd className="x-mono">{client}</dd></>}
          {value !== undefined && <><dt>{s("r.question")}</dt><dd>{value.query !== undefined && value.query !== "" ? value.query : <span className="x-act-muted">{s("r.question.none")}</span>}</dd></>}
        </dl>
      </Section>
      {log.trace_id !== undefined && trace.state === "reading" && <Skeleton height={64} />}
      {log.trace_id !== undefined && trace.state === "gone" && <p className="x-act-help">{s("r.trace.none")}</p>}
      {log.trace_id !== undefined && trace.state === "failed" && (
        <p className="x-act-help" role="alert">{s("r.trace.failed", { reason: reasonOfError(trace.error, t, language) })} <button type="button" className="x-link" onClick={again}>{t("common.retry")}</button></p>
      )}
      {tokens !== undefined && (
        <Section title={s("r.tokensUsed")} after={tokens.budget === undefined ? number(tokens.used) : s("r.of", { n: number(tokens.used), m: number(tokens.budget) })}>
          {tokens.parts.length > 0 && (
            <>
              <div className="x-act-strip" aria-hidden="true">{tokens.parts.map((part, index) => <i key={part.source} data-tone={index % (TONES + 1)} style={{ width: `${String(part.share)}%` }} />)}</div>
              <ul className="x-act-legend">
                {tokens.parts.map((part, index) => <li key={part.source}><i data-tone={index % (TONES + 1)} aria-hidden="true" /><span title={part.source}>{source(part.source)}</span><b>{number(part.used)}</b></li>)}
              </ul>
            </>
          )}
        </Section>
      )}
      {stages.length > 0 && (
        <Section title={s("r.stages")}>
          <dl className="x-act-stages">
            {stages.map((stage, index) => (
              <div key={`${stage.stage}-${String(index)}`}>
                <dt title={stage.stage}>{lookupO(`logs.stage.${stage.stage}`, stage.stage)}</dt>
                <dd>
                  {stage.status !== "succeeded" && <span data-bad={stage.status === "failed" ? "true" : undefined}>{stage.status === "failed" || stage.status === "skipped" || stage.status === "cancelled" ? s(`r.stage.${stage.status}`) : stage.status}</span>}
                  {stage.duration_ms !== undefined && <span>{formatLatency(stage.duration_ms, language)}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {value !== undefined && <Received key={value.id} api={api} citations={value.citations} first={first} />}
    </>
  )
}

/** Files named at a time: each is a read of its own. */
const FILES_SHOWN = 12

function Received({ api, citations, first }: { readonly api: Api; readonly citations: RetrievalTrace["citations"]; readonly first: number }) {
  const s = useStrings(ACTIVITY_STRINGS)
  const { language } = useI18n()
  const files = useMemo(() => receivedOf(citations), [citations])
  const [shown, setShown] = useState(FILES_SHOWN)
  const [entries, setEntries] = useState<ReadonlyMap<string, Entry | "gone" | "unread">>(new Map())
  useEffect(() => {
    let live = true
    for (const { entryId } of files.slice(shown - FILES_SHOWN, shown)) {
      const put = (entry: Entry | "gone" | "unread") => { if (live) setEntries((now) => new Map(now).set(entryId, entry)) }
      api.entry(entryId).then(put, (error: unknown) => { put(error instanceof ApiError && error.status === 404 ? "gone" : "unread") })
    }
    return () => { live = false }
  }, [api, files, shown])
  const number = (n: number): string => n.toLocaleString(localeOf(language))
  // A conversation or a saved page is no file: the line says "files" only when every one of them was read and is one.
  const allFiles = files.every(({ entryId }) => { const entry = entries.get(entryId); return typeof entry === "object" && entry.file !== null })
  const from = files.length === 0 ? "" : ` ${s(allFiles ? "r.fromFiles" : "r.fromSources", { n: number(files.length) })}`
  return (
    <Section title={s("r.received")} after={`${s("r.items", { n: number(citations.length) })}${from}`}>
      {first > 0 && <p className="x-act-help">{s("r.memoriesFirst", { n: number(first) })}</p>}
      {files.length === 0 && <p className="x-act-help">{s("r.nothing")}</p>}
      <ul className="x-act-files">
        {files.slice(0, shown).map(({ entryId, items }) => {
          const entry = entries.get(entryId)
          const name = typeof entry === "object" ? entry.file?.path ?? entry.title : undefined
          return (
            <li key={entryId}>
              <i className="x-icon" data-icon="file" aria-hidden="true" />
              {typeof entry === "object"
                ? <a className="x-row-link" href={recordHref({ kind: "file", id: entryId }, entry.space_id)} title={name} onClick={onLinkClick}>{name}</a>
                : entry === undefined ? <Skeleton height={10} width="60%" />
                  : <span className="x-act-muted" title={entryId}>{s(entry === "gone" ? "r.source.gone" : "r.source.unread")}</span>}
              <span className="x-act-items">{s("r.items", { n: number(items) })}</span>
            </li>
          )
        })}
      </ul>
      {files.length > shown && <button type="button" className="x-link" onClick={() => { setShown(shown + FILES_SHOWN) }}>{s("r.more", { n: Math.min(FILES_SHOWN, files.length - shown) })}</button>}
    </Section>
  )
}
