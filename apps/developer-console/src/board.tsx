import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"

import { ApiError, MEMORY_COUNT_PAGES, type Api, type ApiKey, type ListKind, type OnboardingState, type Page, type Space } from "./api.ts"
import { lookup, useI18n, type Language, type MessageKey } from "./i18n.ts"
import { FileActions, type Notice } from "./actions.tsx"
import { MemoryActions } from "./memory-actions.tsx"
import { formatBytes } from "./snippets.ts"
import { ModalityIcon, parsedSummary } from "./pages/DataView.tsx"
import {
  appendUnique, EMPTY_SNAPSHOT, isLiveMemory, isProcessing, mergeEntries, isReplacedMemory, modalityOf, relatedEntries, sourceIds, statsOf,
  type AuditEvent, type Entry, type KnowledgeState, type Memory, type MemoryStatus, type Snapshot, type Stats, type TreeItem,
} from "./space-data.ts"
import { tallyOf, type Tally } from "./tally.ts"
import { formatDateTime, StateBlock, useErrorText } from "./ui.tsx"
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

type MemoryCount = { readonly live: number; readonly candidates: number; readonly exact: boolean }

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
  const [denied, setDenied] = useState(false)
  /** 记忆没读完时另外数出来的条数（`exact`：数到了末尾）。 */
  const [memoryCount, setMemoryCount] = useState<MemoryCount | undefined>(() => kept?.memoryCount)
  const generation = useRef(0)

  /** 记忆没读完：从 `cursor` 接着往下数，只为报条数（列表里还是已加载的那些，要看更多点“加载更多”）。 */
  const countMemories = useCallback((spaceId: string, loaded: readonly Memory[], cursor: string | undefined, mine: number) => {
    if (cursor === undefined) return
    api.more("memories", spaceId, cursor, MEMORY_COUNT_PAGES).then((counted) => {
      if (mine !== generation.current) return
      const live = [...loaded, ...counted.items].filter(isLiveMemory)
      setMemoryCount({ live: live.length, candidates: live.filter((memory) => memory.status === "candidate").length, exact: counted.next === undefined })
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
      if (mine === generation.current) setError(errorText(caught))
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
    denied,
    reload: () => { void load(spaceId, { force: true }) },
    mergeEntries: merge,
    loadMore,
    loadingMore,
    refreshMemories,
    // 读完了就数已加载的；没读完就用另外数出来的（数到末尾是总数，数不完是下限）。
    memoryTally: memoriesComplete || memoryCount === undefined ? tallyOf(stats.memories, memoriesComplete) : tallyOf(memoryCount.live, memoryCount.exact),
    candidateTally: memoriesComplete || memoryCount === undefined ? tallyOf(stats.candidates, memoriesComplete) : tallyOf(memoryCount.candidates, memoryCount.exact),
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
export const STATUS_LABEL: Readonly<Record<MemoryStatus, MessageKey>> = {
  confirmed: "status.confirmed", candidate: "status.candidate", superseded: "status.superseded", rejected: "status.rejected",
}

/** 解析走到哪一步：三格像素，能读、能按字面搜、能按语义搜。失败是三格红框。 */
export function StateMeter({ state }: { readonly state: KnowledgeState }) {
  const { t } = useI18n()
  return (
    <span className={`meter3${state === "failed" ? " meter3-failed" : ""}`}>
      <span className="meter3-cells" aria-hidden="true">
        {[1, 2, 3].map((step) => <i key={step} className={step <= STATE_STEPS[state] ? "is-on" : undefined} />)}
      </span>
      {t(STATE_LABEL[state])}
    </span>
  )
}

export function StatusChip({ status }: { readonly status: MemoryStatus }) {
  const { t } = useI18n()
  return <span className="chip"><span className={`glyph glyph-memory glyph-${status}`} aria-hidden="true" />{t(STATUS_LABEL[status])}</span>
}

/** 失败原因：常见的几种按界面语言写，其余照接口原文（英文）。码一并给出，查文档、写代码时用得上。 */
export function failureText(error: { readonly code: string; readonly message: string }, language: Language): string {
  return `${lookup(language, `failure.${error.code}`, error.message)}（${error.code}）`
}

/** 记忆的种类按界面语言写；认不得的种类原样给。 */
export function kindLabel(kind: string, language: Language): string {
  return lookup(language, `mkind.${kind}`, kind)
}

/** 详情里的 ID：点一下复制，按钮上说一声“已复制”。写代码时要的就是它。 */
function CopyId({ id }: { readonly id: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button" className="id-copy" aria-label={t("detail.copyId")}
      onClick={() => { void navigator.clipboard?.writeText(id).then(() => { setCopied(true); setTimeout(() => { setCopied(false) }, 1200) }) }}
    >
      <code>{id}</code>{copied && <span>{t("detail.copied")}</span>}
    </button>
  )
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

const FLOATING_CARD = "(max-width: 1199px)"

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

/**
 * 选中一个文件或一条记忆时浮在右边的一张卡：它是什么、处在什么状态、连着谁。连着的东西都能点过去。
 * 没选东西时不占地方：列表、卡片墙和脑图都用满整个宽度。Esc 关掉。
 */
export function Detail({ board, selection, onSelect, action, footer, notify }: {
  readonly board: Board
  readonly selection: Selection | undefined
  readonly onSelect: (selection: Selection | undefined) => void
  /** Shown under the facts of the card: the Source chain button. */
  readonly action?: ReactNode
  /** Shown at the end of the card: related memories. */
  readonly footer?: ReactNode
  /** Where the result of a memory action is announced (with its undo). Without it the card offers no memory actions. */
  readonly notify?: (notice: Notice) => void
}) {
  const { t, language } = useI18n()
  const { snapshot } = board
  const open = selection !== undefined
  // Esc closes one layer: a palette, picker or drawer above the card answers it first and marks it handled.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) onSelect(undefined) }
    window.addEventListener("keydown", onKey)
    return () => { window.removeEventListener("keydown", onKey) }
  }, [open, onSelect])
  // The card is after the whole table in the page: it takes focus when it opens (and for the next record opened from
  // inside it) and gives it back to what opened it when it closes.
  const title = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const focusedFor = useRef<string | undefined>(undefined)
  const opener = useRef<HTMLElement | null>(null)
  const recordKey = selection === undefined ? undefined : `${selection.kind}:${selection.id}`
  useEffect(() => {
    if (recordKey === undefined) {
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
    if (!open) return
    return () => {
      const back = opener.current
      opener.current = null
      if (back?.isConnected === true && back !== document.body) back.focus()
    }
  }, [open])
  const floating = useFloatingCard()
  const cardProps = floating ? { role: "dialog", "aria-modal": false, "aria-labelledby": titleId } as const : {}
  if (selection === undefined) return null

  const close = <button type="button" className="detail-close" onClick={() => { onSelect(undefined) }} aria-label={t("detail.close")}>×</button>
  if (selection.kind === "file") {
    const entry = snapshot.entries.find((item) => item.id === selection.id) ?? selection.entry
    if (entry === undefined) return null
    const cited = snapshot.memories.filter((memory) => sourceIds(memory).includes(entry.id))
    const twins = [...(relatedEntries(snapshot).get(entry.id) ?? [])]
    const modality = modalityOf(entry)
    const parsed = parsedSummary(entry.knowledge.parsed, modality, t)
    return (
      <aside className="detail" aria-label={t("detail.file")} {...cardProps}>
        <header><p className="detail-kind"><ModalityIcon modality={modality} />{t(`modality.${modality}`)}</p>{close}</header>
        <h3 ref={title} id={titleId} tabIndex={-1}>{entry.title}</h3>
        <dl>
          <dt>ID</dt><dd><CopyId id={entry.id} /></dd>
          {entry.file !== null && <><dt>{t("detail.path")}</dt><dd><code>{entry.file.path}</code></dd></>}
          {entry.url !== undefined && <><dt>URL</dt><dd><code>{entry.url}</code></dd></>}
          {parsed !== "" && <><dt>{t("detail.parsed")}</dt><dd>{parsed}</dd></>}
          <dt>{t("detail.state")}</dt><dd><StateMeter state={entry.knowledge.state} /></dd>
          {entry.file !== null && <><dt>{t("detail.size")}</dt><dd>{formatBytes(entry.file.size)} · {entry.file.media_type}</dd></>}
          <dt>{t("detail.updated")}</dt><dd>{formatDateTime(entry.updated_at, language)}</dd>
        </dl>
        {action}
        <FileActions entry={entry} />
        {isProcessing(entry.knowledge.state) && <p className="note small">{t("detail.processing")}</p>}
        {entry.knowledge.state === "failed" && (
          <p className="note note-error small">
            {t("detail.failed")}
            {entry.knowledge.error !== undefined && <><br />{failureText(entry.knowledge.error, language)}</>}
          </p>
        )}
        <h4>{t("detail.memories", { count: cited.length })}</h4>
        <ul className="detail-list">
          {cited.map((memory) => (
            <li key={memory.id}>
              <button type="button" onClick={() => { onSelect({ kind: "memory", id: memory.id }) }}>
                <span className={`glyph glyph-memory glyph-${memory.status}`} aria-hidden="true" />{memory.text}
              </button>
            </li>
          ))}
        </ul>
        {twins.length > 0 && (
          <>
            <h4>{t("detail.related", { count: twins.length })}</h4>
            <ul className="detail-list">
              {twins.map((id) => {
                const twin = snapshot.entries.find((item) => item.id === id)
                return twin === undefined ? null : (
                  <li key={id}><button type="button" onClick={() => { onSelect({ kind: "file", id }) }}><span className="glyph glyph-file glyph-indexed" aria-hidden="true" />{entryName(twin)}</button></li>
                )
              })}
            </ul>
          </>
        )}
        {footer}
      </aside>
    )
  }

  const memory = snapshot.memories.find((item) => item.id === selection.id) ?? selection.memory
  if (memory === undefined) return null
  const sources = sourceIds(memory).map((id) => snapshot.entries.find((entry) => entry.id === id)).filter((entry): entry is Entry => entry !== undefined)
  // 它取代了谁：旧写法记在自己身上（supersedes），时间线上的取代记在旧值身上（replaced_by 指向它）。
  const older = (memory.supersedes === undefined ? undefined : snapshot.memories.find((item) => item.id === memory.supersedes))
    ?? snapshot.memories.find((item) => item.replaced_by?.id === memory.id)
  return (
    <aside className="detail" aria-label={t("detail.memory")} {...cardProps}>
      <header><p className="detail-kind">{t("detail.memory")}</p>{close}</header>
      <h3 ref={title} id={titleId} tabIndex={-1}>{memory.text}</h3>
      <dl>
        <dt>ID</dt><dd><CopyId id={memory.id} /></dd>
        <dt>{t("detail.kind")}</dt><dd>{kindLabel(memory.kind, language)}</dd>
        <dt>{t("detail.state")}</dt><dd><StatusChip status={isReplacedMemory(memory) ? "superseded" : memory.status} /></dd>
        {memory.valid_from !== undefined && <><dt>{t("detail.validFrom")}</dt><dd>{formatDateTime(memory.valid_from, language)}</dd></>}
        {memory.valid_to !== undefined && <><dt>{t("detail.validTo")}</dt><dd>{formatDateTime(memory.valid_to, language)}</dd></>}
        <dt>{t("detail.updated")}</dt><dd>{formatDateTime(memory.updated_at, language)}</dd>
      </dl>
      {notify !== undefined && <MemoryActions api={board.api} space={board.space} memory={memory} onChanged={board.refreshMemories} onSelect={onSelect} notify={notify} />}
      {action}
      {memory.replaced_by !== undefined && (
        <>
          <h4>{t("detail.current")}</h4>
          <ul className="detail-list">
            <li>
              <button type="button" onClick={() => { if (memory.replaced_by !== undefined) onSelect({ kind: "memory", id: memory.replaced_by.id }) }}>
                <span className="glyph glyph-memory glyph-confirmed" aria-hidden="true" />{memory.replaced_by.text}
              </button>
            </li>
          </ul>
        </>
      )}
      <h4>{t("detail.sources", { count: sources.length })}</h4>
      <ul className="detail-list">
        {sources.map((entry) => (
          <li key={entry.id}>
            <button type="button" onClick={() => { onSelect({ kind: "file", id: entry.id }) }}>
              <span className={`glyph glyph-file glyph-${entry.knowledge.state}`} aria-hidden="true" /><PathText path={entryName(entry)} />
            </button>
          </li>
        ))}
      </ul>
      {older !== undefined && (
        <>
          <h4>{t("detail.replaces")}</h4>
          <ul className="detail-list">
            <li><button type="button" onClick={() => { onSelect({ kind: "memory", id: older.id }) }}><span className="glyph glyph-memory glyph-superseded" aria-hidden="true" />{older.text}</button></li>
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
