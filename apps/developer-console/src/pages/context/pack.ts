/**
 * What a context response says, as rows and sums: the pieces sent to the agent in their order, where each one stands
 * in the text, how many tokens each kind took, and how two budgets differ. Pure functions; the page draws them.
 *
 * Exact in a response: `tokens_used`, `budget_tokens`, and `used` of each source. Tokens of one piece are not in it:
 * a piece's number is its source's exact total split by the length of the pieces, so the page writes it with `≈`.
 */
import type { ContextItem, ContextPack } from "../../knowledge-api.ts"
import { estimateTokens, kindOf, kindOfSource, type ItemKind } from "../../layers/context-layers.ts"

/** One line of memory at the head of the text (`memory_view`, `memory_for_task`). */
export type MemorySection = {
  readonly kind: string
  readonly text: string
  readonly valid_until?: string
  readonly source_ref?: { readonly memory_id?: string; readonly entry_id?: string; readonly version_id?: string; readonly space_id?: string }
}

export type SentItem = ContextItem & { readonly space_id?: string }

/** The response of `POST /v2/retrieval/context`, with the parts only this page reads. */
export type SentPack = Omit<ContextPack, "items" | "as_of" | "pending_processing"> & {
  readonly items: readonly SentItem[]
  readonly memory_view?: { readonly sections?: readonly MemorySection[] }
  readonly memory_for_task?: { readonly sections?: readonly MemorySection[] }
  readonly pending_processing?: { readonly entries?: number }
  readonly as_of?: { readonly time: string; readonly not_searchable?: { readonly count: number; readonly capped?: boolean } }
}

export type SentRow = {
  /** The mark the text and an answer cite it by: `m1`, `t1`, `c1`. */
  readonly id: string
  readonly kind: ItemKind
  readonly source: string
  /** What the piece says: a fact's statement, else its text. */
  readonly text: string
  readonly path?: string
  readonly title?: string
  readonly entryId?: string
  readonly versionId?: string
  readonly memoryId?: string
  readonly spaceId?: string
  /** `full`, or `pointer` (one sentence and where to read on) or `card` (a file's summary). */
  readonly detail: string
  readonly tokens: number
  readonly item?: SentItem
}

export type Span = readonly [start: number, end: number]

/** The two lines the server puts after the last item, when it sent pointers or file cards. */
const TAIL = /(?:\n\n(?:Lines marked →|Items marked ▤)[^\n]*)+\s*$/u

/**
 * Where each piece stands in the text: a memory line `- [m1] …` to the end of its entry in the list, an item from its
 * `[c1]` to the next piece. A piece whose mark is not found has no place.
 */
export function placesOf(text: string, ids: readonly string[]): ReadonlyMap<string, Span> {
  const starts: { readonly id: string; readonly at: number }[] = []
  let from = 0
  for (const id of ids) {
    const mark = id.startsWith("c") ? `\n[${id}] ` : `\n- [${id}] `
    const at = text.startsWith(mark.slice(1), from) ? from : text.indexOf(mark, from) + 1
    if (at === 0 && !text.startsWith(mark.slice(1))) continue
    starts.push({ id, at })
    from = at + mark.length - 1
  }
  const tail = TAIL.exec(text)?.index ?? text.length
  return new Map(starts.map(({ id, at }, index) => {
    const next = starts[index + 1]?.at ?? tail
    let end = next
    // A memory line ends where its block does: the next block's title is not part of it.
    if (!id.startsWith("c")) { const gap = text.indexOf("\n\n", at); if (gap >= 0 && gap < end) end = gap }
    while (end > at && /\s/u.test(text[end - 1] ?? "")) end -= 1
    return [id, [at, end] as const]
  }))
}

type Bare = Omit<SentRow, "tokens">

function sectionRow(section: MemorySection, id: string): Bare {
  const ref = section.source_ref
  return {
    id, kind: "memory", source: "memory", text: section.text, detail: "full",
    ...(ref?.memory_id === undefined ? {} : { memoryId: ref.memory_id }), ...(ref?.entry_id === undefined ? {} : { entryId: ref.entry_id }),
    ...(ref?.version_id === undefined ? {} : { versionId: ref.version_id }), ...(ref?.space_id === undefined ? {} : { spaceId: ref.space_id }),
  }
}

function itemRow(item: SentItem): Bare {
  const kind = kindOf(item)
  return {
    id: item.citation_id, kind, source: item.source, text: kind === "fact" && item.memory !== undefined ? item.memory.text : item.text, detail: item.detail,
    title: item.title, entryId: item.entry_id, versionId: item.version_id, item,
    ...(item.path === undefined ? {} : { path: item.path }), ...(item.space_id === undefined ? {} : { spaceId: item.space_id }),
  }
}

/** Every piece in the order the agent reads it: the standing memories, those for this question, then the items. */
export function rowsOf(pack: SentPack): readonly SentRow[] {
  const bare = [
    ...(pack.memory_view?.sections ?? []).map((section, index) => sectionRow(section, `m${String(index + 1)}`)),
    ...(pack.memory_for_task?.sections ?? []).map((section, index) => sectionRow(section, `t${String(index + 1)}`)),
    ...pack.items.map(itemRow),
  ]
  const text = pack.rendered?.text ?? ""
  const places = placesOf(text, bare.map((row) => row.id))
  const guesses = bare.map((row) => {
    const place = places.get(row.id)
    return estimateTokens(place === undefined ? row.item?.text ?? row.text : text.slice(...place))
  })
  const totals = new Map<string, number>()
  bare.forEach((row, index) => { totals.set(row.source, (totals.get(row.source) ?? 0) + (guesses[index] ?? 0)) })
  const shares = bare.map((row, index) => {
    const guess = guesses[index] ?? 0
    const used = pack.route.sources?.find((source) => source.source === row.source)?.used
    const total = totals.get(row.source) ?? 0
    return used === undefined || used === 0 || total === 0 ? guess : (used * guess) / total
  })
  const sum = shares.reduce((all, value) => all + value, 0)
  const scale = sum > pack.tokens_used && sum > 0 ? pack.tokens_used / sum : 1
  return bare.map((row, index) => ({ ...row, tokens: Math.max(1, Math.round((shares[index] ?? 0) * scale)) }))
}

