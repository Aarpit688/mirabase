import { edition } from "#edition"
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react"

import type { Session } from "../api.ts"
import { guideBadge, useGuideStatus } from "../guide-store.ts"
import { useI18n } from "../i18n.ts"
import { browserStorage } from "../mcp-toolsets.ts"
import { useOpenReviews } from "../review-count.ts"
import { GROUPS, ROUTES, type RoutePath } from "../routes.ts"
import { docsUrl, SectionIcon, siteUrl, ThemeToggle } from "../ui.tsx"
import {
  DOCKED_MIN_WIDTH, DRAWER_MIN_WIDTH, isApplePlatform, isNavShortcut, isTypingTarget, navExpanded, navModeFor, nextStop, readCollapsed, rememberCollapsed,
  type NavMode,
} from "./sidebar.ts"

export const SIDEBAR_ID = "console-sidebar"
export const NAV_TOGGLE_ID = "nav-toggle"

/** The navigation's state for this window: which mode the width asks for, whether the drawer is open, whether a docked sidebar is folded. */
export type NavShell = {
  readonly mode: NavMode
  readonly open: boolean
  /**
   * For `data-drawer` on the layout: "open", "closed" once it has been opened in this mode (so closing slides), or
   * nothing (it is just hidden: a page that loads, or turns, into the drawer's widths does not see it slide away).
   */
  readonly drawer: "open" | "closed" | undefined
  readonly collapsed: boolean
  /** For the toggle's `aria-expanded`; `undefined` when there is no toggle (a phone's strip). */
  readonly expanded: boolean | undefined
  readonly apple: boolean
  readonly toggle: () => void
  /** Closes the drawer and gives focus back to the toggle (Esc, a tap beside it). */
  readonly dismiss: () => void
  /** Closes the drawer after a page was chosen in it, and puts focus on the page. */
  readonly navigated: () => void
}

function initialMode(): NavMode {
  return typeof innerWidth === "number" ? navModeFor(innerWidth) : "docked"
}

function focusById(id: string): void {
  document.getElementById(id)?.focus({ preventScroll: true })
}

/** Follows the window's width (the same media queries as the style sheet), the toggle, ⌘\ / Ctrl+\ and Esc. */
export function useNavShell(route: string): NavShell {
  const [mode, setMode] = useState<NavMode>(initialMode)
  useEffect(() => {
    if (typeof matchMedia !== "function") return
    const drawer = matchMedia(`(min-width: ${String(DRAWER_MIN_WIDTH)}px)`)
    const docked = matchMedia(`(min-width: ${String(DOCKED_MIN_WIDTH)}px)`)
    const update = () => { setMode(docked.matches ? "docked" : drawer.matches ? "drawer" : "strip") }
    update()
    drawer.addEventListener("change", update)
    docked.addEventListener("change", update)
    return () => {
      drawer.removeEventListener("change", update)
      docked.removeEventListener("change", update)
    }
  }, [])
  const [open, setOpen] = useState(false)
  const [used, setUsed] = useState(false)
  const [collapsed, setCollapsed] = useState(() => readCollapsed(browserStorage()))
  useEffect(() => { rememberCollapsed(browserStorage(), collapsed) }, [collapsed])
  // A drawer left open does not follow the person to another page or another width.
  useEffect(() => { setOpen(false) }, [route])
  useEffect(() => { setOpen(false); setUsed(false) }, [mode])

  const toggle = useCallback(() => {
    if (mode === "drawer") {
      setUsed(true)
      setOpen((now) => !now)
    }
    else if (mode === "docked") setCollapsed((now) => !now)
  }, [mode])
  const dismiss = useCallback(() => {
    setOpen(false)
    focusById(NAV_TOGGLE_ID)
  }, [])
  const navigated = useCallback(() => {
    if (mode !== "drawer") return
    setOpen(false)
    // The page is inert until the drawer has closed: focus it once that has been drawn.
    requestAnimationFrame(() => { focusById("main") })
  }, [mode])

  const apple = typeof navigator === "undefined" ? false : isApplePlatform(navigator.platform, navigator.userAgent)
  const openNow = useRef(open)
  openNow.current = open
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && openNow.current) {
        event.preventDefault()
        dismiss()
        return
      }
      if (!isNavShortcut(event, apple) || isTypingTarget(event.target)) return
      event.preventDefault()
      toggle()
    }
    addEventListener("keydown", onKey)
    return () => { removeEventListener("keydown", onKey) }
  }, [apple, dismiss, toggle])

  const drawer = open ? "open" : used ? "closed" : undefined
  return { mode, open, drawer, collapsed, expanded: navExpanded(mode, open, collapsed), apple, toggle, dismiss, navigated }
}

