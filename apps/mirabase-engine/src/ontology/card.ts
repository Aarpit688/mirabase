import type { Queryable, Transaction } from "../db/db-contract.js"
import { EngineError } from "../engine-error.js"
import type { OwnerCommandContext } from "./commands.js"
import { currentValues, RULE_PREDICATES, type CurrentClaim, type CurrentGroup, claimVerification } from "./current.js"
import { loadViewerIdentity, visibleEntitySql } from "./identity-store.js"
import { nameKey } from "./local-key.js"
import type { NormalizedValue } from "./values.js"
import { readableSpaceSql, usableClaimSql, type Viewer } from "./viewer.js"

/**
 * The typed-entity reads for one caller (ontology design P0b, sections 3.4, 9.2 to 9.7 and 10): the card,
 * the claims list, lookup by name, and the owner's diagnostics. The same functions serve the operations CLI in P0b and
 * the routes in P0c. Nothing is stored and nothing is cached per viewer (section 9.10).
 *
 * Every output is computed from what the caller can read now: visible local entities (`identity-store.ts`), usable
 * claims (`viewer.ts`), identity groups evaluated over visible entities only, current values and conflicts computed from
 * usable claims only (`current.ts`), and counts taken over those rows. Every `LIMIT` comes after the readability join,
 * and every ordering uses values that are the same for any two tenants built from the same files (no claim id, no
 * absolute `seq`), so the parity tests can compare outputs after relabelling ids.
 *
 * Not found is one answer (9.7): an unknown id, an id of a hidden, retired or purged entity and an id of another
 * tenant all throw the same 404 "Entity not found" as today's `entityNotFound()`.
 */

/** Claims read per viewer entity, after the readability join (section 9.4). */
export const CARD_CLAIM_LIMIT = 40
/** Seeds per name lookup, by `seq`. */
export const NAME_SEED_LIMIT = 16
/** Viewer entities returned by one lookup. */
export const LOOKUP_ENTITY_LIMIT = 8
export const CLAIMS_PAGE_MAX = 100
/**
 * Claims read beside the page so its current values are computed from every contender (`load`): the competing
 * `responsible_for` and the `amends` of the objects the page's responsibilities name, and the rest of the predicate the
 * page was cut in. Bounded; past it the values are those of what was read (`capped` stays true).
 */
export const CONTEXT_CLAIM_LIMIT = 200

export const entityNotFound = (): EngineError => new EngineError("not_found", 404, "Entity not found", "entity_id")

/** The order claims are taken in when more than the limit are usable: what an answer needs first. */
const PREDICATE_PRIORITY = [
  "amends", "expiry_date", "effective_date", "signed_date", "status", "amount", "responsible_for", "party_to", "title",
  "member_of", "reports_to", "holds_role", "part_of", "contract_no", "employee_id", "credit_code", "department_code",
  "legal_name", "short_name", "name", "email", "join_date", "leave_date", "renewal_terms", "supplier_of", "customer_of",
]

export type ReadOptions = {
  /** Serve unverified claims too (default true, section 10). */
  readonly includeUnverified?: boolean
  /** Also return superseded, ended and not-current claims (default false). */
  readonly includeHistory?: boolean
  /** ISO time or date the current values are computed for (default now). */
  readonly validAt?: string
  /**
   * Skip the names and the counts (`names` empty, `counts` zero): the Context Compiler's entity route reads only the
   * values and relations, within its latency budget. Values and relations are the same either way.
   */
  readonly lean?: true
}

type ClaimRow = {
  readonly id: string
  readonly entry_id: string
  readonly version_id: string
  readonly subject_entity_id: string
  readonly predicate: string
  readonly object_entity_id: string | null
  readonly value: NormalizedValue | null
  readonly value_key: string | null
  readonly qualifiers: Readonly<Record<string, string | boolean>> | null
  readonly qualifier_key: string
  readonly polarity: "positive" | "negative"
  readonly modality: "stated" | "planned" | "conditional"
  readonly stated_status: "current" | "superseded_in_source"
  readonly valid_from: string | null
  readonly valid_to: string | null
  readonly doc_issued_at: string | null
  readonly statement: string
  readonly review_state: "confirmed" | "rejected" | null
  readonly extractor_kind: string
}

