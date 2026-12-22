import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

import { edition } from "#edition"
import { isAwaitingApproval, managesTeam } from "./api.ts"
import type { ShellProps } from "./edition/types.ts"
import { htmlLang, initialLanguage, languageReady, languageSwitcher, LanguageContext, loadLanguage, rememberLanguage, translator, useI18n, type Language } from "./i18n.ts"
import { navigateTo, revealCurrent, watchHistory } from "./nav.ts"
import { knownRoute, routeEntry, routeShown, ROUTES, WIDE, type RoutePath } from "./routes.ts"
import { prefetchFeatures, prefetchMcpSignIn, useFeatures } from "./features.ts"
import { useOpenReviewsLoader } from "./review-count.ts"
import { bindSpaceStore, loadSpaces, spaceStoreOwner } from "./space-store.ts"
import { PageHeader, PagePending, Rich, StateBlock, Topbar, usePageTitle } from "./ui.tsx"
import { useVisitKeeper } from "./visit.ts"
import { NextLink } from "./modules/kit/AppLink.tsx"
import { PageBoundary } from "./page-boundary.tsx"
import { CommandPalette } from "./shell/CommandPalette.tsx"
import { NAV_TOGGLE_ID, Sidebar, SIDEBAR_ID, useNavShell } from "./shell/Sidebar.tsx"

// Every page is its own chunk, read when it is first opened: the first screen (sign-in, or the page the address names)
// does not wait for the graph, the Markdown renderer or the pages it does not show. `scripts/bundle-budget.mjs` keeps
// the script the first screen needs under its budget. A chunk that cannot be read (a tab opened before an update, a
// dropped connection) shows `PageBoundary` instead of a blank console.
const DataView = lazy(() => import("./pages/DataView.tsx").then((module) => ({ default: module.DataView })))
const Keys = lazy(() => import("./pages/Keys.tsx").then((module) => ({ default: module.Keys })))
const Knowledge = lazy(() => import("./pages/Knowledge.tsx").then((module) => ({ default: module.Knowledge })))
const Logs = lazy(() => import("./pages/Logs.tsx").then((module) => ({ default: module.Logs })))
const Reviews = lazy(() => import("./pages/Reviews.tsx").then((module) => ({ default: module.Reviews })))
const Overview = lazy(() => import("./pages/Overview.tsx").then((module) => ({ default: module.Overview })))
const Context = lazy(() => import("./pages/Context.tsx").then((module) => ({ default: module.Context })))
const Quickstart = lazy(() => import("./pages/Quickstart.tsx").then((module) => ({ default: module.Quickstart })))
const Spaces = lazy(() => import("./pages/Spaces.tsx").then((module) => ({ default: module.Spaces })))
const Tasks = lazy(() => import("./pages/Tasks.tsx").then((module) => ({ default: module.Tasks })))
const Usage = lazy(() => import("./pages/Usage.tsx").then((module) => ({ default: module.Usage })))
// The Source chain drawer holds the pages, so it is read with the first page, beside it.
const ChainHost = lazy(() => import("./pages/SourceChain.tsx").then((module) => ({ default: module.ChainHost })))

/**
 * The application every edition shares: the API client, the router, the shell (sidebar and pages) and the language.
 * What comes before the shell (sign-in, or reading which key the local server holds) and the pages only one edition
 * has (Team, Billing and Connected apps on Mirabase Cloud; the processing queue locally) are the edition's (`#edition`,
 * see `edition/types.ts`).
 */
export const API_URL = edition.apiUrl

let sessionLost = (): void => {}
/** The edition's start-over, called when the API says the session is gone. Returns the function that unregisters it. */
function watchSession(handler: () => void): () => void {
  sessionLost = handler
  return () => { sessionLost = () => {} }
}
const api = edition.createApi(() => { sessionLost() })
// The feature list decides which pages the sidebar lists, and the MCP sign-in which prompt the connect panel copies;
// read both now, beside the session check (`features.ts`).
void prefetchFeatures(api)
void prefetchMcpSignIn(api)

