/**
 * The list of the Agents page with the bar over it: agents, API keys and, on a local console, what was found on this
 * computer, as three groups of one list. What stands in the inspector's place (`children`) is beside it.
 *
 * What no longer works is left out unless the address asks for it (`view=revoked`). Ticked rows can only be revoked;
 * the bar then holds that verb and its question. The list never says that there is nothing while a part was not read.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"

import { managesTeam } from "../../api.ts"
import { joinNames, useI18n, useStrings } from "../../i18n.ts"
import { useKeys } from "../../shell/keys.ts"
import { exactly, tallyOf, tallyText } from "../../tally.ts"
import { ageText, formatShortDate, formatTimestamp } from "../../time.ts"
import { ConfirmFoot } from "../../x/ConfirmFoot.tsx"
import { reasonOfError } from "../../x/errors.ts"
import { FilterBar } from "../../x/FilterBar.tsx"
import { FilterPicker, type PickGroup } from "../../x/FilterPicker.tsx"
import { cutKeys } from "../../x/key-text.ts"
import { List, type Column } from "../../x/List.tsx"
import { hrefOf, onLinkClick, useAddress, withFilters } from "../../x/open.ts"
import { offerVerbs, useVerbContext, useVerbs, verbSetOf, type VerbScope } from "../../x/registry.ts"
import { SelectionBar } from "../../x/SelectionBar.tsx"
import type { BoardState, IconName, PageProps, VerbChange } from "../../x/types.ts"
import { useCaps } from "../../x/use-caps.ts"
import { VerbButtons, type VerbAsk } from "../../x/VerbButtons.tsx"
import { AGENTS_PATH, connectHref, connectStartOf, type AgentFilters } from "./address.ts"
import { accessText, daysLeft, expiresSoon, filterRows, labelsOf, type AgentItem } from "./agents-view.ts"
import type { AgentSourcesRead } from "./contract.ts"
import { rowName } from "./sources.ts"
import { AGENTS_STRINGS, type AgentsKey } from "./strings.ts"

export type AgentListProps = PageProps & {
  /** `undefined` while the first read runs, and when it failed (`error`). */
  readonly read: AgentSourcesRead | undefined
  readonly rows: readonly AgentItem[]
  readonly error?: { readonly error: unknown } | undefined
  readonly filters: AgentFilters
  readonly openRow: AgentItem | undefined
  readonly onChanged: () => void
  /** The rows on screen in their order, for Previous and Next of the inspector. */
  readonly onOrder: (ids: readonly string[]) => void
  readonly children: ReactNode
}

type Group = AgentItem["group"]
type Row = { readonly id: string; readonly group: Group; readonly item?: AgentItem; readonly count?: number }

const GROUPS: readonly { readonly id: Group; readonly label: AgentsKey }[] = [
  { id: "agent", label: "group.agents" }, { id: "key", label: "group.keys" }, { id: "host", label: "group.found" },
]
const NO_IDS: ReadonlySet<string> = new Set()
const idOf = (row: Row): string => row.id

/** What could not be read, each part by its name. */
function useMissing(read: AgentSourcesRead | undefined): readonly string[] {
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  return useMemo(() => {
    if (read === undefined || read.complete) return []
    const lines: string[] = []
    if (read.keysError !== undefined) lines.push(`${s("part.keys")} ${reasonOfError(read.keysError, t, language)}`)
    if (read.signIn === "failed") lines.push(s("part.signin"))
    for (const problem of read.read?.problems ?? []) {
      if (problem.part === "members") {
        const names = joinNames(problem.spaces, language)
        lines.push(problem.spaces.length === 1 ? t("agentKeys.problem.membersOne", { names }) : t("agentKeys.problem.members", { count: problem.spaces.length, names }))
      } else lines.push(t(problem.part === "clients" ? "agentKeys.problem.clients" : "agentKeys.problem.principals"))
    }
    if (read.read?.truncated === true) lines.push(s("part.cut"))
    if ((read.read?.spacesSkipped ?? 0) > 0) lines.push(t("agentKeys.spacesSkipped", { count: read.read?.spacesSkipped ?? 0 }))
    return lines.length > 0 ? lines : [s("part.title")]
  }, [read, t, language, s])
}