// Preserve sub-second windows while keeping the original wire format for whole seconds.
const ISO = (column: string): string => `replace(to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '.000Z', 'Z')`

/**
 * The usable claims whose subject or object is one of `members` (or, with `objectsOnly`, whose object is one of them),
 * at most `limit` of them in a tenant-independent order. `predicates` narrows them. One statement.
 */
async function usableClaimsOf(
  db: Queryable, viewer: Viewer, members: readonly string[],
  options: ReadOptions & { readonly predicates?: readonly string[]; readonly objectsOnly?: true }, limit: number,
): Promise<readonly ClaimRow[]> {
  if (members.length === 0) return []
  const params: unknown[] = [viewer.tenant, [...members], PREDICATE_PRIORITY, limit]
  const usable = usableClaimSql(params, viewer, "c", options)
  const predicate = options.predicates === undefined ? "" : `AND c.predicate = ANY($${String(params.push([...options.predicates]))}::text[])`
  const touching = options.objectsOnly === true
    ? "c.object_entity_id = ANY($2::text[])"
    : "(c.subject_entity_id = ANY($2::text[]) OR c.object_entity_id = ANY($2::text[]))"
  const rows = await db.query<ClaimRow>(
    `/* ontology-claims */ SELECT c.id, c.entry_id, e.current_version_id AS version_id, c.subject_entity_id, c.predicate, c.object_entity_id,
            c.value, c.value_key, c.qualifiers, c.qualifier_key, c.polarity, c.modality, c.stated_status,
            ${ISO("c.valid_from")} AS valid_from, ${ISO("c.valid_to")} AS valid_to, ${ISO("c.doc_issued_at")} AS doc_issued_at,
            c.statement, c.review_state, c.extractor ->> 'kind' AS extractor_kind
       FROM knowledge_claims c
       JOIN entries e ON e.tenant = c.tenant AND e.id = c.entry_id
       JOIN knowledge_entities s ON s.tenant = c.tenant AND s.id = c.subject_entity_id
       LEFT JOIN knowledge_entities o ON o.tenant = c.tenant AND o.id = c.object_entity_id
      WHERE ${touching} ${predicate}
        AND ${usable}
      ORDER BY array_position($3::text[], c.predicate) NULLS LAST, c.predicate, c.doc_issued_at DESC NULLS LAST, c.entry_id,
               s.entity_type, s.local_key, o.entity_type NULLS FIRST, o.local_key NULLS FIRST, c.value_key NULLS FIRST, c.qualifier_key, c.extractor ->> 'kind'
      LIMIT $4`,
    params,
  )
  return rows.rows
}

/** How many usable claims touch `members`; the same predicate as the read, no limit. */
async function usableClaimCount(db: Queryable, viewer: Viewer, members: readonly string[], options: ReadOptions): Promise<number> {
  if (members.length === 0) return 0
  const params: unknown[] = [viewer.tenant, [...members]]
  const usable = usableClaimSql(params, viewer, "c", options)
  const rows = await db.query<{ readonly n: number }>(
    `/* ontology-claim-count */ SELECT count(*)::int AS n FROM knowledge_claims c
      WHERE (c.subject_entity_id = ANY($2::text[]) OR c.object_entity_id = ANY($2::text[])) AND ${usable}`,
    params,
  )
  return rows.rows[0]?.n ?? 0
}

type EntityRow = {
  readonly id: string
  readonly entity_type: string
  readonly display_name: string
  readonly entry_id: string
  /** The entry's current version when the row was read: the head of a card is read from it. */
  readonly version_id: string | null
}

