/** One agent or one key in the inspector: what it may do, its last requests, what it asked to change, its credential. */
import { useCallback, useMemo } from "react"

import { useI18n, useStrings } from "../../i18n.ts"
import { ageText, formatDate } from "../../time.ts"
import { Skeleton } from "../../ui.tsx"
import { Inspector } from "../../x/Inspector.tsx"
import { useVerbs, type VerbScope } from "../../x/registry.ts"
import type { PageProps } from "../../x/types.ts"
import { useCaps } from "../../x/use-caps.ts"
import { AccessBlock } from "./AccessBlock.tsx"
import type { AgentTab } from "./address.ts"
import { LastRequests, RequestsTab } from "./AgentRequests.tsx"
import type { AgentItem } from "./agents-view.ts"
import type { AgentSourcesRead } from "./contract.ts"
import { CredentialTab } from "./CredentialTab.tsx"
import { rowName } from "./sources.ts"
import { AGENTS_STRINGS } from "./strings.ts"

export type AgentInspectorProps = PageProps & {
  readonly row: AgentItem
  readonly read: AgentSourcesRead
  readonly tab: AgentTab
  readonly onStep?: ((dir: -1 | 1) => void) | undefined
  readonly onChanged: () => unknown
}

export function AgentInspector(p: AgentInspectorProps) {
  const { api, session, space, row, read, tab, onChanged } = p
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const caps = useCaps(api, session, space)
  const done = useCallback(() => { onChanged() }, [onChanged])
  const scope = useMemo<VerbScope>(() => ({ api, spaceId: space?.id, caps, done }), [api, space?.id, caps, done])
  const items = useMemo(() => [row], [row])
  const verbs = useVerbs<AgentItem>(row.open === "key" ? "key" : "agent", items, scope)
  const person = row.personId === undefined ? undefined : row.personId === session.principal_id ? s("you") : row.person
  const crumb = row.kind === "signin" ? (person === undefined ? s("crumb.signinOnly") : s("crumb.signin", { person })) : person
  const created = row.createdAt === undefined ? undefined : formatDate(row.createdAt, language)
  // Another person is named; one's own says nothing more than the line under the title does.
  const by = row.personId === session.principal_id ? undefined : row.person
  const isKey = row.kind === "key"
  const meta = [
    row.lastSeenAt === undefined ? t("agentKeys.notUsed") : s("meta.last", { when: ageText(row.lastSeenAt, language) }),
    created === undefined ? undefined
      : by === undefined ? s(isKey ? "meta.created" : "meta.connected", { date: created })
        : s(isKey ? "meta.createdBy" : "meta.connectedBy", { date: created, person: by }),
    row.status !== "active" && row.endedAt !== undefined ? s("meta.ended", { date: formatDate(row.endedAt, language) }) : undefined,
    row.status === "active" && row.expiresAt !== undefined ? s("meta.expires", { date: formatDate(row.expiresAt, language) }) : undefined,
  ].filter((part) => part !== undefined)
  const props = { api, session, space, row, read, onChanged }
  return (
    <Inspector<AgentItem>
      icon={row.group === "key" ? "key" : "agent"} title={rowName(row, language)} crumb={crumb} verbs={verbs} onStep={p.onStep} tab={tab}
      tabs={(["overview", "requests", "writes", "credential"] as const).map((id) => ({ id, label: s(`tab.${id}`) }))}
      meta={(
        <>
          <span className="x-state" data-state={row.status === "active" ? undefined : "rejected"}>{s(`status.${row.status}`)}</span>
          {meta.map((part) => <span key={part}>{part}</span>)}
        </>
      )}
    >
      {tab === "overview" && (
        <>
          {row.older === true && row.status === "active" && row.kind === "signin" && <p className="x-agt-note x-agt-lead">{s("older")}</p>}
          <AccessBlock {...props} />
          <LastRequests api={api} session={session} row={row} />
        </>
      )}
      {tab === "requests" && <RequestsTab key="requests" api={api} session={session} row={row} writes={false} />}
      {tab === "writes" && <RequestsTab key="writes" api={api} session={session} row={row} writes />}
      {tab === "credential" && <CredentialTab {...props} />}
    </Inspector>
  )
}

/** An address that names a record while the rows are read, and one that is not among them. */
export function AgentPlaceholder({ kind, reading }: { readonly kind: "agent" | "key"; readonly reading: boolean }) {
  const { t } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  return (
    <Inspector icon={kind} title={reading ? t("common.loading") : s("missing")}>
      {reading ? <div aria-busy="true" className="x-agt-pending"><Skeleton width="70%" height={12} /><Skeleton width="50%" height={12} /><Skeleton width="60%" height={12} /></div>
        : <p className="x-agt-note">{s("missing.body")}</p>}
    </Inspector>
  )
}
