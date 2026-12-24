/**
 * Memory (`/memory`): what the Space has learned, as a list beside its graph, a full-width list, or a timeline.
 *
 * The address holds everything: `status=` (none is In effect: what holds now, without the memories to review),
 * `view=graph|list|timeline` (To review is always the list, where decisions are made in bulk; a phone opens the
 * list), `q`, `kind`, `source`, and the open record (`open=memory:<id>`, `open=memory:new` for the Add form,
 * `open=profile`). The memories come from the board (100 per `Load more`, the replaced, closed and rejected ones in
 * lists of their own); a filter by text or kind asks the server while the default list is not read to its end, and
 * every other filter narrows the loaded rows. The list, the graph and the count in the bar are of the same rows. No
 * read returns a total, so the count is a lower bound until its lists are read to their end, and a dash while one of
 * them is on its way or could not be read.
 *
 * Confirm, Reject and Correct are held calls (`shell/held.ts`): the row stays, struck through, the focus moves to the
 * next row, and the row carries the Undo until the call is sent. Once nothing is held or on its way the lists are
 * read again, once; until then a decided row offers no further decision.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { kindLabel, useBoard } from "../board.tsx"
import { useI18n, useStrings } from "../i18n.ts"
import { MEMORY_PROFILE_FEATURE } from "../knowledge-api.ts"
import { lifeStateOf, listsRead, stateTally } from "../layers/memory-life.ts"
import * as heldStore from "../shell/held.ts"
import { useKeys } from "../shell/keys.ts"
import { needCount, useNeeds } from "../shell/needs-store.ts"
import { notify } from "../shell/notices.tsx"
import { buildMemoryGraph, EMPTY_SNAPSHOT, linkReplacements, MEMORY_KINDS, MEMORY_LISTS, type GraphNode, type Memory as MemoryRecord, type MemoryList as MemoryListName } from "../space-data.ts"
import { tallyText, type Tally } from "../tally.ts"
import { Skeleton, useErrorText } from "../ui.tsx"
import { ConfirmFoot } from "../x/ConfirmFoot.tsx"
import { FilterBar } from "../x/FilterBar.tsx"
import { FilterPicker, type PickGroup } from "../x/FilterPicker.tsx"
import { followLink, hrefOf, NEW_ID, onLinkClick, readRecord, useAddress, useOpen } from "../x/open.ts"
import { PageBar } from "../x/PageBar.tsx"
import { RadioGroup } from "../x/RadioGroup.tsx"
import { mayDecide, offerVerbs, useVerbs, type Verb, type VerbScope, type VerbSet } from "../x/registry.ts"
import { SelectionBar } from "../x/SelectionBar.tsx"
import { fileHref } from "../x/SourceStamp.tsx"
import type { BoardState, PageProps, VerbChange } from "../x/types.ts"
import { useCaps } from "../x/use-caps.ts"
import { usePhone } from "../x/use-phone.ts"
import { keyHint, useVerbRun } from "../x/VerbButtons.tsx"
import { AddMemory } from "./memory/AddMemory.tsx"
import { ForgottenView } from "./memory/ForgottenView.tsx"
import { MemoryInspector, ProfileInspector } from "./memory/MemoryInspector.tsx"
import { MemoryList } from "./memory/MemoryList.tsx"
import {
  hasOrigin, listsOf, MEMORY_SOURCES, MEMORY_VIEWS, nextAfter, rowsOf, sourceOf, statusOf, statusTally, viewOf,
  type MemoryStatusParam, type MemoryViewName,
} from "./memory/rows.ts"
import { MEMORY_STRINGS, type MemoryKey } from "./memory/strings.ts"
import { mayRestore as mayRestoreWith } from "./memory/verbs.ts"
import "./memory/memory.css"

// The graph brings the layout code and the canvas; the timeline its own styles: each is read when first shown.
const MemoryGraph = lazy(() => import("./memory/MemoryGraph.tsx"))
const MemoryLife = lazy(() => import("../layers/MemoryLife.tsx").then((module) => ({ default: module.MemoryLife })))

export type MemoryProps = PageProps

type Found = { readonly key: string; readonly items: readonly MemoryRecord[]; readonly cursor: string | undefined; readonly busy: boolean; readonly error: string }

/**
 * The server's answer to a filter by text or kind over the default list (`status: "in_effect"`), asked while that
 * list is not read to its end. `undefined` while no such filter is set: the page narrows its loaded rows itself.
 */
