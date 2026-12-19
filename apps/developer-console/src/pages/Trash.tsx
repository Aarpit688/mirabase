import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { ConfirmPanel, ProgressNote, type Notice } from "../actions.tsx"
import { ApiError, type Api, type Space, type TrashedEntry } from "../api.ts"
import { forEachEntry, toggleSelection, type Permissions, type Progress } from "../deletion.ts"
import { useI18n } from "../i18n.ts"
import { formatBytes } from "../snippets.ts"
import { Skeleton, StateBlock, Time, useErrorText } from "../ui.tsx"

type Loaded = { readonly items: readonly TrashedEntry[]; readonly cursor: string | undefined }

type Pending = { readonly kind: "purge"; readonly ids: readonly string[] } | { readonly kind: "empty" }

function nameOf(entry: TrashedEntry): string {
  return entry.trash.path ?? entry.title
}

/** Newest deletion first; one deletion's files by original path, so a folder's files stay together. */
function trashOrder(a: TrashedEntry, b: TrashedEntry): number {
  return Date.parse(b.trash.deleted_at) - Date.parse(a.trash.deleted_at) || nameOf(a).localeCompare(nameOf(b))
}

/**
 * Who deleted an item, in words: "You", a member's name, "API key" for a key, "Unknown" for anyone else. Never a
 * shortened id.
 */
export function deletedByText(
  principal: string | undefined, self: string | undefined, names: ReadonlyMap<string, string>,
  words: { readonly you: string; readonly key: string; readonly unknown: string },
): string {
  if (principal === undefined) return ""
  if (principal === self) return words.you
  const name = names.get(principal)
  if (name !== undefined && name !== "") return name
  return principal.startsWith("key_") ? words.key : words.unknown
}

