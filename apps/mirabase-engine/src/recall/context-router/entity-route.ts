import type { AuthContext } from "../../access/auth/model.js"
import { countContextTokens } from "../../adapters/context-tokenizer.js"
import type { Db, Queryable } from "../../db/db-contract.js"
import { EngineError } from "../../engine-error.js"
import type { ContextEntityRouteConfig } from "../../developer-api/knowledge-ontology-config.js"
import { entityCard, type CardClaim, type CardGroup, type EntityCard } from "../../ontology/card.js"
import { lookupEntities, MAX_GROUPS_PER_NAME } from "../../ontology/entity-lookup.js"
import { dictionaryProbes, quotedNames } from "../../ontology/name-lookup.js"
import { withCardScope } from "../../ontology/identity-store.js"
import { entryScopeWithin, viewerWithin, type Viewer } from "../../ontology/viewer.js"
import { readEntryPaths } from "../../paths/resolve.js"
import type { RoutedItem } from "./assemble.js"
import { ENTITY_CARD, type EntityCardLine } from "./entity-card-item.js"
import { contextEntityMetrics } from "./metrics.js"
import { questionKind, wantedPredicates, type QuestionKind } from "./question-kind.js"

/**
 * The entity route of the Context Compiler (ontology design P0b, section 11). When the planner names
 * people, companies, contracts or departments, and the question asks for a relation, a current value, a list or a
 * history, the typed entities of those names that the caller can read are given as cards: one item per entity, before
 * the passages of the knowledge source, with the values the question asks for first.
 *
 * - Reads only through `ontology/card.ts`, with the caller's own read predicate (`viewerOf`) narrowed to the Spaces of
 *   this request: a card never holds a claim, a name or a count from an entry the caller cannot read.
 * - Current values only, unless the question asks for history: superseded and ended values stay out (`entityCard`
 *   without `includeHistory`). Unverified claims (not confirmed by the owner, design section 10) are served when the
 *   caller allows them and are marked `[unverified]` in the text and `verified: false` on the item.
 * - Names are found by `ontology/entity-lookup.ts`: stored names and aliases, identity keys, then stored names that
 *   contain the name; never by similarity. A name that reaches several entities gives all of them, each card marked
 *   `AMBIGUOUS_MARK` with what tells them apart first (`DISAMBIGUATING_PREDICATES`); more than `MAX_PER_NAME`, none.
 * - Bounded: at most `MAX_PER_NAME` entities per name and `MAX_ENTITIES` in all; every statement runs under the
 *   larger of `STATEMENT_TIMEOUT_MS` and the budget (so a statement abandoned at the deadline stops soon after); the whole route under the deadline of `MIRABASE_CONTEXT_ENTITY_BUDGET_MS`; at most
 *   `MIRABASE_CONTEXT_ENTITY_CONCURRENCY` routes run at once in this process, one more is skipped. Whatever goes wrong
 *   (deadline, busy, an error), the route adds nothing and the request goes on: routing never fails a request.
 * - The time it takes is a histogram (`contextEntityMetrics`), not a request phase: it is not in `Server-Timing`.
 *
 * Text from the planner (the names) is used only to look up names; it never goes into rules, metrics or logs.
 */

/** At most this many entities for one name (two people called 张伟 are two cards). */
export const MAX_PER_NAME = MAX_GROUPS_PER_NAME
/** At most this many entity cards in one request. */
export const MAX_ENTITIES = 8
/** The floor of every statement's timeout (the budget when larger); the JS deadline is the outer bound. */
export const STATEMENT_TIMEOUT_MS = 120
/** One card's text, so that one entity cannot take the whole share of the cards (`ENTITY_CARDS_MAX_TOKENS`). */
export const CARD_MAX_TOKENS = 400

/** Why the route added nothing: fixed words, for `rules_fired` (`entity:skipped:<reason>`) and the skip counter. */
export const ENTITY_SKIP_REASONS = [
  "as_of", "filter", "tier", "no_entities", "other", "busy", "deadline", "error", "no_cards",
] as const
export type EntitySkipReason = (typeof ENTITY_SKIP_REASONS)[number]

/**
 * One prepared card: the item, and the entry versions its head and lines come from (for the final check). The item
 * carries the typed entity only in process (`ENTITY_CARD`): no typed id leaves the process in P0b.
 */
