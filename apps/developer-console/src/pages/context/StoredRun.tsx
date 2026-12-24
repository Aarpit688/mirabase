/**
 * `run=<trace>`: what is stored of requests already made. Reads their traces and runs nothing. A stored context or
 * answer request has no question, no text of its items and no count of what did not fit: this view shows the files it
 * sent, how the budget was spent and why each source stopped, and nothing it would have to guess.
 */
import { useEffect, useMemo, useRef, useState } from "react"

import { ApiError, managesTeam, type Api } from "../../api.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import { kindOfSource } from "../../layers/context-layers.ts"
import type { RequestLog, RetrievalTrace } from "../../observe/types.ts"
import { useObserveText } from "../../observe/strings.ts"
import { formatLogTime } from "../../time.ts"
import { ErrorState, Skeleton, StateBlock } from "../../ui.tsx"
import { onLinkClick, recordHref } from "../../x/open.ts"
import { shownPath } from "../../x/paths.ts"
import { RadioGroup } from "../../x/RadioGroup.tsx"
import type { PageProps } from "../../x/types.ts"
import { requestHref } from "../activity/address.ts"
import { whoText } from "../files/names.ts"
import { Composition } from "./Composition.tsx"
import { num } from "./format.ts"
import { compositionOf } from "./pack.ts"
import { RequestId } from "./RequestId.tsx"
import { SourceTable } from "./SourceTable.tsx"
import { CONTEXT_STRINGS } from "./strings.ts"

export type StoredRunProps = Pick<PageProps, "api" | "session"> & {
  /** One trace, or up to three of one question. */
  readonly traces: readonly string[]
  /** The Space of the address, for the links to files. */
  readonly spaceId: string | undefined
  /** The traces that could be read, so the page fills the form with their budget and tier. */
  readonly onRead: (traces: readonly RetrievalTrace[]) => void
}

type Read = { readonly trace: RetrievalTrace; readonly log?: RequestLog } | { readonly error: unknown }

/** Files whose names are read at once, and how many are listed before `Show more`. */
const NAMES_AT_ONCE = 4
const FILES_SHOWN = 20

/** The names of files, read a few at a time. `null`: it cannot be read, so its id stands for it. */
function useNames(api: Api, ids: readonly string[]): ReadonlyMap<string, { readonly name: string; readonly spaceId: string } | null> {
  const [names, setNames] = useState<ReadonlyMap<string, { readonly name: string; readonly spaceId: string } | null>>(new Map())
  const asked = useRef(new Set<string>())
  const key = ids.join(",")
  useEffect(() => {
    let live = true
    const left = key.split(",").filter((id) => id !== "" && !asked.current.has(id))
    const next = async (): Promise<void> => {
      const id = left.shift()
      if (id === undefined || !live) return
      asked.current.add(id)
      const found = await api.entry(id).then((entry) => ({ name: entry.file === null ? entry.title : shownPath(entry.file.path), spaceId: entry.space_id }), () => null)
      // Also after the list has changed: this name was asked for once and is not asked for again.
      setNames((now) => new Map(now).set(id, found))
      await next()
    }
    for (let index = 0; index < NAMES_AT_ONCE; index += 1) void next()
    return () => { live = false }
  }, [api, key])
  return names
}