export function AgentList(p: AgentListProps) {
  const { api, session, space, read, rows, filters, openRow, onChanged, onOrder } = p
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const { params, set } = useAddress()
  const caps = useCaps(api, session, space)
  const manages = managesTeam(session)
  const self = session.principal_id
  const expiring = filters.expiring && !filters.revoked
  const [closed, setClosed] = useState<ReadonlySet<string>>(NO_IDS)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(NO_IDS)
  const [ask, setAsk] = useState<VerbAsk | undefined>(undefined)
  const [focused, setFocused] = useState<string | undefined>(undefined)

  // ---- The rows ----
  const kept = useMemo(
    () => filterRows(rows, filters, { expiring, language, self, you: s("you") }),
    [rows, filters, expiring, language, self, s],
  )
  const shown = useMemo<readonly Row[]>(() => GROUPS.flatMap(({ id }) => {
    const items = kept.filter((row) => row.group === id)
    if (items.length === 0) return []
    return [{ id: `group:${id}`, group: id, count: items.length }, ...(closed.has(id) ? [] : items.map((item) => ({ id: item.id, group: id, item })))]
  }), [kept, closed])
  const order = useMemo(() => shown.flatMap((row) => (row.item?.open === undefined ? [] : [row.id])), [shown])
  useEffect(() => { onOrder(order) }, [order, onOrder])
  const byId = useMemo(() => new Map(shown.map((row) => [row.id, row])), [shown])

  // ---- Ticks and verbs ----
  const tickable = useMemo(() => shown.flatMap((row) => (row.item?.status === "active" && row.item.may.revoke ? [row.item] : [])), [shown])
  const picked = useMemo(() => tickable.filter((row) => ticked.has(row.id)), [tickable, ticked])
  // The head's box counts every row of the list, the group rows and those without a box too.
  const selected = useMemo<ReadonlySet<string>>(
    () => (picked.length > 0 && picked.length === tickable.length ? new Set(shown.map(idOf)) : new Set(picked.map((row) => row.id))),
    [picked, tickable, shown],
  )
  const select = useCallback((ids: ReadonlySet<string>) => { setTicked(new Set(tickable.filter((row) => ids.has(row.id)).map((row) => row.id))) }, [tickable])
  const done = useCallback((_change: VerbChange) => { setTicked(NO_IDS); onChanged() }, [onChanged])
  const scope = useMemo<VerbScope>(() => ({ api, spaceId: space?.id, caps, done }), [api, space?.id, caps, done])
  const agentVerbs = useVerbContext<AgentItem>("agent", scope)
  const keyVerbs = useVerbContext<AgentItem>("key", scope)
  const setOf = (row: AgentItem) => {
    const { verbs, ctx } = row.open === "key" ? keyVerbs : agentVerbs
    return verbSetOf(row.open === "key" ? "key" : "agent", verbs, [row], ctx)
  }
  const inHand = useMemo<readonly AgentItem[]>(() => {
    if (picked.length > 0) return picked
    const one = openRow ?? (focused === undefined ? undefined : byId.get(focused)?.item)
    return one?.open === undefined ? [] : [one]
  }, [picked, openRow, focused, byId])
  const hand = useVerbs<AgentItem>(inHand.length > 0 && inHand.every((row) => row.open === "key") ? "key" : "agent", inHand, scope)
  useEffect(() => { offerVerbs(inHand.length === 0 ? undefined : hand) }, [inHand, hand])
  useEffect(() => () => { offerVerbs(undefined) }, [])

  const filtered = filters.q !== "" || filters.kind !== undefined || filters.space !== undefined || (filters.access !== undefined && !filters.revoked) || expiring
  const clearFilters = useCallback(() => {
    set({ q: undefined, kind: undefined, space: undefined, access: undefined, expiring: undefined }, { replace: true })
  }, [set])
  useKeys("page", {
    Escape: () => {
      if (ask !== undefined) ask.cancel()
      else if (picked.length > 0) setTicked(NO_IDS)
      else if (filtered) clearFilters()
      else return false
      return undefined
    },
  })

  // ---- The bar ----
  const ended = rows.filter((row) => row.status !== "active").length
  const soon = rows.filter((row) => expiresSoon(row)).length
  const complete = read?.complete === true
  const spaces = useMemo(() => {
    const names = new Map((read?.spaces ?? []).map((item) => [item.id, item.name]))
    return [...names].map(([id, label]) => ({ id, label }))
  }, [read])
  const groups: readonly PickGroup[] = [
    ...(manages ? [{ id: "kind", label: s("filter.kind"), options: [{ id: "agent", label: s("group.agents") }, { id: "key", label: s("group.keys") }] }] : []),
    ...(spaces.length > 0 ? [{ id: "space", label: s("filter.space"), options: spaces }] : []),
    ...(filters.revoked ? [] : [{ id: "access", label: s("filter.access"), options: (["write", "review", "read"] as const).map((id) => ({ id, label: s(`level.${id}`) })) }]),
  ]
  const here = typeof location === "undefined" ? { pathname: AGENTS_PATH, search: "" } : { pathname: location.pathname, search: params.toString() }
  const viewHref = (() => {
    const next = new URLSearchParams(params)
    if (filters.revoked) next.delete("view")
    else { next.set("view", "revoked"); next.delete("access") }
    const query = next.toString()
    return `${AGENTS_PATH}${query === "" ? "" : `?${query}`}`
  })()
  const bar = ask !== undefined
    ? <div className="x-selectionbar"><ConfirmFoot text={ask.text} danger={ask.danger} onConfirm={ask.confirm} onCancel={ask.cancel} {...(ask.returnTo === undefined ? {} : { returnTo: ask.returnTo })} /></div>
    : picked.length > 0
      ? <SelectionBar count={picked.length} set={hand} onClear={() => { setTicked(NO_IDS) }} />
      : (
        <FilterBar
          field={{
            value: filters.q, label: s("filter"), onChange: (value) => { set({ q: value === "" ? undefined : cutKeys(value) }, { replace: true }) },
            found: filters.q === "" || read === undefined ? undefined : s("found", { n: kept.length }),
          }}
          left={groups.length === 0 ? undefined : (
            <FilterPicker
              label={t("x.filter")} groups={groups} values={{ kind: filters.kind, space: filters.space, access: filters.revoked ? undefined : filters.access }}
              onPick={(group, option) => { set({ [group]: option }) }}
            />
          )}
          chips={manages && !filters.revoked ? [{
            id: "expiring", label: s("expiring"), tone: "bad", on: expiring, onToggle: () => { set({ expiring: expiring ? undefined : "1" }, { replace: true }) },
            ...(soon === 0 ? {} : { count: tallyOf(soon, complete) }),
          }] : []}
          right={(filters.revoked || ended > 0) && (
            <a className="x-link" href={viewHref} onClick={onLinkClick}>
              {filters.revoked ? s("ended.back") : <>{s("ended")} <span className="x-num">{tallyText(tallyOf(ended, complete), language)}</span></>}
            </a>
          )}
        />
      )

  // ---- The table ----
  const muted = (text: string) => <span>{text}</span>
  const accessCell = (item: AgentItem): ReactNode => {
    if (item.found !== undefined) {
      return (
        <>
          <span>{t(`agentKeys.hosts.${item.found.status}`)}</span>
          {item.found.status !== "connected" && <a className="x-link" href={hostHref(item)} onClick={onLinkClick}>{s("connect")}</a>}
        </>
      )
    }
    if (item.status !== "active") return muted(s(`status.${item.status}`))
    const phrase = accessText(item.access, s)
    const labels = labelsOf(item)
    const whole = labels === undefined ? phrase : `${phrase} · ${labels}`
    return <span title={whole}>{whole}</span>
  }
  const expiryCell = (item: AgentItem): ReactNode => {
    const days = daysLeft(item)
    if (item.kind === "host") return null
    // A sign-in has no end the console is told of: a dash, not "Never".
    if (item.kind === "signin" || item.keys.length === 0) return muted("–")
    if (days === undefined || item.expiresAt === undefined) return muted(s("never"))
    return <span title={formatTimestamp(item.expiresAt, language)} data-soon={expiresSoon(item) ? "true" : undefined}>{s("days", { n: days })}</span>
  }
  const columns: readonly Column<Row>[] = [
    { id: "access", head: s("col.access"), width: "minmax(180px, 2fr)", phone: "line", cell: (row) => (row.item === undefined ? null : accessCell(row.item)) },
    {
      id: "seen", head: s("col.seen"), width: "88px", hideBelow: 700, phone: "hide",
      cell: ({ item }) => (item === undefined || item.kind === "host" ? null
        : item.lastSeenAt === undefined ? muted("–") : <span title={formatTimestamp(item.lastSeenAt, language)}>{ageText(item.lastSeenAt, language)}</span>),
    },
    filters.revoked
      ? { id: "ended", head: s("col.ended"), width: "76px", align: "end", phone: "side", cell: ({ item }) => (item?.endedAt === undefined ? null : <span title={formatTimestamp(item.endedAt, language)}>{formatShortDate(item.endedAt, language)}</span>) }
      : { id: "expires", head: s("col.expires"), width: "72px", align: "end", phone: "side", cell: ({ item }) => (item === undefined ? null : expiryCell(item)) },
  ]
  const hostHref = (item: AgentItem): string => withFilters(connectHref(connectStartOf(item.found?.host ?? "")), here)
  const nameOf = (row: Row): string => (row.item === undefined ? s(GROUPS.find((group) => group.id === row.group)?.label ?? "group.agents") : rowName(row.item, language))
  const linkOf = (row: Row): string => {
    const { item } = row
    if (item === undefined) return `${AGENTS_PATH}${here.search === "" ? "" : `?${here.search}`}`
    return item.open === undefined ? hostHref(item) : hrefOf(AGENTS_PATH, { kind: item.open, id: item.id }, params)
  }
  const afterName = (row: Row): ReactNode => {
    const { item } = row
    if (item === undefined) return <span className="x-row-after x-num">{tallyText(row.group === "host" ? exactly(row.count ?? 0) : tallyOf(row.count ?? 0, complete), language)}</span>
    const who = item.personId === undefined ? undefined : item.personId === self ? s("you") : item.person
    // Two agents of one name: the day each connected tells them apart.
    const extra = [who, item.twin === true && item.createdAt !== undefined ? formatShortDate(item.createdAt, language) : undefined, item.older === true ? s("older") : undefined].filter((part) => part !== undefined)
    return extra.length === 0 ? null : <span className="x-agt-who">· {extra.join(" · ")}</span>
  }
  const toggle = (row: Row) => {
    setClosed((now) => {
      const next = new Set(now)
      if (!next.delete(row.group)) next.add(row.group)
      return next
    })
  }

  const missing = useMissing(read)
  const clear = <button type="button" className="x-button" onClick={clearFilters}>{t("common.clearFilters")}</button>
  const state: BoardState = p.error !== undefined ? { kind: "error", title: s("failed"), message: reasonOfError(p.error.error, t, language), retry: onChanged }
    : read === undefined ? { kind: "loading" }
      : shown.length > 0 ? { kind: "ready" }
        : !manages && read.signIn === "none" ? { kind: "denied", title: s("denied") }
          : filtered && rows.length > 0 ? { kind: "empty", title: s("none"), action: clear }
            : !complete ? { kind: "empty", title: s("none.unread") }
              : filters.revoked ? { kind: "empty", title: s("none.ended") }
                : rows.length > 0 ? { kind: "empty", title: s("none.active") }
                  : { kind: "empty", title: s(manages ? "empty" : "empty.member") }

  return (
    <>
      {bar}
      <div className="x-split">
        <div className="x-split-main">
          {missing.length > 0 && (
            <div className="x-agt-unread" role="alert">
              <span>{missing.join(" ")}</span>
              <button type="button" className="x-link" onClick={onChanged}>{t("common.retry")}</button>
            </div>
          )}
          <div
            className="x-agt-list"
            onClickCapture={(event) => {
              // A group's name opens and closes it, as the rest of its row does; with a modifier key the link is the browser's.
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return
              const link = event.target.closest("a.x-row-link")
              const row = byId.get(link?.closest<HTMLElement>("tr[data-row]")?.dataset["row"] ?? "")
              if (link === null || row === undefined || row.item !== undefined) return
              event.preventDefault()
              event.stopPropagation()
              toggle(row)
            }}
          >
            <List<Row>
              rows={shown} idOf={idOf} nameOf={nameOf} hrefOf={linkOf} columns={columns} label={s("title")} state={state} openId={openRow?.id}
              tree={{ levelOf: (row) => (row.item === undefined ? 0 : 1), expanded: (row) => (row.item === undefined ? !closed.has(row.group) : undefined), toggle }}
              iconOf={(row): IconName => (row.group === "key" ? "key" : "agent")} afterName={afterName}
              markOf={(row) => (row.item === undefined ? undefined : tickable.includes(row.item) ? undefined : "fixed")}
              onFocusRow={(row) => { setFocused(row?.id) }}
              {...(tickable.length > 0 ? { selected, onSelect: select } : {})}
              menuOf={(row) => (row.item?.open === undefined ? null : <VerbButtons set={setOf(row.item)} list="menu" max={0} onAsk={setAsk} />)}
            />
          </div>
          {!manages && state.kind !== "denied" && read !== undefined && <p className="x-agt-note x-agt-scope">{t("agents.memberScope")}</p>}
        </div>
        {p.children}
      </div>
    </>
  )
}
