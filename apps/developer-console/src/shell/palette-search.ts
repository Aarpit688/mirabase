/**
 * The palette's reads, without React. One search per query: Files and Memory after a 250 ms pause, Knowledge after
 * 600 ms (in All Spaces only when asked for), each on its own, so a slow section never holds another back. Every read
 * is a literal match (`q`); nothing here sends a retrieval, context or answer request. Loads with the first search
 * (`shell/palette-results.tsx`).
 */
import { ApiError, type Api } from "../api.ts"
import { isUnavailable, type FactItem, type ItemPage } from "../knowledge-api.ts"
import type { Entry, Memory } from "../space-data.ts"
import { pastedId, queryOf, searchable, type PastedId, type RecordSection } from "./palette.ts"

/** Files and Memory are read this long after the last keystroke. */
export const FILES_DELAY_MS = 250
/** Knowledge is read this long after the last keystroke. */
export const FACTS_DELAY_MS = 600
/** In All Spaces the facts are one read per Space: at most this many Spaces, in the order of the list. */
export const FACT_SPACES_MAX = 5
/** Source files of memories are looked up for at most this many rows of a search. */
export const PATH_LOOKUPS_MAX = 5

/** A found record and the Space it is in (the Space of the search, or the one the record names in All Spaces). */
export type Found<T> = { readonly item: T; readonly spaceId: string | undefined }

/**
 * A section of results. `waiting`: the read is pending or under way; `items` then holds the rows of the last answer
 * that still contain the new text, so the section keeps its place. `ask`: the read waits for the person (facts in All
 * Spaces). `off`: nothing to search here (no Space, a query too short, a deployment without the read).
 */
export type Section<T> = {
  readonly status: "off" | "waiting" | "ask" | "ready" | "failed"
  readonly items: readonly Found<T>[]
  /** The search has more than `items`. */
  readonly more: boolean
  readonly error?: unknown
}

/** The record a pasted id names. `none`: no record has it; `failed`: it could not be read, which says nothing about it. */
export type IdResult =
  | { readonly status: "waiting"; readonly pasted: PastedId }
  | { readonly status: "none"; readonly pasted: PastedId }
  | { readonly status: "failed"; readonly pasted: PastedId; readonly error: unknown }
  | { readonly status: "file"; readonly pasted: PastedId; readonly entry: Entry }
  | { readonly status: "memory"; readonly pasted: PastedId; readonly memory: Memory }
  /** A request id or an API key: nothing is read; the palette offers the page it belongs on. */
  | { readonly status: "page"; readonly pasted: PastedId }

export type SearchState = {
  /** The text the sections answer (trimmed). */
  readonly query: string
  readonly files: Section<Entry>
  readonly memory: Section<Memory>
  readonly knowledge: Section<FactItem>
  readonly id: IdResult | undefined
  /** Paths of the source files of listed memories, by entry id, as far as they are known. */
  readonly paths: ReadonlyMap<string, string>
}

/** Where to search: one Space, or every Space the session can read (`spaceIds` lists them for the facts). */
export type SearchScope = { readonly all: false; readonly spaceId: string | undefined } | { readonly all: true; readonly spaceIds: readonly string[] }

export type SearchApi = Pick<Api, "findEntries" | "findMemories" | "entriesEverywhere" | "memoriesEverywhere" | "entry" | "memory">

export type SearchDeps = {
  readonly api: SearchApi
  /** The literal fact search of one Space; `undefined` where the deployment has no knowledge map. */
  readonly facts: ((spaceId: string, q: string) => Promise<ItemPage<FactItem>>) | undefined
  /** For tests: the clock. */
  readonly timers?: { readonly set: (run: () => void, ms: number) => unknown; readonly clear: (handle: unknown) => void }
}

const OFF: Section<never> = { status: "off", items: [], more: false }
const EMPTY: SearchState = { query: "", files: OFF, memory: OFF, knowledge: OFF, id: undefined, paths: new Map() }

const holds = (text: string | undefined, needle: string): boolean => text !== undefined && text.toLowerCase().includes(needle)

/** What each section matches on, as the API does: a file by title and path, a memory and a fact by their text. */
const MATCHES = {
  files: (entry: Entry, needle: string) => holds(entry.title, needle) || holds(entry.file?.path, needle),
  memory: (memory: Memory, needle: string) => holds(memory.text, needle),
  knowledge: (fact: FactItem, needle: string) => holds(fact.text, needle),
} as const

/** The rows of the last answer that still contain the new text: true results, shown until the new answer replaces them. */
function kept<T>(before: Section<T>, match: (item: T, needle: string) => boolean, query: string): readonly Found<T>[] {
  const needle = query.toLowerCase()
  return before.items.filter((found) => match(found.item, needle))
}

/** The source file of a memory: its own entry, else the first of its sources. */
export function sourceOf(memory: Memory): string | undefined {
  return memory.entry_id ?? memory.sources?.[0]?.entry_id
}

