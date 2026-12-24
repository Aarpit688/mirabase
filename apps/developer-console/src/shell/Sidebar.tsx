/**
 * The console's sidebar: the wordmark, Search, the Space switcher, the pages of the Space, the pages of the account,
 * then Help and the account. At 1440 px and wider it is a 224 px column; from 768 px a 56 px rail with an icon over
 * a short label (`shell/frame.css` draws the short form from `data-short`; the link's text stays its full label).
 * A phone has the bars of `PhoneBars.tsx` instead: only one of the two is mounted, so there is one `nav` at a time.
 */
import { edition } from "#edition"
import { createContext, useContext, useEffect, useState, type ReactNode, type RefObject } from "react"

import type { Session, Space } from "../api.ts"
import { useI18n, useStrings } from "../i18n.ts"
import { useOpenReviews } from "../review-count.ts"
import { GROUP_LABELS, GROUPS, SPACE_ROUTES, type ROUTES, type RoutePath } from "../routes.ts"
import { tallyText, type Tally } from "../tally.ts"
import { onLinkClick, spaceHref } from "../x/open.ts"
import { AccountMenu } from "./AccountMenu.tsx"
import { useModalOpen } from "./modal-store.ts"
import { HelpSheet } from "./HelpSheet.tsx"
import { iconOf, isApplePlatform, NavIcon, navModeFor, navModeOf, paletteKey, RAIL_MIN_WIDTH, WIDE_MIN_WIDTH, type NavMode } from "./sidebar.ts"
import { briefLabel, FRAME_STRINGS, shortKey, type FrameKey } from "./strings.ts"

export const SIDEBAR_ID = "console-sidebar"

type Listed = readonly (typeof ROUTES)[number][]

/** What the frame's parts need to know about the window: the mode its width asks for, the platform's key names. */
export type NavShell = {
  readonly mode: NavMode
  readonly apple: boolean
  /** Opens the palette (the Search field); absent when the sidebar is mounted without a frame. */
  readonly search?: (() => void) | undefined
}

/** Follows the window's width with the same media queries as the style sheet. */
export function useNavShell(): NavShell {
  const [mode, setMode] = useState<NavMode>(() => (typeof innerWidth === "number" ? navModeFor(innerWidth) : "wide"))
  useEffect(() => {
    if (typeof matchMedia !== "function") return
    const rail = matchMedia(`(min-width: ${String(RAIL_MIN_WIDTH)}px)`)
    const wide = matchMedia(`(min-width: ${String(WIDE_MIN_WIDTH)}px)`)
    const update = () => { setMode(wide.matches ? "wide" : rail.matches ? "rail" : "phone") }
    update()
    rail.addEventListener("change", update)
    wide.addEventListener("change", update)
    return () => {
      rail.removeEventListener("change", update)
      wide.removeEventListener("change", update)
    }
  }, [])
  const apple = typeof navigator === "undefined" ? false : isApplePlatform(navigator.platform, navigator.userAgent)
  return { mode, apple }
}

/** A count beside a page: failed files (red), memories to review (blue), credentials about to expire (red). */
export type NavCount = { readonly tally: Tally; readonly tone: "bad" | "info"; readonly label: FrameKey }

/**
 * What the frame knows and the sidebar draws: the Space in view (the links of the Space pages carry it) and the
 * counts by address. Without a frame (a test that mounts the sidebar alone) there is neither.
 */
export type SidebarData = { readonly space?: Space | undefined; readonly counts?: Readonly<Record<string, NavCount>> | undefined }
export const SidebarContext = createContext<SidebarData>({})

/** The address a page link carries: a Space page keeps the Space in view. */
export function pageHref(path: string, space: Space | undefined): string {
  return SPACE_ROUTES.has(path) && space !== undefined ? spaceHref(path, space.id) : path
}

/**
 * One page link, for the sidebar, the rail and the phone's bars. Its text is exactly the page's label; a count stands
 * beside the label in `span.sidebar-count`, and the rail's short form is `data-short`.
 */
