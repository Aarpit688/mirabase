import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { ApiError, type Api, type ApiKey, type ListKind, type OnboardingState, type Page, type Space } from "./api.ts"
import { lookup, useI18n, type Language, type MessageKey } from "./i18n.ts"
import { FILE_STATE_LABEL, fileStateOf, type Stage } from "./processing.ts"
import {
  appendUnique, EMPTY_SNAPSHOT, isComplete, listOf, MEMORY_LISTS, mergeEntries, statsOf, withHistory, withList,
  type Entry, type KnowledgeState, type Memory, type MemoryList, type Snapshot, type Stats, type TreeItem,
} from "./space-data.ts"
import { tallyOf, type Tally } from "./tally.ts"
import { errorCodeOf, useErrorText } from "./ui.tsx"
import { lifeCounts, type LifeState } from "./layers/memory-life.ts"
import { keptRead, keptWrite } from "./kept.ts"
import { currentSpaceOf, loadSpaces, onSpaceAccountChange, setCurrentSpace, spaceState, spaceStoreOwner, useSpaces } from "./space-store.ts"

/**
 * 选中的东西。`entry`、`memory`：它来自服务端搜索结果、看板没加载到时，详情卡就用它（不再按 id 在已加载的里面找）。
 */
export type Selection = { readonly kind: "file" | "memory"; readonly id: string; readonly entry?: Entry; readonly memory?: Memory }

export type Board = {
  readonly api: Api
  readonly spaces: readonly Space[]
  readonly space: Space | undefined
  readonly setSpace: (id: string) => void
  /** What was read. On a board with history, `memories` holds the replaced, closed and rejected ones too (`withHistory`). */
  readonly snapshot: Snapshot
  /**
   * The board asks for the history lists and has not read them yet (a copy kept from a page that does not ask for them,
   * or a failed read): how many memories are replaced, closed or rejected is not known, which is not none.
   */
  readonly historyUnread?: boolean
  readonly stats: Stats
  readonly liveKeys: number
  /** The keys not revoked, as the first page of the key list has them; empty for a member (the list is 403). */
  readonly keys: readonly ApiKey[]
  /** The first page was the whole key list: `keys` is every live key, not the first of more. */
  readonly keysComplete: boolean
  /** The last read of the keys failed (not a 403): `keys` is what was read before, or empty. */
  readonly extrasUnread: boolean
  readonly loading: boolean
  readonly error: string
  /** The API's error code when `error` is the generic sentence for a code the console has no text for (`errorCodeOf`). */
  readonly errorCode: string | undefined
  /** 服务端还不让登录会话读数据面：三种视图都是空的，要说清楚原因，而不是显示“没有文件”。 */
  readonly denied: boolean
  readonly reload: () => void
  /** 处理进度轮询读到的新 Entry：只换这一份，目录树和记忆不动，也不进加载状态。规则见 `mergeEntries`。 */
  readonly mergeEntries: (entries: readonly Entry[], reachedEnd: boolean) => void
  /** 接着读一份列表（再读一批，`batchSize`：记忆 100 条，文件 300 个）。读完了的列表没有“加载更多”。 */
  readonly loadMore: (kind: ListKind) => void
  /** 正在接着读的那份列表。 */
  readonly loadingMore: ListKind | undefined
  /**
   * Reads every memory list the board holds again from its start, as many pages as it held (`REFRESH_PAGES` at most),
   * and replaces each with what was read: after a review, a correction or a forget, and when processing moved on. A
   * list that could not be read keeps what it held and is named in `snapshot.unread`. Resolves when the lists stand
   * as the server has them: `true` when every list was read, also by a refresh asked for after this one.
   */
  readonly refreshMemories: () => Promise<boolean>
  /** How many times `refreshMemories` was asked for: a search of the memories on the server reads again when it changes. */
  readonly refreshes?: number
  /** 生效中的记忆和待确认的有几条：记忆列表没读完时只是已加载的那些，写成下限（“100+”）。 */
  readonly memoryTally: Tally
  /**
   * The Memory page's own "In effect" and "Candidate" figures (`lifeStateOf`), so its
   * numbers are the ones the page it links to shows. A lower bound while the list is not read to the end. After a
   * refresh that failed it is what was loaded before, marked inexact: some of it may be gone since.
   */
  readonly inEffectTally: Tally
  readonly candidateTally: Tally
}

