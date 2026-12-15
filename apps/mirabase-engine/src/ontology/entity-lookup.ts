import type { Queryable } from "../db/db-contract.js"
import { entityRows, LOOKUP_ENTITY_LIMIT, type FoundEntity } from "./card.js"
import { loadViewerIdentity, VIEW_GROUP_CAP, visibleEntitySql, type ViewerIdentity } from "./identity-store.js"
import { nameKey } from "./local-key.js"
import {
  containmentAllowed, contractNumbersIn, dictionaryProbes, emailsIn, employeeIdsIn, maximalHits, substantialName, type Piece,
} from "./name-lookup.js"
import { readableSpaceSql, type Viewer } from "./viewer.js"

/**
 * Finding typed entities by what a request calls them, beyond the exact name (`findEntities`). The database half of
 * `name-lookup.ts`; everything is read as the caller (`readableSpaceSql`, `visibleEntitySql`) before any limit.
 *
 * Per name given (by the planner, or quoted in the task):
 * 1. exact: a stored name of any kind (name, legal, short, defined) equal to it in `nameKey` form, or an identity key
 *    (contract or policy number, e-mail, employee id) it is or contains;
 * 2. only when nothing matched exactly: stored names that contain it as a piece (`containmentAllowed`).
 * Over the task text (`text`), the pieces of it that are stored names or identity keys, keeping only the longest name
 * at each place (`maximalHits`). A person's name in Han text that the text continues (张伟 in 张伟华…) is returned marked
 * `partial`: Han text has no word boundaries, so whether the text names that person or a longer name is left open.
 *
 * The identity groups decide what is one entity (`loadViewerIdentity`, rules@1); this module never joins two. When one
 * name reaches more than one group, every group is returned and marked `ambiguous` (two people called 张伟 stay two,
 * both shown with what tells them apart); when a name or piece reaches more than `MAX_GROUPS_PER_NAME` groups, or more
 * entities than can be read and grouped, none is returned. No edit distance, no character overlap: 华东物流 never finds 东华物流, 北极光 never finds 北极星.
 */

/**
 * Entities read per name, key or piece, in `seq` order. Entities are local to an entry, so one person named in many
 * files is many rows: the limit is per probe (one name, key or piece never takes another's place), and a probe that
 * reaches more rows than this is refused, never cut (a cut could hide the second 张伟 behind the first one's files).
 */
export const SEEDS_PER_PROBE = 48
/** A name or piece that reaches more identity groups than this is too vague to answer with: nothing is returned for it. */
export const MAX_GROUPS_PER_NAME = 4
/** Distinct stored names or keys found in one task text that are looked at. */
export const MAX_TEXT_HITS = 8
/** Pieces of a text looked up as the start of a longer stored name (`namesStartingWith`). */
export const MAX_PREFIX_PROBES = 400
/** The shortest piece of a text looked up as the start of a longer stored name (code points). */
export const MIN_PREFIX_CHARS = 3
/**
 * A piece shorter than this starts a longer stored name only where the text ends it there (`continuesName` is false):
 * 北极星 in 北极星的负责人 finds 北极星科技有限公司, 上海市 in 上海市场部 does not find 上海市远景物流有限公司.
 */
export const OPEN_PREFIX_CHARS = 4
/** Types never found by a piece of their name: a piece of a person's name is another person (张伟 is not 张伟华). */
const WHOLE_NAME_TYPES: readonly string[] = ["Person"]

export type LookupMatch = "exact" | "contained" | "text"

export type LookedUpEntity = FoundEntity & {
  readonly match: LookupMatch
  /** The name or piece that found it reached more than one entity: the caller shows them side by side or not at all. */
  readonly ambiguous: boolean
  /**
   * Found in the task text by a person's name that the text continues with more Han characters (张伟 in 张伟华…): the
   * text may name someone else whose name starts the same. Han text has no word boundaries, so this is not decided.
   */
  readonly partial: boolean
}

