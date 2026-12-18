import { useCallback, useMemo, useState, type ReactNode } from "react"

import { Detail, type Board, type Selection } from "../../board.tsx"
import { GraphLegend, GraphView } from "../../graph.tsx"
import { useI18n } from "../../i18n.ts"
import { parseRecordParam, readParam, recordHref, recordParam, writeParam } from "../../overview-model.ts"
import { buildMemoryGraph, isLiveMemory } from "../../space-data.ts"
import { AppLink } from "../kit/AppLink.tsx"
import { ModuleFrame } from "../kit/ModuleFrame.tsx"

/**
 * The graph of the Space, front and centre once it has data: the same graph as the Memory page (pointing at a node lights
 * it and its links, a click or a tap pins it and opens its card, Esc lets go). The pinned node is in the address
 * (`?node=`), and the zoom is kept while the console is open, so coming back from a record's page shows the graph as it
 * was left.
 */
export function GraphModule({ board }: { readonly board: Board }) {
  const { t } = useI18n()
  const graph = useMemo(() => buildMemoryGraph(board.snapshot, isLiveMemory), [board.snapshot])
  const [selection, setSelection] = useState<Selection | undefined>(() => parseRecordParam(readParam("node")))
  const select = useCallback((next: Selection | undefined) => {
    setSelection(next)
    writeParam("node", next === undefined ? undefined : recordParam(next))
  }, [])
  const selectedNode = selection === undefined ? undefined : `${selection.kind}:${selection.id}`
  return (
    <ModuleFrame id="graph" title={t("overview.graph.title")} className="overview-graph">
      <div className="split split-memory">
        <div className="split-main">
          <div className="memory-graph">
            <GraphView
              graph={graph} loading={board.loading} selected={selectedNode} compact viewKey="overview" scanKey={`overview:${board.space?.id ?? ""}`}
              onClear={() => { select(undefined) }}
              onSelect={(node) => {
                if (node.entryId !== undefined) select({ kind: "file", id: node.entryId })
                if (node.memoryId !== undefined) select({ kind: "memory", id: node.memoryId })
              }}
            />
            <GraphLegend graph={graph} />
          </div>
        </div>
        <Detail board={board} selection={selection} onSelect={select} action={openRecordLink(selection, t)} />
      </div>
    </ModuleFrame>
  )
}

/** The card's way into the full record: its own page, with the card of that record open. */
function openRecordLink(selection: Selection | undefined, t: ReturnType<typeof useI18n>["t"]): ReactNode {
  if (selection === undefined) return null
  const label = t(selection.kind === "file" ? "overview.open.file" : "overview.open.memory")
  return <AppLink href={recordHref(selection)} className="button button-small detail-open">{label} →</AppLink>
}
