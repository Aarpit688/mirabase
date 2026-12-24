/**
 * The frame below 768 px: a top row (Space switcher, Search, Menu), a bottom bar with the five pages of the Space,
 * and the menu, a full sheet with the remaining pages, Help and the account. The bottom bar is the one `nav` of this
 * mode; the sheet is a modal dialog (focus held inside, Esc closes, the focus goes back to where it was).
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react"

import type { Session } from "../api.ts"
import { useI18n, useStrings } from "../i18n.ts"
import { GROUPS, type ROUTES, type RoutePath } from "../routes.ts"
import { isComposing } from "../x/composing.ts"
import { AccountChoices } from "./AccountMenu.tsx"
import { focusedNow, giveBack } from "./focus.ts"
import { HelpContent } from "./HelpSheet.tsx"
import { KEY_ORDER, useKeys } from "./keys.ts"
import { modalOpen, useModalLayer, useModalOpen } from "./modal-store.ts"
import { NavIcon, nextStop } from "./sidebar.ts"
import { PageLink, type NavShell } from "./Sidebar.tsx"
import { FRAME_STRINGS } from "./strings.ts"

type Listed = readonly (typeof ROUTES)[number][]

/** The pages of the bottom bar: the first five of the Space group. */
export const PHONE_TABS = 5

export function phoneTabs(routes: Listed): { readonly tabs: Listed; readonly rest: Listed } {
  const tabs = routes.filter((item) => item.group === GROUPS[0]).slice(0, PHONE_TABS)
  const inBar = new Set<string>(tabs.map((item) => item.path))
  return { tabs, rest: routes.filter((item) => !inBar.has(item.path)) }
}

const TAB_STOPS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function PhoneBars({ shell, routes, route, pageKey, session, onSignOut, switcher }: {
  readonly shell: NavShell
  readonly routes: Listed
  readonly route: RoutePath | undefined
  /** Changes with the page and the Space: the menu closes. */
  readonly pageKey: string
  readonly session: Session
  readonly onSignOut: () => void
  readonly switcher: ReactNode
}) {
  const { t } = useI18n()
  const s = useStrings(FRAME_STRINGS)
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const id = useId()
  const { tabs, rest } = phoneTabs(routes)
  // Closed by Esc or its button, the focus goes back to who had it, the Menu button or a row of the page: once the
  // bars have stopped being inert (the effect below), not before: an inert button takes no focus.
  const from = useRef<HTMLElement | null>(null)
  const refocus = useRef(false)
  const close = () => {
    refocus.current = true
    setOpen(false)
  }
  useEffect(() => { setOpen(false) }, [pageKey])
  useModalLayer(open)
  // Another layer over the page (a record's sheet): the bars are not reachable under it. The menu is this component's own.
  const covered = useModalOpen() && !open
  useEffect(() => {
    if (open || covered || !refocus.current) return
    refocus.current = false
    giveBack(from.current)
  }, [open, covered])
  useEffect(() => {
    if (!open) return
    sheet.current?.querySelector<HTMLElement>("[data-close]")?.focus()
    const onKey = (event: KeyboardEvent) => {
      // The palette opened over the menu: the keys are its own.
      if (event.target instanceof Element && event.target.closest('[aria-modal="true"]') !== null && sheet.current?.contains(event.target) === false) return
      if (event.key === "Escape") { if (isComposing(event)) return; event.preventDefault(); event.stopPropagation(); close(); return }
      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey || sheet.current === null) return
      const stops = [...sheet.current.querySelectorAll<HTMLElement>(TAB_STOPS)].filter((stop) => stop.getAttribute("tabindex") !== "-1")
      const next = nextStop(stops, document.activeElement as HTMLElement | null, event.shiftKey)
      if (next === undefined) return
      event.preventDefault()
      next.focus()
    }
    document.addEventListener("keydown", onKey, true)
    return () => { document.removeEventListener("keydown", onKey, true) }
  }, [open])
  useKeys("page", { "?": () => { if (modalOpen()) return false; from.current = focusedNow(); setOpen(true); return undefined } }, KEY_ORDER.frame)
  return (
    <>
      <header className="x-phone-top" inert={covered || open}>
        {switcher}
        <span className="x-spacer" />
        <button type="button" className="x-phone-button" aria-label={s("frame.search")} disabled={shell.search === undefined} onClick={shell.search}>
          <NavIcon name="search" size={16} />
        </button>
        <button ref={toggle} type="button" className="x-phone-button" aria-label={s("phone.menu")} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => { from.current = toggle.current; setOpen(true) }}>
          <NavIcon name="menu" size={16} />
        </button>
      </header>
      <nav className="x-phone-nav" aria-label={s("frame.pages")} inert={covered || open}>
        {tabs.map((item) => <PageLink key={item.path} item={item} current={route === item.path} named />)}
      </nav>
      {open && (
        <div ref={sheet} id={id} className="x-phone-sheet" role="dialog" aria-modal="true" aria-label={s("phone.menu")} data-testid="phone-menu">
          <div className="x-phone-sheet-head">
            <h2>{s("phone.menu")}</h2>
            <button type="button" className="x-phone-button" data-close="true" aria-label={t("common.close")} onClick={close}><NavIcon name="close" size={14} /></button>
          </div>
          <div className="x-phone-sheet-body">
            {rest.length > 0 && (
              <ul className="x-phone-pages">
                {rest.map((item) => <li key={item.path}><PageLink item={item} current={route === item.path} named={false} /></li>)}
              </ul>
            )}
            <section className="x-phone-section" aria-label={s("help.title")}>
              <h3 className="x-side-label">{s("help.title")}</h3>
              <HelpContent route={route} routes={routes} />
            </section>
            <section className="x-phone-section account" aria-label={s("account.menu")}>
              <h3 className="x-side-label">{s("account.menu")}</h3>
              <AccountChoices session={session} menu={false} onSignOut={onSignOut} onDone={() => { setOpen(false) }} />
            </section>
          </div>
        </div>
      )}
    </>
  )
}
