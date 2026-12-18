/**
 * The Connected agents diagram. When the account's Spaces are known it is a map (`SpaceMap`): the account, its Spaces,
 * and each agent joined to every Space it can reach, so a reader sees which agents reach a Space and which Spaces an
 * account holds. Without the Spaces (not read yet, or refused): the account in the middle, one box per connected agent
 * (`AgentLink`), one edge per active agent. A solid edge can write, a dash-dot one writes under review, a dotted one only reads (read-only connection, no
 * write permission, or MCP writes off for the account); in a narrow drawing the edges hang off one shared line. Revoked
 * agents (API key agents only; the MCP section lists its revoked connections in a table) sit apart below a rule, greyed,
 * without an edge. Geometry is in `agents-graph-layout.ts`; this file only draws it and handles focus and selection.
 * Plain SVG, sized in real pixels. The legend and the hint are drawn once per page (`AgentsLegend`).
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"

export type { SpaceRef } from "./agents-graph-layout.ts"

import { fitText, layoutAgents, layoutSpaceMap, MORE_SPACES, NODE_H, textWidth, type PlacedAgent, type SpaceRef } from "./agents-graph-layout.ts"
import { useI18n } from "./i18n.ts"

const NAME_SIZE = 12
const META_SIZE = 10.5
const INSET = 10
/** Below this box width the "Unverified" badge shrinks to "!" (the full word stays in the label and the details). */
const FULL_BADGE_MIN_W = 200

/**
 * One agent in the diagram, whatever connects it: an MCP sign-in connection (`linkOfConnection`) or an agent that uses
 * API keys (`pages/AgentKeys.tsx`). The diagram reads nothing else.
 */
export type AgentLink = {
  readonly id: string
  readonly name: string
  /** The client the agent runs in, when it differs from the name: shown in the box's tooltip and label. */
  readonly client?: string
  /** `false` draws the "Unverified" badge; leave it out where verification does not apply. */
  readonly verified?: boolean
  readonly spaces: "all" | readonly string[]
  /**
   * The Spaces the map joins it to, when that differs from `spaces`: an "all" grant of another person reaches only that
   * person's Spaces (an empty list when they are not known: no lines, the box still says "All Spaces").
   */
  readonly reach?: readonly string[]
  /** How many connections this box stands for (a grouped box); the Space counts add them up. */
  readonly count?: number
  /** Can it write right now? A solid edge. */
  readonly writes: boolean
  /** Do its writes wait for review? */
  readonly review?: boolean
  readonly status: "active" | "revoked"
  readonly last_used?: string
}

/** The legend of the diagrams and the one hint, drawn once per page above the diagrams. */
export function AgentsLegend({ hint = true }: { readonly hint?: boolean }) {
  const { t } = useI18n()
  return (
    <div className="ag-legend-bar">
      <ul className="ag-legend" aria-hidden="true">
        <li><i className="ag-swatch" />{t("connections.readWrite")}</li>
        <li><i className="ag-swatch is-review" />{t("agentKeys.reviewShort")}</li>
        <li><i className="ag-swatch is-read" />{t("connections.readOnlyShort")}</li>
        <li><i className="ag-swatch is-revoked" />{t("connections.revoked")}</li>
      </ul>
      {hint && <p className="small muted ag-hint">{t("connections.select")}</p>}
    </div>
  )
}

