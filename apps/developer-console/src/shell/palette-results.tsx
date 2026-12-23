/**
 * The palette's sections that need a read: Files, Memory and Knowledge for a typed text, the one row of a pasted id,
 * and Continue for an empty field. Loaded when the palette opens, so the first screen does not carry the reads. Also the
 * verbs of one result row (`→`), which come from the action registry like everywhere else.
 */
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react"

import { ApiError, type Api, type Session } from "../api.ts"
import { useI18n, useStrings } from "../i18n.ts"
import { KNOWLEDGE_MAP_FEATURE, knowledgeApi, type FactItem } from "../knowledge-api.ts"
import type { Entry, Memory } from "../space-data.ts"
import { useSpaces } from "../space-store.ts"
import { tallyText, tallyOf } from "../tally.ts"
import { ageText, formatTimestamp } from "../time.ts"
import { reasonOfError } from "../x/errors.ts"
import { readOpen, recordHref } from "../x/open.ts"
import { fileName, shownPath } from "../x/paths.ts"
import { useVerbs, type VerbScope, type VerbSet } from "../x/registry.ts"
import { StateMark } from "../x/StateMark.tsx"
import type { IconName } from "../x/types.ts"
import { useCaps } from "../x/use-caps.ts"
import { Marked, optionId, PaletteGroup, PaletteRow, shortName, type NavRow, type RecordTarget, type ResultsProps } from "./CommandPalette.tsx"
import { queryOf, recordName, rowCap, searchable, type RecordSection } from "./palette.ts"
import { createSearch, FACT_SPACES_MAX, searchBusy, sourceOf, unlistedFacts, type Found, type Section } from "./palette-search.ts"
import { PALETTE_STRINGS } from "./palette.strings.ts"
import { dropRecent, useStored, type RecentEntry } from "./store.ts"

const NO_RECENT: readonly RecentEntry[] = []
/** Continue lists this many records. */
const RECENT_ROWS = 5

/** The folder a file is in, as every list writes it (`support/`); empty at the root. */
const folderOf = (path: string): string => shownPath(path.slice(0, path.lastIndexOf("/") + 1))
const isTable = (entry: Entry): boolean => /csv|spreadsheet|excel/u.test(entry.file?.media_type ?? "")

/** The names of records under Continue, by `<kind>:<id>`: read once per record for as long as the console is open. */
const names = new Map<string, string>()

/** The read that gives a recent record its name; `undefined` for a kind whose name no single read carries. */
function nameRead(api: Pick<Api, "entry" | "memory">, entry: RecentEntry): Promise<string> | undefined {
  if (entry.kind === "file") return api.entry(entry.id).then(recordName)
  // A table is `<entry id>:<sheet index>`; a fact is its memory.
  if (entry.kind === "table") return api.entry(entry.id.slice(0, entry.id.lastIndexOf(":") < 0 ? undefined : entry.id.lastIndexOf(":"))).then(recordName)
  if (entry.kind === "memory" || entry.kind === "fact") return api.memory(entry.id).then((memory) => memory.text)
  return undefined
}

