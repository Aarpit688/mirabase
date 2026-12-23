/**
 * 一个 Space 的三种看法共用的数据：文件库（目录树）、知识库（解析状态和文件之间的关联）、记忆（提炼出的结论和出处）。
 *
 * 这里只有类型和纯函数：读回来的数据怎么拼成脑图、怎么算引导进度。请求在 `api.ts`，脑图的排版在 `graph-layout.ts`，画图在 `graph.tsx`。
 * 文件和 Entry 是同一个东西的两种到达方式（按路径、按 id），所以三种看法画的是同一批对象。
 */
import { lifeStateOf, type LifeState } from "./layers/memory-life.ts"

export type TreeItem = {
  readonly path: string
  readonly name: string
  readonly kind: "dir" | "file" | "symlink"
  readonly entry_id?: string
  readonly size_bytes?: number
  readonly sha256?: string
  readonly media_type?: string
  readonly modified_at?: string
  readonly updated_at: string
}

export type KnowledgeState = "readable" | "searchable" | "indexed" | "failed"

/**
 * 现行版本被解析成了什么（接口的 `knowledge.parsed`）：段数和字数总有，录音和视频另有时长和说话人数，
 * 表格另有表数、行数和最宽那张表的列数。还没处理完或解析失败的 Entry 没有它。
 */
export type Parsed = {
  readonly passages: number
  readonly characters: number
  readonly duration_ms?: number
  readonly speakers?: number
  readonly sheets?: number
  readonly rows?: number
  readonly columns?: number
}

export type Entry = {
  readonly id: string
  readonly space_id: string
  readonly title: string
  /** `file`, `note` (ingested text), `web` (an ingested URL), `agent-conversation`; others may come. */
  readonly source_type?: string
  readonly url?: string
  readonly created_at: string
  readonly updated_at: string
  /** A short summary of the current text, once the engine has written one (the two Entry read routes only). */
  readonly summary?: string
  /** The caller's role on this Entry's Space and what it may do here. */
  readonly access?: { readonly role: "owner" | "editor" | "viewer"; readonly capabilities: readonly string[] }
  /** `modified_at`：现在这一版写入的时间（接口的 `file.modified_at`）。 */
  readonly file: { readonly path: string; readonly size: number; readonly media_type: string; readonly modified_at?: string } | null
  /** `error`：处理失败的原因，只在 state 是 failed 时有（接口的 `knowledge.error`）。 */
  readonly knowledge: { readonly state: KnowledgeState; readonly parsed?: Parsed; readonly error?: { readonly code: string; readonly message: string } }
}

/** The kinds a memory can have, in the order a `Kind` filter lists them (Knowledge and Memory). */
export const MEMORY_KINDS = ["decision", "fact", "commitment", "workflow", "preference", "profile", "summary", "event", "lesson", "progress", "task"] as const

export type MemoryStatus = "candidate" | "confirmed" | "rejected" | "superseded"

export type Memory = {
  readonly id: string
  readonly entry_id?: string
  readonly space_id?: string
  readonly kind: string
  readonly status: MemoryStatus
  readonly text: string
  readonly pinned: boolean
  readonly supersedes?: string
  /**
   * 这条记忆从什么时候起成立、到什么时候被新的值取代（接口的 `valid_from`、`valid_to`、`replaced_by`，部署开了证据化提炼才有）。
   * 被取代的旧值状态仍是 confirmed，看 `valid_to` 才知道它已经不是现在的值。
   */
  readonly valid_from?: string
  readonly valid_to?: string
  readonly replaced_by?: { readonly id: string; readonly text: string }
  readonly created_at: string
  readonly updated_at: string
  readonly sources?: readonly { readonly memory_id: string; readonly entry_id: string }[]
  /**
   * Set where the deployment runs memory consolidation (dreaming): an effective dormant mark. `quote_missing`: the
   * fact's quote is no longer in its source; `unused`: not served for 90 days. A dormant memory is left out of
   * `MEMORY.md` and stays searchable (`dreaming/marks.ts`). Live since 2026-11-16 on the hosted service.
   */
  readonly dormant?: { readonly reason: "quote_missing" | "unused"; readonly dream_id: string; readonly marked_at?: string }
  /** Only in `GET /v2/memories?status=forgotten` (whose `status` is then `forgotten`): when it was forgotten. */
  readonly forgotten_at?: string
  /**
   * Where the deployment runs dreaming (feature `memory_dreaming`, 2026-12-04): when an agent was last handed this
   * distilled memory, to the minute. Absent when it never was.
   */
  readonly last_served_at?: string
  /**
   * The view's own shape for serving, filled by `withLiveServing` (`layers/memory-life.ts`) from `last_served_at`; the
   * demo also sends `count`, which the API does not report.
   */
  readonly served?: { readonly count?: number; readonly last_served_at?: string }
  /**
   * With the knowledge layer on: where the memory came from. `document`: distilled from a file, text or web page;
   * `conversation`: from a conversation batch; `direct`: written directly. Read-only, absent when the layer is off.
   */
  readonly origin?: MemoryOrigin
  /** Where the deployment runs consolidation: the ids of the open proposals that involve this memory. Absent when none. */
  readonly pending_proposals?: readonly string[]
}

