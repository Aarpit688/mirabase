/**
 * Agents (`/agents`): the agents that can use the account and its API keys, one row each, and in the inspector's place
 * an open row, "Connect agent" or "New API key". The address holds all of it (`pages/agents/address.ts`).
 *
 * The panels stay mounted while the rows are read again: "New API key" shows a key that is shown once.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react"

import { edition } from "#edition"
import { managesTeam, type Api, type Session, type TeamMember } from "../api.ts"
import { useStrings } from "../i18n.ts"
import { useMcpSignIn } from "../features.ts"
import { useKeys } from "../shell/keys.ts"
import { Skeleton } from "../ui.tsx"
import { useAddress, useOpen } from "../x/open.ts"
import { PageBar } from "../x/PageBar.tsx"
import type { PageProps } from "../x/types.ts"
import { AGENT_TABS, closePlacePatch, connectPatch, newKeyPatch, placeOf, readAgentFilters } from "./agents/address.ts"
import { withRights } from "./agents/agents-view.ts"
import { AgentInspector, AgentPlaceholder } from "./agents/AgentInspector.tsx"
import { AgentList } from "./agents/AgentList.tsx"
import type { ConnectPanelProps, NewKeyProps } from "./agents/contract.ts"
import { rowOfKey, rowOfRef } from "./agents/sources.ts"
import { AGENTS_STRINGS } from "./agents/strings.ts"
import { useAgentSources } from "./agents/use-agent-sources.ts"
import "./agents/agents.css"

const SharedConnectPanel = lazy(() => import("./agents/ConnectPanel.tsx").then((module) => ({ default: module.ConnectPanel })))
const NewKey = lazy(() => import("./agents/NewKey.tsx").then((module) => ({ default: module.NewKey })))

/** The shared panel for an edition that has none of its own (`Edition.ConnectPanel`). */
function DefaultConnectPanel(props: ConnectPanelProps) {
  const signIn = useMcpSignIn(props.api)
  const issue = edition.issueAgentKey
  // Until it is known whether agents sign in here, the panel would show the steps of the other way for a moment.
  if (signIn === undefined) return <Skeleton height={160} />
  return <SharedConnectPanel {...props} signIn={signIn} allowKey={managesTeam(props.session)} {...(issue === undefined ? {} : { issue })} />
}

/** The team is read this far to know whose a key is; a person beyond it counts as unknown. */
const TEAM_PAGES = 10

/**
 * The team, for an Admin only: what an Admin may do to a key depends on whose it is. `undefined` while it is read (the
 * list waits, so no control appears later); `members` is absent where it is not needed or could not be read.
 */
function useTeamOf(api: Api, session: Session): { readonly members?: readonly TeamMember[] } | undefined {
  const needed = session.role === "admin"
  const [team, setTeam] = useState<{ readonly members?: readonly TeamMember[] } | undefined>(undefined)
  useEffect(() => {
    if (!needed) return
    let live = true
    const read = async () => {
      const members: TeamMember[] = []
      let cursor: string | undefined
      for (let page = 0; page < TEAM_PAGES; page += 1) {
        const answer = await api.listMembers(cursor)
        members.push(...answer.data)
        cursor = answer.next_cursor
        if (cursor === undefined) break
      }
      return members
    }
    read().then((members) => { if (live) setTeam({ members }) }, () => { if (live) setTeam({}) })
    return () => { live = false }
  }, [api, needed])
  return needed ? team : NO_TEAM
}
const NO_TEAM = {}

export function Agents(page: PageProps) {
  const { api, session, space } = page
  const s = useStrings(AGENTS_STRINGS)
  const { params, set } = useAddress()
  const { open, step } = useOpen()
  const sources = useAgentSources(api, session)
  const team = useTeamOf(api, session)
  const { reload } = sources
  const place = placeOf(params)
  const manages = managesTeam(session)
  const read = sources.state === "ready" && team !== undefined ? sources.read : undefined
  const rows = useMemo(() => (read === undefined ? [] : withRights(read.rows, session, team?.members)), [read, session, team])
  const row = place?.panel !== "record" ? undefined : rowOfRef(rows, place.ref) as (typeof rows)[number] | undefined
  const filters = useMemo(() => readAgentFilters(params), [params])
  const [order, setOrder] = useState<readonly string[]>([])
  // The same rows in the same order are no change.
  const ordered = useCallback((ids: readonly string[]) => { setOrder((now) => (now.join("\n") === ids.join("\n") ? now : ids)) }, [])

  const close = useCallback(() => { set(closePlacePatch) }, [set])
  const changed = useCallback(() => reload(), [reload])
  const openAgent = useCallback<NewKeyProps["onOpenAgent"]>((what) => {
    void reload().then((fresh) => {
      const found = fresh?.rows.find((item) => ("connectionId" in what ? item.connection?.id === what.connectionId : item === rowOfKey(fresh.rows, what.keyId)))
      if (found?.open !== undefined) open({ kind: found.open, id: found.id })
    })
  }, [open, reload])
  const connect = () => { if (place?.panel !== "connect") set(connectPatch()) }
  useKeys("page", { c: connect })

  const at = row === undefined ? -1 : order.indexOf(row.id)
  const stepRow = (dir: -1 | 1) => {
    const next = rows.find((item) => item.id === order[at + dir])
    if (next?.open !== undefined) step({ kind: next.open, id: next.id, ...(params.get("tab") === null ? {} : { tab: params.get("tab") ?? "" }) })
  }

  const panel = { ...page, spaceId: space?.id, onClose: close, onIssued: changed, onOpenAgent: openAgent }
  const ConnectPanel = edition.ConnectPanel ?? DefaultConnectPanel
  const connecting = place?.panel === "connect"
  const issuing = place?.panel === "newKey"
  return (
    <div className="x-page x-agt-page">
      <PageBar title={s("title")}>
        {manages && <button type="button" className="x-button" aria-pressed={issuing} onClick={() => { if (!issuing) set(newKeyPatch()) }}>{s("newKey")}</button>}
        {/* While a panel is open its own step is the one primary action; the button stays in its place, outlined. */}
        <button type="button" className="x-button" data-primary={connecting || issuing ? undefined : "true"} aria-pressed={connecting} aria-keyshortcuts="C" onClick={connect}>{s("connect")}</button>
      </PageBar>
      <AgentList
        {...page} read={read} rows={rows} error={sources.state === "failed" ? { error: sources.error } : undefined} filters={filters}
        openRow={row} onChanged={changed} onOrder={ordered}
      >
        <Suspense fallback={<Skeleton height={160} />}>
          {connecting && <ConnectPanel {...panel} start={place.start} />}
          {/* Another key to start from is another form. A person who cannot create keys gets no form that would fail. */}
          {issuing && manages && <NewKey key={place.replace ?? place.from ?? "new"} {...panel} replace={place.replace} from={place.from} />}
        </Suspense>
        {place?.panel === "record" && (row === undefined || read === undefined
          ? sources.state !== "failed" && <AgentPlaceholder kind={place.ref.kind === "key" ? "key" : "agent"} reading={read === undefined} />
          : (
            <AgentInspector
              key={row.id} {...page} row={row} read={read} tab={AGENT_TABS.find((tab) => tab === params.get("tab")) ?? "overview"}
              onStep={at >= 0 && order.length > 1 ? stepRow : undefined} onChanged={changed}
            />
          ))}
      </AgentList>
    </div>
  )
}
