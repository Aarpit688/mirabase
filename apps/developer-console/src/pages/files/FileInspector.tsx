/**
 * The inspector of a file (`open=file:<id>`): head, the meta line (state, size, version and who changed it), the tabs
 * Content, Learned, Used by and History, and the file verbs in the foot. `do=rename|move` draws a one-field form over
 * the tab; `do=edit` and the New file form take the whole main width with the text editor.
 *
 * Reads: the Entry (from the list, else one read by id), its dossier once (versions, counts, usage), and what a tab
 * needs when it is opened. Where the deployment does not let the console read file text, Content is not a tab and
 * Learned is first; a read refused later (`403 api_key_required`) does the same without an error.
 *
 * One inspector stays mounted while Previous and Next step through the list, so the focus stays on the button
 * pressed: what is read per file is kept under the file's id (`useOf`) instead of being reset by a remount. Every
 * write goes to the Space of the file itself, which may not be the Space of the address.
 */
import { edition } from "#edition"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { ApiError, type Api } from "../../api.ts"
import { embedsFiles } from "../../edition/types.ts"
import { TextEditor } from "../../file-writes.tsx"
import { useI18n, useStrings } from "../../i18n.ts"
import { isKeyOnly, knowledgeApi, type Dossier, type ListedVersion } from "../../knowledge-api.ts"
import { historyOfDossier, historyOfVersionList, historySteps, writerOf, type FileHistoryData } from "../../layers/file-history.ts"
import { failureLead, failureReasonText } from "../../processing.ts"
import { queryText } from "../../routes.ts"
import { notify } from "../../shell/notice-store.ts"
import type { Entry } from "../../space-data.ts"
import { formatBytes } from "../../snippets.ts"
import { formatDateTime } from "../../time.ts"
import { isEditable } from "../../text-edit.ts"
import { Skeleton, useErrorText } from "../../ui.tsx"
import { folderOf, isWithin, joinPath } from "../../upload.ts"
import { Inspector } from "../../x/Inspector.tsx"
import { onLinkClick, useOpen, type OpenRef } from "../../x/open.ts"
import { opensEntry, type VerbSet } from "../../x/registry.ts"
import { StageMeter } from "../../x/StageMeter.tsx"
import type { TabItem } from "../../x/Tabs.tsx"
import type { Capabilities, PageProps } from "../../x/types.ts"
import { ContentTab, type VersionRef } from "./ContentTab.tsx"
import { folderReason, iconOfRow, nameReason, PathForm } from "./FileList.tsx"
import { crumbOf, folderPath, folderText, nameOf } from "./files-model.ts"
import { HistoryTab } from "./HistoryTab.tsx"
import { LearnedTab, type LearnedRef } from "./LearnedTab.tsx"
import { whoText } from "./names.ts"
import { FILES_STRINGS } from "./strings.ts"
import { UsedByTab } from "./UsedByTab.tsx"

/** A read of file text was refused to this console once: Content is not offered again in this visit. */
let refusedOnce = false
export function forgetRefusal(): void { refusedOnce = false }

type EntryRead = { readonly state: "idle" | "loading" | "ready" | "error"; readonly entry?: Entry; readonly error?: unknown }
type DossierRead = { readonly value: Dossier | null | undefined; readonly error?: unknown }
type VersionsRead = { readonly data?: readonly ListedVersion[]; readonly more?: boolean; readonly error?: unknown }
const NOT_READ: EntryRead = { state: "idle" }
const NO_DOSSIER: DossierRead = { value: undefined }
const NO_VERSIONS: VersionsRead = {}

/**
 * Why the file failed, and for a file whose indexing failed, whether search still finds it: the version's write status
 * says so, read once for such a file. A read that fails leaves the sentence that claims less.
 */
function FailedNote({ api, id, code, stamp }: { readonly api: Api; readonly id: string; readonly code: string | undefined; readonly stamp: string }) {
  const { t, language } = useI18n()
  const [searchable, setSearchable] = useOf<boolean | undefined>(id, undefined)
  const indexing = failureLead(code) !== undefined
  useEffect(() => {
    setSearchable(undefined)
    if (!indexing) return
    let live = true
    // A version that is no longer failed (another client reprocessed it) is searchable in full, not by its words only.
    api.processing(id).then((now) => { if (live && now.write_status?.state === "failed") setSearchable(now.write_status.searchable) }, () => undefined)
    return () => { live = false }
  }, [api, id, indexing, stamp])
  const lead = failureLead(code, searchable)
  return (
    <p className="x-f-failed" role="status">
      <span className="x-tag" data-tone="bad">{t("proc.failed")}</span>
      <span>{lead !== undefined && <>{t(lead)} </>}{failureReasonText(code ?? "", language)}</span>
    </p>
  )
}