function Received({ api, trace, spaceId }: { readonly api: Api; readonly trace: RetrievalTrace; readonly spaceId: string | undefined }) {
  const { language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const [all, setAll] = useState(false)
  const files = useMemo(() => {
    const counts = new Map<string, number>()
    for (const citation of trace.citations) if (citation.source !== "memory") counts.set(citation.entry_id, (counts.get(citation.entry_id) ?? 0) + 1)
    return [...counts]
  }, [trace])
  // The standing memories at the head of the text are neither among the citations nor in `picked`; only their tokens
  // are, in `used`. So the count here can be lower than the page showed when the request was made.
  const memory = trace.summary.sources?.find((source) => source.source === "memory")
  const memories = memory?.picked ?? trace.citations.filter((citation) => citation.source === "memory").length
  const shown = all ? files : files.slice(0, FILES_SHOWN)
  const names = useNames(api, shown.map(([id]) => id))
  return (
    <section>
      <h2 className="x-lab">{s("stored.received")} <span>{s("stored.files", { n: num(files.length, language) })}</span></h2>
      {files.length === 0 ? <p className="x-muted">{s("stored.nothing")}</p> : (
        <ul className="x-ctx-files">
          {shown.map(([id, count]) => {
            const found = names.get(id)
            return (
              <li key={id}>
                {found === undefined ? <Skeleton width="60%" height={11} /> : found === null
                  ? <span className="x-ctx-file"><span className="x-mono">{id}</span> <span className="x-muted">{s("stored.unread")}</span></span>
                  : <a className="x-ctx-file" href={recordHref({ kind: "file", id }, found.spaceId ?? spaceId)} title={found.name} onClick={onLinkClick}>{found.name}</a>}
                <span className="x-muted x-num">{s("stored.items", { n: num(count, language) })}</span>
              </li>
            )
          })}
        </ul>
      )}
      {shown.length < files.length && <button type="button" className="x-link" onClick={() => { setAll(true) }}>{s("stored.more", { n: num(files.length - shown.length, language) })}</button>}
      {memories > 0 && <p className="x-muted">{s("stored.memories", { n: num(memories, language) })}</p>}
      {(memory?.used ?? 0) > 0 && <p className="x-muted">{s("stored.standing")}</p>}
    </section>
  )
}

function Stages({ trace }: { readonly trace: RetrievalTrace }) {
  const { language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const { lookupO } = useObserveText()
  const stages = trace.summary.stages ?? []
  return (
    <section>
      <h2 className="x-lab">{s("stored.stages")}</h2>
      {stages.length === 0 ? <p className="x-muted">{s("stored.noStages")}</p> : (
        <ul className="x-ctx-files">
          {stages.map((stage, index) => <li key={index}><span>{lookupO(`logs.stage.${stage.stage}`, lookupO("logs.stage.other", stage.stage))}</span><span className="x-muted x-num">{stage.duration_ms === undefined ? "–" : s("ms", { n: num(stage.duration_ms, language) })}</span></li>)}
        </ul>
      )}
    </section>
  )
}

function Run({ api, trace, log, spaceId }: { readonly api: Api; readonly trace: RetrievalTrace; readonly log: RequestLog | undefined; readonly spaceId: string | undefined }) {
  const { language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const { summary } = trace
  const files = new Set(trace.citations.flatMap((citation) => (citation.source === "memory" ? [] : [citation.entry_id]))).size
  const who = whoText(log?.key_name, log?.client_name ?? log?.client ?? trace.client_name ?? trace.client, language)
  const ms = summary.duration_ms ?? log?.duration_ms
  const { tokens_used: used, budget_tokens: budget } = summary
  const sources = summary.sources ?? []
  const parts = used === undefined || budget === undefined ? [] : compositionOf(
    { tokens_used: used, budget_tokens: budget, route: { sources: sources.map((source) => ({ budget: 0, picked: 0, omitted: 0, why: "", ...source, used: source.used ?? 0 })), rules_fired: [] } as never },
    sources.map((source) => ({ kind: kindOfSource(source.source), source: source.source, tokens: source.used ?? 0 })),
  )
  const line = [
    ...(trace.kind === "context" ? [] : [s(trace.kind === "search" ? "stored.search" : "stored.answer")]),
    ...(used === undefined || budget === undefined ? [] : [s("used.all", { n: num(used, language), m: num(budget, language) })]),
    s("items", { n: num(trace.citations.length, language), m: num(files, language) }),
    ...(ms === undefined ? [] : [s("ms", { n: num(ms, language) })]),
    ...(who === undefined ? [] : [who]),
    formatLogTime(trace.created_at, language),
    ...(summary.partial === true ? [s("partial")] : []),
  ]
  return (
    <>
      <div className="x-ctx-result">
        <p>{line.join(" · ")}</p><span className="x-spacer" />
        {log !== undefined && <><RequestId id={log.request_id} /><a className="x-link" href={requestHref(log.id)} onClick={onLinkClick}>{s("stored.openRequest")}</a></>}
      </div>
      <Composition parts={parts} budget={budget ?? 0} />
      <div className="x-ctx-stored">
        <Received api={api} trace={trace} spaceId={spaceId} />
        {trace.kind === "search" ? <Stages trace={trace} /> : (
          <section>
            <h2 className="x-lab">{s("missing")}</h2>
            {sources.length === 0 ? <p className="x-muted">{s("stored.noSources")}</p> : <SourceTable sources={sources} rules={summary.rules_fired ?? []} />}
          </section>
        )}
      </div>
    </>
  )
}

export function StoredRun({ api, session, traces, spaceId, onRead }: StoredRunProps) {
  const { language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const allowed = managesTeam(session)
  const key = traces.join(",")
  const [again, setAgain] = useState(0)
  const [reads, setReads] = useState<{ readonly key: string; readonly list: readonly Read[] } | undefined>(undefined)
  const [chosen, setChosen] = useState(0)
  const heard = useRef(onRead)
  heard.current = onRead
  useEffect(() => {
    if (!allowed) return
    let live = true
    setReads(undefined)
    setChosen(0)
    const read = async (id: string): Promise<Read> => {
      try {
        // The request beside the trace names the key and its id; without it the trace still stands.
        const [trace, log] = await Promise.all([api.retrievalTrace(id), api.requestLogs({ trace_id: id }, undefined, 1).then((page) => page.data[0], () => undefined)])
        return { trace, ...(log === undefined ? {} : { log }) }
      } catch (error) {
        return { error }
      }
    }
    void Promise.all(key.split(",").map(read)).then((list) => {
      if (!live) return
      setReads({ key, list })
      heard.current(list.flatMap((item) => ("trace" in item ? [item.trace] : [])))
    })
    return () => { live = false }
  }, [api, allowed, key, again])
  if (!allowed) return <div className="x-ctx-state"><StateBlock tone="limited" title={s("stored.denied")} /></div>
  const list = reads?.key === key ? reads.list : undefined
  if (list === undefined) {
    return <div className="x-ctx-state" aria-busy="true"><Skeleton width="46%" height={12} /><Skeleton width="100%" height={8} /><Skeleton width="60%" height={12} /></div>
  }
  const now = list[Math.min(chosen, list.length - 1)]
  return (
    <>
      {list.length > 1 && (
        <div className="x-ctx-runs">
          <RadioGroup label={s("recent")} value={String(chosen)} onChange={(id) => { setChosen(Number(id)) }} options={list.map((item, index) => {
            const budget = "trace" in item ? item.trace.summary.budget_tokens : undefined
            return { id: String(index), label: budget === undefined ? s("stored.run", { n: index + 1 }) : s("budget.tokens", { n: num(budget, language) }) }
          })} />
        </div>
      )}
      {now !== undefined && "trace" in now && <Run key={now.trace.id} api={api} trace={now.trace} log={now.log} spaceId={spaceId} />}
      {now !== undefined && "error" in now && (
        <div className="x-ctx-state">
          {now.error instanceof ApiError && now.error.status === 404 ? <StateBlock title={s("stored.gone")} /> : <ErrorState error={now.error} onRetry={() => { setAgain((value) => value + 1) }} />}
        </div>
      )}
    </>
  )
}
