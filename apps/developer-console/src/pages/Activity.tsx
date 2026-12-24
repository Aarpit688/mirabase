/**
 * Activity (`/activity`): the requests of the account, what changed in it, and the processing queue where the edition
 * has one. The address holds the view, the filters and the open request (`pages/activity/address.ts`).
 */
import { useCallback, useEffect, useMemo, useRef } from "react"

import { managesTeam } from "../api.ts"
import { saveFile } from "../download.ts"
import { useI18n, useStrings } from "../i18n.ts"
import { tallyOf, tallyText } from "../tally.ts"
import { StateBlock } from "../ui.tsx"
import { setAddress, useAddress, useOpen } from "../x/open.ts"
import { PageBar } from "../x/PageBar.tsx"
import type { VerbScope } from "../x/registry.ts"
import type { PageProps } from "../x/types.ts"
import { useCaps } from "../x/use-caps.ts"
import { clientText, csvOf, dayOf, matchesText, operationName } from "./activity/activity-model.ts"
import { readActivity, type ActivityFilters } from "./activity/address.ts"
import { ChangesView } from "./activity/ChangesView.tsx"
import { QueueView } from "./activity/QueueView.tsx"
import { RequestInspector } from "./activity/RequestInspector.tsx"
import { RequestList } from "./activity/RequestList.tsx"
import { hasQueue, isAtTop } from "./activity/shared.tsx"
import { ACTIVITY_STRINGS } from "./activity/strings.ts"
import { usePasted, useRequests } from "./activity/use-requests.ts"
import { usePeople, useWho } from "./activity/use-who.ts"
import { LOG_KEYS_MAX, logKeyIds, rowOfRef } from "./agents/sources.ts"
import { useAgentSources } from "./agents/use-agent-sources.ts"
import "./activity/activity.css"

export function Activity(page: PageProps) {
  const s = useStrings(ACTIVITY_STRINGS)
  const { params } = useAddress()
  const filters = useMemo(() => readActivity(params), [params])
  // Nothing is read for a person who may not see the requests of the account.
  if (!managesTeam(page.session)) {
    return <><PageBar title={s("title")} /><StateBlock tone="limited" title={s("denied")} /></>
  }
  return <Board page={page} filters={filters} />
}

