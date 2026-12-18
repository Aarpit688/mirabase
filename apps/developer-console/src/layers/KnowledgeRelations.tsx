/**
 * The knowledge layer's concept/relation view: facts with the sources that state them and the relations the service
 * records between facts. A component of its own so it can sit beside the topic map; today it closes the Knowledge page.
 * Once topics cluster facts, selecting a topic should pass its facts in (`facts` prop).
 *
 * Reads, all session-readable where the deployment has them: the fact list (`knowledge_map`), each fact's evidence
 * (`GET /v2/knowledge/items/{id}?view=evidence`, quotes without the window) and related memories (`memory_linking`).
 */
import { useEffect, useMemo, useRef, useState } from "react"

import type { FactItem, KnowledgeApi, RelatedMemory } from "../knowledge-api.ts"
import { useErrorText, ErrorNote } from "../ui.tsx"
import { useCoarsePointer } from "../shell/pointer.ts"
import { relationCounts, relationGraph, relationRow, type FactRecord, type RelationEdge, type RelationNode } from "./knowledge-relations.ts"
import { Disclosure } from "./Disclosure.tsx"
import { useLayerText } from "./strings.ts"
import "./layers.css"

/** Facts loaded for the view; each costs two reads. */
const FACTS = 10
/** The viewBox's width; the graph is drawn at its column's width, so one unit is `width / VIEW_WIDTH` px. */
const VIEW_WIDTH = 800
/** Columns of the graph, in viewBox units (800 wide): sources, facts, and the port relations leave from. */
const SOURCE_X = 210
const FACT_X = 300
const PORT_X = 598

async function mapLimited<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const at = next
      next += 1
      out[at] = await run(items[at] as T)
    }
  }))
  return out
}