/** 看板要的东西一次读齐：Space 和 Key，再读选中那个 Space 的文件、解析状态和记忆。 */
/**
 * Key 的列表只认团队的 Owner 和 Admin，普通成员读是 403 `forbidden`。看板对他照常显示文件和记忆，
 * Key 按“没有”算，不让整块看板因此报错。会话失效（401）照常报错。其他失败（5xx、429、断网）也不拖垮看板：读不到
 * （`undefined`）时看板留着上一次读到的，文件和记忆照常读，并用 `extrasUnread` 说明 Key 没读到，不当作“没有”。
 */
async function adminOnly<T>(load: Promise<Page<T>>): Promise<Page<T> | undefined> {
  try {
    return await load
  } catch (caught) {
    if (caught instanceof ApiError && caught.status === 403 && caught.code === "forbidden") return { data: [] }
    // A lost session (401) is the session layer's to answer, as for every other read.
    if (caught instanceof ApiError && caught.status === 401) throw caught
    return undefined
  }
}

/**
 * What the board last read, kept for the tab. Home, Files and Memory all
 * use this board; each used to read everything again when it opened, behind skeletons. Now a page opens on the last
 * copy for its Space and reads again behind it. Keyed by the store's account, so a different account never sees it.
 */
type KeptBoard = { readonly snapshot: Snapshot }
const keptBoards = new Map<string, KeptBoard>()
/** The account's own list beside it: the live keys of the first page (`keysComplete`: that page was all of them). */
let keptExtras: { readonly owner: string; readonly keys: readonly ApiKey[]; readonly keysComplete: boolean } | undefined
onSpaceAccountChange(() => {
  keptBoards.clear()
  keptExtras = undefined
})
/** The most pages of 100 a refresh reads of one memory list; a list held further than that is cut back to them. */
const REFRESH_PAGES = 5

const keptKey = (spaceId: string) => `${spaceStoreOwner()}\u0000${spaceId}`
const extrasOf = () => (keptExtras?.owner === spaceStoreOwner() ? keptExtras : undefined)

/** Every list a board can hold. */
const LISTS: readonly ListKind[] = ["tree", "entries", ...MEMORY_LISTS]