export type MemoryOrigin = "document" | "conversation" | "direct"

/**
 * The memories the engine's list leaves out by default (`GET /v2/memories` without `status` returns candidates and
 * confirmed ones): those closed by an edit, a correction or a consolidation, and those a review rejected. Each is a list
 * of its own, read with its `status`. Forgotten memories are not among them: the Timeline reads them, and only for
 * a session that could restore them.
 */
export const HISTORY_LISTS = ["superseded", "rejected"] as const
export type HistoryList = (typeof HISTORY_LISTS)[number]
export type MemoryList = "memories" | HistoryList
export const MEMORY_LISTS: readonly MemoryList[] = ["memories", ...HISTORY_LISTS]

/** 看板里能继续往下读的几份列表。 */
export type ListKind = "tree" | "entries" | MemoryList

export type Snapshot = {
  readonly tree: readonly TreeItem[]
  readonly entries: readonly Entry[]
  readonly memories: readonly Memory[]
  /** The two history lists (`HISTORY_LISTS`). Absent where they were not read: only the Memory page asks for them. */
  readonly superseded?: readonly Memory[]
  readonly rejected?: readonly Memory[]
  /**
   * The memory lists whose last read failed. A history list never read is absent; one read before keeps what it held,
   * which may no longer be current (`isComplete` is false for both).
   */
  readonly unread?: readonly MemoryList[]
  /** 还没读完的列表和接着读的游标。一次读 300 个，这不是 Space 的上限。 */
  readonly more: Readonly<Partial<Record<ListKind, string>>>
  /** 任何一份列表还没读完就为真：数出来的只是已加载的，界面不能把它当总数。 */
  readonly truncated: boolean
}

export const EMPTY_SNAPSHOT: Snapshot = { tree: [], entries: [], memories: [], more: {}, truncated: false }

/**
 * 轮询读到的是列表最前面几页：这一段整段换成新的（新写入的在最前面，删掉的不见了），看板里更早加载、这次没读到的
 * 接在后面不动。`reachedEnd` 时这次已经读到列表末尾，后面不再接。
 */
export function mergeEntries<T extends { readonly id: string }>(current: readonly T[], fresh: readonly T[], reachedEnd: boolean): readonly T[] {
  if (reachedEnd) return fresh
  const ids = new Set(fresh.map((entry) => entry.id))
  let last = -1
  current.forEach((entry, at) => { if (ids.has(entry.id)) last = at })
  return [...fresh, ...current.slice(last + 1).filter((entry) => !ids.has(entry.id))]
}

/** 接着读的一批接到已有的后面；按 id 去重（两次读之间有新写入时，同一条可能落在两批里）。 */
export function appendUnique<T extends { readonly id?: string; readonly path?: string }>(current: readonly T[], batch: readonly T[]): readonly T[] {
  const key = (item: T): string => item.id ?? item.path ?? ""
  const seen = new Set(current.map(key))
  return [...current, ...batch.filter((item) => !seen.has(key(item)))]
}

/**
 * Names what took over from a closed memory where the engine names it only on the other side: a correction's new memory
 * carries `supersedes`, and the memory it closed has no `replaced_by` of its own. Follows the chain to the value that
 * holds now, as the engine does for an edit; a chain that ends in a memory no longer in effect names nothing. `among`
 * is where successors are looked up. `supersedes` names one memory: where a correction also closed other copies of the
 * statement, those name no successor and stay closed, since the API does not say what took over from them.
 */