function useFound(api: PageProps["api"], spaceId: string | undefined, q: string, kind: string | undefined, on: boolean): { readonly found: Found | undefined; readonly more: () => void; readonly retry: () => void } {
  const errorText = useErrorText()
  const key = on && spaceId !== undefined ? `${spaceId}\u0000${q}\u0000${kind ?? ""}` : undefined
  const [found, setFound] = useState<Found | undefined>(undefined)
  const [turn, setTurn] = useState(0)
  const read = useCallback(async (forKey: string, cursor: string | undefined) => {
    if (spaceId === undefined) return
    setFound((now) => (now?.key === forKey ? { ...now, busy: true, error: "" } : { key: forKey, items: [], cursor: undefined, busy: true, error: "" }))
    try {
      const page = await api.findMemories(spaceId, { status: "in_effect", ...(q === "" ? {} : { q }), ...(kind === undefined ? {} : { kind }) }, cursor)
      setFound((now) => (now?.key !== forKey ? now : { key: forKey, items: cursor === undefined ? page.data : [...now.items, ...page.data], cursor: page.next_cursor, busy: false, error: "" }))
    } catch (caught) {
      setFound((now) => (now?.key !== forKey ? now : { ...now, busy: false, error: errorText(caught) }))
    }
  }, [api, spaceId, q, kind, errorText])
  useEffect(() => {
    if (key === undefined) { setFound(undefined); return }
    // A moment after the last key stroke, so a word is asked once.
    const timer = setTimeout(() => { void read(key, undefined) }, 250)
    return () => { clearTimeout(timer) }
  }, [key, read, turn])
  return {
    found: key === undefined ? undefined : found?.key === key ? found : { key, items: [], cursor: undefined, busy: true, error: "" },
    more: () => { if (key !== undefined && found?.key === key && found.cursor !== undefined && !found.busy) void read(key, found.cursor) },
    retry: () => { setTurn((now) => now + 1) },
  }
}

/** Whether the keyboard focus is in the list: Y, N, E and Delete then act on the row the person moved to. */
function focusInList(): boolean {
  return typeof document !== "undefined" && document.activeElement instanceof Element && document.activeElement.closest('[data-keys~="list"]') !== null
}

function focusInInspector(): boolean {
  return typeof document !== "undefined" && document.activeElement instanceof Element && document.activeElement.closest(".x-inspector") !== null
}

/** The states the picker offers. To review is not one of them: its chip is that filter. */
const PICKED_STATUSES = ["confirmed", "replaced", "rejected", "dormant", "forgotten"] as const satisfies readonly MemoryStatusParam[]
const COUNT_KEY: Readonly<Record<MemoryStatusParam | "in_effect", MemoryKey>> = {
  in_effect: "count.in_effect", candidate: "count.candidate", confirmed: "count.confirmed", replaced: "count.replaced",
  rejected: "count.rejected", dormant: "count.dormant", forgotten: "count.forgotten",
}

