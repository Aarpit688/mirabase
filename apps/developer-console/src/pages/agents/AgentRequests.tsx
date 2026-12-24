/**
 * The requests of one agent, from the request log: the last few on Overview, all of them on Requests, and those that
 * ask for a change on Writes. The log is read per key, so an agent with several keys is several reads, merged by time.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { managesTeam, type Api, type Session } from "../../api.ts"
import { localeOf, useI18n, useStrings } from "../../i18n.ts"
import { formatLatency, statusTone } from "../../observe/logs-model.ts"
import type { RequestLog } from "../../observe/types.ts"
import { formatLogTime, formatTimestamp } from "../../time.ts"
import { Skeleton } from "../../ui.tsx"
import { reasonOfError } from "../../x/errors.ts"
import { onLinkClick } from "../../x/open.ts"
import { activityHref, requestHref } from "../activity/address.ts"
import { isWrite, mergeLogs, operationText, type AgentItem, type LogStream } from "./agents-view.ts"
import { LOG_KEYS_MAX, logKeyIds } from "./sources.ts"
import { AGENTS_STRINGS } from "./strings.ts"

type LogState = { readonly streams: readonly LogStream[]; readonly days: number } | undefined

export type AgentLogs = {
  readonly rows: readonly RequestLog[]
  readonly state: "denied" | "reading" | "ready" | "failed"
  readonly error?: unknown
  readonly more: boolean
  readonly busy: boolean
  readonly load: () => void
  readonly retry: () => void
  /** How long the log keeps a request, once it answered. */
  readonly days: number | undefined
  readonly keysCut: boolean
}

export function useAgentLogs(api: Api, session: Session, row: AgentItem, limit: number): AgentLogs {
  const all = logKeyIds(row)
  // The ids as one text: the row is a new object after every read of the list.
  const ids = all.slice(0, LOG_KEYS_MAX).join("\n")
  const denied = !managesTeam(session)
  const [log, setLog] = useState<LogState>(undefined)
  const [error, setError] = useState<{ readonly error: unknown } | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const turn = useRef(0)
  const read = useCallback(async (before: LogState) => {
    const mine = ++turn.current
    setBusy(true)
    setError(undefined)
    try {
      const old: readonly LogStream[] = before?.streams ?? ids.split("\n").filter((id) => id !== "").map((key) => ({ key, rows: [] }))
      let days = before?.days ?? 0
      const streams = await Promise.all(old.map(async (stream): Promise<LogStream> => {
        if (before !== undefined && stream.next === undefined) return stream
        const page = await api.requestLogs({ key_id: stream.key }, stream.next, limit)
        days = page.retention_days
        return { key: stream.key, rows: [...stream.rows, ...page.data], next: page.next_cursor }
      }))
      if (mine === turn.current) setLog({ streams, days })
    } catch (failure) {
      if (mine === turn.current) setError({ error: failure })
    } finally {
      if (mine === turn.current) setBusy(false)
    }
  }, [api, ids, limit])
  useEffect(() => {
    if (denied) return
    setLog(undefined)
    void read(undefined)
    return () => { turn.current += 1 }
  }, [denied, read])
  const rows = useMemo(() => (log === undefined ? [] : mergeLogs(log.streams)), [log])
  return {
    rows, busy, days: log === undefined || log.days === 0 ? undefined : log.days, keysCut: all.length > LOG_KEYS_MAX,
    state: denied ? "denied" : log !== undefined ? "ready" : error !== undefined ? "failed" : "reading",
    ...(error === undefined ? {} : { error: error.error }),
    more: log?.streams.some((stream) => stream.next !== undefined) === true,
    load: () => { if (!busy) void read(log) },
    retry: () => { if (!busy) void read(log) },
  }
}