export function linkReplacements(memories: readonly Memory[], among: readonly Memory[] = memories): readonly Memory[] {
  const successors = new Map<string, Memory>()
  for (const memory of among) if (memory.supersedes !== undefined) successors.set(memory.supersedes, memory)
  const holderOf = (id: string): Memory["replaced_by"] => {
    const seen = new Set([id])
    let at = successors.get(id)
    while (at !== undefined && !seen.has(at.id)) {
      if (at.replaced_by !== undefined) return at.replaced_by
      const next = successors.get(at.id)
      if (next === undefined) return isLiveMemory(at) ? { id: at.id, text: at.text } : undefined
      seen.add(at.id)
      at = next
    }
    return undefined
  }
  return memories.map((memory) => {
    if (memory.status !== "superseded" || memory.replaced_by !== undefined) return memory
    const holder = holderOf(memory.id)
    return holder === undefined ? memory : { ...memory, replaced_by: holder }
  })
}

/**
 * What a board holds of one memory list: its rows (absent: never read), where its next page starts (absent: read to its
 * end) and whether its last read failed. A refresh and a "load more" write one list at a time through `withList`, so they
 * change the lists they read and no other; a page's own read replaces the snapshot. A count of one list alone is exact
 * where `isComplete` says so; the Memory page's counts by state go through `listsRead` and `stateTally`.
 */
export type ListState = { readonly items?: readonly Memory[]; readonly next?: string; readonly failed: boolean }

export function listOf(snapshot: Snapshot, list: MemoryList): ListState {
  const items = snapshot[list]
  const next = snapshot.more[list]
  return { ...(items === undefined ? {} : { items }), ...(next === undefined ? {} : { next }), failed: snapshot.unread?.includes(list) === true }
}

/** Whether what is held of a memory list is all of it: read to its end, and the last read of it did not fail. */
export function isComplete(snapshot: Snapshot, list: MemoryList): boolean {
  const { next, failed } = listOf(snapshot, list)
  return next === undefined && !failed
}

/** `snapshot` with one memory list as `state` has it. A read that failed gives `{ ...listOf(snapshot, list), failed: true }`. */
export function withList(snapshot: Snapshot, list: MemoryList, state: ListState): Snapshot {
  const more = { ...snapshot.more }
  if (state.next === undefined) delete more[list]
  else more[list] = state.next
  const next: { -readonly [K in keyof Snapshot]: Snapshot[K] } = { ...snapshot, more, truncated: Object.keys(more).length > 0 }
  if (list === "memories") next.memories = state.items ?? []
  else if (state.items === undefined) delete next[list]
  else next[list] = state.items
  const unread = [...(snapshot.unread ?? []).filter((item) => item !== list), ...(state.failed ? [list] : [])]
  if (unread.length === 0) delete next.unread
  else next.unread = unread
  return next
}

/**
 * The memories of a snapshot with its history lists among them, each memory once. A memory in two lists changed state between
 * two reads; the history list has the later word, since a memory leaves the default list by being closed or rejected. The
 * default list has it where the last read of the history list failed (`unread`) and its own did not.
 */
export function withHistory(lists: { readonly [List in MemoryList]?: readonly Memory[] | undefined } & Pick<Snapshot, "memories"> & { readonly unread?: Snapshot["unread"] | undefined }): readonly Memory[] {
  const { unread = [] } = lists
  const present = unread.includes("memories") ? new Set<string>() : new Set(lists.memories.map((memory) => memory.id))
  const history = HISTORY_LISTS.flatMap((list) => (unread.includes(list) ? (lists[list] ?? []).filter((memory) => !present.has(memory.id)) : lists[list] ?? []))
  if (history.length === 0) return lists.memories
  const past = new Set(history.map((memory) => memory.id))
  return linkReplacements([...lists.memories.filter((memory) => !past.has(memory.id)), ...history])
}

/** 同一份数据的三种看法，各用各的画法：文件库是列表，知识库是卡片墙，记忆是关系图。 */
/** 概览页看板的两种看法。知识有自己的页（`pages/Knowledge.tsx`），不再是看板的一个标签。 */
export type Lens = "files" | "memory"
export const LENSES: readonly Lens[] = ["files", "memory"]

export type Stats = {
  readonly files: number
  readonly indexed: number
  readonly processing: number
  readonly failed: number
  readonly memories: number
  readonly candidates: number
}

