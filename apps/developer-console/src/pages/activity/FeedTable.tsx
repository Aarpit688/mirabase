/**
 * The feed of Activity: rows by time under a heading for each day. The shared `x/List.tsx` starts every row with the
 * record's name; here the time comes first and the days divide the rows, so the table is the page's own. It keeps the
 * list's behaviour: one tab stop, J K and the arrows move, Home and End jump, Enter opens (a second Enter moves into
 * the inspector), a click on the row opens it, and a row that leaves with the focus hands it to the tab stop.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"

import { localeOf, useI18n } from "../../i18n.ts"
import { useKeys } from "../../shell/keys.ts"
import { Skeleton, StateBlock } from "../../ui.tsx"
import { followLink } from "../../x/open.ts"
import { InRow } from "../../x/row-context.ts"
import type { BoardState } from "../../x/types.ts"
import { dayOf } from "./activity-model.ts"

export type FeedColumn<T> = {
  /** Names the cell for the style sheet: `x-act-c-<id>`. */
  readonly id: string
  readonly head: string
  readonly cell: (row: T) => ReactNode
  readonly align?: "end"
}

export type FeedMore = { readonly loaded: number; readonly load: (() => void) | undefined; readonly busy: boolean; readonly error: string | undefined }

function focusInspector(): boolean {
  const inspector = document.querySelector<HTMLElement>('[data-keys~="inspector"]')
  inspector?.focus()
  return inspector !== null
}

