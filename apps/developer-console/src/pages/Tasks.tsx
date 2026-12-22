/**
 * The Tasks page (deployment feature `experience`): the task records agents wrote, one file each under
 * `/.mirabase/tasks/<yyyy-mm>/` (also below a member's root). A record is an ordinary file, so the page lists it like
 * any Entry (`GET /v2/entries?q=/.mirabase/tasks/`, a literal path filter a console session may read) and keeps only
 * the paths that are records. A record's id opens its Sources drawer: who wrote it, its path, and where it was read.
 *
 * The listing matches the path text, so a page of it can hold no record at all; the page then reads on (a few pages at
 * most) before it says so. The record's own fields (prompt, agent, result, files changed) need the server to return
 * them with the listing; until then the table shows the id, size and time.
 */
import { useEffect, useMemo, useRef, useState } from "react"

import { managesTeam, type Api, type Session } from "../api.ts"
import { localeOf, useI18n } from "../i18n.ts"
import { knowledgeApi, taskOf, type KnowledgeApi } from "../knowledge-api.ts"
import type { Entry } from "../space-data.ts"
import { formatBytes } from "../snippets.ts"
import { keptRead, keptWrite } from "../kept.ts"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { GetStartedEmpty } from "../modules/kit/GetStartedEmpty.tsx"
import { SpaceMeta } from "../picker.tsx"
import { useBareSpace } from "../space-content.ts"
import { loadSpaces, setCurrentSpace, useSpaces } from "../space-store.ts"
import { DocsLink, ErrorNote, ErrorState, PageHeader, Skeleton, StateBlock, Time, useOverflowMark } from "../ui.tsx"
import { useChain } from "./SourceChain.tsx"

export type TaskRow = { readonly entry: Entry; readonly id: string; readonly month: string; readonly path: string; readonly written: string }

/** Pages read in a row while they hold no record, before the page says none were found in what it read. */
export const TASK_SCAN_PAGES = 5

const writtenOf = (entry: Entry): string => entry.file?.modified_at ?? entry.updated_at

/** The task records among listed Entries, last written first; other files under the directory are left out. */
export function taskRows(entries: readonly Entry[]): readonly TaskRow[] {
  return entries.flatMap((entry) => {
    const path = entry.file?.path
    const task = path === undefined ? undefined : taskOf(path)
    return path === undefined || task === undefined ? [] : [{ entry, path, written: writtenOf(entry), ...task }]
  }).sort((a, b) => b.written.localeCompare(a.written) || b.id.localeCompare(a.id))
}