/** State that belongs to one file: another id starts from `initial` without a remount. `initial` must not change. */
function useOf<T>(id: string, initial: T): readonly [T, (next: T | ((now: T) => T)) => void] {
  const [held, setHeld] = useState({ id, value: initial })
  const set = useCallback((next: T | ((now: T) => T)) => {
    setHeld((now) => {
      const base = now.id === id ? now.value : initial
      return { id, value: typeof next === "function" ? (next as (now: T) => T)(base) : next }
    })
  }, [id, initial])
  return [held.id === id ? held.value : initial, set]
}

const STEP = { readable: 1, searchable: 2, indexed: 3, failed: 0 } as const
const STATE_KEY = { readable: "proc.parsing", searchable: "proc.searchable", indexed: "proc.ready", failed: "proc.failed" } as const

/**
 * The versions as the tabs number them, newest first: the newest is `v<total>`. The current one is the version written
 * at the moment the file itself names (`file.modified_at`). `marked`: the list says which versions are only proposals,
 * so the newest of the others may stand in where no moment matches; without the marks nothing is guessed.
 */
export function versionRefs(history: FileHistoryData | undefined, modifiedAt: string | undefined, marked: boolean): readonly VersionRef[] {
  if (history === undefined) return []
  const newest = [...history.versions].sort((a, b) => b.written_at.localeCompare(a.written_at))
  const standing = newest.filter((version) => version.proposal === undefined)
  const written = modifiedAt === undefined ? Number.NaN : Date.parse(modifiedAt)
  const current = standing.find((version) => Date.parse(version.written_at) === written) ?? (marked ? standing[0] : undefined)
  return newest.map((version, index) => ({
    id: version.version_id, n: Math.max(1, history.total - index), at: version.written_at,
    ...(version === current ? { current: true as const } : {}),
    ...(version.proposal === undefined ? {} : { proposal: version.proposal.status }),
  }))
}

type FileInspectorProps = PageProps & {
  readonly id: string
  readonly openRef: OpenRef
  /** The file as the list has it; `undefined` when the list does not hold it (a deep link). */
  readonly entry: Entry | undefined
  /** Goes up when a verb of the page changed this file: one read by id is read again. */
  readonly changes?: number
  /** Told the file this inspector read by id, so the page's verbs act on it. */
  readonly onEntry: (entry: Entry | undefined) => void
  readonly caps: Capabilities
  readonly verbs: VerbSet<Entry>
  readonly mapped: boolean
  readonly onStep: (dir: -1 | 1) => void
  readonly onLearned: (list: { readonly fileId: string; readonly name: string; readonly refs: readonly LearnedRef[] }) => void
  readonly onChanged: () => void
  readonly keep: URLSearchParams
}

