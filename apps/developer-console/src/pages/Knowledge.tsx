/**
 * Knowledge (`/knowledge`): what the files of a Space say. A pipeline line (items, parsed, facts and tables), the
 * filter bar, the topics and tables at the left, and the wall of fact and table cards, grouped by topic, by source
 * file or not at all; the same facts as a table of rows, or (by address only, `view=map`) under the topic map. A card
 * opens its inspector beside all of it (`open=fact:<memory id>`, `open=table:<entry id>:<sheet>`).
 *
 * Every filter is in the address (`q`, `figures`, `kind`, `entity`, `topic`, `group`, `view`); defaults are not
 * written. Reads: one page of 50 facts is one list read, a group is read when it comes on screen, an opened fact is
 * one evidence read; once a decision was sent the groups that hold the fact and the map are read again. `App.tsx` mounts `Knowledge` with `PageProps`.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { edition } from "#edition"

import { managesTeam, type Api } from "../api.ts"
import { localeOf, useI18n, useStrings } from "../i18n.ts"
import { readItemCounts, type ItemTallies } from "../item-count.ts"
import { keptRead, keptWrite } from "../kept.ts"
import {
  COUNT_CAP, isKeyOnly, KNOWLEDGE_MAP_FEATURE, KNOWLEDGE_TOPICS_FEATURE, knowledgeApi,
  type KnowledgeApi, type KnowledgeMap,
} from "../knowledge-api.ts"
import { useKnowledgeMap } from "../knowledge-map.ts"
import { useEntities } from "../layers/KnowledgeEntities.tsx"
import { onSettled, useSettled } from "../shell/held.ts"
import { useKeys } from "../shell/keys.ts"
import { needCount, useNeeds } from "../shell/needs-store.ts"
import { askNewSpace } from "../shell/new-space.ts"
import { MEMORY_KINDS } from "../space-data.ts"
import { exactly, tallyOf, tallyText, type Tally } from "../tally.ts"
import { repoDocUrl, Skeleton, StateBlock, useErrorText } from "../ui.tsx"
import { ConfirmFoot } from "../x/ConfirmFoot.tsx"
import { FilterBar } from "../x/FilterBar.tsx"
import { FilterPicker } from "../x/FilterPicker.tsx"
import { List, type Column } from "../x/List.tsx"
import { hrefOf, onLinkClick, spaceHref, useAddress, useOpen } from "../x/open.ts"
import { PageBar } from "../x/PageBar.tsx"
import { RadioGroup } from "../x/RadioGroup.tsx"
import { offerVerbs, useVerbs, type VerbScope } from "../x/registry.ts"
import { SourceStamp } from "../x/SourceStamp.tsx"
import type { CountChip, PageProps, VerbChange } from "../x/types.ts"
import { useCaps } from "../x/use-caps.ts"
import { useVerbRun } from "../x/VerbButtons.tsx"
import { FactInspector } from "./knowledge/FactInspector.tsx"
import { FactState } from "./knowledge/FactState.tsx"
import { kindText } from "./knowledge/Sentence.tsx"
import { KNOWLEDGE_STRINGS } from "./knowledge/strings.ts"
import { TableInspector } from "./knowledge/TableInspector.tsx"
import { Topics, useTopicName } from "./knowledge/Topics.tsx"
import { Wall, type ShownGroup } from "./knowledge/Wall.tsx"
import { useWall, type WallGroup } from "./knowledge/wall-data.ts"
import {
  decisionOf, factFilterOn, GROUPS, kindsShown, queryPatch, readQuery, restOf, sourcesShown, tableName, topicsOf,
  type Card, type FactCard, type GroupBy, type WallQuery, type WallView,
} from "./knowledge/wall-model.ts"
import "./knowledge/knowledge.css"

// The parts of the page before this one: kept for tests outside this repository; remove with them.
export {
  AggregateBuilder, AttentionRow, EmptySpace, FactCard, FailedRow, KnowledgeBody, KnowledgeStrip, Overview, PipelineView,
  SessionOverview, TableRow, TopicFacts, TopicsView, WithScope,
} from "./knowledge/legacy.tsx"

export type KnowledgeProps = PageProps

const TopicMap = lazy(() => import("../knowledge-cloud.tsx").then((module) => ({ default: module.TopicMap })))

const POLL_MS = 5000

/** The items counted, with how many of the whole Space failed and are still being parsed. */
type Counted = ItemTallies & { readonly lost: number; readonly parsing: number }

