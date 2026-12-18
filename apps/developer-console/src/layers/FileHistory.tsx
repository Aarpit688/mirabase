/**
 * The file layer, made visible: one file's versions (who wrote each, which operation, partial edit or full rewrite and
 * how much changed when the API says), and the Space's most recent changes. Versions come from the source dossier
 * (`GET /v2/entries/{id}/dossier`, session-readable where the deployment has the knowledge map); without it, from the
 * file's own version list (`GET /v2/entries/{id}/versions`). Where the console may read that list it is read beside the
 * dossier too, for the writer of each version (`written_by`), which it names to everyone who reads the Space.
 */
import { useEffect, useMemo, useState } from "react"

import type { Api } from "../api.ts"
import { lookup } from "../i18n.ts"
import { isUnavailable, knowledgeApi } from "../knowledge-api.ts"
import type { Entry } from "../space-data.ts"
import { ErrorNote, Skeleton, Time, useErrorText } from "../ui.tsx"
import { historyOfDossier, historyOfListedVersions, historySteps, recentChanges, recordsWriteKind, withWriters, writerOf, type FileHistoryData } from "./file-history.ts"
import { useLayerText } from "./strings.ts"
import "./layers.css"

/** One file's versions as the history draws them, or why there is none (`failed` is empty when this session cannot read it). */
export type FileHistoryState = FileHistoryData | { readonly failed: string } | undefined

/**
 * Reads one file's history: from the dossier, else from its own version list. Shared by the card and the preview.
 * `versionsReadable`: this console may read the version list (`Edition.fileReads`); it is then read beside the dossier,
 * for its writers. Where it may not (a Cloud console session), only the dossier is asked.
 */
export function useFileHistory(api: Api, entryId: string, versionsReadable: boolean): FileHistoryState {
  const client = useMemo(() => knowledgeApi(api), [api])
  const errorText = useErrorText()
  const [history, setHistory] = useState<FileHistoryState>(undefined)
  useEffect(() => {
    let stopped = false
    setHistory(undefined)
    const failed = (caught: unknown) => { if (!stopped) setHistory({ failed: isUnavailable(caught) ? "" : errorText(caught) }) }
    const listed = versionsReadable ? client.versions(entryId) : undefined
    listed?.catch(() => undefined)
    client.dossier(entryId).then(
      async (found) => {
        const page = await listed?.catch(() => undefined)
        if (!stopped) setHistory(page === undefined ? historyOfDossier(found) : withWriters(historyOfDossier(found), page.data))
      },
      (caught: unknown) => {
        if (stopped) return
        // No dossier on this deployment (no knowledge map, as on the starter): the file's own version list still has
        // the history.
        if (!isUnavailable(caught)) { failed(caught); return }
        ;(listed ?? client.versions(entryId)).then(
          (page) => { if (!stopped) setHistory(historyOfListedVersions(page.data, page.next_cursor !== undefined)) },
          failed,
        )
      },
    )
    return () => { stopped = true }
  }, [client, entryId, errorText, versionsReadable])
  return history
}