function RequestLine({ log }: { readonly log: RequestLog }) {
  const { language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const tone = statusTone(log.status)
  const refused = tone === "client" || tone === "server"
  return (
    <li>
      <a className="x-line x-agt-request" href={requestHref(log.id)} onClick={onLinkClick}>
        <time className="x-mono x-agt-time" dateTime={log.created_at} title={formatTimestamp(log.created_at, language)}>{formatLogTime(log.created_at, language)}</time>
        <span className="x-line-main">{operationText(log, language)}</span>
        <span className="x-line-side" data-bad={refused ? "true" : undefined}>
          {refused ? `${tone === "client" ? `${s("req.refused")} · ` : ""}${log.error_code ?? String(log.status)}` : formatLatency(log.duration_ms, language)}
        </span>
      </a>
    </li>
  )
}

function Pending({ lines }: { readonly lines: number }) {
  const { t } = useI18n()
  return (
    <div className="x-agt-lines" aria-busy="true">
      <span className="visually-hidden">{t("common.loading")}</span>
      {Array.from({ length: lines }, (_, index) => <div className="x-line" key={index}><Skeleton width={`${String(70 - index * 6)}%`} height={10} /></div>)}
    </div>
  )
}

function Failed({ logs }: { readonly logs: AgentLogs }) {
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  return (
    <p className="x-agt-bad" role="alert">
      <span>{s("req.failed")} {reasonOfError(logs.error, t, language)}</span>
      <button type="button" className="x-link" onClick={logs.retry}>{t("common.retry")}</button>
    </p>
  )
}

/** Overview: the last five, and the way to the rest. */
export function LastRequests({ api, session, row }: { readonly api: Api; readonly session: Session; readonly row: AgentItem }) {
  const s = useStrings(AGENTS_STRINGS)
  const logs = useAgentLogs(api, session, row, 5)
  return (
    <section aria-label={s("sec.last")}>
      <div className="x-sec">
        <h3 className="x-lab">{s("sec.last")}</h3>
        <span className="x-spacer" />
        {logs.state !== "denied" && row.open !== undefined && (
          <a className="x-link" href={activityHref({ agent: { kind: row.open, id: row.id }, range: "all" })} onClick={onLinkClick}>{s("allRequests")}</a>
        )}
      </div>
      {logs.state === "denied" ? <p className="x-agt-note">{s("req.member")}</p>
        : logs.state === "reading" ? <Pending lines={5} />
          : logs.state === "failed" ? <Failed logs={logs} />
            : logs.rows.length === 0 ? <p className="x-agt-note">{s("req.none")}{logs.days !== undefined && <> {s("req.kept", { n: logs.days })}</>}</p>
              : <ul className="x-agt-lines">{logs.rows.slice(0, 5).map((log) => <RequestLine key={log.id} log={log} />)}</ul>}
    </section>
  )
}

/** Requests and Writes. Writes narrows what was read, so it says how many requests that were. */
export function RequestsTab({ api, session, row, writes }: { readonly api: Api; readonly session: Session; readonly row: AgentItem; readonly writes: boolean }) {
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const logs = useAgentLogs(api, session, row, 50)
  const rows = writes ? logs.rows.filter(isWrite) : logs.rows
  const read = logs.rows.length.toLocaleString(localeOf(language))
  if (logs.state === "denied") return <p className="x-agt-note">{s("req.member")}</p>
  return (
    <>
      {writes && <p className="x-agt-note x-agt-lead">{s("writes.note")}</p>}
      {logs.keysCut && <p className="x-agt-note x-agt-lead">{s("req.keys", { n: LOG_KEYS_MAX })}</p>}
      {logs.state === "reading" ? <Pending lines={8} />
        : logs.state === "failed" ? <Failed logs={logs} />
          : rows.length > 0 ? <ul className="x-agt-lines">{rows.map((log) => <RequestLine key={log.id} log={log} />)}</ul>
            : <p className="x-agt-note">{writes && logs.rows.length > 0 ? s("writes.none", { n: read }) : s("req.none")}</p>}
      {logs.state === "ready" && (
        <div className="x-agt-foot">
          {/* The older ones could not be read: what is on screen stays. */}
          {logs.error !== undefined && <Failed logs={logs} />}
          {logs.more && <span>{t("x.loadedSome", { n: read })}</span>}
          {logs.more && logs.error === undefined && <button type="button" className="x-link" aria-disabled={logs.busy ? true : undefined} onClick={logs.load}>{t("common.more")}</button>}
          {!logs.more && logs.days !== undefined && <span>{s("req.kept", { n: logs.days })}</span>}
        </div>
      )}
    </>
  )
}
