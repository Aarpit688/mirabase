/**
 * Pure rules of the Knowledge page: what the address asks for, which groups the wall draws, what a card shows, and how
 * the arrow keys move through groups of cards. No requests, no React.
 */
import type { EntityFact, FactItem, KnowledgeMap, KnowledgeTopic, TableItem } from "../../knowledge-api.ts"
import { neutralKeyword } from "../../knowledge-model.ts"
import type { Settled } from "../../shell/held.ts"
import type { Memory } from "../../space-data.ts"
import type { Capabilities } from "../../x/types.ts"

export const GROUPS = ["topic", "source", "none"] as const
export type GroupBy = (typeof GROUPS)[number]
export const VIEWS = ["cards", "table", "map"] as const
export type WallView = (typeof VIEWS)[number]

/** What the address asks the wall for. Defaults are not written to the address. */
export type WallQuery = {
  readonly q: string
  readonly figures: boolean
  readonly kind: string | undefined
  readonly topic: string | undefined
  readonly entity: string | undefined
  readonly group: GroupBy
  readonly view: WallView
}

/** Grouped by topic where the deployment computes topics, else one list, newest first. */
export function defaultGroup(hasTopics: boolean): GroupBy {
  return hasTopics ? "topic" : "none"
}

/**
 * The query of an address. A group or a view the deployment cannot draw (topics off) falls back to the default; a
 * topic is read only where facts are grouped by topic.
 */
export function readQuery(params: URLSearchParams, hasTopics: boolean): WallQuery {
  const asked = GROUPS.find((group) => group === params.get("group"))
  const group = asked === undefined || (asked === "topic" && !hasTopics) ? defaultGroup(hasTopics) : asked
  const wanted = VIEWS.find((view) => view === params.get("view")) ?? "cards"
  const view = wanted === "map" && !hasTopics ? "cards" : wanted
  // The map lists the facts of the topic chosen on it: an entity is not read there.
  const entity = view === "map" ? "" : params.get("entity") ?? ""
  const topic = params.get("topic") ?? ""
  return {
    q: (params.get("q") ?? "").trim(), figures: params.get("figures") === "true", kind: params.get("kind") ?? undefined,
    entity: entity === "" ? undefined : entity,
    topic: topic === "" || entity !== "" || !hasTopics || (group !== "topic" && view !== "map") ? undefined : topic,
    group, view,
  }
}

/** The address parameters of a change of query: defaults are removed, not written. */
export function queryPatch(change: Partial<WallQuery>, hasTopics: boolean): Readonly<Record<string, string | undefined>> {
  const patch: Record<string, string | undefined> = {}
  if ("q" in change) patch["q"] = change.q === "" ? undefined : change.q
  if ("figures" in change) patch["figures"] = change.figures === true ? "true" : undefined
  if ("kind" in change) patch["kind"] = change.kind
  if ("topic" in change) patch["topic"] = change.topic
  if ("entity" in change) patch["entity"] = change.entity
  if ("group" in change) patch["group"] = change.group === defaultGroup(hasTopics) ? undefined : change.group
  if ("view" in change) patch["view"] = change.view === "cards" ? undefined : change.view
  return patch
}

/** Whether a filter that only the fact list knows is set: tables are then not drawn. */
export function factFilterOn(query: Pick<WallQuery, "figures" | "kind" | "entity" | "topic">): boolean {
  return query.figures || query.kind !== undefined || query.entity !== undefined || query.topic !== undefined
}

// ---- cards ----

/** A fact as a card draws it: the list item, and `replaced` where a newer value took over (a file's memories say so). */
export type FactCard = FactItem & { readonly replaced?: true }
export type Card = FactCard | TableItem

/** The memories of one file as fact cards. Rejected and closed ones are not knowledge; the file is the card's source. */
export function cardsOfMemories(memories: readonly Memory[], entryId: string, path: string | undefined): readonly FactCard[] {
  return memories.filter((memory) => memory.status === "candidate" || memory.status === "confirmed").map((memory) => ({
    id: `fact:${memory.id}`, type: "fact" as const, memory_id: memory.id, text: memory.text, kind: memory.kind,
    status: memory.status === "candidate" ? "candidate" as const : "confirmed" as const,
    sources: { files: 1, independent: 1 }, dates: {},
    files: [{ entry_id: entryId, ...(path === undefined ? {} : { path }) }],
    ...(memory.valid_to !== undefined || memory.replaced_by !== undefined ? { replaced: true as const } : {}),
  }))
}

/** The facts that name an entity, as fact cards. */
export function cardsOfEntity(facts: readonly EntityFact[]): readonly FactCard[] {
  return facts.map((fact) => ({
    id: `fact:${fact.memory_id}`, type: "fact" as const, memory_id: fact.memory_id, text: fact.text, kind: fact.kind, status: fact.status,
    sources: { files: 1, independent: 1 }, dates: {}, files: [fact.source],
    ...(fact.quote === undefined ? {} : { quote: fact.quote }),
  }))
}

