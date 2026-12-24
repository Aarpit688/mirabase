/**
 * The loaded rows of the request log: several paged reads merged by time (`activity-model.ts`), and Live on top.
 *
 * Every first page of the log is one row in the audit log. So a filter reads once, `Load more` reads only what is due,
 * and Live asks one thing every ten seconds, nothing while the tab is hidden, and stops by itself after ten minutes:
 * a tab left on Live writes at most six audit rows a minute and none while hidden.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { edition } from "#edition"
import type { Api } from "../../api.ts"
import type { RequestLog, RequestLogFilters } from "../../observe/types.ts"
import {
  consoleReads, dueReads, inFilters, isOwnPageRead, LIVE_MS, liveRead, liveStep, mergeReads, newestFirst, PAGE_SIZE, type LogRead,
} from "./activity-model.ts"
import { logReads, pastedId, type ActivityFilters } from "./address.ts"

/** The first tick of Live looks back this far at most: older rows are the list's. */
const LIVE_BACK_MS = 5 * 60_000
/** Pages read by themselves while none of the rows read so far may be listed. */
const EMPTY_PAGES = 4

export type LiveState = {
  readonly on: boolean
  /** Ten minutes are over: `start` goes on. */
  readonly paused: boolean
  /** Requests that arrived while the list was scrolled down. */
  readonly held: number
  readonly error: unknown
  /** More arrived between two reads than one read brings. */
  readonly gap: boolean
  readonly start: () => void
  readonly stop: () => void
  readonly show: () => void
}

export type Requests = {
  readonly state: "reading" | "ready" | "failed"
  readonly error: unknown
  readonly rows: readonly RequestLog[]
  /** Every read was read to its end: the number of rows is a total. */
  readonly complete: boolean
  readonly busy: boolean
  /** Why the last page, or the last reload over rows that are still shown, failed. */
  readonly moreError: unknown
  /** This page's own reads among the loaded ones, left out of `rows`. */
  readonly ownReads: number
  /** The requests sent from the console could not be read: the list is without them, and says so. */
  readonly consoleFailed: boolean
  readonly more: () => void
  readonly reload: () => void
  readonly live: LiveState
}

type Loaded = {
  readonly key: string
  readonly state: "ready" | "failed"
  readonly error: unknown
  readonly reads: readonly LogRead[]
  readonly added: readonly RequestLog[]
  readonly consoleFailed: boolean
}

/** What the log is asked for: the filters without what only the browser does with them. */
const keyOf = (filters: ActivityFilters, keyIds: readonly string[] | undefined): string => JSON.stringify([{ ...filters, q: "", view: "" }, keyIds])