export async function entityRows(db: Queryable, tenant: string, ids: readonly string[]): Promise<ReadonlyMap<string, EntityRow>> {
  if (ids.length === 0) return new Map()
  const rows = await db.query<EntityRow>(
    `SELECT ke.id, ke.entity_type, ke.display_name, ke.entry_id, e.current_version_id AS version_id
       FROM knowledge_entities ke LEFT JOIN entries e ON e.tenant = ke.tenant AND e.id = ke.entry_id
      WHERE ke.tenant = $1 AND ke.id = ANY($2::text[])`, [tenant, [...new Set(ids)]],
  )
  return new Map(rows.rows.map((row) => [row.id, row]))
}

export type EntityRef = { readonly id: string; readonly kind: string; readonly name: string }

export type CardClaim = {
  readonly claim_id: string
  readonly predicate: string
  readonly statement: string
  readonly subject: EntityRef
  readonly object?: EntityRef
  readonly value?: NormalizedValue
  readonly qualifiers: Readonly<Record<string, string | boolean>>
  readonly verified: boolean
  readonly status: "current" | "conflict" | "overridden" | "superseded" | "ended" | "not_current"
  readonly modality: "stated" | "planned" | "conditional"
  readonly polarity: "positive" | "negative"
  readonly valid_from?: string
  readonly valid_to?: string
  readonly doc_issued_at?: string
  readonly source: { readonly entry_id: string; readonly version_id: string }
}

export type CardGroup = {
  readonly predicate: string
  readonly qualifier_key: string
  /** `out`: the entity is the subject; `in`: the entity is the object of a relation stated about another entity. */
  readonly direction: "out" | "in"
  readonly status: "current" | "conflict" | "overridden"
  readonly claims: readonly CardClaim[]
  readonly history?: readonly CardClaim[]
  /** A supplement's rule that the policy it is based on states differently: the policy's current claims. */
  readonly overridden_by?: readonly CardClaim[]
}

export type EntityCard = {
  /** The caller's id of the group: its lowest-`seq` visible member. */
  readonly id: string
  /** The id the caller asked for, when it is a member that is not the representative (section 3.4). */
  readonly moved_from?: string
  readonly kind: string
  readonly name: string
  /**
   * The entry version `kind` and `name` were read from (the representative's entry, current when read). A caller that
   * shows the head must re-check this source with the card's claim sources.
   */
  readonly head_source?: { readonly entry_id: string; readonly version_id: string }
  /** Names from the visible members only. */
  readonly names: readonly { readonly kind: string; readonly surface: string }[]
  readonly values: readonly CardGroup[]
  readonly relations: readonly CardGroup[]
  /** Groups with `status: "conflict"`: both sides are readable by the caller (section 9.6). */
  readonly conflicts: number
  /**
   * `claims`: every usable claim touching the group, history included (superseded, ended, planned, conditional,
   * negative); not the number of current values. `values` and `relations` hold the current ones.
   */
  readonly counts: { readonly claims: number; readonly mentions: number; readonly sources: number; readonly members: number }
  readonly identity_truncated: boolean
  /** More usable claims than `CARD_CLAIM_LIMIT`. */
  readonly capped: boolean
}

type Grouped = {
  readonly representative: string
  readonly members: readonly string[]
  readonly truncated: boolean
}

/** The caller's group of a visible entity; undefined when the entity is not visible. */
async function groupOfVisible(db: Queryable, viewer: Viewer, id: string): Promise<Grouped | undefined> {
  // loadViewerIdentity starts with the current viewer's visibility check, including for a single seed.
  const identity = await loadViewerIdentity(db, viewer.tenant, viewer.scope, [id])
  if (!identity.candidates.includes(id)) return undefined
  const root = identity.groupOf.get(id) ?? id
  const members = identity.groups.find((group) => group.id === root)?.members ?? [id]
  return { representative: root, members, truncated: identity.truncated }
}

type OtherIds = { readonly roots: ReadonlyMap<string, string>; readonly members: (id: string) => readonly string[] }

