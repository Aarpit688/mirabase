import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react"

import { ApiError, MEMORY_COUNT_PAGES, type Api, type ApiKey, type ListKind, type OnboardingState, type Page, type Space } from "./api.ts"
import { lookup, useI18n, type Language, type MessageKey } from "./i18n.ts"
import { DataActionsContext, FileActions, useEntryProcessing, type Notice } from "./actions.tsx"
import { knowledgeApi } from "./knowledge-api.ts"
import { MemoryActions } from "./memory-actions.tsx"
import { failureReasonText, FILE_STATE_LABEL, fileStateOf, stageOf, type Stage } from "./processing.ts"
import { formatBytes } from "./snippets.ts"
import { ModalityIcon, parsedSummary } from "./pages/DataView.tsx"
import {
  appendUnique, duplicateGroups, EMPTY_SNAPSHOT, isLiveMemory, mergeEntries, modalityOf, sourceIds, statsOf,
  type AuditEvent, type Entry, type KnowledgeState, type Memory, type Snapshot, type Stats, type TreeItem,
} from "./space-data.ts"
import { recordHref } from "./overview-model.ts"
import { tallyOf, type Tally } from "./tally.ts"
import { CodeBlock, CopyButton, DocsLink, errorCodeOf, StateBlock, Time, useErrorText } from "./ui.tsx"
import { lifeColor, lifeCounts, lifeStateOf, LIFE_SWATCH, type LifeState } from "./layers/memory-life.ts"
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
  readonly snapshot: Snapshot
  readonly stats: Stats
  readonly events: readonly AuditEvent[]
  readonly liveKeys: number
  /** The keys not revoked, as the first page of the key list has them; empty for a member (the list is 403). */
  readonly keys: readonly ApiKey[]
  /** The first page was the whole key list: `keys` is every live key, not the first of more. */
  readonly keysComplete: boolean
  /** The last read of the keys or the audit events failed (not a 403): `keys` and `events` are what was read before, or empty. */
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
  /** 接着读一份列表（再读 300 个）。读完了的列表没有“加载更多”。 */
  readonly loadMore: (kind: ListKind) => void
  /** 正在接着读的那份列表。 */
  readonly loadingMore: ListKind | undefined
  /** 从头重读一批记忆，换掉最前面那一段：处理还在提炼时，记忆的条数跟着变。 */
  readonly refreshMemories: () => void
  /** 生效中的记忆和待确认的有几条：记忆列表没读完时只是下限。 */
  readonly memoryTally: Tally
  /**
   * The Memory page's own "In effect" and "Candidate" figures (`lifeStateOf`): the Overview chain shows these, so its
   * numbers are the ones the page it links to shows. A lower bound while the list is not read to the end.
   */
  readonly inEffectTally: Tally
  readonly candidateTally: Tally
}

/** 看板要的东西一次读齐：Space、Key、最近的审计记录，再读选中那个 Space 的文件、解析状态和记忆。 */
/**
 * Key 的列表和审计只认团队的 Owner 和 Admin，普通成员读是 403 `forbidden`。看板对他照常显示文件和记忆，
 * 这两样按“没有”算，不让整块看板因此报错。会话失效（401）照常报错。其他失败（5xx、429、断网）也不拖垮看板：这一样读不到
 * （`undefined`），看板留着上一次读到的，文件和记忆照常读，并用 `extrasUnread` 说明这两样没读到，不当作“没有”。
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

type MemoryCount = { readonly live: number; readonly inEffect: number; readonly candidates: number; readonly exact: boolean }

/**
 * What the board last read, kept for the tab. Overview, Files and Memory all
 * use this board; each used to read everything again when it opened, behind skeletons. Now a page opens on the last
 * copy for its Space and reads again behind it. Keyed by the store's account, so a different account never sees it.
 */
type KeptBoard = { readonly snapshot: Snapshot; readonly memoryCount: MemoryCount | undefined }
const keptBoards = new Map<string, KeptBoard>()
/** The account's own lists beside it: the live keys of the first page (`keysComplete`: that page was all of them) and recent events. */
let keptExtras: { readonly owner: string; readonly events: readonly AuditEvent[]; readonly keys: readonly ApiKey[]; readonly keysComplete: boolean } | undefined
onSpaceAccountChange(() => {
  keptBoards.clear()
  keptExtras = undefined
})
const keptKey = (spaceId: string) => `${spaceStoreOwner()}\u0000${spaceId}`
const extrasOf = () => (keptExtras?.owner === spaceStoreOwner() ? keptExtras : undefined)

