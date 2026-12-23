/**
 * The graph beside the Memory page's list (read lazily with the layout code): the rows of the view in hand and the
 * files they came from. The canvas is `GraphView`; here are its controls, bottom left, and its legend, bottom
 * right, which lists only what this graph draws.
 */
import { useRef, type ReactNode } from "react"

import { GraphView, type GraphHandle } from "../../graph.tsx"
import { useI18n, useStrings } from "../../i18n.ts"
import type { Graph, GraphNode } from "../../space-data.ts"
import { MEMORY_STRINGS } from "./strings.ts"

export default function MemoryGraph({ graph, selected, onPick, onClear, loading, empty, spaceId }: {
  readonly graph: Graph
  /** The open record as the graph names it: `memory:<id>`. */
  readonly selected: string | undefined
  readonly onPick: (node: GraphNode) => void
  readonly onClear: () => void
  readonly loading: boolean
  /** What stands in the graph's place when it has no node. */
  readonly empty?: ReactNode
  readonly spaceId: string | undefined
}) {
  const s = useStrings(MEMORY_STRINGS)
  const { t } = useI18n()
  const handle = useRef<GraphHandle>(null)
  const drawn = !loading && graph.nodes.length > 0
  const has = (test: (node: GraphNode) => boolean): boolean => graph.nodes.some(test)
  const toReview = (node: GraphNode): boolean => node.kind === "memory" && (node.life ?? node.status) === "candidate"
  return (
    <div className="x-mem-graph x-graph">
      <GraphView handle={handle} graph={graph} selected={selected} onSelect={onPick} onClear={onClear} loading={loading} empty={empty} layoutKey={`memory:${spaceId ?? ""}`} />
      {drawn && (
        <div className="x-graph-tools" role="group" aria-label={s("view.graph")}>
          <button type="button" className="x-button" aria-label={s("graph.zoomOut")} onClick={() => { handle.current?.zoom(1 / 1.4) }}><span aria-hidden="true">−</span></button>
          <button type="button" className="x-button" aria-label={s("graph.zoomIn")} onClick={() => { handle.current?.zoom(1.4) }}><span aria-hidden="true">+</span></button>
          <button type="button" className="x-button" onClick={() => { handle.current?.fit() }}>{s("graph.fit")}</button>
        </div>
      )}
      {drawn && (
        <ul className="x-graph-legend">
          {has((node) => node.kind === "memory" && !toReview(node)) && <li><i data-mark="memory" aria-hidden="true" />{s("graph.memory")}</li>}
          {has(toReview) && <li><i data-mark="review" aria-hidden="true" />{t("x.status.toReview")}</li>}
          {has((node) => node.kind === "file") && <li><i data-mark="file" aria-hidden="true" />{s("graph.file")}</li>}
        </ul>
      )}
    </div>
  )
}