/**
 * The Space's items, counted as the Files page counts them (`item-count.ts`), read again while files are still being
 * parsed and the tab is in view. The processing summary, one small read, says when the list is worth reading again.
 * Where the list is not read to its end the summary also says how many failed and are being parsed: a failure past the
 * part that was read must not go unsaid. A failed read keeps the counts in hand and is tried again.
 */
function useItems(api: Api, client: KnowledgeApi, spaceId: string | undefined, on: boolean): Counted | undefined {
  const [state, setState] = useState<{ readonly for: string; readonly value: Counted } | undefined>(undefined)
  useEffect(() => {
    if (!on || spaceId === undefined) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // Whether the counts can still change, or were not read yet.
    let open = true
    // The summary the list was last read for.
    let countedAt: string | undefined
    const hidden = () => document.visibilityState === "hidden"
    const plan = () => { clearTimeout(timer); if (live && open && !hidden()) timer = setTimeout(() => { void read() }, POLL_MS) }
    const read = async () => {
      clearTimeout(timer)
      try {
        const counts = await client.processing(spaceId).then((value) => value.counts, () => undefined)
        const at = counts === undefined ? countedAt ?? "" : JSON.stringify(counts)
        if (at !== countedAt) {
          const value = await readItemCounts(api, spaceId)
          if (!live) return
          countedAt = at
          const whole = value.items.exact ? undefined : counts
          setState({ for: spaceId, value: { ...value, lost: Math.max(value.failed.n, whole?.failed ?? 0), parsing: Math.max(value.processing.n, whole === undefined ? 0 : whole.queued + whole.processing) } })
        }
        if (counts !== undefined) open = counts.queued + counts.processing > 0
      } catch { /* Tried again. */ }
      plan()
    }
    const shown = () => { if (hidden()) clearTimeout(timer); else if (open) void read() }
    void read()
    document.addEventListener("visibilitychange", shown)
    return () => { live = false; clearTimeout(timer); document.removeEventListener("visibilitychange", shown) }
  }, [api, client, spaceId, on])
  return state !== undefined && state.for === spaceId ? state.value : undefined
}

/**
 * The Space's map, and `reread` for when a decision changed what it counts. `fresh`: this page read it; until then it
 * may be the copy of an earlier visit, which must not decide that a topic of the address is gone.
 */
function useSpaceMap(api: Api, client: KnowledgeApi, spaceId: string | undefined, features: ReadonlySet<string> | undefined) {
  const { map: first, pending } = useKnowledgeMap(api, spaceId, features)
  const [later, setLater] = useState<{ readonly for: string; readonly map: KnowledgeMap } | undefined>(undefined)
  const kept = useMemo(() => (spaceId === undefined ? undefined : keptRead<KnowledgeMap>(`map:${spaceId}`)), [spaceId])
  const reread = useCallback(() => {
    if (spaceId === undefined) return
    client.map(spaceId).then((map) => { keptWrite(`map:${spaceId}`, map); setLater({ for: spaceId, map }) }, () => undefined)
  }, [client, spaceId])
  const map = first !== undefined && later !== undefined && later.for === spaceId ? later.map : first
  return { map, pending, fresh: map !== undefined && map !== kept, reread }
}

function Arrow() {
  return (
    <span className="x-kn-pipe-arrow" aria-hidden="true">
      <i /><i /><i />
      <svg viewBox="0 0 7 7" width="10" height="10" shapeRendering="crispEdges"><path fill="currentColor" d="M2 1h1v1h-1zM3 2h1v1h-1zM4 3h1v1h-1zM3 4h1v1h-1zM2 5h1v1h-1z" /></svg>
    </span>
  )
}

