/**
 * The processing queue of an edition that has one: how many jobs wait and run (`GET /v2/queue`), and how far the files
 * of each Space are (`GET /v2/spaces/{id}/processing`). Read every five seconds while the tab is in sight.
 */
import { useCallback, useEffect, useRef, useState } from "react"

import { ApiError, type AccountQueue, type Space } from "../../api.ts"
import { localeOf, useI18n, useStrings } from "../../i18n.ts"
import { BUCKETS, fromSpaceSummary, waitText, type ProcessingSummary } from "../../processing.ts"
import { useSpaces } from "../../space-store.ts"
import { Skeleton, StateBlock } from "../../ui.tsx"
import { reasonOfError } from "../../x/errors.ts"
import { FilterBar } from "../../x/FilterBar.tsx"
import { onLinkClick } from "../../x/open.ts"
import { PageBar } from "../../x/PageBar.tsx"
import type { PageProps } from "../../x/types.ts"
import { clockText, ViewSwitch } from "./shared.tsx"
import { ACTIVITY_STRINGS } from "./strings.ts"

export const QUEUE_MS = 5_000
/** Spaces whose files are counted: each is a request of its own on every refresh. */
const SPACE_ROWS = 20

export function QueueView({ api, absent = false }: PageProps & {
  /** This edition has no queue: say so (an address of another edition). */
  readonly absent?: boolean
}) {
  const s = useStrings(ACTIVITY_STRINGS)
  return (
    <>
      <PageBar title={s("title")} />
      <FilterBar right={<ViewSwitch view="queue" />} />
      {absent ? <div className="x-list-state"><StateBlock title={s("q.none")} /></div> : <Queue api={api} />}
    </>
  )
}

function Queue({ api }: Pick<PageProps, "api">) {
  const s = useStrings(ACTIVITY_STRINGS)
  const { t, language } = useI18n()
  const { spaces } = useSpaces(api)
  const [queue, setQueue] = useState<{ readonly value: AccountQueue; readonly at: string } | undefined>(undefined)
  const [counts, setCounts] = useState<ReadonlyMap<string, ProcessingSummary | undefined> | undefined>(undefined)
  const [error, setError] = useState<unknown>(undefined)
  const list = useRef<readonly Space[]>([])
  list.current = spaces?.slice(0, SPACE_ROWS) ?? []
  const ids = list.current.map((space) => space.id).join(" ")
  /** A slow answer is waited for, so that reads never pile up; one that was asked for meanwhile follows it. */
  const running = useRef<"no" | "yes" | "again">("no")

  const read = useCallback(async (): Promise<void> => {
    if (running.current !== "no") return
    running.current = "yes"
    await Promise.all([
      api.queue().then((value) => { setQueue({ value, at: new Date().toISOString() }); setError(undefined) }, (caught: unknown) => { setError(caught) }),
      Promise.all(list.current.map(async (space) => [space.id, await api.spaceProcessing(space.id).then((body) => fromSpaceSummary(body), () => undefined)] as const))
        .then((rows) => { if (rows.length > 0) setCounts(new Map(rows)) }),
    ])
    const again = (running.current as "yes" | "again") === "again"
    running.current = "no"
    if (again) await read()
  }, [api])
  useEffect(() => {
    // The Spaces arrived while a read without them is on its way: they are not left for the next tick.
    if (running.current === "no") void read()
    else running.current = "again"
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") void read() }, QUEUE_MS)
    return () => { clearInterval(timer) }
  }, [read, ids])

  const number = (n: number): string => n.toLocaleString(localeOf(language))
  const value = queue?.value
  const reason = error === undefined ? undefined : reasonOfError(error, t, language)
  const figures: readonly (readonly [string, string])[] = value === undefined ? [] : [
    [t("processing.queued"), number(value.queued)], [t("processing.running"), number(value.running)], [t("processing.due"), number(value.due)], [t("processing.delayed"), number(value.delayed)],
    [t("processing.oldest"), waitText(t, value.oldest_queued_seconds)], [t("processing.eta"), waitText(t, value.eta_seconds)], [t("processing.limit"), number(value.limit)],
  ]
  if (value === undefined && error instanceof ApiError && error.status === 404) return <div className="x-list-state"><StateBlock title={s("q.none")} /></div>
  return (
    <div className="x-act-queue">
      {value === undefined && reason !== undefined && (
        <StateBlock tone="error" title={s("q.failed")} action={<button type="button" className="x-button" onClick={() => { void read() }}>{t("common.retry")}</button>}>{reason}</StateBlock>
      )}
      {value === undefined && reason === undefined && <Skeleton height={48} />}
      {value !== undefined && (
        <section aria-label={t("processing.queue")}>
          {value.paused && <p className="x-act-bad">{t("processing.paused")}</p>}
          {!value.paused && value.queued + value.running === 0 && <p>{t("processing.idle")}</p>}
          {reason !== undefined && queue !== undefined && <p className="x-act-bad" role="alert">{s("q.stale", { time: clockText(queue.at, language), reason })}</p>}
          <dl className="x-act-figures">{figures.map(([label, figure]) => <div key={label}><dt>{label}</dt><dd>{figure}</dd></div>)}</dl>
          <p className="x-act-help">{t("processing.waitHelp")}</p>
        </section>
      )}
      <section className="x-act-sec" aria-label={t("processing.files")}>
        <h3><span aria-hidden="true">/ </span>{t("processing.files")}{spaces !== undefined && spaces.length > SPACE_ROWS && <span className="x-act-sec-n"> {s("q.some", { n: SPACE_ROWS, m: number(spaces.length) })}</span>}</h3>
        {spaces === undefined ? <Skeleton height={48} /> : spaces.length === 0 ? <p className="x-act-help">{s("q.noSpaces")}</p> : (
          <div className="x-act-spaces">
            <table>
              <thead><tr><th scope="col">{t("processing.space")}</th>{BUCKETS.map((bucket) => <th key={bucket} scope="col">{t(`processing.col.${bucket}`)}</th>)}</tr></thead>
              <tbody>
                {list.current.map((space) => {
                  const summary = counts?.get(space.id)
                  const failed = summary?.counts.failed ?? 0
                  return (
                    <tr key={space.id}>
                      <th scope="row"><a className="x-row-link" href={`/files?space=${encodeURIComponent(space.id)}&state=failed`} title={t("processing.viewFailed")} onClick={onLinkClick}>{space.name}</a></th>
                      {counts === undefined || !counts.has(space.id) ? <td colSpan={BUCKETS.length}><Skeleton height={10} width="40%" /></td>
                        : summary === undefined ? <td colSpan={BUCKETS.length}>{t("processing.unknown")}</td>
                          : BUCKETS.map((bucket) => <td key={bucket} data-bad={bucket === "failed" && failed > 0 ? "true" : undefined}>{number(summary.counts[bucket])}</td>)}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