export function useBoard(api: Api, options: { /** Read the memories no longer in effect too (`HISTORY_LISTS`). */ readonly history?: boolean } = {}): Board {
  const history = options.history === true
  const errorText = useErrorText()
  const shared = useSpaces(api)
  const spaces = shared.spaces ?? []
  // The remembered Space is known before the list arrives, so its kept copy can be drawn on the first frame.
  const [spaceId, setSpaceId] = useState<string | undefined>(() => shared.current?.id ?? shared.currentId)
  const kept = spaceId === undefined ? undefined : keptBoards.get(keptKey(spaceId))
  const [snapshot, setSnapshot] = useState<Snapshot>(() => kept?.snapshot ?? EMPTY_SNAPSHOT)
  const [keys, setKeys] = useState<readonly ApiKey[]>(() => extrasOf()?.keys ?? [])
  const [keysComplete, setKeysComplete] = useState(() => extrasOf()?.keysComplete ?? true)
  const [extrasUnread, setExtrasUnread] = useState(false)
  const [loading, setLoading] = useState(() => kept === undefined)
  const [error, setError] = useState("")
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined)
  const [denied, setDenied] = useState(false)
  const [loadingMore, setLoadingMore] = useState<ListKind | undefined>(undefined)
  const generation = useRef(0)
  // The Space the board shows now: an action's answer, or an Undo, that belongs to another Space refreshes nothing here.
  const shownSpace = useRef(spaceId)
  shownSpace.current = spaceId
  // Each list has a turn number, raised when a read replaces the list from its start. An answer made for an earlier
  // turn of a list is not written into it: a "load more" continues the list it was asked on, and the page's own read
  // of a memory list gives way to a refresh that began after it and has read that list.
  const listTurn = useRef<Partial<Record<ListKind, number>>>({})
  const replaced = useCallback((kinds: readonly ListKind[]) => {
    for (const kind of kinds) listTurn.current[kind] = (listTurn.current[kind] ?? 0) + 1
    setLoadingMore((current) => (current !== undefined && kinds.includes(current) ? undefined : current))
  }, [])
  // Refreshes asked for: of two, the one asked for later has the later word.
  const refreshRun = useRef(0)

  const load = useCallback(async (wanted: string | undefined, options: { readonly force?: boolean } = {}) => {
    generation.current += 1
    const mine = generation.current
    const turnsBefore = { ...listTurn.current }
    // A Space with a kept copy shows it while the new read runs: no skeletons, no blank page.
    const target = wanted ?? spaceState().currentId
    const keptBefore = target === undefined ? undefined : keptBoards.get(keptKey(target))
    if (keptBefore !== undefined) {
      setSpaceId(target)
      setSnapshot(keptBefore.snapshot)
    }
    setLoading(keptBefore === undefined)
    // A "load more" still on its way belongs to the read before this one (`generation`): it is not waited for.
    setLoadingMore(undefined)
    setError("")
    setErrorCode(undefined)
    // The Space's own lists are read beside the list of Spaces and keys, not after them: one round trip less on
    // every open and every switch. Used only when the list confirms that Space; otherwise it is read again below.
    const early = target === undefined ? undefined : { id: target, read: api.snapshot(target, { history }) }
    early?.read.catch(() => undefined)
    try {
      const [spaceList, keyPage] = await Promise.all([loadSpaces(api, { force: options.force === true }), adminOnly(api.listKeys())])
      if (mine !== generation.current) return
      setExtrasUnread(keyPage === undefined)
      if (keyPage !== undefined) {
        const liveKeys = keyPage.data.filter((key) => key.revoked_at === undefined)
        const allKeys = keyPage.next_cursor === undefined
        setKeys(liveKeys)
        setKeysComplete(allKeys)
        keptExtras = { owner: spaceStoreOwner(), keys: liveKeys, keysComplete: allKeys }
      }
      const space = currentSpaceOf(spaceList, target)
      setSpaceId(space?.id)
      if (space === undefined) {
        setSnapshot(EMPTY_SNAPSHOT)
        return
      }
      try {
        const next = await (early !== undefined && early.id === space.id ? early.read : api.snapshot(space.id, { history }))
        if (mine !== generation.current) return
        // A memory list that a refresh has read since this read began stays as the refresh left it: that read is the
        // later one. Every other list is this read's, and a "load more" asked for on the kept copy of one is dropped.
        // (Where the Space read is not the one that was shown, no list held is its own.)
        const refreshed = target === undefined || space.id === target ? MEMORY_LISTS.filter((list) => listTurn.current[list] !== turnsBefore[list]) : []
        replaced(LISTS.filter((kind) => !(refreshed as readonly ListKind[]).includes(kind)))
        setSnapshot((current) => refreshed.reduce((merged, list) => withList(merged, list, listOf(current, list)), next))
        setDenied(false)
        if (refreshed.length === 0) keptBoards.set(keptKey(space.id), { snapshot: next })
      } catch (caught) {
        if (!(caught instanceof ApiError && caught.code === "api_key_required")) throw caught
        if (mine !== generation.current) return
        setSnapshot(EMPTY_SNAPSHOT)
        setDenied(true)
      }
    } catch (caught) {
      if (mine === generation.current) {
        // What is held of the memory lists is from before this read, or nothing: no count is made exact from it. A list
        // that a refresh has read since this read began is current.
        const stale = (history ? MEMORY_LISTS : ["memories" as const]).filter((list) => listTurn.current[list] === turnsBefore[list])
        setSnapshot((current) => stale.reduce((next, list) => withList(next, list, { ...listOf(next, list), failed: true }), current))
        setError(errorText(caught))
        setErrorCode(errorCodeOf(caught))
      }
    } finally {
      if (mine === generation.current) setLoading(false)
    }
  }, [api, errorText, history, replaced])

  useEffect(() => { void load(spaceId) }, [load])
  // Keep what the page has now (polls, "load more") for the next page that opens this Space.
  useEffect(() => {
    if (spaceId !== undefined && !loading && !denied) keptBoards.set(keptKey(spaceId), { snapshot })
  }, [spaceId, snapshot, loading, denied])
  const merge = useCallback((entries: readonly Entry[], reachedEnd: boolean) => {
    setSnapshot((current) => {
      // 轮询读到了列表末尾：看板里就是全部 Entry，不再有“加载更多”。
      if (!reachedEnd) return { ...current, entries: mergeEntries(current.entries, entries, false) }
      const { entries: _done, ...more } = current.more
      return { ...current, entries, more, truncated: Object.keys(more).length > 0 }
    })
  }, [])

  const loadMore = useCallback((kind: ListKind) => {
    const cursor = snapshot.more[kind]
    if (spaceId === undefined || cursor === undefined || loadingMore !== undefined) return
    const mine = generation.current
    const turn = listTurn.current[kind]
    const live = () => mine === generation.current && turn === listTurn.current[kind]
    setLoadingMore(kind)
    setError("")
    api.more(kind, spaceId, cursor).then((batch) => {
      if (!live()) return
      setSnapshot((current) => {
        if (kind !== "tree" && kind !== "entries") {
          const { items, failed } = listOf(current, kind)
          const held = appendUnique(items ?? [], batch.items as readonly Memory[])
          return withList(current, kind, { items: held, failed, ...(batch.next === undefined ? {} : { next: batch.next }) })
        }
        const more = { ...current.more }
        if (batch.next === undefined) delete more[kind]
        else more[kind] = batch.next
        const next = kind === "tree"
          ? { ...current, tree: appendUnique(current.tree, batch.items as readonly TreeItem[]) }
          : { ...current, entries: appendUnique(current.entries, batch.items as readonly Entry[]) }
        return { ...next, more, truncated: Object.keys(more).length > 0 }
      })
    }, (caught: unknown) => {
      if (live()) setError(errorText(caught))
    }).finally(() => {
      if (live()) setLoadingMore(undefined)
    })
  }, [api, spaceId, snapshot.more, loadingMore, errorText])

  const [refreshes, setRefreshes] = useState(0)
  const latest = useRef(snapshot)
  latest.current = snapshot
  const lastRefresh = useRef<Promise<boolean> | undefined>(undefined)
  const refreshMemories = useCallback((): Promise<boolean> => {
    // Asked from a card or a notice drawn for another Space (the Space was switched since): its lists are not this Space's.
    if (spaceId === undefined || spaceId !== shownSpace.current) return Promise.resolve(false)
    const mine = generation.current
    refreshRun.current += 1
    const run = refreshRun.current
    setRefreshes(run)
    // A review, a correction or an edit moves a memory from the default list to a history list: they are read together.
    const lists: readonly MemoryList[] = history ? MEMORY_LISTS : ["memories"]
    // From the start, as far as the list was held: a memory closed just now is as old as it was written, so it can be
    // anywhere in its new list, and one page merged into the rest would leave it out and the count one short.
    const pagesOf = (list: MemoryList) => Math.min(REFRESH_PAGES, Math.max(1, Math.ceil((latest.current[list]?.length ?? 0) / 100)))
    const done: Promise<boolean> = Promise.all(lists.map(async (list) => ({ list, batch: await api.more(list, spaceId, undefined, pagesOf(list)).catch(() => undefined) }))).then((reads) => {
      // A switch of the Space starts a read of its own, so `generation` answers for the Space too.
      if (mine !== generation.current) return false
      // A refresh asked for later has the later word, whichever answers first: it answers for this one too.
      if (run !== refreshRun.current) return lastRefresh.current ?? false
      // Each list stands on its own: one that was read replaces what was held, and a "load more" on its way for it is
      // dropped; one that failed keeps what it held, and is said to be unread.
      replaced(reads.flatMap(({ list, batch }) => (batch === undefined ? [] : [list])))
      setSnapshot((current) => reads.reduce(
        (next, { list, batch }) => withList(next, list, batch === undefined ? { ...listOf(next, list), failed: true } : { ...batch, failed: false }),
        current,
      ))
      return reads.every(({ batch }) => batch !== undefined)
    })
    lastRefresh.current = done
    return done
  }, [api, spaceId, history, replaced])

  // A copy kept from the Memory page holds history lists; a board that does not ask for them leaves them out. The joined
  // memories change only when a memory list does, not on every poll of the files: what reads from them is not asked again.
  const { memories: current, superseded, rejected, unread } = snapshot
  const memories = useMemo(() => (history ? withHistory({ memories: current, superseded, rejected, unread }) : current), [current, superseded, rejected, unread, history])
  const shown = useMemo(() => ({ ...snapshot, memories }), [snapshot, memories])
  const stats = useMemo(() => statsOf(shown), [shown])
  const states = useMemo(() => lifeCounts(memories), [memories])
  // The board's own three counts are of the default list.
  const memoriesComplete = isComplete(snapshot, "memories")
  return {
    api,
    spaces,
    space: spaces.find((item) => item.id === spaceId),
    setSpace: (id) => {
      setCurrentSpace(id)
      if (id !== spaceId && !keptBoards.has(keptKey(id))) {
        // Nothing kept for the chosen Space: name it at once and drop the last Space's lists, so the page shows its
        // not taken, and had to be made again).
        setSpaceId(id)
        setSnapshot(EMPTY_SNAPSHOT)
        setDenied(false)
      }
      void load(id)
    },
    snapshot: shown,
    historyUnread: history && (snapshot.superseded === undefined || snapshot.rejected === undefined),
    stats,
    liveKeys: keys.length,
    keys,
    keysComplete,
    extrasUnread,
    loading,
    error,
    errorCode,
    denied,
    reload: () => { void load(spaceId, { force: true }) },
    mergeEntries: merge,
    loadMore,
    loadingMore,
    refreshMemories,
    refreshes,
    // What is loaded: the total once the list is read to its end, a lower bound ("100+") before. The board does not read
    // further pages only to count them (each is a full list query on the server); the next page is read on scroll.
    memoryTally: tallyOf(stats.memories, memoriesComplete),
    inEffectTally: tallyOf(states.in_effect, memoriesComplete),
    candidateTally: tallyOf(states.candidate, memoriesComplete),
  }
}

