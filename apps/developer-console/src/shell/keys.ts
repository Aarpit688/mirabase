/**
 * The one keyboard map. A handler is registered for a scope and a key (`useKeys`); one listener decides whether a key
 * press is a command at all.
 *
 * A key is written as `event.key` gives it: letters in lower case (`j`), named keys as they are (`Enter`, `Escape`,
 * `ArrowDown`), `Delete` for both Delete and Backspace, `shift+j`, `mod+k` (Command on Apple keyboards, Control
 * elsewhere), and two keys in a row with a space between (`g h`).
 *
 * - Scope `list` hears keys while the focus is inside an element marked `data-keys="list"` (a list or a graph),
 *   `inspector` inside `data-keys="inspector"`, `page` anywhere.
 * - A key without Command or Control is not a command in a field, on a button, link, checkbox, tab or menu item
 *   (they keep their own Enter and Space), during IME composition, or while it repeats (arrows may repeat).
 *   `Escape` is heard everywhere. `mod+z` is not heard in a field: there it undoes the typing.
 * - Printable keys (letters, `/`, `?`) and sequences can be switched off in Help (`console.keys`); named keys and
 *   `mod+` keys stay.
 * - Keys with Alt are never commands (AltGr writes characters on es and de keyboards).
 */
import { useEffect, useRef } from "react"

import { isApplePlatform, isTypingTarget } from "./sidebar.ts"
import { stored } from "./store.ts"

export type KeyScope = "list" | "inspector" | "page"
/** Returns `false` to let the next handler (an outer scope, an earlier registration) have the key. */
export type KeyHandler = (event: KeyboardEvent) => void | false
export type KeyMap = Readonly<Record<string, KeyHandler>>

type KeyPress = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & { readonly isComposing?: boolean; readonly repeat?: boolean }

/** A second key of a sequence counts for this long after the first. */
export const SEQUENCE_MS = 1000

/**
 * The key of a press as the map writes it, or `undefined` for a press that is never a command: with Alt, while
 * composing, a modifier alone, a repeat of anything but an arrow, or Control / Command that is not this platform's.
 */
export function keyOf(event: KeyPress, apple: boolean): string | undefined {
  if (event.isComposing === true || event.key === "Process" || event.altKey) return undefined
  if (["Shift", "Control", "Meta", "Alt", "AltGraph", "Dead", "Unidentified"].includes(event.key)) return undefined
  if (event.repeat === true && !event.key.startsWith("Arrow")) return undefined
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if ((event.metaKey || event.ctrlKey) && !mod) return undefined
  const single = [...event.key].length === 1
  const letter = single && event.key.toLowerCase() !== event.key.toUpperCase()
  const name = event.key === "Backspace" ? "Delete" : event.key === " " ? "Space" : letter ? event.key.toLowerCase() : event.key
  // A symbol already says whether Shift was held (`?`); a letter and a named key do not.
  const shift = event.shiftKey && (letter || !single) ? "shift+" : ""
  return `${mod ? "mod+" : ""}${shift}${name}`
}

/** Whether a key is one a person types: a single character without Command or Control. */
export function isPrintable(key: string): boolean {
  const name = key.startsWith("shift+") ? key.slice(6) : key
  return !key.startsWith("mod+") && [...name].length === 1
}

const INTERACTIVE = "button, a[href], summary, select, input, textarea, [contenteditable], [role=button], [role=link], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=menu], [role=tab], [role=option], [role=switch], [role=checkbox]"

type Target = { readonly closest?: (selector: string) => unknown } | null

/** What the focus is on, as far as the map cares. */
export type KeyPlace = {
  /** A text field: a key there is text. */
  readonly typing: boolean
  /** A control with its own keys: a button, a link, a checkbox, a tab, a menu item. */
  readonly control: boolean
  /** The scopes the focus is inside, innermost first, then `page`. */
  readonly scopes: readonly KeyScope[]
}

/** Reads the place of a key press from its target. */
export function placeOf(target: EventTarget | null): KeyPlace {
  const element = target as Target
  const closest = (selector: string): boolean => {
    try { return typeof element?.closest === "function" && element.closest(selector) !== null && element.closest(selector) !== undefined } catch { return false }
  }
  const inspector = closest('[data-keys~="inspector"]')
  const list = closest('[data-keys~="list"]')
  return {
    typing: isTypingTarget(target),
    control: closest(INTERACTIVE),
    scopes: [...(inspector ? ["inspector" as const] : []), ...(list ? ["list" as const] : []), "page"],
  }
}

