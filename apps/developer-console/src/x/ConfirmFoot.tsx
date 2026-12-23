import { useRef } from "react"

import { ConfirmPanel } from "../actions.tsx"
import { focusedNow } from "../shell/focus.ts"
import type { ConfirmText } from "./types.ts"

/**
 * The confirm of a verb that cannot be taken back, drawn in the inspector foot or the selection bar, never as a
 * modal. The text states the reach (how many records, of which Space); the button is the verb. Esc cancels. For a
 * destructive step the focus starts on Cancel, so the Enter that opened the question cannot also answer it. When the
 * question closes the focus goes to `returnTo`; without one, back to what had it when the question opened (the row, the
 * inspector).
 */
export function ConfirmFoot({ text, danger = true, onConfirm, onCancel, returnTo }: {
  readonly text: ConfirmText
  readonly danger?: boolean
  readonly onConfirm: () => Promise<void> | void
  readonly onCancel: () => void
  readonly returnTo?: HTMLElement | null | undefined | (() => HTMLElement | null | undefined)
}) {
  // Read while the first render runs: the panel takes the focus as soon as it is drawn.
  const opener = useRef<HTMLElement | null | undefined>(undefined)
  if (opener.current === undefined) opener.current = focusedNow()
  return (
    <div className="x-confirm" data-testid="confirm">
      <ConfirmPanel
        title={text.title} confirmLabel={text.confirm} danger={danger} focusCancel={danger} onConfirm={onConfirm} onCancel={onCancel} returnTo={returnTo ?? (() => opener.current)}
        {...(text.typed === undefined ? {} : { typeToConfirm: text.typed, typeLabel: text.typed })}
      >
        {text.body}
      </ConfirmPanel>
    </div>
  )
}