// ---- 首次使用清单的里程碑：服务端记的，控制台只读 ----

export type OnboardingData = {
  /** 读不到（普通成员、还没有这条接口的部署）时缺席，清单只剩第一步能从 Key 列表判断。 */
  readonly state: OnboardingState | undefined
  /** 第一次读完了（成功或失败）。读完之前不显示清单，免得已经走完的人先看到一排没打勾的步骤。 */
  readonly loaded: boolean
  readonly update: (state: OnboardingState) => void
  readonly reload: () => void
}

/** 进概览读一次；某一步在等的时候由清单弹窗自己轮询（`watchMilestone`），读到的新状态经 `update` 交回来。 */
export function useOnboarding(api: Api, enabled: boolean): OnboardingData {
  // The milestones last read in this tab draw at once, so Home's setup line does not arrive a beat after the
  // page; the read behind them replaces them.
  const kept = enabled ? keptRead<{ readonly state: OnboardingState | undefined }>("onboarding") : undefined
  const [state, setState] = useState<OnboardingState | undefined>(kept?.state)
  const [loaded, setLoaded] = useState(!enabled || kept !== undefined)
  const load = useCallback(() => {
    if (!enabled) return
    api.onboarding().then((found) => {
      keptWrite("onboarding", { state: found })
      setState(found)
    }, () => { setState(undefined) }).finally(() => { setLoaded(true) })
  }, [api, enabled])
  useEffect(() => { load() }, [load])
  const update = useCallback((next: OnboardingState | undefined) => {
    keptWrite("onboarding", { state: next })
    setState(next)
  }, [])
  return { state, loaded, update, reload: load }
}

