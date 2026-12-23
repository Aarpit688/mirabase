/**
 * `status=forgotten`: the memories forgotten in this Space, for a session that could restore them. The text is what a
 * person asked to forget, so it stays hidden until `Show`, and then with credential-like spans masked. A memory
 * retired by a request made in a conversation is taken back with its request (after a confirm: the request may have
 * retired several); one forgotten directly (in the console, through the API) is restored on its own. The page bar
 * counts the rows (`onCount`) and the page's filter field narrows them by the text as it is shown here, masked.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import type { Api, ForgetRequest } from "../../api.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import { maskSecrets } from "../../layers/memory-life.ts"
import { notify } from "../../shell/notices.tsx"
import type { Memory } from "../../space-data.ts"
import { tallyOf, type Tally } from "../../tally.ts"
import { formatDateTime, formatTimestamp } from "../../time.ts"
import { Skeleton, StateBlock, useErrorText } from "../../ui.tsx"
import { ConfirmFoot } from "../../x/ConfirmFoot.tsx"
import { MEMORY_STRINGS } from "./strings.ts"

type Row = { readonly id: string; readonly text: string; readonly at: string | undefined; readonly request: ForgetRequest | undefined }

export function ForgottenView({ api, spaceId, q = "", onCount, onChanged }: {
  readonly api: Api
  readonly spaceId: string
  /** The text of the page's filter field. */
  readonly q?: string
  /** How many memories are forgotten: exact once both lists are read to their end, `undefined` while unknown. */
  readonly onCount?: ((count: Tally | undefined) => void) | undefined
  /** Memories are in effect again: the page reads its list. */
  readonly onChanged: () => void
}) {
  const s = useStrings(MEMORY_STRINGS)
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const [memories, setMemories] = useState<readonly Memory[] | undefined>(undefined)
  const [requests, setRequests] = useState<readonly ForgetRequest[]>([])
  const [cursors, setCursors] = useState<{ readonly memories?: string | undefined; readonly requests?: string | undefined }>({})
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set())
  const [asking, setAsking] = useState<Row | undefined>(undefined)
  const [running, setRunning] = useState<string | undefined>(undefined)
  const buttons = useRef(new Map<string, HTMLButtonElement | null>())

  const read = useCallback(async (from: { readonly memories?: string | undefined; readonly requests?: string | undefined } | undefined) => {
    setBusy(true)
    setError("")
    try {
      const first = from === undefined
      const [found, asked] = await Promise.all([
        first || from.memories !== undefined ? api.findMemories(spaceId, { status: "forgotten" }, from?.memories) : undefined,
        first || from.requests !== undefined ? api.listForgetRequests(spaceId, from?.requests) : undefined,
      ])
      setMemories((now) => [...(first ? [] : now ?? []), ...(found?.data ?? [])])
      setRequests((now) => [...(first ? [] : now), ...(asked?.data ?? [])])
      setCursors({ memories: found?.next_cursor, requests: asked?.next_cursor })
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy(false)
    }
  }, [api, spaceId, errorText])
  useEffect(() => {
    setMemories(undefined)
    setRequests([])
    void read(undefined)
  }, [read])

  // One row per forgotten memory, newest first: those of the list, and those only a request names.
  const rows = useMemo((): readonly Row[] => {
    const requestOf = new Map<string, ForgetRequest>()
    for (const request of requests) for (const memory of request.memories) requestOf.set(memory.id, request)
    const byId = new Map<string, Row>()
    for (const memory of memories ?? []) byId.set(memory.id, { id: memory.id, text: memory.text, at: memory.forgotten_at, request: requestOf.get(memory.id) })
    for (const request of requests) for (const memory of request.memories) if (!byId.has(memory.id)) byId.set(memory.id, { id: memory.id, text: memory.text, at: memory.forgotten_at, request })
    return [...byId.values()].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""))
  }, [memories, requests])

  const more = cursors.memories !== undefined || cursors.requests !== undefined
  const known = memories !== undefined
  const told = useRef(onCount)
  told.current = onCount
  useEffect(() => { told.current?.(known ? tallyOf(rows.length, !more) : undefined) }, [known, rows.length, more])
  useEffect(() => () => { told.current?.(undefined) }, [])
  const needle = q.trim().toLowerCase()
  const listed = useMemo(() => (needle === "" ? rows : rows.filter((row) => maskSecrets(row.text).toLowerCase().includes(needle))), [rows, needle])

  const undo = async (row: Row) => {
    setAsking(undefined)
    setRunning(row.id)
    try {
      if (row.request === undefined) {
        await api.restoreMemory(row.id)
        notify({ text: s("restored") })
      } else {
        const receipt = await api.undoForgetRequest(row.request.id)
        notify({ text: s("fg.undone", { n: receipt.restored.length }) })
      }
      onChanged()
      await read(undefined)
    } catch (caught) {
      notify({ tone: "bad", text: errorText(caught) })
    } finally {
      setRunning(undefined)
    }
  }

  if (memories === undefined && error === "") {
    return <div className="x-mem-fg" aria-busy="true">{Array.from({ length: 6 }, (_, index) => <div key={index} className="x-mem-fg-row" aria-hidden="true"><Skeleton width={`${String(40 + (index * 17) % 40)}%`} height={12} /></div>)}</div>
  }
  if (memories === undefined) {
    return <StateBlock tone="error" title={s("fg.failed")} action={<button type="button" className="x-button" onClick={() => { void read(undefined) }}>{t("common.retry")}</button>}>{error}</StateBlock>
  }
  if (rows.length === 0 && !more) return <StateBlock title={s("fg.empty")} />
  if (listed.length === 0 && !more) return <StateBlock title={s("none")} />
  return (
    <div className="x-mem-fg">
      {asking !== undefined && (
        <div className="x-mem-fg-ask">
          <ConfirmFoot
            danger={false} text={{ title: s("fg.undo.title"), body: s("fg.undo.body", { n: asking.request?.memories.length ?? 1 }), confirm: t("x.undo") }}
            onConfirm={() => undo(asking)} onCancel={() => { setAsking(undefined) }} returnTo={() => buttons.current.get(asking.id)}
          />
        </div>
      )}
      <table className="x-mem-fg-table" aria-label={s("fg.list")}>
        <thead>
          <tr><th scope="col">{s("col.memory")}</th><th scope="col">{s("fg.col.by")}</th><th scope="col">{s("fg.col.when")}</th><th scope="col"><span className="visually-hidden">{t("common.actions")}</span></th></tr>
        </thead>
        <tbody>
          {listed.map((row) => {
            const open = shown.has(row.id)
            return (
              <tr key={row.id} className="x-mem-fg-row">
                <td className="x-mem-fg-text" id={`x-mem-fg-${row.id}`}>{open ? maskSecrets(row.text) : <span className="x-mem-fg-hidden" aria-hidden="true">••••••••••••</span>}</td>
                <td>{s(row.request === undefined ? "fg.byPerson" : "fg.request")}</td>
                <td>{row.at === undefined ? "–" : <time dateTime={row.at} title={formatTimestamp(row.at, language)}>{formatDateTime(row.at, language)}</time>}</td>
                <td className="x-mem-fg-acts">
                  <button
                    type="button" className="x-link" aria-expanded={open} aria-controls={`x-mem-fg-${row.id}`}
                    onClick={() => { setShown((now) => { const next = new Set(now); if (open) next.delete(row.id); else next.add(row.id); return next }) }}
                  >
                    {s(open ? "fg.hide" : "fg.show")}
                  </button>
                  <button
                    ref={(node) => { buttons.current.set(row.id, node) }} type="button" className="x-link" disabled={running !== undefined}
                    onClick={() => { if (row.request === undefined) void undo(row); else setAsking(row) }}
                  >
                    {t("x.undo")}
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {(more || error !== "") && (
        <div className="x-list-foot">
          {error !== "" && <span role="alert">{error}</span>}
          {more && <button type="button" className="x-link" disabled={busy} onClick={() => { void read(cursors) }}>{t("common.more")}</button>}
        </div>
      )}
    </div>
  )
}