export function useBoard(api: Api): Board {
  const errorText = useErrorText()
  const shared = useSpaces(api)
  const spaces = shared.spaces ?? []
  // The remembered Space is known before the list arrives, so its kept copy can be drawn on the first frame.
  const [spaceId, setSpaceId] = useState<string | undefined>(() => shared.current?.id ?? shared.currentId)
  const kept = spaceId === undefined ? undefined : keptBoards.get(keptKey(spaceId))
  const [snapshot, setSnapshot] = useState<Snapshot>(() => kept?.snapshot ?? EMPTY_SNAPSHOT)
  const [events, setEvents] = useState<readonly AuditEvent[]>(() => extrasOf()?.events ?? [])
  const [keys, setKeys] = useState<readonly ApiKey[]>(() => extrasOf()?.keys ?? [])
  const [keysComplete, setKeysComplete] = useState(() => extrasOf()?.keysComplete ?? true)
  const [extrasUnread, setExtrasUnread] = useState(false)
  const [loading, setLoading] = useState(() => kept === undefined)
  const [error, setError] = useState("")
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined)
  const [denied, setDenied] = useState(false)
  /** 记忆没读完时另外数出来的条数（`exact`：数到了末尾）。 */
  const [memoryCount, setMemoryCount] = useState<MemoryCount | undefined>(() => kept?.memoryCount)
  const generation = useRef(0)

  /** 记忆没读完：从 `cursor` 接着往下数，只为报条数（列表里还是已加载的那些，要看更多点“加载更多”）。 */
  const countMemories = useCallback((spaceId: string, loaded: readonly Memory[], cursor: string | undefined, mine: number) => {
    if (cursor === undefined) return
    api.more("memories", spaceId, cursor, MEMORY_COUNT_PAGES).then((counted) => {
      if (mine !== generation.current) return
      const all = [...loaded, ...counted.items]
      const states = lifeCounts(all)
      setMemoryCount({ live: all.filter(isLiveMemory).length, inEffect: states.in_effect, candidates: states.candidate, exact: counted.next === undefined })
    }, () => undefined)
  }, [api])

  const load = useCallback(async (wanted: string | undefined, options: { readonly force?: boolean } = {}) => {
    generation.current += 1
    const mine = generation.current
    // A Space with a kept copy shows it while the new read runs: no skeletons, no blank page.
    const target = wanted ?? spaceState().currentId
    const keptBefore = target === undefined ? undefined : keptBoards.get(keptKey(target))
    if (keptBefore !== undefined) {
      setSpaceId(target)
      setSnapshot(keptBefore.snapshot)
      setMemoryCount(keptBefore.memoryCount)
    }
    setLoading(keptBefore === undefined)
    setError("")
    setErrorCode(undefined)
    // The Space's own lists are read beside the list of Spaces, keys and events, not after them: one round trip less on
    // every open and every switch. Used only when the list confirms that Space; otherwise it is read again below.
    const early = target === undefined ? undefined : { id: target, read: api.snapshot(target) }
    early?.read.catch(() => undefined)
    try {
      const [spaceList, keyPage, eventPage] = await Promise.all([loadSpaces(api, { force: options.force === true }), adminOnly(api.listKeys()), adminOnly(api.auditEvents())])
      if (mine !== generation.current) return
      setExtrasUnread(keyPage === undefined || eventPage === undefined)
      if (keyPage !== undefined && eventPage !== undefined) {
        const liveKeys = keyPage.data.filter((key) => key.revoked_at === undefined)
        const allKeys = keyPage.next_cursor === undefined
        setKeys(liveKeys)
        setKeysComplete(allKeys)
        setEvents(eventPage.data)
        keptExtras = { owner: spaceStoreOwner(), events: eventPage.data, keys: liveKeys, keysComplete: allKeys }
      }
      const space = currentSpaceOf(spaceList, target)
      setSpaceId(space?.id)
      if (space === undefined) {
        setSnapshot(EMPTY_SNAPSHOT)
        return
      }
      try {
        const next = await (early !== undefined && early.id === space.id ? early.read : api.snapshot(space.id))
        if (mine !== generation.current) return
        setSnapshot(next)
        setDenied(false)
        setMemoryCount(undefined)
        keptBoards.set(keptKey(space.id), { snapshot: next, memoryCount: undefined })
        countMemories(space.id, next.memories, next.more.memories, mine)
      } catch (caught) {
        if (!(caught instanceof ApiError && caught.code === "api_key_required")) throw caught
        if (mine !== generation.current) return
        setSnapshot(EMPTY_SNAPSHOT)
        setDenied(true)
      }
    } catch (caught) {
      if (mine === generation.current) {
        setError(errorText(caught))
        setErrorCode(errorCodeOf(caught))
      }
    } finally {
      if (mine === generation.current) setLoading(false)
    }
  }, [api, errorText, countMemories])

  useEffect(() => { void load(spaceId) }, [load])
  // Keep what the page has now (polls, "load more", a fresh memory count) for the next page that opens this Space.
  useEffect(() => {
    if (spaceId !== undefined && !loading && !denied) keptBoards.set(keptKey(spaceId), { snapshot, memoryCount })
  }, [spaceId, snapshot, memoryCount, loading, denied])
  const merge = useCallback((entries: readonly Entry[], reachedEnd: boolean) => {
    setSnapshot((current) => {
      // 轮询读到了列表末尾：看板里就是全部 Entry，不再有“加载更多”。
      if (!reachedEnd) return { ...current, entries: mergeEntries(current.entries, entries, false) }
      const { entries: _done, ...more } = current.more
      return { ...current, entries, more, truncated: Object.keys(more).length > 0 }
    })
  }, [])

  const [loadingMore, setLoadingMore] = useState<ListKind | undefined>(undefined)
  const loadMore = useCallback((kind: ListKind) => {
    const cursor = snapshot.more[kind]
    if (spaceId === undefined || cursor === undefined || loadingMore !== undefined) return
    const mine = generation.current
    setLoadingMore(kind)
    setError("")
    api.more(kind, spaceId, cursor).then((batch) => {
      if (mine !== generation.current) return
      setSnapshot((current) => {
        const more = { ...current.more }
        if (batch.next === undefined) delete more[kind]
        else more[kind] = batch.next
        const next = kind === "tree"
          ? { ...current, tree: appendUnique(current.tree, batch.items as readonly TreeItem[]) }
          : kind === "entries"
            ? { ...current, entries: appendUnique(current.entries, batch.items as readonly Entry[]) }
            : { ...current, memories: appendUnique(current.memories, batch.items as readonly Memory[]) }
        return { ...next, more, truncated: Object.keys(more).length > 0 }
      })
    }, (caught: unknown) => {
      if (mine === generation.current) setError(errorText(caught))
    }).finally(() => {
      if (mine === generation.current) setLoadingMore(undefined)
    })
  }, [api, spaceId, snapshot.more, loadingMore, errorText])

  const refreshMemories = useCallback(() => {
    if (spaceId === undefined) return
    const mine = generation.current
    api.more("memories", spaceId).then((batch) => {
      if (mine !== generation.current) return
      if (batch.next === undefined) setMemoryCount(undefined)
      else countMemories(spaceId, batch.items, batch.next, mine)
      setSnapshot((current) => {
        const reachedEnd = batch.next === undefined
        const more = { ...current.more }
        // 读到了末尾：记忆一共就这些。没读到末尾时，原来接着读的位置不变。
        if (reachedEnd) delete more.memories
        else if (current.more.memories === undefined && current.memories.length <= batch.items.length) more.memories = batch.next
        return { ...current, memories: mergeEntries(current.memories, batch.items, reachedEnd), more, truncated: Object.keys(more).length > 0 }
      })
    }, () => undefined)
  }, [api, spaceId, countMemories])

  const stats = useMemo(() => statsOf(snapshot), [snapshot])
  const states = useMemo(() => lifeCounts(snapshot.memories), [snapshot])
  const memoriesComplete = snapshot.more.memories === undefined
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
        setMemoryCount(undefined)
        setDenied(false)
      }
      void load(id)
    },
    snapshot,
    stats,
    events,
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
    // 读完了就数已加载的；没读完就用另外数出来的（数到末尾是总数，数不完是下限）。
    memoryTally: memoriesComplete || memoryCount === undefined ? tallyOf(stats.memories, memoriesComplete) : tallyOf(memoryCount.live, memoryCount.exact),
    inEffectTally: memoriesComplete || memoryCount === undefined ? tallyOf(states.in_effect, memoriesComplete) : tallyOf(memoryCount.inEffect, memoryCount.exact),
    candidateTally: memoriesComplete || memoryCount === undefined ? tallyOf(states.candidate, memoriesComplete) : tallyOf(memoryCount.candidates, memoryCount.exact),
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
  // The milestones last read in this tab draw at once, so the Overview's setup line does not arrive a beat after the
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
  in_effect: "status.in_effect", candidate: "status.candidate", dormant: "status.dormant", replaced: "status.replaced",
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