/** The page the address opens; `undefined` for an address the console has no page for. */
function currentRoute(): RoutePath | undefined {
  return knownRoute(location.pathname)
}

function useRoute(): readonly [RoutePath | undefined, (path: RoutePath) => void] {
  const [route, setRoute] = useState<RoutePath | undefined>(currentRoute)
  useEffect(() => {
    // Registered first, so the browser's Back and Forward are asked before the route (or any page) hears of them.
    const stop = watchHistory()
    const sync = () => { setRoute(currentRoute()) }
    addEventListener("popstate", sync)
    return () => { stop(); removeEventListener("popstate", sync) }
  }, [])
  // The link to the page you are already on goes through too: its address loses the parameters and the page follows.
  const go = useCallback((path: RoutePath) => {
    if (navigateTo(path)) scrollTo(0, 0)
  }, [])
  return [route, go]
}

/** Why an address shows no page: no such page, a page this role cannot open, or one this deployment does not have. */
export type Blocked = {
  readonly kind: "notFound" | "limited" | "unavailable"
  readonly title: "route.notFound.title" | "route.limited.title" | "route.billing.title" | "route.reviews.title" | "route.unavailable.title"
}

/** What to show for an address the session cannot open; `undefined` when it opens a page. */
export function blockedState(current: RoutePath | undefined, allowed: boolean, features: ReadonlySet<string> | undefined, hasRoute: (path: string) => boolean = edition.hasRoute): Blocked | undefined {
  if (current === undefined) return { kind: "notFound", title: "route.notFound.title" }
  if (allowed) return undefined
  if (current === "/reviews" && !hasRoute(current)) return { kind: "unavailable", title: "route.reviews.title" }
  if (!hasRoute(current) || !routeShown(current, features)) {
    return { kind: "unavailable", title: current === "/billing" ? "route.billing.title" : "route.unavailable.title" }
  }
  return { kind: "limited", title: "route.limited.title" }
}

/** The page for an address the session cannot open (`blockedState`). */
export function BlockedPage({ state, label, route, team }: {
  readonly state: Blocked
  readonly label?: string | undefined
  /** The known page the session may not open: its header keeps the page's purpose line and docs link. */
  readonly route?: RoutePath | undefined
  readonly team?: string | undefined
}) {
  const { t } = useI18n()
  const notFound = state.kind === "notFound"
  const own = state.kind === "limited" ? edition.limited : undefined
  const body = own !== undefined ? <Rich text={t(own.body)} />
    : state.kind === "limited" ? (team === undefined || team === "" ? t("route.limited.bodyTeam") : t("route.limited.body", { team })) : undefined
  return (
    <>
      {!notFound && route !== undefined
        ? <PageHeader route={route} title={label} />
        : (
          <header className="page-header">
            <div className="page-heading"><h1>{notFound || label === undefined ? t("route.notFound.title") : label}</h1></div>
            <div className="page-actions" />
          </header>
        )}
      <StateBlock tone={notFound ? "empty" : "limited"} title={t(notFound ? "route.notFound.body" : own?.title ?? state.title)} action={<NextLink href="/">{t("route.goOverview")}</NextLink>}>
        {body}
      </StateBlock>
    </>
  )
}

