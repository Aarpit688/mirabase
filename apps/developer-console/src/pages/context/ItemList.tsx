/**
 * What was sent, in its order; with Compare, one column per budget. A click or an arrow marks a row, and its lines in
 * the prompt text; Enter opens its details. Under the rows: why items are missing, and what a larger budget adds.
 */
import { useId, useMemo, useRef, useState, type ReactNode } from "react"

import { useI18n, useStrings } from "../../i18n.ts"
import { useLayerText } from "../../layers/strings.ts"
import { useKeys } from "../../shell/keys.ts"
import { Skeleton } from "../../ui.tsx"
import { reasonOfError } from "../../x/errors.ts"
import { onLinkClick, recordHref } from "../../x/open.ts"
import { shownPath } from "../../x/paths.ts"
import { num, oneLine } from "./format.ts"
import { findRow, markOf, missingFrom, rowsOf, type Mark, type SentRow } from "./pack.ts"
import { causeOf } from "./request.ts"
import type { BudgetRun } from "./runs.ts"
import { missingText, SourceTable } from "./SourceTable.tsx"
import { CONTEXT_STRINGS } from "./strings.ts"

export type { BudgetRun } from "./runs.ts"

export type ItemListProps = {
  /** The main budget's run first. */
  readonly runs: readonly BudgetRun[]
  readonly spaceId: string | undefined
  /** The mark (`c1`, `m1`) of the marked item: its lines are marked in the prompt text. */
  readonly marked: string | undefined
  readonly onMark: (id: string | undefined) => void
  /** The focus came to a row, by Tab or because something else gave it back: the row is marked, and nothing else moves. */
  readonly onFocusRow: (id: string) => void
  /** Opens the details of an item over the prompt text. */
  readonly onOpen: (id: string) => void
  /** A click opens the details at once: on a phone the prompt text is out of sight. */
  readonly opens?: boolean
  /** Runs one budget again; absent while others still run. */
  readonly onRetry?: ((budget: number) => void) | undefined
}

const SKELETON_ROWS = 6

/** Where a row leads: a memory's or a file's own page. */
export function rowHref(row: SentRow, spaceId: string | undefined): string | undefined {
  const space = row.spaceId ?? spaceId
  if (row.memoryId !== undefined) return recordHref({ kind: "memory", id: row.memoryId }, space)
  if (row.entryId === undefined) return undefined
  return recordHref({ kind: row.kind === "memory" ? "memory" : "file", id: row.entryId }, space)
}

/** The place of a row in words: its path, its web address, else its title. */
export const rowPlace = (row: SentRow): string | undefined => {
  const place = row.path === undefined ? row.item?.url ?? row.title : shownPath(row.path)
  return place === "" ? undefined : place
}

function MarkCell({ mark }: { readonly mark: Mark | undefined }) {
  const s = useStrings(CONTEXT_STRINGS)
  if (mark === undefined) return <td className="x-ctx-mark" aria-hidden="true" />
  return <td className="x-ctx-mark"><i data-mark={mark} aria-hidden="true" /><span className="visually-hidden">{s(`mark.${mark}`)}</span></td>
}

function Fold({ title, note, children }: { readonly title: string; readonly note: string; readonly children: ReactNode }) {
  const id = useId()
  const [open, setOpen] = useState(true)
  return (
    <section className="x-ctx-fold">
      <h2>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => { setOpen((now) => !now) }}>
          <i className="x-icon" data-icon={open ? "down" : "right"} data-size="10" aria-hidden="true" /><span className="x-ctx-fold-title">{title}</span><span className="x-ctx-fold-note">{note}</span>
        </button>
      </h2>
      <div id={id} hidden={!open}>{children}</div>
    </section>
  )
}