export function AgentsGraph({ agents, spaces, reachers, label, account, accountTitle, centerNote, selected, onSelect }: {
  readonly agents: readonly AgentLink[]
  /**
   * The account's Spaces, in its order. With them the diagram is a map (account, its Spaces, and the agents joined to
   * each Space they can reach); without them (not read yet, or refused) the agents hang off the account alone.
   */
  readonly spaces?: readonly SpaceRef[] | undefined
  /**
   * What every active connection reaches, drawn or not (boxes past the diagram's limit, grouped boxes): the Space boxes
   * count these. Defaults to the drawn agents, each counted `count` times.
   */
  readonly reachers?: readonly ("all" | readonly string[])[] | undefined
  /** The name of the diagram for assistive technology: the section's title. */
  readonly label: string
  /** The account's name ("Acme", or "Your account"), under the "Account" label. */
  readonly account: string
  /** The full account (the email), in the account box's tooltip and label. */
  readonly accountTitle?: string | undefined
  /** A line under the account when nothing can write (MCP writes off for the account); the box is drawn as off. */
  readonly centerNote?: string | undefined
  readonly selected: string | undefined
  readonly onSelect: (id: string | undefined) => void
}) {
  const { t } = useI18n()
  const host = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(880)
  // Measured before the first paint, so the drawing never jumps from a guessed width.
  useLayoutEffect(() => {
    const element = host.current
    if (element === null) return
    const measure = () => { if (element.clientWidth > 0) setWidth(element.clientWidth) }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [])

  const [space, setSpace] = useState<string | undefined>(undefined)
  // A pick made elsewhere (a table row) replaces the Space highlight.
  useEffect(() => { if (selected !== undefined) setSpace(undefined) }, [selected])
  const active = agents.filter((agent) => agent.status === "active")
  const revoked = agents.filter((agent) => agent.status !== "active")
  if (spaces !== undefined && spaces.length > 0) {
    return (
      <div className="agents-graph" ref={host}>
        <SpaceMap
          width={width} agents={agents} active={active} revoked={revoked} spaces={spaces} reachers={reachers} label={label} account={account}
          accountTitle={accountTitle} centerNote={centerNote} selected={selected} onSelect={onSelect} space={space} onSpace={setSpace}
          host={host}
        />
      </div>
    )
  }
  const layout = layoutAgents(width, active.map((agent) => agent.id), revoked.map((agent) => agent.id), textWidth(account, NAME_SIZE) + 2 * INSET + 2)
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const ordered = layout.agents.filter((agent) => byId.has(agent.id))

  const spacesOf = (link: AgentLink) => link.spaces === "all"
    ? t("connections.allSpacesLong")
    : link.spaces.length === 1 ? t("connections.spaceCountOne") : t("connections.spaceCount", { count: link.spaces.length })
  const accessText = (link: AgentLink) => link.status !== "active"
    ? t("connections.revoked")
    : !link.writes ? t("connections.readOnlyShort") : link.review === true ? t("agentKeys.reviewShort") : t("connections.readWrite")

  const onKey = (event: KeyboardEvent<SVGGElement>, index: number, id: string) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      onSelect(selected === id ? undefined : id)
      return
    }
    if (event.key === "Escape") {
      onSelect(undefined)
      return
    }
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const nodes = host.current?.querySelectorAll<SVGGElement>(".ag-node")
    nodes?.[(index + step + ordered.length) % ordered.length]?.focus()
  }

  const node = (agent: PlacedAgent, index: number) => {
    const link = byId.get(agent.id)
    if (link === undefined) return null
    const unverified = link.verified === false
    const badge = agent.w >= FULL_BADGE_MIN_W ? t("connections.unverified").toUpperCase() : "!"
    const badgeW = Math.ceil(textWidth(badge, META_SIZE)) + 10
    const nameRoom = agent.w - 2 * INSET - (unverified ? badgeW + 6 : 0)
    const meta = `${accessText(link)} · ${spacesOf(link)}`
    const classes = ["ag-node", agent.side === "revoked" ? "is-revoked" : "", selected === agent.id ? "is-selected" : ""].filter(Boolean).join(" ")
    const nodeLabel = t("connections.nodeLabel", { name: link.name, access: accessText(link), spaces: spacesOf(link) })
      + (unverified ? ` · ${t("connections.unverified")}` : "")
    return (
      <g
        key={agent.id} className={classes} role="button" tabIndex={0} aria-pressed={selected === agent.id} aria-label={nodeLabel}
        onClick={() => { onSelect(selected === agent.id ? undefined : agent.id) }}
        onKeyDown={(event) => { onKey(event, index, agent.id) }}
      >
        <title>{link.client === undefined || link.client === link.name ? nodeLabel : `${nodeLabel} · ${link.client}`}</title>
        <rect className="ag-box" x={agent.x + 0.5} y={agent.y + 0.5} width={agent.w - 1} height={NODE_H - 1} />
        <text className="ag-name" x={agent.x + INSET} y={agent.y + 20}>{fitText(link.name, nameRoom, NAME_SIZE)}</text>
        {unverified && (
          <g className="ag-badge" aria-hidden="true">
            <title>{t("connections.unverifiedHint")}</title>
            <rect x={agent.x + agent.w - INSET - badgeW + 0.5} y={agent.y + 8.5} width={badgeW - 1} height={15} />
            <text x={agent.x + agent.w - INSET - badgeW / 2} y={agent.y + 19.5} textAnchor="middle">{badge}</text>
          </g>
        )}
        <text className="ag-meta" x={agent.x + INSET} y={agent.y + 37}>{fitText(meta.toUpperCase(), agent.w - 2 * INSET, META_SIZE)}</text>
      </g>
    )
  }

  const { center } = layout
  return (
    <div className="agents-graph" ref={host}>
      <svg
        className="ag-svg" width={layout.width} height={layout.height} viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
        role="group" aria-label={label}
      >
        {layout.bus !== undefined && (
          <g className="ag-bus" aria-hidden="true">
            <line x1={layout.bus.from} y1={layout.bus.y} x2={layout.bus.x} y2={layout.bus.y} />
            <line x1={layout.bus.x} y1={layout.bus.y1} x2={layout.bus.x} y2={layout.bus.y2} />
          </g>
        )}
        {layout.edges.map((edge) => {
          const link = byId.get(edge.id)
          const style = link?.writes !== true ? " is-read" : link.review === true ? " is-review" : ""
          return (
            <g key={edge.id} className={`ag-edge${style}${selected === edge.id ? " is-selected" : ""}`} aria-hidden="true">
              <line x1={edge.x1} y1={edge.y1} x2={edge.x2} y2={edge.y2} />
              <rect x={edge.x2 - (edge.x2 > edge.x1 ? 4 : 0)} y={edge.y2 - 2} width={4} height={4} />
            </g>
          )
        })}
        <g
          className={`ag-center${centerNote === undefined ? "" : " is-off"}`} role="img"
          aria-label={`${t("connections.account")}: ${accountTitle ?? account}${centerNote === undefined ? "" : `, ${centerNote}`}`}
        >
          <title>{accountTitle ?? account}</title>
          <rect className="ag-box" x={center.x + 0.5} y={center.y + 0.5} width={center.w - 1} height={center.h - 1} />
          <text className="ag-meta" x={center.x + INSET} y={center.y + 19}>{`/ ${t("connections.account").toUpperCase()}`}</text>
          <text className="ag-name" x={center.x + INSET} y={center.y + 37}>{fitText(account, center.w - 2 * INSET, NAME_SIZE)}</text>
          {centerNote !== undefined && (
            <text className="ag-meta ag-off" x={center.x + INSET} y={center.y + 53}>{fitText(centerNote.toUpperCase(), center.w - 2 * INSET, META_SIZE)}</text>
          )}
        </g>
        {layout.revokedRule !== undefined && (
          <g className="ag-rule" aria-hidden="true">
            <line x1={0} y1={layout.revokedRule.y + 0.5} x2={layout.width} y2={layout.revokedRule.y + 0.5} />
            <text className="ag-meta" x={0} y={layout.revokedRule.labelY}>{`/ ${t("connections.revoked").toUpperCase()}`}</text>
          </g>
        )}
        {ordered.map(node)}
      </svg>
    </div>
  )
}

