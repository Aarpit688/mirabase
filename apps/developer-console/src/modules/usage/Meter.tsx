import { edition } from "#edition"
import type { UsageFigure } from "../../api.ts"
import { lookup, useI18n } from "../../i18n.ts"
import { formatFigure } from "../../snippets.ts"

/**
 * The limit a figure is measured against, or `undefined` when there is none. A self-hosted engine reports a quota it
 * does not enforce as absent or as 0; the local edition reads both as "not limited", never as a limit of zero. On
 * Mirabase Cloud a limit of 0 is a limit.
 */
export function limitOf(value: number | undefined, local: boolean = edition.name === "local"): number | undefined {
  return value === undefined || (local && value === 0) ? undefined : value
}

/**
 * One figure of usage against its limit: the name, used / limit, and a bar when there is a limit; without a limit, the
 * value alone. `label` replaces the
 * metric's name where the period is already stated (the Overview's module says "This month" once).
 */
export function Meter({ figure, label }: { readonly figure: UsageFigure; readonly label?: string | undefined }) {
  const { language } = useI18n()
  const { used, metric } = figure
  const name = label ?? lookup(language, `metric.${metric}`, metric)
  const limit = limitOf(figure.limit)
  const share = limit === undefined || limit === 0 ? 0 : Math.min(used / limit, 1)
  const high = share >= 0.9
  return (
    <div className="meter">
      <div className="meter-label">
        <span>{name}</span>
        <span className="meter-value">
          {/* With no limit the value stands alone (no "/ No limit"); the bar is left out too. */}
          {formatFigure(metric, used, language)}{limit !== undefined && <> / {formatFigure(metric, limit, language)}</>}
        </span>
      </div>
      {limit !== undefined && (
        <div
          className="meter-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
          aria-label={name}
        >
          <div className={`meter-fill ${high ? "meter-high" : ""}`} style={{ width: `${share * 100}%` }} />
        </div>
      )}
    </div>
  )
}