export type LookupOutcome = {
  readonly entities: readonly LookedUpEntity[]
  /** Names or pieces that reached more than one entity. */
  readonly ambiguousProbes: number
  /** Names or pieces that reached too many entities and returned none. */
  readonly refusedProbes: number
}

export type LookupQuery = {
  /** Names named by the planner or quoted in the task. */
  readonly names: readonly string[]
  /** The task text, looked up for stored names and identity keys it contains. */
  readonly text?: string
  readonly type?: string
}

type Seed = { readonly id: string; readonly type: string }

/** Seeds per probe (a name key, `kind:value` or a piece), and the probes that reached more than `SEEDS_PER_PROBE`. */
type Seeds = { readonly byProbe: ReadonlyMap<string, readonly Seed[]>; readonly saturated: ReadonlySet<string> }

const NO_SEEDS: Seeds = { byProbe: new Map(), saturated: new Set() }

/** Rows of (probe, entity) in `seq` order, at most `SEEDS_PER_PROBE + 1` per probe, into `Seeds`. */
function seedsOf(rows: readonly { readonly probe: string; readonly id: string; readonly entity_type: string }[]): Seeds {
  const byProbe = new Map<string, Seed[]>()
  for (const row of rows) byProbe.set(row.probe, [...(byProbe.get(row.probe) ?? []), { id: row.id, type: row.entity_type }])
  const saturated = new Set([...byProbe].filter(([, seeds]) => seeds.length > SEEDS_PER_PROBE).map(([probe]) => probe))
  for (const probe of saturated) byProbe.delete(probe)
  return { byProbe, saturated }
}

/**
 * The per-probe window over visible matches: `hits` is a SELECT of (probe, id, seq, entity_type), already filtered by
 * the caller's read checks; each probe keeps its first `SEEDS_PER_PROBE + 1` entities by `seq`.
 */
const perProbe = (hits: string, limitParam: string): string => `
  SELECT probe, id, entity_type FROM (
    SELECT h.probe, h.id, h.entity_type, h.seq, row_number() OVER (PARTITION BY h.probe ORDER BY h.seq) AS rn
      FROM (${hits}) h) r
   WHERE rn <= ${limitParam} ORDER BY seq, probe`

/** Stored names equal to one of `keys` (nameKey form), visible to the caller. */
async function namesEqual(db: Queryable, viewer: Viewer, keys: readonly string[], type: string | undefined): Promise<Seeds> {
  if (keys.length === 0) return NO_SEEDS
  const params: unknown[] = [viewer.tenant, [...new Set(keys)], SEEDS_PER_PROBE + 1]
  const typed = type === undefined ? "" : `AND n.entity_type = $${String(params.push(type))}`
  const spaces = readableSpaceSql(params, viewer, "n.collection_id")
  const visible = visibleEntitySql(params, viewer.scope, "ke")
  const rows = await db.query<{ readonly probe: string; readonly id: string; readonly entity_type: string }>(
    `/* ontology-lookup-names */ ${perProbe(`SELECT DISTINCT n.name_key AS probe, ke.id, ke.seq, ke.entity_type FROM knowledge_entity_names n
       JOIN knowledge_entities ke ON ke.tenant = n.tenant AND ke.id = n.entity_id
      WHERE n.tenant = $1 AND n.name_key = ANY($2::text[]) ${typed} AND ${spaces} AND ${visible}`, "$3")}`,
    params,
  )
  return seedsOf(rows.rows)
}

type KeyProbe = { readonly kind: "contract_no" | "email" | "employee_id" | "policy_no"; readonly values: readonly string[] }