export function FileInspector(p: FileInspectorProps) {
  const { api, id, openRef, caps, keep } = p
  const s = useStrings(FILES_STRINGS)
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const { step } = useOpen()

  // ---- The file ----
  const [read, setRead] = useOf<EntryRead>(id, NOT_READ)
  const [turn, setTurn] = useOf(id, 0)
  const listed = p.entry
  useEffect(() => {
    if (listed !== undefined && turn === 0) return
    let live = true
    setRead((now) => (now.state === "ready" ? now : { state: "loading" }))
    api.entry(id).then(
      (entry) => { if (live) { setRead({ state: "ready", entry }); p.onEntry(entry) } },
      (error: unknown) => { if (live) setRead({ state: "error", error }) },
    )
    return () => { live = false }
  }, [api, id, listed === undefined, turn, p.changes])
  const entry = listed ?? read.entry

  // ---- The dossier: versions, counts, usage. One read. ----
  const [dossier, setDossier] = useOf<DossierRead>(id, NO_DOSSIER)
  const [dossierTurn, setDossierTurn] = useOf(id, 0)
  // Read once when the file opens, and again when the file changes afterwards (not when its Entry merely arrives).
  const first = useRef<{ readonly id: string; readonly stamp: string } | undefined>(undefined)
  if (entry !== undefined && first.current?.id !== id) first.current = { id, stamp: entry.updated_at }
  const stamp = entry !== undefined && first.current !== undefined && entry.updated_at !== first.current.stamp ? entry.updated_at : ""
  useEffect(() => {
    let live = true
    knowledgeApi(api).dossier(id).then(
      (value) => { if (live) setDossier({ value }) },
      (error: unknown) => { if (live) setDossier({ value: null, error }) },
    )
    return () => { live = false }
  }, [api, id, dossierTurn, stamp])

  // ---- Tabs ----
  const [refused, setRefused] = useState(refusedOnce)
  // An item without a path whose text the engine does not give by id: Content is not its tab.
  const [noContent, setNoContent] = useOf(id, false)
  // What has no path (a conversation, a note) is opened only where the edition can (`opensEntry`).
  const opens = entry === undefined ? caps.fileReads : opensEntry(caps, entry)
  const reads = opens && !refused && !noContent
  const tabs = useMemo((): readonly TabItem[] => {
    const outputs = dossier.value?.processing.outputs
    const usage = dossier.value?.usage
    // A tab says how much it holds, or nothing: no `0`.
    const some = (n: number | undefined, exact = true) => (n === undefined || n === 0 ? undefined : { n, exact })
    return [
      ...(reads ? [{ id: "content", label: s("f.tab.content") }] : []),
      { id: "learned", label: s("f.tab.learned"), count: some(outputs === undefined ? undefined : outputs.facts.count + (p.mapped ? outputs.tables?.length ?? 0 : 0)) },
      ...(p.mapped ? [{ id: "usedBy", label: s("f.tab.usedBy"), count: some(usage?.retrievals.total, usage?.retrievals.scan_capped !== true) }] : []),
      { id: "history", label: s("f.tab.history"), count: some(dossier.value?.stored_by.versions) },
    ]
  }, [reads, dossier.value, p.mapped, s])
  const tab = tabs.some((item) => item.id === openRef.tab) ? openRef.tab ?? "learned" : tabs[0]?.id ?? "learned"
  const pathless = entry !== undefined && entry.file === null
  const onRefused = useCallback(() => {
    if (pathless) { setNoContent(true); return }
    refusedOnce = true
    setRefused(true)
  }, [pathless, setNoContent])
  // The address names a tab that is not offered (Content after a refused read): it is corrected in place.
  useEffect(() => {
    if (openRef.tab !== undefined && openRef.tab !== tab) step({ kind: "file", id, tab, ...(openRef.from === undefined ? {} : { from: openRef.from }) })
  }, [openRef.tab, openRef.from, tab, id, step])

  // ---- Versions: the file's own list, read when a tab needs it. The dossier also names proposals but does not mark
  // them, so it stands in only where the list may not be read, and then no version is offered for Restore. ----
  const [listedVersions, setListedVersions] = useOf<VersionsRead>(id, NO_VERSIONS)
  const [versionsTurn, setVersionsTurn] = useState(0)
  const wantsVersions = (tab === "history" || tab === "content") && opens && entry !== undefined
  // One read per file, change of the file and Retry; what was read stays in view while it is read again.
  const versionsFor = `${id}\n${stamp}\n${String(versionsTurn)}`
  const versionsRead = useRef("")
  useEffect(() => {
    if (!wantsVersions || versionsRead.current === versionsFor) return
    let live = true
    const settle = (next: VersionsRead) => {
      if (!live) return
      versionsRead.current = versionsFor
      setListedVersions(next)
    }
    knowledgeApi(api).versions(id).then(
      (page) => { settle({ data: page.data, more: page.next_cursor !== undefined }) },
      (error: unknown) => { settle({ error }) },
    )
    return () => { live = false }
  }, [wantsVersions, versionsFor, api, id, setListedVersions])
  const marked = listedVersions.data !== undefined
  // Refused, or not known to this deployment: not a failure that Retry could mend.
  const listRefused = listedVersions.error instanceof ApiError && (listedVersions.error.status === 403 || listedVersions.error.status === 404)
  const told = useMemo(() => (dossier.value === undefined || dossier.value === null ? undefined : historyOfDossier(dossier.value)), [dossier.value])
  const history = useMemo((): FileHistoryData | undefined => (
    listedVersions.data !== undefined ? historyOfVersionList(listedVersions.data, listedVersions.more === true, dossier.value)
      : !opens || listRefused ? told : undefined
  ), [dossier.value, told, listedVersions, opens, listRefused])
  const modifiedAt = entry?.file?.modified_at
  const versions = useMemo(() => versionRefs(history, modifiedAt, marked), [history, modifiedAt, marked])
  const reload = useCallback(() => { setDossierTurn((value) => value + 1); setVersionsTurn((value) => value + 1); setTurn((value) => value + 1); p.onChanged() }, [p.onChanged, setDossierTurn, setTurn])
  const verbs = p.verbs

  const base = { kind: "file" as const, id, ...(openRef.from === undefined ? {} : { from: openRef.from }) }
  const leaveForm = () => { step({ ...base, tab }) }
  // A form of the address is drawn only where its verb is offered: a viewer's `do=edit` leads to the file itself.
  const may = (verbId: string): boolean => {
    const verb = p.verbs.menu.find((candidate) => candidate.id === verbId)
    return verb !== undefined && p.verbs.reasonOf(verb) === undefined
  }
  const wanted = openRef.do === "edit" || openRef.do === "rename" || openRef.do === "move" ? openRef.do : undefined
  const refusedForm = wanted !== undefined && entry !== undefined && p.verbs.items.some((item) => item.id === entry.id) && !may(wanted)
  useEffect(() => { if (refusedForm) step({ ...base, tab }) }, [refusedForm])

  // ---- No file ----
  if (entry === undefined) {
    const gone = read.error instanceof ApiError && read.error.status === 404
    return (
      <Inspector<Entry> icon="file" title={t("x.kind.file")} onStep={p.onStep}>
        {read.state !== "error"
          ? <div aria-busy="true"><Skeleton height={12} width="64%" /><Skeleton height={12} width="82%" /><Skeleton height={12} width="48%" /></div>
          : gone
            ? <p className="x-f-note" role="alert">{s("f.record.gone")} <a className="x-link" href={`/files${queryText(new URLSearchParams([...keep, ["view", "trash"]]))}`} onClick={onLinkClick}>{s("f.record.openTrash")}</a></p>
            : <p className="x-f-note" role="alert">{s("f.record.failed")} {errorText(read.error)} <button type="button" className="x-link" onClick={() => { setTurn((value) => value + 1) }}>{t("common.retry")}</button></p>}
      </Inspector>
    )
  }

  const file = entry.file
  const name = nameOf(entry)
  const path = file?.path ?? ""
  const transport = { baseUrl: api.baseUrl, fetch: api.fetch }
  // Writes go to the file's own Space.
  const spaceId = entry.space_id
  const crumb = file === null ? undefined : crumbOf(path)
  const icon = iconOfRow({ kind: "file", entry })

  // ---- The editor takes the whole width ----
  if (wanted === "edit" && may("edit") && file !== null && isEditable(file)) {
    return (
      <Inspector<Entry> icon={icon} title={name} crumb={crumb} full>
        <div className="x-f-editor" key={id}>
          <TextEditor
            transport={transport} spaceId={spaceId} target={{ kind: "edit", path }}
            onSaved={(_receipt, saved) => { notify({ text: s("f.saved", { path: saved }) }); reload() }} onClose={leaveForm}
          />
        </div>
      </Inspector>
    )
  }

  const state = entry.knowledge.state
  // The line speaks of the current version: a newer proposal has not changed the file.
  const known = history ?? told
  const standing = (history === undefined ? versionRefs(told, modifiedAt, false) : versions).find((version) => version.current === true)
  const last = known === undefined || standing === undefined ? undefined : historySteps(known.versions).find((step) => step.version.version_id === standing.id)
  const who = last === undefined ? undefined : whoText(last.by, last.clientCode ?? last.version.written_by?.client_name ?? last.version.client_name ?? undefined, language)
  const changed = formatDateTime(file?.modified_at ?? entry.updated_at, language)
  const outside = caps.writeRoot !== undefined && file !== null && !isWithin(file.path, caps.writeRoot)
  const readOnly = !caps.known ? undefined
    : caps.spaceRole === "viewer" ? t("x.readOnly", { owner: t("x.spaceOwner") })
      : outside && (caps.fileWrites || caps.fileAdds) ? s("f.readOnlyOutside", { folder: folderText(caps.writeRoot ?? "/") }) : undefined
  const meta = (
    <>
      <span className="x-f-metaline">
      <StageMeter step={STEP[state]} failed={state === "failed"} label={t(STATE_KEY[state])} />
      {file !== null && <><i className="x-f-sep" aria-hidden="true" /><span>{formatBytes(file.size, language)}</span></>}
      <i className="x-f-sep" aria-hidden="true" />
      <span className="x-f-metawho" title={last === undefined ? undefined : writerOf(last)}>
        {standing === undefined ? s("f.meta.changedOnly", { time: changed }) : s("f.meta.changed", { n: standing.n, time: changed })}
        {who !== undefined && <> {s("f.meta.by", { name: "" }).trim()} <span className="x-f-ink">{who}</span></>}
      </span>
      </span>
      {readOnly !== undefined && <span className="x-reason x-f-readonly">{readOnly}</span>}
    </>
  )
  const download = caps.fileDownload ? p.verbs.foot.concat(p.verbs.menu).find((verb) => verb.id === "download") : undefined
  const runDownload = download === undefined || p.verbs.reasonOf(download) !== undefined ? undefined : () => { void p.verbs.run(download) }

  const form: ReactNode = wanted === "rename" && may("rename") && file !== null
    ? (
      <PathForm
        label={s("f.rename")} initial={name} save={s("f.renameSave")} validate={(value) => nameReason(s, value)} onCancel={leaveForm}
        onSave={async (value) => {
          const to = joinPath(folderOf(path), value.trim())
          if (to !== path) await api.treeOperations(spaceId, [{ op: "move", from: path, to }])
          notify({ text: s("f.renamed", { name: value.trim() }) })
          leaveForm()
          reload()
        }}
      />
    )
    : wanted === "move" && may("move") && file !== null
      ? (
        <PathForm
          label={s("f.move")} initial={folderText(folderOf(path))} save={s("f.moveSave")} validate={(value) => folderReason(s, value)} onCancel={leaveForm}
          onSave={async (value) => {
            const folder = folderPath(value.trim())
            const to = joinPath(folder, name)
            if (to !== path) await api.treeOperations(spaceId, [{ op: "move", from: path, to }])
            notify({ text: s("f.moved", { folder: folderText(folder) }) })
            leaveForm()
            reload()
          }}
        />
      )
      : null

  return (
    <Inspector<Entry> icon={icon} title={name} crumb={crumb} meta={meta} tabs={tabs} tab={tab} verbs={verbs} onStep={p.onStep}>
      {form !== null && <div className="x-f-formbox" key={`${id}:${wanted ?? ""}`}>{form}</div>}
      {state === "failed" && <FailedNote api={api} id={id} code={entry.knowledge.error?.code} stamp={entry.updated_at} />}
      {tab === "content" && (
        <ContentTab
          key={id} api={api} entry={entry} tables={dossier.value?.processing.outputs.tables} versions={versions} reserved={history === undefined && (told?.total ?? 0) >= 2} version={openRef.version} diff={openRef.diff !== undefined} at={openRef.at} mapped={p.mapped}
          embeds={embedsFiles(edition)} download={runDownload} keep={keep} onRefused={onRefused}
          onVersion={(version) => { step({ ...base, tab: "content", ...(version === undefined ? {} : { version }), ...(openRef.diff === undefined ? {} : { diff: openRef.diff }) }) }}
          onDiff={(on) => { step({ ...base, tab: "content", ...(openRef.version === undefined ? {} : { version: openRef.version }), ...(on ? { diff: "1" } : {}) }) }}
        />
      )}
      {tab === "learned" && (
        <LearnedTab
          key={id} api={api} entry={entry} dossier={dossier.value} mapped={p.mapped} noRead={!reads} keep={keep}
          onRows={(refs) => { p.onLearned({ fileId: entry.id, name, refs }) }}
        />
      )}
      {tab === "usedBy" && <UsedByTab key={id} dossier={dossier.value} error={dossier.error} retry={() => { setDossier({ value: undefined }); setDossierTurn((value) => value + 1) }} />}
      {tab === "history" && (
        <HistoryTab
          key={id} api={api} entry={entry} history={history} versions={versions} marked={marked} dossier={dossier.value} caps={caps} openRef={openRef} keep={keep}
          failed={(listedVersions.error !== undefined && !listRefused) || (dossier.value === null && !opens && !isKeyOnly(dossier.error) && history === undefined)}
          retry={() => { setDossier({ value: undefined }); setDossierTurn((value) => value + 1); setListedVersions({}); setVersionsTurn((value) => value + 1) }} onRestored={reload}
        />
      )}
    </Inspector>
  )
}

/** The New file form: the text editor over the whole main width, in the place of the list. */
export function NewFile({ api, spaceId, folder, onSaved, onClose }: {
  readonly api: Api
  readonly spaceId: string
  readonly folder: string
  /** The file was created: its id, where the answer says it. */
  readonly onSaved: (id: string | undefined) => void
  readonly onClose: () => void
}) {
  const s = useStrings(FILES_STRINGS)
  return (
    <section className="x-inspector x-f-new" data-width="full" aria-label={s("f.newFile")}>
      <div className="x-inspector-body x-f-editor">
        <TextEditor
          transport={{ baseUrl: api.baseUrl, fetch: api.fetch }} spaceId={spaceId} target={{ kind: "new", folder }}
          onSaved={(receipt, path) => { notify({ text: s("f.saved", { path }) }); onSaved(receipt.proposal ? undefined : receipt.entryId) }} onClose={onClose}
        />
      </div>
    </section>
  )
}
