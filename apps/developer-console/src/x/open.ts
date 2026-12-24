/**
 * The address model. Everything a person set is in the address: the Space, the filters, the view, the open record and
 * its tab. Pages read it with `useAddress` and write it with `set`; a link to a record is `hrefOf`.
 */
import { useCallback, useLayoutEffect, useMemo, useSyncExternalStore } from "react"

import type { Api, Space } from "../api.ts"
import { announceNavigation, navigateTo } from "../nav.ts"
import { placeHref, queryText, redirectOf, SPACE_ROUTES } from "../routes.ts"
import { pushRecent } from "../shell/store.ts"
import { currentSpaceOf, setCurrentSpace, spaceState, useSpaces } from "../space-store.ts"
import { mayLeave } from "../unsaved.ts"

export const OPEN_KINDS = ["file", "fact", "table", "memory", "agent", "key", "request", "space", "person", "profile"] as const
export type OpenKind = (typeof OPEN_KINDS)[number]

/**
 * The parameters that belong to the open record. They travel together: opening, stepping to or closing a record sets
 * or removes every one of them, so nothing of one record stays in the address for the next.
 */
export const RECORD_PARAMS = ["open", "tab", "at", "from", "version", "diff", "do"] as const
export type RecordParam = (typeof RECORD_PARAMS)[number]

/**
 * The parameters of the panels that stand in the inspector's place on Agents: `connect=<1 | code | client>` (connect
 * an agent), `new=key` (create an API key) and `replace=<key id>` (the key the new one replaces). The place holds one
 * thing: opening, stepping to or closing a record removes them, and no filter or verb carries them on.
 */
export const PANEL_PARAMS = ["connect", "new", "replace"] as const
export type PanelParam = (typeof PANEL_PARAMS)[number]

/**
 * `open=<kind>:<id>` and what goes with it: `tab=<name>`, `at=<evidence or memory id>` (a place inside an open file),
 * `from=<kind>:<id>` (the record this one was opened from: the crumb and the list Previous / Next step through),
 * `version=<id>` and `diff=<id>` (a file's Content tab), `do=<verb id>` (the form of a verb that needs input).
 * The id `new` is the form for a new record (`open=memory:new`).
 */
export type OpenRef = {
  readonly kind: OpenKind
  readonly id: string
  readonly tab?: string
  readonly at?: string
  readonly from?: string
  readonly version?: string
  readonly diff?: string
  readonly do?: string
}

/** The id of a record that does not exist yet: `open=memory:new` is the Add memory form. */
export const NEW_ID = "new"

/** The kinds that are a view, not a record: `open=profile` has no id. */
const NO_ID: ReadonlySet<OpenKind> = new Set(["profile"])

/** `<kind>:<id>` as `open=` and `from=` write a record, or `undefined` for a value that names none. */
export function readRecord(value: string | null | undefined): { readonly kind: OpenKind; readonly id: string } | undefined {
  if (value === null || value === undefined || value === "") return undefined
  const colon = value.indexOf(":")
  const kind = OPEN_KINDS.find((candidate) => candidate === (colon < 0 ? value : value.slice(0, colon)))
  const id = colon < 0 ? "" : value.slice(colon + 1)
  return kind === undefined || (id === "") !== NO_ID.has(kind) ? undefined : { kind, id }
}

/** The record the address opens, or `undefined` for none or a value that names no record. */
export function readOpen(search: URLSearchParams): OpenRef | undefined {
  const record = readRecord(search.get("open"))
  if (record === undefined) return undefined
  const rest: { -readonly [K in Exclude<RecordParam, "open">]?: string } = {}
  for (const name of RECORD_PARAMS) {
    const value = name === "open" ? null : search.get(name)
    if (name !== "open" && value !== null && value !== "") rest[name] = value
  }
  return { ...record, ...rest }
}

/** The parameters of an open record: all of `RECORD_PARAMS`, those the record does not carry removed, and no panel. */
function openPatch(ref: OpenRef | undefined): Readonly<Record<RecordParam | PanelParam, string | undefined>> {
  return {
    open: ref === undefined ? undefined : NO_ID.has(ref.kind) ? ref.kind : `${ref.kind}:${ref.id}`,
    tab: ref?.tab, at: ref?.at, from: ref?.from, version: ref?.version, diff: ref?.diff, do: ref?.do,
    connect: undefined, new: undefined, replace: undefined,
  }
}

function patched(search: URLSearchParams, patch: Readonly<Record<string, string | undefined>>): URLSearchParams {
  const next = new URLSearchParams(search)
  for (const [name, value] of Object.entries(patch)) {
    if (value === undefined || value === "") next.delete(name)
    else next.set(name, value)
  }
  return next
}

/**
 * The address of a record on a page: `/files?space=s1&open=file:ent_1&tab=learned`. `keep` holds the parameters that
 * stay (the Space, the filters of the list the record is opened from); an `open` in it is replaced.
 */
export function hrefOf(route: string, ref: OpenRef, keep?: URLSearchParams): string {
  return `${route}${queryText(patched(keep ?? new URLSearchParams(), openPatch(ref)))}`
}

