import { createElement, type ReactNode } from "react"

import { useI18n, type MessageKey } from "../../i18n.ts"
import { Skeleton } from "../../ui.tsx"
import { AppLink } from "../kit/AppLink.tsx"
import { ModuleFrame } from "../kit/ModuleFrame.tsx"

/** One layer of the chain on the Overview: one number, one count of what needs attention, both links. */
export type ChainCell = {
  readonly layer: "files" | "knowledge" | "memory" | "context"
  readonly href: string
  /** `undefined`: not known here (still loading, or this caller cannot read it). */
  readonly value: string | undefined
  /** Still loading: the cell shows a skeleton the size of the number instead of “–”. */
  readonly pending?: boolean | undefined
  readonly unit: MessageKey
  /** `title`: what the count is made of, as a tooltip. Absent when nothing needs attention. */
  readonly attention?: { readonly text: string; readonly href: string; readonly alert: boolean; readonly title?: string } | undefined
}

const LAYER_LABEL: Readonly<Record<ChainCell["layer"], MessageKey>> = {
  files: "chain.files", knowledge: "chain.knowledge", memory: "chain.memory", context: "chain.context",
}

/** Shown in a cell whose number is not known here. */
const NO_VALUE = "–"

/** The cell's number; a skeleton while it loads; a dash when it is not known here. */
function cellValue(cell: ChainCell): ReactNode {
  if (cell.value !== undefined) return cell.value
  return cell.pending === true ? createElement(Skeleton) : NO_VALUE
}

/** The chain strip: files → knowledge → memory → context, in that order. Rendered on its own in the tests. */
export function ChainStrip({ cells }: { readonly cells: readonly ChainCell[] }) {
  const { t } = useI18n()
  return (
    <ol className="chain-strip" aria-label={t("chain.strip.title")}>
      {cells.map((cell) => (
        <li key={cell.layer} className="chain-cell">
          <AppLink href={cell.href} className="chain-cell-main">
            <span className="chain-cell-name">{t(LAYER_LABEL[cell.layer])}</span>
            <span className="chain-cell-value">{cellValue(cell)}</span>
            <span className="chain-cell-unit small muted">{t(cell.unit)}</span>
          </AppLink>
          {cell.attention === undefined && cell.pending === true && <span className="chain-cell-attention is-pending skeleton" aria-hidden="true" />}
          {/* Nothing needs attention: the line is left out, its room kept so the strip keeps its height. */}
          {cell.attention === undefined && cell.pending !== true && <span className="chain-cell-attention is-empty" aria-hidden="true" />}
          {cell.attention !== undefined && (
            <AppLink href={cell.attention.href} className={cell.attention.alert ? "chain-cell-attention is-alert" : "chain-cell-attention"} title={cell.attention.title}>{cell.attention.text}</AppLink>
          )}
        </li>
      ))}
    </ol>
  )
}

/** The chain as a module: the strip under its title. The cells carry their own loading state, number by number. */
export function ChainModule({ cells }: { readonly cells: readonly ChainCell[] }) {
  const { t } = useI18n()
  return (
    <ModuleFrame id="chain" title={t("chain.strip.title")} className="chain-module">
      <ChainStrip cells={cells} />
    </ModuleFrame>
  )
}