/** Viewer ids of the other ends of relations, each grouped for this caller, and the visible members of each group. */
async function viewerIdsOf(db: Queryable, viewer: Viewer, ids: readonly string[]): Promise<OtherIds> {
  if (ids.length === 0) return { roots: new Map(), members: (id) => [id] }
  const identity = await loadViewerIdentity(db, viewer.tenant, viewer.scope, ids)
  const roots = new Map(ids.map((id) => [id, identity.groupOf.get(id) ?? id]))
  return {
    roots,
    members: (id) => identity.groups.find((group) => group.id === (identity.groupOf.get(id) ?? id))?.members ?? [id],
  }
}

type Loaded = {
  readonly grouped: Grouped
  readonly rows: readonly ClaimRow[]
  readonly groups: readonly CurrentGroup[]
  readonly byId: ReadonlyMap<string, ClaimRow>
  readonly viewerOf: (id: string) => string
  readonly entities: ReadonlyMap<string, EntityRow>
  readonly capped: boolean
  /** The ids of the first `limit` claims (the page); `rows` may hold more, read to decide the values. */
  readonly page: ReadonlySet<string>
}

const endsOf = (rows: readonly ClaimRow[]): readonly string[] =>
  rows.flatMap((row) => [row.subject_entity_id, ...(row.object_entity_id === null ? [] : [row.object_entity_id])])

async function load(db: Queryable, viewer: Viewer, id: string, options: ReadOptions & { readonly predicate?: string }, limit: number): Promise<Loaded> {
  const grouped = await groupOfVisible(db, viewer, id)
  if (grouped === undefined) throw entityNotFound()
  const memberSet = new Set(grouped.members)
  const narrowed = { ...options, ...(options.predicate === undefined ? {} : { predicates: [options.predicate] }) }
  const read = await usableClaimsOf(db, viewer, grouped.members, narrowed, limit + 1)
  const capped = read.length > limit
  const page = read.slice(0, limit)
  // The limit cuts the page inside one predicate: the rest of that predicate is read too (bounded), so a conflict or a
  // supersession is not decided from a part of its contenders. The page served stays the first `limit` claims.
  const cut = capped ? page.at(-1)?.predicate : undefined
  const completion = cut === undefined ? [] : await usableClaimsOf(db, viewer, grouped.members, { ...options, predicates: [cut] }, CONTEXT_CLAIM_LIMIT)
  const pageIds = new Set(page.map((row) => row.id))
  let rows = [...page, ...completion.filter((row) => !pageIds.has(row.id))]
  let otherIds = await viewerIdsOf(db, viewer, [...new Set(endsOf(rows).filter((other) => !memberSet.has(other)))])
  // `responsible_for` is decided per object (one responsible per object and category; an amendment of the object
  // replaces who is responsible): for an object the page names from the subject side (a person's card), the competing
  // responsibilities and the amendments of that object are read too. They decide the values; they are not shown.
  const objects = [...new Set(page
    .filter((row) => row.predicate === "responsible_for" && memberSet.has(row.subject_entity_id) && row.object_entity_id !== null)
    .flatMap((row) => otherIds.members(row.object_entity_id ?? "")))]
  if (objects.length > 0) {
    const context = await usableClaimsOf(db, viewer, objects, { ...options, predicates: ["responsible_for", "amends"], objectsOnly: true }, CONTEXT_CLAIM_LIMIT)
    const known = new Set(rows.map((row) => row.id))
    const added = context.filter((row) => !known.has(row.id))
    if (added.length > 0) {
      rows = [...rows, ...added]
      otherIds = await viewerIdsOf(db, viewer, [...new Set(endsOf(rows).filter((other) => !memberSet.has(other)))])
    }
  }
  // A supplement's rules are decided against the policy it is based on (`based_on`): that policy's rules are read too.
  // They decide the values; they are shown only as what overrides a rule of this card. When the page is capped, the
  // `based_on` claims are read on their own, so a supplement whose `based_on` falls outside the page is still decided.
  if (capped) {
    const basedOn = await usableClaimsOf(db, viewer, grouped.members, { ...options, predicates: ["based_on"] }, CONTEXT_CLAIM_LIMIT)
    const known = new Set(rows.map((row) => row.id))
    const added = basedOn.filter((row) => !known.has(row.id))
    if (added.length > 0) {
      rows = [...rows, ...added]
      otherIds = await viewerIdsOf(db, viewer, [...new Set(endsOf(rows).filter((other) => !memberSet.has(other)))])
    }
  }
  const parents = [...new Set(rows
    .filter((row) => row.predicate === "based_on" && memberSet.has(row.subject_entity_id) && row.object_entity_id !== null)
    .flatMap((row) => otherIds.members(row.object_entity_id ?? "")))]
  if (parents.length > 0) {
    const context = await usableClaimsOf(db, viewer, parents, { ...options, predicates: [...RULE_PREDICATES] }, CONTEXT_CLAIM_LIMIT)
    const known = new Set(rows.map((row) => row.id))
    const added = context.filter((row) => !known.has(row.id) && !memberSet.has(row.subject_entity_id))
    if (added.length > 0) {
      rows = [...rows, ...added]
      otherIds = await viewerIdsOf(db, viewer, [...new Set(endsOf(rows).filter((other) => !memberSet.has(other)))])
    }
  }
  const otherRoots = otherIds.roots
  const viewerOf = (entity: string): string => (memberSet.has(entity) ? grouped.representative : otherRoots.get(entity) ?? entity)
  const entities = await entityRows(db, viewer.tenant, [grouped.representative, ...otherRoots.values()])
  const current = rows.map((row): CurrentClaim => ({
    id: row.id, entryId: row.entry_id, subject: viewerOf(row.subject_entity_id), predicate: row.predicate,
    ...(row.object_entity_id === null ? {} : { object: viewerOf(row.object_entity_id) }),
    ...(row.value_key === null ? {} : { valueKey: row.value_key }),
    qualifierKey: row.qualifier_key, polarity: row.polarity, modality: row.modality, statedStatus: row.stated_status,
    ...(row.valid_from === null ? {} : { validFrom: row.valid_from }),
    ...(row.valid_to === null ? {} : { validTo: row.valid_to }),
    ...(row.doc_issued_at === null ? {} : { docIssuedAt: row.doc_issued_at }),
    validationStatus: "accepted",
    ...(row.review_state === null ? {} : { reviewState: row.review_state }),
    extractorKind: row.extractor_kind,
    mappingConfirmed: row.extractor_kind === "table" && row.review_state === "confirmed",
  }))
  const groups = currentValues(current, {
    ...(options.validAt === undefined ? {} : { validAt: options.validAt }),
    ...(options.includeUnverified === false ? { verifiedOnly: true } : {}),
  })
  return { grouped, rows, groups, byId: new Map(rows.map((row) => [row.id, row])), viewerOf, entities, capped, page: pageIds }
}