/**
 * The facts to list under Knowledge: a fact is a memory, so one whose memory is already listed under Memory is left
 * out (a sentence is listed once).
 */
export function unlistedFacts(facts: readonly Found<FactItem>[], listed: readonly Found<Memory>[]): readonly Found<FactItem>[] {
  const ids = new Set(listed.map((found) => found.item.id))
  return facts.filter((found) => !ids.has(found.item.memory_id))
}

/** Whether Enter must wait: a section the first row could come from has not answered yet. */
export function searchBusy(state: SearchState): boolean {
  return state.files.status === "waiting" || state.memory.status === "waiting" || state.id?.status === "waiting"
}

export type PaletteSearch = {
  readonly state: () => SearchState
  readonly watch: (listener: () => void) => () => void
  /** A new text or scope: sections keep what still matches and read again after their pause. */
  readonly ask: (text: string, scope: SearchScope) => void
  /** Reads now what is still waiting for its pause (Enter). */
  readonly flush: () => void
  /** Reads a failed section, or a pasted id that could not be read, again. */
  readonly retry: (section: RecordSection | "id") => void
  /** Reads the facts of All Spaces: one read per Space, the first `FACT_SPACES_MAX`. */
  readonly askFacts: () => void
  /** Drops timers, late answers and what was found; a later `ask` starts again. */
  readonly stop: () => void
}

