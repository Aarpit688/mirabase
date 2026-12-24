/** Why items are missing: one row per source with the server's own numbers and why it stopped, then the rules that fired. */
import { useI18n, useStrings } from "../../i18n.ts"
import { ruleLabel, sourceLabel, whyLabel } from "../../layers/context-words.ts"
import { useLayerText } from "../../layers/strings.ts"
import { num, scoreText } from "./format.ts"
import { CONTEXT_STRINGS } from "./strings.ts"

export type SourceRow = { readonly source: string; readonly used?: number; readonly picked?: number; readonly omitted?: number; readonly why?: string }

/** `3 did not fit · best score 0.61`; without a score, only the count. */
export function missingText(s: ReturnType<typeof useStrings<keyof (typeof CONTEXT_STRINGS)["en"]>>, count: number, best: number | null | undefined, language: Parameters<typeof num>[1]): string {
  return [s("missing.count", { n: count }), ...(best === null || best === undefined ? [] : [s("missing.best", { s: scoreText(best, language) })])].join(" · ")
}

export function SourceTable({ sources, rules }: { readonly sources: readonly SourceRow[]; readonly rules: readonly string[] }) {
  const { language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const { lookupL } = useLayerText()
  const cell = (value: number | undefined) => (value === undefined ? "–" : num(value, language))
  const said = [...new Set(rules.map((rule) => ruleLabel(rule, lookupL)))]
  return (
    <div className="x-ctx-sources">
      {sources.length > 0 && (
        <table>
          <thead><tr><th scope="col">{s("col.source")}</th><th scope="col">{s("col.used")}</th><th scope="col">{s("col.picked")}</th><th scope="col">{s("col.left")}</th><th scope="col">{s("col.why")}</th></tr></thead>
          <tbody>
            {sources.map((source) => (
              <tr key={source.source}>
                <th scope="row">{sourceLabel(source.source, lookupL)}</th>
                <td className="x-num">{cell(source.used)}</td><td className="x-num">{cell(source.picked)}</td><td className="x-num">{cell(source.omitted)}</td>
                <td className="x-muted">{source.why === undefined ? "–" : whyLabel(source.why, lookupL)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {said.length > 0 && <><h3 className="x-lab">{s("rules")}</h3><ul>{said.map((rule) => <li key={rule}>{rule}</li>)}</ul></>}
    </div>
  )
}
