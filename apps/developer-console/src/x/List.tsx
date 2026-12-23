/**
 * The list of every page: a `<table>` with one tab stop (the rows rove), the row's name a real link that opens the
 * record, a checkbox named after the row, and the open row marked `aria-selected`. With `tree` it is a `treegrid`.
 * The list never takes the focus when it is drawn, and tells its page of no row (`onFocusRow`) until the person has
 * moved to one. When the row or the control that has the focus leaves (a delete, a decision, a page of rows loaded),
 * the list gives the focus to its tab stop itself, so the keys go on working.
 * Keys (focus inside the list): J K or the arrows move, Enter opens (a second Enter moves into the inspector), X
 * ticks, Shift+J / Shift+K extend, Home and End jump, the side arrows open and close a folder.
 *
 * A long list draws only the rows near the window (and the row that has the keyboard focus), with a gap row standing
 * for the rest, so 3,000 rows scroll, tick and re-render at the cost of a screenful. The heights come from the style
 * sheet (`--x-row`, `--x-row-group`), so the touch and phone sizes need no second table here.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { localeOf, useI18n } from "../i18n.ts"
import { useKeys } from "../shell/keys.ts"
import { isApplePlatform } from "../shell/sidebar.ts"
import { tallyText, type Tally } from "../tally.ts"
import { Skeleton, StateBlock } from "../ui.tsx"
import { followLink, onLinkClick } from "./open.ts"
import { InRow } from "./row-context.ts"
import type { BoardState, IconName } from "./types.ts"

export type Column<T> = {
  readonly id: string
  readonly head: string
  /** A CSS width: `76px`, `1fr`, `minmax(220px, 2fr)`. */
  readonly width: string
  /**
   * The column is hidden while the list is narrower than this many pixels (a container query, `x.css`). The style
   * sheet knows the break points of `COLUMN_BREAKS`; another number counts as the next one above it.
   */
  readonly hideBelow?: number
  readonly cell: (row: T) => ReactNode
  readonly align?: "end"
  /** The head is a button that sorts by this column; `dir` is the sort in force (`aria-sort`). */
  readonly sort?: { readonly dir: "asc" | "desc" | undefined; readonly onSort: () => void } | undefined
  /**
   * Where the column stands in the two-line row of a phone: `line` under the name, `side` at the right, `hide` not
   * drawn. Absent: the first column is the line, a last column aligned to the end is the side, the others are hidden.
   */
  readonly phone?: "line" | "side" | "hide" | undefined
}

/**
 * The foot of a list that is not read to its end: `{n} of {m} loaded` (or `{n} loaded` without a total) and
 * `Load more`; with `loadAll`, `Load all` too. While `busy` the buttons do nothing (they keep the focus). `error`
 * is why the last page could not be read, drawn beside the buttons until the next try.
 */
export type ListMore = {
  readonly loaded: number
  readonly total?: Tally | undefined
  readonly load: () => void
  readonly loadAll?: (() => void) | undefined
  readonly busy?: boolean | undefined
  readonly error?: string | undefined
}

/** A key hint of the list's foot: the keys as their caps show them, then what they do (`move`). */
export type ListHint = { readonly keys: readonly string[]; readonly label: string }