export function PageLink({ item, current, named }: {
  readonly item: (typeof ROUTES)[number]
  readonly current: boolean
  /** The link's text is not shown (rail, phone bar): it gets the full name as `aria-label`. */
  readonly named: boolean
}) {
  const { t, language } = useI18n()
  const s = useStrings(FRAME_STRINGS)
  const { space, counts } = useContext(SidebarContext)
  // Open proposals, once they have been read (`review-count.ts`); no number before that.
  const openReviews = useOpenReviews()
  const renamed = edition.navLabels?.[item.path]
  const label = t(renamed ?? item.label)
  const short = shortKey(item.path, renamed !== undefined)
  const count = counts?.[item.path]
  const reviews = item.path === "/reviews" && openReviews !== undefined && openReviews > 0 ? openReviews : undefined
  const badge = reviews !== undefined
    ? { text: String(reviews), tone: "info", label: t("nav.reviewsOpen", { n: reviews }) }
    : count !== undefined && count.tally.n > 0
      ? { text: tallyText(count.tally, language), tone: count.tone, label: s(count.label, { n: tallyText(count.tally, language) }) }
      : undefined
  const name = badge === undefined ? label : `${label}, ${badge.label}`
  return (
    <a
      href={pageHref(item.path, space)} className="x-nav-link" data-short={briefLabel(label, short === undefined ? undefined : s(short))}
      aria-current={current ? "page" : undefined} aria-label={named || badge !== undefined ? name : undefined} title={label}
      onClick={onLinkClick}
    >
      <NavIcon name={iconOf(item.path)} />
      <span className="x-nav-text">{label}</span>
      <span className="x-nav-slot">{badge !== undefined && <span className="sidebar-count" data-tone={badge.tone} aria-label={badge.label}>{badge.text}</span>}</span>
    </a>
  )
}

export function Sidebar({ shell, routes, route, session, onSignOut, navRef, switcher }: {
  readonly shell: NavShell
  readonly routes: Listed
  readonly route: RoutePath | undefined
  /** Kept for callers of the old sidebar: the links follow their own `href` (`onLinkClick`). */
  readonly go?: (path: RoutePath) => void
  readonly session: Session
  readonly onSignOut: () => void
  readonly navRef?: RefObject<HTMLElement | null>
  /** The Space switcher, built by the frame (it needs the API client). */
  readonly switcher?: ReactNode
}) {
  const { t } = useI18n()
  const s = useStrings(FRAME_STRINGS)
  const { space } = useContext(SidebarContext)
  const mode = navModeOf(shell.mode)
  const rail = mode === "rail"
  // A modal layer over the page (a record's sheet below 1280 px): the sidebar cannot be reached under it.
  const modal = useModalOpen()
  return (
    <aside id={SIDEBAR_ID} className="x-side" data-mode={mode} inert={modal}>
      <a href={pageHref("/", space)} className="x-brand" aria-label={t("brand.home")} onClick={onLinkClick}>
        {rail
          ? <svg className="x-brand-mark" viewBox="0 0 7 7" width="14" height="14" shapeRendering="crispEdges" aria-hidden="true" focusable="false"><path fill="currentColor" d="M0 0h7v7h-2v-5h-1v5h-1v-5h-1v5h-2z" /></svg>
          : (
            <>
              <img className="x-brand-word" src="/mirabase-wordmark.svg" alt="" width="89" height="13" />
              <span className="x-brand-tag" aria-hidden="true">{edition.name === "local" ? "LOCAL" : "CONSOLE"}</span>
            </>
          )}
      </a>
      <button
        type="button" className="x-find" data-short={s("frame.search")} aria-label={rail ? s("frame.search") : undefined}
        aria-keyshortcuts={shell.apple ? "Meta+K" : "Control+K"} disabled={shell.search === undefined} onClick={shell.search}
      >
        <NavIcon name="search" size={rail ? 14 : 12} />
        <span className="x-nav-text">{s("frame.search")}</span>
        <kbd className="x-key" aria-hidden="true">{paletteKey(shell.apple)}</kbd>
      </button>
      <p className="x-side-label" id={`${SIDEBAR_ID}-space`}>{t(GROUP_LABELS[GROUPS[0]])}</p>
      <div className="x-side-switcher">{switcher}</div>
      <nav ref={navRef} className="x-nav" aria-label={s("frame.pages")}>
        {GROUPS.map((group, index) => (
          <div key={group} className="x-nav-group" role="group" aria-labelledby={index === 0 ? `${SIDEBAR_ID}-space` : `${SIDEBAR_ID}-account`}>
            {index > 0 && <p className="x-side-label" id={`${SIDEBAR_ID}-account`}>{t(GROUP_LABELS[group])}</p>}
            {routes.filter((item) => item.group === group).map((item) => <PageLink key={item.path} item={item} current={route === item.path} named={rail} />)}
          </div>
        ))}
      </nav>
      {/* `account`: the name the foot has had since the first console; tests of both editions find the version by it. */}
      <div className="x-side-foot account">
        <HelpSheet route={route} routes={routes} mode={mode} />
        <AccountMenu session={session} mode={mode} onSignOut={onSignOut} />
      </div>
    </aside>
  )
}
