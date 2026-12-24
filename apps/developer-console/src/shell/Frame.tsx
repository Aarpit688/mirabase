/**
 * The frame around every page: what stands outside `<main>` and the element the page is drawn in. `App.tsx` mounts it
 * and gives it the routes, the session and the page; it owns no data of a page.
 *
 * One frame row: the page bar is the top bar. The frame draws the bar's element (the first child of `<main>`, so the
 * title is inside the landmark) and hands it to the page through
 * `PageBarHost`, so `PageBar` (and the `PageHeader` of the pages of today) put the title, the count and the actions
 * there. Left of it stands the sidebar (224 px from 1440, a 56 px rail from 768); a phone has a top row and a bottom
 * bar instead (`PhoneBars.tsx`). The layout element says which with `data-nav="wide|rail|phone"`.
 *
 * While a modal layer is open (a record's sheet below 1280 px) the sidebar and the bar are inert; notices and the
 * upload dock stay reachable. The frame also keeps the keyboard focus from being lost (`focus.ts`), reads the counts
 * again once held decisions were sent, and tells the upload dock which Space is in view.
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { managesTeam, readAllKeys, type Api, type Session, type Space } from "../api.ts"
import { chooseTheme, onColorSchemeChange, readThemeChoice, systemThemeNow } from "../color-scheme.ts"
import { useI18n, useStrings } from "../i18n.ts"
import { placeHref, placePath, WIDE, type Place, type ROUTES, type RoutePath } from "../routes.ts"
import { exactly } from "../tally.ts"
import { followLink } from "../x/open.ts"
import { PageBarHost } from "../x/PageBar.tsx"
import { enterList, keepFocus } from "./focus.ts"
import { heldNow, onSettled, undoHeld } from "./held.ts"
import { GO_KEYS, GO_PLACES, KEY_ORDER, useKeys, type KeyMap } from "./keys.ts"
import { useModalOpen } from "./modal-store.ts"
import { needCount, refreshNeeds, useNeeds } from "./needs-store.ts"
import { Notices, notify, undoNotice } from "./notices.tsx"
import { PhoneBars } from "./PhoneBars.tsx"
import { printLight } from "./print.ts"
import { expiringKeys } from "./sidebar.ts"
import { pageHref, Sidebar, SidebarContext, useNavShell, type NavCount, type SidebarData } from "./Sidebar.tsx"
import { SpaceSwitcher } from "./SpaceSwitcher.tsx"
import { useStored } from "./store.ts"
import { FRAME_STRINGS } from "./strings.ts"
import { useUploadQueue, viewUploads } from "./upload-store.ts"

// The dock and the upload code are read with the first file (or when the dock is asked for).
const UploadDock = lazy(() => import("../pages/files/UploadDock.tsx").then((module) => ({ default: module.UploadDock })))

// The palette draws nothing until it is opened, so the first screen does not carry it: it is read when the browser has
// nothing else to do, or at once by the first ⌘K.
type Palette = typeof import("./CommandPalette.tsx").CommandPalette
let palette: Palette | undefined
const readPalette = async (): Promise<Palette> => (palette ??= (await import("./CommandPalette.tsx")).CommandPalette)

/** The palette's component once it is read; `opened` asks for it now. A read that fails says so and closes. */
function usePalette(opened: boolean, failed: () => void): Palette | undefined {
  const [found, setFound] = useState<Palette | undefined>(() => palette)
  const give = useRef(failed)
  give.current = failed
  useEffect(() => {
    if (found !== undefined) return
    let live = true
    const read = () => {
      readPalette().then((component) => { if (live) setFound(() => component) }, () => { if (live && opened) give.current() })
    }
    if (opened) { read(); return () => { live = false } }
    const idle = typeof requestIdleCallback === "function" ? requestIdleCallback(read, { timeout: 5000 }) : undefined
    const timer = idle === undefined ? setTimeout(read, 1500) : undefined
    return () => {
      live = false
      if (idle !== undefined) cancelIdleCallback(idle)
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [found, opened])
  return found
}

export type FrameProps = {
  /** The API client: the Space switcher, the counts, the palette's reads and the upload dock use it. */
  readonly api: Api
  /** The optional features of the deployment; `undefined` until read. */
  readonly features: ReadonlySet<string> | undefined
  /** The pages this session sees, in sidebar order. */
  readonly routes: readonly (typeof ROUTES)[number][]
  /** The page shown; `undefined` for an address that opens none (the blocked page is drawn, the sidebar marks nothing). */
  readonly route: RoutePath | undefined
  /** Changes with the page and with the Space of a Space page: the phone menu closes. */
  readonly pageKey: string
  /** Opens a page, asking about unsaved work first (`followLink`). */
  readonly go: (path: RoutePath) => void
  readonly session: Session
  /** The Space in view; `undefined` while the Spaces are read or when the account has none. */
  readonly space: Space | undefined
  readonly onSignOut: () => void
  /** The page, drawn inside `<main id="main">`. */
  readonly children: ReactNode
}

const NO_IDS: readonly string[] = []

/**
 * How many credentials expire within seven days, for those who manage the team and have the page. Read when the
 * frame is drawn and again when the keys page is entered or left (a key may have been replaced there). `undefined`
 * until read, for everyone else, and when the read fails: no count is drawn.
 */
function useExpiringKeys(api: Api, session: Session, listed: boolean, onPage: boolean): number | undefined {
  const [count, setCount] = useState<number | undefined>(undefined)
  const manages = managesTeam(session)
  useEffect(() => {
    if (!manages || !listed) { setCount(undefined); return }
    let live = true
    readAllKeys(api).then((keys) => { if (live) setCount(expiringKeys(keys)) }, () => undefined)
    return () => { live = false }
  }, [api, manages, listed, onPage])
  return count
}

export function Frame({ api, features, routes, route, pageKey, session, space, onSignOut, children }: FrameProps) {
  const { t } = useI18n()
  const s = useStrings(FRAME_STRINGS)
  const nav = useNavShell()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const closePalette = useCallback(() => { setPaletteOpen(false) }, [])
  const CommandPalette = usePalette(paletteOpen, () => { closePalette(); notify({ tone: "bad", text: s("frame.search.failed") }) })
  const openPalette = useCallback(() => { setPaletteOpen(true) }, [])
  const shell = useMemo(() => ({ ...nav, search: openPalette }), [nav.mode, nav.apple, openPalette])
  const modal = useModalOpen()
  const uploads = useUploadQueue()
  // The bar's element, from a ref callback: `null` until drawn, then the page's `PageBar` portals into it.
  const [bar, setBar] = useState<HTMLElement | null>(null)

  useEffect(() => keepFocus(), [])
  useEffect(() => printLight(), [])
  // Every decision made is sent by now, or was refused: the counts beside the pages follow.
  useEffect(() => onSettled(() => { refreshNeeds() }), [])
  const spaceId = space?.id
  useLayoutEffect(() => { viewUploads(spaceId) }, [spaceId])

  // What needs a person in the Space in view: one read for every Space (`needs-store.ts`), minus the failed files
  // this person set aside on Home.
  const needs = useNeeds(api)
  const [ignored] = useStored<readonly string[]>(`ignored.${space?.id ?? ""}`, NO_IDS)
  const keysPath = placePath("agents.keys")
  const expiring = useExpiringKeys(api, session, routes.some((item) => item.path === keysPath), route === keysPath)
  const data = useMemo<SidebarData>(() => {
    const counts: Record<string, NavCount> = {}
    if (needs !== undefined && space !== undefined) {
      const count = needCount(needs, space.id, ignored)
      counts["/files"] = { tally: count.failed, tone: "bad", label: "frame.count.failed" }
      counts["/memory"] = { tally: count.review, tone: "info", label: "frame.count.review" }
    }
    if (expiring !== undefined) counts[keysPath] = { tally: exactly(expiring), tone: "bad", label: "frame.count.expiring" }
    return { space, counts }
  }, [needs, space, ignored, expiring, keysPath])

  // `System`: the theme follows the system setting while that is the stored choice.
  useEffect(() => onColorSchemeChange(() => {
    if (readThemeChoice() === "system" && document.documentElement.dataset["theme"] !== systemThemeNow()) chooseTheme("system")
  }), [])

  // The frame's keys, asked after the page's and the inspector's (`KEY_ORDER.frame`). `?` and `S` are registered by
  // Help and the Space switcher, which hold what they open.
  const listed = (path: string): boolean => routes.some((item) => item.path === path)
  const keys: Record<string, KeyMap[string]> = {
    "mod+k": () => { setPaletteOpen((open) => !open) },
    // The notice in view first, then the decision still held. Nothing to undo: the key is the browser's.
    "mod+z": () => (undoNotice() || undoHeld(heldNow()?.id ?? "") ? undefined : false),
    // The list's own keys work inside it; from anywhere else these two go there.
    j: () => (enterList() ? undefined : false),
    k: () => (enterList() ? undefined : false),
  }
  for (const [key, path] of Object.entries(GO_KEYS)) keys[`g ${key}`] = () => { if (!listed(path)) return false; followLink(pageHref(path, space)); return undefined }
  for (const [key, place] of Object.entries(GO_PLACES) as [string, Place][]) {
    keys[`g ${key}`] = () => { if (!listed(placePath(place))) return false; followLink(placeHref(place)); return undefined }
  }
  useKeys("page", keys, KEY_ORDER.frame)

  const manage = listed(placePath("settings.spaces")) ? placeHref("settings.spaces") : undefined
  const switcher = <SpaceSwitcher api={api} session={session} space={space} route={route} mode={nav.mode} manage={manage} />
  return (
    <SidebarContext.Provider value={data}>
      <PageBarHost.Provider value={bar}>
        <div className="x-app" data-nav={nav.mode}>
          <a href="#main" className="skip">{t("nav.skip")}</a>
          {nav.mode === "phone"
            ? <PhoneBars shell={shell} routes={routes} route={route} pageKey={pageKey} session={session} onSignOut={onSignOut} switcher={switcher} />
            : <Sidebar shell={shell} routes={routes} route={route} session={session} onSignOut={onSignOut} switcher={switcher} />}
          {/* The bar is the head of main: the page's `h1` is inside the landmark the skip link goes to. The pages of
              today that are text (a form, a table of settings) keep their measure; lists take the width. */}
          <main className="x-main" id="main" tabIndex={-1} data-measure={route !== undefined && WIDE.has(route) ? undefined : "text"}>
            <header ref={setBar} className="x-pagebar x-frame-bar" inert={modal} />
            {children}
          </main>
          <Notices />
          {(uploads.items.length > 0 || uploads.asking !== undefined) && <Suspense fallback={null}><UploadDock api={api} /></Suspense>}
          {CommandPalette !== undefined && <CommandPalette open={paletteOpen} onClose={closePalette} api={api} session={session} space={space} features={features} routes={routes} current={route} />}
        </div>
      </PageBarHost.Provider>
    </SidebarContext.Provider>
  )
}
