/**
 * The one inspector: beside its list from 1280 px, a sheet over it below (full screen on a phone). Head (icon, name,
 * crumb, Previous, Next, Copy link, width, Close), meta line, tabs, a body that scrolls, and a foot with the record's
 * verbs. The open record, its tab and the way back are the address's (`useOpen`); the caller reads the record and
 * draws the body.
 *
 * Docked it is a `region` named by its heading and opening a row leaves the focus in the list (Enter on the open row
 * or F6 moves in). As a sheet it is a modal dialog: the focus moves in and stays in, the list behind is inert, and a
 * click on the scrim closes it. Closing gives the focus back to the row.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"

import { useI18n } from "../i18n.ts"
import { routeEntry, routeOf } from "../routes.ts"
import { KEY_ORDER, useKeys } from "../shell/keys.ts"
import { useModalLayer } from "../shell/modal-store.ts"
import { useStored } from "../shell/store.ts"
import { mayLeave, useLeaveQuestion } from "../unsaved.ts"
import { LeaveQuestion } from "./LeaveQuestion.tsx"
import { onLinkClick, useOpen } from "./open.ts"
import type { VerbSet } from "./registry.ts"
import { Tabs, tabIds, type TabItem } from "./Tabs.tsx"
import type { IconName } from "./types.ts"
import { VerbButtons } from "./VerbButtons.tsx"

export { useMayLeave } from "../unsaved.ts"

export const INSPECTOR_WIDTHS = [420, 560] as const

/** Below this window width the inspector is a sheet over the list: a modal layer (`shell/modal-store.ts`). */
export const SHEET_QUERY = "(max-width: 1279px)"

function watchSheet(listener: () => void): () => void {
  if (typeof matchMedia !== "function") return () => undefined
  const query = matchMedia(SHEET_QUERY)
  query.addEventListener("change", listener)
  return () => { query.removeEventListener("change", listener) }
}
const sheetNow = (): boolean => typeof matchMedia === "function" && matchMedia(SHEET_QUERY).matches

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/** What Tab can reach inside an element, in order. */
function stopsOf(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((stop) => stop.closest("[inert]") === null && stop.getAttribute("aria-hidden") !== "true")
}

/** The row of the list that has the tab stop, or the row of a record: where the focus goes when the inspector closes. */
function rowOf(id: string | undefined): HTMLElement | null {
  const byId = id === undefined ? null : document.querySelector<HTMLElement>(`[data-keys~="list"] [data-row="${CSS.escape(id)}"]`)
  return byId ?? document.querySelector<HTMLElement>('[data-keys~="list"] [data-row][tabindex="0"]')
}