/** 还没索引完但也没失败的，都算“处理中”：能读、能按字面搜，还不能按语义搜。 */
export function isProcessing(state: KnowledgeState): boolean {
  return state === "readable" || state === "searchable"
}

/** 被取代和被否决的记忆不算数：它们留着是为了能查来历。 */
/** 已经被新值取代：有截止时间，而且截止时间已经过了。 */
export function isReplacedMemory(memory: Pick<Memory, "valid_to">, now = Date.now()): boolean {
  return memory.valid_to !== undefined && Date.parse(memory.valid_to) <= now
}

/** “当前”（记忆页第一格）：已确认或候选，而且没有被新值取代。被取代的旧值状态仍是 confirmed，不能只看状态。 */
export function isLiveMemory(memory: Pick<Memory, "status" | "valid_to">): boolean {
  return (memory.status === "confirmed" || memory.status === "candidate") && !isReplacedMemory(memory)
}

export function statsOf(snapshot: Snapshot): Stats {
  const live = snapshot.memories.filter(isLiveMemory)
  return {
    files: snapshot.entries.length,
    indexed: snapshot.entries.filter((entry) => entry.knowledge.state === "indexed").length,
    processing: snapshot.entries.filter((entry) => isProcessing(entry.knowledge.state)).length,
    failed: snapshot.entries.filter((entry) => entry.knowledge.state === "failed").length,
    memories: live.length,
    candidates: live.filter((memory) => memory.status === "candidate").length,
  }
}

/** 一条记忆引用了哪些 Entry：列表里带了 `sources` 就用它，否则只知道它自己挂在哪个 Entry 上。 */
export function sourceIds(memory: Memory): readonly string[] {
  const ids = (memory.sources ?? []).map((source) => source.entry_id)
  if (memory.entry_id !== undefined && !ids.includes(memory.entry_id)) ids.unshift(memory.entry_id)
  return ids
}

/** 内容完全相同的文件（同一个 sha256）分到一组；只有一个文件的组不返回。 */
export function duplicateGroups(tree: readonly TreeItem[]): readonly (readonly string[])[] {
  const groups = new Map<string, string[]>()
  for (const item of tree) {
    if (item.kind !== "file" || item.sha256 === undefined || item.entry_id === undefined) continue
    groups.set(item.sha256, [...(groups.get(item.sha256) ?? []), item.entry_id])
  }
  return [...groups.values()].filter((group) => group.length > 1)
}

// ---- 知识库：资料类型和文件之间的关联 ----

export type Modality = "text" | "pdf" | "slides" | "image" | "audio" | "video" | "table" | "database" | "web" | "chat"
export const MODALITIES: readonly Modality[] = ["text", "pdf", "slides", "image", "audio", "video", "table", "database", "web", "chat"]

/** 一份资料是哪一类：先看它是怎么来的（对话、网页），再看文件类型。认不出的按文本算。 */
export function modalityOf(entry: Pick<Entry, "source_type" | "url" | "file">): Modality {
  if (entry.source_type === "agent-conversation") return "chat"
  if (entry.file === null) return entry.url !== undefined || entry.source_type === "url" ? "web" : "text"
  const type = entry.file.media_type
  const name = entry.file.path.toLowerCase()
  if (type.startsWith("image/")) return "image"
  if (type.startsWith("audio/")) return "audio"
  if (type.startsWith("video/")) return "video"
  if (type === "application/pdf") return "pdf"
  if (type.includes("presentation") || /\.(pptx?|key)$/u.test(name)) return "slides"
  if (type.includes("sql") || /\.(sql|sqlite|db)$/u.test(name)) return "database"
  if (type === "text/csv" || type.includes("spreadsheet") || type.includes("parquet") || /\.(csv|tsv|xlsx?|parquet)$/u.test(name)) return "table"
  return "text"
}

/**
 * 文件之间的关联，从已有的数据里推：内容完全相同，或者同一条生效的记忆同时出自它们。
 * 返回每个 Entry 连着哪些别的 Entry。
 */
export function relatedEntries(snapshot: Snapshot): ReadonlyMap<string, ReadonlySet<string>> {
  const related = new Map<string, Set<string>>()
  const tie = (group: readonly string[]): void => {
    for (const id of group) {
      const set = related.get(id) ?? new Set<string>()
      for (const other of group) if (other !== id) set.add(other)
      related.set(id, set)
    }
  }
  for (const group of duplicateGroups(snapshot.tree)) tie(group)
  for (const memory of snapshot.memories.filter(isLiveMemory)) tie(sourceIds(memory))
  return related
}