const TAB_STOPS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * The console's navigation: the page groups, then the account and Sign out. The same element is a strip on a phone, a
 * drawer on an iPad in portrait and a column on wider screens (`shell/shell.css`); closed, the drawer is inert, so
 * neither Tab nor a screen reader reaches what cannot be seen. Open, the drawer is a modal dialog: Tab goes round its
 * links and the toggle that closes it (`nextStop`), and the page behind is inert.
 */
export function Sidebar({ shell, routes, route, go, session, onSignOut, navRef }: {
  readonly shell: NavShell
  readonly routes: readonly (typeof ROUTES)[number][]
  readonly route: RoutePath | undefined
  readonly go: (path: RoutePath) => void
  readonly session: Session
  readonly onSignOut: () => void
  readonly navRef: RefObject<HTMLElement | null>
}) {
  const { t, language } = useI18n()
  const asideRef = useRef<HTMLElement>(null)
  // On a phone the account lives behind one "Account" button in the strip (`AccountSheet`).
  const [sheetOpen, setSheetOpen] = useState(false)
  useEffect(() => { setSheetOpen(false) }, [route, shell.mode])
  // Open proposals, once they have been read (`review-count.ts`); no number before that.
  const openReviews = useOpenReviews()
  // The first-run guide, until it is done or hidden (`guide-store.ts`).
  const badge = guideBadge(useGuideStatus())
  const drawerOpen = shell.mode === "drawer" && shell.open
  // Opened: focus goes to the page being shown, so the arrow keys and Tab start from where the person is.
  useEffect(() => {
    if (!drawerOpen) return
    const aside = asideRef.current
    const target = aside?.querySelector<HTMLElement>('[aria-current="page"]') ?? aside?.querySelector<HTMLElement>("a, button")
    target?.focus({ preventScroll: true })
  }, [drawerOpen])
  useEffect(() => {
    if (!drawerOpen) return
    const onTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return
      const aside = asideRef.current
      if (aside === null) return
      const toggle = document.getElementById(NAV_TOGGLE_ID)
      const stops = [...(toggle === null ? [] : [toggle]), ...aside.querySelectorAll<HTMLElement>(TAB_STOPS)]
      const next = nextStop(stops, document.activeElement as HTMLElement | null, event.shiftKey)
      if (next === undefined) return
      event.preventDefault()
      next.focus()
    }
    addEventListener("keydown", onTab, true)
    return () => { removeEventListener("keydown", onTab, true) }
  }, [drawerOpen])
  return (
    <aside
      ref={asideRef} id={SIDEBAR_ID} className="sidebar" data-mode={shell.mode}
      inert={shell.mode === "drawer" && !shell.open}
      role={drawerOpen ? "dialog" : undefined} aria-modal={drawerOpen ? true : undefined} aria-label={drawerOpen ? t("nav.menu") : undefined}
    >
      <nav ref={navRef} aria-label={t("brand.console")}>
        {GROUPS.map((group) => (
          <div key={group} className="sidebar-group">
            <p className="sidebar-title"><SectionIcon name={group} />{t(group)}</p>
            {routes.filter((item) => item.group === group).map((item) => (
              <a
                key={item.path}
                href={item.path}
                className="sidebar-link"
                title={t(edition.purposes?.[item.path] ?? item.purpose)}
                aria-current={route === item.path ? "page" : undefined}
                onClick={(event) => {
                  // 带修饰键的点击是“在新标签打开”，交还给浏览器。
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                  event.preventDefault()
                  go(item.path)
                  shell.navigated()
                }}
              >
                {t(edition.navLabels?.[item.path] ?? item.label)}
                {item.path === "/" && badge !== undefined && (
                  <span className="sidebar-count" aria-label={t("guide.badgeLabel", badge)}>{t("guide.badge", badge)}</span>
                )}
                {item.path === "/reviews" && openReviews !== undefined && openReviews > 0 && (
                  <span className="sidebar-count" aria-label={t("nav.reviewsOpen", { n: openReviews })}>{openReviews}</span>
                )}
              </a>
            ))}
          </div>
        ))}
      </nav>
      {shell.mode === "strip"
        ? <AccountSheet session={session} open={sheetOpen} onToggle={() => { setSheetOpen((now) => !now) }} onSignOut={onSignOut} />
        : (
          <div className="account">
            <p className="sidebar-title"><SectionIcon name="nav.account" />{t("nav.account")}</p>
            <AccountLines session={session} />
            <a className="account-link" href={docsUrl(language, "/contact")} target="_blank" rel="noopener noreferrer">
              {t("nav.support")}<span aria-hidden="true"> ↗</span><span className="visually-hidden">{t("site.newTab")}</span>
            </a>
            {edition.signOut && <button type="button" className="account-signout" onClick={onSignOut}>{t("nav.signout")}</button>}
          </div>
        )}
    </aside>
  )
}

