/**
 * The Learned tab of a file: the Entry's summary, then one row per statement or table learned from it, newest first,
 * 50 per `Load more`. A row opens the fact, table or memory in the same inspector (crumb `‹ pricing.md`); its quote
 * is read there, never per row here. Where the file's text cannot be read, the line under the list says so.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import type { Api } from "../../api.ts"
import { useI18n, useStrings, lookup } from "../../i18n.ts"
import { knowledgeApi, type Dossier } from "../../knowledge-api.ts"
import type { Entry, Memory } from "../../space-data.ts"
import { exactly, tallyText } from "../../tally.ts"
import { Skeleton, useErrorText } from "../../ui.tsx"
import { hrefOf, onLinkClick, type OpenRef } from "../../x/open.ts"
import { StageMeter } from "../../x/StageMeter.tsx"
import { StateMark } from "../../x/StateMark.tsx"
import { summaryLine } from "./files-model.ts"
import { FILES_STRINGS } from "./strings.ts"

/** The statements a person opened from a file's Learned tab, newest last: the Content tab marks their quotes. */
const opened = new Map<string, readonly string[]>()
export const OPENED_MAX = 8
export function rememberOpened(fileId: string, memoryId: string): void {
  opened.set(fileId, [...(opened.get(fileId) ?? []).filter((id) => id !== memoryId), memoryId].slice(-OPENED_MAX))
}
export const openedOf = (fileId: string): readonly string[] => opened.get(fileId) ?? []

export type LearnedRef = Pick<OpenRef, "kind" | "id">

/** How a memory's state is said on its row: only what differs from "in effect". */
export function learnedState(memory: Pick<Memory, "status" | "valid_to">): "review" | "replaced" | "rejected" | undefined {
  if (memory.status === "candidate") return "review"
  if (memory.status === "rejected") return "rejected"
  return memory.status === "superseded" || memory.valid_to !== undefined ? "replaced" : undefined
}