export function FileHistory({ api, entryId, versionsReadable = false, onOpenVersion }: {
  readonly api: Api
  readonly entryId: string
  /** This console may read the file's version list, and so its writers (`Edition.fileReads`). */
  readonly versionsReadable?: boolean
  /** Opens one version in the preview; without it the versions only show how they were written. */
  readonly onOpenVersion?: (versionId: string) => void
}) {
  const { l, lookupL, language } = useLayerText()
  const history = useFileHistory(api, entryId, versionsReadable)
  const [opened, setOpened] = useState<string | undefined>(undefined)
  if (history === undefined) return <p className="small muted" role="status">{l("fh.loading")}</p>
  if ("failed" in history) return history.failed === "" ? <p className="small muted">{l("fh.unavailable")}</p> : <ErrorNote>{history.failed}</ErrorNote>
  const versions = history.versions
  const steps = [...historySteps(versions)].reverse()
  const legend = recordsWriteKind(versions)
  return (
    <section className="fh" aria-labelledby={`fh-${entryId}`}>
      <h4 id={`fh-${entryId}`} className="fh-title">{l("fh.title")}<span className="num">{history.olderNotListed ? `${String(history.total)}+` : history.total}</span></h4>
      <ol className="fh-steps">
        {steps.map((step) => {
          // A client code ("sdk-python") in words ("Python SDK"); a client's own name stays as it is.
          const who = writerOf(step, (code) => lookup(language, `kn.client.${code}`, code))
          const more = step.write !== undefined || step.version.edit?.edits !== undefined
          const open = opened === step.version.version_id
          const detailId = `fh-${step.version.version_id.replace(/[^a-zA-Z0-9_-]/gu, "_")}`
          return (
            <li key={step.version.version_id} data-write={step.write}>
              <span className="fh-node" data-write={step.write ?? step.version.operation} aria-hidden="true" />
              <div className="fh-body">
                <button
                  type="button" className="fh-head" aria-expanded={more ? open : undefined} aria-controls={more ? detailId : undefined} disabled={!more}
                  onClick={() => { setOpened((current) => (current === step.version.version_id ? undefined : step.version.version_id)) }}
                >
                  <span className="fh-op">{lookupL(`fh.op.${step.version.operation}`, step.version.operation)}</span>
                  <span className="small muted"><Time value={step.version.written_at} /></span>
                  {step.changed !== undefined && (
                    <span className="fh-change">
                      <span className="fh-change-bar" aria-hidden="true"><span style={{ width: `${Math.max(1.5, step.changed * 100).toFixed(1)}%` }} /></span>
                      <span className="small num">{step.changed < 0.01 ? "<1" : Math.round(step.changed * 100)}%</span>
                    </span>
                  )}
                </button>
                <span className="fh-by small muted">{who === undefined ? l("fh.unattributed") : l("fh.by", { who })}</span>
                {onOpenVersion !== undefined && (
                  <button type="button" className="button button-small button-quiet" onClick={() => { onOpenVersion(step.version.version_id) }}>{l("fh.view")}</button>
                )}
                {more && (
                  <div id={detailId} className="fh-detail small muted" hidden={!open}>
                    {step.write !== undefined && <span>{l(`fh.write.${step.write}`)}</span>}
                    {step.version.edit?.edits !== undefined && <span>{l("fh.edits", { n: step.version.edit.edits })}</span>}
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      {history.olderNotListed && (history.total > versions.length
        ? <p className="small muted">{l("fh.more", { n: history.total - versions.length })}</p>
        : <p className="small muted">{l("fh.older")}</p>)}
      {legend && (
        <ul className="fh-legend small muted">
          <li><span className="fh-node" data-write="patch" aria-hidden="true" />{l("fh.legend.patch")}</li>
          <li><span className="fh-node" data-write="rewrite" aria-hidden="true" />{l("fh.legend.rewrite")}</li>
        </ul>
      )}
    </section>
  )
}

/** How many recent changes the block lists (and holds as placeholders while the Space's list is read). */
const RECENT = 6

/**
 * The Space's latest writes, newest first. Selecting one opens it in the detail card. While the list is read
 * (`loading`) the block holds its place with placeholder cards, so the table below does not move when it arrives.
 */
export function RecentChanges({ entries, onOpen, loading = false }: {
  readonly entries: readonly Entry[]
  readonly onOpen: (entry: Entry) => void
  readonly loading?: boolean
}) {
  const { l } = useLayerText()
  const changes = useMemo(() => recentChanges(entries, RECENT), [entries])
  if (loading) {
    return (
      <section className="rc" aria-labelledby="rc-title" aria-busy="true">
        <h2 id="rc-title" className="section-title">{l("rc.title")}</h2>
        <ol className="rc-list" aria-hidden="true">
          {Array.from({ length: RECENT }, (_unused, index) => (
            <li key={index}>
              <span className="rc-item">
                {/* The heights of the kind, name and time lines, so the card keeps its size when they arrive. */}
                <Skeleton width={56} height={12} />
                <Skeleton width={`${String(50 + ((index * 17) % 40))}%`} height={21} />
                <Skeleton width={72} height={19} />
              </span>
            </li>
          ))}
        </ol>
      </section>
    )
  }
  if (changes.length === 0) return null
  return (
    <section className="rc" aria-labelledby="rc-title">
      <h2 id="rc-title" className="section-title">{l("rc.title")}</h2>
      <ol className="rc-list">
        {changes.map((change) => (
          <li key={change.entry.id}>
            <button type="button" className="rc-item" onClick={() => { onOpen(change.entry) }}>
              <span className="rc-kind">{l(change.created ? "rc.created" : "rc.updated")}</span>
              <span className="rc-name">{change.entry.file?.path.split("/").pop() ?? change.entry.title}</span>
              <span className="small muted"><Time value={change.at} /></span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