export function FeedTable<T extends { readonly id: string; readonly created_at: string }>(p: {
  readonly label: string
  /** The grid of the rows: `x-act-requests`, `x-act-changes`. */
  readonly className: string
  readonly columns: readonly FeedColumn<T>[]
  readonly rows: readonly T[]
  /** The address a row opens; `undefined` for a row with nothing to open. */
  readonly hrefOf: (row: T) => string | undefined
  readonly dayLabel: (at: string) => string
  readonly openId?: string | undefined
  readonly menuOf?: ((row: T) => ReactNode) | undefined
  readonly state: BoardState
  readonly more?: FeedMore | undefined
  /** What stands in the foot after the count. */
  readonly foot?: ReactNode
}) {
  const { t, language } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const { rows } = p
  // The tab stop is a record, not a place: new rows above it do not move it.
  const [focus, setFocus] = useState<{ readonly id: string | undefined; readonly index: number }>({ id: undefined, index: 0 })
  const kept = focus.id === undefined ? -1 : rows.findIndex((row) => row.id === focus.id)
  const at = kept >= 0 ? kept : Math.min(focus.index, Math.max(0, rows.length - 1))
  const stop = rows[at]?.id
  const rowNode = (id: string | undefined): HTMLElement | null => (id === undefined ? null : root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`) ?? null)

  // A row removed while it has the focus sends no event in every engine: the focus is then on the body.
  const within = useRef(false)
  useEffect(() => {
    const element = root.current
    if (element === null) return
    const enter = () => { within.current = true }
    const leave = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Node && !element.contains(event.relatedTarget)) within.current = false
      // The window lost the focus, or a click went to nothing: only a removed row leaves its element disconnected.
      else if (event.relatedTarget === null && event.target instanceof Node && event.target.isConnected) queueMicrotask(() => { if (event.target instanceof Node && event.target.isConnected) within.current = false })
    }
    element.addEventListener("focusin", enter)
    element.addEventListener("focusout", leave)
    return () => { element.removeEventListener("focusin", enter); element.removeEventListener("focusout", leave) }
  }, [])
  useLayoutEffect(() => {
    const active = document.activeElement
    if (!within.current || (active !== null && active !== document.body && active.isConnected)) return
    within.current = false
    rowNode(stop)?.focus()
  })

  const go = (index: number) => {
    const row = rows[Math.min(Math.max(0, index), rows.length - 1)]
    if (row === undefined) return
    setFocus({ id: row.id, index: rows.indexOf(row) })
    rowNode(row.id)?.focus()
  }
  const open = (row: T) => {
    if (row.id === p.openId && focusInspector()) return
    const href = p.hrefOf(row)
    if (href !== undefined) followLink(href)
  }
  const when = (run: (index: number, row: T) => void) => (event: KeyboardEvent): void | false => {
    if (!(event.target instanceof Element) || root.current?.contains(event.target) !== true || rows.length === 0) return false
    const id = event.target.closest<HTMLElement>("[data-row]")?.dataset["row"]
    const found = id === undefined ? -1 : rows.findIndex((row) => row.id === id)
    const index = found >= 0 ? found : at
    const row = rows[index]
    if (row !== undefined) run(index, row)
  }
  useKeys("list", {
    j: when((index) => { go(index + 1) }), ArrowDown: when((index) => { go(index + 1) }),
    k: when((index) => { go(index - 1) }), ArrowUp: when((index) => { go(index - 1) }),
    Home: when(() => { go(0) }), End: when(() => { go(rows.length - 1) }),
    Enter: when((_index, row) => { open(row) }),
  })

  const { state, more } = p
  const width = p.columns.length + (p.menuOf === undefined ? 0 : 1)
  const body: ReactNode[] = []
  let day = ""
  if (state.kind === "ready") {
    for (const [index, row] of rows.entries()) {
      const own = dayOf(row.created_at)
      if (own !== day) {
        day = own
        body.push(<tr key={`day-${own}`} role="row" className="x-act-day"><th role="rowheader" scope="rowgroup" colSpan={width}>{p.dayLabel(row.created_at)}</th></tr>)
      }
      const isOpen = row.id === p.openId
      body.push(
        <tr
          key={row.id} role="row" data-row={row.id} data-open={isOpen ? "true" : undefined} data-link={p.hrefOf(row) === undefined ? undefined : "true"} aria-selected={isOpen ? true : undefined}
          tabIndex={index === at ? 0 : -1}
          onFocus={(event) => { if (event.target === event.currentTarget) setFocus({ id: row.id, index }) }}
          onClick={(event) => {
            if (!(event.target instanceof Element) || event.target.closest("a, button, input, label, [role=menu]") !== null) return
            go(index)
            // A drag that marked text is not a click on the row.
            if (event.metaKey || event.ctrlKey || event.shiftKey || (getSelection()?.toString() ?? "") !== "") return
            open(row)
          }}
        >
          {p.columns.map((column) => <td key={column.id} role="gridcell" className={`x-act-c-${column.id}`} data-align={column.align}>{column.cell(row)}</td>)}
          {p.menuOf !== undefined && <td role="gridcell" className="x-cell-menu">{p.menuOf(row)}</td>}
        </tr>,
      )
    }
  }
  return (
    <div ref={root} className={`x-list x-act-feed ${p.className}`} data-keys="list" data-menu={p.menuOf === undefined ? undefined : "true"}>
      <InRow.Provider value={true}>
        <div className="x-list-scroll">
          <table role="grid" aria-label={p.label} aria-busy={state.kind === "loading" || more?.busy === true}>
            <thead role="rowgroup">
              <tr role="row">
                {p.columns.map((column) => <th key={column.id} role="columnheader" scope="col" className={`x-act-c-${column.id}`} data-align={column.align}>{column.head}</th>)}
                {p.menuOf !== undefined && <th role="columnheader" scope="col" className="x-cell-menu"><span className="visually-hidden">{t("common.actions")}</span></th>}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {body}
              {state.kind === "loading" && Array.from({ length: 10 }, (_, index) => (
                <tr key={index} className="x-row-pending" aria-hidden="true"><td><Skeleton height={10} width={`${String(24 + (index * 17) % 40)}%`} /></td></tr>
              ))}
            </tbody>
          </table>
          {state.kind === "empty" && <div className="x-list-state"><StateBlock title={state.title} action={state.action} /></div>}
          {state.kind === "denied" && <div className="x-list-state"><StateBlock tone="limited" title={state.title}>{state.body}</StateBlock></div>}
          {state.kind === "error" && (
            <div className="x-list-state">
              <StateBlock tone="error" title={state.title} action={state.retry === undefined ? undefined : <button type="button" className="x-button" onClick={state.retry}>{t("common.retry")}</button>}>
                {state.message}
              </StateBlock>
            </div>
          )}
        </div>
        {(more !== undefined || p.foot !== undefined || state.kind === "ready") && (
          <div className="x-list-foot" data-hints={more === undefined && p.foot === undefined ? "only" : undefined}>
            {more !== undefined && (
              <>
                <span data-testid="loaded">{t("x.loadedSome", { n: more.loaded.toLocaleString(localeOf(language)) })}</span>
                {/* Not `disabled` while busy: the button that was pressed keeps the focus. */}
                {more.load !== undefined && <button type="button" className="x-link" aria-disabled={more.busy ? true : undefined} onClick={() => { if (!more.busy) more.load?.() }}>{t("common.more")}</button>}
                {more.error !== undefined && <span className="x-list-error" role="alert">{more.error}</span>}
              </>
            )}
            {p.foot}
            {state.kind === "ready" && rows.length > 0 && (
              <span className="x-hints" aria-hidden="true">
                <span className="x-hint"><kbd className="x-kbd">↑</kbd> <kbd className="x-kbd">↓</kbd> {t("x.hint.move")}</span>
                <span className="x-hint"><kbd className="x-kbd">↵</kbd> {t("x.hint.open")}</span>
              </span>
            )}
          </div>
        )}
      </InRow.Provider>
    </div>
  )
}