export type Part = { readonly kind: ItemKind | "headings" | "unused"; readonly tokens: number; /** Not the server's own number. */ readonly estimated: boolean }

/** The order of the bar and its legend. */
const KINDS: readonly ItemKind[] = ["memory", "profile", "fact", "table", "file", "change", "skill"]

/**
 * How the budget was spent, by kind. A source that gave one kind of piece has the server's exact number; one that gave
 * several (files with passages and tables) is split, and those parts are `estimated`. What no piece took is headings
 * and citation marks; what is left of the budget is unused.
 */
export function compositionOf(pack: Pick<SentPack, "tokens_used" | "budget_tokens" | "route">, rows: readonly Pick<SentRow, "kind" | "source" | "tokens">[]): readonly Part[] {
  const sources = pack.route.sources
  const tokens = new Map<ItemKind, number>()
  const estimated = new Set<ItemKind>()
  const add = (kind: ItemKind, value: number, exact: boolean) => {
    tokens.set(kind, (tokens.get(kind) ?? 0) + value)
    if (!exact) estimated.add(kind)
  }
  const reported = new Set((sources ?? []).map((source) => source.source))
  for (const source of sources ?? []) {
    const mine = rows.filter((row) => row.source === source.source)
    const kinds = new Set(mine.map((row) => row.kind))
    if (kinds.size <= 1) { if (source.used > 0) add([...kinds][0] ?? kindOfSource(source.source), source.used, true); continue }
    for (const row of mine) add(row.kind, row.tokens, false)
  }
  for (const row of rows) if (!reported.has(row.source)) add(row.kind, row.tokens, false)
  const sum = [...tokens.values()].reduce((all, value) => all + value, 0)
  const over = sum > pack.tokens_used && sum > 0
  const scale = over ? pack.tokens_used / sum : 1
  const parts: Part[] = KINDS.flatMap((kind) => {
    const value = Math.round((tokens.get(kind) ?? 0) * scale)
    return value === 0 ? [] : [{ kind, tokens: value, estimated: over || estimated.has(kind) }]
  })
  const taken = parts.reduce((all, part) => all + part.tokens, 0)
  const headings = Math.max(0, pack.tokens_used - taken)
  const unused = Math.max(0, pack.budget_tokens - pack.tokens_used)
  return [
    ...parts,
    ...(headings === 0 ? [] : [{ kind: "headings" as const, tokens: headings, estimated: parts.some((part) => part.estimated) }]),
    ...(unused === 0 ? [] : [{ kind: "unused" as const, tokens: unused, estimated: false }]),
  ]
}

/** How many files (and pages) the rows come from. Memories are not files. */
export function filesOf(rows: readonly Pick<SentRow, "kind" | "entryId">[]): number {
  return new Set(rows.flatMap((row) => (row.kind === "memory" || row.kind === "profile" || row.entryId === undefined ? [] : [row.entryId]))).size
}

// ---- two budgets ----

const plain = (text: string): string => text.replace(/\s+/gu, " ").replace(/\s*(?:…|\.\.\.)$/u, "").trim()

const recordOf = (row: SentRow): string => (row.memoryId !== undefined ? `memory:${row.memoryId}` : `${row.kind}:${row.entryId ?? ""}:${row.versionId ?? ""}`)

/** The same piece in another run: the same record and version, and the same words or a part of them. */
export function findRow(row: SentRow, rows: readonly SentRow[], own: readonly SentRow[]): SentRow | undefined {
  const same = rows.filter((other) => recordOf(other) === recordOf(row))
  if (same.length === 0) return undefined
  const text = plain(row.text)
  const equal = same.find((other) => plain(other.text) === text)
  if (equal !== undefined) return equal
  const part = same.find((other) => { const words = plain(other.text); return words.includes(text) || text.includes(words) })
  if (part !== undefined) return part
  // One piece of the record on each side: the sentence of a pointer is not always a part of the passage.
  return same.length === 1 && own.filter((other) => recordOf(other) === recordOf(row)).length === 1 ? same[0] : undefined
}

export type Mark = "full" | "cut" | "out"

/**
 * How a piece went into one run. `cut`: one sentence or a summary stands for it, or the text is shorter than in the
 * largest run that has it. `largest` is that run's row.
 */
export function markOf(found: SentRow | undefined, largest: SentRow | undefined): Mark {
  if (found === undefined) return "out"
  if (found.detail !== "full") return "cut"
  return largest === undefined || plain(largest.text).length <= plain(found.text).length ? "full" : "cut"
}

/** The rows of `larger` that `main` does not have. */
export function missingFrom(main: readonly SentRow[], larger: readonly SentRow[]): readonly SentRow[] {
  return larger.filter((row) => findRow(row, main, larger) === undefined)
}