function fileName(entry: Entry): string {
  const path = entry.file?.path
  return path === undefined ? entry.title : path.slice(path.lastIndexOf("/") + 1)
}

// ---- 记忆的关系图：按“谁出自谁”画 ----

export type GraphNodeKind = "file" | "memory"
export type GraphEdgeKind = "provenance" | "supersedes"

export type GraphNode = {
  readonly id: string
  readonly kind: GraphNodeKind
  readonly label: string
  readonly degree: number
  readonly entryId?: string
  readonly memoryId?: string
  readonly state?: KnowledgeState
  readonly status?: MemoryStatus
  /** A memory's state as the page names it (`lifeStateOf`): the node is drawn with that state's swatch. */
  readonly life?: LifeState
  /** 记忆的类型（`fact`、`decision`…），资料没有。 */
  readonly memoryKind?: string
  /** 它进来的时间：记忆是提炼出来的时间，资料是写入的时间。脑图按这个顺序“扫”出来。 */
  readonly at: string
  /** 记忆的第一个出处叫什么；资料没有。 */
  readonly source?: string
}

export type GraphEdge = { readonly from: string; readonly to: string; readonly kind: GraphEdgeKind }
export type Graph = { readonly nodes: readonly GraphNode[]; readonly edges: readonly GraphEdge[] }

/**
 * 记忆的关系图：每条记忆连着它的每一个出处，出自同一份资料的记忆因此聚在一起；被取代的旧说法连着新说法。
 * `shown` 决定画哪些记忆（按状态筛选），文件只画被这些记忆引用到的。
 */
export function buildMemoryGraph(snapshot: Snapshot, shown: (memory: Memory) => boolean = (memory) => memory.status !== "rejected"): Graph {
  type Draft = Omit<GraphNode, "degree">
  const nodes = new Map<string, Draft>()
  const edges = new Map<string, GraphEdge>()
  const link = (from: string, to: string, kind: GraphEdgeKind): void => {
    if (from === to || !nodes.has(from) || !nodes.has(to)) return
    const key = from < to ? `${from}|${to}` : `${to}|${from}`
    if (!edges.has(key)) edges.set(key, { from, to, kind })
  }
  const entryById = new Map(snapshot.entries.map((entry) => [entry.id, entry]))
  const memories = snapshot.memories.filter(shown)
  for (const memory of memories) {
    const first = sourceIds(memory).map((id) => entryById.get(id)).find((entry) => entry !== undefined)
    nodes.set(`memory:${memory.id}`, {
      id: `memory:${memory.id}`, kind: "memory", label: memory.text, memoryId: memory.id, status: memory.status, life: lifeStateOf(memory),
      memoryKind: memory.kind, at: memory.created_at, ...(first === undefined ? {} : { source: fileName(first) }),
    })
    for (const id of sourceIds(memory)) {
      const entry = entryById.get(id)
      if (entry === undefined) continue
      if (!nodes.has(`file:${id}`)) nodes.set(`file:${id}`, { id: `file:${id}`, kind: "file", label: fileName(entry), entryId: id, state: entry.knowledge.state, at: entry.created_at })
      link(`memory:${memory.id}`, `file:${id}`, "provenance")
    }
  }
  for (const memory of memories) if (memory.supersedes !== undefined) link(`memory:${memory.id}`, `memory:${memory.supersedes}`, "supersedes")
  // 时间线上的取代（证据化提炼连的）：新值指向旧值，与上面同一种线。
  for (const memory of memories) if (memory.replaced_by !== undefined) link(`memory:${memory.replaced_by.id}`, `memory:${memory.id}`, "supersedes")

  const degree = new Map<string, number>()
  for (const edge of edges.values()) {
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1)
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1)
  }
  return { nodes: [...nodes.values()].map((node) => ({ ...node, degree: degree.get(node.id) ?? 0 })), edges: [...edges.values()] }
}

/** 和一个节点直接相连的节点（含它自己）。 */
export function graphNeighbours(graph: Graph, id: string): ReadonlySet<string> {
  const lit = new Set<string>([id])
  for (const edge of graph.edges) {
    if (edge.from === id) lit.add(edge.to)
    if (edge.to === id) lit.add(edge.from)
  }
  return lit
}