/** A memory state's swatch: its glyph in its colour (`LIFE_SWATCH`), the same mark the graph and the Lifecycle draw. */
export function LifeMark({ state }: { readonly state: LifeState }) {
  return <span className="life-mark" data-state={state} style={{ color: lifeColor(state) }} aria-hidden="true">{LIFE_SWATCH[state].glyph}</span>
}

/** A memory's state as a chip: swatch and name, with the state's one-line definition as its title. */
export function StatusChip({ state }: { readonly state: LifeState }) {
  const { t } = useI18n()
  return <span className="chip life-chip" title={t(LIFE_HINT[state])}><LifeMark state={state} />{t(LIFE_LABEL[state])}</span>
}

/** Entries read by id for a memory's sources outside the loaded list, kept for the tab: `deleted` is a 404. */
const lookedUp = new Map<string, Entry | "deleted" | "failed">()
/** The reads under way, shared: a component mounted while one runs waits for it instead of skipping the id. */
const lookingUp = new Map<string, Promise<void>>()

function lookUpEntry(api: Api, id: string): Promise<void> {
  const running = lookingUp.get(id)
  if (running !== undefined) return running
  const read = api.entry(id).then(
    (entry) => { lookedUp.set(id, entry) },
    (caught: unknown) => { lookedUp.set(id, caught instanceof ApiError && caught.status === 404 ? "deleted" : "failed") },
  ).finally(() => { lookingUp.delete(id) })
  lookingUp.set(id, read)
  return read
}

