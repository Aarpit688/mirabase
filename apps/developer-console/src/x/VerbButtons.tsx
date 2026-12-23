/**
 * The verbs of a `useVerbs` set as controls: outlined buttons and a `...` menu at the right edge for the rest. A verb
 * that confirms opens `ConfirmFoot` in place of the buttons (or hands the question to the page, `onAsk`). Used by the
 * inspector foot, the row menu and the selection bar, so the three show the same verbs in the same order.
 *
 * The foot draws the verbs marked `foot` (at most three), the same in every language; only a verb that cannot run
 * now moves to the menu, when its reason has no room beside it, and the next verb still gets its place. The selection
 * bar draws as many as fit: the box and the drawn buttons are measured; a button that is not drawn yet counts with
 * the width its label has in the button's face (`x/fit.ts`), which is also what a DOM without layout falls back to.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"

import { useI18n } from "../i18n.ts"
import { ConfirmFoot } from "./ConfirmFoot.tsx"
import { fitCount, footFit, VERB_BOX, VERB_GAP, VERB_MENU, verbWidth } from "./fit.ts"

export { VERB_BOX, VERB_GAP, VERB_MENU, verbWidth } from "./fit.ts"
import { Menu, type MenuItem } from "./Menu.tsx"
import type { Verb, VerbSet } from "./registry.ts"
import type { ConfirmText } from "./types.ts"
import { usePhone } from "./use-phone.ts"

const KEY_HINT: Readonly<Record<string, string>> = { Delete: "Del", Enter: "↵", Escape: "Esc" }

/** A key of the map as a hint shows it: `Y`, `Del`. */
export function keyHint(key: string | undefined): string | undefined {
  return key === undefined ? undefined : KEY_HINT[key] ?? key.toUpperCase()
}

/** The records of a set as one key, in any order; `T` is a record with an `id` in every kind there is. */
function idsOf(items: readonly unknown[] | undefined): string {
  return (items ?? []).map((item) => String((item as { readonly id?: unknown } | null)?.id)).sort().join("\n")
}

/**
 * Runs a verb of a set, asking first when it confirms. `asking` is the open question. It is about the records it was
 * asked for: once the set holds others (the next record, another tick) it is gone, so Yes never reaches a record the
 * question did not name. A verb that fails ends in a notice (`VerbSet.run` never rejects), so nothing here is left
 * unhandled.
 */
export function useVerbRun<T>(set: VerbSet<T> | undefined): {
  readonly asking: { readonly verb: Verb<T>; readonly text: ConfirmText } | undefined
  readonly busy: string | undefined
  readonly start: (verb: Verb<T>) => void
  readonly confirm: () => Promise<void>
  readonly cancel: () => void
} {
  const about = idsOf(set?.items)
  const [asked, setAsking] = useState<{ readonly verb: Verb<T>; readonly text: ConfirmText; readonly about: string } | undefined>(undefined)
  const asking = asked?.about === about ? asked : undefined
  // Going back to the first record does not open the question again.
  useEffect(() => { setAsking((now) => (now?.about === about ? now : undefined)) }, [about])
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const run = async (verb: Verb<T>) => {
    if (set === undefined) return
    setBusy(verb.id)
    // The verb may take its own record away (trash, forget): then nothing is left here to mark as done.
    try { await set.run(verb) } finally { if (live.current) setBusy(undefined) }
  }
  return {
    asking, busy,
    start: (verb) => {
      if (set === undefined || busy !== undefined || set.reasonOf(verb) !== undefined) return
      const text = set.confirmOf(verb)
      if (text === undefined) void run(verb)
      else setAsking({ verb, text, about })
    },
    confirm: async () => {
      const verb = asking?.verb
      setAsking(undefined)
      if (verb !== undefined) await run(verb)
    },
    cancel: () => { setAsking(undefined) },
  }
}

/** A confirm handed to the page by a place too small to draw it (a row's menu cell). */
export type VerbAsk = {
  readonly text: ConfirmText; readonly danger: boolean; readonly confirm: () => Promise<void>; readonly cancel: () => void
  /** Where the focus goes when the question closes; without it, back to what had it when the question opened. */
  readonly returnTo?: () => HTMLElement | null
}

/** The button that asked: the verb's own, or the menu it is in, which is the last one. */
const buttonOf = (box: HTMLElement | null, verb: string): HTMLElement | null | undefined => {
  const buttons = [...(box?.querySelectorAll<HTMLElement>("button") ?? [])]
  return buttons.find((button) => button.dataset["verb"] === verb) ?? buttons.at(-1)
}