/** The page a record of each kind is opened on (the palette, Continue, a link from another page). */
export const KIND_ROUTES: Readonly<Record<OpenKind, string>> = {
  file: "/files", memory: "/memory", profile: "/memory", fact: "/knowledge", table: "/knowledge",
  agent: placeHref("agents"), key: placeHref("agents"), request: placeHref("activity"),
  space: placeHref("settings.spaces"), person: placeHref("settings.team"),
}

/** Records of the account, not of a Space: on their pages `space=` is a filter of the list, so a link to one names none. */
const ACCOUNT_KINDS: ReadonlySet<OpenKind> = new Set(["agent", "key", "request"])

/** The address of a record on its own page, in a Space. */
export function recordHref(ref: OpenRef, spaceId: string | undefined): string {
  const keep = new URLSearchParams(spaceId === undefined || ACCOUNT_KINDS.has(ref.kind) ? {} : { space: spaceId })
  return hrefOf(KIND_ROUTES[ref.kind], ref, keep)
}

/**
 * A verb's address with the filters of the list it was started from: a form opened on the page in view (`do=correct`)
 * keeps the status, the text and the view, so the list beside it is still the one the person was working through.
 * An address on another page, or in another Space, is returned as it is.
 */
export function withFilters(href: string, current: { readonly pathname: string; readonly search: string }): string {
  const at = href.indexOf("#")
  const [address, hash] = at < 0 ? [href, ""] : [href.slice(0, at), href.slice(at)]
  const mark = address.indexOf("?")
  const route = mark < 0 ? address : address.slice(0, mark)
  if (route !== current.pathname) return href
  const next = new URLSearchParams(mark < 0 ? "" : address.slice(mark + 1))
  const now = new URLSearchParams(current.search)
  if (next.get("space") !== now.get("space")) return href
  const record: readonly string[] = [...RECORD_PARAMS, ...PANEL_PARAMS]
  for (const [name, value] of now) if (!record.includes(name) && !next.has(name)) next.append(name, value)
  return `${route}${queryText(next)}${hash}`
}

/** The address of a page in a Space. On an account page choosing a Space opens that Space's Home. */
export function spaceHref(route: string | undefined, spaceId: string): string {
  const page = route !== undefined && SPACE_ROUTES.has(route) ? route : "/"
  return `${page}${queryText(new URLSearchParams({ space: spaceId }))}`
}

function subscribe(listener: () => void): () => void {
  addEventListener("popstate", listener)
  return () => { removeEventListener("popstate", listener) }
}
const searchNow = (): string => location.search
const noSearch = (): string => ""

/** Writes the address in place (no history entry) and tells the console. */
export function replaceAddress(href: string): void {
  history.replaceState(history.state, "", href)
  announceNavigation()
}

/**
 * The parameters a move away from the open record, its form or the Space would lose work on (`useMayLeave`). `do` is
 * the form of a verb (Correct, Rename): closing it with typed text asks like leaving the record does. So does leaving a
 * panel with a form in it or with a key on screen that is shown once.
 */
const GUARDED: readonly string[] = ["open", "space", "do", ...PANEL_PARAMS]

/**
 * Changes parameters of the current address. `undefined` or `""` removes one. A change pushes a history entry;
 * `replace` rewrites the current one (Previous / Next, a filter being typed). A change of the open record or the Space
 * first asks the unsaved-work guard (`mayLeave`); when the person keeps editing, nothing changes.
 */
export function setAddress(patch: Readonly<Record<string, string | undefined>>, opt: { readonly replace?: boolean } = {}): void {
  const now = new URLSearchParams(location.search)
  const next = patched(now, patch)
  if (next.toString() === now.toString()) return
  const apply = () => {
    const href = `${location.pathname}${queryText(next)}${location.hash}`
    if (opt.replace === true) replaceAddress(href)
    else navigateTo(href)
  }
  if (GUARDED.some((name) => next.get(name) !== now.get(name)) && !mayLeave(apply)) return
  apply()
}

/**
 * Follows a link of the console: the same guard as `setAddress` when the link stays on this page, and an opened
 * record is remembered under Continue. For the `onClick` of a real `<a href>`; a click with a modifier key is the
 * browser's.
 */
export function followLink(href: string): void {
  const url = new URL(href, location.href)
  const now = new URLSearchParams(location.search)
  const leaves = url.pathname !== location.pathname
  const apply = () => {
    if (!navigateTo(`${url.pathname}${url.search}${url.hash}`)) return
    const opened = readOpen(url.searchParams)
    if (opened !== undefined) pushRecent(opened, url.searchParams.get("space") ?? undefined)
    if (leaves) scrollTo(0, 0)
  }
  const guarded = leaves || GUARDED.some((name) => url.searchParams.get(name) !== now.get(name))
  if (guarded && !mayLeave(apply)) return
  apply()
}