/** Identity keys equal to one of the probes, visible to the caller, per `kind:value`. */
async function keysEqual(db: Queryable, viewer: Viewer, probes: readonly KeyProbe[], type: string | undefined): Promise<Seeds> {
  const wanted = probes.filter((probe) => probe.values.length > 0)
  if (wanted.length === 0) return NO_SEEDS
  const params: unknown[] = [viewer.tenant, SEEDS_PER_PROBE + 1]
  const alternatives = wanted.map((probe) =>
    `(k.key_kind = $${String(params.push(probe.kind))} AND k.key_value = ANY($${String(params.push([...new Set(probe.values)]))}::text[]))`)
  const typed = type === undefined ? "" : `AND k.entity_type = $${String(params.push(type))}`
  const spaces = readableSpaceSql(params, viewer, "k.collection_id")
  const visible = visibleEntitySql(params, viewer.scope, "ke")
  const rows = await db.query<{ readonly probe: string; readonly id: string; readonly entity_type: string }>(
    `/* ontology-lookup-keys */ ${perProbe(`SELECT DISTINCT k.key_kind || ':' || k.key_value AS probe, ke.id, ke.seq, ke.entity_type
       FROM knowledge_entity_keys k JOIN knowledge_entities ke ON ke.tenant = k.tenant AND ke.id = k.entity_id
      WHERE k.tenant = $1 AND (${alternatives.join(" OR ")}) ${typed} AND ${spaces} AND ${visible}`, "$2")}`,
    params,
  )
  return seedsOf(rows.rows)
}

/**
 * Stored names that contain `key` as a piece on word boundaries, of types other than `WHOLE_NAME_TYPES`, visible to the
 * caller. The word-boundary check runs on the rows read, so more rows than `SEEDS_PER_PROBE` refuse the name.
 */
async function namesContaining(db: Queryable, viewer: Viewer, key: string, type: string | undefined): Promise<Seeds> {
  if (!substantialName(key)) return NO_SEEDS
  if (type !== undefined && WHOLE_NAME_TYPES.includes(type)) return NO_SEEDS
  const params: unknown[] = [viewer.tenant, key, SEEDS_PER_PROBE + 1, [...WHOLE_NAME_TYPES]]
  const typed = type === undefined ? "" : `AND n.entity_type = $${String(params.push(type))}`
  const spaces = readableSpaceSql(params, viewer, "n.collection_id")
  const visible = visibleEntitySql(params, viewer.scope, "ke")
  const rows = await db.query<{ readonly id: string; readonly name_key: string; readonly entity_type: string }>(
    `/* ontology-lookup-contained */ SELECT DISTINCT ON (ke.seq, ke.id) ke.id, n.name_key, ke.entity_type FROM knowledge_entity_names n
       JOIN knowledge_entities ke ON ke.tenant = n.tenant AND ke.id = n.entity_id
      WHERE n.tenant = $1 AND strpos(n.name_key, $2) > 0 AND n.name_key <> $2 AND NOT (n.entity_type = ANY($4::text[])) ${typed} AND ${spaces} AND ${visible}
      ORDER BY ke.seq, ke.id LIMIT $3`,
    params,
  )
  if (rows.rows.length > SEEDS_PER_PROBE) return { byProbe: new Map(), saturated: new Set([key]) }
  const seeds = rows.rows.filter((row) => containmentAllowed(key, row.name_key)).map((row) => ({ id: row.id, type: row.entity_type }))
  return { byProbe: new Map(seeds.length === 0 ? [] : [[key, seeds]]), saturated: new Set() }
}

/** Identity-key shapes in a text: contract numbers and policy numbers share one shape (HY-2025-011, POL-FIN-003). */
const keyProbesOf = (text: string): readonly KeyProbe[] => {
  const numbers = contractNumbersIn(text)
  return [
    { kind: "contract_no", values: numbers },
    { kind: "policy_no", values: numbers },
    { kind: "email", values: emailsIn(text) },
    { kind: "employee_id", values: employeeIdsIn(text) },
  ]
}

/**
 * Stored names that start with one of `pieces` and are longer, of types other than `WHOLE_NAME_TYPES`, visible to the
 * caller, per piece. 华东物流 finds 华东物流有限公司; it never finds 东华物流有限公司.
 */