export function VerbButtons<T>({ set, list, max, onAsk }: {
  readonly set: VerbSet<T>
  /** Which list of the set: the open record's (`foot`), a row's (`menu`), the ticked rows' (`bulk`). */
  readonly list: "foot" | "menu" | "bulk"
  /** At most this many verbs are buttons (as many as fit when absent); `0` puts every verb in the menu (a row). */
  readonly max?: number
  /**
   * Where a verb's confirm is drawn when not here: the page draws `ConfirmFoot` with it in the selection bar's place
   * and passes `undefined` back when it is answered. Told `undefined` when the question is gone.
   */
  readonly onAsk?: ((ask: VerbAsk | undefined) => void) | undefined
}) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const base = useId()
  const { asking, busy, start, confirm, cancel } = useVerbRun(set)
  const verbs = set[list]
  const told = useRef(onAsk)
  told.current = onAsk
  useEffect(() => {
    told.current?.(asking === undefined ? undefined : { text: asking.text, danger: asking.verb.danger === true, confirm, cancel })
  // The question itself is what changed; `confirm` and `cancel` are new functions on every render.
  }, [asking])

  // ---- How many verbs are buttons ----
  const phone = usePhone()
  const [room, setRoom] = useState(0)
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(new Map())
  const limit = list === "menu" ? 0 : max ?? verbs.length
  const texts = verbs.map((verb) => ({ id: verb.id, label: t(verb.label), reason: set.reasonOf(verb) }))
  const signature = texts.map((text) => `${text.id}\u0000${text.label}\u0000${text.reason ?? ""}`).join("\u0001")
  useLayoutEffect(() => {
    const element = box.current
    if (element === null || limit === 0) return
    const read = () => {
      const width = element.getBoundingClientRect().width
      setRoom((now) => (Math.abs(now - width) < 0.5 ? now : width))
      const next = new Map<string, number>()
      for (const item of element.querySelectorAll<HTMLElement>(":scope > .x-verb")) {
        const wide = item.getBoundingClientRect().width
        if (wide > 0 && item.dataset.fit !== undefined) next.set(item.dataset.fit, Math.ceil(wide))
      }
      setMeasured((now) => {
        let same = true
        for (const [key, wide] of next) if (now.get(key) !== wide) same = false
        return same ? now : new Map([...now, ...next])
      })
    }
    read()
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(read) : undefined
    watcher?.observe(element)
    return () => { watcher?.disconnect() }
  }, [limit, signature])
  const fitKey = (text: { readonly label: string; readonly reason: string | undefined }): string => `${text.label}\u0000${text.reason ?? ""}`
  const widths = texts.map((text) => measured.get(fitKey(text)) ?? verbWidth(text.label, text.reason))
  // The buttons, by index into `verbs`. On a phone the foot wraps, so a reason always has its line.
  const drawn: readonly number[] = list === "menu" ? []
    : list === "foot" ? (phone ? texts.map((_, index) => index) : footFit(texts, room > 0 ? room : VERB_BOX.foot)).slice(0, limit)
      : texts.map((_, index) => index).slice(0, Math.min(limit, fitCount(widths, room > 0 ? room : VERB_BOX[list], VERB_GAP, VERB_MENU)))
  // The foot's menu holds every other verb of the record, in the registry's order.
  const rest = list === "foot" ? set.menu.filter((verb) => !drawn.some((index) => verbs[index]?.id === verb.id)) : verbs.filter((_, index) => !drawn.includes(index))

  if (asking !== undefined && onAsk === undefined) {
    return <ConfirmFoot text={asking.text} danger={asking.verb.danger === true} onConfirm={confirm} onCancel={cancel} returnTo={() => buttonOf(box.current, asking.verb.id)} />
  }
  // Red is for what cannot be taken back: a destructive verb that asks first. One with an undo is drawn like the rest.
  const alarming = (verb: Verb<T>): boolean => verb.danger === true && set.confirmOf(verb) !== undefined
  const item = (verb: Verb<T>): MenuItem => {
    const reason = set.reasonOf(verb)
    return { id: verb.id, label: t(verb.label), hint: keyHint(verb.key), danger: alarming(verb), reason, onSelect: () => { start(verb) } }
  }
  return (
    <div ref={box} className="x-verbs" data-list={list} aria-busy={!set.ready || busy !== undefined}>
      {drawn.map((index) => {
        const verb = verbs[index]
        const text = texts[index]
        if (verb === undefined || text === undefined) return null
        const reason = text.reason
        const reasonId = reason === undefined ? undefined : `${base}-${verb.id}`
        return (
          <span key={verb.id} className="x-verb" data-fit={fitKey(text)}>
            {/* Not `disabled`: a button that goes dim while it has the focus would drop the focus to the page. */}
            <button
              type="button" className="x-button" data-verb={verb.id} data-danger={alarming(verb) ? "true" : undefined}
              aria-keyshortcuts={verb.key} aria-disabled={reason !== undefined || busy !== undefined ? true : undefined} aria-describedby={reasonId} onClick={() => { start(verb) }}
            >
              {text.label}
            </button>
            {reason !== undefined && <span id={reasonId} className="x-reason">{reason}</span>}
          </span>
        )
      })}
      <span className="x-spacer" />
      {/* While the verbs are read the menu keeps its box; a menu that would hold nothing is not drawn. */}
      {(!set.ready || rest.length > 0) && <Menu label={t("x.moreActions")} items={rest.map(item)} />}
    </div>
  )
}