/** What an agent box says under its name, and its accessible label. Shared by both drawings. */
function useAgentText() {
  const { t } = useI18n()
  const spacesOf = (link: AgentLink) => link.spaces === "all"
    ? t("connections.allSpacesLong")
    : link.spaces.length === 0 ? t("agentKeys.noSpaces")
    : link.spaces.length === 1 ? t("connections.spaceCountOne") : t("connections.spaceCount", { count: link.spaces.length })
  const accessText = (link: AgentLink) => link.status !== "active"
    ? t("connections.revoked")
    : !link.writes ? t("connections.readOnlyShort") : link.review === true ? t("agentKeys.reviewShort") : t("connections.readWrite")
  return { t, spacesOf, accessText }
}

const edgeStyle = (link: AgentLink | undefined) => link?.writes !== true ? " is-read" : link.review === true ? " is-review" : ""
const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const mid = (x1 + x2) / 2
  return `M ${String(x1)} ${String(y1)} C ${String(mid)} ${String(y1)}, ${String(mid)} ${String(y2)}, ${String(x2)} ${String(y2)}`
}

/**
 * The map drawing: account, its Spaces, agents. Selecting an agent picks it (details open below, as before) and lights up
 * the Spaces it reaches; selecting a Space lights up its agents. Lines are curves inside the bands between the columns.
 */