function refOf(loaded: Loaded, entity: string): EntityRef {
  const id = loaded.viewerOf(entity)
  const row = loaded.entities.get(id)
  return { id, kind: row?.entity_type ?? "", name: row?.display_name ?? "" }
}

function cardClaim(loaded: Loaded, claim: CurrentClaim, status: CardClaim["status"]): CardClaim {
  const row = loaded.byId.get(claim.id)
  if (row === undefined) throw new Error("card: a claim without its row")
  return {
    claim_id: row.id, predicate: row.predicate, statement: row.statement, subject: refOf(loaded, row.subject_entity_id),
    ...(row.object_entity_id === null ? {} : { object: refOf(loaded, row.object_entity_id) }),
    ...(row.value === null ? {} : { value: row.value }),
    qualifiers: row.qualifiers ?? {},
    verified: claimVerification(claim) === "verified",
    status, modality: row.modality, polarity: row.polarity,
    ...(row.valid_from === null ? {} : { valid_from: row.valid_from }),
    ...(row.valid_to === null ? {} : { valid_to: row.valid_to }),
    ...(row.doc_issued_at === null ? {} : { doc_issued_at: row.doc_issued_at }),
    source: { entry_id: row.entry_id, version_id: row.version_id },
  }
}

/** The groups of `loaded` that concern the requested entity, as card groups. */
function cardGroups(loaded: Loaded, includeHistory: boolean): readonly CardGroup[] {
  const root = loaded.grouped.representative
  const out: CardGroup[] = []
  for (const group of loaded.groups) {
    const all = [...group.claims, ...group.history.map((item) => item.claim)]
    const direction = group.subject === root ? "out" : all.some((claim) => claim.object === root) ? "in" : undefined
    if (direction === undefined) continue
    const status = group.status
    const claims = group.claims.map((claim) => cardClaim(loaded, claim, status))
    const history = includeHistory ? group.history.map((item) => cardClaim(loaded, item.claim, item.status)) : []
    if (claims.length === 0 && history.length === 0) continue
    // The policy's rules beside a supplement's: current when they override it; in a conflict neither is chosen.
    const overriddenBy = (group.overriddenBy ?? []).map((claim) => cardClaim(loaded, claim, status === "conflict" ? "conflict" : "current"))
    out.push({
      predicate: group.predicate, qualifier_key: group.qualifierKey, direction, status, claims,
      ...(includeHistory ? { history } : {}),
      ...(overriddenBy.length === 0 ? {} : { overridden_by: overriddenBy }),
    })
  }
  return out
}

