/**
 * The History tab of a file: its versions, newest first (when and who wrote each, View, Compare with the one before,
 * Restore), then the file's details: path, type, size, id, and the files it shares its content with or replaced.
 * How a version was written is said only when the edits of this file differ in kind.
 */
import { useState } from "react"

import type { Api } from "../../api.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import type { Dossier } from "../../knowledge-api.ts"
import { historySteps, writerOf, type FileHistoryData } from "../../layers/file-history.ts"
import { useLayerText } from "../../layers/strings.ts"
import { notify } from "../../shell/notice-store.ts"
import type { Entry } from "../../space-data.ts"
import { formatBytes } from "../../snippets.ts"
import { call } from "../../text-edit.ts"
import { formatDate, formatDateTime } from "../../time.ts"
import { Skeleton } from "../../ui.tsx"
import { reasonOfError } from "../../x/errors.ts"
import { hrefOf, onLinkClick, type OpenRef } from "../../x/open.ts"
import { shownPath } from "../../x/paths.ts"
import { inReach, mayWrite, opensEntry } from "../../x/registry.ts"
import type { Capabilities } from "../../x/types.ts"
import type { VersionRef } from "./ContentTab.tsx"
import { formatName, whoText } from "./names.ts"
import { FILES_STRINGS } from "./strings.ts"

const RELATION = { same_bytes: "f.d.same", superseded_by: "f.d.replacedBy", supersedes: "f.d.replaces" } as const

