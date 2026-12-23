/**
 * Help: the docs page of the page in view, the API reference, Support, the key map with its switch, and the version
 * where the edition names one. `HelpSheet` is the sidebar's entry with its popover (key `?`); `HelpContent` is the
 * same content for the phone menu.
 */
import { edition } from "#edition"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"

import { useI18n, useStrings, type MessageKey } from "../i18n.ts"
import { placePath, routeEntry, type ROUTES, type RoutePath } from "../routes.ts"
import { docsUrl } from "../ui.tsx"
import { RadioGroup } from "../x/RadioGroup.tsx"
import { focusedNow, giveBack } from "./focus.ts"
import { GO_KEYS, GO_PLACES, KEY_ORDER, keyHeard, useKeys } from "./keys.ts"
import { modalOpen } from "./modal-store.ts"
import { isApplePlatform, NavIcon, usePopover, type NavMode } from "./sidebar.ts"
import { useStored } from "./store.ts"
import { FRAME_STRINGS, type FrameKey } from "./strings.ts"

type Listed = readonly (typeof ROUTES)[number][]

/** One row of the key map: the keys as they are printed, what they do, and whether the Help switch turns them off. */
export type KeyRow = { readonly keys: readonly string[]; readonly text: string; readonly printable: boolean }

type Strings = (key: FrameKey, values?: Readonly<Record<string, string | number>>) => string

/** The label of a page as the sidebar writes it. */
function pageLabel(path: RoutePath, t: (key: MessageKey) => string): string {
  return t(edition.navLabels?.[path] ?? routeEntry(path).label)
}

/**
 * The key map, from anywhere to the record in hand. The `G` rows name the pages this session lists, by the name the
 * sidebar gives them; a page it does not list has no row. `heard` says whether the page in view has a key of its own
 * (`/`, `c`, `u`): a key that would do nothing there has no row either.
 */
export function keyRows(s: Strings, t: (key: MessageKey) => string, routes: Listed, apple: boolean, heard: (key: string) => boolean = () => true): readonly KeyRow[] {
  const mod = apple ? "⌘" : "Ctrl"
  const listed = (path: string): RoutePath | undefined => routes.find((item) => item.path === path)?.path
  const go = [
    ...Object.entries(GO_KEYS).map(([key, path]) => ({ key, path: listed(path) })),
    ...Object.entries(GO_PLACES).map(([key, place]) => ({ key, path: listed(placePath(place)) })),
  ].flatMap(({ key, path }) => (path === undefined ? [] : [{ keys: ["G", s("help.keys.then"), key.toUpperCase()], text: s("help.keys.go", { page: pageLabel(path, t) }), printable: true }]))
  return [
    { keys: [`${mod} K`], text: s("help.keys.palette"), printable: false },
    ...(heard("/") ? [{ keys: ["/"], text: s("help.keys.filter"), printable: true }] : []),
    { keys: ["J", "K", "↑", "↓"], text: s("help.keys.move"), printable: false },
    { keys: ["Enter"], text: s("help.keys.open"), printable: false },
    { keys: ["X"], text: s("help.keys.select"), printable: true },
    { keys: ["⇧ J", "⇧ K"], text: s("help.keys.extend"), printable: true },
    { keys: ["Esc"], text: s("help.keys.escape"), printable: false },
    { keys: ["←", "→", "1–4"], text: s("help.keys.tabs"), printable: false },
    { keys: ["S"], text: s("help.keys.space"), printable: true },
    ...go,
    ...(heard("c") ? [{ keys: ["C"], text: s("help.keys.primary"), printable: true }] : []),
    ...(heard("u") ? [{ keys: ["U"], text: s("help.keys.upload"), printable: true }] : []),
    { keys: ["Y", "N", "E"], text: s("help.keys.review"), printable: true },
    { keys: ["Del"], text: s("help.keys.delete"), printable: false },
    { keys: [`${mod} Z`], text: s("help.keys.undo"), printable: false },
    { keys: [`${mod} Enter`], text: s("help.keys.submit"), printable: false },
    { keys: ["?"], text: s("help.keys.help"), printable: true },
  ]
}