async function namesOf(db: Queryable, tenant: string, members: readonly string[]): Promise<readonly { kind: string; surface: string }[]> {
  const rows = await db.query<{ readonly kind: string; readonly surface: string }>(
    `SELECT DISTINCT n.kind, n.surface FROM knowledge_entity_names n
      WHERE n.tenant = $1 AND n.entity_id = ANY($2::text[]) ORDER BY n.kind, n.surface`,
    [tenant, [...members]],
  )
  return rows.rows
}

async function mentionCounts(db: Queryable, tenant: string, members: readonly string[]): Promise<{ mentions: number; sources: number }> {
  const rows = await db.query<{ readonly mentions: number; readonly sources: number }>(
    `SELECT count(m.id)::int AS mentions, count(DISTINCT ke.entry_id)::int AS sources
       FROM knowledge_entities ke
       JOIN entries e ON e.tenant = ke.tenant AND e.id = ke.entry_id
       LEFT JOIN knowledge_entity_mentions m ON m.tenant = ke.tenant AND m.entity_id = ke.id AND m.version_id = e.current_version_id
      WHERE ke.tenant = $1 AND ke.id = ANY($2::text[])`,
    [tenant, [...members]],
  )
  return { mentions: rows.rows[0]?.mentions ?? 0, sources: rows.rows[0]?.sources ?? 0 }
}

/**
 * The card of a typed entity for one caller (section 3.4): `200` with the caller's group; `moved_from` when the id is a
 * member that is not the group's representative; 404 otherwise. Members are visible by construction, so names and
 * counts come only from what the caller can read.
 */
export async function entityCard(db: Queryable, viewer: Viewer, id: string, options: ReadOptions = {}): Promise<EntityCard> {
  const loaded = await load(db, viewer, id, options, CARD_CLAIM_LIMIT)
  const { grouped } = loaded
  const groups = cardGroups(loaded, options.includeHistory === true)
  const representative = loaded.entities.get(grouped.representative)
  const [names, counts, claimCount] = options.lean === true ? [[], { mentions: 0, sources: 0 }, 0] : [
    await namesOf(db, viewer.tenant, grouped.members),
    await mentionCounts(db, viewer.tenant, grouped.members),
    await usableClaimCount(db, viewer, grouped.members, options),
  ]
  return {
    id: grouped.representative,
    ...(grouped.representative === id ? {} : { moved_from: id }),
    kind: representative?.entity_type ?? "",
    name: representative?.display_name ?? "",
    ...(representative?.version_id === undefined || representative.version_id === null ? {} : {
      head_source: { entry_id: representative.entry_id, version_id: representative.version_id },
    }),
    names,
    values: groups.filter((group) => group.direction === "out" && group.claims.concat(group.history ?? []).every((claim) => claim.object === undefined)),
    relations: groups.filter((group) => !(group.direction === "out" && group.claims.concat(group.history ?? []).every((claim) => claim.object === undefined))),
    conflicts: groups.filter((group) => group.status === "conflict").length,
    counts: { claims: claimCount, mentions: counts.mentions, sources: counts.sources, members: grouped.members.length },
    identity_truncated: grouped.truncated,
    capped: loaded.capped,
  }
}

