import { useI18n } from "../i18n.ts"
import type { VerbSet } from "./registry.ts"
import { VerbButtons } from "./VerbButtons.tsx"

/**
 * Stands in place of the filter bar while rows are ticked: `n selected`, the verbs every ticked row allows (the
 * registry's `bulk` list, as many as fit, the rest in its menu), `Clear`. A confirm opens in the bar itself.
 */
export function SelectionBar<T>({ count, set, onClear }: {
  readonly count: number
  readonly set: VerbSet<T>
  readonly onClear: () => void
}) {
  const { t } = useI18n()
  return (
    <div className="x-selectionbar" role="toolbar" aria-label={t("x.selected", { n: count })} data-testid="selection-bar">
      <span className="x-selection-count" aria-live="polite">{t("x.selected", { n: count })}</span>
      <VerbButtons set={set} list="bulk" />
      <button type="button" className="x-link" onClick={onClear}>{t("x.clear")}</button>
    </div>
  )
}