async function namesStartingWith(db: Queryable, viewer: Viewer, pieces: readonly string[], type: string | undefined): Promise<Seeds> {
  const wanted = [...new Set(pieces)].filter((key) => substantialName(key) && [...key].length >= MIN_PREFIX_CHARS).slice(0, MAX_PREFIX_PROBES)
  if (wanted.length === 0 || (type !== undefined && WHOLE_NAME_TYPES.includes(type))) return NO_SEEDS
  const params: unknown[] = [viewer.tenant, wanted, SEEDS_PER_PROBE + 1, [...WHOLE_NAME_TYPES]]
  const typed = type === undefined ? "" : `AND n.entity_type = $${String(params.push(type))}`
  const spaces = readableSpaceSql(params, viewer, "n.collection_id")
  const visible = visibleEntitySql(params, viewer.scope, "ke")
  const rows = await db.query<{ readonly probe: string; readonly id: string; readonly entity_type: string; readonly name_key: string }>(
    `/* ontology-lookup-prefix */ SELECT probe, id, entity_type, name_key FROM (
       SELECT h.*, row_number() OVER (PARTITION BY h.probe ORDER BY h.seq) AS rn FROM (
         SELECT DISTINCT ON (p.piece, ke.id) p.piece AS probe, ke.id, ke.seq, ke.entity_type, n.name_key
           FROM knowledge_entity_names n
           JOIN unnest($2::text[]) AS p(piece) ON starts_with(n.name_key, p.piece) AND n.name_key <> p.piece
           JOIN knowledge_entities ke ON ke.tenant = n.tenant AND ke.id = n.entity_id
          WHERE n.tenant = $1 AND NOT (n.entity_type = ANY($4::text[])) ${typed} AND ${spaces} AND ${visible}
          ORDER BY p.piece, ke.id, n.name_key) h) r
      WHERE rn <= $3 ORDER BY seq, probe`,
    params,
  )
  // The word-boundary check after the window: a probe whose rows ran over the limit is refused whatever passes it.
  const counted = seedsOf(rows.rows)
  const allowed = new Set(rows.rows.filter((row) => containmentAllowed(row.probe, row.name_key)).map((row) => `${row.probe}\u0000${row.id}`))
  const byProbe = new Map([...counted.byProbe].map(([probe, seeds]) => [probe, seeds.filter((seed) => allowed.has(`${probe}\u0000${seed.id}`))] as const)
    .filter(([, seeds]) => seeds.length > 0))
  return { byProbe, saturated: counted.saturated }
}

/**
 * Characters after a name in Han text that end it: grammatical particles, conjunctions and prepositions, which do not
 * continue a name. Any other Han character may (张伟华, 上海市场部): a person's name is then `partial`, and a short prefix
 * of a longer name does not count.
 */
const NAME_ENDS = new Set([..."的之是和与及或跟同在吗呢吧啊了也都被把对给从向等为"])
const HAN_CHAR = /\p{Script=Han}/u

/** Whether the text continues `piece` with a Han character that may belong to a longer name or word. */
function continuesName(chars: readonly string[], piece: Piece): boolean {
  const last = chars[piece.end - 1], next = chars[piece.end]
  return last !== undefined && next !== undefined && HAN_CHAR.test(last) && HAN_CHAR.test(next) && !NAME_ENDS.has(next)
}

type Found = {
  readonly match: LookupMatch
  readonly seeds: readonly Seed[]
  /** The probe reached more entities than could be read: refused, whatever was read. */
  readonly refused?: boolean
  /** Ids among `seeds` found by a person's name that the text continues (`LookedUpEntity.partial`). */
  readonly partial?: ReadonlySet<string>
}

/**
 * The text's stored names and keys, grouped by the name or key that found them. A piece is a hit when it is a stored
 * name, or (failing that) the start of longer stored names; only the longest hit at each place counts.
 */