export type ClaimsPage = {
  readonly entity: string
  readonly moved_from?: string
  readonly data: readonly CardClaim[]
  readonly capped: boolean
}

/**
 * The claims of a typed entity for one caller (P0c `GET /v2/knowledge/claims?entity=`): current ones (`current` or
 * `conflict`), and with `includeHistory` the superseded, ended and not-current ones. `limit` 1 to 100, after the
 * readability join. `verified` filters to verified (`true`) or unverified (`false`) claims.
 */
export async function entityClaims(
  db: Queryable, viewer: Viewer, id: string,
  options: ReadOptions & { readonly predicate?: string; readonly limit?: number; readonly verified?: boolean } = {},
): Promise<ClaimsPage> {
  const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? CARD_CLAIM_LIMIT)), CLAIMS_PAGE_MAX)
  const loaded = await load(db, viewer, id, options, limit)
  const claims = cardGroups(loaded, options.includeHistory === true)
    .flatMap((group) => [...group.claims, ...(group.history ?? [])])
    .filter((claim) => loaded.page.has(claim.claim_id))
    .filter((claim) => options.verified === undefined || claim.verified === options.verified)
  return {
    entity: loaded.grouped.representative,
    ...(loaded.grouped.representative === id ? {} : { moved_from: id }),
    data: claims,
    capped: loaded.capped,
  }
}

export type FoundEntity = {
  readonly id: string
  readonly kind: string
  readonly name: string
  readonly members: number
}

/**
 * Visible typed entities named `name` (any name kind), grouped for the caller, in `seq` order of their representative;
 * at most `LOOKUP_ENTITY_LIMIT`. Seeds are taken in the caller's readable Spaces, `NAME_SEED_LIMIT` per name, after the
 * readability join. A query that matches nothing returns an empty list.
 */
export async function findEntities(db: Queryable, viewer: Viewer, query: { readonly name: string; readonly type?: string }): Promise<readonly FoundEntity[]> {
  const key = nameKey(query.name)
  if (key === "") return []
  const params: unknown[] = [viewer.tenant, key, NAME_SEED_LIMIT]
  const type = query.type === undefined ? "" : `AND n.entity_type = $${String(params.push(query.type))}`
  const spaces = readableSpaceSql(params, viewer, "n.collection_id")
  const visible = visibleEntitySql(params, viewer.scope, "ke")
  const seeds = await db.query<{ readonly id: string }>(
    `/* ontology-find */ SELECT ke.id FROM knowledge_entities ke
      WHERE EXISTS (SELECT 1 FROM knowledge_entity_names n
                     WHERE n.tenant = $1 AND n.entity_id = ke.id AND n.name_key = $2 ${type} AND ${spaces})
        AND ${visible}
      ORDER BY ke.seq LIMIT $3`,
    params,
  )
  const ids = seeds.rows.map((row) => row.id)
  if (ids.length === 0) return []
  const identity = await loadViewerIdentity(db, viewer.tenant, viewer.scope, ids)
  const roots: string[] = []
  for (const id of ids) {
    const root = identity.groupOf.get(id) ?? id
    if (!roots.includes(root)) roots.push(root)
  }
  const rows = await entityRows(db, viewer.tenant, roots)
  return roots.slice(0, LOOKUP_ENTITY_LIMIT).map((root) => ({
    id: root, kind: rows.get(root)?.entity_type ?? "", name: rows.get(root)?.display_name ?? "",
    members: identity.groups.find((group) => group.id === root)?.members.length ?? 1,
  }))
}

