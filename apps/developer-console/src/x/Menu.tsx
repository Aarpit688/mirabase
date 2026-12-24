import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"

import { useI18n } from "../i18n.ts"
import { tallyText, type Tally } from "../tally.ts"
import { isComposing } from "./composing.ts"
import { InRow } from "./row-context.ts"

export type MenuItem = {
  readonly id: string
  readonly label: string
  /** The key hint at the right (`Y`, `Del`): hints live in the menu, not on buttons. */
  readonly hint?: string | undefined
  readonly danger?: boolean | undefined
  /** Why the item cannot be chosen now: drawn disabled with this as visible text. */
  readonly reason?: string | undefined
  /** A choice among others (a status, a kind, a grouping): `true` marks the one in force, and says so to a screen reader. */
  readonly checked?: boolean | undefined
  /** How many records the choice holds, at the right. */
  readonly count?: Tally | string | undefined
  readonly onSelect: () => void
}

/** Items under one label (`/ TYPE`). */
export type MenuGroup = { readonly group: string; readonly label?: string | undefined; readonly items: readonly MenuItem[] }
export type MenuEntry = MenuItem | MenuGroup

const isGroup = (entry: MenuEntry): entry is MenuGroup => "group" in entry

/** Every item of a menu, in order, groups opened. */
export function menuItems(entries: readonly MenuEntry[]): readonly MenuItem[] {
  return entries.flatMap((entry) => (isGroup(entry) ? entry.items : [entry]))
}

/** The gap between the button and its list, and between the list and the window's edge. */
const GAP = 4
const EDGE = 8

/**
 * Where the list goes: under the button, its edge on the button's (`end`: the right edges meet); over the button when
 * there is more room there than below; never outside the window.
 */
export function menuPlace(
  button: { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number },
  list: { readonly width: number; readonly height: number },
  view: { readonly width: number; readonly height: number },
  align: "start" | "end",
): { readonly top: number; readonly left: number } {
  const below = view.height - button.bottom - GAP - EDGE
  const above = button.top - GAP - EDGE
  const top = list.height <= below || below >= above ? button.bottom + GAP : Math.max(EDGE, button.top - GAP - list.height)
  const wanted = align === "end" ? button.right - list.width : button.left
  return { top, left: Math.max(EDGE, Math.min(wanted, view.width - list.width - EDGE)) }
}

const ITEMS = '[role="menuitem"], [role="menuitemradio"]'

/** The item the focus goes to when the list opens: the one in force, else the first (the last when opened upwards). */
export function firstStop<T extends { readonly checked: boolean }>(stops: readonly T[], from: "first" | "last"): T | undefined {
  return stops.find((stop) => stop.checked) ?? (from === "last" ? stops[stops.length - 1] : stops[0])
}

/**
 * A menu behind one button (`...` by default): `role="menu"`. Enter, Space or an arrow on the button opens it and the
 * focus moves to the first item (the one in force, when the items are choices); arrows, Home, End and a letter move;
 * Enter chooses; Esc closes only the menu and gives the focus back to the button (to the row, for a row's menu); Tab
 * closes and moves on from there. The button is always drawn; with nothing to list it is disabled. The list is drawn in the body at a fixed
 * place, so a row that clips its cells or a list that scrolls cannot cut it off.
 */