export type ListProps<T> = {
  readonly rows: readonly T[]
  readonly idOf: (row: T) => string
  /** The row's name: the text of its link and of its checkbox's label. */
  readonly nameOf: (row: T) => string
  /** The address that opens the row (`hrefOf` of `x/open.ts`). */
  readonly hrefOf: (row: T) => string
  /** The columns after the name. */
  readonly columns: readonly Column<T>[]
  readonly tree?: { readonly levelOf: (row: T) => number; readonly expanded?: (row: T) => boolean | undefined; readonly toggle: (row: T) => void }
  readonly openId?: string | undefined
  readonly selected?: ReadonlySet<string> | undefined
  readonly onSelect?: ((ids: ReadonlySet<string>) => void) | undefined
  readonly foot?: ReactNode
  /** The foot of a list that is not read to its end (`ListMore`). Absent once the end is read. */
  readonly more?: ListMore | undefined
  readonly state?: BoardState | undefined
  /** The list's name for a screen reader (the page's title when absent is not known here, so pass it). */
  readonly label?: string | undefined
  /** The head of the name column; `Name` when absent. */
  readonly nameHead?: string | undefined
  readonly iconOf?: ((row: T) => IconName) | undefined
  /** What stands after the name inside its cell (a count, a state). */
  readonly afterName?: ((row: T) => ReactNode) | undefined
  /** The row's `...` menu (`VerbButtons` with `max={0}`), drawn in the last cell. */
  readonly menuOf?: ((row: T) => ReactNode) | undefined
  /**
   * Told which row the person has moved to, for the keys of the page's verbs (Y N E, Del): `undefined` until a row
   * had the focus, and again when that row left the list while the focus was elsewhere. A key never acts on a row
   * nobody chose.
   */
  readonly onFocusRow?: ((row: T | undefined) => void) | undefined
  /** A mark on a row (`settled` strikes it through). */
  readonly markOf?: ((row: T) => string | undefined) | undefined
  /**
   * Moves the keyboard focus to this row when the value changes. Not needed after a decision or a delete: the list
   * gives the focus to the row that took the place of the one that left.
   */
  readonly focusId?: string | undefined
  /** `two`: rows of two lines, 50 px (a statement over its source). */
  readonly lines?: "two" | undefined
  /** The sort of the name column: its head becomes a button, as a column's does. */
  readonly nameSort?: { readonly dir: "asc" | "desc" | undefined; readonly onSort: () => void } | undefined
  /**
   * The key hints at the right of the foot. Absent: move, select (with `onSelect`), open, actions. `false`: none. A
   * page whose rows have other keys (Y N E) passes its own.
   */
  readonly hints?: readonly ListHint[] | false | undefined
}

/** The widths at which the style sheet lets columns go (`hideBelow`). */
export const COLUMN_BREAKS = [480, 560, 640, 700, 800, 900, 1040] as const

/** The break point a `hideBelow` counts as: itself when the style sheet knows it, else the next one above. */
export function columnBreak(hideBelow: number): number {
  return COLUMN_BREAKS.find((point) => point >= hideBelow) ?? COLUMN_BREAKS[COLUMN_BREAKS.length - 1] ?? hideBelow
}

/**
 * The first and the last track of the grid: with the column gap they are the list's side padding, so a row (a subgrid
 * of every track) reaches both edges with its line and its background. The row's menu stands in the last one.
 */
const GUTTER = "calc(var(--x-pad) - 12px)"

/**
 * The grid of the list: `--x-columns` for the whole width, and one `--x-columns-<break>` for each width at which a
 * column goes, without the tracks of the columns hidden there. A hidden cell must not leave its track behind.
 */
export function columnTemplates(columns: readonly Pick<Column<unknown>, "width" | "hideBelow">[], selectable: boolean, menu: boolean): Readonly<Record<string, string>> {
  const template = (shown: readonly Pick<Column<unknown>, "width">[]): string =>
    [GUTTER, ...(selectable ? ["14px"] : []), "minmax(220px, 2fr)", ...shown.map((column) => column.width), menu ? `var(--x-menu-track, ${GUTTER})` : GUTTER].join(" ")
  const out: Record<string, string> = { "--x-columns": template(columns) }
  // Every break point at or below the widest one in use gets its template: the rule of a narrower width must not fall
  // back to the whole grid.
  const widest = Math.max(0, ...columns.map((column) => (column.hideBelow === undefined ? 0 : columnBreak(column.hideBelow))))
  for (const point of COLUMN_BREAKS) {
    if (point <= widest) out[`--x-columns-${String(point)}`] = template(columns.filter((column) => column.hideBelow === undefined || columnBreak(column.hideBelow) < point))
  }
  return out
}

/** Lists up to this many rows are drawn whole. */
export const WINDOW_MIN = 120
/** Rows drawn beyond each edge of the window, so a scroll shows rows and not the gap. */
const OVERSCAN = 12
/** The drawn range moves in steps of this many rows: a scroll of a few pixels draws nothing new. */
const STEP = 8

export type RowRange = { readonly start: number; readonly end: number }

/**
 * The rows to draw: those whose box meets the window `[top, bottom)` (in px from the first row's top), with the
 * overscan, snapped outwards to the step. `offsetOf(i)` is the top of row `i`; `offsetOf(count)` the whole height.
 */