export type Diagnostics = {
  readonly claims: Readonly<Record<string, number>>
  readonly pending_by_rule: Readonly<Record<string, number>>
  readonly entities: Readonly<Record<string, number>>
  readonly tasks: Readonly<Record<string, number>>
}

const forbidden = (): EngineError => new EngineError("forbidden", 403, "Only the tenant owner can read ontology diagnostics")

/**
 * The owner's diagnostics (section 9.8): aggregates only, over entries the caller can read (alive, current version
 * published and indexed, the caller's scope), claims the current version states and entities visible to the caller. No entity ids, names, entry ids or per-entry rows. The owner check runs
 * before any lookup.
 */
export async function ontologyDiagnostics(tx: Transaction, context: OwnerCommandContext): Promise<Diagnostics> {
  if (!(await context.authorize(tx))) throw forbidden()
  const readable = (params: unknown[], alias: string): string => `EXISTS (
      SELECT 1 FROM entries dg_e JOIN versions dg_v ON dg_v.id = dg_e.current_version_id AND dg_v.entry_id = dg_e.id
       WHERE dg_e.tenant = ${alias}.tenant AND dg_e.id = ${alias}.entry_id AND dg_e.deleted = FALSE
         AND dg_e.deletion_mode IS DISTINCT FROM 'purge' AND dg_v.status = 'published' AND dg_v.index_state = 'indexed'
         AND ${context.scope.sql(params, "dg_e")})`
  // A claim counts only when an evidence set of it is entirely in its entry's current version (section 9.2).
  const statedNow = (alias: string): string => `EXISTS (
      SELECT 1 FROM knowledge_claim_evidence dg_ev JOIN entries dg_ce ON dg_ce.tenant = dg_ev.tenant AND dg_ce.id = ${alias}.entry_id
       WHERE dg_ev.tenant = ${alias}.tenant AND dg_ev.claim_id = ${alias}.id
       GROUP BY dg_ev.set_no
      HAVING bool_and(dg_ev.entry_id = dg_ce.id AND dg_ev.version_id IS NOT DISTINCT FROM dg_ce.current_version_id))`
  const count = async (sql: (params: unknown[]) => string): Promise<Readonly<Record<string, number>>> => {
    const params: unknown[] = [context.tenant]
    const rows = await tx.query<{ readonly k: string; readonly n: number }>(sql(params), params)
    return Object.fromEntries(rows.rows.map((row) => [row.k, row.n]))
  }
  return {
    claims: await count((params) => `SELECT CASE WHEN c.review_state = 'rejected' THEN 'rejected'
                                             WHEN c.validation_status = 'accepted' AND c.review_state = 'confirmed' THEN 'verified'
                                             WHEN c.validation_status = 'accepted' THEN 'unverified' ELSE c.validation_status END AS k,
                                             count(*)::int AS n
        FROM knowledge_claims c WHERE c.tenant = $1 AND c.recorded_to IS NULL AND ${readable(params, "c")} AND ${statedNow("c")} GROUP BY 1 ORDER BY 1`),
    pending_by_rule: await count((params) => `SELECT rule AS k, count(*)::int AS n
        FROM knowledge_claims c, unnest(string_to_array(c.extractor ->> 'violations', ',')) AS rule
       WHERE c.tenant = $1 AND c.recorded_to IS NULL AND c.validation_status = 'pending' AND rule <> '' AND ${readable(params, "c")} AND ${statedNow("c")}
       GROUP BY 1 ORDER BY 1`),
    entities: await count((params) => `SELECT ke.entity_type AS k, count(*)::int AS n FROM knowledge_entities ke
       WHERE ke.tenant = $1 AND ke.status = 'active' AND ${visibleEntitySql(params, context.scope, "ke")} GROUP BY 1 ORDER BY 1`),
    tasks: await count((params) => `SELECT t.kind || ':' || COALESCE(t.outcome, t.status) AS k, count(*)::int AS n FROM ontology_tasks t
       WHERE t.tenant = $1 AND ${readable(params, "t")} GROUP BY 1 ORDER BY 1`),
  }
}