export function Menu({ label, items, children, align = "end", face }: {
  /** The button's name (`More actions`). */
  readonly label: string
  readonly items: readonly MenuEntry[]
  /** The button's content; `...` when absent. */
  readonly children?: ReactNode
  readonly align?: "start" | "end"
  /** `pick`: the button of a filter bar's picker (`x-pick`), drawn by `FilterPicker`. */
  readonly face?: "pick" | undefined
}) {
  const { t, language } = useI18n()
  const [open, setOpen] = useState<false | "first" | "last">(false)
  // Unplaced, the list is drawn hidden to be measured: a hidden element cannot take the focus, so the focus moves in
  // only once the list has its place.
  const [place, setPlace] = useState<{ readonly top: number; readonly left: number } | undefined>(undefined)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const all = menuItems(items)
  const inRow = useContext(InRow)
  const close = (refocus: boolean) => {
    setOpen(false)
    if (!refocus) return
    // A row's menu was opened from the row: the focus goes back there, where J, K and the verbs' keys are heard.
    const row = inRow ? button.current?.closest<HTMLElement>("[data-row]") : undefined
    ;(row ?? button.current)?.focus()
  }
  useLayoutEffect(() => {
    if (open === false) { setPlace(undefined); return }
    const from = button.current?.getBoundingClientRect()
    const box = list.current?.getBoundingClientRect()
    if (from === undefined || box === undefined) return
    setPlace(menuPlace(from, box, { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }, align))
  }, [open, align, all.length])
  const placed = place !== undefined
  useLayoutEffect(() => {
    if (!placed || open === false || list.current === null) return
    if (list.current.contains(document.activeElement)) return
    const stops = [...list.current.querySelectorAll<HTMLElement>(ITEMS)]
    ;(firstStop(stops.map((element) => ({ element, checked: element.getAttribute("aria-checked") === "true" })), open)?.element ?? list.current).focus()
  }, [placed, open])
  useEffect(() => {
    if (open === false) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && (list.current?.contains(event.target) === true || button.current?.contains(event.target) === true)) return
      setOpen(false)
    }
    // The list is placed once: when what is under it moves, it closes.
    const moved = (event: Event) => { if (!(event.target instanceof Node) || list.current?.contains(event.target) !== true) setOpen(false) }
    addEventListener("pointerdown", outside, true)
    addEventListener("scroll", moved, true)
    addEventListener("resize", moved)
    return () => {
      removeEventListener("pointerdown", outside, true)
      removeEventListener("scroll", moved, true)
      removeEventListener("resize", moved)
    }
  }, [open !== false])
  const stops = (): HTMLElement[] => [...(list.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])]
  const move = (by: number) => {
    const found = stops()
    const at = found.indexOf(document.activeElement as HTMLElement)
    found[at < 0 ? (by > 0 ? 0 : found.length - 1) : (at + by + found.length) % found.length]?.focus()
  }
  /** A letter moves to the next item that starts with it. */
  const jump = (letter: string) => {
    const found = stops()
    const at = found.indexOf(document.activeElement as HTMLElement)
    const starts = (element: HTMLElement): boolean => (element.querySelector(".x-menu-label")?.textContent ?? "").trim().toLocaleLowerCase(language).startsWith(letter.toLocaleLowerCase(language))
    ;[...found.slice(at + 1), ...found.slice(0, at + 1)].find(starts)?.focus()
  }
  const onListKey = (event: ReactKeyboardEvent) => {
    if (isComposing(event)) return
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true) }
    else if (event.key === "ArrowDown") { event.preventDefault(); move(1) }
    else if (event.key === "ArrowUp") { event.preventDefault(); move(-1) }
    else if (event.key === "Home") { event.preventDefault(); stops()[0]?.focus() }
    else if (event.key === "End") { event.preventDefault(); stops().at(-1)?.focus() }
    // Tab leaves from the button, where the menu stands in the page's order.
    else if (event.key === "Tab") close(true)
    else if ([...event.key].length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey) { event.stopPropagation(); jump(event.key) }
  }
  const draw = (item: MenuItem) => (
    <button
      key={item.id} type="button" role={item.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={item.checked} className="x-menu-item"
      data-item={item.id} data-danger={item.danger === true ? "true" : undefined} aria-disabled={item.reason === undefined ? undefined : true} tabIndex={-1}
      onClick={() => {
        if (item.reason !== undefined) return
        close(true)
        item.onSelect()
      }}
    >
      <span className="x-menu-label">{item.label}</span>
      {item.count !== undefined && <span className="x-menu-count">{typeof item.count === "string" ? item.count : tallyText(item.count, language)}</span>}
      {item.hint !== undefined && item.reason === undefined && <kbd className="x-kbd">{item.hint}</kbd>}
      {item.reason !== undefined && <span className="x-menu-reason">{item.reason}</span>}
    </button>
  )
  const plain = children === undefined
  return (
    <span className="x-menu" data-align={align}>
      <button
        ref={button} type="button" className={face === "pick" ? "x-pick" : plain ? "x-icon-button" : "x-button"} aria-haspopup="menu" aria-expanded={open !== false} aria-controls={open !== false ? id : undefined}
        aria-label={plain ? label : undefined} title={plain ? label : undefined} disabled={all.length === 0}
        onClick={() => { setOpen((now) => (now === false ? "first" : false)) }}
        onKeyDown={(event) => {
          if (open === false) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(event.key === "ArrowUp" ? "last" : "first") }
            return
          }
          // The menu is open and the focus is back on its button (a click on it, a list without a stop).
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true) }
          else if (event.key === "ArrowDown") { event.preventDefault(); stops()[0]?.focus() }
          else if (event.key === "ArrowUp") { event.preventDefault(); stops().at(-1)?.focus() }
          else if (event.key === "Tab") setOpen(false)
        }}
      >
        {children ?? <i className="x-icon" data-icon="more" data-size="12" aria-hidden="true" />}
      </button>
      {open !== false && createPortal(
        <div
          ref={list} id={id} className="x-menu-list" role="menu" aria-label={label} tabIndex={-1}
          style={(place ?? { top: 0, left: 0, visibility: "hidden" }) satisfies CSSProperties}
          onKeyDown={onListKey} onClick={(event) => { event.stopPropagation() }}
          // The focus went to another control (a key of the page, a script): a list nobody is in is not left open.
          onBlur={(event) => {
            const to = event.relatedTarget
            if (to instanceof Node && !event.currentTarget.contains(to) && button.current?.contains(to) !== true) setOpen(false)
          }}
        >
          {items.map((entry) => (isGroup(entry)
            ? entry.items.length > 0 && (
              <div key={`group:${entry.group}`} className="x-menu-group" role="group" aria-label={entry.label}>
                {entry.label !== undefined && <span className="x-lab x-menu-head" aria-hidden="true">{entry.label}</span>}
                {entry.items.map(draw)}
              </div>
            )
            : draw(entry)))}
          {all.length === 0 && <p className="x-menu-empty">{t("common.noMatch")}</p>}
        </div>,
        document.body,
      )}
    </span>
  )
}