export function HistoryTab({ api, entry, history, versions, marked, failed, retry, dossier, caps, openRef, keep, onRestored }: {
  readonly api: Api
  readonly entry: Entry
  /** `undefined` while the versions are read. */
  readonly history: FileHistoryData | undefined
  /** The same versions as the Content tab numbers them, newest first. */
  readonly versions: readonly VersionRef[]
  /** The list says which versions are only proposals. Without that no version is offered for Restore. */
  readonly marked: boolean
  readonly failed: boolean
  readonly retry: () => void
  readonly dossier: Dossier | null | undefined
  readonly caps: Capabilities
  readonly openRef: OpenRef
  readonly keep: URLSearchParams
  readonly onRestored: () => void
}) {
  const s = useStrings(FILES_STRINGS)
  const { t, language } = useI18n()
  const { lookupL } = useLayerText()
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const numberOf = new Map(versions.map((version) => [version.id, version.n]))
  const steps = history === undefined ? [] : [...historySteps(history.versions)].reverse()
  // A version written as a proposal is never the current one, is never restored, and nothing is compared with it.
  const current = versions.find((version) => version.current === true)?.id
  const reads = opensEntry(caps, entry)
  // Restoring writes a version: for those who may write this file.
  const restores = marked && current !== undefined && caps.fileRestore && mayWrite(caps) && inReach(caps, entry)
  const kinds = new Set(steps.flatMap((step) => (step.write !== undefined ? [step.write] : step.version.operation === "create" ? [] : [step.version.operation])))
  const base = { kind: "file" as const, id: openRef.id, ...(openRef.from === undefined ? {} : { from: openRef.from }) }
  const restore = async (versionId: string, n: number) => {
    setBusy(versionId)
    try {
      await call({ baseUrl: api.baseUrl, fetch: api.fetch }, `/v2/entries/${encodeURIComponent(entry.id)}/revert`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version_id: versionId }),
      })
      notify({ text: s("f.hist.restored", { n }) })
      onRestored()
    } catch (error) {
      notify({ tone: "bad", text: reasonOfError(error, t, language) })
    } finally {
      setBusy(undefined)
    }
  }
  const file = entry.file
  const relations = (dossier?.relations ?? []).filter((relation) => relation.rule in RELATION)
  const role = entry.access?.role
  return (
    <div className="x-f-history">
      {history === undefined && !failed && <div aria-busy="true"><Skeleton height={12} width="70%" /><Skeleton height={12} width="52%" /></div>}
      {failed && <p className="x-f-note" role="alert">{s("f.hist.failed")} <button type="button" className="x-link" onClick={retry}>{t("common.retry")}</button></p>}
      {history !== undefined && steps.length === 0 && <p className="x-f-note">{s("f.hist.none")}</p>}
      {steps.length > 0 && (
        <ol className="x-f-versions-list" aria-label={s("f.tab.history")}>
          {steps.map((step, index) => {
            const id = step.version.version_id
            const n = numberOf.get(id)
            const who = whoText(step.by, step.clientCode ?? step.version.written_by?.client_name ?? step.version.client_name ?? undefined, language)
            const how = step.write !== undefined ? lookupL(`fh.write.${step.write}`, step.write) : lookupL(`fh.op.${step.version.operation}`, step.version.operation)
            const older = steps.slice(index + 1).some((before) => before.version.proposal === undefined)
            return (
              <li key={id} className="x-f-version" aria-current={id === current ? "true" : undefined}>
                <span className="x-f-version-n x-mono">{n === undefined ? "–" : `v${String(n)}`}</span>
                <span className="x-f-version-what" title={writerOf(step)}>
                  <span>
                    <span className="x-num">{formatDateTime(step.version.written_at, language)}</span>
                    {who !== undefined && <> · {who}</>}
                    {step.version.proposal !== undefined && <> <span className="x-tag" data-proposal={step.version.proposal.status}>{s(`f.proposal.${step.version.proposal.status}`)}</span></>}
                  </span>
                  {(id === current || kinds.size > 1) && <span className="x-muted">{[id === current ? s("f.current") : undefined, kinds.size > 1 ? how : undefined].filter((part) => part !== undefined).join(" · ")}</span>}
                </span>
                <span className="x-f-version-acts">
                  {reads && (
                    <a className="x-link" aria-label={n === undefined ? undefined : s("f.hist.viewOf", { n })} href={hrefOf("/files", { ...base, tab: "content", ...(id === current ? {} : { version: id }) }, keep)} onClick={onLinkClick}>{s("f.hist.view")}</a>
                  )}
                  {reads && older && (
                    <a className="x-link" aria-label={n === undefined ? undefined : s("f.hist.compareOf", { n })} href={hrefOf("/files", { ...base, tab: "content", diff: "1", ...(id === current ? {} : { version: id }) }, keep)} onClick={onLinkClick}>{s("f.hist.compare")}</a>
                  )}
                  {restores && id !== current && n !== undefined && step.version.proposal === undefined && (
                    <button type="button" className="x-link" disabled={busy !== undefined} onClick={() => { void restore(id, n) }}>{s("f.hist.restore")}</button>
                  )}
                </span>
              </li>
            )
          })}
        </ol>
      )}
      {history?.olderNotListed === true && <p className="x-f-note">{s("f.hist.older")}</p>}
      <div className="x-sec"><span className="x-lab">{s("f.details")}</span></div>
      <dl className="x-kv">
        {file !== null && <><dt>{s("f.d.path")}</dt><dd className="x-mono">{shownPath(file.path)}</dd></>}
        {file !== null && <><dt>{s("f.d.type")}</dt><dd title={file.media_type}>{formatName(file.media_type, file.path)}</dd></>}
        {file !== null && <><dt>{s("f.d.size")}</dt><dd>{formatBytes(file.size, language)}</dd></>}
        <dt>{s("f.d.created")}</dt><dd title={formatDateTime(entry.created_at, language)}>{formatDate(entry.created_at, language)}</dd>
        <dt>{s("f.d.id")}</dt><dd className="x-mono">{entry.id}</dd>
        {entry.url !== undefined && <><dt>{s("f.d.url")}</dt><dd className="x-mono">{entry.url}</dd></>}
        {(role === "owner" || role === "editor" || role === "viewer") && <><dt>{s("f.d.role")}</dt><dd>{s(`f.role.${role}`)}</dd></>}
        {relations.map((relation) => (
          <div key={`${relation.rule}-${relation.entry_id}`} className="x-f-kvrow">
            <dt>{s(RELATION[relation.rule as keyof typeof RELATION])}</dt>
            <dd><a className="x-stamp" href={hrefOf("/files", { kind: "file", id: relation.entry_id }, keep)} onClick={onLinkClick}>{relation.path === undefined || relation.path === null ? relation.title : shownPath(relation.path)}</a></dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
