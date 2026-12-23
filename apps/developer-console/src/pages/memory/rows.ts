/**
 * What the Memory page reads from its address and which loaded memories each choice shows. Pure: no DOM, no React,
 * so `memory-panels.test.ts` pins it.
 */
import { lifeStateOf, stateTally, type LifeState, type ListsRead } from "../../layers/memory-life.ts"
import type { Memory, MemoryList, MemoryOrigin } from "../../space-data.ts"
import { tallyOf, type Tally } from "../../tally.ts"

/** `status=` of the address; none is the default, In effect. */
export const MEMORY_STATUSES = ["candidate", "confirmed", "replaced", "rejected", "dormant", "forgotten"] as const
export type MemoryStatusParam = (typeof MEMORY_STATUSES)[number]

export const MEMORY_VIEWS = ["graph", "list", "timeline"] as const
export type MemoryViewName = (typeof MEMORY_VIEWS)[number]

/** `source=` of the address and the `origin` it stands for. */
export const MEMORY_SOURCES = ["files", "conversations", "direct"] as const
export type MemorySource = (typeof MEMORY_SOURCES)[number]
const ORIGIN_OF: Readonly<Record<MemorySource, MemoryOrigin>> = { files: "document", conversations: "conversation", direct: "direct" }

export function statusOf(params: URLSearchParams): MemoryStatusParam | undefined {
  const value = params.get("status")
  return MEMORY_STATUSES.find((status) => status === value)
}

/**
 * The view of the address. To review is always the list (bulk decisions are made there), and so is Forgotten (its own
 * table); else `view=`. Without one it is the graph, and the list where the page is too `narrow` for a graph with
 * its names.
 */
export function viewOf(params: URLSearchParams, narrow = false): MemoryViewName {
  const status = statusOf(params)
  if (status === "candidate" || status === "forgotten") return "list"
  const value = params.get("view")
  return MEMORY_VIEWS.find((view) => view === value) ?? (narrow ? "list" : "graph")
}

export function sourceOf(params: URLSearchParams): MemorySource | undefined {
  const value = params.get("source")
  return MEMORY_SOURCES.find((source) => source === value)
}

/** Whether a memory belongs to a status of the page: the API's `status` and the memory's life together. */
export function inStatus(memory: Memory, status: MemoryStatusParam | undefined, now = Date.now()): boolean {
  const life: LifeState = lifeStateOf(memory, now)
  switch (status) {
    // What holds now. A memory to review is not in effect yet: it is listed under To review alone.
    case undefined: return life === "in_effect"
    case "candidate": return life === "candidate"
    case "confirmed": return memory.status === "confirmed" && life !== "replaced" && life !== "forgotten"
    case "replaced": return life === "replaced" || life === "superseded"
    case "rejected": return life === "rejected"
    case "dormant": return life === "dormant"
    case "forgotten": return life === "forgotten"
  }
}

/** The lists of the board a status is read from: `Load more` reads the first of them that has more. */
export function listsOf(status: MemoryStatusParam | undefined): readonly MemoryList[] {
  if (status === "replaced") return ["superseded", "memories"]
  if (status === "rejected") return ["rejected"]
  return ["memories"]
}

/**
 * How many memories a status holds, as the page bar may write it (`stateTally`): exact once its lists are read to
 * their end, a lower bound while one has more, `undefined` (a dash) while one is on its way or could not be read.
 * `rows` are the loaded memories of that status. Forgotten memories are in no list of the board: their view counts
 * them itself.
 */
export function statusTally(status: MemoryStatusParam | undefined, rows: readonly Memory[], lists: ListsRead): Tally | undefined {
  if (status === "forgotten") return undefined
  const needed = listsOf(status)
  if (needed.some((list) => lists.pending.includes(list) || lists.failed.includes(list))) return undefined
  // Replaced and closed together: which of the two a closed memory is can still change, their sum cannot.
  if (status === "replaced" || status === "confirmed") return tallyOf(rows.length, !needed.some((list) => lists.more[list] !== undefined))
  return stateTally(status ?? "in_effect", rows.length, lists)
}

/** `+ Source` is offered only where the deployment says where a memory came from. */
export function hasOrigin(memories: readonly Pick<Memory, "origin">[]): boolean {
  return memories.some((memory) => memory.origin !== undefined)
}

export function fromSource(memory: Pick<Memory, "origin">, source: MemorySource | undefined): boolean {
  return source === undefined || memory.origin === ORIGIN_OF[source]
}

export type RowFilter = {
  /** `any`: every state the lists hold (the timeline without a status), which leaves out only the forgotten. */
  readonly status: MemoryStatusParam | "any" | undefined
  /** The text of the filter field, applied here (the server did not apply it). */
  readonly q?: string | undefined
  readonly kind?: string | undefined
  readonly source?: MemorySource | undefined
}

/** The rows a filter leaves of the loaded memories, newest change first. */
export function rowsOf(memories: readonly Memory[], filter: RowFilter, now = Date.now()): readonly Memory[] {
  const needle = (filter.q ?? "").trim().toLowerCase()
  return memories
    .filter((memory) => (filter.status === "any" ? lifeStateOf(memory, now) !== "forgotten" : inStatus(memory, filter.status, now))
      && (filter.kind === undefined || memory.kind === filter.kind)
      && fromSource(memory, filter.source)
      && (needle === "" || memory.text.toLowerCase().includes(needle)))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

/** The row the focus moves to after a decision on `id`: the next one, else the one before. */
export function nextAfter(ids: readonly string[], id: string): string | undefined {
  const at = ids.indexOf(id)
  if (at < 0) return undefined
  return ids[at + 1] ?? ids[at - 1]
}

/** The file a memory came from first, by its loaded path; `undefined` when it cites none that is loaded. */
export function firstSource(memory: Memory, paths: ReadonlyMap<string, string>): { readonly id: string; readonly path: string } | undefined {
  const ids = [...new Set([...(memory.entry_id === undefined ? [] : [memory.entry_id]), ...(memory.sources ?? []).map((source) => source.entry_id)])]
  for (const id of ids) {
    const path = paths.get(id)
    if (path !== undefined) return { id, path }
  }
  return undefined
}