function Board({ page, filters }: { readonly page: PageProps; readonly filters: ActivityFilters }) {
  const { api, session, space } = page
  const s = useStrings(ACTIVITY_STRINGS)
  const { language } = useI18n()
  const { ref, step } = useOpen()
  const { view, agent } = filters
  const openId = ref?.kind === "request" ? ref.id : undefined
  const box = useRef<HTMLDivElement>(null)

  // ---- Who the keys of the log belong to ----
  const sources = useAgentSources(api, session, view !== "queue" || openId !== undefined)
  const known = sources.state === "ready" ? sources.read.rows : NO_ROWS
  const row = agent === undefined ? undefined : rowOfRef(known, agent)
  // A key that no row has (deleted, or not this list's to show) can still have requests: the log is asked for its id.
  const allKeys = useMemo(() => (agent === undefined ? undefined : row !== undefined ? logKeyIds(row) : agent.kind === "key" ? [agent.id] : []), [agent?.kind, agent?.id, row])
  // One read per key: of an agent with many keys the newest are read, and the list says so.
  const keyIds = useMemo(() => allKeys?.slice(0, LOG_KEYS_MAX), [allKeys])
  const blocked = agent === undefined || row !== undefined || agent.kind === "key" ? undefined : sources.state === "failed" ? "failed" as const : sources.state === "ready" ? "missing" as const : undefined
  const settled = agent === undefined || sources.state !== "reading"

  // ---- The rows ----
  const requests = useRequests({
    api, self: session.principal_id, filters, keyIds, ready: view === "requests" && settled && blocked === undefined, atTop: useCallback(() => isAtTop(box.current), []),
  })
  const { rows, live } = requests
  const paste = usePasted(api, filters.q, view === "requests")
  const pasted = paste.found
  const people = usePeople(api, session.principal_id, view === "changes" || [...rows, ...(pasted?.state === "found" ? pasted.rows : [])].some((log) => log.auth === "console" && log.principal_id !== session.principal_id))
  const wordsOf = useWho(session, known, people)
  const text = filters.q.trim()
  const shown = useMemo(() => {
    if (pasted !== undefined) return pasted.state === "found" ? pasted.rows : []
    if (text === "") return rows
    return rows.filter((log) => {
      const words = wordsOf(log)
      return matchesText(text, [words.name, words.after, operationName(log.route), log.route, clientText(log, true), String(log.status), log.error_code, log.request_id, log.id, log.key_name])
    })
  }, [pasted, rows, text, wordsOf])

  // A pasted id opens its request, once: closing the inspector leaves it closed.
  const opened = useRef<string | undefined>(undefined)
  const found = pasted?.state === "found" ? pasted.rows[0]?.id : undefined
  useEffect(() => {
    if (pasted === undefined) { opened.current = undefined; return }
    if (found === undefined || opened.current === text) return
    opened.current = text
    if (openId !== found) setAddress({ open: `request:${found}`, tab: undefined }, { replace: true })
  }, [pasted, found, text])

  // ---- The open request ----
  const caps = useCaps(api, session, space)
  const spaceId = space?.id
  const scope = useMemo<VerbScope>(() => ({ api, spaceId, caps }), [api, spaceId, caps])
  const at = openId === undefined ? -1 : shown.findIndex((log) => log.id === openId)
  const onStep = view !== "requests" || at < 0 || shown.length < 2 ? undefined : (dir: -1 | 1) => {
    const next = shown[at + dir]
    if (next !== undefined) step({ kind: "request", id: next.id })
  }

  const exportRows = () => {
    saveFile(`mirabase-requests-${dayOf(Date.now())}.csv`, csvOf(rows, (log) => {
      const words = wordsOf(log)
      return { name: words.name, person: words.person }
    }))
  }
  const listing = view === "requests" && requests.state === "ready" && blocked === undefined
  return (
    <div className="x-page x-act-page">
      {view === "requests" && (
        <PageBar title={s("title")} count={listing ? s("count", { n: tallyText(tallyOf(rows.length, requests.complete), language), range: s(`range.${filters.range}`) }) : undefined}>
          {live.paused
            ? <span className="x-act-paused" role="status">{s("live.pause")} · <button type="button" className="x-link" onClick={live.start}>{s("live.resume")}</button></span>
            : (
              <button type="button" className="x-button x-act-live" data-phone="true" aria-pressed={live.on} aria-disabled={listing ? undefined : true} onClick={() => { if (live.on) live.stop(); else if (listing) live.start() }}>
                <i className="x-dot" data-tone={live.on ? "ok" : undefined} aria-hidden="true" />{s("live")}
              </button>
            )}
          <button type="button" className="x-button" aria-disabled={!listing || rows.length === 0 ? true : undefined} onClick={() => { if (listing && rows.length > 0) exportRows() }}>{s("export")}</button>
        </PageBar>
      )}
      <div className="x-split">
        <div className="x-split-main x-act-main">
          {view === "requests" && (
            <RequestList
              filters={filters} openId={openId} keysCut={(allKeys?.length ?? 0) > LOG_KEYS_MAX} requests={requests} shown={shown} pasted={pasted} sources={known} blocked={blocked} sourcesError={sources.state === "failed" ? sources.error : undefined}
              retry={() => { if (pasted?.state === "failed") paste.again(); else void sources.reload() }} wordsOf={wordsOf} self={session.principal_id} scope={scope} box={box}
            />
          )}
          {view === "changes" && <ChangesView {...page} q={filters.q} sources={known} people={people} />}
          {view === "queue" && (hasQueue() ? <QueueView {...page} /> : <QueueView {...page} absent />)}
        </div>
        {openId !== undefined && (
          <RequestInspector {...page} id={openId} tab={ref?.tab} onStep={onStep} log={[...shown, ...rows].find((log) => log.id === openId)} sources={known} sourcesRead={sources.state !== "reading"} />
        )}
      </div>
    </div>
  )
}
const NO_ROWS = [] as const