export function createSearch(deps: SearchDeps): PaletteSearch {
  const timers = deps.timers ?? { set: (run, ms) => setTimeout(run, ms), clear: (handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>) } }
  let state: SearchState = EMPTY
  let scope: SearchScope = { all: false, spaceId: undefined }
  // Every `ask` starts a new turn; an answer of an older turn is dropped.
  let turn = 0
  const pending = new Map<string, { readonly handle: unknown; readonly run: () => void }>()
  const listeners = new Set<() => void>()
  const lookedUp = new Set<string>()
  // The fact search answered that this session cannot use it: it is not asked again.
  let refused = false

  const set = (patch: Partial<SearchState>): void => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }
  const later = (name: string, ms: number, run: () => void): void => {
    const fire = () => { pending.delete(name); run() }
    pending.set(name, { handle: timers.set(fire, ms), run: fire })
  }
  const cancel = (): void => {
    for (const { handle } of pending.values()) timers.clear(handle)
    pending.clear()
  }

  const readFiles = (query: string, at: number): void => {
    const read = scope.all ? deps.api.entriesEverywhere({ q: query }) : scope.spaceId === undefined ? undefined : deps.api.findEntries(scope.spaceId, { q: query })
    if (read === undefined) { set({ files: OFF }); return }
    read.then((page) => {
      if (at !== turn) return
      set({ files: { status: "ready", items: page.data.map((item) => ({ item, spaceId: item.space_id })), more: page.next_cursor !== undefined } })
    }, (error: unknown) => { if (at === turn) set({ files: { status: "failed", items: [], more: false, error } }) })
  }

  /** The paths of the source files of the first memories, one read per file not yet known; a refused read leaves the row without one. */
  const readPaths = (memories: readonly Found<Memory>[], at: number): void => {
    const known = new Map(state.paths)
    for (const found of state.files.items) if (found.item.file !== null) known.set(found.item.id, found.item.file.path)
    const wanted = [...new Set(memories.slice(0, PATH_LOOKUPS_MAX).flatMap((found) => sourceOf(found.item) ?? []))].filter((id) => !known.has(id) && !lookedUp.has(id))
    if (known.size !== state.paths.size) set({ paths: known })
    for (const id of wanted) {
      lookedUp.add(id)
      deps.api.entry(id).then((entry) => {
        if (entry.file === null) return
        const next = new Map(state.paths).set(id, entry.file.path)
        if (at === turn) set({ paths: next })
        else state = { ...state, paths: next }
      }, () => undefined)
    }
  }

  const readMemory = (query: string, at: number): void => {
    // The memories in effect (candidates and confirmed): one request, with the API's own cursor.
    const read = scope.all ? deps.api.memoriesEverywhere({ q: query }) : scope.spaceId === undefined ? undefined : deps.api.findMemories(scope.spaceId, { q: query, status: "in_effect" })
    if (read === undefined) { set({ memory: OFF }); return }
    const spaceId = scope.all ? undefined : scope.spaceId
    read.then((page) => {
      if (at !== turn) return
      const items = page.data.map((item) => ({ item, spaceId: item.space_id ?? spaceId }))
      set({ memory: { status: "ready", items, more: page.next_cursor !== undefined } })
      readPaths(items, at)
    }, (error: unknown) => { if (at === turn) set({ memory: { status: "failed", items: [], more: false, error } }) })
  }

  const readFacts = (query: string, at: number): void => {
    const facts = deps.facts
    const spaces = scope.all ? scope.spaceIds.slice(0, FACT_SPACES_MAX) : scope.spaceId === undefined ? [] : [scope.spaceId]
    if (facts === undefined || refused || spaces.length === 0) { set({ knowledge: OFF }); return }
    set({ knowledge: { status: "waiting", items: state.knowledge.items, more: false } })
    Promise.allSettled(spaces.map(async (spaceId) => ({ spaceId, page: await facts(spaceId, query) }))).then((answers) => {
      if (at !== turn) return
      const read = answers.flatMap((answer) => (answer.status === "fulfilled" ? [answer.value] : []))
      const failures = answers.flatMap((answer) => (answer.status === "rejected" ? [answer.reason as unknown] : []))
      // A session that may not list facts here, or a deployment without the route: the section is not drawn.
      if (read.length === 0 && failures.every(isUnavailable)) { refused = true; set({ knowledge: OFF }); return }
      if (read.length === 0) { set({ knowledge: { status: "failed", items: [], more: false, error: failures[0] } }); return }
      set({ knowledge: {
        status: "ready",
        items: read.flatMap(({ spaceId, page }) => page.data.map((item) => ({ item, spaceId }))),
        more: read.some(({ page }) => page.next_cursor !== undefined || page.truncated === true || page.capped === true),
      } })
    }, () => undefined)
  }

  const readId = (pasted: PastedId, at: number): void => {
    const failed = (error: unknown) => {
      if (at === turn) set({ id: error instanceof ApiError && error.status === 404 ? { status: "none", pasted } : { status: "failed", pasted, error } })
    }
    if (pasted.kind === "file") deps.api.entry(pasted.id).then((entry) => { if (at === turn) set({ id: { status: "file", pasted, entry } }) }, failed)
    else if (pasted.kind === "memory") deps.api.memory(pasted.id).then((memory) => { if (at === turn) set({ id: { status: "memory", pasted, memory } }) }, failed)
  }

  const sectionRead = { files: readFiles, memory: readMemory, knowledge: readFacts } as const

  return {
    state: () => state,
    watch: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    ask: (text, next) => {
      const query = queryOf(text)
      const sameScope = next.all === scope.all && (next.all ? true : next.spaceId === (scope as { spaceId?: string | undefined }).spaceId)
      if (query === state.query && sameScope) {
        scope = next
        // The list of Spaces arrived after the text: the facts of All Spaces can be asked for now.
        if (next.all && next.spaceIds.length > 0 && state.knowledge.status === "off" && deps.facts !== undefined && !refused && searchable(query) && pastedId(query) === undefined) {
          set({ knowledge: { status: "ask", items: [], more: false } })
        }
        return
      }
      scope = next
      turn += 1
      cancel()
      const at = turn
      const pasted = pastedId(query)
      if (pasted !== undefined) {
        const reads = pasted.kind === "file" || pasted.kind === "memory"
        set({ query, files: OFF, memory: OFF, knowledge: OFF, id: reads ? { status: "waiting", pasted } : { status: "page", pasted } })
        if (reads) later("id", FILES_DELAY_MS, () => { readId(pasted, at) })
        return
      }
      const somewhere = next.all || next.spaceId !== undefined
      if (!searchable(query) || !somewhere) { set({ query, files: OFF, memory: OFF, knowledge: OFF, id: undefined }); return }
      const before = sameScope ? state : EMPTY
      const facts: Section<FactItem> = deps.facts === undefined || (next.all && next.spaceIds.length === 0) ? OFF
        : next.all ? { status: "ask", items: [], more: false }
          : { status: "waiting", items: kept(before.knowledge, MATCHES.knowledge, query), more: false }
      set({
        query, id: undefined,
        files: { status: "waiting", items: kept(before.files, MATCHES.files, query), more: false },
        memory: { status: "waiting", items: kept(before.memory, MATCHES.memory, query), more: false },
        knowledge: facts,
      })
      later("files", FILES_DELAY_MS, () => { readFiles(query, at) })
      later("memory", FILES_DELAY_MS, () => { readMemory(query, at) })
      if (facts.status === "waiting") later("knowledge", FACTS_DELAY_MS, () => { readFacts(query, at) })
    },
    flush: () => {
      for (const { handle, run } of [...pending.values()]) { timers.clear(handle); run() }
    },
    retry: (section) => {
      if (section === "id") {
        const id = state.id
        if (id?.status !== "failed") return
        set({ id: { status: "waiting", pasted: id.pasted } })
        readId(id.pasted, turn)
        return
      }
      if (state[section].status !== "failed") return
      set({ [section]: { status: "waiting", items: [], more: false } })
      sectionRead[section](state.query, turn)
    },
    askFacts: () => {
      if (state.knowledge.status !== "ask") return
      readFacts(state.query, turn)
    },
    stop: () => {
      turn += 1
      cancel()
      // Nothing is being read any more, so nothing may say that it is: the next `ask` starts again (a component that is
      // mounted twice in development stops its search between the two).
      if (state !== EMPTY) set(EMPTY)
    },
  }
}