/** Who is signed in: the team and role, the email, or the engine the local console talks to. */
function AccountLines({ session }: { readonly session: Session }) {
  const { t } = useI18n()
  return (
    <>
      {session.team_name !== undefined && (
        <p className="account-email" title={session.team_name}>{session.team_name} · {t(`role.${session.role}`)}</p>
      )}
      {session.email !== undefined && <p className="account-email" title={session.email}>{session.email}</p>}
      {edition.accountLabel !== undefined && <p className="account-email" title={edition.accountLabel}>{edition.accountLabel}</p>}
      {edition.VersionNote !== undefined && <edition.VersionNote />}
    </>
  )
}

/**
 * The account on a phone: one "Account" button at the end of the strip, opening a panel under it with who is signed
 * in, the theme, the ways out (Docs, Website, Contact support) and Sign out, set apart from the page links.
 */
function AccountSheet({ session, open, onToggle, onSignOut }: {
  readonly session: Session
  readonly open: boolean
  readonly onToggle: () => void
  readonly onSignOut: () => void
}) {
  const { t, language } = useI18n()
  const id = useId()
  const out = (href: string, label: string) => (
    <a className="account-link" href={href} target="_blank" rel="noopener noreferrer">
      {label}<span aria-hidden="true"> ↗</span><span className="visually-hidden">{t("site.newTab")}</span>
    </a>
  )
  return (
    <div className="account account-phone" onKeyDown={(event) => { if (event.key === "Escape" && open) { event.stopPropagation(); onToggle() } }}>
      <button type="button" className="sidebar-link account-toggle" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        {t("nav.account")}
      </button>
      <div id={id} className="account-sheet" hidden={!open}>
        <AccountLines session={session} />
        <div className="account-sheet-row">
          <span className="muted">{t("nav.themeLabel")}</span>
          <ThemeToggle />
        </div>
        {out(docsUrl(language), t("site.docs"))}
        {out(siteUrl(language), t("site.website"))}
        {out(docsUrl(language, "/contact"), t("nav.support"))}
        {edition.signOut && <button type="button" className="account-signout" onClick={onSignOut}>{t("nav.signout")}</button>}
      </div>
    </div>
  )
}
