/**
 * The reads of the Knowledge wall. Every group is read on its own, a page of 50 at a time, and only when asked for:
 * when it comes on screen (`see`), or by `Load more` (`next`). One page of facts is one list read. A change of the
 * filters starts over; answers for the query left behind are dropped. After a decision the groups that hold the fact
 * are read again (`again`) under what is drawn, so the wall never blinks.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import type { Api } from "../../api.ts"
import type { KnowledgeApi, KnowledgeMap, KnowledgeTopic } from "../../knowledge-api.ts"
import {
  cardsOfEntity, cardsOfMemories, filterCards, groupSpecs, hasRest, readKey,
  type Card, type FactCard, type GroupSpec, type SourceFile, type WallQuery,
} from "./wall-model.ts"

export type GroupData = {
  readonly state: "idle" | "loading" | "ready" | "failed"
  readonly cards: readonly Card[]
  /** The pages read so far: reading the group again reads as many. */
  readonly pages: number
  /** The cursor of the next page; absent once the group is read to its end. */
  readonly next?: string | undefined
  /** A further page is being read, or the group is read again. */
  readonly busy: boolean
  /** Why the first page (`failed`) or a further page (`ready`) could not be read. */
  readonly error?: unknown
  /** What the read named the group (an entity's name). */
  readonly title?: string | undefined
}

const IDLE: GroupData = { state: "idle", cards: [], pages: 0, busy: false }
const NO_FILES: readonly SourceFile[] = []

export type WallGroup = { readonly spec: GroupSpec; readonly data: GroupData; readonly cards: readonly Card[]; readonly complete: boolean }

export type Wall = {
  readonly groups: readonly WallGroup[]
  /** The group is on screen: its first page is read, once. */
  readonly see: (id: string) => void
  readonly more: (id: string) => void
  readonly retry: (id: string) => void
  /** Reads again the groups that hold these records; every group read so far without `ids`. */
  readonly again: (ids?: readonly string[]) => void
  /** The files grouped by (Group: Source file): still reading, failed, or whether more files can be listed. */
  readonly files: { readonly state: "off" | "loading" | "ready" | "failed"; readonly error?: unknown; readonly more: boolean; readonly retry: () => void }
  /** What `Load more` reads: a group's next page, then more files. `undefined` at the end. */
  readonly next: (() => void) | undefined
  /** Why the last `Load more` read nothing; gone with the next try. */
  readonly nextError?: unknown
  readonly busy: boolean
}

type Page = { readonly cards: readonly Card[]; readonly next?: string | undefined; readonly title?: string | undefined }