export function Memory(props: MemoryProps) {
  const { api, session, space, spaces, features } = props
  const s = useStrings(MEMORY_STRINGS)
  const { t, language } = useI18n()
  const { params, set } = useAddress()
  const { ref, open, step, close } = useOpen()
  const phone = usePhone()
  const board = useBoard(api, { history: true })
  // The board follows the Space of the address a moment later: until then its rows are another Space's.
  const mine = space !== undefined && board.space?.id === space.id
  const snapshot = mine ? board.snapshot : EMPTY_SNAPSHOT
  const reading = spaces === "reading" || (space !== undefined && (!mine || board.loading))
  const caps = useCaps(api, session, space)
  const needs = useNeeds(api)
  const settled = heldStore.useSettled()

  const status = statusOf(params)
  const view = viewOf(params, phone)
  const source = hasOrigin(snapshot.memories) ? sourceOf(params) : undefined
  const q = (params.get("q") ?? "").slice(0, 200)
  const needle = q.trim()
  // The engine writes kinds beyond the ones listed here (a task, an outcome): the address may name any of them.
  const kind = params.get("kind") || undefined
  const mayRestore = mayRestoreWith(caps)
  // The timeline without a status is every state side by side.
  const everyState = view === "timeline" && status === undefined

  // ---- the rows ----
  const asksServer = status === undefined && view !== "timeline" && snapshot.more.memories !== undefined && (needle !== "" || kind !== undefined)
  const { found, more: moreFound, retry: retryFound } = useFound(api, space?.id, needle, kind, mine && asksServer)
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const rows = useMemo(() => {
    const base = found === undefined ? snapshot.memories : linkReplacements(found.items, [...snapshot.memories, ...found.items])
    return rowsOf(base, { status: everyState ? "any" : status, source, ...(found === undefined ? { q: needle, kind } : {}) }).filter((memory) => !gone.has(memory.id))
  }, [found, snapshot.memories, everyState, status, needle, kind, source, gone])
  const rowIds = useMemo(() => rows.map((memory) => memory.id), [rows])
  const paths = useMemo(() => new Map(snapshot.entries.map((entry) => [entry.id, entry.file?.path ?? entry.title])), [snapshot.entries])

  // The lists the view is read from. `Load more` reads on the first of them that has more, else the server's answer.
  const needed: readonly MemoryListName[] = everyState ? MEMORY_LISTS : listsOf(status)
  const unread = (snapshot.unread ?? []).filter((list) => needed.includes(list))
  const nextList = needed.find((list) => snapshot.more[list] !== undefined)
  // A history list is on its way only while it is neither held nor known to have failed.
  const historyWaits = mine && board.error === "" && needed.some((list) => list !== "memories" && snapshot[list] === undefined && !unread.includes(list))
  const partial = found !== undefined ? found.cursor !== undefined : nextList !== undefined
  const loadMore = () => { if (found !== undefined) moreFound(); else if (nextList !== undefined) board.loadMore(nextList) }
  const loadingMore = found !== undefined ? found.busy : board.loadingMore !== undefined
  const filtered = needle !== "" || kind !== undefined || source !== undefined

  // ---- what was decided here, until the lists say it themselves ----
  // A sent decision whose lists were read again since: its row is drawn as the server has it now.
  const [reread, setReread] = useState<ReadonlyMap<string, heldStore.Settled>>(new Map())
  const decided = useMemo(() => new Map([...settled].filter(([id, mark]) => mark.state !== "failed" && reread.get(id) !== mark)), [settled, reread])
  const refresh = board.refreshMemories
  const readAgain = useCallback(() => {
    const sent = [...heldStore.settledNow()].filter(([, mark]) => mark.state === "sent")
    void refresh().then((read) => { if (read && sent.length > 0) setReread((now) => new Map([...now, ...sent])) })
  }, [refresh])
  // Sent or failed, and nothing is held or on its way any more: the lists and the counts are read again, once.
  useEffect(() => heldStore.onSettled(readAgain), [readAgain])
  // A whole read of the Space (a forget taken back) is as good: what it holds is after every decision sent before it.
  const wasLoading = useRef(board.loading)
  useEffect(() => {
    const before = wasLoading.current
    wasLoading.current = board.loading
    if (!before || board.loading || board.error !== "") return
    const sent = [...heldStore.settledNow()].filter(([, mark]) => mark.state === "sent")
    if (sent.length > 0) setReread((now) => new Map([...now, ...sent]))
  }, [board.loading, board.error])

  // ---- verbs: the ticked rows, else the row the person moved to, else the open record ----
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [focusRow, setFocusRow] = useState<MemoryRecord | undefined>(undefined)
  const done = useCallback((change: VerbChange) => {
    if (change.removed !== undefined) {
      const removed = change.removed
      setGone((now) => new Set([...now, ...removed]))
      // Only what is gone loses its tick: after a run that stopped part-way the ticks say what was not forgotten.
      setTicked((now) => (removed.some((id) => now.has(id)) ? new Set([...now].filter((id) => !removed.includes(id))) : now))
    }
    if (change.reload === true) { setGone(new Set()); board.reload(); return }
    // A decision that is held, on its way or just answered: its lists are read when nothing is held any more
    // (`onSettled`). Reading them now would take the row out from under the person who is deciding on the next one.
    const now = heldStore.settledNow()
    if (change.changed !== undefined && change.changed.every((id) => now.has(id))) return
    readAgain()
  }, [board.reload, readAgain])
  const scope = useMemo<VerbScope>(() => ({ api, spaceId: space?.id, caps, done }), [api, space?.id, caps, done])
  // A row whose decision was made here offers no further one until it is read again.
  const free = useCallback((memory: MemoryRecord | undefined): readonly MemoryRecord[] => (memory === undefined || decided.has(memory.id) ? [] : [memory]), [decided])
  const openRow = ref?.kind === "memory" ? rows.find((memory) => memory.id === ref.id) : undefined
  const focused = focusRow === undefined ? undefined : rows.find((memory) => memory.id === focusRow.id)
  // The rows the verbs act on, which is also the number the bar says: a ticked row that a filter took away is not one.
  const tickedRows = useMemo(() => rows.filter((memory) => ticked.has(memory.id) && !decided.has(memory.id)), [rows, ticked, decided])
  const bulkVerbs = useVerbs<MemoryRecord>("memory", tickedRows, scope)
  const focusVerbs = useVerbs<MemoryRecord>("memory", useMemo(() => free(focused), [free, focused]), scope)
  const openVerbs = useVerbs<MemoryRecord>("memory", useMemo(() => free(openRow), [free, openRow]), scope)
  const selecting = tickedRows.length > 0
  useEffect(() => {
    offerVerbs(selecting ? bulkVerbs : openRow !== undefined ? openVerbs : focusVerbs)
    return () => { offerVerbs(undefined) }
  }, [selecting, openRow, bulkVerbs, openVerbs, focusVerbs])
  const bulkRun = useVerbRun(bulkVerbs)
  const focusRun = useVerbRun(focusVerbs)
  const openRun = useVerbRun(openVerbs)
  const asking = bulkRun.asking ?? focusRun.asking ?? openRun.asking
  const answer = bulkRun.asking !== undefined ? bulkRun : focusRun.asking !== undefined ? focusRun : openRun

  // A decision was made: the ticks go, and the keyboard focus moves to the row after the one decided.
  const [focusId, setFocusId] = useState<string | undefined>(undefined)
  const seen = useRef(settled)
  useEffect(() => {
    const before = seen.current
    seen.current = settled
    const fresh = [...settled.keys()].filter((id) => !before.has(id))
    if (fresh.length === 0) return
    setTicked((now) => (fresh.some((id) => now.has(id)) ? new Set() : now))
    // Decided from the inspector (its buttons, Previous and Next): the focus stays there.
    if (focusInInspector()) return
    const last = fresh.reduce((latest, id) => (rowIds.indexOf(id) > rowIds.indexOf(latest) ? id : latest), fresh[0] ?? "")
    const next = rowIds.slice(rowIds.indexOf(last) + 1).find((id) => !settled.has(id)) ?? nextAfter(rowIds, last)
    if (next !== undefined) setFocusId(next)
  }, [settled, rowIds])
  // Ticks belong to the rows in view: another status, view or filter starts without them.
  useEffect(() => { setTicked(new Set()) }, [status, view, space?.id, needle, kind, source])
  useEffect(() => { setGone(new Set()); setReread(new Map()) }, [space?.id])

  const adding = ref?.kind === "memory" && ref.id === NEW_ID
  // `fileAdds` off: this console adds no content, agents and keys do (`edition/types.ts`).
  const canAdd = space !== undefined && caps.fileAdds && caps.spaceRole !== "viewer" && caps.granted.has("knowledge:write")
  const addReason = space === undefined || canAdd || !caps.known ? undefined : !caps.fileAdds ? s("addOff") : t("x.readOnly", { owner: t("x.spaceOwner") })
  const add = () => { if (canAdd) open({ kind: "memory", id: NEW_ID }) }
  const clearFilters = () => { set({ q: undefined, kind: undefined, source: undefined }, { replace: true }) }
  // A letter or Delete acts on the ticked rows, else on the row the person moved to, else on the open record: never
  // on a row that only holds the list's tab stop.
  const viaKey = (id: string) => (): void | false => {
    const target: readonly [VerbSet<MemoryRecord>, typeof bulkRun] | undefined = selecting ? [bulkVerbs, bulkRun]
      : focused !== undefined && focusInList() ? [focusVerbs, focusRun]
        : openRow !== undefined ? [openVerbs, openRun] : undefined
    if (target === undefined) return false
    const [verbs, run] = target
    const verb: Verb<MemoryRecord> | undefined = (selecting ? verbs.bulk : verbs.menu).find((item) => item.id === id)
    if (verb === undefined) return false
    run.start(verb)
  }
  useKeys("page", {
    c: () => { if (!canAdd) return false; add() },
    y: viaKey("confirm"), n: viaKey("reject"), e: viaKey("correct"), Delete: viaKey("forget"),
    // After the record (the inspector answers first): the selection, then the filter.
    Escape: () => {
      if (ticked.size > 0) { setTicked(new Set()); return }
      if (!filtered) return false
      clearFilters()
    },
  })

  // ---- the bars ----
  const review = needs === undefined || space === undefined ? undefined : needCount(needs, space.id).review
  const fallbackView: MemoryViewName = phone ? "list" : "graph"
  const setView = (next: MemoryViewName) => { set({ view: next === fallbackView ? undefined : next }) }
  const statusName = (item: MemoryStatusParam): string => (item === "confirmed" ? t("x.status.confirmed") : item === "candidate" ? t("x.status.toReview") : t(`status.${item}`))
  const forgotten = status === "forgotten"
  // Dormant and Forgotten are offered where they can hold something for this person, and while they are chosen.
  const offered = PICKED_STATUSES.filter((item) => item === status
    || (item === "dormant" ? snapshot.memories.some((memory) => lifeStateOf(memory) === "dormant") : item !== "forgotten" || mayRestore))
  // The kinds the console names, then any other kind the memories in hand or the address carry.
  const kinds = [...new Set([...MEMORY_KINDS, ...snapshot.memories.map((memory) => memory.kind), ...(kind === undefined ? [] : [kind])])]
  const stateGroup: PickGroup = { id: "status", label: s("col.state"), options: offered.map((item) => ({ id: item, label: statusName(item) })) }
  const groups: readonly PickGroup[] = forgotten ? [stateGroup] : [
    stateGroup,
    { id: "kind", label: s("kind"), options: kinds.map((item) => ({ id: item, label: kindLabel(item, language) })) },
    ...(hasOrigin(snapshot.memories) ? [{ id: "source", label: s("source"), options: MEMORY_SOURCES.map((item) => ({ id: item, label: s(`source.${item}`) })) }] : []),
  ]
  const pickers = (
    <FilterPicker
      // The forgotten memories have their own list, read by state alone: the picker is that one filter there.
      label={forgotten ? s("col.state") : s("filters")} groups={groups}
      values={{ status: status === "candidate" ? undefined : status, kind, source }}
      onPick={(group, option) => { set(group === "status" && option === "forgotten" ? { status: option, kind: undefined, source: undefined } : { [group]: option }) }}
    />
  )
  const right = (
    <>
      {/* Its place is held until the features are read; a deployment without a profile has no link. */}
      {(features === undefined || features.has(MEMORY_PROFILE_FEATURE)) && (
        <a
          className="x-link x-mem-profile" href={hrefOf("/memory", { kind: "profile", id: "" }, params)} aria-current={ref?.kind === "profile" ? "true" : undefined}
          style={features === undefined ? { visibility: "hidden" } : undefined} onClick={onLinkClick}
        >
          {s("profile")}
        </a>
      )}
      <RadioGroup<MemoryViewName>
        label={s("view")} className="x-seg x-mem-seg" value={view} onChange={setView}
        // To review and Forgotten are lists: the other two views do not apply there.
        disabled={status === "candidate" || forgotten}
        options={MEMORY_VIEWS.map((item) => ({ id: item, testId: `view-${item}`, label: <><i aria-hidden="true" /><span>{s(`view.${item}` as MemoryKey)}</span></> }))}
      />
    </>
  )
  const bar = asking !== undefined
    ? <div className="x-selectionbar x-mem-ask"><ConfirmFoot text={asking.text} danger={asking.verb.danger === true} onConfirm={answer.confirm} onCancel={answer.cancel} /></div>
    : selecting
      ? <SelectionBar count={tickedRows.length} set={bulkVerbs} onClear={() => { setTicked(new Set()) }} />
      : (
        <FilterBar
          field={{
            value: q, label: s("filter"), onChange: (value) => { set({ q: value === "" ? undefined : value }, { replace: true }) },
            // With a status chosen the server does not filter by text: say what the field looks through.
            note: needle !== "" && found === undefined && partial && !forgotten ? t("x.inLoadedRows") : undefined,
            found: needle === "" || forgotten || reading || found?.busy === true ? undefined : s("count.all", { n: rows.length }),
          }}
          left={pickers}
          chips={[{
            id: "review", label: t("x.status.toReview"), tone: "info", on: status === "candidate", ...(review === undefined ? {} : { count: review }),
            onToggle: () => { set({ status: status === "candidate" ? undefined : "candidate" }) },
          }]}
          right={right}
        />
      )

  // ---- the body ----
  const clear = <button type="button" className="x-button" onClick={clearFilters}>{t("common.clearFilters")}</button>
  const listState: BoardState = spaces === "none" ? { kind: "empty", title: s("noSpace") }
    : mine && board.denied ? { kind: "denied", title: s("denied"), body: s("denied.body") }
    // Unknown is not none: this session may not read what was forgotten.
    : forgotten && caps.known && !mayRestore ? { kind: "denied", title: s("fg.denied"), body: s("denied.body") }
    : reading || historyWaits || (found !== undefined && found.busy && found.items.length === 0) ? { kind: "loading" }
    : mine && board.error !== "" && snapshot.memories.length === 0 ? { kind: "error", title: s("failed"), message: board.error, retry: board.reload }
    : found !== undefined && found.error !== "" && found.items.length === 0 ? { kind: "error", title: s("failed"), message: found.error, retry: retryFound }
    // A list of this view could not be read and nothing of it is held: an error, not an empty status.
    : unread.length > 0 && rows.length === 0 ? { kind: "error", title: s("failed"), retry: readAgain }
    : rows.length > 0 || partial ? { kind: "ready" }
    : filtered ? { kind: "empty", title: s("none"), action: clear }
    : status !== undefined ? { kind: "empty", title: s("none.status") }
    : { kind: "empty", title: s("empty") }
  const rowHref = (memory: MemoryRecord) => hrefOf("/memory", { kind: "memory", id: memory.id }, params)
  const list = (variant: "rail" | "table") => (
    <MemoryList
      variant={variant} rows={rows} paths={paths} hrefOf={rowHref} openId={ref?.kind === "memory" ? ref.id : undefined} state={listState}
      settled={decided} focusId={focusId} onFocusRow={setFocusRow}
      {...(variant === "table" ? { selected: ticked, onSelect: setTicked } : {})}
    />
  )
  const graph = useMemo(() => buildMemoryGraph({ ...snapshot, memories: rows }, () => true), [snapshot, rows])
  const pick = useCallback((node: GraphNode) => {
    if (node.memoryId !== undefined) open({ kind: "memory", id: node.memoryId })
    else if (node.entryId !== undefined) followLink(fileHref(node.entryId, space?.id))
  }, [open, space?.id])
  const blocked = listState.kind !== "ready" && listState.kind !== "loading"
  const emptyGraph = listState.kind === "empty" ? listState.title : undefined
  const lists = useMemo(() => listsRead(snapshot, true), [snapshot])
  const [forgottenCount, setForgottenCount] = useState<Tally | undefined>(undefined)

  let body: ReactNode
  if (forgotten && space !== undefined && mayRestore && caps.known) {
    body = <div className="x-mem-scroll"><ForgottenView api={api} spaceId={space.id} q={needle} onCount={setForgottenCount} onChanged={() => { done({ reload: true }) }} /></div>
  } else if (view === "timeline" && space !== undefined && !blocked) {
    body = (
      <div className="x-mem-scroll x-mem-timeline">
        <Suspense fallback={<div className="x-mem-pending" aria-busy="true"><Skeleton width="70%" height={12} /><Skeleton width="50%" height={12} /></div>}>
          <MemoryLife
            api={api} space={space} memories={rows} all={everyState && !filtered ? snapshot.memories : undefined} lists={lists}
            loading={listState.kind === "loading"} features={features}
            notify={(notice) => { notify({ text: notice.text, tone: notice.tone === "error" ? "bad" : "ok", ...(notice.undo === undefined ? {} : { undo: () => { void notice.undo?.() } }) }) }}
            onChanged={() => { done({ reload: true }) }} onOpen={(memory) => { open({ kind: "memory", id: memory.id }) }}
            onOpenRequests={mayRestore ? () => { set({ status: "forgotten", view: undefined, q: undefined, kind: undefined, source: undefined }) } : undefined}
          />
        </Suspense>
      </div>
    )
  } else if (view === "graph" && !blocked) {
    // A phone shows one of the two: the graph here, the rows under `List`.
    body = (
      <div className="x-mem-body" data-only={phone ? "graph" : undefined}>
        {!phone && list("rail")}
        <Suspense fallback={<div className="x-mem-graph" aria-busy="true"><Skeleton width="100%" height="100%" /></div>}>
          <MemoryGraph
            graph={graph} selected={ref?.kind === "memory" && ref.id !== NEW_ID ? `memory:${ref.id}` : undefined} onPick={pick} onClear={close}
            loading={listState.kind === "loading"} empty={emptyGraph} spaceId={space?.id}
          />
        </Suspense>
      </div>
    )
  } else {
    body = <div className="x-mem-scroll">{list(phone ? "rail" : "table")}</div>
  }

  const stepRow = (dir: -1 | 1) => {
    if (ref?.kind !== "memory") return
    const next = rowIds[rowIds.indexOf(ref.id) + dir]
    if (next !== undefined) step({ kind: "memory", id: next })
  }
  const from = readRecord(ref?.from)
  const parent = from?.kind === "file" ? { label: paths.get(from.id)?.split("/").pop() ?? t("x.kind.file"), href: fileHref(from.id, space?.id) } : undefined

  // The count of the rows below, by the same rule everywhere: exact, a lower bound, or a dash where it is not known.
  const counted: Tally | undefined = reading || !mine || (board.error !== "" && snapshot.memories.length === 0) ? undefined
    : forgotten ? (mayRestore ? forgottenCount : undefined)
      : everyState ? stateTally(undefined, snapshot.memories.length, lists)
        : statusTally(status, rowsOf(snapshot.memories, { status }), lists)
  const total = counted === undefined ? "–" : s(everyState ? "count.all" : COUNT_KEY[status ?? "in_effect"], { n: tallyText(counted, language) })

  // The foot names the keys that work on the view and the row in hand, for this person.
  const rowsView = !forgotten && view !== "timeline" && listState.kind === "ready"
  const decides = rowsView && focused !== undefined && !decided.has(focused.id) && lifeStateOf(focused) === "candidate" && mayDecide(caps)
  const hint = (verb: "confirm" | "reject" | "correct", key: string) => <span className="x-hint"><kbd className="x-kbd">{keyHint(key)}</kbd> {s(`hint.${verb}`)}</span>
  return (
    <div className="x-page x-mem">
      <PageBar title={s("title")} count={total}>
        {/* Why the button does nothing, as text: a title is not shown to touch or to the keyboard. */}
        {addReason !== undefined && <span id="x-mem-add-reason" className="x-reason x-mem-barreason">{addReason}</span>}
        {/* While the form is open its Save is the one primary action; this button stays in its place, outlined. */}
        <button type="button" className="x-button" data-primary={adding ? undefined : "true"} aria-pressed={adding} disabled={!canAdd} aria-keyshortcuts="C" aria-describedby={addReason === undefined ? undefined : "x-mem-add-reason"} onClick={add}>{s("add")}</button>
      </PageBar>
      {bar}
      <div className="x-split">
        <div className="x-split-main x-mem-main">
          {/* Rows of an earlier read are still shown: one line says that a list could not be read, with Retry. */}
          {unread.length > 0 && listState.kind === "ready" && (
            <p className="x-mem-unread" role="alert">
              <span>{s("unread")}</span>
              <button type="button" className="x-link" onClick={readAgain}>{t("common.retry")}</button>
            </p>
          )}
          {body}
          <div className="x-mem-foot">
            {/* The place of the count is held from the first frame; once the list is read to its end it says nothing. */}
            <span data-testid="loaded">{forgotten || listState.kind !== "ready" || !partial ? "" : t("x.loadedSome", { n: (found === undefined ? rows.length : found.items.length).toLocaleString(language === "es" ? "es-ES" : "en-US") })}</span>
            {!forgotten && listState.kind === "ready" && partial && <button type="button" className="x-link" aria-disabled={loadingMore ? true : undefined} onClick={() => { if (!loadingMore) loadMore() }}>{t("common.more")}</button>}
            {found !== undefined && found.error !== "" && found.items.length > 0 && <span role="alert">{found.error}</span>}
            <span className="x-spacer" />
            {rowsView && (
              <span className="x-hints x-mem-hints" aria-hidden="true">
                <span className="x-hint"><kbd className="x-kbd">J K</kbd> {t("x.hint.move")}</span>
                <span className="x-hint"><kbd className="x-kbd">↵</kbd> {t("x.hint.open")}</span>
                {decides && <>{hint("confirm", "y")}{hint("reject", "n")}{hint("correct", "e")}</>}
              </span>
            )}
          </div>
        </div>
        {adding && canAdd && <AddMemory api={api} spaceId={space?.id} onAdded={() => { void board.refreshMemories() }} />}
        {ref?.kind === "memory" && ref.id !== NEW_ID && (
          <MemoryInspector
            {...props} id={ref.id} parent={parent} onChanged={done}
            onStep={rowIds.includes(ref.id) && rowIds.length > 1 ? stepRow : undefined}
          />
        )}
        {ref?.kind === "profile" && <ProfileInspector {...props} />}
      </div>
    </div>
  )
}