/**
 * Reads, once each, the Entries a memory cites that the board has not loaded. Every mount subscribes to the
 * read under way, so unmounting and mounting again (StrictMode, or a card closed and reopened) still draws the result;
 * a read that failed is tried again on the next mount.
 */
function useEntryLookups(api: Api, ids: readonly string[]): ReadonlyMap<string, Entry | "deleted" | "failed"> {
  const [, setRound] = useState(0)
  const key = ids.join("|")
  useEffect(() => {
    let live = true
    for (const id of ids.slice(0, 20)) {
      const known = lookedUp.get(id)
      if (known !== undefined && known !== "failed") continue
      void lookUpEntry(api, id).then(() => { if (live) setRound((round) => round + 1) })
    }
    return () => { live = false }
    // `key` stands for `ids`, whose array is new on every render.
  }, [api, key])
  return lookedUp
}

/**
 * A memory's sources: every id it cites, loaded or not. One outside the loaded list is read by id; until then, or when
 * the read fails, its row says "Source not loaded", and "Source deleted" when it is gone.
 */
export function MemorySources({ api, ids, entries, onSelect }: {
  readonly api: Api
  readonly ids: readonly string[]
  readonly entries: readonly Entry[]
  readonly onSelect: (selection: Selection) => void
}) {
  const { t } = useI18n()
  const known = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])
  const looked = useEntryLookups(api, ids.filter((id) => !known.has(id)))
  if (ids.length === 0) return <p className="small muted">{t("memory.source.none")}</p>
  return (
    <ul className="detail-list">
      {ids.map((id) => {
        const found = known.get(id) ?? looked.get(id)
        if (found === undefined || typeof found === "string") {
          return <li key={id} className="detail-list-note muted small"><span className="glyph glyph-file" aria-hidden="true" />{t(found === "deleted" ? "memory.source.deleted" : "memory.source.notLoaded")}</li>
        }
        return (
          <li key={id}>
            <button type="button" onClick={() => { onSelect({ kind: "file", id, entry: found }) }}>
              <span className={`glyph glyph-file glyph-${found.knowledge.state}`} aria-hidden="true" /><PathText path={entryName(found)} />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * The memories next to one in its value chain: the older one it replaces (`supersedes`, or an old value whose
 * `replaced_by` points at it) and the one that took over from it (`replaced_by`, or a memory whose `supersedes` names
 * it: how a memory closed by consolidation finds its successor).
 */
export function memoryNeighbours(memories: readonly Memory[], memory: Memory): { readonly older: Memory | undefined; readonly successor: { readonly id: string; readonly text: string } | undefined } {
  const older = (memory.supersedes === undefined ? undefined : memories.find((item) => item.id === memory.supersedes))
    ?? memories.find((item) => item.replaced_by?.id === memory.id)
  const successor = memory.replaced_by ?? memories.find((item) => item.supersedes === memory.id)
  return { older, successor: successor === undefined ? undefined : { id: successor.id, text: successor.text } }
}

/** 记忆的种类按界面语言写；认不得的种类原样给。 */
export function kindLabel(kind: string, language: Language): string {
  return lookup(language, `mkind.${kind}`, kind)
}

/** 详情里的 ID：点一下复制，按钮上说一声“已复制”。写代码时要的就是它。 */
function CopyId({ id, label }: { readonly id: string; readonly label?: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button" className="id-copy" aria-label={label ?? t("detail.copyId")}
      onClick={() => { void navigator.clipboard?.writeText(id).then(() => { setCopied(true); setTimeout(() => { setCopied(false) }, 1200) }) }}
    >
      <code>{id}</code>{copied && <span>{t("detail.copied")}</span>}
    </button>
  )
}

/** The address that opens this file's card, to share: the Files page with the file selected. */
function linkTo(entryId: string): string {
  const href = recordHref({ kind: "file", id: entryId })
  return typeof location === "undefined" ? href : new URL(href, location.href).href
}

function entryName(entry: Entry): string {
  return entry.file?.path ?? entry.title
}

/** 一条路径：目录写淡一些，文件名照常，一眼看到的是文件名。文字和原来一样，只是分成两段。 */
function PathText({ path }: { readonly path: string }) {
  const cut = path.lastIndexOf("/") + 1
  if (cut <= 1) return <>{path}</>
  return <span className="path-text"><span className="path-dir">{path.slice(0, cut)}</span>{path.slice(cut)}</span>
}

/**
 * The memories distilled from one file, asked of the engine by file (`GET /v2/memories?entry_id=`, session-readable):
 * the board holds only the first memories of the Space, so filtering those undercounts a large Space or a deep link.
 * `more`: the engine has more than the page it sent. Nothing while it is read, or when it cannot be read.
 */
function useEntryMemories(api: Api | undefined, entryId: string | undefined, loaded: readonly Memory[]): { readonly memories: readonly Memory[]; readonly more: boolean } | undefined {
  const [found, setFound] = useState<{ readonly entryId: string; readonly memories: readonly Memory[]; readonly more: boolean } | undefined>(undefined)
  useEffect(() => {
    if (api === undefined || entryId === undefined) return
    let live = true
    // Read again when the board's memories change (a review, a reprocess): the count follows them.
    knowledgeApi(api).memoriesOf(entryId).then(
      (page) => { if (live) setFound({ entryId, memories: page.data, more: page.next_cursor !== undefined }) },
      () => { if (live) setFound(undefined) },
    )
    return () => { live = false }
  }, [api, entryId, loaded])
  return found?.entryId === entryId ? found : undefined
}

const FLOATING_CARD = "(max-width: 1199px)"

/** Whether the card would float over the page now: then it starts hidden beside a preview. */
export function cardFloats(): boolean {
  return typeof matchMedia === "function" && matchMedia(FLOATING_CARD).matches
}

/** The card floats over the page below 1200px: it is then a dialog (not modal) for a screen reader. */
function useFloatingCard(): boolean {
  const [floating, setFloating] = useState(() => typeof matchMedia === "function" && matchMedia(FLOATING_CARD).matches)
  useEffect(() => {
    if (typeof matchMedia !== "function") return
    const query = matchMedia(FLOATING_CARD)
    const update = () => { setFloating(query.matches) }
    update()
    query.addEventListener("change", update)
    return () => { query.removeEventListener("change", update) }
  }, [])
  return floating
}

type CardHeading = { readonly ref: RefObject<HTMLHeadingElement | null>; readonly id: string }
type CardProps = { readonly role?: "dialog"; readonly "aria-modal"?: false; readonly "aria-labelledby"?: string }

/** How many related files a card lists before "Show all". */
const RELATED_SHOWN = 5

/**
 * The command that reads a file's bytes with an API key. A console session cannot read file content (content reads
 * need an API key), so the card offers the call instead of a preview.
 */
export function fileReadCommand(apiUrl: string, spaceId: string, path: string): string {
  const url = `${apiUrl}/v2/spaces/${encodeURIComponent(spaceId)}/files?path=${encodeURIComponent(path)}`
  return `curl '${url.replaceAll("'", `'\\''`)}' \\\n  -H "Authorization: Bearer $MIRABASE_API_KEY"`
}

/**
 * The files related to one, in two disjoint lists: the same bytes (one sha256 in the tree), and the files a memory in
 * effect cites together with it.
 */
export function relatedFiles(snapshot: Pick<Snapshot, "tree" | "memories">, entryId: string): { readonly same: readonly string[]; readonly shared: readonly string[] } {
  const same = new Set<string>()
  for (const group of duplicateGroups(snapshot.tree)) {
    if (group.includes(entryId)) for (const id of group) if (id !== entryId) same.add(id)
  }
  const shared = new Set<string>()
  for (const memory of snapshot.memories) {
    if (!isLiveMemory(memory)) continue
    const ids = sourceIds(memory)
    if (ids.includes(entryId)) for (const id of ids) if (id !== entryId && !same.has(id)) shared.add(id)
  }
  return { same: [...same], shared: [...shared] }
}

/** One list of related files in a card: the first few, then "Show all". */
function RelatedList({ title, ids, entries, onSelect }: {
  readonly title: (count: number) => string
  readonly ids: readonly string[]
  readonly entries: readonly Entry[]
  readonly onSelect: (selection: Selection) => void
}) {
  const { t } = useI18n()
  const [all, setAll] = useState(false)
  const known = ids.flatMap((id) => entries.filter((entry) => entry.id === id))
  if (known.length === 0) return null
  const shown = all ? known : known.slice(0, RELATED_SHOWN)
  return (
    <>
      <h4>{title(known.length)}</h4>
      <ul className="detail-list">
        {shown.map((twin) => (
          <li key={twin.id}>
            <button type="button" title={entryName(twin)} onClick={() => { onSelect({ kind: "file", id: twin.id, entry: twin }) }}>
              <span className={`glyph glyph-file glyph-${twin.knowledge.state}`} aria-hidden="true" /><PathText path={entryName(twin)} />
            </button>
          </li>
        ))}
      </ul>
      {!all && known.length > RELATED_SHOWN && (
        <button type="button" className="text-link detail-more" onClick={() => { setAll(true) }}>{t("detail.showAll")}</button>
      )}
    </>
  )
}

/** "Read this file through the API →": opens the copyable read command under it. */
function ReadThroughApi({ apiUrl, spaceId, path }: { readonly apiUrl: string; readonly spaceId: string; readonly path: string }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <div className="detail-read">
      <button type="button" className="text-link next-link detail-read-toggle" aria-expanded={open} onClick={() => { setOpen((current) => !current) }}>
        {t("files.readApi")}<span aria-hidden="true"> →</span>
      </button>
      {open && <CodeBlock code={fileReadCommand(apiUrl, spaceId, path)} label={t("files.readApiCode")} wrap />}
    </div>
  )
}

/**
 * A file's card: kind, name, summary; Path, Source type, Status (once, with the sub-stage the processing record adds),
 * Size, what parsing produced, Created, Modified (the same date as the table's column), the reader's role, and the file
 * ID last; a failure says why in one red note; then its sources, actions, the memories extracted from it (asked by
 * file, "N+" when there are more) and the files related to it.
 */
function FileDetail({ board, selection, onSelect, close, heading, card, action, confirm, footer, asked, inPreview, onKeyDown }: {
  readonly board: Board
  readonly selection: Selection
  readonly onSelect: (selection: Selection | undefined) => void
  readonly close: ReactNode
  /** The card's title: `Detail` moves focus to it when the card opens, and names the floating dialog by it. */
  readonly heading: CardHeading
  readonly card: CardProps
  readonly action?: ReactNode
  readonly confirm?: ReactNode
  readonly footer?: ReactNode
  /** The memories distilled from the file, asked by file (`useEntryMemories`); `undefined` while read or where it cannot be. */
  readonly asked: { readonly memories: readonly Memory[]; readonly more: boolean } | undefined
  /** The card is beside the preview of this file: it offers no Preview button. */
  readonly inPreview: boolean
  /** Keys pressed in the card: Esc hides a card that floats beside a preview (`Detail`). */
  readonly onKeyDown?: ((event: ReactKeyboardEvent<HTMLElement>) => void) | undefined
}) {
  const { t, language } = useI18n()
  const actions = useContext(DataActionsContext)
  const { snapshot } = board
  const entry = snapshot.entries.find((item) => item.id === selection.id) ?? selection.entry
  const { processing, reset } = useEntryProcessing(actions?.api, entry)
  const related = useMemo(() => relatedFiles(snapshot, selection.id), [snapshot, selection.id])
  if (entry === undefined) return null
  // Asked by file when it could be; else the memories loaded for the Space, which may stop short of all of them.
  const cited = asked?.memories ?? snapshot.memories.filter((memory) => sourceIds(memory).includes(entry.id))
  const citedMore = asked === undefined ? snapshot.more.memories !== undefined : asked.more
  const modality = modalityOf(entry)
  const parsed = parsedSummary(entry.knowledge.parsed, modality, t)
  const stage = stageOf(entry.knowledge.state, processing)
  const failed = stage === "failed"
  // The latest version failed while an earlier one is still indexed: search keeps using that one.
  const olderServed = processing?.status === "failed" && (processing.knowledge_state === "searchable" || processing.knowledge_state === "indexed")
  const code = processing?.error?.code ?? entry.knowledge.error?.code
  const zero: MessageKey = failed ? "detail.memoriesFailed" : stage === "ready" ? "detail.noMemories" : "detail.memoriesPending"
  return (
    <aside className="detail" aria-label={t("detail.file")} {...card} onKeyDown={onKeyDown}>
      <header><p className="detail-kind"><ModalityIcon modality={modality} />{t(`kind.${modality}`)}</p>{close}</header>
      <h3 ref={heading.ref} id={heading.id} tabIndex={-1}>{entry.title}</h3>
      {entry.summary !== undefined && entry.summary !== "" && <p className="detail-summary">{entry.summary}</p>}
      <dl>
        {entry.file !== null && <><dt>{t("detail.path")}</dt><dd><code>{entry.file.path}</code></dd></>}
        {entry.url !== undefined && <><dt>{t("files.url")}</dt><dd><code>{entry.url}</code></dd></>}
        {entry.source_type !== undefined && <><dt>{t("detail.sourceType")}</dt><dd>{lookup(language, `sourceType.${entry.source_type}`, entry.source_type)}</dd></>}
        <dt>{t("detail.state")}</dt><dd><StateMeter state={entry.knowledge.state} stage={stage} /></dd>
        {entry.file !== null && <><dt>{t("detail.size")}</dt><dd>{formatBytes(entry.file.size)}</dd></>}
        {parsed !== "" && <><dt>{t("detail.parsed")}</dt><dd>{parsed}</dd></>}
        <dt>{t("detail.created")}</dt><dd><Time value={entry.created_at} /></dd>
        <dt>{t("detail.modified")}</dt><dd><Time value={entry.file?.modified_at ?? entry.updated_at} /></dd>
        {entry.access !== undefined && <><dt>{t("spaces.role")}</dt><dd>{lookup(language, `spaces.role.${entry.access.role}`, entry.access.role)}</dd></>}
        <dt>{t(entry.file === null ? "detail.sourceId" : "files.id")}</dt>
        <dd><CopyId id={entry.id} label={t(entry.file === null ? "detail.copySourceId" : "files.copyId")} /> <CopyButton value={linkTo(entry.id)} label={t("detail.copyLink")} /></dd>
      </dl>
      {failed && (
        <p className="note note-error small">
          {t(olderServed ? "detail.olderServed" : "detail.failed")}<br />{failureReasonText(code, language)}
        </p>
      )}
      {action}
      <FileActions entry={entry} processing={processing} onReprocessing={reset} inPreview={inPreview} />
      {confirm}
      {entry.file !== null && <ReadThroughApi apiUrl={board.api.baseUrl} spaceId={entry.space_id} path={entry.file.path} />}
      <h4>{t("detail.memories", { count: `${String(cited.length)}${citedMore ? "+" : ""}` })}</h4>
      {cited.length === 0
        ? <p className="small muted">{t(zero)}</p>
        : (
          <ul className="detail-list">
            {cited.map((memory) => (
              <li key={memory.id}>
                <button type="button" onClick={() => { onSelect({ kind: "memory", id: memory.id, memory }) }}>
                  <LifeMark state={lifeStateOf(memory)} />{memory.text}
                </button>
              </li>
            ))}
          </ul>
        )}
      <RelatedList title={(count) => t("detail.sameContent", { count })} ids={related.same} entries={snapshot.entries} onSelect={onSelect} />
      <RelatedList title={(count) => t("detail.sharesMemories", { count })} ids={related.shared} entries={snapshot.entries} onSelect={onSelect} />
      {footer}
    </aside>
  )
}

/**
 * 选中一个文件或一条记忆时浮在右边的一张卡：它是什么、处在什么状态、连着谁。连着的东西都能点过去。
 * 没选东西时不占地方：列表、卡片墙和脑图都用满整个宽度。Esc 关掉。
 */
export function Detail({ board, selection, onSelect, action, confirm, footer, notify, beside }: {
  readonly board: Board
  readonly selection: Selection | undefined
  readonly onSelect: (selection: Selection | undefined) => void
  /** Shown under the facts of the card: the Source chain button. */
  readonly action?: ReactNode
  /** A file card's confirmation (Move to trash), directly under the card's buttons that opened it. */
  readonly confirm?: ReactNode
  /** Shown at the end of the card: related memories. */
  readonly footer?: ReactNode
  /** Where the result of a memory action is announced (with its undo). Without it the card offers no memory actions. */
  readonly notify?: (notice: Notice) => void
  /**
   * The card sits beside the preview of its file: the preview owns focus and Esc, the card has no Preview button, and
   * its close button only hides it (`onHide`), leaving the preview open.
   */
  readonly beside?: { readonly onHide: () => void }
}) {
  const { t, language } = useI18n()
  const { snapshot } = board
  const open = selection !== undefined
  const asked = useEntryMemories(board.api, selection?.kind === "file" ? selection.id : undefined, snapshot.memories)
  const besidePreview = beside !== undefined
  // Esc closes one layer: a palette, picker or drawer above the card answers it first and marks it handled.
  useEffect(() => {
    if (!open || besidePreview) return
    // Only the top layer closes: the Sources drawer over the card takes Escape first (`ChainHost`), and a key another
    // layer already handled (a confirmation panel) leaves the card open.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector(".chain-drawer") !== null) return
      onSelect(undefined)
    }
    window.addEventListener("keydown", onKey)
    return () => { window.removeEventListener("keydown", onKey) }
  }, [open, onSelect, besidePreview])
  // The card is after the whole table in the page: it takes focus when it opens (and for the next record opened from
  // inside it) and gives it back to what opened it when it closes.
  const title = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const focusedFor = useRef<string | undefined>(undefined)
  const opener = useRef<HTMLElement | null>(null)
  const recordKey = selection === undefined ? undefined : `${selection.kind}:${selection.id}`
  useEffect(() => {
    if (recordKey === undefined || besidePreview) {
      focusedFor.current = undefined
      return
    }
    if (title.current === null || focusedFor.current === recordKey) return
    if (focusedFor.current === undefined) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    focusedFor.current = recordKey
    title.current.focus({ preventScroll: true })
    title.current.scrollIntoView?.({ block: "nearest" })
  })
  useEffect(() => {
    if (!open || besidePreview) return
    return () => {
      const back = opener.current
      opener.current = null
      if (back?.isConnected === true && back !== document.body) back.focus()
    }
  }, [open, besidePreview])
  const floating = useFloatingCard()
  const cardProps: CardProps = floating ? { role: "dialog", "aria-modal": false, "aria-labelledby": titleId } : {}
  // Beside a preview, a card that floats over it is a layer of its own: Esc inside it hides it, and the preview stays.
  // Only for keys pressed in the card itself, not in a drawer drawn elsewhere from it.
  const hideOnEscape = beside !== undefined && floating
    ? (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.key !== "Escape" || event.defaultPrevented || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
      event.preventDefault()
      beside.onHide()
    }
    : undefined
  if (selection === undefined) return null

  // Close is a text button (only Refresh is icon-only); Escape still closes the card. Beside a preview it only hides the card.
  const close = <button type="button" className="button button-small button-quiet detail-close" onClick={() => { if (beside === undefined) onSelect(undefined); else beside.onHide() }}>{t("common.close")}</button>
  if (selection.kind === "file") return <FileDetail board={board} selection={selection} onSelect={onSelect} close={close} heading={{ ref: title, id: titleId }} card={cardProps} action={action} confirm={confirm} footer={footer} asked={asked} inPreview={besidePreview} onKeyDown={hideOnEscape} />

  const memory = snapshot.memories.find((item) => item.id === selection.id) ?? selection.memory
  if (memory === undefined) return null
  const state = lifeStateOf(memory)
  const { older, successor } = memoryNeighbours(snapshot.memories, memory)
  const successorState = successor === undefined ? undefined : snapshot.memories.find((item) => item.id === successor.id)
  // A memory that has ended points at what took over: the newer value, or the memory it was merged into.
  const ended = state === "replaced" || state === "superseded"
  return (
    <aside className="detail" aria-label={t("detail.memory")} {...cardProps}>
      <header><p className="detail-kind">{t("detail.memory")}</p>{close}</header>
      <h3 ref={title} id={titleId} tabIndex={-1}>{memory.text}</h3>
      <dl>
        <dt>{t("detail.kind")}</dt><dd>{kindLabel(memory.kind, language)}</dd>
        <dt>{t("detail.state")}</dt><dd><StatusChip state={state} /></dd>
        {state === "dormant" && memory.dormant !== undefined && <><dt>{t("memory.dormant.reason")}</dt><dd>{t(`memory.dormant.${memory.dormant.reason}`)}</dd></>}
        {memory.valid_from !== undefined && <><dt>{t("memory.validFrom")}</dt><dd><Time value={memory.valid_from} /></dd></>}
        {memory.valid_to !== undefined && <><dt>{t("memory.validTo")}</dt><dd><Time value={memory.valid_to} /></dd></>}
        <dt>{t("detail.updated")}</dt><dd><Time value={memory.updated_at} /></dd>
        <dt>{t("memory.id")}</dt><dd><CopyId id={memory.id} label={t("memory.copyId")} /></dd>
      </dl>
      {state === "candidate" && (
        <p className="small muted detail-hint">{t("memory.candidate.hint")} <DocsLink path="/memory">{t("memory.candidate.docs")}</DocsLink></p>
      )}
      {notify !== undefined && <MemoryActions api={board.api} space={board.space} memory={memory} onChanged={board.refreshMemories} onSelect={onSelect} notify={notify} />}
      {action}
      {(successor !== undefined || ended) && (
        <>
          <h4>{t(state === "superseded" ? "memory.mergedInto" : "detail.current")}</h4>
          <ul className="detail-list">
            {successor === undefined
              ? <li className="detail-list-note muted small">{t("memory.successor.notLoaded")}</li>
              : (
                <li>
                  <button type="button" onClick={() => { onSelect({ kind: "memory", id: successor.id }) }}>
                    <LifeMark state={successorState === undefined ? "in_effect" : lifeStateOf(successorState)} />{successor.text}
                  </button>
                </li>
              )}
          </ul>
        </>
      )}
      <h4>{t("detail.sources", { count: sourceIds(memory).length })}</h4>
      <MemorySources api={board.api} ids={sourceIds(memory)} entries={snapshot.entries} onSelect={onSelect} />
      {older !== undefined && (
        <>
          <h4>{t("detail.replaces")}</h4>
          <ul className="detail-list">
            <li><button type="button" onClick={() => { onSelect({ kind: "memory", id: older.id }) }}><LifeMark state={lifeStateOf(older)} />{older.text}</button></li>
          </ul>
        </>
      )}
      {footer}
    </aside>
  )
}

/** 数据面读不到、还在加载、出错，三种情况共用一处说明。出错时带重试：只能刷新整个浏览器太重了。 */
export function BoardNotice({ board }: { readonly board: Board }) {
  const { t } = useI18n()
  if (board.error !== "") {
    return (
      <StateBlock
        tone="error" title={t("board.error.title")}
        action={<button type="button" className="button button-primary" onClick={board.reload}>{t("common.retry")}</button>}
      >
        {board.error}
      </StateBlock>
    )
  }
  if (board.denied) return <p className="note note-warning" role="status">{t("board.denied")}</p>
  if (board.extrasUnread) return <p className="note note-warning" role="status">{t("board.extrasUnread")}</p>
  return null
}

export function memoryOf(snapshot: Snapshot, id: string): Memory | undefined {
  return snapshot.memories.find((memory) => memory.id === id)
}