function truncate(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`
}

function Graph({ graph, selected, onSelect }: {
  readonly graph: ReturnType<typeof relationGraph>
  readonly selected: string | undefined
  readonly onSelect: (id: string) => void
}) {
  const { l } = useLayerText()
  // Under a finger the rows grow until each fact's band is 44 px as drawn (`relationRow`).
  const coarse = useCoarsePointer()
  const svg = useRef<SVGSVGElement>(null)
  const [scale, setScale] = useState(0)
  useEffect(() => {
    const element = svg.current
    if (!coarse || element === null || typeof ResizeObserver !== "function") return
    const measure = () => { setScale(element.getBoundingClientRect().width / VIEW_WIDTH) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [coarse])
  const row = relationRow(coarse, scale)
  const rows = Math.max(graph.sources.length, graph.facts.length, 1)
  const height = rows * row + 24
  const y = (node: RelationNode) => 12 + node.y * (height - 24)
  const at = new Map([...graph.sources, ...graph.facts].map((node) => [node.id, node]))
  const linked = (edge: RelationEdge) => selected !== undefined && (edge.from === selected || edge.to === selected)
  return (
    <svg ref={svg} className="kr-graph" viewBox={`0 0 ${String(VIEW_WIDTH)} ${String(height)}`} role="group" aria-label={l("kr.title")}>
      <defs>
        <marker id="kr-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L8,4 L0,8 z" fill="currentColor" />
        </marker>
      </defs>
      {graph.edges.map((edge, index) => {
        const from = at.get(edge.from)
        const to = at.get(edge.to)
        if (from === undefined || to === undefined) return null
        if (edge.kind === "states") {
          const [x1, y1, x2, y2] = [SOURCE_X + 8, y(from), FACT_X - 6, y(to)]
          return <path key={index} className="kr-edge-states" data-on={linked(edge) || undefined} d={`M${String(x1)},${String(y1)} C${String(x1 + 40)},${String(y1)} ${String(x2 - 40)},${String(y2)} ${String(x2)},${String(y2)}`} />
        }
        // Relations run on the right of the fact column, so they never cross the source edges.
        const [y1, y2] = [y(from), y(to)]
        const reach = 28 + Math.min(150, Math.abs(y2 - y1) * 0.55)
        const mid = (y1 + y2) / 2
        return (
          <g key={index} className="kr-edge-rel" data-on={linked(edge) || undefined} data-relation={edge.relation}>
            <path d={`M${String(PORT_X)},${String(y1)} C${String(PORT_X + reach)},${String(y1)} ${String(PORT_X + reach)},${String(y2)} ${String(PORT_X + 2)},${String(y2)}`} markerEnd={edge.relation === "supports" ? undefined : "url(#kr-arrow)"} />
            {/* Same-quote links are many and told apart by their dotted line; their label shows with the selection. */}
            {(edge.relation !== "supports" || linked(edge)) && <text x={PORT_X + reach * 0.75 + 4} y={mid + 3}>{l(`kr.rel.${edge.relation}`)}</text>}
          </g>
        )
      })}
      {graph.sources.map((node) => (
        <g key={node.id} className="kr-source" data-on={selected !== undefined && graph.edges.some((edge) => edge.from === node.id && edge.to === selected) || undefined}>
          <rect x={SOURCE_X} y={y(node) - 4} width="8" height="8" />
          <text x={SOURCE_X - 8} y={y(node) + 4} textAnchor="end"><title>{node.label}</title>{truncate(node.label.split("/").pop() ?? node.label, 26)}</text>
        </g>
      ))}
      {graph.facts.map((node) => (
        <g
          key={node.id} className="kr-fact" data-selected={selected === node.id || undefined} data-loaded={node.kind === "fact" && node.loaded ? true : undefined}
          role="button" tabIndex={0} aria-pressed={selected === node.id} aria-label={node.label}
          onClick={() => { onSelect(node.id) }}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(node.id) } }}
        >
          <rect className="kr-hit" x={FACT_X - 10} y={y(node) - row / 2 + 2} width={PORT_X - FACT_X + 12} height={row - 4} />
          <circle cx={FACT_X} cy={y(node)} r="5" />
          <text x={FACT_X + 12} y={y(node) + 4}><title>{node.label}</title>{truncate(node.label, 40)}</text>
          {graph.edges.some((edge) => edge.kind === "relation" && (edge.from === node.id || edge.to === node.id)) && <circle className="kr-port" cx={PORT_X} cy={y(node)} r="2" />}
        </g>
      ))}
    </svg>
  )
}

function FactList({ records, graph, selected, onSelect }: {
  readonly records: readonly FactRecord[]
  readonly graph: ReturnType<typeof relationGraph>
  readonly selected: string | undefined
  readonly onSelect: (id: string) => void
}) {
  const { l } = useLayerText()
  const label = new Map(graph.facts.map((node) => [node.id, node.label]))
  return (
    <ol className="kr-list">
      {records.map((record) => {
        const id = `mem:${record.fact.memory_id}`
        const relations = graph.edges.filter((edge): edge is Extract<RelationEdge, { kind: "relation" }> => edge.kind === "relation" && (edge.from === id || edge.to === id))
        return (
          <li key={record.fact.id} data-selected={selected === id || undefined}>
            <button type="button" className="kr-list-head" aria-pressed={selected === id} onClick={() => { onSelect(id) }}>{record.fact.text}</button>
            <dl className="kr-list-meta small">
              <dt>{l("kr.sources")}</dt>
              <dd>{record.sources.length === 0 ? l("kr.none") : record.sources.map((source) => <span key={source.entry_id} className="kr-path">{source.path ?? source.entry_id}</span>)}</dd>
              <dt>{l("kr.relations")}</dt>
              <dd>{relations.length === 0 ? l("kr.none") : relations.map((edge, index) => (
                <span key={index} className="kr-rel-line"><span className="kn-tag kn-tag-quiet">{l(`kr.rel.${edge.relation}`)}</span>{label.get(edge.from === id ? edge.to : edge.from) ?? ""}</span>
              ))}</dd>
            </dl>
            {selected === id && record.sources.some((source) => source.quote !== undefined) && (
              <ul className="kr-quotes">{record.sources.filter((source) => source.quote !== undefined).map((source) => <li key={source.entry_id}><q>{source.quote}</q> <span className="muted">— {source.path ?? source.entry_id}</span></li>)}</ul>
            )}
          </li>
        )
      })}
    </ol>
  )
}

export function KnowledgeRelations({ client, spaceId, linking, facts, embedded = false, total }: {
  readonly client: KnowledgeApi
  readonly spaceId: string
  /** The deployment has `memory_linking`: relations between facts are read. */
  readonly linking: boolean
  /** Facts to show instead of the Space's top facts by sources (a topic's facts, later). */
  readonly facts?: readonly FactItem[]
  /** Drawn as a view of the Facts section (its Graph tab): no section and title of its own. */
  readonly embedded?: boolean
  /** The Space's fact count as the page writes it, so the view says how many of them it draws. */
  readonly total?: string | undefined
}) {
  const { l } = useLayerText()
  const errorText = useErrorText()
  const [records, setRecords] = useState<readonly FactRecord[] | undefined>(undefined)
  const [error, setError] = useState("")
  const [selected, setSelected] = useState<string | undefined>(undefined)
  useEffect(() => {
    let stopped = false
    setRecords(undefined)
    setError("")
    const load = async () => {
      const list = facts ?? (await client.facts(spaceId, { sort: "sources" })).data
      const loaded = await mapLimited(list.slice(0, FACTS), 2, async (fact): Promise<FactRecord> => {
        const [detail, related] = await Promise.all([
          client.fact(fact.id).catch(() => undefined),
          linking ? client.related(fact.memory_id).then((found) => found.data, () => [] as readonly RelatedMemory[]) : Promise.resolve([] as readonly RelatedMemory[]),
        ])
        const sources = new Map<string, FactRecord["sources"][number]>()
        for (const evidence of detail?.evidence ?? []) {
          if (!sources.has(evidence.entry_id)) sources.set(evidence.entry_id, { entry_id: evidence.entry_id, ...(evidence.path === undefined ? {} : { path: evidence.path }), ...(evidence.quote === undefined ? {} : { quote: evidence.quote }) })
        }
        return { fact, sources: [...sources.values()], related }
      })
      if (!stopped) setRecords(loaded)
    }
    load().catch((caught: unknown) => { if (!stopped) setError(errorText(caught)) })
    return () => { stopped = true }
  }, [client, spaceId, linking, facts, errorText])
  const graph = useMemo(() => relationGraph(records ?? []), [records])
  const counts = relationCounts(graph)
  const help = (
    <Disclosure help label={l("kr.help")}>
      <p>{l("kr.note")}</p>
      <p>{l("kr.select")}</p>
    </Disclosure>
  )
  // The count says how many of the Space's facts the view draws; related facts outside the list are drawn too.
  const shown = records !== undefined && records.length > 0 && total !== undefined ? l("kr.count", { n: records.length, total }) : undefined
  const body = (
    <>
      <ErrorNote>{error}</ErrorNote>
      {records === undefined && error === "" && <p className="small muted" role="status">{l("kr.loading")}</p>}
      {records !== undefined && records.length === 0 && <p className="small muted">{l("kr.empty")}</p>}
      {records !== undefined && records.length > 0 && (
        <>
          <div className="kr-legend small" aria-hidden="true">
            <span><span className="kr-key kr-key-states" />{l("kr.states")}</span>
            {[...counts].map(([relation, count]) => <span key={relation}><span className="kr-key kr-key-rel" data-relation={relation} />{l(`kr.rel.${relation}`)} {count}</span>)}
            {graph.facts.some((node) => node.kind === "fact" && !node.loaded) && <span><span className="kr-key kr-key-outside" />{l("kr.outside")}</span>}
          </div>
          <div className="kr-body">
            <Graph graph={graph} selected={selected} onSelect={(id) => { setSelected((current) => (current === id ? undefined : id)) }} />
            <FactList records={records} graph={graph} selected={selected} onSelect={(id) => { setSelected((current) => (current === id ? undefined : id)) }} />
          </div>
        </>
      )}
    </>
  )
  if (embedded) {
    return (
      <div className="kr kr-embedded">
        <div className="lx-title-row kr-head">
          <p className="small muted">{shown ?? ""}</p>
          {help}
        </div>
        {body}
      </div>
    )
  }
  return (
    <section className="kn-section kr" aria-labelledby="kr-title">
      <div className="lx-title-row">
        <h2 id="kr-title" className="section-title">{l("kr.title")}{records !== undefined && records.length > 0 && <span className="kn-count">{total === undefined ? records.length : `${String(records.length)} / ${total}`}</span>}</h2>
        {help}
      </div>
      {body}
    </section>
  )
}
