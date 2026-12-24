/**
 * What was changed in the account, newest first (`GET /v2/audit/events`). The log also holds every read, and has no
 * filter for the action: the reads are dropped here, and the foot says how many. It is read when the view opens and on
 * `Load more`, never on a timer: its first page is an event of its own.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { ApiError } from "../../api.ts"
import { localeOf, useI18n, useStrings } from "../../i18n.ts"
import type { AuditEvent } from "../../observe/types.ts"
import { tallyOf, tallyText } from "../../tally.ts"
import { reasonOfError } from "../../x/errors.ts"
import { FilterBar } from "../../x/FilterBar.tsx"
import { cutKeys } from "../../x/key-text.ts"
import { onLinkClick, recordHref, setAddress } from "../../x/open.ts"
import { PageBar } from "../../x/PageBar.tsx"
import type { BoardState, IconName, PageProps } from "../../x/types.ts"
import { agentHref } from "../agents/address.ts"
import type { AgentSource } from "../agents/contract.ts"
import { rowName, rowOfKey } from "../agents/sources.ts"
import { CHANGE_PAGES, CHANGES_WANTED, changeOf, isReadEvent, matchesText, recordOf } from "./activity-model.ts"
import { FeedTable, type FeedColumn } from "./FeedTable.tsx"
import { clockText, useDayLabel, ViewSwitch } from "./shared.tsx"
import { ACTIVITY_STRINGS } from "./strings.ts"

export type ChangesViewProps = PageProps & {
  /** The text of the filter field; it filters the loaded rows. */
  readonly q: string
  readonly sources: readonly AgentSource[]
  readonly people: ReadonlyMap<string, string>
}

type Loaded = { readonly events: readonly AuditEvent[]; readonly skipped: number; readonly next: string | undefined }
const NOTHING: Loaded = { events: [], skipped: 0, next: undefined }