export function useWall(p: {
  readonly api: Pick<Api, "findEntries">
  readonly client: KnowledgeApi
  readonly spaceId: string | undefined
  readonly query: WallQuery
  readonly topics: readonly KnowledgeTopic[]
  readonly map: KnowledgeMap | undefined
  /** False until the page knows that facts can be read here: nothing is asked for. */
  readonly on: boolean
}): Wall {
  const { api, client, spaceId, query, topics, map, on } = p
  const key = `${spaceId ?? ""}|${readKey(query)}`
  const [store, setStore] = useState<{ readonly key: string; readonly data: ReadonlyMap<string, GroupData> }>({ key, data: new Map() })
  const live = useRef(key)
  live.current = key
  const data = useMemo(() => (store.key === key ? store.data : new Map<string, GroupData>()), [store, key])
  const put = useCallback((forKey: string, id: string, change: (now: GroupData) => GroupData) => {
    if (live.current !== forKey) return
    setStore((now) => {
      const base = now.key === forKey ? now.data : new Map<string, GroupData>()
      return { key: forKey, data: new Map(base).set(id, change(base.get(id) ?? IDLE)) }
    })
  }, [])

  // ---- the files to group by ----
  const bySource = on && spaceId !== undefined && query.group === "source" && query.entity === undefined && query.view !== "map"
  const [files, setFiles] = useState<{ readonly for: string; readonly state: "loading" | "ready" | "failed"; readonly items: readonly SourceFile[]; readonly next?: string | undefined; readonly error?: unknown }>({ for: "", state: "loading", items: [] })
  const filesFor = bySource ? spaceId : ""
  const readFiles = useCallback((cursor: string | undefined) => {
    if (spaceId === undefined) return
    setFiles((now) => ({ for: spaceId, state: "loading", items: cursor !== undefined && now.for === spaceId ? now.items : [], next: cursor }))
    api.findEntries(spaceId, {}, cursor).then((page) => {
      const found = page.data.flatMap((entry) => (entry.file === null ? [] : [{ id: entry.id, path: entry.file.path }]))
      setFiles((now) => (now.for !== spaceId ? now : { for: spaceId, state: "ready", items: cursor === undefined ? found : [...now.items, ...found], next: page.next_cursor }))
    }, (error: unknown) => {
      setFiles((now) => (now.for !== spaceId ? now : { ...now, state: "failed", error, next: cursor }))
    })
  }, [api, spaceId])
  useEffect(() => { if (filesFor !== "") readFiles(undefined) }, [filesFor, readFiles])
  const sourceFiles = bySource && files.for === spaceId ? files.items : NO_FILES

  // ---- the groups ----
  const mapTables = map?.tables
  // The map names every table already: they cost no read of their own.
  const tablesInMap = mapTables !== undefined && mapTables.items.length >= mapTables.count && query.q === "" ? mapTables.items : undefined
  const factCount = map?.facts.count
  const specs = useMemo(
    () => (on && spaceId !== undefined ? groupSpecs(query, topics, sourceFiles, (mapTables?.count ?? 0) > 0, hasRest(factCount, topics)) : []),
    [on, spaceId, query, topics, sourceFiles, mapTables?.count, factCount],
  )
  const readPage = useCallback(async (spec: GroupSpec, cursor: string | undefined): Promise<Page> => {
    if (spaceId === undefined) return { cards: [] }
    const filters = { ...(query.q === "" ? {} : { q: query.q }), ...(query.figures ? { figures: true } : {}), ...(query.kind === undefined ? {} : { kind: query.kind }), ...(cursor === undefined ? {} : { cursor }) }
    if (spec.kind === "topic") {
      const page = await client.facts(spaceId, { ...filters, topic: spec.topic.id })
      return { cards: page.data, next: page.next_cursor }
    }
    if (spec.kind === "flat") {
      const page = await client.facts(spaceId, { ...filters, sort: "recent" })
      return { cards: page.data, next: page.next_cursor }
    }
    if (spec.kind === "entity") {
      const detail = await client.entity(spec.entity, spaceId, cursor)
      return { cards: cardsOfEntity(detail.facts), next: detail.next_cursor, title: detail.name }
    }
    if (spec.kind === "source") {
      const page = await client.memoriesOf(spec.entryId, cursor)
      return { cards: cardsOfMemories(page.data, spec.entryId, spec.path), next: page.next_cursor }
    }
    const page = await client.tables(spaceId, { ...(query.q === "" ? {} : { q: query.q }), ...(cursor === undefined ? {} : { cursor }) })
    return { cards: page.data, next: page.next_cursor }
  }, [client, spaceId, query.q, query.figures, query.kind])

  const started = useRef({ key, ids: new Set<string>() })
  if (started.current.key !== key) started.current = { key, ids: new Set() }
  // The last read asked for per group: an answer that a later read overtook is dropped.
  const asked = useRef(new Map<string, number>())
  const ask = useCallback((id: string): (() => boolean) => {
    const mine = (asked.current.get(id) ?? 0) + 1
    asked.current.set(id, mine)
    return () => asked.current.get(id) === mine
  }, [])
  const load = useCallback((spec: GroupSpec, cursor: string | undefined) => {
    const forKey = key
    const latest = ask(spec.id)
    put(forKey, spec.id, (now) => (cursor === undefined ? { ...IDLE, state: "loading" } : { ...now, busy: true, error: undefined }))
    readPage(spec, cursor).then((page) => {
      if (latest()) put(forKey, spec.id, (now) => ({ state: "ready", cards: cursor === undefined ? page.cards : [...now.cards, ...page.cards], pages: now.pages + 1, next: page.next, busy: false, title: page.title ?? now.title }))
    }, (error: unknown) => {
      // A first page that failed is the group's error; a further page keeps what is drawn and can be asked for again.
      if (latest()) put(forKey, spec.id, (now) => (cursor === undefined ? { ...IDLE, state: "failed", error } : { ...now, busy: false, error }))
    })
  }, [key, put, readPage, ask])
  const reload = useCallback((spec: GroupSpec, pages: number) => {
    const forKey = key
    const latest = ask(spec.id)
    const read = async (): Promise<GroupData> => {
      const cards: Card[] = []
      let [next, title, done]: [string | undefined, string | undefined, number] = [undefined, undefined, 0]
      do {
        const page = await readPage(spec, next)
        cards.push(...page.cards)
        ;[next, title, done] = [page.next, page.title ?? title, done + 1]
      } while (next !== undefined && done < pages)
      return { state: "ready", cards, pages: done, next, busy: false, title }
    }
    put(forKey, spec.id, (now) => ({ ...now, busy: true }))
    // A failed reading again changes nothing on the screen: what is drawn was true a moment ago.
    read().then((found) => { if (latest()) put(forKey, spec.id, () => found) }, () => { if (latest()) put(forKey, spec.id, (now) => ({ ...now, busy: false })) })
  }, [key, put, readPage, ask])

  const byId = useMemo(() => new Map(specs.map((spec) => [spec.id, spec])), [specs])
  const see = useCallback((id: string) => {
    const spec = byId.get(id)
    if (spec === undefined || (spec.kind === "tables" && tablesInMap !== undefined) || started.current.ids.has(id)) return
    started.current.ids.add(id)
    load(spec, undefined)
  }, [byId, load, tablesInMap])
  const more = useCallback((id: string) => {
    const spec = byId.get(id)
    const now = data.get(id)
    if (spec === undefined || now === undefined || now.next === undefined || now.busy) return
    load(spec, now.next)
  }, [byId, data, load])
  const retry = useCallback((id: string) => {
    const spec = byId.get(id)
    if (spec !== undefined) load(spec, undefined)
  }, [byId, load])
  const again = useCallback((ids?: readonly string[]) => {
    for (const spec of specs) {
      const now = data.get(spec.id)
      if (now === undefined || spec.kind === "tables") continue
      if (now.state === "loading") load(spec, undefined)
      else if (now.state === "ready" && (ids === undefined || now.cards.some((card) => ids.includes(card.id)))) reload(spec, now.pages)
    }
  }, [specs, data, load, reload])
  // The first group is read at once: a wall is never drawn with nothing asked for.
  const first = specs[0]?.id
  useEffect(() => { if (first !== undefined) see(first) }, [first, see])

  const groups = useMemo(() => specs.map((spec): WallGroup => {
    if (spec.kind === "tables" && tablesInMap !== undefined) return { spec, data: { ...IDLE, state: "ready", cards: tablesInMap }, cards: tablesInMap, complete: true }
    const found = data.get(spec.id) ?? IDLE
    // A file's memories cannot be filtered by the read: the loaded ones are.
    const cards = spec.kind === "source" ? filterCards(found.cards as readonly FactCard[], query) : found.cards
    return { spec, data: found, cards, complete: found.state === "ready" && found.next === undefined }
  }), [specs, data, query, tablesInMap])

  // Cards are read as they come on screen, so `Load more` skips a group nobody scrolled to; rows are not watched.
  const waiting = groups.find((group) => (group.data.state === "idle" && query.view === "table") || (group.data.state === "ready" && group.data.next !== undefined))
  const filesFailed = bySource && files.for === spaceId && files.state === "failed"
  const moreFiles = bySource && files.for === spaceId && files.state === "ready" && files.next !== undefined
  const next = waiting !== undefined
    ? () => { if (waiting.data.state === "idle") see(waiting.spec.id); else more(waiting.spec.id) }
    : moreFiles || filesFailed ? () => { readFiles(files.next) } : undefined
  return {
    groups, see, more, retry, again, next,
    nextError: waiting === undefined ? (filesFailed ? files.error : undefined) : waiting.data.error,
    files: {
      state: !bySource ? "off" : files.for !== spaceId ? "loading" : files.state, error: files.error, more: moreFiles,
      retry: () => { readFiles(files.next) },
    },
    busy: groups.some((group) => group.data.state === "loading" || group.data.busy) || (bySource && files.state === "loading"),
  }
}