export function Inspector<T>(p: {
  readonly icon: IconName
  readonly title: string
  /** Where the record is (a folder, a kind); with `parent` it is the link back instead. */
  readonly crumb?: string | undefined
  /** The record this one was opened from: `‹ pricing.md`, and Previous / Next step through its list. */
  readonly parent?: { readonly label: string; readonly href: string } | undefined
  readonly meta?: ReactNode
  readonly tabs?: readonly TabItem[] | undefined
  /** The current tab; the first one when absent. */
  readonly tab?: string | undefined
  readonly verbs?: VerbSet<T> | undefined
  /** Previous (-1) and Next (1); the buttons are disabled without it. */
  readonly onStep?: ((dir: -1 | 1) => void) | undefined
  /** The whole main width, the list hidden: the text editor (`data-width="full"`). */
  readonly full?: boolean | undefined
  /** What stands in the foot instead of the verbs: the buttons of a form (Save, Cancel). The leave question still takes its place. */
  readonly foot?: ReactNode
  readonly children: ReactNode
}) {
  const { t } = useI18n()
  const { ref, step, close } = useOpen()
  const [width, setWidth] = useStored<number>("inspector.w", INSPECTOR_WIDTHS[0])
  const [copied, setCopied] = useState(false)
  const leave = useLeaveQuestion()
  // As a sheet the frame makes its sidebar and bar inert; the list beside it and the focus trap are this part's.
  const sheet = useSyncExternalStore(watchSheet, sheetNow, () => false)
  useModalLayer(sheet)
  const box = useRef<HTMLElement>(null)
  // The record whose row gets the focus back: the one that was open last, also after the address has dropped it.
  const openId = useRef(ref?.id)
  if (ref !== undefined) openId.current = ref.id
  const heading = useId()
  const name = useId()
  const tab = p.tab ?? p.tabs?.[0]?.id
  const toTab = (id: string) => {
    if (ref === undefined || id === tab) return
    // The record, its parent and its version stay; the place in the text and an open form belong to the tab left.
    const { at: _at, do: _do, diff: _diff, ...kept } = ref
    const move = () => { step({ ...kept, tab: id }) }
    if (mayLeave(move)) move()
  }
  const tabKey = (index: number) => (): void | false => {
    const wanted = p.tabs?.[index]
    if (wanted === undefined) return false
    toTab(wanted.id)
  }
  const enter = () => { (box.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? box.current)?.focus() }
  // Asked before the page's own Escape (clear ticks, clear the filter): the inspector closes first.
  useKeys("page", {
    Escape: () => { close() }, 1: tabKey(0), 2: tabKey(1), 3: tabKey(2), 4: tabKey(3),
  }, KEY_ORDER.inspector)
  // F6 goes between the list and the inspector, also from a button or a tab, where the key map does not listen.
  useEffect(() => {
    const swap = (event: KeyboardEvent) => {
      if (event.key !== "F6" || event.altKey || event.ctrlKey || event.metaKey) return
      if (box.current?.contains(document.activeElement) === true) {
        const row = rowOf(openId.current)
        if (row === null || row.closest("[inert]") !== null) return
        row.focus()
      } else enter()
      event.preventDefault()
    }
    document.addEventListener("keydown", swap)
    return () => { document.removeEventListener("keydown", swap) }
  }, [])

  useLayoutEffect(() => {
    const element = box.current
    return () => {
      // Closed with the focus inside: back to the row, or to the list's tab stop when the row is gone. Another
      // inspector that took this one's place (a memory opened from a file) gets it instead.
      if (element?.contains(document.activeElement) !== true) return
      const id = openId.current
      setTimeout(() => {
        const now = document.activeElement
        if (now !== null && now !== document.body && now.isConnected) return
        const next = document.querySelector<HTMLElement>('[data-keys~="inspector"]')
        ;(next ?? rowOf(id) ?? document.getElementById("main"))?.focus()
      }, 0)
    }
  }, [])
  // The sheet: the list behind is inert, the focus moves in, Tab stays in.
  useLayoutEffect(() => {
    if (!sheet) return
    const element = box.current
    const behind = [...(element?.parentElement?.children ?? [])].filter((sibling): sibling is HTMLElement => sibling instanceof HTMLElement && sibling.classList.contains("x-split-main"))
    for (const sibling of behind) sibling.setAttribute("inert", "")
    // The dialog itself takes the focus: its name is read, and Tab goes to its first control.
    if (element !== null && !element.contains(document.activeElement)) element.focus()
    return () => { for (const sibling of behind) sibling.removeAttribute("inert") }
  }, [sheet])
  useEffect(() => {
    if (!sheet) return
    const trap = (event: KeyboardEvent) => {
      const element = box.current
      if (event.key !== "Tab" || element === null) return
      const active = document.activeElement
      // A menu of this inspector is drawn in the body and handles its own Tab.
      if (active instanceof Element && active.closest('[role="menu"]') !== null) return
      const stops = stopsOf(element)
      const first = stops[0]
      const last = stops[stops.length - 1]
      if (first === undefined || last === undefined) { event.preventDefault(); element.focus(); return }
      if (!element.contains(active)) { event.preventDefault(); first.focus() }
      else if (event.shiftKey && (active === first || active === element)) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener("keydown", trap, true)
    return () => { document.removeEventListener("keydown", trap, true) }
  }, [sheet])

  const wide = width >= INSPECTOR_WIDTHS[1]
  const body = tab === undefined ? undefined : tabIds(name, tab)
  const page = typeof location === "undefined" ? undefined : t(routeEntry(routeOf(location.pathname)).label)
  const copy = () => { void navigator.clipboard?.writeText(location.href).then(() => { setCopied(true); setTimeout(() => { setCopied(false) }, 1200) }, () => undefined) }
  return (
    <>
      {sheet && <div className="x-scrim" aria-hidden="true" onClick={close} />}
      <aside
        ref={box} className="x-inspector" tabIndex={-1} data-keys="inspector" data-testid="inspector"
        {...(sheet ? { role: "dialog", "aria-modal": true } : { role: "region" })} aria-labelledby={heading}
        data-width={p.full === true ? "full" : wide ? "wide" : "narrow"} data-sheet={sheet ? "true" : undefined}
      >
        <header className="x-inspector-head">
          {/* The way back of a phone's full-screen sheet: the record it was opened from, else the page's list. */}
          {p.parent !== undefined
            ? <a className="x-back" href={p.parent.href} onClick={onLinkClick}><span aria-hidden="true">‹ </span>{p.parent.label}</a>
            : <button type="button" className="x-link x-back" onClick={close}><span aria-hidden="true">‹ </span>{page ?? t("common.close")}</button>}
          <i className="x-icon" data-icon={p.icon} aria-hidden="true" />
          <div className="x-inspector-name">
            <h2 id={heading} title={p.title}>{p.title}</h2>
            {p.parent !== undefined
              ? <a className="x-crumb" href={p.parent.href} onClick={onLinkClick}><span aria-hidden="true">‹ </span>{p.parent.label}</a>
              : p.crumb !== undefined && <span className="x-crumb" title={p.crumb}>{p.crumb}</span>}
          </div>
          <div className="x-inspector-tools">
            <button type="button" className="x-icon-button x-inspector-step" aria-label={t("x.previous")} title={t("x.previous")} disabled={p.onStep === undefined} onClick={() => { p.onStep?.(-1) }}>
              <i className="x-icon" data-icon="up" data-size="12" aria-hidden="true" />
            </button>
            <button type="button" className="x-icon-button x-inspector-step" aria-label={t("x.next")} title={t("x.next")} disabled={p.onStep === undefined} onClick={() => { p.onStep?.(1) }}>
              <i className="x-icon" data-icon="down" data-size="12" aria-hidden="true" />
            </button>
            <button type="button" className="x-icon-button" aria-label={copied ? t("common.copied") : t("verb.copyLink")} title={copied ? t("common.copied") : t("verb.copyLink")} onClick={copy}>
              <i className="x-icon" data-icon={copied ? "check" : "link"} data-size="12" aria-hidden="true" />
            </button>
            {p.full !== true && (
              <button type="button" className="x-icon-button x-inspector-width" aria-label={t("x.switchWidth")} title={t("x.switchWidth")} aria-pressed={wide} onClick={() => { setWidth(wide ? INSPECTOR_WIDTHS[0] : INSPECTOR_WIDTHS[1]) }}>
                <i className="x-icon" data-icon={wide ? "wide" : "narrow"} data-size="12" aria-hidden="true" />
              </button>
            )}
            <button type="button" className="x-icon-button" aria-label={t("common.close")} title={t("common.close")} onClick={close}>
              <i className="x-icon" data-icon="close" data-size="12" aria-hidden="true" />
            </button>
          </div>
        </header>
        {p.meta !== undefined && <div className="x-inspector-meta">{p.meta}</div>}
        {p.tabs !== undefined && tab !== undefined && <Tabs name={name} label={p.title} tabs={p.tabs} tab={tab} onTab={toTab} />}
        <div className="x-inspector-body" {...(body === undefined || p.tabs === undefined ? {} : { role: "tabpanel", id: body.panel, "aria-labelledby": body.tab })}>
          {p.children}
        </div>
        <footer className="x-inspector-foot">
          {leave.asked ? <LeaveQuestion /> : p.foot !== undefined ? p.foot : p.verbs !== undefined && <VerbButtons set={p.verbs} list="foot" />}
        </footer>
      </aside>
    </>
  )
}