export function rowRange(count: number, offsetOf: (index: number) => number, top: number, bottom: number): RowRange {
  if (count <= WINDOW_MIN) return { start: 0, end: count }
  // Without a layout (a DOM test) nothing has a height: the first screenful stands for the window.
  if (bottom <= top || offsetOf(count) <= 0) return { start: 0, end: WINDOW_MIN }
  const firstBelow = (edge: number): number => {
    let low = 0
    let high = count
    while (low < high) {
      const middle = (low + high) >> 1
      if (offsetOf(middle + 1) <= edge) low = middle + 1
      else high = middle
    }
    return low
  }
  const first = firstBelow(Math.max(0, top))
  const last = firstBelow(Math.max(0, bottom - 1))
  const start = Math.max(0, Math.floor((first - OVERSCAN) / STEP) * STEP)
  const end = Math.min(count, Math.ceil((last + 1 + OVERSCAN) / STEP) * STEP)
  return { start, end: Math.max(end, Math.min(count, start + STEP)) }
}

/** The row heights the style sheet gives this list: a row, and a group row (a folder of a tree). */
function readHeights(root: HTMLElement | null): { readonly row: number; readonly group: number } {
  const style = root === null || typeof getComputedStyle !== "function" ? undefined : getComputedStyle(root)
  const px = (name: string): number | undefined => {
    const value = Number.parseFloat(style?.getPropertyValue(name) ?? "")
    return Number.isFinite(value) && value > 0 ? value : undefined
  }
  const row = px("--x-row") ?? 34
  return { row, group: px("--x-row-group") ?? row }
}

function focusInspector(): boolean {
  const inspector = document.querySelector<HTMLElement>('[data-keys~="inspector"]')
  if (inspector === null) return false
  ;(inspector.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? inspector).focus()
  return true
}

const selectorOf = (id: string): string => `[data-row="${CSS.escape(id)}"]`