export function TaskTable({ rows }: { readonly rows: readonly TaskRow[] }) {
  const { t, language } = useI18n()
  const chain = useChain()
  const scroll = useOverflowMark()
  return (
    <div ref={scroll} className="table-wrap table-scroll">
      <table className="table tasks-table">
        <thead><tr><th>{t("tasks.col.task")}</th><th className="num tasks-size">{t("tasks.col.size")}</th><th>{t("tasks.col.written")}</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.entry.id}>
              <td>
                <button
                  type="button" className="text-link tasks-open" title={t("tasks.showSources")}
                  onClick={() => { chain.open({ kind: "file", entryId: row.entry.id, label: row.path }) }}
                >
                  <code>{row.id}</code>
                </button>
              </td>
              <td className="num small nowrap tasks-size">{row.entry.file === null ? "" : formatBytes(row.entry.file.size, language)}</td>
              <td className="small nowrap muted"><Time value={row.written} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type KeptTasks = { readonly entries: readonly Entry[]; readonly cursor: string | undefined }

/**
 * Reads from `cursor` on; while pages hold no record and there is more, reads on, `TASK_SCAN_PAGES` pages at most.
 */
export async function readTaskPages(client: Pick<KnowledgeApi, "tasks">, space: string, cursor: string | undefined): Promise<KeptTasks> {
  const entries: Entry[] = []
  let next = cursor
  for (let page = 0; page < TASK_SCAN_PAGES; page += 1) {
    const read = await client.tasks(space, next)
    entries.push(...read.data)
    next = read.next_cursor
    if (next === undefined || taskRows(read.data).length > 0) break
  }
  return { entries, cursor: next }
}

export function Tasks({ api, session }: { readonly api: Api; readonly session: Session }) {
  const { t, language } = useI18n()
  const client = useMemo(() => knowledgeApi(api), [api])
  // The shared list and current Space (`space-store.ts`): no second read of the Spaces before the records.
  const shared = useSpaces(api)
  const spaceId = shared.current?.id
  const noSpaces = shared.spaces !== undefined && shared.spaces.length === 0
  // The last records read for this Space draw at once; the read behind them replaces them.
  const keptFor = (id: string | undefined) => (id === undefined ? undefined : keptRead<KeptTasks>(`tasks:${id}`))
  const [entries, setEntries] = useState<readonly Entry[]>(() => keptFor(spaceId)?.entries ?? [])
  const [cursor, setCursor] = useState<string | undefined>(() => keptFor(spaceId)?.cursor)
  const [loading, setLoading] = useState(() => spaceId !== undefined && keptFor(spaceId) === undefined)
  const [error, setError] = useState<unknown>(undefined)
  const reading = useRef(0)
  const read = (space: string, from: string | undefined) => {
    const ticket = reading.current + 1
    reading.current = ticket
    setLoading(true)
    setError(undefined)
    readTaskPages(client, space, from).then((page) => {
      if (reading.current !== ticket) return
      setEntries((current) => {
        const next = from === undefined ? page.entries : [...current, ...page.entries]
        keptWrite(`tasks:${space}`, { entries: next, cursor: page.cursor })
        return next
      })
      setCursor(page.cursor)
    }, (caught: unknown) => { if (reading.current === ticket) setError(caught) }).finally(() => { if (reading.current === ticket) setLoading(false) })
  }
  useEffect(() => {
    if (spaceId === undefined) return
    const kept = keptFor(spaceId)
    setEntries(kept?.entries ?? [])
    setCursor(kept?.cursor)
    read(spaceId, undefined)
  }, [spaceId])
  const spaceFailed = shared.spaces === undefined && shared.error !== undefined
  const bare = useBareSpace(api, spaceId)
  const rows = taskRows(entries)
  const settled = !loading && error === undefined && !spaceFailed && spaceId !== undefined
  let body
  if (noSpaces) {
    body = (
      <StateBlock title={t("quickstart.noSpace")} action={<NextLink href="/spaces">{t("ctx.noSpaces.create")}</NextLink>}>
        {t("tasks.noSpaces.body")}
      </StateBlock>
    )
  } else if (rows.length > 0) {
    body = <div aria-busy={loading || undefined}><TaskTable rows={rows} /></div>
  } else if (settled && cursor === undefined && bare === true) {
    body = <GetStartedEmpty title={t("empty.tasks.title")} lead={t("tasks.empty.body")} manages={managesTeam(session)} />
  } else if (settled && cursor === undefined && bare !== undefined) {
    body = (
      <StateBlock
        title={t("empty.tasks.title")}
        action={<><DocsLink path="/skills#install">{t("tasks.empty.setup")}</DocsLink><NextLink href="/quickstart">{t("tasks.empty.connect")}</NextLink></>}
      >
        {t("tasks.empty.body")}
      </StateBlock>
    )
  } else if (!spaceFailed && error === undefined && (loading || spaceId === undefined || bare === undefined)) {
    body = <TaskTableSkeleton />
  } else {
    body = null
  }
  return (
    <>
      <PageHeader route="/tasks" space={<SpaceMeta spaces={shared.spaces} current={shared.current} failed={shared.error !== undefined} onChange={setCurrentSpace} />} />
      {spaceFailed
        ? <ErrorState error={shared.error} onRetry={() => { loadSpaces(api, { force: true }).catch(() => undefined) }} />
        : <ErrorNote error={error} />}
      {body}
      {!noSpaces && cursor !== undefined && (
        <div className="view-foot" role="status" aria-live="polite">
          <span>{rows.length === 0 ? t("tasks.scanned") : t("tasks.loaded", { n: rows.length.toLocaleString(localeOf(language)) })}</span>
          {spaceId !== undefined && (
            <button type="button" className="button button-small button-quiet" disabled={loading} aria-busy={loading || undefined} onClick={() => { read(spaceId, cursor) }}>
              {t("common.more")}
            </button>
          )}
        </div>
      )}
      {!noSpaces && cursor === undefined && rows.length > 0 && (
        <div className="view-foot" role="status" aria-live="polite"><span>{t("tasks.total", { n: rows.length.toLocaleString(localeOf(language)) })}</span></div>
      )}
    </>
  )
}

/** Rows held while the first read runs: the table's own shape, so the page does not jump when it arrives. */
function TaskTableSkeleton() {
  const { t } = useI18n()
  const scroll = useOverflowMark()
  return (
    <div ref={scroll} className="table-wrap table-scroll" aria-hidden="true">
      <table className="table tasks-skeleton">
        <thead><tr><th>{t("tasks.col.task")}</th><th className="num tasks-size">{t("tasks.col.size")}</th><th>{t("tasks.col.written")}</th></tr></thead>
        <tbody>
          {[0, 1, 2].map((row) => (
            <tr key={row}>
              <td><Skeleton width={220} /></td><td className="num tasks-size"><Skeleton width={40} /></td><td><Skeleton width={96} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="visually-hidden" role="status">{t("common.loading")}</p>
    </div>
  )
}