export function ItemList({ runs, spaceId, marked, onMark, onFocusRow, onOpen, opens = false, onRetry }: ItemListProps) {
  const { t, language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const { l } = useLayerText()
  const body = useRef<HTMLTableSectionElement>(null)
  const main = runs[0]
  // The columns stand from the smallest budget to the largest; the main one is in ink.
  const columns = useMemo(() => [...runs].sort((a, b) => a.budget - b.budget), [runs])
  const rowsByBudget = useMemo(() => new Map(runs.flatMap((run) => (run.state === "done" ? [[run.budget, rowsOf(run.pack)] as const] : []))), [runs])
  const comparing = runs.length > 1
  const rows = main === undefined ? [] : rowsByBudget.get(main.budget) ?? []
  const loading = main?.state === "running" || main?.state === "waiting"
  const done = main?.state === "done" ? main : undefined

  const move = (to: number) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, to))]
    if (row === undefined) return
    onMark(row.id)
    body.current?.querySelector<HTMLElement>(`[data-row="${row.id}"]`)?.focus()
  }
  const here = () => {
    const focused = document.activeElement?.closest("[data-row]")?.getAttribute("data-row")
    return rows.findIndex((row) => row.id === (focused ?? marked))
  }
  useKeys("list", {
    j: () => { move(here() + 1) }, ArrowDown: () => { move(here() + 1) }, k: () => { move(here() - 1) }, ArrowUp: () => { move(here() - 1) },
    Home: () => { move(0) }, End: () => { move(rows.length - 1) },
    Enter: () => { const row = rows[here()]; if (row === undefined) return false; onMark(row.id); onOpen(row.id) },
  })

  const marksOf = (row: SentRow, own: readonly SentRow[]) => {
    const found = columns.map((column) => { const other = rowsByBudget.get(column.budget); return other === undefined ? undefined : { row: findRow(row, other, own) } })
    const largest = found.findLast((item) => item?.row !== undefined)?.row
    return columns.map((column, index) => { const item = found[index]; return <MarkCell key={column.budget} mark={item === undefined ? undefined : markOf(item.row, largest)} /> })
  }
  const stop = rows.some((row) => row.id === marked) ? marked : rows[0]?.id
  const line = (row: SentRow, rank: string, own: readonly SentRow[], live: boolean) => {
    const place = rowPlace(row)
    const href = rowHref(row, spaceId)
    return (
      <tr
        key={row.id} {...(live ? { "data-row": row.id, tabIndex: row.id === stop ? 0 : -1, "aria-current": row.id === marked ? "true" as const : undefined, onFocus: () => { if (row.id !== marked) onFocusRow(row.id) } } : { "data-out": "true" })}
        onClick={live ? (event) => { if (event.target instanceof Element && event.target.closest("a") !== null) return; onMark(row.id); if (opens) onOpen(row.id) } : undefined}
      >
        <td className="x-ctx-rank">{rank}</td>
        <td><span className="x-tag">{s(`tag.${row.kind}`)}</span></td>
        <td className="x-ctx-text">
          <span className="x-ctx-line">{oneLine(row.text)}</span>
          <span className="x-ctx-place">
            {place !== undefined && (href === undefined ? <span>{place}</span> : <a href={href} tabIndex={-1} title={place} onClick={onLinkClick}>{place}</a>)}
            {row.detail !== "full" && <span className="x-ctx-form">{l(row.detail === "card" ? "cx.detail.card" : "cx.detail.pointer")}</span>}
            {row.item?.freshness !== undefined && <span className="x-ctx-form">{s(row.item.index_failed === true ? "index.failed" : "index.pending")}</span>}
          </span>
        </td>
        <td className="x-ctx-tokens">≈{num(row.tokens, language)}</td>
        {comparing && marksOf(row, own)}
      </tr>
    )
  }
  const total = (run: BudgetRun) => {
    if (run.state === "done") return num(run.pack.tokens_used, language)
    if (run.state === "running" || run.state === "waiting") return <><Skeleton width={28} height={10} /><span className="visually-hidden">{t("common.loading")}</span></>
    return <><span aria-hidden="true">–</span><span className="visually-hidden">{s("mark.stopped")}</span></>
  }
  const failed = comparing ? runs.filter((run) => run.state === "failed" && run !== main) : []
  const stopped = comparing && done !== undefined && onRetry !== undefined ? runs.filter((run) => run.state === "stopped") : []
  const larger = done === undefined ? [] : columns.flatMap((column) => {
    const other = rowsByBudget.get(column.budget)
    if (column.budget <= done.budget || other === undefined) return []
    const extra = missingFrom(rows, other)
    return extra.length === 0 ? [] : [{ budget: column.budget, extra, own: other }]
  })
  const omitted = done?.pack.omitted
  return (
    <div className="x-ctx-list" data-keys="list" data-compare={comparing ? String(columns.length) : undefined}>
      <table aria-busy={loading ? true : undefined} aria-label={s("head.sent")}>
        <thead>
          <tr>
            <th scope="col">#</th><th scope="col">{s("head.kind")}</th><th scope="col"><span>{s("head.sent")} · {s("head.source")}</span></th>
            <th scope="col" className="x-ctx-tokens" title={s("head.estimated")}>{s("head.tokens")}<span className="visually-hidden"> ({s("head.estimated")})</span></th>
            {comparing && columns.map((column) => <th key={column.budget} scope="col" className="x-ctx-mark" data-main={column === main ? "true" : undefined}>{num(column.budget, language)}</th>)}
          </tr>
          {comparing && (
            <tr className="x-ctx-total">
              <td /><td />
              <th scope="row"><div className="x-ctx-total-line"><span>{s("total")}</span><span className="x-ctx-key" aria-hidden="true">{(["full", "cut", "out"] as const).map((mark) => <span key={mark}>{s(`mark.${mark}`)}<i data-mark={mark} /></span>)}</span></div></th>
              <td />
              {columns.map((column) => <td key={column.budget} className="x-ctx-mark x-num" data-main={column === main ? "true" : undefined}>{total(column)}</td>)}
            </tr>
          )}
        </thead>
        <tbody ref={body}>
          {loading && Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <tr key={index} aria-hidden="true"><td /><td><Skeleton width={48} height={14} /></td><td className="x-ctx-text"><Skeleton width={`${String(82 - (index % 3) * 14)}%`} height={11} /><Skeleton width="30%" height={9} /></td><td />{comparing && columns.map((column) => <td key={column.budget} />)}</tr>
          ))}
          {rows.map((row, index) => line(row, String(index + 1), rows, true))}
        </tbody>
      </table>
      {[...failed, ...stopped].map((run) => (
        <p key={run.budget} className="x-ctx-note" role={run.state === "failed" ? "alert" : undefined} data-tone={run.state === "failed" ? "bad" : undefined}>
          {s("compare.failed", { budget: num(run.budget, language), why: run.state === "failed" ? reasonOfError(causeOf(run.error), t, language) : s("mark.stopped") })}
          {onRetry !== undefined && <> <button type="button" className="x-link" onClick={() => { onRetry(run.budget) }}>{run.state === "failed" ? t("common.retry") : s("run")}</button></>}
        </p>
      ))}
      {done !== undefined && omitted !== undefined && omitted.count > 0 && (
        <Fold title={s("missing")} note={missingText(s, omitted.count, omitted.max_score, language)}>
          <SourceTable sources={done.pack.route.sources ?? []} rules={done.pack.route.rules_fired} />
        </Fold>
      )}
      {done !== undefined && larger.map(({ budget, extra, own }) => (
        <Fold key={budget} title={s("inNot", { a: num(budget, language), b: num(done.budget, language) })} note={num(extra.length, language)}>
          <table><tbody>{extra.map((row) => line(row, "–", own, false))}</tbody></table>
        </Fold>
      ))}
    </div>
  )
}