function Shell({ session, onSignOut, onSession, onClosed }: ShellProps) {
  const { t, language } = useI18n()
  const [current, go] = useRoute()
  // One list of Spaces for every page, read as soon as the shell is drawn.
  // The first sign-in binds before any page reads the store; a later account change binds after the render.
  const account = `${session.tenant_id}:${session.principal_id}`
  if (spaceStoreOwner() === "") bindSpaceStore(account)
  useLayoutEffect(() => { bindSpaceStore(account) }, [account])
  useEffect(() => { loadSpaces(api).catch(() => undefined) }, [account])
  // When this person was last here, for the Overview's "since your last visit" (`visit.ts`).
  useVisitKeeper(session.principal_id)
  // Which pages this session sees is the edition's call (role, billing, connected apps: `edition/hosted.tsx`; what the
  // key may manage: `edition/local.tsx`).
  const pageFilter = edition.usePageFilter(api, session)
  // 可选功能（任务记录）读握手文档的 `features`；读到之前那一页不出现，读到之后才出现，不会出现了又消失。
  const features = useFeatures(api)
  const visible = (path: string) => edition.hasRoute(path) && pageFilter(path, "listed") && routeShown(path, features)
  const routes = ROUTES.filter((item) => visible(item.path))
  // The sidebar's count of open proposals: read once the Spaces are known, only where Reviews is listed.
  useOpenReviewsLoader(api, visible("/reviews"))
  const waiting = current === "/tasks" && features === undefined
  // A known page this session may not open, and an address with no page, are shown as such on their own address: the
  // address stays, the sidebar marks nothing, and the page says why (never Overview in its place).
  const allowed = current !== undefined
    && (visible(current) || (edition.hasRoute(current) && (waiting || (pageFilter(current, "open") && routeShown(current, features)))))
  const route: RoutePath | undefined = allowed ? current : undefined
  const blocked = blockedState(current, allowed, features)
  const label = route === undefined ? undefined : t(edition.navLabels?.[route] ?? routeEntry(route).label)
  usePageTitle(blocked === undefined ? label : blocked.kind === "notFound" ? t("route.notFound.title") : t(current === undefined ? "route.notFound.title" : edition.navLabels?.[current] ?? routeEntry(current).label))
  const nav = useRef<HTMLElement>(null)
  // 页面里的链接（请求日志里的“在测试台中打开”）带查询串，走这一条：地址栏换掉，再让路由按 popstate 同步。
  const navigate = useCallback((path: string) => {
    if (navigateTo(path)) scrollTo(0, 0)
  }, [])
  // 窄屏上导航只露出前几项：进来时、换页后，把当前页那一项滑到看得见的地方。
  useLayoutEffect(() => { if (nav.current !== null) revealCurrent(nav.current) }, [route, language])
  const pageKey = route ?? `blocked:${location.pathname}`
  // 侧栏：手机上是一行，iPad 竖放是抽屉，更宽时是左边一栏、可以收起（`shell/sidebar.ts`）。
  const shell = useNavShell(pageKey)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const closePalette = useCallback(() => { setPaletteOpen(false) }, [])
  const openPalette = useCallback(() => { setPaletteOpen(true) }, [])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey) return
      const mod = shell.apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
      if (!mod) return
      event.preventDefault()
      setPaletteOpen((open) => !open)
    }
    addEventListener("keydown", onKeyDown)
    return () => { removeEventListener("keydown", onKeyDown) }
  }, [shell.apple])
  return (
    <div className="app">
      <a href="#main" className="skip">{t("nav.skip")}</a>
      <Topbar
        nav={shell.expanded === undefined ? undefined : { expanded: shell.expanded, controls: SIDEBAR_ID, id: NAV_TOGGLE_ID, apple: shell.apple, onToggle: shell.toggle }}
        command={{ apple: shell.apple, onOpen: openPalette }}
      />
      <div className="layout" data-nav={shell.mode} data-drawer={shell.drawer} data-collapsed={shell.mode === "docked" && shell.collapsed ? "true" : undefined}>
        <Sidebar shell={shell} routes={routes} route={route} go={go} session={session} onSignOut={onSignOut} navRef={nav} />
        {shell.mode === "drawer" && shell.open && <div className="nav-scrim" aria-hidden="true" onClick={shell.dismiss} />}
        <main className={route !== undefined && WIDE.has(route) ? "content content-wide" : "content"} id="main" tabIndex={-1} inert={shell.mode === "drawer" && shell.open}>
          {/* 换页时整块淡入一次；key 让它跟着路由重新进场。来源链抽屉在页里打开，换页时关上。 */}
          <PageBoundary>
          <Suspense fallback={<div className="page"><PagePending /></div>}>
          <ChainHost api={api} resetKey={pageKey}>
          <div className="page" key={pageKey}>
            {isAwaitingApproval(session) && <p className="note note-warning" role="status">{t("approval.pending")}</p>}
            <PageBoundary>
            <Suspense fallback={<PagePending />}>
              {route === "/" && <Overview api={api} session={session} demo={edition.demo} features={features} />}
              {(route === "/files" || route === "/memory") && <DataView api={api} session={session} lens={route === "/files" ? "files" : "memory"} />}
              {route === "/keys" && <Keys api={api} session={session} />}
              {route === "/spaces" && <Spaces api={api} session={session} />}
              {route === "/reviews" && <Reviews api={api} session={session} />}
              {route === "/context" && <Context api={api} session={session} />}
              {route === "/logs" && <Logs api={api} session={session} navigate={navigate} />}
              {route === "/quickstart" && <Quickstart api={api} session={session} />}
              {route === "/knowledge" && <Knowledge api={api} session={session} />}
              {route === "/usage" && <Usage api={api} manages={managesTeam(session)} />}
              {/* Tasks waits for the feature list (`routeShown`): the page appears once the list says so, never before. */}
              {route === "/tasks" && routeShown(route, features) && <Tasks api={api} session={session} />}
              {route !== undefined && <edition.Page api={api} route={route} session={session} features={features} navigate={navigate} onSignOut={onSignOut} onSession={onSession} onClosed={onClosed} />}
            </Suspense>
            </PageBoundary>
            {blocked !== undefined && <BlockedPage state={blocked} label={current === undefined ? undefined : t(edition.navLabels?.[current] ?? routeEntry(current).label)} route={current} team={session.team_name} />}
          </div>
          </ChainHost>
          </Suspense>
          </PageBoundary>
        </main>
      </div>
      <CommandPalette
        open={paletteOpen}
        onClose={closePalette}
        routes={routes}
        current={route}
        go={go}
        apple={shell.apple}
        canToggleSidebar={shell.expanded !== undefined}
        onToggleSidebar={shell.toggle}
      />
    </div>
  )
}