function OutRow({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  const { t } = useI18n()
  return (
    <a className="x-pop-row" href={href} target="_blank" rel="noopener noreferrer">
      <span className="x-pop-row-text">{children}</span>
      <NavIcon name="out" size={12} />
      <span className="visually-hidden">{t("site.newTab")}</span>
    </a>
  )
}

/** What Help holds, for the popover and for the phone menu. */
export function HelpContent({ route, routes }: { readonly route: RoutePath | undefined; readonly routes: Listed }) {
  const { t, language } = useI18n()
  const s = useStrings(FRAME_STRINGS)
  const [on, setOn] = useStored<boolean>("keys", true)
  const apple = typeof navigator === "undefined" ? false : isApplePlatform(navigator.platform, navigator.userAgent)
  const entry = route === undefined ? undefined : routeEntry(route)
  // Read while Help is drawn: opening it draws it again, with the keys of the page in view.
  const rows = keyRows(s, t, routes, apple, keyHeard)
  const title = useId()
  return (
    <>
      <OutRow href={docsUrl(language, entry?.docs ?? "")}>{entry?.docs === undefined || route === undefined ? s("help.docs") : s("help.docsOf", { page: pageLabel(route, t) })}</OutRow>
      <OutRow href={docsUrl(language, "/api")}>{s("help.api")}</OutRow>
      <OutRow href={docsUrl(language, "/contact")}>{s("help.support")}</OutRow>
      <section className="x-help-keys" aria-labelledby={title}>
        <div className="x-pop-head">
          <h3 className="x-pop-label" id={title}>{s("help.keys")}</h3>
          <RadioGroup
            labelledBy={title} className="x-choice" value={on ? "on" : "off"} onChange={(value) => { setOn(value === "on") }}
            options={[{ id: "on", label: s("help.on"), testId: "keys-on" }, { id: "off", label: s("help.off"), testId: "keys-off" }]}
          />
        </div>
        <dl className="x-keymap">
          {rows.map((row) => (
            <div key={row.keys.join(" ")} className="x-keymap-row" data-off={!on && row.printable ? "true" : undefined}>
              <dt>{row.keys.map((key, index) => (key === s("help.keys.then") ? <span key={index} className="x-keymap-then">{key}</span> : <kbd key={index} className="x-key">{key}</kbd>))}</dt>
              <dd>{row.text}</dd>
            </div>
          ))}
        </dl>
      </section>
      {edition.VersionNote !== undefined && <div className="x-help-version"><edition.VersionNote /></div>}
    </>
  )
}

/**
 * The sidebar's Help entry. The popover is always in the document (hidden while closed), so the version it names is
 * read once and what a test or a search of the page finds does not depend on it being open.
 */
export function HelpSheet({ route, routes, mode }: { readonly route: RoutePath | undefined; readonly routes: Listed; readonly mode: NavMode }) {
  const s = useStrings(FRAME_STRINGS)
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  // Who had the focus when `?` opened Help; `undefined` when the button did.
  const from = useRef<HTMLElement | null | undefined>(undefined)
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) giveBack(from.current === undefined ? button.current : from.current)
    from.current = undefined
  }
  const root = usePopover<HTMLDivElement>(open, close)
  useEffect(() => { if (open) panel.current?.querySelector<HTMLElement>("a[href], button")?.focus() }, [open])
  useEffect(() => { setOpen(false) }, [route, mode])
  // Under a modal layer the sidebar is inert: Help opened there could not be read or closed.
  useKeys("page", { "?": () => {
    if (modalOpen()) return false
    if (open) { close(true); return undefined }
    from.current = focusedNow()
    setOpen(true)
    return undefined
  } }, KEY_ORDER.frame)
  return (
    <div ref={root} className="x-help">
      <button
        ref={button} type="button" className="x-nav-link" data-short={s("short.help")} aria-haspopup="dialog" aria-expanded={open} aria-controls={id}
        aria-label={mode === "rail" ? s("help.title") : undefined} aria-keyshortcuts="?"
        onClick={() => { from.current = undefined; setOpen((now) => !now) }}
      >
        <NavIcon name="help" />
        <span className="x-nav-text">{s("help.title")}</span>
        <span className="x-nav-slot" aria-hidden="true"><kbd className="x-nav-key">?</kbd></span>
      </button>
      <div ref={panel} id={id} className="x-pop x-help-pop" role="dialog" aria-label={s("help.title")} hidden={!open} data-testid="help">
        <HelpContent route={route} routes={routes} />
      </div>
    </div>
  )
}
