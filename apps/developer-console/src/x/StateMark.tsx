import { useStrings } from "../i18n.ts"
import { X_STRINGS } from "./strings.ts"

export type MarkState = "review" | "replaced" | "rejected" | "failed" | "processing"

/**
 * The one mark of a record's state: a 6 px square and the state's name (`To review`), the same on every page, in the
 * palette and in a timeline. `quiet` draws the square alone where a column is too narrow for the word; the word is
 * still there for a screen reader. A record in effect carries no mark.
 */
export function StateMark({ state, quiet = false }: { readonly state: MarkState; readonly quiet?: boolean }) {
  const s = useStrings(X_STRINGS)
  return (
    <span className="x-state" data-state={state}>
      <i aria-hidden="true" />
      <span className={quiet ? "visually-hidden" : undefined}>{s(`state.${state}`)}</span>
    </span>
  )
}