async function textHits(db: Queryable, viewer: Viewer, text: string, type: string | undefined): Promise<readonly Found[]> {
  const probes = dictionaryProbes(text)
  const pieceKeys = probes.pieces.map((piece) => piece.key)
  // The route shares one transaction connection and checks for cancellation between reads.
  const names = await namesEqual(db, viewer, pieceKeys, type)
  const prefixes = await namesStartingWith(db, viewer, pieceKeys, type)
  const keys = await keysEqual(db, viewer, [
    { kind: "contract_no", values: probes.contractNos },
    { kind: "policy_no", values: probes.contractNos },
    { kind: "email", values: probes.emails },
    { kind: "employee_id", values: probes.employeeIds },
  ], type)
  const exact = new Set([...names.byProbe.keys(), ...names.saturated])
  const prefixKeys = new Set([...prefixes.byProbe.keys(), ...prefixes.saturated])
  const chars = [...nameKey(text)]
  // A short piece starts a longer name only where the text does not run on past it (上海市 in 上海市场部 does not).
  const isHit = (piece: Piece): boolean => exact.has(piece.key)
    || (prefixKeys.has(piece.key) && ([...piece.key].length >= OPEN_PREFIX_CHARS || !continuesName(chars, piece)))
  const kept = maximalHits(probes.pieces.filter(isHit)).toSorted((a, b) => a.start - b.start)
  const out: Found[] = []
  // Contract and policy numbers share a shape: one number found as both kinds is one probe.
  const byValue = new Map<string, Found>()
  for (const [probe, seeds] of keys.byProbe) {
    const value = probe.slice(probe.indexOf(":") + 1)
    const known = byValue.get(value)
    byValue.set(value, { match: "text", seeds: [...(known?.seeds ?? []), ...seeds], ...(known?.refused === true ? { refused: true } : {}) })
  }
  for (const probe of keys.saturated) byValue.set(probe.slice(probe.indexOf(":") + 1), { match: "text", seeds: [], refused: true })
  out.push(...byValue.values())
  const pieces = new Map<string, Piece[]>()
  for (const piece of kept) pieces.set(piece.key, [...(pieces.get(piece.key) ?? []), piece])
  for (const [key, places] of pieces) {
    // A piece that is a stored name is that name; only a piece that is none is looked at as the start of longer ones.
    const isExact = exact.has(key)
    const source = isExact ? names : prefixes
    if (source.saturated.has(key)) { out.push({ match: "text", seeds: [], refused: true }); continue }
    const seeds = source.byProbe.get(key) ?? []
    // A person's name continued by the text at every place it occurs (张伟 in 张伟华…) may be a piece of another name.
    const partial = places.every((piece) => continuesName(chars, piece))
      ? new Set(seeds.filter((seed) => WHOLE_NAME_TYPES.includes(seed.type)).map((seed) => seed.id)) : undefined
    out.push({ match: isExact ? "text" : "contained", seeds, ...(partial === undefined || partial.size === 0 ? {} : { partial }) })
  }
  return out.slice(0, MAX_TEXT_HITS)
}

/**
 * The identity groups of every probe's seeds. One read when all seeds fit in `VIEW_GROUP_CAP`; otherwise one per probe,
 * so a probe with many seeds cannot push another probe's seeds out of the candidate set.
 */
async function identitiesOf(db: Queryable, viewer: Viewer, found: readonly Found[]): Promise<(hit: Found) => ViewerIdentity | undefined> {
  const all = [...new Set(found.flatMap((hit) => hit.seeds.map((seed) => seed.id)))]
  if (all.length === 0) return () => undefined
  if (all.length <= VIEW_GROUP_CAP) {
    const shared = await loadViewerIdentity(db, viewer.tenant, viewer.scope, all)
    return () => shared
  }
  const each = new Map<Found, ViewerIdentity>()
  for (const hit of found) {
    if (hit.seeds.length > 0) each.set(hit, await loadViewerIdentity(db, viewer.tenant, viewer.scope, hit.seeds.map((seed) => seed.id)))
  }
  return (hit) => each.get(hit)
}

/**
 * The entities `query` names, as the caller sees them: at most `LOOKUP_ENTITY_LIMIT`, names first in the order given,
 * then the task text's hits. Never throws for a name it cannot resolve: such a name adds nothing.
 *
 * The group limit counts identity groups, after grouping: a probe is refused when it reaches more than
 * `MAX_GROUPS_PER_NAME` groups, when it reached more entities than `SEEDS_PER_PROBE`, or when the identity read could
 * not take all of its seeds (`VIEW_GROUP_CAP`). A probe is never answered from a part of what it reached.
 */