// ---- 状态的像素表示 ----

const STATE_STEPS: Readonly<Record<KnowledgeState, number>> = { readable: 1, searchable: 2, indexed: 3, failed: 0 }
export const STATE_LABEL: Readonly<Record<KnowledgeState, MessageKey>> = {
  readable: "state.readable", searchable: "state.searchable", indexed: "state.indexed", failed: "state.failed",
}
/** The name of each memory state, from `lifeStateOf`: the one vocabulary of the Memory page. */
export const LIFE_LABEL: Readonly<Record<LifeState, MessageKey>> = {
  in_effect: "status.in_effect", candidate: "x.status.toReview", dormant: "status.dormant", replaced: "status.replaced",
  superseded: "status.superseded", rejected: "status.rejected", forgotten: "status.forgotten",
}
/** One short definition per state: the chips' titles and the Lifecycle help. */
export const LIFE_HINT: Readonly<Record<LifeState, MessageKey>> = {
  in_effect: "status.in_effect.hint", candidate: "status.candidate.hint", dormant: "status.dormant.hint", replaced: "status.replaced.hint",
  superseded: "status.superseded.hint", rejected: "status.rejected.hint", forgotten: "status.forgotten.hint",
}

/**
 * How far processing got, as three pixel cells (parsing, searchable, ready; failed is three red outlines) and the
 * state's one name (`FILE_STATE_LABEL`). With the processing record's `stage`, queued is told from parsing,
 * and a searchable file whose memories are still being extracted says so ("Searchable · extracting memories").
 */
export function StateMeter({ state, stage }: { readonly state: KnowledgeState; readonly stage?: Stage | undefined }) {
  const { t } = useI18n()
  const shown = stage === undefined ? fileStateOf({ entry: state }) : fileStateOf({ stage })
  const cells = shown === "queued" ? 0 : shown === "parsing" ? 1 : shown === "searchable" ? 2 : shown === "ready" ? 3 : STATE_STEPS[state]
  return (
    <span className={`meter3${shown === "failed" ? " meter3-failed" : ""}`}>
      <span className="meter3-cells" aria-hidden="true">
        {[1, 2, 3].map((step) => <i key={step} className={step <= cells ? "is-on" : undefined} />)}
      </span>
      {stage === "memories" ? t("proc.sub.memories") : t(FILE_STATE_LABEL[shown])}
    </span>
  )
}

/** 记忆的种类按界面语言写；认不得的种类原样给。 */
export function kindLabel(kind: string, language: Language): string {
  return lookup(language, `mkind.${kind}`, kind)
}
