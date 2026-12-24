/** How the budget was spent: one bar and its legend. A share the console worked out itself is written with `≈`. */
import { useI18n, useStrings } from "../../i18n.ts"
import { num } from "./format.ts"
import type { Part } from "./pack.ts"
import { CONTEXT_STRINGS } from "./strings.ts"

export function Composition({ parts, budget }: { readonly parts: readonly Part[]; readonly budget: number }) {
  const { language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  if (parts.length === 0) return null
  const whole = Math.max(budget, parts.reduce((sum, part) => sum + part.tokens, 0), 1)
  const said = (part: Part) => `${part.estimated ? "≈" : ""}${num(part.tokens, language)}`
  return (
    <>
      <div className="x-ctx-bar" aria-hidden="true">
        {parts.map((part) => <i key={part.kind} data-part={part.kind} style={{ width: `${((part.tokens / whole) * 100).toFixed(2)}%` }} />)}
      </div>
      <ul className="x-ctx-legend" aria-label={s("composition")}>
        {parts.map((part) => <li key={part.kind}><i data-part={part.kind} aria-hidden="true" />{s(`part.${part.kind}`)} <span className="x-num">{said(part)}</span></li>)}
      </ul>
    </>
  )
}
