/**
 * The file layer, made visible: one file's versions (who wrote each, which operation, partial edit or full rewrite and
 * how much changed when the API says), and the Space's most recent changes. Versions come from the source dossier
 * (`GET /v2/entries/{id}/dossier`, session-readable where the deployment has the knowledge map); without it, from the
 * file's own version list (`GET /v2/entries/{id}/versions`), which says when and how but not who.
 */
import { useEffect, useMemo, useState } from "react"

import type { Api } from "../api.ts"
import { isUnavailable, knowledgeApi } from "../knowledge-api.ts"
import type { Entry } from "../space-data.ts"
import { ErrorNote, formatDateTime, useErrorText } from "../ui.tsx"
import { historyOfDossier, historyOfListedVersions, historySteps, recentChanges, recordsWriteKind, type FileHistoryData } from "./file-history.ts"
import { useLayerText } from "./strings.ts"
import "./layers.css"

/** One file's versions as the history draws them, or why there is none (`failed` is empty when this session cannot read it). */
export type FileHistoryState = FileHistoryData | { readonly failed: string } | undefined

/** Reads one file's history: from the dossier, else from its own version list. Shared by the card and the preview. */
export function useFileHistory(api: Api, entryId: string): FileHistoryState {
  const client = useMemo(() => knowledgeApi(api), [api])
  const errorText = useErrorText()
  const [history, setHistory] = useState<FileHistoryState>(undefined)
  useEffect(() => {
    let stopped = false
    setHistory(undefined)
    const failed = (caught: unknown) => { if (!stopped) setHistory({ failed: isUnavailable(caught) ? "" : errorText(caught) }) }
    client.dossier(entryId).then(
      (found) => { if (!stopped) setHistory(historyOfDossier(found)) },
      (caught: unknown) => {
        if (stopped) return
        // No dossier on this deployment (no knowledge map, as on the starter): the file's own version list still has
        // the history, without who wrote each version.
        if (!isUnavailable(caught)) { failed(caught); return }
        client.versions(entryId).then(
          (page) => { if (!stopped) setHistory(historyOfListedVersions(page.data, page.next_cursor !== undefined)) },
          failed,
        )
      },
    )
    return () => { stopped = true }
  }, [client, entryId, errorText])
  return history
}

export function FileHistory({ api, entryId, onOpenVersion }: {
  readonly api: Api
  readonly entryId: string
  /** Opens one version in the preview; without it the versions only show how they were written. */
  readonly onOpenVersion?: (versionId: string) => void
}) {
  const { l, language } = useLayerText()
  const history = useFileHistory(api, entryId)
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
          const who = [step.by, step.client].filter((part) => part !== undefined).join(" · ")
          const more = step.write !== undefined || who !== "" || step.version.edit?.edits !== undefined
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
                  <span className="fh-op">{l(`fh.op.${step.version.operation}` as "fh.op.create")}</span>
                  <time className="small muted" dateTime={step.version.written_at}>{formatDateTime(step.version.written_at, language)}</time>
                  {step.changed !== undefined && (
                    <span className="fh-change">
                      <span className="fh-change-bar" aria-hidden="true"><span style={{ width: `${Math.max(1.5, step.changed * 100).toFixed(1)}%` }} /></span>
                      <span className="small num">{step.changed < 0.01 ? "<1" : Math.round(step.changed * 100)}%</span>
                    </span>
                  )}
                </button>
                {onOpenVersion !== undefined && (
                  <button type="button" className="button button-small button-quiet" onClick={() => { onOpenVersion(step.version.version_id) }}>{l("fh.view")}</button>
                )}
                {more && (
                  <div id={detailId} className="fh-detail small muted" hidden={!open}>
                    {step.write !== undefined && <span>{l(`fh.write.${step.write}`)}</span>}
                    {step.version.edit?.edits !== undefined && <span>{l("fh.edits", { n: step.version.edit.edits })}</span>}
                    {who !== "" && <span>{l("fh.by", { who })}</span>}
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

/** The Space's latest writes, newest first. Selecting one opens it in the detail card. */
export function RecentChanges({ entries, onOpen }: { readonly entries: readonly Entry[]; readonly onOpen: (entry: Entry) => void }) {
  const { l, language } = useLayerText()
  const changes = useMemo(() => recentChanges(entries, 6), [entries])
  if (changes.length === 0) return null
  return (
    <section className="rc" aria-labelledby="rc-title">
      <h2 id="rc-title" className="rc-title">{l("rc.title")}</h2>
      <ol className="rc-list">
        {changes.map((change) => (
          <li key={change.entry.id}>
            <button type="button" className="rc-item" onClick={() => { onOpen(change.entry) }}>
              <span className="rc-kind">{l(change.created ? "rc.created" : "rc.updated")}</span>
              <span className="rc-name">{change.entry.file?.path.split("/").pop() ?? change.entry.title}</span>
              <time className="small muted" dateTime={change.at}>{formatDateTime(change.at, language)}</time>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