export type EntityCardOption = {
  readonly item: RoutedItem
  readonly sources: readonly { readonly entry_id: string; readonly version_id: string }[]
}

export type EntityRouteOutcome = {
  readonly cards: readonly EntityCardOption[]
  /** Fixed words for `route.rules_fired`. */
  readonly rules: readonly string[]
}

export type EntityRouteInput = {
  readonly db: Pick<Db, "transaction">
  readonly auth: AuthContext
  readonly allowedSpaces: readonly string[]
  readonly task: string
  /**
   * Names the planner read from the task; empty without a plan. The route also reads candidate names from the task itself
   * (`taskNameSources`): quoted names, and every stored name or identity key the task contains, so it works with the
   * planner off.
   */
  readonly names: readonly string[]
  /** The planner's task kind, which settles a question the cue words leave open. */
  readonly plannedKind?: string
  readonly includeUnverified: boolean
  readonly config: ContextEntityRouteConfig
  readonly signal?: AbortSignal
  /** Test seam: runs between the reads and the rendering, inside the route's deadline. */
  readonly afterCards?: () => Promise<void>
}

let running = 0

/** Routes running now in this process (tests). */
export function entityRoutesRunning(): number {
  return running
}

/** The outcome when the route adds nothing, with the reason counted. */
export function skippedEntityRoute(reason: EntitySkipReason): EntityRouteOutcome {
  contextEntityMetrics().skips.inc({ reason })
  return { cards: [], rules: [`entity:skipped:${reason}`] }
}

const seconds = (since: number): number => (performance.now() - since) / 1000

/**
 * The entity cards for this request, or an outcome that adds nothing. Never throws: a request is never failed by the
 * entity route.
 */
/**
 * Where the route's candidate names come from, without a model: the planner's names when there is a plan, the names
 * the task quotes (“…”, 「…」, 《…》), and whether the task has anything at all to look up in the name and identity-key
 * index (a piece long enough to be a name, a contract number, an email, an employee id). The index lookup itself
 * (`lookupEntities` with `text`) decides which pieces are names; nothing here guesses.
 */
export function taskNameSources(task: string, plannerNames: readonly string[]): { readonly names: readonly string[]; readonly text: boolean } {
  const names = [...new Set([...plannerNames, ...quotedNames(task)].map((name) => name.trim()).filter((name) => name !== ""))]
  const probes = dictionaryProbes(task)
  const text = probes.pieces.length > 0 || probes.contractNos.length > 0 || probes.emails.length > 0 || probes.employeeIds.length > 0
  return { names, text }
}