/** `41 items > 40 parsed > 212 facts · 6 tables`; at the right what is still being parsed, and a link to each thing Files has to say. */
function Pipeline({ map, counted, spaceId }: { readonly map: KnowledgeMap | undefined; readonly counted: Counted | undefined; readonly spaceId: string | undefined }) {
  const { language } = useI18n()
  const s = useStrings(KNOWLEDGE_STRINGS)
  const locale = localeOf(language)
  // Unknown is a dash, never a zero.
  const number = (value: number | undefined, capped = false): string => (value === undefined ? "–" : `${value.toLocaleString(locale)}${capped && value >= COUNT_CAP ? "+" : ""}`)
  // One funnel: the items the Files page lists, and how many of them are parsed. Until they are counted, both are unknown.
  const items = counted?.items
  const parsed = counted === undefined ? undefined : { ...counted.items, n: counted.items.n - counted.failed.n - counted.processing.n }
  const tally = (value: Tally | undefined): string => (value === undefined ? "–" : tallyText(value, language))
  const facts = map?.facts.count
  const tables = map?.tables.count
  const parsing = counted?.parsing ?? 0
  const failed = counted?.lost ?? map?.attention.failed ?? 0
  const duplicates = map?.attention.duplicate_groups ?? 0
  // Each count opens the files it counts. Only a failure is red: two copies of a file are no error.
  const said = [
    ...(failed > 0 ? [{ state: "failed", tone: "bad", text: s("kn.failed", { n: failed }) }] : []),
    ...(duplicates > 0 ? [{ state: "duplicate", tone: undefined, text: s("kn.duplicates", { n: duplicates }) }] : []),
  ]
  return (
    <div className="x-kn-pipe" role="group" aria-label={s("kn.pipeline")}>
      <span className="x-kn-pipe-step"><b>{tally(items)}</b><span>{s("kn.items", { n: items?.n ?? 2 })}</span></span>
      <Arrow />
      <span className="x-kn-pipe-step"><b>{tally(parsed)}</b><span>{s("kn.parsed")}</span></span>
      <Arrow />
      <span className="x-kn-pipe-step">
        <b>{number(facts, map?.capped?.includes("facts.count") === true)}</b><span>{s("kn.facts", { n: facts ?? 2 })}</span>
        <span aria-hidden="true">·</span>
        <b>{number(tables)}</b><span>{s("kn.tables", { n: tables ?? 2 })}</span>
      </span>
      <span className="x-spacer" />
      <span className="x-kn-pipe-right" role="status">
        {parsing > 0 && <span className="x-kn-pipe-note"><i className="x-kn-dot" data-tone="info" aria-hidden="true" />{s("kn.parsing", { n: parsing })}</span>}
        {spaceId !== undefined && said.map((item) => (
          <a key={item.state} className="x-kn-pipe-note x-link" href={`${spaceHref("/files", spaceId)}&state=${item.state}`} onClick={onLinkClick}>
            <i className="x-kn-dot" data-tone={item.tone} aria-hidden="true" />{item.text}
          </a>
        ))}
      </span>
    </div>
  )
}

/** The wall while nothing is known yet: the column and three cards hold the place. */
function PendingBody() {
  return (
    <div className="x-kn" aria-busy="true" data-testid="knowledge-pending">
      <div className="x-kn-side">{[70, 52, 64, 44].map((width) => <span key={width} className="x-kn-side-pending"><Skeleton height={10} width={`${String(width)}%`} /></span>)}</div>
      <div className="x-kn-wall">
        <div className="x-kn-grid">
          {[62, 80, 48].map((width) => <div key={width} className="x-kn-card x-kn-card-pending"><Skeleton height={10} width={36} /><Skeleton height={12} width={`${String(width)}%`} /><Skeleton height={10} width="40%" /></div>)}
        </div>
      </div>
    </div>
  )
}

const isFact = (card: Card): card is FactCard => card.type === "fact"

