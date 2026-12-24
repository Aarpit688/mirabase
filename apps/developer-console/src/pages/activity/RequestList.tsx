/** The requests of the range, newest first, with the filter bar above them. The rows are read by `Activity.tsx`. */
import { useMemo, type ReactNode, type RefObject } from "react"

import { localeOf, useI18n, useStrings } from "../../i18n.ts"
import { CLIENTS, formatLatency, RANGES } from "../../observe/logs-model.ts"
import { useObserveText } from "../../observe/strings.ts"
import type { RequestLog } from "../../observe/types.ts"
import { tallyOf } from "../../tally.ts"
import { reasonOfError } from "../../x/errors.ts"
import { FilterBar } from "../../x/FilterBar.tsx"
import { FilterPicker, type PickGroup } from "../../x/FilterPicker.tsx"
import { cutKeys } from "../../x/key-text.ts"
import { hrefOf, onLinkClick, setAddress, useAddress } from "../../x/open.ts"
import { useVerbContext, verbSetOf, type VerbScope } from "../../x/registry.ts"
import type { BoardState } from "../../x/types.ts"
import { VerbButtons } from "../../x/VerbButtons.tsx"
import type { AgentSource } from "../agents/contract.ts"
import { LOG_KEYS_MAX, logKeyIds, rowName, rowOfRef } from "../agents/sources.ts"
import { clientText, errorChoices, isFailed, operationChoices, operationName, reasonOf } from "./activity-model.ts"
import { ACTIVITY_PATH, activityPatch, readActivity, SOURCES, STATUS_FILTERS, type ActivityFilters } from "./address.ts"
import { FeedTable, type FeedColumn } from "./FeedTable.tsx"
import { clockText, isAtTop, toTop, useDayLabel, ViewSwitch } from "./shared.tsx"
import { ACTIVITY_STRINGS } from "./strings.ts"
import type { Pasted, Requests } from "./use-requests.ts"
import type { Words } from "./use-who.ts"

export type RequestListProps = {
  readonly filters: ActivityFilters
  /** Id of the request open in the inspector. */
  readonly openId: string | undefined
  /** The chosen agent has more keys than are read (`LOG_KEYS_MAX`). */
  readonly keysCut: boolean
  readonly requests: Requests
  /** The rows to list: the loaded ones that match the text, or the ones a pasted id names. */
  readonly shown: readonly RequestLog[]
  readonly pasted: Pasted | undefined
  readonly sources: readonly AgentSource[]
  /** What stands in the list's place: the agents could not be read, or the one in the address is unknown. */
  readonly blocked: "failed" | "missing" | undefined
  readonly sourcesError: unknown
  readonly retry: () => void
  readonly wordsOf: (log: RequestLog) => Words
  /** The signed-in person: their own agents say "You". */
  readonly self: string
  readonly scope: VerbScope
  readonly box: RefObject<HTMLDivElement | null>
}

/** The filters the log is asked with; the range is no filter to clear. */
const isFiltered = (filters: ActivityFilters): boolean =>
  filters.agent !== undefined || filters.status !== undefined || filters.source !== undefined || filters.operation !== undefined || filters.client !== undefined || filters.error !== undefined

