/**
 * The Tasks page (deployment feature `experience`): the task records agents wrote, one file each under
 * `/.mirabase/tasks/<yyyy-mm>/` (also below a member's root). A record is an ordinary file, so the page lists it like
 * any Entry (`GET /v2/entries?q=/.mirabase/tasks/`, a literal path filter a console session may read) and keeps only
 * the paths that are records. Opening one shows its Source chain: who wrote it, and where it was read.
 */
import { useEffect, useMemo, useState } from "react"

import type { Api } from "../api.ts"
import { useI18n } from "../i18n.ts"
import { knowledgeApi, taskOf } from "../knowledge-api.ts"
import type { Entry } from "../space-data.ts"
import { formatBytes } from "../snippets.ts"
import { keptRead, keptWrite } from "../kept.ts"
import { SpacePicker } from "../picker.tsx"
import { setCurrentSpace, useSpaces } from "../space-store.ts"
import { SpaceNotice } from "../space-notice.tsx"
import { ErrorNote, formatDateTime, PageHeader, Skeleton, StateBlock, useErrorText } from "../ui.tsx"
import { useChain } from "./SourceChain.tsx"

export type TaskRow = { readonly entry: Entry; readonly id: string; readonly month: string; readonly path: string }

/** The task records among listed Entries, newest month first; other files under the directory are left out. */
export function taskRows(entries: readonly Entry[]): readonly TaskRow[] {
  return entries.flatMap((entry) => {
    const path = entry.file?.path
    const task = path === undefined ? undefined : taskOf(path)
    return path === undefined || task === undefined ? [] : [{ entry, path, ...task }]
  }).sort((a, b) => b.month.localeCompare(a.month) || (b.entry.file?.modified_at ?? b.entry.updated_at).localeCompare(a.entry.file?.modified_at ?? a.entry.updated_at))
}

export function TaskTable({ rows }: { readonly rows: readonly TaskRow[] }) {
  const { t, language } = useI18n()
  const chain = useChain()
  return (
    <div className="table-wrap">
      <table className="table table-pick tasks-table">
        <thead><tr><th>{t("tasks.col.task")}</th><th>{t("tasks.col.month")}</th><th>{t("tasks.col.path")}</th><th className="num">{t("tasks.col.size")}</th><th>{t("tasks.col.written")}</th></tr></thead>
        <tbody>
          {rows.map((row) => {
            const open = () => { chain.open({ kind: "file", entryId: row.entry.id, label: row.path }) }
            return (
              <tr
                key={row.entry.id} tabIndex={0} onClick={open}
                onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open() } }}
              >
                <td><code>{row.id}</code></td>
                <td className="small nowrap">{row.month}</td>
                <td className="small prose"><code>{row.path}</code></td>
                <td className="num small nowrap">{row.entry.file === null ? "" : formatBytes(row.entry.file.size)}</td>
                <td className="small nowrap muted">{formatDateTime(row.entry.file?.modified_at ?? row.entry.updated_at, language)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

type KeptTasks = { readonly entries: readonly Entry[]; readonly cursor: string | undefined }

export function Tasks({ api }: { readonly api: Api }) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const client = useMemo(() => knowledgeApi(api), [api])
  // The shared list and current Space (`space-store.ts`): no second read of the Spaces before the records.
  const shared = useSpaces(api)
  const spaces = shared.spaces ?? []
  const spaceId = shared.current?.id
  // The last records read for this Space draw at once; the read behind them replaces them.
  const keptFor = (id: string | undefined) => (id === undefined ? undefined : keptRead<KeptTasks>(`tasks:${id}`))
  const [entries, setEntries] = useState<readonly Entry[]>(() => keptFor(spaceId)?.entries ?? [])
  const [cursor, setCursor] = useState<string | undefined>(() => keptFor(spaceId)?.cursor)
  const [loading, setLoading] = useState(() => spaceId !== undefined && keptFor(spaceId) === undefined)
  const [error, setError] = useState("")
  const read = (space: string, from: string | undefined) => {
    setLoading(true)
    setError("")
    client.tasks(space, from).then((page) => {
      setEntries((current) => {
        const next = from === undefined ? page.data : [...current, ...page.data]
        keptWrite(`tasks:${space}`, { entries: next, cursor: page.next_cursor })
        return next
      })
      setCursor(page.next_cursor)
    }, (caught: unknown) => { setError(errorText(caught)) }).finally(() => { setLoading(false) })
  }
  useEffect(() => {
    if (spaceId === undefined) return
    const kept = keptFor(spaceId)
    setEntries(kept?.entries ?? [])
    setCursor(kept?.cursor)
    read(spaceId, undefined)
  }, [spaceId])
  const noSpace = shared.spaces !== undefined && spaceId === undefined
  const spaceFailed = shared.spaces === undefined && shared.error !== undefined
  const rows = taskRows(entries)
  const settled = !loading && error === "" && !spaceFailed && !noSpace
  return (
    <>
      <PageHeader
        title={t("tasks.title")}
        action={spaces.length > 1 ? <SpacePicker spaces={spaces} current={shared.current} onChange={setCurrentSpace} /> : undefined}
      />
      <SpaceNotice api={api} shared={shared} />
      <ErrorNote>{error}</ErrorNote>
      {loading && rows.length === 0 && !spaceFailed && <TaskTableSkeleton />}
      {settled && rows.length === 0 && (
        <StateBlock title={t("tasks.empty")}>{t("tasks.empty.body")}</StateBlock>
      )}
      {rows.length > 0 && <TaskTable rows={rows} />}
      {(rows.length > 0 || cursor !== undefined) && (
        <div className="view-foot" role="status" aria-live="polite">
          <span>{t(cursor === undefined ? "tasks.total" : "tasks.loaded", { n: rows.length.toLocaleString("en-US") })}</span>
          {cursor !== undefined && spaceId !== undefined && (
            <button type="button" className="button button-small button-quiet" disabled={loading} onClick={() => { read(spaceId, cursor) }}>
              {t(loading ? "common.loading" : "common.more")}
            </button>
          )}
        </div>
      )}
    </>
  )
}

/** Rows held while the first read runs: the table's own shape, so the page does not jump when it arrives. */
function TaskTableSkeleton() {
  const { t } = useI18n()
  return (
    <div className="table-wrap" aria-hidden="true">
      <table className="table tasks-skeleton">
        <thead><tr><th>{t("tasks.col.task")}</th><th>{t("tasks.col.month")}</th><th>{t("tasks.col.path")}</th><th className="num">{t("tasks.col.size")}</th><th>{t("tasks.col.written")}</th></tr></thead>
        <tbody>
          {[0, 1, 2].map((row) => (
            <tr key={row}>
              <td><Skeleton width={180} /></td><td><Skeleton width={56} /></td><td><Skeleton width={240} /></td><td className="num"><Skeleton width={40} /></td><td><Skeleton width={96} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="visually-hidden" role="status">{t("common.loading")}</p>
    </div>
  )
}