function SpaceMap({ width, agents, active, revoked, spaces, reachers, label, account, accountTitle, centerNote, selected, onSelect, space, onSpace, host }: {
  readonly width: number
  readonly reachers?: readonly ("all" | readonly string[])[] | undefined
  readonly agents: readonly AgentLink[]
  readonly active: readonly AgentLink[]
  readonly revoked: readonly AgentLink[]
  readonly spaces: readonly SpaceRef[]
  readonly label: string
  readonly account: string
  readonly accountTitle?: string | undefined
  readonly centerNote?: string | undefined
  readonly selected: string | undefined
  readonly onSelect: (id: string | undefined) => void
  readonly space: string | undefined
  readonly onSpace: (id: string | undefined) => void
  readonly host: { readonly current: HTMLDivElement | null }
}) {
  const { t, spacesOf, accessText } = useAgentText()
  const accountH = centerNote === undefined ? 64 : 80
  const fit = Math.max(textWidth(account, NAME_SIZE), textWidth(t("connections.spaceCount", { count: spaces.length }).toUpperCase(), META_SIZE)) + 2 * INSET + 2
  const layout = layoutSpaceMap(width, spaces.map((item) => item.id), active.map((agent) => ({ id: agent.id, spaces: agent.reach ?? agent.spaces })), revoked.map((agent) => agent.id), fit, accountH)
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const nameOf = new Map(spaces.map((item) => [item.id, item.name]))
  const placed = layout.agents.filter((agent) => byId.has(agent.id))
  // A Space id the selection no longer draws (the list changed) selects nothing.
  const lit = space !== undefined && layout.spaces.some((box) => box.id === space) ? space : undefined
  const agentsOf = (id: string) => new Set(layout.links.filter((link) => link.space === id).map((link) => link.agent))
  const spacesOfAgent = (id: string) => new Set(layout.links.filter((link) => link.agent === id).map((link) => link.space))
  // The agent highlight follows the selection only when its box is drawn (a table row past the diagram's limit picks
  // a box that is not), and a Space highlight takes priority over it.
  const pick = lit === undefined && selected !== undefined && placed.some((agent) => agent.id === selected) ? selected : undefined
  const litAgents = lit === undefined ? undefined : agentsOf(lit)
  const litSpaces = pick === undefined ? undefined : spacesOfAgent(pick)
  const focus = lit !== undefined || pick !== undefined
  // Space counts: every active connection, drawn or not, by the Spaces it reaches; the folded box counts those that
  // reach any folded Space.
  const shownIds = new Set(layout.spaces.map((box) => box.id))
  const allIds = spaces.map((item) => item.id)
  const reached = reachers ?? active.flatMap((agent) => Array.from({ length: Math.max(1, agent.count ?? 1) }, () => agent.reach ?? agent.spaces))
  const reachCount = (id: string) => reached.filter((reach) => {
    const list = reach === "all" ? allIds : reach
    return id === MORE_SPACES ? list.some((item) => allIds.includes(item) && !shownIds.has(item)) : list.includes(id)
  }).length

  const move = (event: KeyboardEvent<SVGGElement>) => {
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const nodes = [...(host.current?.querySelectorAll<SVGGElement>(".ag-node, .ag-space") ?? [])]
    const index = nodes.indexOf(event.currentTarget)
    nodes[(index + step + nodes.length) % nodes.length]?.focus()
  }
  const keys = (event: KeyboardEvent<SVGGElement>, toggle: () => void) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); return }
    if (event.key === "Escape") { onSelect(undefined); onSpace(undefined); return }
    move(event)
  }
  const pickAgent = (id: string) => {
    onSpace(undefined)
    // With a Space highlighted, picking the selected agent again brings its own highlight back instead of closing it.
    if (lit === undefined || selected !== id) onSelect(selected === id ? undefined : id)
  }
  // Highlighting a Space leaves the agent selection (and whatever its details show, such as a new key) alone.
  const pickSpace = (id: string) => { onSpace(lit === id ? undefined : id) }

  const spaceName = (id: string, more?: number) => id === MORE_SPACES
    ? t("connections.mapMoreSpaces", { count: more ?? 0 })
    : nameOf.get(id) ?? t("common.unknown")
  const spaceMeta = (id: string) => {
    const count = reachCount(id)
    return count === 0 ? t("connections.spaceNoAgents") : t("connections.spaceAgents", { count })
  }
  const accountMeta = t("connections.spaceCount", { count: spaces.length })

  return (
    <svg
      className="ag-svg ag-map" width={layout.width} height={layout.height} viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
      role="group" aria-label={label}
    >
      {layout.account === undefined && layout.captionY !== undefined && (
        <text className="ag-meta ag-caption" x={layout.spaces[0]?.x ?? 0} y={layout.captionY}>
          <title>{accountTitle ?? account}</title>
          {fitText(`/ ${t("connections.account").toUpperCase()} · ${account} · ${accountMeta.toUpperCase()}${centerNote === undefined ? "" : ` · ${centerNote.toUpperCase()}`}`, layout.width - 16, META_SIZE)}
        </text>
      )}
      {layout.trunks.map((edge) => (
        <g key={edge.id} className={`ag-edge ag-trunk${lit === edge.id || litSpaces?.has(edge.id) === true ? " is-selected" : ""}`} aria-hidden="true">
          <path d={curve(edge.x1, edge.y1, edge.x2, edge.y2)} />
        </g>
      ))}
      {layout.links.map((edge) => {
        const on = lit === edge.space || pick === edge.agent
        return (
          <g key={edge.id} className={`ag-edge${edgeStyle(byId.get(edge.agent))}${on ? " is-selected" : focus ? " is-dim" : ""}`} aria-hidden="true">
            <path d={curve(edge.x1, edge.y1, edge.x2, edge.y2)} />
            <rect x={edge.x2 - 4} y={edge.y2 - 2} width={4} height={4} />
          </g>
        )
      })}
      {layout.account !== undefined && (
        <g
          className={`ag-center${centerNote === undefined ? "" : " is-off"}`} role="img"
          aria-label={`${t("connections.account")}: ${accountTitle ?? account}, ${accountMeta}${centerNote === undefined ? "" : `, ${centerNote}`}`}
        >
          <title>{accountTitle ?? account}</title>
          <rect className="ag-box" x={layout.account.x + 0.5} y={layout.account.y + 0.5} width={layout.account.w - 1} height={layout.account.h - 1} />
          <text className="ag-meta" x={layout.account.x + INSET} y={layout.account.y + 19}>{`/ ${t("connections.account").toUpperCase()}`}</text>
          <text className="ag-name" x={layout.account.x + INSET} y={layout.account.y + 37}>{fitText(account, layout.account.w - 2 * INSET, NAME_SIZE)}</text>
          <text className="ag-meta" x={layout.account.x + INSET} y={layout.account.y + 53}>{fitText(accountMeta.toUpperCase(), layout.account.w - 2 * INSET, META_SIZE)}</text>
          {centerNote !== undefined && (
            <text className="ag-meta ag-off" x={layout.account.x + INSET} y={layout.account.y + 69}>{fitText(centerNote.toUpperCase(), layout.account.w - 2 * INSET, META_SIZE)}</text>
          )}
        </g>
      )}
      {layout.spaces.map((box) => {
        const name = spaceName(box.id, box.more)
        const meta = spaceMeta(box.id)
        const empty = reachCount(box.id) === 0
        const classes = ["ag-space", lit === box.id ? "is-selected" : "", litSpaces?.has(box.id) === true ? "is-related" : "", empty ? "is-empty" : "",
          focus && lit !== box.id && litSpaces?.has(box.id) !== true ? "is-dim" : ""].filter(Boolean).join(" ")
        return (
          <g
            key={box.id} className={classes} role="button" tabIndex={0} aria-pressed={lit === box.id}
            aria-label={box.id === MORE_SPACES ? `${name}: ${meta}` : t("connections.spaceNodeLabel", { name, agents: meta })}
            onClick={() => { pickSpace(box.id) }} onKeyDown={(event) => { keys(event, () => { pickSpace(box.id) }) }}
          >
            <title>{box.id === MORE_SPACES ? name : `${name} · ${meta}`}</title>
            <rect className="ag-box" x={box.x + 0.5} y={box.y + 0.5} width={box.w - 1} height={box.h - 1} />
            <text className="ag-name" x={box.x + INSET} y={box.y + 20}>{fitText(name, box.w - 2 * INSET, NAME_SIZE)}</text>
            <text className="ag-meta" x={box.x + INSET} y={box.y + 37}>{fitText(`${t("connections.space").toUpperCase()} · ${meta.toUpperCase()}`, box.w - 2 * INSET, META_SIZE)}</text>
          </g>
        )
      })}
      {layout.revokedRule !== undefined && (
        <g className="ag-rule" aria-hidden="true">
          <line x1={0} y1={layout.revokedRule.y + 0.5} x2={layout.width} y2={layout.revokedRule.y + 0.5} />
          <text className="ag-meta" x={0} y={layout.revokedRule.labelY}>{`/ ${t("connections.revoked").toUpperCase()}`}</text>
        </g>
      )}
      {placed.map((agent) => {
        const link = byId.get(agent.id)
        if (link === undefined) return null
        const unverified = link.verified === false
        const badge = agent.w >= FULL_BADGE_MIN_W ? t("connections.unverified").toUpperCase() : "!"
        const badgeW = Math.ceil(textWidth(badge, META_SIZE)) + 10
        const nameRoom = agent.w - 2 * INSET - (unverified ? badgeW + 6 : 0)
        const meta = `${accessText(link)} · ${spacesOf(link)}`
        const related = litAgents?.has(agent.id) === true
        const classes = ["ag-node", agent.side === "revoked" ? "is-revoked" : "", selected === agent.id ? "is-selected" : "", related ? "is-related" : "",
          focus && pick !== agent.id && !related ? "is-dim" : ""].filter(Boolean).join(" ")
        const nodeLabel = t("connections.nodeLabel", { name: link.name, access: accessText(link), spaces: spacesOf(link) })
          + (unverified ? ` · ${t("connections.unverified")}` : "")
        return (
          <g
            key={agent.id} className={classes} role="button" tabIndex={0} aria-pressed={selected === agent.id} aria-label={nodeLabel}
            onClick={() => { pickAgent(agent.id) }} onKeyDown={(event) => { keys(event, () => { pickAgent(agent.id) }) }}
          >
            <title>{link.client === undefined || link.client === link.name ? nodeLabel : `${nodeLabel} · ${link.client}`}</title>
            <rect className="ag-box" x={agent.x + 0.5} y={agent.y + 0.5} width={agent.w - 1} height={NODE_H - 1} />
            <text className="ag-name" x={agent.x + INSET} y={agent.y + 20}>{fitText(link.name, nameRoom, NAME_SIZE)}</text>
            {unverified && (
              <g className="ag-badge" aria-hidden="true">
                <title>{t("connections.unverifiedHint")}</title>
                <rect x={agent.x + agent.w - INSET - badgeW + 0.5} y={agent.y + 8.5} width={badgeW - 1} height={15} />
                <text x={agent.x + agent.w - INSET - badgeW / 2} y={agent.y + 19.5} textAnchor="middle">{badge}</text>
              </g>
            )}
            <text className="ag-meta" x={agent.x + INSET} y={agent.y + 37}>{fitText(meta.toUpperCase(), agent.w - 2 * INSET, META_SIZE)}</text>
          </g>
        )
      })}
    </svg>
  )
}