/**
 * Whether a key press is a command here. `on` is the Help switch.
 * Escape always is; a `mod+` key is, except `mod+z` in a field; any other key is not in a field or on a control, and a
 * printable one only while the switch is on.
 */
export function isCommand(key: string, place: Pick<KeyPlace, "typing" | "control">, on: boolean): boolean {
  if (key === "Escape") return true
  if (key.startsWith("mod+")) return !(key === "mod+z" && place.typing)
  if (place.typing || place.control) return false
  return on || !isPrintable(key)
}

type Registration = { readonly scope: KeyScope; readonly map: { current: KeyMap }; readonly order: number }
const registrations: Registration[] = []
let listening = false
let first: { readonly key: string; readonly at: number } | undefined

const [keysOn] = stored<boolean>("keys", true)

/**
 * The handlers a key press reaches, in the order they are asked: innermost scope first; within a scope the higher
 * `order` first (a menu over the inspector over the page), then the newest.
 */
export function handlersFor(key: string, scopes: readonly KeyScope[], all: readonly { readonly scope: KeyScope; readonly map: { readonly current: KeyMap }; readonly order?: number }[] = registrations): readonly KeyHandler[] {
  return scopes.flatMap((scope) => all.filter((item) => item.scope === scope).reverse().sort((a, b) => (b.order ?? 0) - (a.order ?? 0)).flatMap((item) => {
    const handler = item.map.current[key]
    return handler === undefined ? [] : [handler]
  }))
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented) return
  const apple = typeof navigator === "undefined" ? false : isApplePlatform(navigator.platform, navigator.userAgent)
  const key = keyOf(event, apple)
  if (key === undefined) return
  const place = placeOf(event.target)
  const on = keysOn()
  if (!isCommand(key, place, on)) { first = undefined; return }
  const now = Date.now()
  const pair = first !== undefined && now - first.at <= SEQUENCE_MS && on ? `${first.key} ${key}` : undefined
  first = undefined
  for (const candidate of pair === undefined ? [key] : [pair, key]) {
    for (const handler of handlersFor(candidate, place.scopes)) {
      if (handler(event) === false) continue
      event.preventDefault()
      return
    }
  }
  // The first key of a sequence some handler waits for (`g` of `g h`).
  if (on && isPrintable(key) && registrations.some((item) => Object.keys(item.map.current).some((name) => name.startsWith(`${key} `)))) first = { key, at: now }
}

/**
 * Registers the keys of a component while it is mounted. `map` may be a new object on every render. Fields, controls,
 * composition, repeats and the Help switch are handled here (see the top of the file); a handler only does the work.
 * `order` decides who is asked first within a scope (`KEY_ORDER`); the default is the page's.
 */
export function useKeys(scope: KeyScope, map: KeyMap, order: number = KEY_ORDER.page): void {
  const latest = useRef(map)
  latest.current = map
  useEffect(() => {
    const registration: Registration = { scope, map: latest, order }
    registrations.push(registration)
    if (!listening && typeof addEventListener === "function") {
      listening = true
      addEventListener("keydown", onKeyDown)
    }
    return () => {
      const at = registrations.indexOf(registration)
      if (at >= 0) registrations.splice(at, 1)
    }
  }, [scope, order])
}

/** Whether a page in view has registered a key: Help lists a key that belongs to one page (`c`, `u`) only there. */
export function keyHeard(key: string): boolean {
  return registrations.some((item) => item.map.current[key] !== undefined)
}

/** Who is asked first for a key of one scope: `Esc` closes the inspector before the page clears its ticks or filter. */
export const KEY_ORDER = { frame: -1, page: 0, inspector: 1 } as const

/** The page a `g` sequence opens, by its second key. */
export const GO_KEYS = { h: "/", f: "/files", k: "/knowledge", m: "/memory", c: "/context" } as const

/** The account pages a `g` sequence opens, by its second key: a place of `routes.ts` (`placeHref`). */
export const GO_PLACES = { a: "agents", l: "activity", s: "settings.spaces" } as const
