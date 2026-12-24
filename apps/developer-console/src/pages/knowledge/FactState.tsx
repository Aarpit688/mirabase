import { useContext } from "react"

import { useI18n } from "../../i18n.ts"
import { undoHeld, type Settled } from "../../shell/held.ts"
import { InRow } from "../../x/row-context.ts"
import { StateMark } from "../../x/StateMark.tsx"
import { cardState, decisionOf, type FactCard } from "./wall-model.ts"

/**
 * What a card, a row and the inspector say of a fact's state: the decision just made here, with its Undo while the
 * call is held, else `To review` or `Replaced`. A fact in effect says nothing.
 */
export function FactState({ fact, settled }: { readonly fact: Pick<FactCard, "id" | "status" | "replaced">; readonly settled: Settled | undefined }) {
  const { t } = useI18n()
  const inRow = useContext(InRow)
  const decided = decisionOf(fact, settled)
  if (decided === undefined) {
    const state = cardState(fact)
    return state === undefined ? null : <StateMark state={state} />
  }
  return (
    <span className="x-kn-decided">
      {decided === "reject" ? <StateMark state="rejected" /> : t("x.status.confirmed")}
      {settled?.state === "held" && (
        <button
          type="button" className="x-link" tabIndex={inRow ? -1 : 0}
          // The button goes with the decision: the row it stood in takes the focus.
          onClick={(event) => { const row = event.currentTarget.closest<HTMLElement>("[data-row]"); undoHeld(fact.id); row?.focus() }}
        >
          {t("x.undo")}
        </button>
      )}
    </span>
  )
}
