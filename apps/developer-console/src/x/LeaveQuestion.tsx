import { useEffect, useRef } from "react"

import { useI18n } from "../i18n.ts"
import { useLeaveQuestion } from "../unsaved.ts"

/**
 * `Keep editing | Discard`, drawn while a move waits on unsaved text (`useMayLeave`). The inspector draws it in its
 * foot; a guarded form outside an inspector (the editor at full width, Home's note) mounts it beside the form.
 * Nothing is drawn while no move waits. The question takes the focus (on `Keep editing`, the answer that loses
 * nothing) and gives it back when it is answered.
 */
export function LeaveQuestion() {
  const { t } = useI18n()
  const leave = useLeaveQuestion()
  const keep = useRef<HTMLButtonElement>(null)
  const before = useRef<Element | null>(null)
  useEffect(() => {
    if (!leave.asked) return
    before.current = document.activeElement
    keep.current?.focus()
    return () => {
      const back = before.current
      if (back instanceof HTMLElement && back.isConnected && (document.activeElement === null || document.activeElement === document.body)) back.focus()
    }
  }, [leave.asked])
  if (!leave.asked) return null
  return (
    <div className="x-leave" role="group" data-testid="leave-question">
      <button ref={keep} type="button" className="x-button" onClick={leave.keep}>{t("x.keepEditing")}</button>
      <button type="button" className="x-button" data-danger="true" onClick={leave.discard}>{t("x.discard")}</button>
    </div>
  )
}