export function ChangesView({ api, session, q, sources, people }: ChangesViewProps) {
  const s = useStrings(ACTIVITY_STRINGS)
  const { t, language } = useI18n()
  const dayLabel = useDayLabel()
  const [loaded, setLoaded] = useState<Loaded | undefined>(undefined)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<unknown>(undefined)
  const turn = useRef(0)

  /** Reads on from a cursor until there is something to show: a page can be nothing but reads. */
  const read = useCallback(async (from: Loaded | undefined) => {
    const mine = ++turn.current
    setBusy(true)
    setError(undefined)
    let all = from ?? NOTHING
    let added = 0
    try {
      for (let page = 0; page < CHANGE_PAGES; page += 1) {
        const answer = await api.auditEvents({}, all.next)
        if (mine !== turn.current) return
        const changes = answer.data.filter((event) => !isReadEvent(event.action))
        added += changes.length
        all = { events: [...all.events, ...changes], skipped: all.skipped + answer.data.length - changes.length, next: answer.next_cursor }
        setLoaded(all)
        if (all.next === undefined || added >= CHANGES_WANTED) break
      }
    } catch (caught) {
      if (mine !== turn.current) return
      setError(caught)
    }
    setBusy(false)
  }, [api])
  useEffect(() => {
    void read(undefined)
    return () => { turn.current += 1 }
  }, [read])

  const actorOf = useCallback((event: AuditEvent): { readonly icon: IconName; readonly name: string | undefined; readonly after: string | undefined } => {
    const row = rowOfKey(sources, event.key_id)
    const person = people.get(event.principal_id)
    if (row === undefined) return { icon: person === undefined && event.key_id !== undefined ? "key" : "person", name: person, after: undefined }
    return { icon: row.group === "key" ? "key" : "agent", name: rowName(row, language), after: row.personId === session.principal_id ? s("you") : row.person }
  }, [sources, people, language, session.principal_id, s])
  const sentenceOf = useCallback((event: AuditEvent): string => {
    const change = changeOf(event.action)
    const done = event.outcome === "allowed"
    if (change === undefined) return s(done ? "ch.unknown" : "ch.unknown.try", { action: event.action })
    return s(`${done ? "did" : "tried"}.${change.verb}`, { object: s(`object.${change.object}`) })
  }, [s])

  const text = q.trim()
  const events = loaded?.events ?? NOTHING.events
  const shown = useMemo(() => (text === "" ? events : events.filter((event) => {
    const actor = actorOf(event)
    return matchesText(text, [actor.name, actor.after, sentenceOf(event), event.action, event.resource_id, event.request_id])
  })), [events, text, actorOf, sentenceOf])
  const hrefOf = (event: AuditEvent): string | undefined => {
    const record = recordOf(event)
    if (record === undefined) return undefined
    return record.kind === "key" ? agentHref({ kind: "key", id: record.id }) : recordHref(record, event.space_id)
  }

  const columns: readonly FeedColumn<AuditEvent>[] = [
    { id: "time", head: s("col.time"), cell: (event) => <time dateTime={event.created_at}>{clockText(event.created_at, language)}</time> },
    {
      id: "actor", head: s("ch.actor"),
      cell: (event) => {
        const actor = actorOf(event)
        return (
          <>
            <i className="x-icon" data-icon={actor.icon} aria-hidden="true" />
            <span className={actor.name === undefined ? "x-mono" : undefined}>{actor.name ?? event.principal_id}{actor.after !== undefined && <span className="x-act-after"> · {actor.after}</span>}</span>
          </>
        )
      },
    },
    {
      id: "what", head: s("ch.what"),
      cell: (event) => (
        <>
          <span title={event.action}>{sentenceOf(event)}</span>
          {event.outcome !== "allowed" && <span className="x-act-reason">{s(event.outcome === "denied" ? "ch.refused" : "ch.failed")}</span>}
        </>
      ),
    },
    {
      id: "object", head: s("ch.object"),
      cell: (event) => {
        const href = hrefOf(event)
        const row = event.resource_kind === "api_key" ? rowOfKey(sources, event.resource_id) : undefined
        const name = row === undefined ? event.resource_id : rowName(row, language)
        if (name === undefined) return null
        const face = row === undefined ? "x-mono" : undefined
        return href === undefined ? <span className={face} title={name}>{name}</span> : <a className={`x-link ${face ?? ""}`} href={href} tabIndex={-1} title={name} onClick={onLinkClick}>{name}</a>
      },
    },
  ]
  const status = error instanceof ApiError ? error.status : undefined
  const state = ((): BoardState => {
    if (loaded === undefined) {
      if (status === 403) return { kind: "denied", title: s("ch.denied"), body: s("ch.deniedBody") }
      if (status === 404) return { kind: "empty", title: s("ch.absent") }
      if (error !== undefined) return { kind: "error", title: s("ch.failedTitle"), message: reasonOfError(error, t, language), retry: () => { void read(undefined) } }
      return { kind: "loading" }
    }
    if (shown.length > 0) return { kind: "ready" }
    if (events.length > 0) return { kind: "empty", title: s("ch.empty.text"), action: <button type="button" className="x-button" onClick={() => { setAddress({ q: undefined }) }}>{t("common.clearFilters")}</button> }
    if (busy) return { kind: "loading" }
    return { kind: "empty", title: s(loaded.next === undefined ? "ch.empty" : "ch.emptyYet") }
  })()
  return (
    <>
      <PageBar title={s("title")} count={loaded === undefined ? undefined : s("countChanges", { n: tallyText(tallyOf(events.length, loaded.next === undefined), language) })} />
      <FilterBar
        field={{
          value: q, label: s("ch.field"), onChange: (next) => { setAddress({ q: next === "" ? undefined : cutKeys(next) }, { replace: true }) },
          ...(text === "" ? {} : { note: t("x.inLoadedRows"), found: s("ch.found", { n: shown.length }) }),
        }}
        right={<ViewSwitch view="changes" />}
      />
      <div className="x-act-feed-box">
        <FeedTable
          label={s("ch.list")} className="x-act-changes" columns={columns} rows={state.kind === "ready" ? shown : []} hrefOf={hrefOf} dayLabel={dayLabel} state={state}
          more={loaded === undefined ? undefined : {
            loaded: events.length, busy, load: loaded.next === undefined ? undefined : () => { void read(loaded) },
            error: error === undefined ? undefined : reasonOfError(error, t, language),
          }}
          foot={loaded === undefined || loaded.skipped === 0 ? undefined : <span className="x-act-own">{s("ch.skipped", { n: loaded.skipped.toLocaleString(localeOf(language)) })}</span>}
        />
      </div>
    </>
  )
}