/**
 * `language` is the language to open in, whose messages the entry has already read (`main.tsx`); without it the
 * console works the language out itself (`initialLanguage`) and, if that one's messages are still to be read, shows
 * English until they are. Choosing another language reads its messages first and then switches
 * (`languageSwitcher`).
 */
export function App({ language: start }: { readonly language?: Language }) {
  const [language, setLanguage] = useState<Language>(() => start ?? initialLanguage())
  // Counts the messages read after the console was drawn in their language, so that it is drawn again with them.
  const [arrived, setArrived] = useState(0)
  useEffect(() => {
    if (languageReady(language)) return
    let current = true
    void loadLanguage(language).then((ready) => { if (ready && current) setArrived((count) => count + 1) })
    return () => { current = false }
  }, [language])
  // The tab's title is set per screen (`usePageTitle`): the page, sign-in, terms, consent.
  useEffect(() => {
    document.documentElement.lang = htmlLang(language)
  }, [language])
  const choose = useMemo(() => languageSwitcher((next) => {
    rememberLanguage(next)
    setLanguage(next)
  }), [])
  // `arrived` is listed so that `t` is a new function, and every text is read again, once the messages are here.
  const value = useMemo(() => ({ language, t: translator(language), setLanguage: choose }), [language, choose, arrived])
  return <LanguageContext.Provider value={value}><edition.Console api={api} Shell={Shell} onSessionLost={watchSession} /></LanguageContext.Provider>
}
