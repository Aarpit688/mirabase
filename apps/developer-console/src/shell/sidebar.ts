/**
 * How the console's frame sits at each width, and the small pure parts of it. Kept apart from the components so a
 * node test can read it:
 *
 * - `phone` (< 768 px): a top row (Space, Search, Menu) and a bottom bar with the five Space pages.
 * - `rail`  (768 to 1439 px): a 56 px rail, an icon over a short label.
 * - `wide`  (>= 1440 px): the 224 px sidebar.
 *
 * The widths match `shell/frame.css`; both read the window, so they switch together.
 */
import { createElement, useEffect, useRef, type ReactElement, type RefObject } from "react"

import type { ApiKey, Space } from "../api.ts"
import { addTallies, type Tally } from "../tally.ts"
import { isComposing } from "../x/composing.ts"
import { needCount, type Needs } from "./needs-store.ts"

export type NavMode = "wide" | "rail" | "phone"

export const RAIL_MIN_WIDTH = 768
export const WIDE_MIN_WIDTH = 1440

export function navModeFor(width: number): NavMode {
  if (width >= WIDE_MIN_WIDTH) return "wide"
  return width >= RAIL_MIN_WIDTH ? "rail" : "phone"
}

/** A mode read from outside (a test, an older caller): anything that is not a mode of today is the wide sidebar. */
export function navModeOf(value: unknown): NavMode {
  return value === "rail" || value === "phone" ? value : "wide"
}

/** A field the person is typing in: a shortcut there is text, not a command. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (target === null || typeof (target as { tagName?: unknown }).tagName !== "string") return false
  const element = target as HTMLElement
  if (element.isContentEditable) return true
  const tag = element.tagName.toLowerCase()
  if (tag === "textarea" || tag === "select") return true
  if (tag !== "input") return false
  const type = (element.getAttribute("type") ?? "text").toLowerCase()
  return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"].includes(type)
}

/** Apple keyboards say ⌘ where others say Ctrl. iPadOS reports itself as a Mac. */
export function isApplePlatform(platform: string, userAgent: string): boolean {
  return /Mac|iPhone|iPad|iPod/u.test(platform) || /Macintosh|iPhone|iPad/u.test(userAgent)
}

/** The palette's key as the Search field shows it. */
export function paletteKey(apple: boolean): string {
  return apple ? "⌘K" : "Ctrl K"
}

/**
 * Where Tab goes in a layer that holds the focus (the phone menu): through its controls and round again, never to the
 * page behind. From outside the set, Tab starts at the first and Shift+Tab at the last. Undefined with nowhere to go.
 */
export function nextStop<T>(stops: readonly T[], current: T | null, back: boolean): T | undefined {
  if (stops.length === 0) return undefined
  const at = current === null ? -1 : stops.indexOf(current)
  if (at === -1) return back ? stops[stops.length - 1] : stops[0]
  return stops[(at + (back ? -1 : 1) + stops.length) % stops.length]
}

/** The index a list's arrow keys, Home and End move to; `undefined` for any other key. Wraps at both ends. */
export function movedIndex(key: string, at: number, length: number): number | undefined {
  if (length === 0) return undefined
  if (key === "ArrowDown") return (at + 1) % length
  if (key === "ArrowUp") return (at - 1 + length) % length
  if (key === "Home") return 0
  if (key === "End") return length - 1
  return undefined
}

/**
 * The frame's pixel icons, in the hand of mirabase.io's product marks: five rows of five cells, `#` filled, drawn
 * inside a 7 x 7 box in the current colour. One per page of the sidebar (by address) and one per frame control.
 */