export function PaletteResults({ api, space, features, query: text, all, listId, activeId, onReport, onPick, go }: ResultsProps) {
  const { t, language } = useI18n()
  const s = useStrings(PALETTE_STRINGS)
  const spaces = useSpaces(api)
  const hasFacts = features?.has(KNOWLEDGE_MAP_FEATURE) === true
  const search = useMemo(() => createSearch({
    api, facts: hasFacts ? (spaceId, q) => knowledgeApi(api).facts(spaceId, { q }) : undefined,
  }), [api, hasFacts])
  useEffect(() => () => { search.stop() }, [search])
  const state = useSyncExternalStore(search.watch, search.state, search.state)
  const spaceIds = useMemo(() => (spaces.spaces ?? []).map((each) => each.id), [spaces.spaces])
  const spaceId = space?.id
  useEffect(() => {
    search.ask(text, all ? { all: true, spaceIds } : { all: false, spaceId })
  }, [search, text, all, spaceId, spaceIds])

  const query = queryOf(text)
  const [recent] = useStored<readonly RecentEntry[]>("recent", NO_RECENT)
  const [, setNamed] = useState(0)
  const recents = useMemo(() => {
    if (query !== "") return []
    // The record that is open now is not one to continue with.
    const open = readOpen(new URLSearchParams(location.search))
    return recent.filter((entry) => typeof entry?.id === "string" && entry.id !== "new" && entry.id !== "" && !(entry.kind === open?.kind && entry.id === open.id)).slice(0, RECENT_ROWS)
  }, [recent, query])
  useEffect(() => {
    let live = true
    for (const entry of recents) {
      const key = `${entry.kind}:${entry.id}`
      if (names.has(key)) continue
      const read = nameRead(api, entry)
      if (read === undefined) continue
      read.then((name) => {
        names.set(key, name)
        if (live) setNamed((n) => n + 1)
      }, (error: unknown) => {
        // A record that is gone leaves Recent; any other failure leaves the row with its id.
        if (error instanceof ApiError && error.status === 404) dropRecent(entry)
      })
    }
    return () => { live = false }
  }, [api, recents])

  const cap = rowCap(hasFacts ? 3 : 2)
  const spaceName = (id: string | undefined): string | undefined => (all ? spaces.spaces?.find((each) => each.id === id)?.name : undefined)
  const files = state.files.items.slice(0, cap)
  const memories = state.memory.items.slice(0, cap)
  const unlisted = unlistedFacts(state.knowledge.items, memories)
  const facts = unlisted.slice(0, cap)
  const count = (shown: number, section: Section<unknown>, found: number): string => tallyText(tallyOf(shown, !(section.more || found > shown)), language)

  const fileTarget = (entry: Entry): RecordTarget => ({ kind: "file", item: entry, spaceId: entry.space_id, name: recordName(entry) })
  const memoryTarget = (found: Found<Memory>): RecordTarget => ({ kind: "memory", item: found.item, spaceId: found.spaceId, name: shortName(found.item.text) })
  const factTarget = (found: Found<FactItem>): RecordTarget => ({ kind: "fact", item: found.item, spaceId: found.spaceId, name: shortName(found.item.text) })
  const open = (target: RecordTarget) => () => {
    // A fact opens by its memory id (`open=fact:<memory id>`).
    go(recordHref({ kind: target.kind, id: target.kind === "fact" ? target.item.memory_id : target.item.id }, target.spaceId))
  }

  const id = state.id
  const rows = useMemo<readonly NavRow[]>(() => {
    const retry = (section: RecordSection, part: Section<unknown>): NavRow[] => (part.status === "failed" ? [{ id: `retry:${section}`, run: () => { search.retry(section) } }] : [])
    if (query === "") return recents.map((entry) => ({ id: `recent:${entry.kind}:${entry.id}`, run: () => { go(recordHref({ kind: entry.kind, id: entry.id }, entry.space)) } }))
    if (id !== undefined) {
      if (id.status === "file") { const target = fileTarget(id.entry); return [{ id: `file:${id.entry.id}`, run: open(target), record: target }] }
      if (id.status === "memory") { const target = memoryTarget({ item: id.memory, spaceId: id.memory.space_id }); return [{ id: `memory:${id.memory.id}`, run: open(target), record: target }] }
      if (id.status === "failed") return [{ id: "retry:id", run: () => { search.retry("id") } }]
      return id.status === "none" ? [{ id: "id:none", disabled: true, run: () => undefined }] : []
    }
    return [
      ...files.map((found) => { const target = fileTarget(found.item); return { id: `file:${found.item.id}`, run: open(target), record: target } }),
      ...retry("files", state.files),
      ...memories.map((found) => { const target = memoryTarget(found); return { id: `memory:${found.item.id}`, run: open(target), record: target } }),
      ...retry("memory", state.memory),
      ...facts.map((found) => { const target = factTarget(found); return { id: `fact:${found.item.memory_id}`, run: open(target), record: target } }),
      ...retry("knowledge", state.knowledge),
      ...(state.knowledge.status === "ask" ? [{ id: "facts:all", run: () => { search.askFacts() } }] : []),
    ]
  // The rows follow the search state, the recent list and the cap; the helpers above read nothing else.
  }, [state, recents, query, cap, all, search, go])

  const busy = searchBusy(state)
  const answered = (section: Section<unknown>): boolean => section.status === "ready" || section.status === "off"
  const none = searchable(query) && id === undefined && rows.length === 0 && answered(state.files) && answered(state.memory) && answered(state.knowledge)
    && [state.files, state.memory, state.knowledge].some((section) => section.status === "ready")
  useEffect(() => { onReport({ rows, busy, none, flush: search.flush }) }, [onReport, rows, busy, none, search])
  // When the sections go (the palette leaves the first view) nothing of them is left to run.
  useEffect(() => () => { onReport({ rows: [], busy: false, none: false, flush: () => undefined }) }, [onReport])

  const rowProps = (rowId: string, run: () => void) => ({ id: optionId(listId, rowId), active: rowId === activeId, onRun: run, onPick: () => { onPick(rowId) } })
  const wait = <div className="x-pal-row x-pal-wait" aria-hidden="true"><i className="x-icon" /><span className="x-pal-bar" /></div>
  const space_ = (found: { readonly spaceId: string | undefined }) => { const name = spaceName(found.spaceId); return name === undefined ? null : <span className="x-pal-space">{name}</span> }
  const review = <StateMark state="review" />

  const fileRow = (entry: Entry, rowId = `file:${entry.id}`) => {
    const target = fileTarget(entry)
    const folder = entry.file === null ? "" : folderOf(entry.file.path)
    const summary = entry.summary ?? ""
    const when = entry.file?.modified_at ?? entry.updated_at
    const icon: IconName = isTable(entry) ? "table" : "file"
    return (
      <PaletteRow
        key={rowId} {...rowProps(rowId, open(target))} icon={icon}
        extra={<>{space_({ spaceId: entry.space_id })}<time dateTime={when} title={formatTimestamp(when, language)}>{ageText(when, language)}</time></>}
      >
        <Marked text={target.name} query={query} />
        {(folder !== "" || summary !== "") && <span className="x-pal-meta"> <Marked text={folder} query={query} />{folder !== "" && summary !== "" ? ` · ${summary}` : summary}</span>}
      </PaletteRow>
    )
  }
  const memoryRow = (found: Found<Memory>, rowId = `memory:${found.item.id}`) => {
    const source = sourceOf(found.item)
    const path = source === undefined ? undefined : state.paths.get(source) ?? state.files.items.find((file) => file.item.id === source)?.item.file?.path
    return (
      <PaletteRow
        key={rowId} {...rowProps(rowId, open(memoryTarget(found)))} icon="memory"
        extra={<>{space_(found)}{found.item.status === "candidate" ? review : path !== undefined && <span title={shownPath(path)}>{fileName(path)}</span>}</>}
      >
        <Marked text={found.item.text} query={query} />
      </PaletteRow>
    )
  }
  const failed = (section: RecordSection, part: Section<unknown>) => part.status === "failed" && (
    <PaletteRow key={`retry:${section}`} {...rowProps(`retry:${section}`, () => { search.retry(section) })} icon="alert" extra={<span className="x-pal-do">{t("common.retry")}</span>}>
      {s(`pal.failed.${section}`)}<span className="x-pal-meta"> {reasonOfError(part.error, t, language)}</span>
    </PaletteRow>
  )
  const group = (section: RecordSection, label: string, part: Section<unknown>, shown: number, found: number, children: ReactNode) => {
    const waiting = part.status === "waiting"
    if (part.status === "off" || (part.status === "ready" && shown === 0)) return null
    return (
      <PaletteGroup id={optionId(listId, section)} label={label} busy={waiting} count={part.status === "failed" || part.status === "ask" || (waiting && shown === 0) ? undefined : count(shown, part, found)}>
        {children}
        {waiting && shown === 0 && wait}
        {failed(section, part)}
      </PaletteGroup>
    )
  }

  if (query === "") {
    if (recents.length === 0) return null
    return (
      <PaletteGroup id={optionId(listId, "recent")} label={s("pal.recent")}>
        {recents.map((entry) => {
          const rowId = `recent:${entry.kind}:${entry.id}`
          const name = entry.kind === "space" ? spaces.spaces?.find((each) => each.id === entry.id)?.name : names.get(`${entry.kind}:${entry.id}`)
          return (
            <PaletteRow
              key={rowId} {...rowProps(rowId, () => { go(recordHref({ kind: entry.kind, id: entry.id }, entry.space)) })} icon={entry.kind}
              extra={<time dateTime={entry.time} title={formatTimestamp(entry.time, language)}>{ageText(entry.time, language)}</time>}
            >
              {name ?? <span className="x-pal-id">{entry.id}</span>}
              <span className="x-pal-meta"> {t(`x.kind.${entry.kind}`)}</span>
            </PaletteRow>
          )
        })}
      </PaletteGroup>
    )
  }

  // A request id or a key: the palette's own Go to section has the page.
  if (id?.status === "page") return null
  if (id !== undefined) {
    return (
      <PaletteGroup id={optionId(listId, "id")} label={s("pal.results")} busy={id.status === "waiting"}>
        {id.status === "waiting" && wait}
        {id.status === "file" && fileRow(id.entry)}
        {id.status === "memory" && memoryRow({ item: id.memory, spaceId: id.memory.space_id })}
        {id.status === "failed" && (
          <PaletteRow {...rowProps("retry:id", () => { search.retry("id") })} icon="alert" extra={<span className="x-pal-do">{t("common.retry")}</span>}>
            {s("pal.id.failed", { id: id.pasted.id })}<span className="x-pal-meta"> {reasonOfError(id.error, t, language)}</span>
          </PaletteRow>
        )}
        {id.status === "none" && <PaletteRow {...rowProps("id:none", () => undefined)} icon="alert" reason={s("pal.id.none", { id: id.pasted.id })}>{null}</PaletteRow>}
      </PaletteGroup>
    )
  }

  return (
    <>
      {group("files", t("nav.files"), state.files, files.length, state.files.items.length, files.map((found) => fileRow(found.item)))}
      {group("memory", t("nav.memory"), state.memory, memories.length, state.memory.items.length, memories.map((found) => memoryRow(found)))}
      {group("knowledge", t("nav.knowledge"), state.knowledge, facts.length, unlisted.length, <>
        {facts.map((found) => {
          const rowId = `fact:${found.item.memory_id}`
          return (
            <PaletteRow key={rowId} {...rowProps(rowId, open(factTarget(found)))} icon="fact" extra={<>{space_(found)}{found.item.status === "candidate" && review}</>}>
              <Marked text={found.item.text} query={query} />
            </PaletteRow>
          )
        })}
        {state.knowledge.status === "ask" && (
          <PaletteRow {...rowProps("facts:all", () => { search.askFacts() })} icon="search">
            {s("pal.factsAll", { n: Math.min(spaceIds.length, FACT_SPACES_MAX) })}<span className="x-pal-meta"> {s("pal.factsAllMeta")}</span>
          </PaletteRow>
        )}
      </>)}
    </>
  )
}

/** The verbs of one result row, read from the registry for the record's own Space, and told to the palette. */
export function RecordVerbs({ api, session, record, onSet }: {
  readonly api: Api
  readonly session: Session
  readonly record: RecordTarget
  readonly onSet: (set: VerbSet<{ readonly id: string }> | undefined) => void
}) {
  const spaces = useSpaces(api)
  const space = spaces.spaces?.find((each) => each.id === record.spaceId)
  const caps = useCaps(api, session, space)
  const scope = useMemo<VerbScope>(() => ({ api, spaceId: record.spaceId, caps }), [api, record.spaceId, caps])
  const items = useMemo<readonly { readonly id: string }[]>(() => [record.item], [record.item])
  const set = useVerbs(record.kind, items, scope)
  useEffect(() => { onSet(set) }, [onSet, set])
  return null
}
