import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

import { edition } from "#edition"
import { isAwaitingApproval, managesTeam } from "./api.ts"
import type { ShellProps } from "./edition/types.ts"
import { initialLanguage, LanguageContext, rememberLanguage, translator, useI18n, type Language } from "./i18n.ts"
import { navigateTo, revealCurrent, watchHistory } from "./nav.ts"
import { routeOf, routeShown, ROUTES, WIDE, type RoutePath } from "./routes.ts"
import { prefetchFeatures, prefetchMcpSignIn, useFeatures } from "./features.ts"
import { useOpenReviewsLoader } from "./review-count.ts"
import { bindSpaceStore, loadSpaces, spaceStoreOwner } from "./space-store.ts"
import { DataView } from "./pages/DataView.tsx"
import { Keys } from "./pages/Keys.tsx"
import { Knowledge } from "./pages/Knowledge.tsx"
import { Logs } from "./pages/Logs.tsx"
import { Reviews } from "./pages/Reviews.tsx"
import { Overview } from "./pages/Overview.tsx"
import { Context } from "./pages/Context.tsx"
import { Quickstart } from "./pages/Quickstart.tsx"
import { ChainHost } from "./pages/SourceChain.tsx"
import { Spaces } from "./pages/Spaces.tsx"
import { Tasks } from "./pages/Tasks.tsx"
import { Usage } from "./pages/Usage.tsx"
import { Topbar } from "./ui.tsx"
import { CommandPalette } from "./shell/CommandPalette.tsx"
import { NAV_TOGGLE_ID, Sidebar, SIDEBAR_ID, useNavShell } from "./shell/Sidebar.tsx"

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

function currentRoute(): RoutePath {
  return routeOf(location.pathname)
}

function useRoute(): readonly [RoutePath, (path: RoutePath) => void] {
  const [route, setRoute] = useState<RoutePath>(currentRoute)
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

function Shell({ session, onSignOut, onSession, onClosed }: ShellProps) {
  const { t, language } = useI18n()
  const [current, go] = useRoute()
  // One list of Spaces for every page, read as soon as the shell is drawn.
  // The first sign-in binds before any page reads the store; a later account change binds after the render.
  const account = `${session.tenant_id}:${session.principal_id}`
  if (spaceStoreOwner() === "") bindSpaceStore(account)
  useLayoutEffect(() => { bindSpaceStore(account) }, [account])
  useEffect(() => { loadSpaces(api).catch(() => undefined) }, [account])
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
  const route = visible(current) || (edition.hasRoute(current) && (waiting || (pageFilter(current, "open") && routeShown(current, features)))) ? current : "/"
  const nav = useRef<HTMLElement>(null)
  // 页面里的链接（请求日志里的“在测试台中打开”）带查询串，走这一条：地址栏换掉，再让路由按 popstate 同步。
  const navigate = useCallback((path: string) => {
    if (navigateTo(path)) scrollTo(0, 0)
  }, [])
  // 窄屏上导航只露出前几项：进来时、换页后，把当前页那一项滑到看得见的地方。
  useLayoutEffect(() => { if (nav.current !== null) revealCurrent(nav.current) }, [route, language])
  // 侧栏：手机上是一行，iPad 竖放是抽屉，更宽时是左边一栏、可以收起（`shell/sidebar.ts`）。
  const shell = useNavShell(route)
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
        <main className={WIDE.has(route) ? "content content-wide" : "content"} id="main" tabIndex={-1} inert={shell.mode === "drawer" && shell.open}>
          {/* 换页时整块淡入一次；key 让它跟着路由重新进场。来源链抽屉在页里打开，换页时关上。 */}
          <ChainHost api={api} resetKey={route}>
          <div className="page" key={route}>
            {isAwaitingApproval(session) && <p className="note note-warning" role="status">{t("approval.pending")}</p>}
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
            {route === "/tasks" && routeShown(route, features) && <Tasks api={api} />}
            <edition.Page api={api} route={route} session={session} features={features} navigate={navigate} onSignOut={onSignOut} onSession={onSession} onClosed={onClosed} />
          </div>
          </ChainHost>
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

export function App() {
  const [language, setLanguage] = useState<Language>(initialLanguage)
  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en"
    document.title = `${translator(language)("brand.product")} ${translator(language)("brand.console")}`
  }, [language])
  const value = useMemo(() => ({
    language,
    t: translator(language),
    toggle: () => {
      const next = language === "zh" ? "en" : "zh"
      rememberLanguage(next)
      setLanguage(next)
    },
  }), [language])
  return <LanguageContext.Provider value={value}><edition.Console api={api} Shell={Shell} onSessionLost={watchSession} /></LanguageContext.Provider>
}