export const NAV_ICONS = {
  "/": ["..#..", ".###.", "#####", ".#.#.", ".###."],
  "/files": ["####.", "#..##", "#...#", "#...#", "#####"],
  "/knowledge": ["##.##", "##.##", ".....", "##.##", "##.##"],
  "/memory": ["##...", "##...", "..#..", "...##", "...##"],
  "/context": ["##.##", "#...#", "#...#", "#...#", "##.##"],
  "/quickstart": ["#....", ".#...", "..#..", ".#...", "#..##"],
  "/connections": [".###.", "#.#.#", "#####", "#...#", "#.#.#"],
  "/keys": ["###..", "#.#..", "#####", "...#.", "..##."],
  "/logs": ["....#", "..#.#", "..#.#", "#.#.#", "#.#.#"],
  "/processing": ["#....", "####.", "#....", "###..", "#...."],
  "/reviews": ["....#", "...#.", "#.#..", ".#...", "....."],
  "/spaces": ["##...", "#####", "#...#", "#...#", "#####"],
  "/team": [".###.", ".###.", ".....", ".###.", "#####"],
  "/usage": ["#####", "#.#.#", "#####", "#.#.#", "#####"],
  "/billing": ["#####", "#####", "#...#", "#.#.#", "#####"],
  search: [".##..", "#..#.", "#..#.", ".###.", "....#"],
  help: [".###.", "...#.", "..#..", ".....", "..#.."],
  menu: ["#####", ".....", "#####", ".....", "#####"],
  down: [".....", "#...#", ".#.#.", "..#..", "....."],
  close: ["#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
  plus: ["..#..", "..#..", "#####", "..#..", "..#.."],
  settings: ["#.#.#", ".###.", "##.##", ".###.", "#.#.#"],
  out: ["..###", "...##", "..#.#", ".#...", "#...."],
} as const satisfies Readonly<Record<string, readonly string[]>>

export type NavIconName = keyof typeof NAV_ICONS

/** The path of an icon: a one-unit square for every filled cell, offset one cell into the 7 x 7 box. */
export function navIconPath(name: NavIconName): string {
  return NAV_ICONS[name].flatMap((row, y) => [...row].flatMap((cell, x) => (cell === "#" ? [`M${String(x + 1)} ${String(y + 1)}h1v1h-1z`] : []))).join("")
}

/** An icon of the frame. Decoration: the control beside or around it carries the name. */
export function NavIcon({ name, size = 14 }: { readonly name: NavIconName; readonly size?: number }): ReactElement {
  return createElement("svg", { className: "x-nav-icon", viewBox: "0 0 7 7", width: size, height: size, shapeRendering: "crispEdges", "aria-hidden": true, focusable: false },
    createElement("path", { fill: "currentColor", d: navIconPath(name) }))
}

/** The icon of a page, by its address; a page the table does not know gets the settings cog. */
export function iconOf(path: string): NavIconName {
  return path in NAV_ICONS ? path as NavIconName : "settings"
}

/** The letter in a swatch: the first character of a name, upper case (`P` for Product docs, `产` for 产品文档). */
export function initialOf(name: string | undefined): string {
  const first = [...(name ?? "").trim()][0]
  return first === undefined ? "" : first.toLocaleUpperCase()
}

/** The Spaces a filter text leaves: every word must be in the name, case ignored. The order is the list's. */
export function filterSpaces(spaces: readonly Space[], query: string): readonly Space[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/u).filter((word) => word !== "")
  if (words.length === 0) return spaces
  return spaces.filter((space) => { const name = space.name.toLocaleLowerCase(); return words.every((word) => name.includes(word)) })
}

export type SpaceNeed = {
  /** Failed files and memories to review together: the number beside the Space. */
  readonly total: Tally
  readonly failed: Tally
  readonly review: Tally
  /** Red says that a file failed; a Space with memories to review alone is blue, like the count beside Memory. */
  readonly tone: "bad" | "info"
}

/** What needs a person in one Space; `undefined` until read and where nothing does. */
export function spaceNeed(needs: Needs | undefined, spaceId: string, ignored: readonly string[] = []): SpaceNeed | undefined {
  if (needs === undefined) return undefined
  const { failed, review } = needCount(needs, spaceId, ignored)
  const total = addTallies(failed, review)
  return total.n === 0 ? undefined : { total, failed, review, tone: failed.n > 0 ? "bad" : "info" }
}

export const EXPIRY_DAYS = 7

/** How many credentials in use expire within seven days: not revoked, not yet expired. */
export function expiringKeys(keys: readonly Pick<ApiKey, "expires_at" | "revoked_at">[], now: Date = new Date()): number {
  const from = now.getTime()
  const until = from + EXPIRY_DAYS * 24 * 60 * 60 * 1000
  return keys.filter((key) => {
    if (key.revoked_at !== undefined || key.expires_at === undefined) return false
    const at = Date.parse(key.expires_at)
    return Number.isFinite(at) && at > from && at <= until
  }).length
}

/**
 * A popover behind a button (the Space switcher, Help, the account menu): a press outside it closes it, and so does
 * the focus leaving it; Esc closes it and gives the focus back to the button. Returns the ref of the element that
 * holds both the button and the popover.
 */
export function usePopover<T extends HTMLElement>(open: boolean, close: (refocus: boolean) => void): RefObject<T | null> {
  const root = useRef<T>(null)
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open) return
    const inside = (target: EventTarget | null): boolean => root.current !== null && target !== null && root.current.contains(target as Node)
    const onPress = (event: Event) => { if (!inside(event.target)) latest.current(false) }
    const onFocus = (event: FocusEvent) => { if (!inside(event.target)) latest.current(false) }
    const onKey = (event: KeyboardEvent) => {
      // An Escape that drops the candidates of an input method is not the popover's.
      if (event.key !== "Escape" || event.defaultPrevented || isComposing(event)) return
      event.preventDefault()
      event.stopPropagation()
      latest.current(true)
    }
    document.addEventListener("pointerdown", onPress, true)
    document.addEventListener("focusin", onFocus)
    document.addEventListener("keydown", onKey, true)
    return () => {
      document.removeEventListener("pointerdown", onPress, true)
      document.removeEventListener("focusin", onFocus)
      document.removeEventListener("keydown", onKey, true)
    }
  }, [open])
  return root
}