export async function routeEntities(input: EntityRouteInput): Promise<EntityRouteOutcome> {
  const { names, text } = taskNameSources(input.task, input.names)
  if (names.length === 0 && !text) return skippedEntityRoute("no_entities")
  const kind = questionKind(input.task, input.plannedKind)
  if (kind === "other") return skippedEntityRoute("other")
  if (running >= input.config.concurrency) return skippedEntityRoute("busy")
  running += 1
  const started = performance.now()
  const controller = new AbortController()
  const signal = input.signal === undefined ? controller.signal : AbortSignal.any([input.signal, controller.signal])
  const work = buildCards({ ...input, signal }, names, kind, text).finally(() => {
    running -= 1
    contextEntityMetrics().phases.observe({ phase: "total" }, seconds(started))
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<"deadline">((resolve) => { timer = setTimeout(() => { resolve("deadline") }, input.config.budgetMs) })
  try {
    const settled = await Promise.race([work.then((built) => built, () => "error" as const), deadline])
    if (settled === "deadline") {
      controller.abort()
      return skippedEntityRoute("deadline")
    }
    if (settled === "error") return skippedEntityRoute("error")
    const notes = [
      ...(settled.ambiguous > 0 ? [`entity:ambiguous:${String(settled.ambiguous)}`] : []),
      ...(settled.refused > 0 ? [`entity:refused:${String(settled.refused)}`] : []),
    ]
    if (settled.cards.length === 0) {
      const skipped = skippedEntityRoute("no_cards")
      return { cards: [], rules: [...skipped.rules, ...notes] }
    }
    contextEntityMetrics().cards.inc({}, settled.cards.length)
    return { cards: settled.cards, rules: [`entity:cards:${String(settled.cards.length)}`, ...notes] }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

type Source = { readonly path?: string; readonly space_id?: string }

type BuiltCards = {
  readonly cards: readonly EntityCardOption[]
  /** Names that reached more than one entity (all of them shown, marked). */
  readonly ambiguous: number
  /** Pieces of names that reached too many entities (none shown). */
  readonly refused: number
}

async function buildCards(input: EntityRouteInput, names: readonly string[], kind: QuestionKind, text: boolean): Promise<BuiltCards> {
  return await input.db.transaction(async (connection) => {
    // A checked-out connection can arrive after the deadline. Stop at the next statement boundary, including
    // inside identity expansion, while retaining the concurrency slot until the in-flight statement settles.
    const tx: Queryable = {
      query: (sql, params) => {
        input.signal?.throwIfAborted()
        return connection.query(sql, params)
      },
      exec: (sql) => {
        input.signal?.throwIfAborted()
        return connection.exec(sql)
      },
    }
    await tx.query(`SET LOCAL statement_timeout = ${String(Math.max(STATEMENT_TIMEOUT_MS, input.config.budgetMs))}`)
    const viewer = await viewerWithin(tx, input.auth, input.allowedSpaces)
    const none: BuiltCards = { cards: [], ambiguous: 0, refused: 0 }
    if (viewer.spaceIds?.length === 0) return none
    input.signal?.throwIfAborted()
    return await withCardScope(tx, viewer.tenant, viewer.scope, (scope) =>
      readCards(tx, { ...viewer, scope }, input, names, kind, text)) ?? none
  })
}

async function readCards(
  tx: Queryable, viewer: Viewer, input: EntityRouteInput, names: readonly string[], kind: QuestionKind, text: boolean,
): Promise<BuiltCards> {
  let phase = performance.now()
  input.signal?.throwIfAborted()
  const lookup = await lookupEntities(tx, viewer, { names, ...(text ? { text: input.task } : {}) })
  const ids = lookup.entities.slice(0, MAX_ENTITIES).map((entity) => entity.id)
  const ambiguousIds = new Set(lookup.entities.filter((entity) => entity.ambiguous).map((entity) => entity.id))
  const partialIds = new Set(lookup.entities.filter((entity) => entity.partial).map((entity) => entity.id))
  const empty = { cards: [], ambiguous: lookup.ambiguousProbes, refused: lookup.refusedProbes }
  contextEntityMetrics().phases.observe({ phase: "link" }, seconds(phase))
  if (ids.length === 0) return empty
  phase = performance.now()
  const cards: EntityCard[] = []
  const ambiguousCards = new Set<string>()
  const partialCards = new Set<string>()
  for (const id of ids) {
    input.signal?.throwIfAborted()
    try {
      const card = await entityCard(tx, viewer, id, { includeUnverified: input.includeUnverified, includeHistory: kind === "history", lean: true })
      if (ambiguousIds.has(id)) ambiguousCards.add(card.id)
      if (partialIds.has(id)) partialCards.add(card.id)
      if (!cards.some((known) => known.id === card.id)) cards.push(card)
    } catch (error) {
      // Not visible any more between the lookup and the card (the same 404 as an unknown id): no card.
      if (!(error instanceof EngineError && error.status === 404)) throw error
    }
  }
  contextEntityMetrics().phases.observe({ phase: "cards" }, seconds(phase))
  await input.afterCards?.()
  phase = performance.now()
  const entryIds = [...new Set(cards.flatMap((card) => [
    ...(card.head_source === undefined ? [] : [card.head_source.entry_id]),
    ...claimsOf(card, kind).map((claim) => claim.source.entry_id),
  ]))]
  const paths = await readEntryPaths(tx, viewer.tenant, entryIds)
  const spaces = await entrySpaces(tx, viewer.tenant, entryIds)
  const sources = new Map(entryIds.map((id): [string, Source] => [id, { ...optional("path", paths.get(id)?.path), ...optional("space_id", spaces.get(id)) }]))
  const wanted = wantedPredicates(input.task)
  const options = cards.flatMap((card) => {
    const option = renderCard(card, kind, wanted, sources, { ambiguous: ambiguousCards.has(card.id), partial: partialCards.has(card.id) })
    return option === undefined ? [] : [option]
  })
  contextEntityMetrics().phases.observe({ phase: "pack" }, seconds(phase))
  return { ...empty, cards: options }
}

function optional<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  return value === undefined ? {} : ({ [key]: value } as Partial<Record<K, string>>)
}

async function entrySpaces(db: Queryable, tenant: string, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await db.query<{ readonly id: string; readonly collection_id: string }>(
    "SELECT id, collection_id FROM entries WHERE tenant = $1 AND id = ANY($2::text[])", [tenant, [...ids]],
  )
  return new Map(rows.rows.map((row) => [row.id, row.collection_id]))
}

/** The groups a card shows for this question, the asked-for predicates first. */
function orderedGroups(card: EntityCard, kind: QuestionKind, wanted: readonly string[]): readonly CardGroup[] {
  const groups = kind === "relation" ? [...card.relations, ...card.values] : [...card.values, ...card.relations]
  const rank = (group: CardGroup): number => {
    const at = wanted.indexOf(group.predicate)
    return at < 0 ? wanted.length : at
  }
  return groups.map((group, index) => ({ group, index }))
    .toSorted((left, right) => rank(left.group) - rank(right.group) || left.index - right.index)
    .map(({ group }) => group)
}

function claimsOf(card: EntityCard, kind: QuestionKind): readonly CardClaim[] {
  return [...card.values, ...card.relations].flatMap((group) => [
    ...group.claims, ...(group.overridden_by ?? []), ...(kind === "history" ? group.history ?? [] : []),
  ])
}

/**
 * What tells apart two entities a name reaches (two people called 张伟): shown first on their cards, so the reader can
 * pick the right one or see that the question does not say which.
 */
export const DISAMBIGUATING_PREDICATES = [
  "employee_id", "email", "contract_no", "credit_code", "legal_name", "member_of", "employed_by", "title", "grade", "party_to", "department_code",
] as const

/** Marks a card whose name also names another entity the caller can read. Fixed words: no query text. */
export const AMBIGUOUS_MARK = "[one of several entities with this name]"

/**
 * Marks a person's card found by a name the request continues with more characters (张伟 in 张伟华…): the request may
 * name someone else whose name starts the same. Fixed words: no query text.
 */
export const PARTIAL_NAME_MARK = "[the request may name a longer name that starts with this one]"

const KIND_LABEL: Readonly<Record<string, string>> = {
  Person: "person", Organization: "organization", Company: "company", Department: "department", Team: "team", Contract: "contract", Role: "role",
}

/** The line of a policy's rule that overrides a supplement's rule. */
export const OVERRIDING_PREFIX = "  - in force: "
/** The line of a policy's rule that conflicts with a supplement's rule: neither is in force on its own. */
export const CONFLICTING_PREFIX = "  - the policy it is based on states: "

/** One line of a card: the statement, its marks and where it comes from. */
export function claimLine(claim: CardClaim, source: Source | undefined): string {
  const marks = [
    ...(claim.status === "conflict" ? ["[conflict]"] : []),
    ...(claim.status === "overridden" ? ["[overridden]"] : []),
    ...(claim.status === "superseded" ? ["[superseded]"] : claim.status === "ended" ? ["[ended]"] : claim.status === "not_current" ? ["[not current]"] : []),
    ...(claim.verified ? [] : ["[unverified]"]),
  ]
  const from = source?.path ?? `entry ${claim.source.entry_id}`
  const dated = claim.doc_issued_at === undefined ? "" : `, dated ${claim.doc_issued_at.slice(0, 10)}`
  return `- ${claim.statement}${marks.length === 0 ? "" : ` ${marks.join(" ")}`} (source: ${from}${dated})`
}

/**
 * The item of one card, or undefined when it has nothing to say for this question. Lines in group order, each group's
 * current claims first and, for a history question, its earlier ones after; lines are added while the card stays
 * within `CARD_MAX_TOKENS`.
 */
export function renderCard(
  card: EntityCard, kind: QuestionKind, wanted: readonly string[], sources: ReadonlyMap<string, Source>,
  options: { readonly ambiguous?: boolean; readonly partial?: boolean } = {},
): EntityCardOption | undefined {
  const label = KIND_LABEL[card.kind] ?? card.kind.toLowerCase()
  const ambiguous = options.ambiguous === true || options.partial === true
  const marks = [...(options.ambiguous === true ? [AMBIGUOUS_MARK] : []), ...(options.partial === true ? [PARTIAL_NAME_MARK] : [])]
  const head = `${card.name} (${label})${marks.map((mark) => ` ${mark}`).join("")}`
  const lines: string[] = [head]
  const parts: EntityCardLine[] = []
  const used: CardClaim[] = []
  const order = ambiguous ? [...DISAMBIGUATING_PREDICATES, ...wanted.filter((predicate) => !(DISAMBIGUATING_PREDICATES as readonly string[]).includes(predicate))] : wanted
  for (const group of orderedGroups(card, kind, order)) {
    // A supplement's rule the policy it is based on states differently: the policy's rule follows it, "in force" only
    // when it overrides the supplement; in a conflict neither is chosen and both lines are marked `[conflict]`.
    const overriding = (group.overridden_by ?? []).map((claim) => ({ claim, prefix: group.status === "overridden" ? OVERRIDING_PREFIX : CONFLICTING_PREFIX }))
    const shown = [
      ...group.claims.map((claim) => ({ claim, prefix: "" })), ...overriding,
      ...(kind === "history" ? (group.history ?? []).map((claim) => ({ claim, prefix: "" })) : []),
    ]
    for (const { claim, prefix } of shown) {
      const plain = claimLine(claim, sources.get(claim.source.entry_id))
      const line = prefix === "" ? plain : `${prefix}${plain.slice(2)}`
      if (countContextTokens([...lines, line].join("\n")) > CARD_MAX_TOKENS) break
      lines.push(line)
      const space = sources.get(claim.source.entry_id)?.space_id
      parts.push({ text: line, entry_id: claim.source.entry_id, ...(space === undefined ? {} : { space_id: space }) })
      used.push(claim)
    }
  }
  const first = used[0]
  if (first === undefined) return undefined
  const verified = used.every((claim) => claim.verified)
  const firstSource = sources.get(first.source.entry_id)
  // Without a head source (no current version read) the head counts as coming from the first line's entry.
  const headEntry = card.head_source?.entry_id ?? first.source.entry_id
  const headSpace = sources.get(headEntry)?.space_id
  const item: RoutedItem = {
    entry_id: first.source.entry_id,
    version_id: first.source.version_id,
    ...(firstSource?.space_id === undefined ? {} : { space_id: firstSource.space_id }),
    title: `${card.name} (${label})`,
    text: lines.join("\n"),
    citation_id: "c0",
    source: "knowledge",
    detail: "full",
    selected_by: "knowledge_entity",
    [ENTITY_CARD]: {
      id: card.id, kind: card.kind, name: card.name, verified,
      head: { text: head, entry_id: headEntry, ...(headSpace === undefined ? {} : { space_id: headSpace }) },
      lines: parts,
    },
  }
  // The head is read from the representative's entry, which may have contributed no line: it is checked too.
  const seen = new Set<string>()
  const cited = [...(card.head_source === undefined ? [] : [card.head_source]), ...used.map((claim) => claim.source)].flatMap((source) => {
    const key = `${source.entry_id}\u0000${source.version_id}`
    if (seen.has(key)) return []
    seen.add(key)
    return [{ entry_id: source.entry_id, version_id: source.version_id }]
  })
  return { item, sources: cited }
}

/**
 * The final check of entity items: every entry version a card line comes from is still readable by the caller, in the
 * Spaces of this request, and still the entry's current version. False when one is not: the caller reports changed
 * evidence, as for passages.
 */
export async function entityCardSourcesHeld(
  db: Pick<Db, "transaction">, auth: AuthContext, allowedSpaces: readonly string[],
  sources: readonly { readonly entry_id: string; readonly version_id: string }[],
): Promise<boolean> {
  if (sources.length === 0) return true
  const ids = [...new Set(sources.map((source) => source.entry_id))]
  const current = await db.transaction(async (tx) => {
    const params: unknown[] = [auth.tenant_id, ids]
    const readable = entryScopeWithin(auth, allowedSpaces).sql(params, "e")
    const rows = await tx.query<{ readonly id: string; readonly current_version_id: string | null }>(
      `SELECT e.id, e.current_version_id FROM entries e
        WHERE e.tenant = $1 AND e.id = ANY($2::text[]) AND e.deleted = FALSE AND e.deletion_mode IS DISTINCT FROM 'purge'
          AND e.memory_exclude = FALSE AND e.superseded_by IS NULL AND ${readable}`,
      params,
    )
    return new Map(rows.rows.map((row) => [row.id, row.current_version_id]))
  })
  return sources.every((source) => current.get(source.entry_id) === source.version_id)
}