export function List<T>(p: ListProps<T>) {
  const { t, language } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLTableSectionElement>(null)
  const everything = useRef<HTMLInputElement>(null)
  // The focus is a record, not a place: when the rows change under it (a filter, a load, a sort) it stays on the same
  // record; when that record is gone (deleted, settled away) the row that took its place has it.
  const [focus, setFocus] = useState<{ readonly id: string | undefined; readonly index: number }>({ id: undefined, index: 0 })
  const anchor = useRef<number | undefined>(undefined)
  const wanted = useRef<string | undefined>(undefined)
  const count = p.rows.length
  const ids = useMemo(() => p.rows.map(p.idOf), [p.rows, p.idOf])
  const kept = focus.id === undefined ? -1 : ids[focus.index] === focus.id ? focus.index : ids.indexOf(focus.id)
  const at = kept >= 0 ? kept : Math.min(focus.index, Math.max(0, count - 1))
  const focusedRow = p.rows[at]
  const focusedId = ids[at]
  const setFocused = (index: number) => { setFocus({ id: ids[index], index }) }
  useEffect(() => { if (focusedId !== focus.id || at !== focus.index) setFocus({ id: focusedId, index: at }) }, [focusedId, at])
  // Whether the person has moved to the tab stop's row: it had the focus, and is still the same record or took the
  // place of one that left under the focus.
  const [touched, setTouched] = useState(false)
  // Whether the focus is inside the list, as the last focus event said. A row or a button that is removed while it
  // has the focus sends no event: the focus is then on the body and this still says `true`.
  const within = useRef(false)
  // Set for the rest of the task in which the focus left to nowhere: an engine that sends the event for a removed
  // row sends it inside the commit that removes it, and the effect below still sees it.
  const leaving = useRef(false)
  useEffect(() => {
    const element = root.current
    if (element === null) return
    const enter = () => { within.current = true }
    const leave = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return
      within.current = false
      if (event.relatedTarget !== null) return
      leaving.current = true
      queueMicrotask(() => { leaving.current = false })
    }
    element.addEventListener("focusin", enter)
    element.addEventListener("focusout", leave)
    return () => {
      element.removeEventListener("focusin", enter)
      element.removeEventListener("focusout", leave)
    }
  }, [])
  const told = useRef(p.onFocusRow)
  told.current = p.onFocusRow
  const chosen = touched ? focusedId : undefined
  useEffect(() => { told.current?.(touched ? focusedRow : undefined) }, [chosen])
  const lastId = useRef(focusedId)
  useLayoutEffect(() => {
    const before = lastId.current
    lastId.current = focusedId
    const active = document.activeElement
    const lost = active === null || active === document.body || !active.isConnected
    // Another record stands at the tab stop while the focus is elsewhere (a filter typed in, an inspector's verb):
    // nobody moved to it.
    const inside = within.current || leaving.current
    if (before !== focusedId && !(inside && lost) && !(active instanceof Node && root.current?.contains(active) === true)) setTouched(false)
    // What had the focus left the list (a row deleted or settled, a button that went): the tab stop takes it.
    if (inside && lost) {
      within.current = false
      leaving.current = false
      if (focusedId !== undefined) wanted.current = focusedId
    }
  })
  const mounted = useRef(false)
  useEffect(() => {
    const first = !mounted.current
    mounted.current = true
    const index = p.focusId === undefined ? -1 : ids.indexOf(p.focusId)
    if (index < 0) return
    setFocused(index)
    // The keyboard focus follows only when it was in the list, or was lost with the row that left: a row is not given
    // the focus behind the person's back, and never when the page opens.
    const active = document.activeElement
    if (!first && (active === null || active === document.body || root.current?.contains(active) === true)) wanted.current = p.focusId
  }, [p.focusId])

  // ---- Which rows are drawn ----
  const [heights, setHeights] = useState({ row: 34, group: 34 })
  const tree = p.tree
  const groups = tree?.expanded !== undefined && heights.group !== heights.row
  const tops = useMemo(() => {
    if (!groups || tree?.expanded === undefined) return undefined
    const sums = new Float64Array(count + 1)
    for (let index = 0; index < count; index += 1) {
      const row = p.rows[index]
      sums[index + 1] = (sums[index] ?? 0) + (row !== undefined && tree.expanded(row) !== undefined ? heights.group : heights.row)
    }
    return sums
  }, [groups, p.rows, heights, count])
  const offsetOf = useCallback((index: number): number => (tops === undefined ? index * heights.row : tops[index] ?? 0), [tops, heights.row])
  const windowed = count > WINDOW_MIN
  const [range, setRange] = useState<RowRange>(() => rowRange(count, offsetOf, 0, 0))
  const measure = useCallback(() => {
    const box = body.current?.getBoundingClientRect()
    const clip = scroller.current?.getBoundingClientRect()
    if (box === undefined || clip === undefined) return
    const top = Math.max(0, clip.top)
    const bottom = Math.min(typeof innerHeight === "number" ? innerHeight : clip.bottom, clip.bottom)
    const next = rowRange(count, offsetOf, top - box.top, bottom - box.top)
    setRange((now) => (now.start === next.start && now.end === next.end ? now : next))
  }, [count, offsetOf])
  useLayoutEffect(() => {
    const read = () => {
      const next = readHeights(root.current)
      setHeights((now) => (now.row === next.row && now.group === next.group ? now : next))
    }
    read()
    addEventListener("resize", read)
    return () => { removeEventListener("resize", read) }
  }, [p.lines])
  useLayoutEffect(() => {
    if (!windowed) { setRange((now) => (now.start === 0 && now.end === count ? now : { start: 0, end: count })); return }
    measure()
    let frame = 0
    const later = () => {
      if (frame !== 0) return
      frame = requestAnimationFrame(() => { frame = 0; measure() })
    }
    // Whichever box scrolls (the list's own, the page's, the window): a scroll event does not bubble, capture hears all.
    document.addEventListener("scroll", later, { capture: true, passive: true })
    addEventListener("resize", later)
    const watcher = typeof ResizeObserver === "function" && root.current !== null ? new ResizeObserver(later) : undefined
    if (root.current !== null) watcher?.observe(root.current)
    return () => {
      document.removeEventListener("scroll", later, { capture: true })
      removeEventListener("resize", later)
      watcher?.disconnect()
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [windowed, measure])
  // The row a key moved to is drawn by now: give it the focus (the browser scrolls it into view).
  useLayoutEffect(() => {
    const id = wanted.current
    if (id === undefined) return
    const row = root.current?.querySelector<HTMLElement>(selectorOf(id))
    if (row === null || row === undefined) return
    wanted.current = undefined
    row.focus()
    // A list with nothing to lay out fires no focus event for this in some engines: the row has the focus all the same.
    within.current = true
    setTouched(true)
  })
  useEffect(() => {
    if (everything.current !== null) everything.current.indeterminate = (p.selected?.size ?? 0) > 0 && !ids.every((id) => p.selected?.has(id) === true)
  }, [p.selected, ids])

  const inside = (event: KeyboardEvent): boolean => event.target instanceof Node && root.current?.contains(event.target) === true
  const go = (index: number, extend = false, origin = at) => {
    const next = Math.min(Math.max(0, index), count - 1)
    const id = ids[next]
    if (id === undefined) return
    if (extend && p.onSelect !== undefined) {
      anchor.current ??= origin
      const [from, to] = anchor.current <= next ? [anchor.current, next] : [next, anchor.current]
      p.onSelect(new Set([...(p.selected ?? []), ...ids.slice(from, to + 1)]))
    } else {
      anchor.current = undefined
    }
    const row = root.current?.querySelector<HTMLElement>(selectorOf(id))
    if (row !== null && row !== undefined) row.focus()
    else wanted.current = id
    setFocused(next)
  }
  const tick = (id: string) => {
    if (p.onSelect === undefined) return
    const next = new Set(p.selected ?? [])
    if (next.has(id)) next.delete(id)
    else next.add(id)
    p.onSelect(next)
  }
  const open = (row: T) => {
    if (p.tree?.expanded?.(row) !== undefined) { p.tree.toggle(row); return }
    if (p.idOf(row) === p.openId && focusInspector()) return
    followLink(p.hrefOf(row))
  }
  // The row a key acts on is the one the key was pressed on; the tab stop only when the press was on the list itself.
  const rowAt = (event: KeyboardEvent): number => {
    const id = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-row]")?.dataset["row"] : undefined
    const index = id === undefined ? -1 : ids[at] === id ? at : ids.indexOf(id)
    return index >= 0 ? index : at
  }
  const when = (run: (index: number, row: T) => void) => (event: KeyboardEvent): void | false => {
    if (!inside(event) || count === 0) return false
    const index = rowAt(event)
    const row = p.rows[index]
    if (row !== undefined) run(index, row)
  }
  useKeys("list", {
    j: when((index) => { go(index + 1) }), ArrowDown: when((index) => { go(index + 1) }),
    k: when((index) => { go(index - 1) }), ArrowUp: when((index) => { go(index - 1) }),
    "shift+j": when((index) => { go(index + 1, true, index) }), "shift+k": when((index) => { go(index - 1, true, index) }),
    Home: when(() => { go(0) }), End: when(() => { go(count - 1) }),
    x: when((index) => { const id = ids[index]; if (id !== undefined) tick(id) }),
    Enter: when((_index, row) => { open(row) }),
    ArrowRight: when((_index, row) => { if (p.tree?.expanded?.(row) === false) p.tree.toggle(row) }),
    ArrowLeft: when((_index, row) => { if (p.tree?.expanded?.(row) === true) p.tree.toggle(row) }),
  })

  const state = p.state ?? { kind: "ready" }
  const selectable = p.onSelect !== undefined
  const templates = useMemo(() => columnTemplates(p.columns, selectable, p.menuOf !== undefined), [p.columns, selectable, p.menuOf !== undefined])
  const all = selectable && count > 0 && ids.every((id) => p.selected?.has(id) === true)
  const phoneOf = (column: Column<T>, index: number): "line" | "side" | undefined => {
    const place = column.phone ?? (column.align === "end" ? (index === p.columns.length - 1 ? "side" : "hide") : index === 0 ? "line" : "hide")
    return place === "hide" ? undefined : place
  }
  const sortHead = (head: string, sort: Column<T>["sort"]) => (sort === undefined ? head : (
    <button type="button" className="x-sort" onClick={sort.onSort}><span>{head}</span><i className="x-icon" data-icon={sort.dir === "desc" ? "down" : "up"} aria-hidden="true" /></button>
  ))
  const ariaSort = (sort: Column<T>["sort"]) => (sort === undefined ? undefined : sort.dir === "asc" ? "ascending" as const : sort.dir === "desc" ? "descending" as const : "none" as const)

  // The drawn rows: the window, and the focused row wherever it is, so the tab stop and the focus never leave the DOM.
  const drawn: number[] = []
  if (state.kind === "ready") {
    const start = windowed ? Math.min(range.start, count) : 0
    const end = windowed ? Math.min(range.end, count) : count
    if (windowed && at < start) drawn.push(at)
    for (let index = start; index < end; index += 1) drawn.push(index)
    if (windowed && at >= end && count > 0) drawn.push(at)
  }
  const gap = (from: number, to: number) => (to <= from ? null : (
    <tr key={`gap-${String(from)}`} className="x-row-gap" aria-hidden="true" style={{ height: offsetOf(to) - offsetOf(from) }}><td /></tr>
  ))
  const cells: ReactNode[] = []
  let next = 0
  for (const index of drawn) {
    const row = p.rows[index]
    const id = ids[index]
    if (row === undefined || id === undefined) continue
    if (windowed) cells.push(gap(next, index))
    next = index + 1
    const name = p.nameOf(row)
    const level = p.tree?.levelOf(row)
    const expanded = p.tree?.expanded?.(row)
    const ticked = p.selected?.has(id) === true
    cells.push(
      <tr
        key={id} role="row" data-row={id} data-mark={p.markOf?.(row)} tabIndex={index === at ? 0 : -1}
        aria-selected={id === p.openId ? true : selectable ? ticked : undefined} aria-rowindex={windowed ? index + 2 : undefined}
        data-open={id === p.openId ? "true" : undefined} aria-level={level === undefined ? undefined : level + 1} aria-expanded={expanded}
        onFocus={(event) => { if (event.target === event.currentTarget) { setFocused(index); setTouched(true) } }}
        onClick={(event) => {
          if (!(event.target instanceof Element) || event.target.closest("a, button, input, label, [role=menu]") !== null) return
          go(index)
          // A drag that marked text is not a click on the row.
          if (event.metaKey || event.ctrlKey || event.shiftKey || (getSelection()?.toString() ?? "") !== "") return
          open(row)
        }}
      >
        {selectable && (
          <td role="gridcell" className="x-cell-check">
            {/* A click on the box leaves the focus on the row, where Delete, J and the verbs' keys are heard. */}
            <label className="x-check"><input type="checkbox" tabIndex={-1} aria-label={t("x.selectRow", { name })} checked={ticked} onChange={() => { tick(id) }} onClick={() => { go(index) }} /></label>
          </td>
        )}
        <td role="gridcell" className="x-cell-name" style={level === undefined || level === 0 ? undefined : { ["--x-level" as string]: String(level) }}>
          {expanded !== undefined && (
            <button type="button" className="x-chevron" tabIndex={-1} aria-label={t(expanded ? "x.collapse" : "x.expand", { name })} onClick={() => { p.tree?.toggle(row) }}>
              <i className="x-icon" data-icon={expanded ? "down" : "right"} data-size="12" aria-hidden="true" />
            </button>
          )}
          {/* In a tree a file stands under the folders of its level: the chevron's width is kept free. */}
          {p.tree !== undefined && expanded === undefined && <span className="x-chevron-gap" aria-hidden="true" />}
          {p.iconOf !== undefined && <i className="x-icon" data-icon={p.iconOf(row)} aria-hidden="true" />}
          <a className="x-row-link" href={p.hrefOf(row)} tabIndex={-1} onClick={onLinkClick}>{name}</a>
          {p.afterName?.(row)}
        </td>
        {p.columns.map((column, order) => (
          <td key={column.id} role="gridcell" data-align={column.align} data-hide-below={column.hideBelow === undefined ? undefined : columnBreak(column.hideBelow)} data-phone={phoneOf(column, order)}>{column.cell(row)}</td>
        ))}
        {p.menuOf !== undefined && <td role="gridcell" className="x-cell-menu">{p.menuOf(row)}</td>}
      </tr>,
    )
  }
  if (windowed && state.kind === "ready") cells.push(gap(next, count))

  const apple = typeof navigator !== "undefined" && isApplePlatform(navigator.platform, navigator.userAgent)
  const hints: readonly ListHint[] = p.hints === false ? [] : p.hints ?? [
    { keys: ["↑", "↓"], label: t("x.hint.move") },
    ...(selectable ? [{ keys: ["X"], label: t("x.hint.select") }] : []),
    { keys: ["↵"], label: t("x.hint.open") },
    { keys: [apple ? "⌘K" : "Ctrl K"], label: t("x.hint.actions") },
  ]
  const number = (value: number): string => value.toLocaleString(localeOf(language))
  const busy = p.more?.busy === true
  return (
    <div
      ref={root} className="x-list" data-keys="list" data-lines={p.lines} data-menu={p.menuOf === undefined ? undefined : "true"} style={templates}
    >
      <InRow.Provider value={true}>
      <div ref={scroller} className="x-list-scroll">
        <table
          role={p.tree === undefined ? "grid" : "treegrid"} aria-label={p.label} aria-busy={state.kind === "loading" || p.more?.busy === true}
          aria-multiselectable={selectable ? true : undefined} aria-rowcount={windowed ? count + 1 : undefined}
        >
          <thead role="rowgroup">
            <tr role="row">
              {selectable && (
                <th role="columnheader" scope="col" className="x-cell-check">
                  <label className="x-check">
                    <input ref={everything} type="checkbox" aria-label={t("x.selectAll")} checked={all} disabled={count === 0} onChange={() => { p.onSelect?.(all ? new Set() : new Set(ids)) }} />
                  </label>
                </th>
              )}
              <th role="columnheader" scope="col" aria-sort={ariaSort(p.nameSort)}>{sortHead(p.nameHead ?? t("common.name"), p.nameSort)}</th>
              {p.columns.map((column) => (
                <th key={column.id} role="columnheader" scope="col" data-align={column.align} data-hide-below={column.hideBelow === undefined ? undefined : columnBreak(column.hideBelow)} aria-sort={ariaSort(column.sort)}>
                  {sortHead(column.head, column.sort)}
                </th>
              ))}
              {p.menuOf !== undefined && <th role="columnheader" scope="col" className="x-cell-menu"><span className="visually-hidden">{t("common.actions")}</span></th>}
            </tr>
          </thead>
          <tbody ref={body} role="rowgroup">
            {cells}
            {state.kind === "loading" && Array.from({ length: state.rows ?? 8 }, (_, index) => (
              <tr key={index} className="x-row-pending" aria-hidden="true"><td><Skeleton height={10} width={`${String(24 + (index * 17) % 40)}%`} /></td></tr>
            ))}
          </tbody>
        </table>
        {state.kind === "empty" && <div className="x-list-state"><StateBlock title={state.title} action={state.action} /></div>}
        {state.kind === "denied" && <div className="x-list-state"><StateBlock tone="limited" title={state.title}>{state.body}</StateBlock></div>}
        {state.kind === "error" && (
          <div className="x-list-state">
            <StateBlock
              tone="error" title={state.title}
              action={state.retry === undefined ? undefined : <button type="button" className="x-button" onClick={state.retry}>{t("common.retry")}</button>}
            >
              {state.message}
            </StateBlock>
          </div>
        )}
      </div>
      {(p.foot !== undefined || p.more !== undefined || hints.length > 0) && (
        // On a phone the key hints are not drawn: a foot that holds nothing else is not either.
        <div className="x-list-foot" data-hints={p.foot === undefined && p.more === undefined ? "only" : undefined}>
          {p.more !== undefined && (
            <>
              <span data-testid="loaded">
                {p.more.total === undefined ? t("x.loadedSome", { n: number(p.more.loaded) }) : t("x.loaded", { n: number(p.more.loaded), m: tallyText(p.more.total, language) })}
              </span>
              {/* Not `disabled` while busy: the button that was pressed keeps the focus. */}
              <button type="button" className="x-link" aria-disabled={busy ? true : undefined} onClick={() => { if (!busy) p.more?.load() }}>{t("common.more")}</button>
              {p.more.loadAll !== undefined && <button type="button" className="x-link" aria-disabled={busy ? true : undefined} onClick={() => { if (!busy) p.more?.loadAll?.() }}>{t("x.loadAll")}</button>}
              {p.more.error !== undefined && <span className="x-list-error" role="alert">{p.more.error}</span>}
            </>
          )}
          {p.foot}
          {hints.length > 0 && (
            <span className="x-hints" aria-hidden="true">
              {hints.map((hint) => <span key={hint.label} className="x-hint">{hint.keys.map((key) => <kbd key={key} className="x-kbd">{key}</kbd>)} {hint.label}</span>)}
            </span>
          )}
        </div>
      )}
      </InRow.Provider>
    </div>
  )
}