export function useRequests(
  { api, self, filters, keyIds, ready, atTop }: {
    readonly api: Api
    readonly self: string
    readonly filters: ActivityFilters
    /** The keys of the chosen agent; `undefined` without one. */
    readonly keyIds: readonly string[] | undefined
    /** `false`: another view is open, or the keys are not known yet. Nothing is read. */
    readonly ready: boolean
    readonly atTop: () => boolean
  },
): Requests {
  const [loaded, setLoaded] = useState<Loaded | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [moreError, setMoreError] = useState<unknown>(undefined)
  const [turn, setTurn] = useState(0)
  const [held, setHeld] = useState<readonly RequestLog[]>([])
  const [on, setOn] = useState(false)
  const [paused, setPaused] = useState(false)
  const [liveError, setLiveError] = useState<unknown>(undefined)
  const [gap, setGap] = useState(false)
  const key = keyOf(filters, keyIds)
  // What a timer or an answer that arrives late must see: the newest of each.
  const now = useRef({ api, filters, keyIds, key, atTop })
  now.current = { api, filters, keyIds, key, atTop }
  /** When the log was last asked, and the newest request known: where the next tick of Live starts. */
  const asked = useRef(0)
  const newest = useRef(0)
  const generation = useRef(0)

  const read = useCallback(async (one: RequestLogFilters, cursor?: string): Promise<LogRead> => {
    const page = await now.current.api.requestLogs(one, cursor, PAGE_SIZE)
    return { filters: one, rows: page.data, next: page.next_cursor }
  }, [])

  useEffect(() => {
    if (!ready) return
    const mine = ++generation.current
    const at = Date.now()
    const { filters: wanted, keyIds: keys } = now.current
    // The local edition has no console sessions: what a person asks there is logged under their key.
    const extra = edition.name === "local" ? [] : consoleReads(wanted, at)
    setBusy(true)
    setMoreError(undefined)
    void (async () => {
      let consoleFailed = false
      try {
        const [main, side] = await Promise.all([
          Promise.all(logReads(wanted, keys, at).map((one) => read(one))),
          Promise.all(extra.map((one) => read(one).catch(() => { consoleFailed = true; return undefined }))),
        ])
        if (mine !== generation.current) return
        const reads = [...main, ...side.filter((one) => one !== undefined)]
        asked.current = Date.now()
        newest.current = Math.max(at - LIVE_BACK_MS, ...reads.flatMap((one) => (one.rows[0] === undefined ? [] : [Date.parse(one.rows[0].created_at)])))
        setLoaded({ key, state: "ready", error: undefined, reads, added: [], consoleFailed })
        setHeld([])
        setGap(false)
      } catch (error) {
        if (mine !== generation.current) return
        // The same list read again: its rows stay, and the foot says why they are not newer.
        setLoaded((last) => (last?.key === key && last.state === "ready" ? last : { key, state: "failed", error, reads: [], added: [], consoleFailed: false }))
        setMoreError(error)
      }
      setBusy(false)
    })()
    return () => { generation.current += 1 }
  }, [ready, key, turn, read])

  const current = ready && loaded?.key === key ? loaded : undefined
  const merged = useMemo(() => {
    if (current === undefined) return { rows: [], own: 0 }
    const all = mergeReads(current.reads, current.added)
    const rows = all.filter((log) => !isOwnPageRead(log, self, now.current.filters))
    return { rows, own: all.length - rows.length }
  }, [current, self])
  const complete = current?.state === "ready" && current.reads.every((one) => one.next === undefined)

  const running = useRef(false)
  const more = useCallback(() => {
    if (current === undefined || running.current) return
    const due = dueReads(current.reads)
    if (due.length === 0) return
    const mine = generation.current
    running.current = true
    setBusy(true)
    setMoreError(undefined)
    void (async () => {
      try {
        const pages = new Map(await Promise.all(due.map(async (one) => [one, await read(one.filters, one.next)] as const)))
        if (mine === generation.current) {
          setLoaded((last) => (last === undefined ? last : {
            ...last, reads: last.reads.map((one) => { const page = pages.get(one); return page === undefined ? one : { ...one, rows: [...one.rows, ...page.rows], next: page.next } }),
          }))
        }
      } catch (error) {
        if (mine === generation.current) setMoreError(error)
      }
      running.current = false
      if (mine === generation.current) setBusy(false)
    })()
  }, [current, read])

  // Rows were read and none may be listed yet (this page's own reads, or nothing above the horizon): read on a little.
  const tried = useRef({ key: "", n: 0 })
  if (tried.current.key !== key) tried.current = { key, n: 0 }
  const reading = current?.state === "ready" && merged.rows.length === 0 && !complete && moreError === undefined && tried.current.n < EMPTY_PAGES
  useEffect(() => {
    if (!reading || busy) return
    tried.current.n += 1
    more()
  }, [reading, busy, more])

  // ---- Live ----
  const startedAt = useRef(0)
  const start = useCallback(() => { startedAt.current = Date.now(); setPaused(false); setLiveError(undefined); setGap(false); setOn(true) }, [])
  const stop = useCallback(() => { setOn(false); setPaused(false); setLiveError(undefined) }, [])
  const add = useCallback((fresh: readonly RequestLog[]) => {
    setLoaded((last) => (last === undefined ? last : { ...last, added: [...last.added, ...fresh] }))
  }, [])
  const known = useRef<ReadonlySet<string>>(new Set())
  known.current = useMemo(() => new Set([...merged.rows, ...held].map((log) => log.id)), [merged.rows, held])
  const listed = current?.state === "ready"
  useEffect(() => {
    if (!on || paused || !listed) return
    let live = true
    let waiting = false
    const tick = async () => {
      const step = liveStep({ startedAt: startedAt.current, now: Date.now(), visible: typeof document === "undefined" || document.visibilityState !== "hidden" })
      if (step === "pause") { setPaused(true); return }
      if (step === "skip" || waiting) return
      waiting = true
      const { api: source, filters: wanted, keyIds: keys } = now.current
      const before = newest.current
      asked.current = Date.now()
      try {
        const page = await source.requestLogs(liveRead(wanted, keys, before), undefined, PAGE_SIZE)
        if (!live) return
        const last = page.data[page.data.length - 1]
        if (page.next_cursor !== undefined && last !== undefined && Date.parse(last.created_at) > before) setGap(true)
        newest.current = Math.max(before, ...page.data.map((log) => Date.parse(log.created_at)))
        const fresh = page.data.filter((log) => !known.current.has(log.id) && inFilters(log, wanted, keys) && !isOwnPageRead(log, self, wanted))
        if (fresh.length > 0) {
          if (now.current.atTop()) add(fresh)
          else setHeld((last) => [...last, ...fresh].sort(newestFirst))
        }
        setLiveError(undefined)
      } catch (error) {
        if (live) setLiveError(error)
      }
      waiting = false
    }
    if (Date.now() - asked.current >= LIVE_MS) void tick()
    const timer = setInterval(() => { void tick() }, LIVE_MS)
    return () => { live = false; clearInterval(timer) }
  }, [on, paused, listed, key, self, add])
  const show = useCallback(() => {
    if (held.length === 0) return
    add(held)
    setHeld([])
  }, [held, add])

  return {
    state: current === undefined || reading ? "reading" : current.state, error: current?.error, rows: merged.rows, complete, busy, moreError, ownReads: merged.own,
    consoleFailed: current?.consoleFailed === true, more, reload: useCallback(() => { setTurn((last) => last + 1) }, []),
    live: { on, paused, held: held.length, error: liveError, gap, start, stop, show },
  }
}