export function RequestList(p: RequestListProps) {
  const s = useStrings(ACTIVITY_STRINGS)
  const { t, language } = useI18n()
  const { lookupO } = useObserveText()
  const { params } = useAddress()
  const dayLabel = useDayLabel()
  const { verbs, ctx } = useVerbContext<RequestLog>("request", p.scope)
  const { filters, requests, pasted } = p
  const { rows, live } = requests
  const reason = (error: unknown): string => reasonOfError(error, t, language)
  const set = (change: Partial<ActivityFilters>) => { setAddress(activityPatch({ ...readActivity(new URLSearchParams(location.search)), ...change })) }
  const clear = () => { setAddress(activityPatch({ view: filters.view, range: filters.range, q: "" })) }

  // ---- The bar ----
  const chosen = filters.agent === undefined ? undefined : rowOfRef(p.sources, filters.agent)
  const agents = useMemo<PickGroup[]>(() => {
    const known = p.sources.filter((row) => row.open !== undefined && logKeyIds(row).length > 0)
    return [{
      id: "agent",
      options: [
        ...known.map((row) => ({ id: `${row.open ?? ""}:${row.id}`, label: [rowName(row, language), row.personId === p.self ? s("you") : row.person].filter((part) => part !== undefined).join(" · ") })),
        // An agent the list does not have is still the filter in force: it is shown by its id, and can be taken off.
        ...(filters.agent !== undefined && chosen === undefined ? [{ id: `${filters.agent.kind}:${filters.agent.id}`, label: filters.agent.id }] : []),
      ],
    }]
  }, [p.sources, p.self, filters.agent, chosen, language, s])
  const groups: PickGroup[] = [
    { id: "status", label: s("filter.status"), options: STATUS_FILTERS.map((id) => ({ id, label: s(`status.${id}`) })) },
    { id: "operation", label: s("filter.operation"), options: operationChoices(rows, filters.operation).map((id) => ({ id, label: operationName(id) })) },
    { id: "client", label: s("filter.client"), options: CLIENTS.map((id) => ({ id, label: lookupO(`logs.client.${id}`, id) })) },
    { id: "error", label: s("filter.error"), options: errorChoices(rows, filters.error).map((id) => ({ id, label: id })) },
    { id: "source", label: s("filter.source"), options: SOURCES.map((id) => ({ id, label: s(`source.${id}`) })) },
  ].filter((group) => group.options.length > 0)
  const pick = (group: string, option: string | undefined) => {
    // The address checks every value again when it is read (`readActivity`).
    setAddress({ [group]: option })
  }
  const text = filters.q.trim()
  const bar = (
    <FilterBar
      field={{
        value: filters.q, label: s("field"), onChange: (q) => { setAddress({ q: q === "" ? undefined : cutKeys(q) }, { replace: true }) },
        ...(text === "" || pasted !== undefined ? {} : { note: t("x.inLoadedRows"), found: s("found", { n: p.shown.length }) }),
      }}
      left={
        <>
          <FilterPicker
            required named label={s("range")} groups={[{ id: "range", options: RANGES.map((id) => ({ id, label: s(`range.${id}`) })) }]} values={{ range: filters.range }}
            onPick={(_group, option) => { const range = RANGES.find((one) => one === option); if (range !== undefined) set({ range }) }}
          />
          {(agents[0]?.options.length ?? 0) > 0 && (
            <FilterPicker
              label={s("filter.agent")} groups={agents} onPick={pick}
              values={{ agent: chosen?.open !== undefined ? `${chosen.open}:${chosen.id}` : filters.agent === undefined ? undefined : `${filters.agent.kind}:${filters.agent.id}` }}
            />
          )}
          <FilterPicker
            label={s("filter")} groups={groups} onPick={pick}
            values={{ status: filters.status, operation: filters.operation, client: filters.client, error: filters.error, source: filters.source }}
          />
        </>
      }
      chips={[{
        id: "failed", label: s("failed"), tone: "bad", count: requests.state === "ready" ? tallyOf(rows.filter(isFailed).length, requests.complete) : undefined,
        on: filters.status === "failed", onToggle: () => { pick("status", filters.status === "failed" ? undefined : "failed") },
      }]}
      right={<ViewSwitch view={filters.view} />}
    />
  )

  // ---- The rows ----
  const columns: readonly FeedColumn<RequestLog>[] = [
    { id: "time", head: s("col.time"), cell: (log) => <time dateTime={log.created_at}>{clockText(log.created_at, language)}</time> },
    { id: "status", head: s("col.status"), cell: (log) => <span data-bad={isFailed(log) ? "true" : undefined}>{log.status}</span> },
    {
      id: "agent", head: s("col.agent"),
      cell: (log) => {
        const words = p.wordsOf(log)
        const why = reasonOf(log)
        return (
          <>
            <i className="x-icon" data-icon={words.icon} aria-hidden="true" />
            <a className="x-row-link" href={hrefOf(ACTIVITY_PATH, { kind: "request", id: log.id }, params)} tabIndex={-1} onClick={onLinkClick}>
              {words.name}{words.after !== undefined && <span className="x-act-after"> · {words.after}</span>}
            </a>
            {why !== undefined && <span className="x-act-reason">{"word" in why ? s(`reason.${why.word}`) : why.code}</span>}
          </>
        )
      },
    },
    { id: "operation", head: s("col.operation"), cell: (log) => <span title={log.route}>{operationName(log.route)}</span> },
    { id: "client", head: s("col.client"), cell: (log) => <span title={clientText(log, true)}>{clientText(log) ?? "–"}</span> },
    { id: "latency", head: s("col.latency"), align: "end", cell: (log) => <span>{formatLatency(log.duration_ms, language)}</span> },
  ]
  const clearButton = <button type="button" className="x-button" onClick={clear}>{t("common.clearFilters")}</button>
  const state = ((): BoardState => {
    if (pasted !== undefined) {
      if (pasted.state === "reading") return { kind: "loading" }
      if (pasted.state === "none") return { kind: "empty", title: s("id.none"), action: clearButton }
      if (pasted.state === "failed") return { kind: "error", title: s("id.failed", { reason: reason(pasted.error) }), retry: p.retry }
      return { kind: "ready" }
    }
    if (p.blocked === "failed") return { kind: "error", title: s("failed.agents"), message: reason(p.sourcesError), retry: p.retry }
    if (p.blocked === "missing") return { kind: "empty", title: s("empty.agent"), action: clearButton }
    if (requests.state === "reading") return { kind: "loading" }
    if (requests.state === "failed") return { kind: "error", title: s("failed.title"), message: reason(requests.error), retry: requests.reload }
    if (p.shown.length > 0) return { kind: "ready" }
    if (rows.length > 0) return { kind: "empty", title: s("empty.text"), action: clearButton }
    if (!requests.complete) return { kind: "empty", title: s("empty.yet") }
    return isFiltered(filters) ? { kind: "empty", title: s("empty.filtered"), action: clearButton } : { kind: "empty", title: s("empty") }
  })()
  const listing = pasted === undefined && p.blocked === undefined && requests.state === "ready"
  const notes: ReactNode[] = []
  if (pasted?.state === "reading") notes.push(<span key="id">{s("id.reading")}</span>)
  if (listing && p.keysCut) notes.push(<span key="keys">{s("keysCut", { n: LOG_KEYS_MAX })}</span>)
  if (listing && live.held > 0) notes.push(<span key="held">{s("live.new", { n: live.held })} <button type="button" className="x-link" onClick={() => { toTop(p.box.current); live.show() }}>{s("show")}</button></span>)
  if (listing && live.gap) notes.push(<span key="gap">{s("live.gap")} <button type="button" className="x-link" onClick={requests.reload}>{s("reload")}</button></span>)
  if (listing && live.on && live.error !== undefined) notes.push(<span key="error" className="x-act-bad">{s("live.failed", { reason: reason(live.error) })}</span>)
  return (
    <>
      {bar}
      {/* Always there, so that a screen reader hears what is put into it. */}
      <div className="x-act-notes" role="status" data-empty={notes.length === 0 ? "true" : undefined}>{notes}</div>
      <div
        ref={p.box} className="x-act-feed-box"
        // The list's own box scrolls, or the page's column around it: a scroll event is heard on the way down.
        onScrollCapture={() => { if (live.held > 0 && isAtTop(p.box.current)) live.show() }}
      >
        <FeedTable
          label={s("list")} className="x-act-requests" columns={columns} rows={state.kind === "ready" ? p.shown : []} dayLabel={dayLabel} openId={p.openId} state={state}
          hrefOf={(log) => hrefOf(ACTIVITY_PATH, { kind: "request", id: log.id }, params)}
          menuOf={(log) => <VerbButtons set={verbSetOf("request", verbs, [log], ctx)} list="menu" max={0} />}
          more={!listing ? undefined : {
            loaded: rows.length, busy: requests.busy, load: requests.complete ? undefined : requests.more,
            error: requests.moreError === undefined ? undefined : reason(requests.moreError),
          }}
          foot={!listing ? undefined : (
            <>
              {requests.consoleFailed && <span className="x-list-error">{s("consoleFailed")}</span>}
              {requests.ownReads > 0 && <span className="x-act-own">{s("ownReads", { n: requests.ownReads.toLocaleString(localeOf(language)) })}</span>}
            </>
          )}
        />
      </div>
    </>
  )
}