/** What a card says of its state: only `To review` and `Replaced` are said; a fact in effect says nothing. */
export function cardState(card: Pick<FactCard, "status" | "replaced">): "review" | "replaced" | undefined {
  return card.replaced === true ? "replaced" : card.status === "candidate" ? "review" : undefined
}

/**
 * Whether this session can open the file behind a fact or a table: its contents can be read at all, and an item without
 * a path only where the deployment opens one. Else no link and no read that is refused.
 */
export function opensFile(caps: Pick<Capabilities, "fileReads" | "pathlessReads">, path: string | undefined): boolean {
  return caps.fileReads && (path !== undefined || caps.pathlessReads)
}

/**
 * The decision made here on a fact that was not read again yet: held, or on its way. A call that failed decided
 * nothing, and a fact read again as confirmed is simply in effect: both have their verbs back.
 */
export function decisionOf(fact: Pick<FactCard, "status" | "replaced">, settled: Settled | undefined): "confirm" | "reject" | undefined {
  if (settled === undefined || settled.state === "failed" || cardState(fact) !== "review") return undefined
  return settled.verb === "confirm" || settled.verb === "reject" ? settled.verb : undefined
}

const plain = (text: string): string => text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "")

/** The list's short quote, only when it says something the sentence does not. */
export function quoteShown(text: string, quote: string | undefined): string | undefined {
  if (quote === undefined) return undefined
  const [a, b] = [plain(text), plain(quote)]
  return b === "" || a === b || a.includes(b) ? undefined : quote.trim()
}

/** At most two source paths, and how many more files the fact has. `undefined` when the read gave no files. */
export function sourcesShown(card: Pick<FactItem, "files" | "sources">, max = 2): { readonly files: readonly { readonly entry_id: string; readonly path: string }[]; readonly more: number } | undefined {
  if (card.files === undefined || card.files.length === 0) return undefined
  const named = card.files.flatMap((file) => (file.path === undefined ? [] : [{ entry_id: file.entry_id, path: file.path }]))
  const files = named.slice(0, max)
  return files.length === 0 ? undefined : { files, more: Math.max(card.sources.files, card.files.length) - files.length }
}

