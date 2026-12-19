import { useCallback, useEffect, useState } from "react"

import type { AccountQueue, Api, Space } from "../api.ts"
import { localeOf, useI18n } from "../i18n.ts"
import { AppLink } from "../modules/kit/AppLink.tsx"
import { BUCKETS, fromSpaceSummary, waitText, type ProcessingSummary } from "../processing.ts"
import { useSpaces } from "../space-store.ts"
import { ErrorNote, IconButton, PageHeader, RefreshMark, Skeleton, StatusLabel, useErrorText } from "../ui.tsx"

/** Read again this often while the page is open: the queue moves by itself. */
const REFRESH_MS = 5_000
/** Spaces whose files are counted; more than this would be one request per Space on every refresh. */
const SPACE_ROWS = 20

type SpaceRow = { readonly space: Space; readonly summary: ProcessingSummary | undefined }

/**
 * The processing queue of the engine (local edition): how many jobs wait and run (`GET /v2/queue`), and for each Space
 * how many files are queued, in progress, searchable, indexed or failed (`GET /v2/spaces/{id}/processing`). One file's
 * steps and the button that processes it again are on the Files page, where the failed files are listed.
 */
export function Processing({ api }: { readonly api: Api }) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const { spaces } = useSpaces(api)
  const [queue, setQueue] = useState<AccountQueue | undefined>(undefined)
  const [rows, setRows] = useState<readonly SpaceRow[] | undefined>(undefined)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setBusy(true)
    try {
      setQueue(await api.queue())
      setError("")
    } catch (caught) {
      setError(errorText(caught))
    }
    if (spaces !== undefined) {
      const read = await Promise.all(spaces.slice(0, SPACE_ROWS).map(async (space): Promise<SpaceRow> => {
        try {
          return { space, summary: fromSpaceSummary(await api.spaceProcessing(space.id)) }
        } catch {
          return { space, summary: undefined }
        }
      }))
      setRows(read)
    }
    setBusy(false)
  }, [api, spaces, errorText])

  useEffect(() => {
    void load()
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load() }, REFRESH_MS)
    return () => { clearInterval(timer) }
  }, [load])

  const figures: readonly (readonly [string, string])[] = queue === undefined ? [] : [
    [t("processing.queued"), queue.queued.toLocaleString(localeOf(language))],
    [t("processing.running"), queue.running.toLocaleString(localeOf(language))],
    [t("processing.due"), queue.due.toLocaleString(localeOf(language))],
    [t("processing.delayed"), queue.delayed.toLocaleString(localeOf(language))],
    [t("processing.oldest"), waitText(t, queue.oldest_queued_seconds)],
    [t("processing.eta"), waitText(t, queue.eta_seconds)],
    [t("processing.limit"), queue.limit.toLocaleString(localeOf(language))],
  ]
  return (
    <>
      <PageHeader
        route="/processing"
        action={<IconButton label={t("processing.refresh")} busy={busy} onClick={() => { void load() }}><RefreshMark /></IconButton>}
      />
      <ErrorNote>{error}</ErrorNote>
      <section className="panel stack" aria-label={t("processing.queue")}>
        <h2 className="section-title">{t("processing.queue")}</h2>
        {queue === undefined && error === "" && <Skeleton height={48} />}
        {queue !== undefined && (
          <>
            <p>
              {queue.paused
                ? <StatusLabel tone="warning">{t("processing.paused")}</StatusLabel>
                : queue.queued + queue.running === 0
                  ? <StatusLabel tone="ok">{t("processing.idle")}</StatusLabel>
                  : <StatusLabel tone="active">{t("processing.running")}: {queue.running.toLocaleString(localeOf(language))}</StatusLabel>}
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {figures.map(([label]) => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    {figures.map(([label, value]) => (
                      <td key={label}>{value}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="small muted">{t("processing.waitHelp")}</p>
          </>
        )}
      </section>
      <section className="panel stack" aria-label={t("processing.files")}>
        <div className="row">
          <h2 className="section-title">{t("processing.files")}</h2>
          <AppLink href="/files?state=failed" className="button button-small button-quiet">{t("processing.viewFailed")}</AppLink>
        </div>
        {rows === undefined && <Skeleton height={48} />}
        {rows !== undefined && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("processing.space")}</th>
                  {BUCKETS.map((bucket) => <th key={bucket}>{t(`processing.col.${bucket}`)}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ space, summary }) => (
                  <tr key={space.id}>
                    <td>{space.name}</td>
                    {summary === undefined
                      ? <td colSpan={BUCKETS.length} className="muted">{t("processing.unknown")}</td>
                      : BUCKETS.map((bucket) => <td key={bucket}>{summary.counts[bucket].toLocaleString(localeOf(language))}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