export function Knowledge({ api, session, space, spaces, features }: KnowledgeProps) {
  const { t, language } = useI18n()
  const s = useStrings(KNOWLEDGE_STRINGS)
  const errorText = useErrorText()
  const { params, set } = useAddress()
  const { ref, step } = useOpen()
  const client = useMemo(() => knowledgeApi(api), [api])
  const spaceId = space?.id
  const on = features?.has(KNOWLEDGE_MAP_FEATURE) === true
  const { map, pending, fresh, reread } = useSpaceMap(api, client, spaceId, features)
  const counted = useItems(api, client, spaceId, on)
  // Topics are drawn where the deployment computes them and the map could be read.
  const hasTopics = features?.has(KNOWLEDGE_TOPICS_FEATURE) === true && (pending || map?.topics !== undefined)
  const query = useMemo(() => readQuery(params, hasTopics), [params, hasTopics])
  const topics = useMemo(() => topicsOf(map), [map])
  const topicName = useTopicName()
  const wall = useWall({ api, client, spaceId, query, topics, map, on: on && !pending })
  const entities = useEntities(client, spaceId, on)
  const entityList = entities.state === "ready" ? entities.page.data : []
  const needs = useNeeds(api)
  const review = needs === undefined || spaceId === undefined ? undefined : needCount(needs, spaceId).review
  const settled = useSettled()

  const change = useCallback((next: Partial<WallQuery>, opt?: { readonly replace?: boolean }) => { set(queryPatch(next, hasTopics), opt) }, [set, hasTopics])
  const filtered = query.q !== "" || factFilterOn(query)
  // A topic of the address that is gone (computed anew, or its last fact rejected) would leave an empty wall.
  const topicGone = fresh && query.topic !== undefined && !topics.some((topic) => topic.id === query.topic)
  useEffect(() => { if (topicGone) set({ topic: undefined }, { replace: true }) }, [topicGone, set])
  const clear = () => { set({ q: undefined, figures: undefined, kind: undefined, entity: undefined, topic: undefined }) }

  // ---- what the wall draws ----
  const shownGroups = useMemo((): readonly ShownGroup[] => {
    const narrowed = query.q !== "" || query.figures || query.kind !== undefined
    const countOf = (group: WallGroup): Tally | undefined => (group.data.state === "ready" ? tallyOf(group.cards.length, group.complete) : undefined)
    const topicGroups = wall.groups.filter((group) => group.spec.kind === "topic")
    const underTopics = topicGroups.length > 0 && query.view !== "map" && query.topic === undefined
    const topicsRead = topicGroups.every((group) => group.complete)
    const inTopics = topicGroups.flatMap((group) => group.cards)
    return wall.groups
      // A group read to its end with nothing in it says nothing; the page says so once when every group is empty.
      .filter((group) => !(group.complete && group.cards.length === 0 && !(group.spec.kind === "source" && !narrowed && (map?.tables.items ?? []).some((table) => table.entry_id === group.spec.id.slice("source:".length)))))
      .map((group): ShownGroup => {
        const base = { id: group.spec.id, cards: group.cards, data: group.data }
        const { spec } = group
        if (spec.kind === "topic") return { ...base, title: topicName(spec.topic), count: !narrowed && spec.topic.facts !== undefined ? exactly(spec.topic.facts) : countOf(group) }
        if (spec.kind === "source") {
          // The tables of the file come last in its group, once its facts are read; a filter of facts leaves them out.
          const own = group.complete && !narrowed ? (map?.tables.items ?? []).filter((table) => table.entry_id === spec.entryId) : []
          return { ...base, cards: [...group.cards, ...own], file: { id: spec.entryId, path: spec.path }, count: group.complete ? exactly(group.cards.length) : undefined, hideSource: true }
        }
        if (spec.kind === "tables") return { ...base, title: s("kn.tablesHead"), count: query.q === "" && map !== undefined ? exactly(map.tables.count) : countOf(group) }
        if (spec.kind === "flat" && underTopics) {
          // The facts no topic holds: the whole list without those of the topics, known once every topic is read to its end.
          if (group.data.state !== "ready") return { ...base, title: s("kn.groupOther") }
          if (!topicsRead) return { ...base, title: s("kn.groupOther"), cards: [], data: { ...group.data, state: "loading" } }
          return { ...base, title: s("kn.groupOther"), cards: restOf(group.cards, inTopics), count: group.complete ? exactly(restOf(group.cards, inTopics).length) : undefined }
        }
        if (spec.kind === "entity") return { ...base, title: group.data.title ?? entityList.find((entity) => entity.id === spec.entity)?.name ?? "", count: countOf(group) }
        return base
      })
      // Every fact of the list is in a topic after all: the group is not drawn.
      .filter((group) => !(group.id === "facts" && underTopics && topicsRead && group.data.state === "ready" && group.data.next === undefined && group.cards.length === 0))
  }, [wall.groups, query, topicName, s, map, entityList])
  const cards = useMemo(() => shownGroups.flatMap((group) => group.cards), [shownGroups])
  const facts = useMemo(() => cards.filter(isFact), [cards])
  const hrefOfCard = useCallback((card: Card) => hrefOf("/knowledge", card.type === "fact" ? { kind: "fact", id: card.memory_id } : { kind: "table", id: card.id.slice("table:".length) }, params), [params])
  const openId = ref?.kind === "fact" ? `fact:${ref.id}` : ref?.kind === "table" ? `table:${ref.id}` : undefined

  // The rows of the Table view are not watched as they come on screen: its lists are read at once. The files of
  // Group: Source file are read one at a time by Load more.
  const { groups: wallGroups, see } = wall
  useEffect(() => {
    if (query.view !== "table") return
    for (const group of wallGroups) if (group.data.state === "idle" && group.spec.kind !== "source") see(group.spec.id)
  }, [query.view, wallGroups, see])

  // The facts in no topic are told apart by the topics' own lists: once that group is on screen, every topic is read to its end.
  const { more: moreOf } = wall
  useEffect(() => {
    const rest = wallGroups.find((group) => group.spec.kind === "flat")
    const ofTopics = wallGroups.filter((group) => group.spec.kind === "topic")
    if (rest === undefined || rest.data.state === "idle" || ofTopics.length === 0) return
    for (const group of ofTopics) {
      if (group.data.state === "idle") see(group.spec.id)
      else if (group.data.state === "ready" && !group.complete && !group.data.busy) moreOf(group.spec.id)
    }
  }, [wallGroups, see, moreOf])

  // ---- verbs: the keys of the focused card, and what the palette is offered ----
  const caps = useCaps(api, session, space)
  const { again } = wall
  const reading = useRef({ again, reread })
  reading.current = { again, reread }
  // Decisions made here, in the inspector or by the palette: once they were sent the wall and the map are read again.
  useEffect(() => onSettled((calls) => {
    // A decision made on the Memory page a moment ago names the memory, not the fact.
    reading.current.again(calls.flatMap((call) => call.ids.map((id) => (id.startsWith("fact:") ? id : `fact:${id}`))))
    reading.current.reread()
  }), [])
  const done = useCallback((change: VerbChange) => {
    // Forgotten, or taken back: nothing was held, so it is read again at once.
    if (change.removed === undefined && change.reload !== true) return
    reading.current.again(change.reload === true ? undefined : change.removed)
    reading.current.reread()
  }, [])
  const scope = useMemo<VerbScope>(() => ({ api, spaceId, caps, done }), [api, spaceId, caps, done])
  const [focusId, setFocusId] = useState<string | undefined>(undefined)
  const onFocus = useCallback((card: Card | undefined) => { setFocusId(card?.id) }, [])
  const focus = facts.find((card) => card.id === focusId)
  const undecided = focus !== undefined && decisionOf(focus, settled.get(focus.id)) === undefined
  const focusVerbs = useVerbs("fact", useMemo(() => (focus === undefined || !undecided ? [] : [focus]), [focus, undecided]), scope)
  // An open record offers its own verbs (`offers` of its inspector).
  useEffect(() => {
    if (ref !== undefined) return
    offerVerbs(focusVerbs.items.length === 0 ? undefined : focusVerbs)
    return () => { offerVerbs(undefined) }
  }, [ref, focusVerbs])
  const run = useVerbRun(focusVerbs)
  // The question is about the card it was asked on: moving to another one takes it back.
  const { cancel } = run
  const takeBack = useRef(cancel)
  takeBack.current = cancel
  useEffect(() => { takeBack.current() }, [focusId])
  // The key belongs to the card that has the focus, also where that card has no such verb: never to the open record.
  const press = (id: string) => () => {
    const verb = focusVerbs.menu.find((item) => item.id === id)
    if (verb !== undefined) run.start(verb)
  }
  useKeys("list", { y: press("confirm"), n: press("reject"), e: press("correct"), Delete: press("forget") })

  // Previous and Next of the inspector go through the cards as drawn, and on from where the open one was once it left.
  const openAt = useRef<{ readonly id: string; readonly index: number } | undefined>(undefined)
  const onStep = useMemo(() => {
    if (openId === undefined) return undefined
    const at = cards.findIndex((card) => card.id === openId)
    if (at >= 0) openAt.current = { id: openId, index: at }
    const was = openAt.current?.id === openId ? openAt.current.index : undefined
    if (was === undefined) return undefined
    return (dir: -1 | 1) => {
      const next = cards[dir === -1 ? was - 1 : at >= 0 ? was + 1 : was]
      if (next !== undefined) step(next.type === "fact" ? { kind: "fact", id: next.memory_id } : { kind: "table", id: next.id.slice("table:".length) })
    }
  }, [cards, openId, step])

  // ---- the bars ----
  const bar = <PageBar title={s("kn.title")} />
  const page = (body: ReactNode) => <div className="x-page x-kn-page">{bar}{body}</div>
  if (spaces === "reading" || (space !== undefined && features === undefined)) {
    return page(<div className="x-split"><div className="x-split-main"><Pipeline map={undefined} counted={undefined} spaceId={undefined} /><div className="x-filterbar" /><PendingBody /></div></div>)
  }
  if (space === undefined) {
    return page(<div className="x-kn-state"><StateBlock title={t("quickstart.noSpace")} action={managesTeam(session) ? <button type="button" className="x-button" onClick={askNewSpace}>{t("spaces.new")}</button> : undefined} /></div>)
  }
  if (!on) {
    return page(<div className="x-kn-state"><StateBlock tone="limited" title={s("kn.off")}>{edition.name === "local" ? <>{s("kn.offLocal")} <a href={repoDocUrl("configuration.md#optional-layers")} target="_blank" rel="noreferrer">{t("kn.off.local.link")}</a></> : undefined}</StateBlock></div>)
  }

  const entityName = query.entity === undefined ? undefined : entityList.find((entity) => entity.id === query.entity)?.name ?? wall.groups[0]?.data.title ?? query.entity
  const entityOptions = [
    ...entityList.map((entity) => ({ id: entity.id, label: entity.name, count: exactly(entity.fact_count) })),
    ...(query.entity === undefined || entityName === undefined || entityList.some((entity) => entity.id === query.entity) ? [] : [{ id: query.entity, label: entityName }]),
  ]
  const groups: readonly GroupBy[] = hasTopics ? GROUPS : GROUPS.filter((group) => group !== "topic")
  const views: readonly WallView[] = ["cards", "table"]
  const chips: CountChip[] = [{ id: "review", label: t("x.status.toReview"), count: review, tone: "info", href: `${spaceHref("/memory", space.id)}&status=candidate` }]
  const narrowed = query.q !== "" || query.figures || query.kind !== undefined
  const allRead = wall.groups.every((group) => group.data.state === "ready" && group.data.next === undefined) && wall.files.state !== "loading" && !wall.files.more
  // The question stands above the wall, away from its card: it says which fact it is about.
  const filters = run.asking !== undefined
    ? (
      <div className="x-selectionbar">
        <ConfirmFoot
          text={focus === undefined ? run.asking.text : { ...run.asking.text, body: [`“${focus.text}”`, run.asking.text.body].filter((part) => part !== undefined).join(" ") }} danger={run.asking.verb.danger === true} onConfirm={run.confirm} onCancel={run.cancel}
          returnTo={() => document.querySelector<HTMLElement>('[data-keys~="list"] [data-row][tabindex="0"]')}
        />
      </div>
    )
    : (
      <FilterBar
        field={{
          value: params.get("q") ?? "", onChange: (q) => { change({ q }, { replace: true }) }, label: s("kn.filter"),
          note: query.group === "source" && query.view !== "map" && query.entity === undefined && narrowed ? t("x.inLoadedRows") : undefined,
          found: wall.busy ? undefined : `${tallyText(tallyOf(facts.length, allRead), language)} ${s("kn.facts", { n: facts.length })}`,
        }}
        left={(
          <>
            <button type="button" className="x-chip" aria-pressed={query.figures} disabled={query.entity !== undefined} onClick={() => { change({ figures: !query.figures }) }}>{s("kn.figures")}</button>
            <FilterPicker
              label={s("kn.kind")} values={{ kind: query.kind }} disabled={query.entity !== undefined}
              groups={[{ id: "kind", options: kindsShown(MEMORY_KINDS, facts, query.kind).map((kind) => ({ id: kind, label: kindText(kind, language) })) }]}
              onPick={(_group, kind) => { change({ kind }) }}
            />
            {(entities.state === "loading" || entityOptions.length > 0) && (
              <FilterPicker
                label={s("kn.entity")} values={{ entity: query.entity }} disabled={entities.state === "loading"}
                groups={[{ id: "entity", options: entityOptions }]} onPick={(_group, entity) => { change({ entity, topic: undefined }) }}
              />
            )}
          </>
        )}
        chips={chips}
        right={(
          <>
            <FilterPicker
              label={s("kn.group")} required named align="end" disabled={query.view === "map" || query.entity !== undefined}
              values={{ group: query.view === "map" ? "topic" : query.entity !== undefined ? "none" : query.group }}
              groups={[{ id: "group", options: groups.map((group) => ({ id: group, label: s(`kn.group.${group}`) })) }]}
              onPick={(_group, picked) => {
                const group = groups.find((item) => item === picked)
                if (group !== undefined) change(group === "topic" ? { group } : { group, topic: undefined })
              }}
            />
            <RadioGroup
              label={s("kn.view")} value={query.view} onChange={(view) => { change({ view }) }}
              options={views.map((view) => ({ id: view, name: s(`kn.view.${view === "table" ? "table" : "cards"}`), label: <><i className="x-kn-view" data-view={view} aria-hidden="true" /><span>{s(`kn.view.${view === "table" ? "table" : "cards"}`)}</span></> }))}
            />
          </>
        )}
      />
    )

  // ---- the body ----
  const first = wall.groups[0]
  const waitingFiles = wall.files.state === "loading" && wall.groups.length === 0
  let state: ReactNode
  if (pending || waitingFiles) {
    state = undefined
  } else if (wall.files.state === "failed" && wall.groups.length === 0) {
    state = <StateBlock tone="error" title={s("kn.failedRead")} action={<button type="button" className="x-button" onClick={wall.files.retry}>{t("common.retry")}</button>}>{errorText(wall.files.error)}</StateBlock>
  } else if (first !== undefined && first.data.state === "failed" && isKeyOnly(first.data.error)) {
    state = <StateBlock tone="limited" title={s("kn.session")} />
  } else if (wall.groups.length === 1 && first !== undefined && first.data.state === "failed") {
    state = <StateBlock tone="error" title={s("kn.failedRead")} action={<button type="button" className="x-button" onClick={() => { wall.retry(first.spec.id) }}>{t("common.retry")}</button>}>{errorText(first.data.error)}</StateBlock>
  } else if (query.view === "map" && query.topic === undefined) {
    state = null
  } else if (shownGroups.length === 0 && allRead) {
    state = filtered
      ? <StateBlock title={s("kn.noMatch")} action={<button type="button" className="x-button" onClick={clear}>{t("common.clearFilters")}</button>} />
      : <StateBlock title={s("kn.empty")} action={<a className="x-button" href={spaceHref("/files", space.id)} onClick={onLinkClick}>{s("kn.openFiles")}</a>} />
  } else {
    state = null
  }
  const loading = state === undefined
  const blocked = state !== undefined && state !== null

  const side = (
    <Topics
      topics={hasTopics && query.entity === undefined ? topics : undefined} topic={query.topic} pending={pending}
      hrefOfTopic={(id) => patchedHref(params, queryPatch(query.view === "map" ? { topic: id } : { topic: id, group: "topic" }, hasTopics))}
      tables={map?.tables.items ?? []} tableTotal={map?.tables.count ?? 0} hrefOfTable={hrefOfCard} openId={openId}
    />
  )
  // The list of all facts names no files (only a topic's and a file's lists do): the column is drawn where a row has one.
  const withSource = cards.some((card) => (card.type === "table" ? card.path !== undefined : sourcesShown(card, 1) !== undefined))
  const columns: Column<Card>[] = [
    { id: "kind", head: s("kn.col.kind"), width: "110px", hideBelow: 560, phone: "hide", cell: (card) => (card.type === "table" ? t("x.kind.table") : kindText(card.kind, language)) },
    ...(!withSource ? [] : [{
      id: "source", head: s("kn.col.source"), width: "minmax(140px, 1fr)", hideBelow: 700, phone: "line",
      cell: (card) => {
        if (card.type === "table") return card.path === undefined ? "" : <SourceStamp path={card.path} fileId={card.entry_id} />
        const shown = sourcesShown(card, 1)
        const file = shown?.files[0]
        return file === undefined ? "" : <><SourceStamp path={file.path} fileId={file.entry_id} />{shown !== undefined && shown.more > 0 && <span className="x-kn-count"> · {s("kn.more", { n: shown.more })}</span>}</>
      },
    } satisfies Column<Card>]),
    {
      id: "state", head: s("kn.col.state"), width: "132px", phone: "side",
      cell: (card) => (card.type === "table" ? "" : <FactState fact={card} settled={settled.get(card.id)} />),
    },
  ]
  const more = wall.next === undefined ? undefined : {
    loaded: facts.length, load: wall.next, busy: wall.busy, error: wall.nextError === undefined ? undefined : errorText(wall.nextError),
  }
  const body = loading
    ? <PendingBody />
    : blocked
      ? <div className="x-kn">{side}<div className="x-kn-state">{state}</div></div>
      : query.view === "table"
        ? (
          <div className="x-kn" data-view="table">
            {side}
            <List
              rows={cards} idOf={(card) => card.id} nameOf={(card) => (card.type === "table" ? tableName(card) : card.text)} hrefOf={hrefOfCard}
              columns={columns} openId={openId} label={s("kn.title")} nameHead={s("kn.col.fact")} more={more}
              onFocusRow={onFocus} markOf={(card) => (card.type === "fact" && decisionOf(card, settled.get(card.id)) === "reject" ? "settled" : undefined)}
              state={cards.length === 0 ? { kind: "loading" } : { kind: "ready" }}
            />
          </div>
        )
        : (
          <>
            <div className="x-kn">
              {side}
              <div className="x-kn-main">
                {query.view === "map" && (
                  <Suspense fallback={<div className="x-kn-map-pending" aria-busy="true" />}>
                    <TopicMap topics={topics} selected={query.topic} onSelect={(id) => { change({ topic: id }) }} />
                  </Suspense>
                )}
                {query.view === "map" && query.topic === undefined
                  ? <p className="x-kn-group-note">{s("kn.mapPick")}</p>
                  : <Wall groups={shownGroups} hrefOf={hrefOfCard} openId={openId} settled={settled} label={s("kn.title")} see={wall.see} retry={wall.retry} onFocusCard={onFocus} empty={s("kn.groupEmpty")} />}
              </div>
            </div>
            {/* The map without a topic has no card to move to. */}
            {!(query.view === "map" && query.topic === undefined) && <div className="x-list-foot x-kn-foot">
              {more !== undefined && (
                <>
                  <span data-testid="loaded">{t("x.loadedSome", { n: facts.length.toLocaleString(localeOf(language)) })}</span>
                  <button type="button" className="x-link" aria-disabled={wall.busy ? true : undefined} onClick={() => { if (!wall.busy) more.load() }}>{t("common.more")}</button>
                  {more.error !== undefined && <span className="x-list-error" role="alert">{more.error}</span>}
                </>
              )}
              <span className="x-hints" aria-hidden="true">
                <span className="x-hint">{["↑", "↓", "←", "→"].map((key) => <kbd key={key} className="x-kbd">{key}</kbd>)} {t("x.hint.move")}</span>
                <span className="x-hint"><kbd className="x-kbd">↵</kbd> {t("x.hint.open")}</span>
              </span>
            </div>}
          </>
        )
  const inspector = ref?.kind === "fact"
    ? <FactInspector api={api} session={session} space={space} spaces={spaces} features={features} id={ref.id} tab={ref.tab} onStep={onStep} onChanged={done} offers />
    : ref?.kind === "table"
      ? <TableInspector api={api} session={session} space={space} spaces={spaces} features={features} id={ref.id} tab={ref.tab} onStep={onStep} offers />
      : undefined
  return (
    <div className="x-page x-kn-page">
      {bar}
      <div className="x-split">
        <div className="x-split-main">
          <Pipeline map={map} counted={counted} spaceId={spaceId} />
          {filters}
          {body}
        </div>
        {inspector}
      </div>
    </div>
  )
}

/** The page's address with a change of its parameters applied. */
function patchedHref(params: URLSearchParams, patch: Readonly<Record<string, string | undefined>>): string {
  const next = new URLSearchParams(params)
  for (const [name, value] of Object.entries(patch)) {
    if (value === undefined || value === "") next.delete(name)
    else next.set(name, value)
  }
  const text = next.toString()
  return text === "" ? "/knowledge" : `/knowledge?${text}`
}