/** `onClick` for a console link: follows it without a reload unless a modifier key asks for a new tab. */
export function onLinkClick(event: { readonly metaKey: boolean; readonly ctrlKey: boolean; readonly shiftKey: boolean; readonly altKey: boolean; readonly currentTarget: { getAttribute(name: string): string | null }; preventDefault(): void }): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const href = event.currentTarget.getAttribute("href")
  if (href === null) return
  event.preventDefault()
  followLink(href)
}

/**
 * The record's Space decides: a record read under another Space's address (an old link, a link without a Space)
 * moves the address to its own Space, in place. So a verb never pairs one Space's id with a path of another, and the
 * list beside the record is the one it belongs to. True when the address was moved.
 */
export function adoptRecordSpace(spaceId: string | undefined): boolean {
  if (spaceId === undefined || spaceId === "") return false
  const now = new URLSearchParams(location.search)
  if (now.get("space") === spaceId) return false
  now.set("space", spaceId)
  replaceAddress(`${location.pathname}${queryText(now)}${location.hash}`)
  return true
}

/** The parameters of the address, read again on every move, and `set` to change them (`setAddress`). */
export function useAddress(): { readonly params: URLSearchParams; readonly set: (patch: Readonly<Record<string, string | undefined>>, opt?: { readonly replace?: boolean }) => void } {
  const search = useSyncExternalStore(subscribe, searchNow, noSearch)
  const params = useMemo(() => new URLSearchParams(search), [search])
  return { params, set: setAddress }
}

/**
 * The open record of the address and the three ways to change it. `open` pushes a history entry and remembers the
 * record under Continue (`console.recent`); `step` (Previous / Next) and a tab change replace the entry. Each writes
 * every record parameter (`RECORD_PARAMS`): what the given record does not carry is removed.
 */
export function useOpen(): {
  readonly ref: OpenRef | undefined
  readonly open: (ref: OpenRef) => void
  readonly step: (ref: OpenRef) => void
  readonly close: () => void
} {
  const { params, set } = useAddress()
  const ref = useMemo(() => readOpen(params), [params])
  const open = useCallback((next: OpenRef) => {
    set(openPatch(next))
    const now = new URLSearchParams(location.search)
    if (readOpen(now)?.id === next.id) pushRecent(next, now.get("space") ?? undefined)
  }, [set])
  const step = useCallback((next: OpenRef) => { set(openPatch(next), { replace: true }) }, [set])
  const close = useCallback(() => { set(openPatch(undefined)) }, [set])
  return { ref, open, step, close }
}

/**
 * Rewrites an old address to its new one in place (`redirectOf`). Run before the first render; the returned listener
 * set does the same on every later move, before the router hears of it. Returns the stop function.
 */
export function watchRedirects(): () => void {
  const apply = () => {
    const next = redirectOf(new URL(location.href))
    if (next !== undefined) history.replaceState(history.state, "", next)
  }
  apply()
  window.addEventListener("popstate", apply, true)
  return () => { window.removeEventListener("popstate", apply, true) }
}

/** The Space the address names, when the page shows one Space. */
export function spaceParam(route: string | undefined, search: URLSearchParams): string | undefined {
  if (route === undefined || !SPACE_ROUTES.has(route)) return undefined
  const value = search.get("space")
  return value === null || value === "" ? undefined : value
}

/**
 * Before the first render: the Space the address names becomes the current one, so the first read is of that Space.
 * Call once the Space store is bound to the account.
 */
export function adoptSpaceParam(route: string | undefined): void {
  const asked = spaceParam(route, new URLSearchParams(location.search))
  if (asked !== undefined && asked !== spaceState().currentId) setCurrentSpace(asked)
}

/**
 * The Space in view, kept the same in the address and in the Space store. On a Space page `?space=<id>` wins when it
 * changes (a link, Back); a missing or unknown one is written from the store with `replaceState`; a Space chosen
 * through the store (the picker of a page of today) is written to the address.
 */
export function useCurrentSpace(api: Pick<Api, "listSpaces">, route: string | undefined): Space | undefined {
  const { params } = useAddress()
  const store = useSpaces(api)
  const asked = spaceParam(route, params)
  const known = asked !== undefined && (store.spaces === undefined || store.spaces.some((space) => space.id === asked))
  useLayoutEffect(() => {
    if (asked !== undefined && known && asked !== spaceState().currentId) setCurrentSpace(asked)
  // Only a change of the address is adopted (`asked` alone); a change of the store goes the other way, below.
  }, [asked])
  const currentId = store.current?.id
  const onSpacePage = route !== undefined && SPACE_ROUTES.has(route)
  useLayoutEffect(() => {
    // Read from the store, not from this render: the effect above may just have adopted the address.
    const state = spaceState()
    const id = currentSpaceOf(state.spaces, state.currentId)?.id
    if (!onSpacePage || id === undefined) return
    const now = new URLSearchParams(location.search)
    if (now.get("space") === id) return
    now.set("space", id)
    replaceAddress(`${location.pathname}${queryText(now)}${location.hash}`)
  }, [onSpacePage, currentId, route])
  if (asked !== undefined && known) return store.spaces?.find((space) => space.id === asked) ?? store.current
  return store.current
}