/** The columns of the trash table besides the tick box: path, deleted, (deleted by), size, restore. */
function TrashSkeleton() {
  return (
    <div className="table-wrap" aria-hidden="true">
      <table className="table">
        <tbody>
          {Array.from({ length: 4 }, (_unused, index) => (
            <tr key={index}>
              <td><Skeleton width={`${String(40 + ((index * 17) % 40))}%`} height={14} /></td>
              <td className="col-time"><Skeleton width={96} height={12} /></td>
              <td className="num"><Skeleton width={48} height={12} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * 一个 Space 的废纸篓：删掉的文件和条目，写明原路径、删除时间、谁删的、多大。能恢复（单个或多选），能永久删除
 * （单个、多选或清空），永久删除先确认：说清楚几个、连同从中提炼的记忆、不可撤销，确认按钮写明动作。
 *
 * The first page (100) shows at once; "Load more" reads the next. Restore and Delete permanently are always drawn,
 * disabled until a row is ticked. A row whose original path a live file now takes says so (`livePaths`); restoring it
 * fails with a message naming the path.
 */
export function Trash({ api, space, permissions, notify, onChanged, livePaths }: {
  readonly api: Api
  readonly space: Space
  readonly permissions: Permissions
  readonly notify: (notice: Notice) => void
  /** 恢复或永久删除之后，文件库要重新读。 */
  readonly onChanged: () => void
  /** The paths of the files the Files page has loaded: a deleted file whose path one of them takes cannot be restored there. */
  readonly livePaths?: ReadonlySet<string> | undefined
}) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const [loaded, setLoaded] = useState<Loaded | undefined>(undefined)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState("")
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [pending, setPending] = useState<Pending | undefined>(undefined)
  const [running, setRunning] = useState<{ readonly label: "trash.restoring" | "trash.purging"; readonly progress: Progress } | undefined>(undefined)
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  const [self, setSelf] = useState<string | undefined>(undefined)
  const anchor = useRef<string | undefined>(undefined)
  const trigger = useRef<HTMLElement | null>(null)

  const load = useCallback(async () => {
    setError("")
    try {
      const page = await api.listTrash(space.id)
      setLoaded({ items: [...page.data].sort(trashOrder), cursor: page.next_cursor })
      setPicked(new Set())
    } catch (caught) {
      setError(errorText(caught))
    }
  }, [api, space.id, errorText])

  const loadMore = async () => {
    if (loaded?.cursor === undefined) return
    setLoadingMore(true)
    try {
      const page = await api.listTrash(space.id, loaded.cursor)
      const known = new Set(loaded.items.map((entry) => entry.id))
      setLoaded({ items: [...loaded.items, ...page.data.filter((entry) => !known.has(entry.id))].sort(trashOrder), cursor: page.next_cursor })
    } catch (caught) {
      notify({ text: errorText(caught), tone: "error" })
    } finally {
      setLoadingMore(false)
    }
  }

  useEffect(() => { void load() }, [load])
  // 谁删的：主体 id 换成团队里的名字；读不到成员（不是团队、旧部署）时写“未知”。
  useEffect(() => {
    api.listMembers().then((page) => { setNames(new Map(page.data.map((member) => [member.principal_id, member.label]))) }, () => undefined)
    api.whoami().then((whoami) => { setSelf(whoami.principal.id) }, () => undefined)
  }, [api])

  const items = useMemo(() => loaded?.items ?? [], [loaded])
  const more = loaded?.cursor !== undefined
  const order = items.map((entry) => entry.id)
  const pick = (id: string, range: boolean) => {
    setPicked(toggleSelection(picked, order, id, anchor.current, range))
    anchor.current = id
  }
  const allPicked = items.length > 0 && picked.size === items.length
  const words = { you: t("trash.you"), key: t("trash.byKey"), unknown: t("common.unknown") }
  const showWho = items.some((entry) => entry.trash.deleted_by !== undefined)
  const totalSize = useMemo(() => items.reduce((sum, entry) => sum + (entry.trash.size ?? 0), 0), [items])
  const taken = (entry: TrashedEntry): boolean => entry.trash.path !== undefined && livePaths?.has(entry.trash.path) === true

  const restore = async (ids: readonly string[]) => {
    setRunning({ label: "trash.restoring", progress: { done: 0, total: ids.length } })
    const result = await forEachEntry(ids, (id) => api.restoreEntry(id), (progress) => { setRunning({ label: "trash.restoring", progress }) })
    setRunning(undefined)
    await load()
    onChanged()
    const first = result.failed[0]
    if (first === undefined) {
      notify({ text: t("trash.restored", { n: result.done.length }) })
      return
    }
    // A conflict says which path is taken: the reason a restore of a file fails most often.
    const entry = items.find((item) => item.id === first.id)
    const reason = first.error instanceof ApiError && first.error.status === 409 && entry !== undefined
      ? t("trash.conflictFailed", { path: nameOf(entry) })
      : errorText(first.error)
    notify({ text: result.done.length === 0 && result.failed.length === 1 ? reason : t("trash.restoreFailed", { done: result.done.length, failed: result.failed.length, error: reason }), tone: "error" })
  }

  const purge = async (current: Pending) => {
    setPending(undefined)
    if (current.kind === "purge") {
      setRunning({ label: "trash.purging", progress: { done: 0, total: current.ids.length } })
      const result = await forEachEntry(current.ids, (id) => api.purgeEntry(id), (progress) => { setRunning({ label: "trash.purging", progress }) })
      setRunning(undefined)
      await load()
      const first = result.failed[0]
      if (first === undefined) notify({ text: t("trash.purged", { n: result.done.length }) })
      else notify({ text: t("trash.purgeFailed", { done: result.done.length, failed: result.failed.length, error: errorText(first.error) }), tone: "error" })
      return
    }
    // 清空：每次最多 100 条，`has_more` 时接着清。
    const total = items.length
    let done = 0
    setRunning({ label: "trash.purging", progress: { done, total } })
    try {
      for (;;) {
        const receipt = await api.emptyTrash(space.id)
        done += receipt.purged.length
        setRunning({ label: "trash.purging", progress: { done: Math.min(done, Math.max(total, done)), total: Math.max(total, done) } })
        if (!receipt.has_more || receipt.purged.length === 0) break
      }
      notify({ text: t("trash.emptied", { n: done }) })
    } catch (caught) {
      notify({ text: t("trash.purgeFailed", { done, failed: Math.max(0, total - done), error: errorText(caught) }), tone: "error" })
    } finally {
      setRunning(undefined)
      await load()
    }
  }

  if (error !== "") {
    return (
      <div className="stack">
        <p className="note note-error" role="alert">{error}</p>
        <button type="button" className="button button-quiet" onClick={() => { void load() }}>{t("common.retry")}</button>
      </div>
    )
  }

  const ids = [...picked]
  const count = (n: number): string => (more ? `${String(n)}+` : String(n))
  const ask = (next: Pending) => {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setPending(next)
  }
  const purgeCount = pending === undefined ? 0 : pending.kind === "purge" ? pending.ids.length : items.length
  const busy = running !== undefined || loaded === undefined
  const nothingPicked = picked.size === 0

  return (
    <div className="trash-view" aria-busy={loaded === undefined ? true : undefined}>
      <div className="toolbar trash-toolbar">
        <span className="muted small trash-summary">
          {loaded === undefined || items.length === 0 ? "" : t("trash.summary", { n: count(items.length), size: formatBytes(totalSize, language) })}
          {!nothingPicked && <> · {t("pick.count", { n: picked.size })}</>}
        </span>
        <button type="button" className="button button-small button-quiet" disabled={busy || nothingPicked || permissions.trash !== undefined} onClick={() => { void restore(ids) }}>
          {t("trash.restore")}
        </button>
        <button type="button" className="button button-small button-quiet" disabled={busy || nothingPicked || permissions.purge !== undefined} onClick={() => { ask({ kind: "purge", ids }) }}>
          {t("trash.purge")}
        </button>
        <div className="toolbar-end">
          <button type="button" className="button button-small button-quiet" disabled={busy || items.length === 0 || permissions.purge !== undefined} onClick={() => { ask({ kind: "empty" }) }}>
            {t("trash.empty")}
          </button>
        </div>
        {(permissions.purge !== undefined || permissions.trash !== undefined) && items.length > 0 && (
          <p className="muted small trash-perm">{t(permissions.trash ?? permissions.purge ?? "perm.needManage")}</p>
        )}
      </div>
      {running !== undefined && (
        <ProgressNote label={t(running.label, { done: running.progress.done, total: running.progress.total })} done={running.progress.done} total={running.progress.total} />
      )}
      {pending !== undefined && (
        <ConfirmPanel
          danger
          title={pending.kind === "empty" ? t("trash.confirmEmpty", { n: count(purgeCount) }) : t("trash.confirmPurge", { n: purgeCount })}
          confirmLabel={pending.kind === "empty" ? t("trash.empty") : t("trash.purge")}
          returnTo={trigger.current}
          onCancel={() => { setPending(undefined) }}
          onConfirm={() => purge(pending)}
        >
          <p>{t("trash.confirmBody")}</p>
          <p><strong>{t("trash.irreversible")}</strong></p>
        </ConfirmPanel>
      )}
      {loaded === undefined
        ? <><TrashSkeleton /><p className="visually-hidden" role="status">{t("common.loading")}</p></>
        : items.length === 0
          ? <StateBlock title={t("trash.emptyState")} />
          : (
            <div className="table-wrap table-cards trash-table">
              <table className="table table-pick">
                <thead>
                  <tr>
                    <th className="col-pick">
                      <label className="pick-hit">
                        <input
                          type="checkbox" aria-label={t("pick.all")} checked={allPicked}
                          ref={(input) => { if (input !== null) input.indeterminate = picked.size > 0 && !allPicked }}
                          onChange={() => { setPicked(allPicked ? new Set() : new Set(order)) }}
                        />
                      </label>
                    </th>
                    <th>{t("trash.col.path")}</th>
                    <th className="col-time">{t("trash.col.deleted")}</th>
                    {showWho && <th className="col-who">{t("trash.col.by")}</th>}
                    <th className="num">{t("col.size")}</th>
                    <th className="col-action"><span className="visually-hidden">{t("trash.restore")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((entry) => (
                    <tr key={entry.id} className={picked.has(entry.id) ? "is-picked" : undefined} onClick={(event) => { pick(entry.id, event.shiftKey) }}>
                      <td className="col-pick" onClick={(event) => { event.stopPropagation() }}>
                        <label className="pick-hit">
                          <input
                            type="checkbox" checked={picked.has(entry.id)} aria-label={t("pick.file", { name: nameOf(entry) })}
                            onClick={(event) => { pick(entry.id, event.shiftKey) }} onChange={() => undefined}
                            onKeyDown={(event) => { if (event.key === " " && event.shiftKey) { event.preventDefault(); pick(entry.id, true) } }}
                          />
                        </label>
                      </td>
                      <td className="cell-title trash-name" data-label={t("trash.col.path")}>
                        <span className="file-name" title={nameOf(entry)}>{nameOf(entry)}</span>
                        {taken(entry) && <span className="muted small trash-conflict">{t("trash.conflict")}</span>}
                      </td>
                      <td className="small nowrap muted col-time" data-label={t("trash.col.deleted")}><Time value={entry.trash.deleted_at} /></td>
                      {showWho && <td className="small nowrap muted col-who" data-label={t("trash.col.by")}>{deletedByText(entry.trash.deleted_by, self, names, words)}</td>}
                      <td className="small nowrap num" data-label={t("col.size")}>{entry.trash.size === undefined ? "" : formatBytes(entry.trash.size, language)}</td>
                      <td className="col-action" onClick={(event) => { event.stopPropagation() }}>
                        <button
                          type="button" className="row-action" aria-label={t("trash.restoreFile", { name: nameOf(entry) })}
                          disabled={busy || permissions.trash !== undefined} onClick={() => { void restore([entry.id]) }}
                        >
                          {t("trash.restore")}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      <div className="view-foot">
        <span>{t("trash.foot")}</span>
        {more && (
          <button type="button" className="button button-small button-quiet" disabled={loadingMore} aria-busy={loadingMore} onClick={() => { void loadMore() }}>
            {t(loadingMore ? "common.loading" : "common.more")}
          </button>
        )}
      </div>
    </div>
  )
}