/** A paste is looked up when the typing rests: each lookup is a row in the audit log. */
export const PASTE_REST_MS = 300

export type Pasted =
  | { readonly state: "reading" | "none" }
  | { readonly state: "found"; readonly rows: readonly RequestLog[] }
  | { readonly state: "failed"; readonly error: unknown }

/** The requests an id in the filter field names; `undefined` while the field holds ordinary text. */
export function usePasted(api: Api, q: string, enabled: boolean): { readonly found: Pasted | undefined; readonly again: () => void } {
  const [answer, setAnswer] = useState<{ readonly q: string; readonly found: Pasted } | undefined>(undefined)
  const [turn, setTurn] = useState(0)
  const pasted = enabled ? pastedId(q) : undefined
  const id = pasted?.id
  const by = pasted?.by
  useEffect(() => {
    if (id === undefined || by === undefined) return
    let live = true
    const settle = (found: Pasted) => { if (live) setAnswer({ q: id, found }) }
    const timer = setTimeout(() => {
      const read = by === "log" ? api.requestLog(id).then((log) => [log]) : api.requestLogs(by === "request" ? { request_id: id } : { trace_id: id }, undefined, PAGE_SIZE).then((page) => page.data)
      read.then(
        (rows) => { settle(rows.length === 0 ? { state: "none" } : { state: "found", rows }) },
        (error: unknown) => { settle((error as { status?: unknown } | null)?.status === 404 ? { state: "none" } : { state: "failed", error }) },
      )
    }, PASTE_REST_MS)
    return () => { live = false; clearTimeout(timer) }
  }, [api, id, by, turn])
  const again = useCallback(() => { setAnswer(undefined); setTurn((last) => last + 1) }, [])
  return { found: id === undefined ? undefined : answer?.q === id ? answer.found : { state: "reading" }, again }
}
