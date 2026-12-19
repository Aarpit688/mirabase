import { Fragment, useCallback, useEffect, useRef, useState } from "react"

import { ConfirmPanel, type Notice } from "../actions.tsx"
import type { Api, ForgetRequest, Space } from "../api.ts"
import { localeOf, useI18n } from "../i18n.ts"
import { maskSecrets } from "../layers/memory-life.ts"
import { ErrorState, Skeleton, StateBlock, Time, useErrorText } from "../ui.tsx"

/** Pages read per round (100 requests each): the latest 1,000 first, then 1,000 more on each "Show more". */
const PAGES = 10

/**
 * The forget requests of a Space (the Memory page's "Forget requests" tab): a user said "forget X" in a conversation,
 * and the memories it covered were forgotten. Each row gives the request, its scope (the keywords it matched) and how
 * many memories it forgot; their text stays collapsed until asked for, with credential-like spans masked, because it is
 * what the user asked to forget. Undo restores the memories and withdraws the request, after an inline confirmation
 * (`POST /v2/forget-requests/{id}/undo`, recorded in the audit log).
 */
export function Forgotten({ api, space, notify, onChanged }: {
  readonly api: Api
  readonly space: Space
  readonly notify: (notice: Notice) => void
  /** 撤销之后记忆列表要重新读。 */
  readonly onChanged: () => void
}) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const [items, setItems] = useState<readonly ForgetRequest[] | undefined>(undefined)
  const [cursor, setCursor] = useState<string | undefined>(undefined)
  const [error, setError] = useState<unknown>(undefined)
  const [loadingMore, setLoadingMore] = useState(false)
  const [running, setRunning] = useState<string | undefined>(undefined)
  const [asking, setAsking] = useState<string | undefined>(undefined)
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set())
  const triggers = useRef(new Map<string, HTMLButtonElement | null>())

  /** Reads up to `PAGES` pages from `from` (the start when undefined) and appends them, or replaces the list. */
  const read = useCallback(async (from: string | undefined, append: boolean) => {
    const all: ForgetRequest[] = []
    let next = from
    for (let page = 0; page < PAGES; page += 1) {
      const result = await api.listForgetRequests(space.id, next)
      all.push(...result.data)
      next = result.next_cursor
      if (next === undefined) break
    }
    setItems((current) => (append && current !== undefined ? [...current, ...all] : all))
    setCursor(next)
  }, [api, space.id])

  const load = useCallback(async () => {
    setError(undefined)
    try {
      await read(undefined, false)
    } catch (caught) {
      setError(caught)
    }
  }, [read])

  useEffect(() => { void load() }, [load])

  const more = async () => {
    setLoadingMore(true)
    try {
      await read(cursor, true)
    } catch (caught) {
      notify({ text: errorText(caught), tone: "error" })
    } finally {
      setLoadingMore(false)
    }
  }

  const undo = async (request: ForgetRequest) => {
    setAsking(undefined)
    setRunning(request.id)
    try {
      const receipt = await api.undoForgetRequest(request.id)
      notify({ text: t("forgotten.undone", { n: receipt.restored.length }) })
      onChanged()
    } catch (caught) {
      notify({ text: t("forgotten.undoFailed", { error: errorText(caught) }), tone: "error" })
    } finally {
      setRunning(undefined)
      await load()
    }
  }

  const toggleText = (id: string) => {
    const next = new Set(shown)
    if (!next.delete(id)) next.add(id)
    setShown(next)
  }

  if (error !== undefined) return <ErrorState error={error} onRetry={() => { void load() }} />
  if (items !== undefined && items.length === 0) {
    return <StateBlock title={t("forgotten.emptyState")}>{t("forgotten.emptyBody")}</StateBlock>
  }

  return (
    <div className="trash-view forgotten-view">
      <div className="table-wrap table-cards" aria-busy={items === undefined}>
        <table className="table">
          <thead>
            <tr>
              <th>{t("forgotten.col.request")}</th>
              <th>{t("forgotten.col.scope")}</th>
              <th>{t("forgotten.col.memories")}</th>
              <th className="col-time">{t("forgotten.col.time")}</th>
              <th><span className="visually-hidden">{t("common.actions")}</span></th>
            </tr>
          </thead>
          <tbody>
            {items === undefined && Array.from({ length: 3 }, (_unused, index) => (
              <tr key={index} aria-hidden="true">{Array.from({ length: 5 }, (_cell, at) => <td key={at}><Skeleton height={16} /></td>)}</tr>
            ))}
            {items?.map((request) => {
              const open = shown.has(request.id)
              const textId = `forgotten-text-${request.id}`
              return (
                <Fragment key={request.id}>
                  <tr className={asking === request.id ? "has-note" : undefined}>
                    <td className="prose cell-title" data-label={t("forgotten.col.request")}>{maskSecrets(request.text)}</td>
                    <td className="small" data-label={t("forgotten.col.scope")}>
                      {request.keywords.map((keyword) => <span key={keyword} className="kn-tag kn-tag-quiet kn-tag-case">{keyword}</span>)}
                    </td>
                    <td className="forgotten-memories" data-label={t("forgotten.col.memories")}>
                      {request.memories.length === 0
                        ? <span className="muted small">{t("forgotten.none")}</span>
                        : (
                          <>
                            <span className="small">{t("forgotten.count", { n: request.memories.length })}</span>{" "}
                            <button type="button" className="button button-link" aria-expanded={open} aria-controls={textId} onClick={() => { toggleText(request.id) }}>
                              {t(open ? "forgotten.hide" : "forgotten.show")}
                            </button>
                            <ul id={textId} className="forgotten-list" hidden={!open}>
                              {request.memories.map((memory) => <li key={memory.id}>{maskSecrets(memory.text)}</li>)}
                            </ul>
                          </>
                        )}
                    </td>
                    <td className="small nowrap muted col-time" data-label={t("forgotten.col.time")}><Time value={request.requested_at} /></td>
                    <td className="nowrap actions">
                      <span className="actions-row">
                        <button
                          ref={(node) => { triggers.current.set(request.id, node) }}
                          type="button" className="button button-small button-quiet" disabled={running !== undefined || asking !== undefined}
                          aria-busy={running === request.id}
                          onClick={() => { setAsking(request.id) }}
                        >
                          {t("forgotten.undo")}
                        </button>
                      </span>
                    </td>
                  </tr>
                  {asking === request.id && (
                    <tr className="row-detail">
                      <td colSpan={5}>
                        <ConfirmPanel
                          title={t("forgotten.confirm.title", { n: request.memories.length })}
                          confirmLabel={t("forgotten.confirm.action")}
                          returnTo={() => triggers.current.get(request.id)}
                          onCancel={() => { setAsking(undefined) }}
                          onConfirm={() => undo(request)}
                        >
                          <p>{t("forgotten.confirm.body")}</p>
                        </ConfirmPanel>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="view-foot">
        <span>{t("forgotten.foot")}</span>
        {cursor !== undefined && items !== undefined && (
          <>
            <span className="muted">{t("forgotten.capped", { n: items.length.toLocaleString(localeOf(language)) })}</span>
            <button type="button" className="button button-small button-quiet" disabled={loadingMore} aria-busy={loadingMore} onClick={() => { void more() }}>
              {t("common.showMore")}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