export async function lookupEntities(db: Queryable, viewer: Viewer, query: LookupQuery): Promise<LookupOutcome> {
  const found: Found[] = []
  // The window in namesEqual is per probe. Batch the read but keep the caller's order and each probe's refusal.
  const names = [...new Set(query.names.map((raw) => raw.trim()).filter((raw) => raw !== ""))]
    .map((name) => ({ name, key: nameKey(name) })).filter(({ key }) => key !== "")
  const byName = await namesEqual(db, viewer, names.map(({ key }) => key), query.type)
  for (const { name, key } of names) {
    const byKey = await keysEqual(db, viewer, keyProbesOf(name), query.type)
    const exact = [...(byName.byProbe.get(key) ?? []), ...[...byKey.byProbe.values()].flat()]
    if (byName.saturated.has(key) || byKey.saturated.size > 0) { found.push({ match: "exact", seeds: [], refused: true }); continue }
    if (exact.length > 0) { found.push({ match: "exact", seeds: exact }); continue }
    const contained = await namesContaining(db, viewer, key, query.type)
    if (contained.saturated.size > 0) found.push({ match: "contained", seeds: [], refused: true })
    else {
      const seeds = contained.byProbe.get(key) ?? []
      if (seeds.length > 0) found.push({ match: "contained", seeds })
    }
  }
  if (query.text !== undefined && query.text.trim() !== "") found.push(...await textHits(db, viewer, query.text, query.type))
  const identityOf = await identitiesOf(db, viewer, found)
  const picked: { root: string; match: LookupMatch; ambiguous: boolean; partial: boolean; identity: ViewerIdentity }[] = []
  let ambiguousProbes = 0, refusedProbes = 0
  for (const hit of found) {
    if (hit.refused === true) { refusedProbes += 1; continue }
    const identity = identityOf(hit)
    if (identity === undefined) continue
    const candidates = new Set(identity.candidates)
    // Seeds were visible when read in this transaction: one missing from the candidates was cut by the group cap.
    if (hit.seeds.some((seed) => !candidates.has(seed.id))) { refusedProbes += 1; continue }
    const rootOf = (id: string): string => identity.groupOf.get(id) ?? id
    const roots = [...new Set(hit.seeds.map((seed) => rootOf(seed.id)))]
    if (roots.length === 0) continue
    if (roots.length > MAX_GROUPS_PER_NAME) { refusedProbes += 1; continue }
    const ambiguous = roots.length > 1
    if (ambiguous) ambiguousProbes += 1
    // A group is partial only when every seed of it this probe found is partial.
    const partialRoots = new Set(roots.filter((root) => hit.partial !== undefined
      && hit.seeds.filter((seed) => rootOf(seed.id) === root).every((seed) => hit.partial?.has(seed.id) === true)))
    for (const root of roots) {
      const known = picked.find((entity) => entity.root === root)
      if (known === undefined) picked.push({ root, match: hit.match, ambiguous, partial: partialRoots.has(root), identity })
      else {
        if (ambiguous) known.ambiguous = true
        // Found whole by another probe (a quoted or planner name, a key): not partial.
        if (!partialRoots.has(root)) known.partial = false
      }
    }
  }
  const chosen = picked.slice(0, LOOKUP_ENTITY_LIMIT)
  const rows = await entityRows(db, viewer.tenant, chosen.map((entity) => entity.root))
  return {
    entities: chosen.map((entity) => ({
      id: entity.root, kind: rows.get(entity.root)?.entity_type ?? "", name: rows.get(entity.root)?.display_name ?? "",
      members: entity.identity.groups.find((group) => group.id === entity.root)?.members.length ?? 1,
      match: entity.match, ambiguous: entity.ambiguous, partial: entity.partial,
    })),
    ambiguousProbes, refusedProbes,
  }
}