/** A kind the interface has no word for, as the service names it, made readable: `open_question` reads `Open question`. */
export function kindFallback(kind: string): string {
  const words = kind.replaceAll("_", " ").trim()
  return words === "" ? kind : `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

/** The name of a table: its sheet, else its file's name without the extension. */
export function tableName(table: Pick<TableItem, "sheet" | "path" | "entry_id">): string {
  if (table.sheet !== undefined && table.sheet !== "") return table.sheet
  const file = table.path?.split("/").filter((part) => part !== "").at(-1)
  return file === undefined ? table.entry_id : file.replace(/\.[^.]+$/u, "")
}

/** The kinds a picker lists: those the interface has a word for, then any other one the facts in hand carry. */
export function kindsShown(known: readonly string[], facts: readonly Pick<FactItem, "kind">[], chosen: string | undefined): readonly string[] {
  return [...new Set([...known, ...facts.map((fact) => fact.kind), ...(chosen === undefined ? [] : [chosen])])]
}

/** A number in a sentence, with what belongs to it: a sign of currency before, a percent sign or a currency code after. */
const FIGURE = /(?:[$€£¥]\s?)?\d(?:[\d.,:/-]*\d)?(?:\s?%|\s[A-Z]{3}\b)?/gu

/** The sentence in parts, the figures marked: a card draws them bold. */
export function figureParts(text: string): readonly { readonly text: string; readonly figure: boolean }[] {
  const parts: { text: string; figure: boolean }[] = []
  let at = 0
  for (const match of text.matchAll(FIGURE)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index), figure: false })
    parts.push({ text: match[0], figure: true })
    at = match.index + match[0].length
  }
  if (at < text.length) parts.push({ text: text.slice(at), figure: false })
  return parts
}

/** Loaded cards as the address filters them, where the read itself cannot filter (a file's memories). */
export function filterCards<T extends FactCard>(cards: readonly T[], query: Pick<WallQuery, "q" | "figures" | "kind">): readonly T[] {
  const q = query.q.toLowerCase()
  return cards.filter((card) => (q === "" || card.text.toLowerCase().includes(q))
    && (!query.figures || /\d/u.test(card.text)) && (query.kind === undefined || card.kind === query.kind))
}

// ---- groups ----

/** A topic's name as the page writes it: a stand-in name of the service reads `Untitled topic`. */
export function topicTitle(topic: Pick<KnowledgeTopic, "label" | "label_source">, untitled: (keyword: string) => string): string {
  const keyword = neutralKeyword(topic)
  return keyword === undefined ? topic.label : untitled(keyword)
}

/** The topics the page lists: those with facts this person can read, as the map orders them. */
export function topicsOf(map: Pick<KnowledgeMap, "topics"> | undefined): readonly KnowledgeTopic[] {
  return (map?.topics?.items ?? []).filter((topic) => topic.facts === undefined || topic.facts > 0)
}

export type GroupSpec =
  | { readonly id: string; readonly kind: "topic"; readonly topic: KnowledgeTopic }
  | { readonly id: "facts"; readonly kind: "flat" }
  | { readonly id: string; readonly kind: "entity"; readonly entity: string }
  | { readonly id: string; readonly kind: "source"; readonly entryId: string; readonly path: string }
  | { readonly id: "tables"; readonly kind: "tables" }

/** A file to group by: an Entry with a path. */
export type SourceFile = { readonly id: string; readonly path: string }

/**
 * Whether the Space has facts that are in no topic: the map counts more facts than its topics hold. Unknown (a topic
 * without a fact count, from an engine that grouped files) is no.
 */
export function hasRest(facts: number | undefined, topics: readonly KnowledgeTopic[]): boolean {
  if (facts === undefined || topics.some((topic) => topic.facts === undefined)) return false
  return facts > topics.reduce((sum, topic) => sum + (topic.facts ?? 0), 0)
}

/** The facts of the whole list that no topic group holds, in the order read. */
export function restOf(all: readonly Card[], inTopics: readonly Card[]): readonly Card[] {
  const held = new Set(inTopics.map((card) => card.id))
  return all.filter((card) => !held.has(card.id))
}

/**
 * The groups of the wall, in the order drawn. An entity is its own list; a chosen topic is one group; grouped by topic
 * every topic is a group; by source file every loaded file; else one list. Tables come last, and only when no filter
 * of the fact list is set (they have no kind, topic or entity). `rest`: the Space has facts in no topic; grouped by
 * topic they are a last group of facts, before the tables.
 */
export function groupSpecs(query: WallQuery, topics: readonly KnowledgeTopic[], files: readonly SourceFile[], hasTables: boolean, rest = false): readonly GroupSpec[] {
  if (query.entity !== undefined) return [{ id: `entity:${query.entity}`, kind: "entity", entity: query.entity }]
  const tables: readonly GroupSpec[] = hasTables && !factFilterOn(query) ? [{ id: "tables", kind: "tables" }] : []
  if (query.view === "map") {
    const chosen = topics.find((topic) => topic.id === query.topic)
    return chosen === undefined ? [] : [{ id: `topic:${chosen.id}`, kind: "topic", topic: chosen }]
  }
  if (query.group === "source") return files.map((file) => ({ id: `source:${file.id}`, kind: "source" as const, entryId: file.id, path: file.path }))
  if (query.group === "topic") {
    const shown = query.topic === undefined ? topics : topics.filter((topic) => topic.id === query.topic)
    const others: readonly GroupSpec[] = rest && query.topic === undefined ? [{ id: "facts", kind: "flat" }] : []
    return [...shown.map((topic) => ({ id: `topic:${topic.id}`, kind: "topic" as const, topic })), ...others, ...(query.topic === undefined ? tables : [])]
  }
  return [{ id: "facts", kind: "flat" }, ...tables]
}

/** What decides the reads of a group: a change of it starts the wall over. */
export function readKey(query: WallQuery): string {
  return JSON.stringify([query.q, query.figures, query.kind ?? "", query.entity ?? "", query.group])
}

// ---- keys ----

/**
 * Where an arrow key moves the focus on a wall of card grids. `sizes` are the cards per group in the order drawn, each
 * group a grid of `columns`; `at` is the focused card's index over all groups. Left and right step by one card; up and
 * down keep the column, also into the next group (its last row going up), and stop at the wall's edge.
 */
export function moveCard(sizes: readonly number[], columns: number, at: number, key: "left" | "right" | "up" | "down"): number {
  const total = sizes.reduce((sum, size) => sum + size, 0)
  if (total === 0) return 0
  const now = Math.min(Math.max(0, at), total - 1)
  if (key === "left") return Math.max(0, now - 1)
  if (key === "right") return Math.min(total - 1, now + 1)
  const width = Math.max(1, columns)
  const starts: number[] = []
  let sum = 0
  for (const size of sizes) { starts.push(sum); sum += size }
  const filled = sizes.map((size, index) => ({ size, start: starts[index] ?? 0 })).filter((group) => group.size > 0)
  const mine = filled.findIndex((group) => now < group.start + group.size)
  const group = filled[mine]
  if (group === undefined) return now
  const inside = now - group.start
  const column = inside % width
  if (key === "down") {
    if (inside + width < group.size) return now + width
    // The last row is short: a card in a row above it steps onto that row's last card.
    if (Math.floor(inside / width) < Math.floor((group.size - 1) / width)) return group.start + group.size - 1
    const next = filled[mine + 1]
    return next === undefined ? now : next.start + Math.min(column, next.size - 1)
  }
  if (inside - width >= 0) return now - width
  const before = filled[mine - 1]
  if (before === undefined) return now
  const lastRow = Math.floor((before.size - 1) / width) * width
  return before.start + Math.min(lastRow + column, before.size - 1)
}
