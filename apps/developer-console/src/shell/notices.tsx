/**
 * The frame's notice, bottom left of main: one at a time, with `Undo` where the server can undo. The live region is
 * always mounted, so a screen reader hears a notice that appears, a count that changed (`announce`) and a decision
 * that is held, with the key that takes it back: the 8 seconds of its Undo are only drawn in the row. The store is
 * `notice-store.ts`.
 */
import { useEffect, useSyncExternalStore } from "react"

import { useI18n, useStrings } from "../i18n.ts"
import { onDecision } from "./held.ts"
import { announce, currentNotice, dismissNotice, liveSaid, pauseNotice, undoNotice, watchNotices, type Said } from "./notice-store.ts"
import { isApplePlatform } from "./sidebar.ts"
import { FRAME_STRINGS } from "./strings.ts"

export { announce, dismissNotice, notify, undoNotice } from "./notice-store.ts"

const none = (): undefined => undefined
const SILENT: Said = { text: "", at: 0 }
const silent = (): Said => SILENT

export function Notices() {
  const { t } = useI18n()
  const s = useStrings(FRAME_STRINGS)
  const notice = useSyncExternalStore(watchNotices, currentNotice, none)
  const said = useSyncExternalStore(watchNotices, liveSaid, silent)
  useEffect(() => onDecision((held, state) => {
    if (state === "undone") { announce(s("held.undone")); return }
    const n = held.ids?.length ?? 1
    const key = isApplePlatform(navigator.platform, navigator.userAgent) ? "⌘ Z" : "Ctrl Z"
    announce(`${held.verb === "confirm" || held.verb === "reject" || held.verb === "correct" ? s(`held.${held.verb}`, { n }) : held.label} ${s("held.undoKey", { key })}`)
  }), [s])
  return (
    <div className="x-notices">
      {/* A new element per text: the same words twice are a change, so they are heard twice. */}
      <p className="visually-hidden" role="status" aria-live="polite" data-testid="notice-live"><span key={said.at}>{said.text}</span></p>
      {notice !== undefined && (
        <div
          key={notice.id} className="x-notice" data-tone={notice.tone} data-testid="notice"
          onMouseEnter={() => { pauseNotice(true) }} onMouseLeave={() => { pauseNotice(false) }}
          onFocus={() => { pauseNotice(true) }} onBlur={() => { pauseNotice(false) }}
        >
          <span className="x-notice-text">{notice.text}</span>
          {notice.undo !== undefined && <button type="button" className="x-link" onClick={() => { undoNotice() }}>{t("x.undo")}</button>}
          <button type="button" className="x-icon-button" aria-label={t("common.close")} onClick={() => { dismissNotice(notice.id) }}><span aria-hidden="true">×</span></button>
        </div>
      )}
    </div>
  )
}