export function LearnedTab({ api, entry, dossier, mapped, noRead, keep, onRows }: {
  readonly api: Api
  readonly entry: Entry
  /** `undefined` while it is read, `null` where there is none. */
  readonly dossier: Dossier | null | undefined
  /** The deployment has the knowledge map: a statement opens as a fact, and the file's tables are listed. */
  readonly mapped: boolean
  /** The file's text cannot be read here: the line under the list says so. */
  readonly noRead: boolean
  readonly keep: URLSearchParams
  /** Told the rows in order, for Previous and Next in the record opened from one. */
  readonly onRows: (refs: readonly LearnedRef[]) => void
}) {
  const s = useStrings(FILES_STRINGS)
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const [list, setList] = useState<{ readonly items: readonly Memory[]; readonly next: string | undefined; readonly state: "loading" | "ready" | "error"; readonly error?: unknown; readonly moreError?: unknown; readonly busy: boolean }>(
    { items: [], next: undefined, state: "loading", busy: false })
  const now = useRef(list)
  now.current = list
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    setList({ items: [], next: undefined, state: "loading", busy: false })
    knowledgeApi(api).memoriesOf(entry.id).then(
      (page) => { if (live) setList({ items: page.data, next: page.next_cursor, state: "ready", busy: false }) },
      (error: unknown) => { if (live) setList({ items: [], next: undefined, state: "error", error, busy: false }) },
    )
    return () => { live = false }
  }, [api, entry.id, round])
  const more = useCallback(() => {
    const have = now.current
    if (have.next === undefined || have.busy) return
    setList({ ...have, busy: true })
    knowledgeApi(api).memoriesOf(entry.id, have.next).then(
      (page) => {
        const seen = new Set(have.items.map((memory) => memory.id))
        setList({ items: [...have.items, ...page.data.filter((memory) => !seen.has(memory.id))], next: page.next_cursor, state: "ready", busy: false })
      },
      (error: unknown) => { setList({ ...have, busy: false, moreError: error }) },
    )
  }, [api, entry.id])

  const memories = useMemo(() => [...list.items].sort((a, b) => b.created_at.localeCompare(a.created_at)), [list.items])
  const tables = mapped ? dossier?.processing.outputs.tables ?? [] : []
  const refs = useMemo((): readonly LearnedRef[] => [
    ...tables.map((_table, index): LearnedRef => ({ kind: "table", id: `${entry.id}:${String(index)}` })),
    ...memories.map((memory): LearnedRef => ({ kind: mapped ? "fact" : "memory", id: memory.id })),
  ], [tables.length, memories, mapped, entry.id])
  const told = useRef(onRows)
  told.current = onRows
  useEffect(() => { told.current(refs) }, [refs])

  const summary = summaryLine(entry.summary)
  const from = `file:${entry.id}`
  const href = (ref: LearnedRef): string => hrefOf("/files", { kind: ref.kind, id: ref.id, from }, keep)
  const busy = entry.knowledge.state === "readable" || entry.knowledge.state === "searchable"
  const none = list.state === "ready" && memories.length === 0 && tables.length === 0
  const n = (value: number): string => tallyText(exactly(value), language)
  return (
    <div className="x-f-learned">
      {summary !== "" && <p className="x-f-summary">{summary}</p>}
      {list.state === "loading" && <div aria-busy="true"><Skeleton height={12} width="72%" /><Skeleton height={12} width="56%" /><Skeleton height={12} width="64%" /></div>}
      {list.state === "error" && (
        <p className="x-f-note" role="alert">{s("f.learned.failed")} {errorText(list.error)} <button type="button" className="x-link" onClick={() => { setRound((value) => value + 1) }}>{t("common.retry")}</button></p>
      )}
      {none && (busy
        ? <p className="x-f-note"><StageMeter step={entry.knowledge.state === "readable" ? 1 : 2} label={t(entry.knowledge.state === "readable" ? "proc.parsing" : "proc.searchable")} note={s("f.learned.busy")} /></p>
        : <p className="x-f-note">{s("f.learned.none")}</p>)}
      {list.state === "ready" && !none && (
        <ul className="x-f-rows" aria-label={s("f.tab.learned")}>
          {tables.map((table, index) => (
            <li key={`table-${String(index)}`}>
              <a className="x-f-row" href={href({ kind: "table", id: `${entry.id}:${String(index)}` })} onClick={onLinkClick}>
                <span className="x-f-row-tag"><span className="x-tag">{t("x.kind.table")}</span></span>
                <span className="x-f-row-text">{s("f.learned.table", { name: table.sheet ?? s("f.learned.sheet", { n: index + 1 }), rows: t("parsed.rows", { n: n(table.rows) }), columns: t("parsed.columns", { n: n(table.columns) }) })}</span>
              </a>
            </li>
          ))}
          {memories.map((memory) => {
            const state = learnedState(memory)
            return (
              <li key={memory.id}>
                <a
                  className="x-f-row" data-state={state} href={href({ kind: mapped ? "fact" : "memory", id: memory.id })}
                  onClick={(event) => { rememberOpened(entry.id, memory.id); onLinkClick(event) }}
                >
                  <span className="x-f-row-tag"><span className="x-tag">{lookup(language, `mkind.${memory.kind}`, memory.kind)}</span></span>
                  <span className="x-f-row-text">{memory.text}</span>
                  {state !== undefined && <span className="x-f-row-state"><StateMark state={state} /></span>}
                </a>
              </li>
            )
          })}
        </ul>
      )}
      {list.next !== undefined && (
        <p className="x-f-more">
          {list.moreError !== undefined && <span className="x-f-bad" role="alert">{errorText(list.moreError)} </span>}
          <button type="button" className="x-link" disabled={list.busy} onClick={more}>{list.moreError === undefined ? t("common.more") : t("common.retry")}</button>
        </p>
      )}
      {noRead && <p className="x-f-note x-f-noread">{s("f.noRead")}</p>}
    </div>
  )
}
