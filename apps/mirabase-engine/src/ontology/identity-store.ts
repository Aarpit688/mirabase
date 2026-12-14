import type { Queryable } from "../db/db-contract.js"
import { resolveIdentity, type IdentityCandidate, type IdentityName, type IdentityResult, type ManualDecision } from "./identity.js"
import type { IdentityKeyKind } from "./model.js"

/**
 * Loads the candidate set of the read-time identity rules for one caller (ontology design P0b, sections
 * 3.3, 9.3 and 9.4) and groups it with `identity.ts`.
 *
 * Every query joins visibility before its `LIMIT`, so hidden rows never take a place: a local entity is visible when it
 * is active, its entry is not in the trash or purged, the entry's current version is published and indexed, the entity
 * has a mention in that version, and the caller's `EntryScope` admits the entry. The scope is the caller's read
 * predicate over `entries` (Space membership, read roots, tag scope, private memory); this module never decides it.
 *
 * Expansion: the seeds, then up to `EXPANSION_ROUNDS` rounds that fetch visible entities sharing an identity key, a
 * `legal` name, a definition (`defined` name against a plain name) or an active manual decision with the current set.
 * The set stops at `VIEW_GROUP_CAP` entities in `seq` order and is then marked `truncated`.
 */

export const VIEW_GROUP_CAP = 64
export const EXPANSION_ROUNDS = 3

const cardIds = Symbol("visible card entities")

/** The caller's read predicate over an `entries` row. `params` is appended to in place. */
export type EntryScope = {
  /** Present only in the callback of withCardScope. */
  readonly [cardIds]?: readonly string[]
  readonly sql: (params: unknown[], entryAlias: string) => string
}

/** SQL: the local entity under `alias` is visible under `scope`. Appends to `params`; `$1` must be the tenant. */
export function visibleEntitySql(params: unknown[], scope: EntryScope, alias: string): string {
  const ids = scope[cardIds]
  if (ids !== undefined) {
    return `${alias}.tenant = $1 AND ${alias}.status = 'active' AND ${alias}.id = ANY($${String(params.push(ids))}::text[])`
  }
  return `${alias}.tenant = $1 AND ${alias}.status = 'active' AND EXISTS (
      SELECT 1 FROM entries vis_e
        JOIN versions vis_v ON vis_v.id = vis_e.current_version_id AND vis_v.entry_id = vis_e.id
       WHERE vis_e.tenant = ${alias}.tenant AND vis_e.id = ${alias}.entry_id
         AND vis_e.deleted = FALSE AND vis_e.deletion_mode IS DISTINCT FROM 'purge'
         AND vis_e.memory_exclude = FALSE AND vis_e.superseded_by IS NULL
         AND vis_v.status = 'published' AND vis_v.index_state = 'indexed'
         AND EXISTS (SELECT 1 FROM knowledge_entity_mentions vis_m
                      WHERE vis_m.tenant = ${alias}.tenant AND vis_m.entity_id = ${alias}.id AND vis_m.version_id = vis_e.current_version_id)
         AND ${scope.sql(params, "vis_e")})`
}

/**
 * A route can test the same entry permissions dozens of times across name, identity and claim reads. For small
 * graphs only, resolve the complete set of visible entities for this request and transaction. Over the cap use
 * the original SQL predicate everywhere. No partial list and no reuse across viewers or requests.
 *
 * Recheck the original predicate and version of every dependency before returning even the ambiguity counts.
 * This supplements the context compiler's final check of the sources of the rendered lines.
 */
const CARD_ENTITY_LIMIT = 128

export async function withCardScope<T>(
  tx: Queryable, tenant: string, scope: EntryScope, run: (bound: EntryScope) => Promise<T>,
): Promise<T | undefined> {
  const read = async (ids?: readonly string[]) => {
    const params: unknown[] = [tenant]
    const visible = visibleEntitySql(params, scope, "ke")
    const within = ids === undefined ? "" : `AND ke.id = ANY($${String(params.push(ids))}::text[])`
    const rows = await tx.query<{ readonly id: string; readonly version_id: string; readonly space_id: string }>(
      `/* ontology-card-sources */ SELECT ke.id, src.current_version_id AS version_id, src.collection_id AS space_id
         FROM knowledge_entities ke JOIN entries src ON src.tenant = ke.tenant AND src.id = ke.entry_id
        WHERE ${visible} ${within}
        LIMIT ${String(CARD_ENTITY_LIMIT + 1)}`, params,
    )
    return rows.rows
  }
  const sources = await read()
  if (sources.length > CARD_ENTITY_LIMIT) return run(scope)
  if (sources.length === 0) return undefined
  const byId = new Map(sources.map((row) => [row.id, row]))
  const ids = [...byId.keys()]
  const result = await run({ sql: scope.sql, [cardIds]: ids })
  const current = await read(ids)
  if (current.length !== sources.length || current.some((row) => {
    const before = byId.get(row.id)
    return before?.version_id !== row.version_id || before.space_id !== row.space_id
  })) return undefined
  return result
}

/** The ids among `ids` that are visible to the caller, in `seq` order. */
export async function visibleEntityIds(db: Queryable, tenant: string, scope: EntryScope, ids: readonly string[]): Promise<readonly string[]> {
  if (ids.length === 0) return []
  const params: unknown[] = [tenant, [...new Set(ids)]]
  const visible = visibleEntitySql(params, scope, "ke")
  const rows = await db.query<{ readonly id: string }>(
    `SELECT ke.id FROM knowledge_entities ke WHERE ke.id = ANY($2::text[]) AND ${visible} ORDER BY ke.seq`, params,
  )
  return rows.rows.map((row) => row.id)
}

async function expansion(db: Queryable, tenant: string, scope: EntryScope, current: readonly string[], room: number): Promise<readonly string[]> {
  const params: unknown[] = [tenant, current, room]
  const visible = visibleEntitySql(params, scope, "ke")
  const rows = await db.query<{ readonly id: string }>(
    `SELECT ke.id FROM knowledge_entities ke
      WHERE NOT (ke.id = ANY($2::text[])) AND ${visible}
        AND (
          EXISTS (SELECT 1 FROM knowledge_entity_keys k1
                    JOIN knowledge_entity_keys k0
                      ON k0.tenant = k1.tenant AND k0.entity_type = k1.entity_type AND k0.key_kind = k1.key_kind AND k0.key_value = k1.key_value
                   WHERE k1.tenant = ke.tenant AND k1.entity_id = ke.id AND k0.entity_id = ANY($2::text[]))
          OR EXISTS (SELECT 1 FROM knowledge_entity_names n1
                       JOIN knowledge_entity_names n0 ON n0.tenant = n1.tenant AND n0.entity_type = n1.entity_type
                      WHERE n1.tenant = ke.tenant AND n1.entity_id = ke.id AND n0.entity_id = ANY($2::text[])
                        AND ((n1.kind = 'legal' AND n0.kind = 'legal' AND n1.name_key = n0.name_key)
                          OR (n0.kind = 'defined' AND n1.kind <> 'defined' AND (n1.name_key = n0.name_key OR n1.name_key = n0.defined_for))
                          OR (n1.kind = 'defined' AND n0.kind <> 'defined' AND (n0.name_key = n1.name_key OR n0.name_key = n1.defined_for))))
          OR EXISTS (SELECT 1 FROM knowledge_entity_assertions a
                      WHERE a.tenant = ke.tenant AND a.status = 'active'
                        AND ((a.subject_entity_id = ke.id AND a.object_entity_id = ANY($2::text[]))
                          OR (a.object_entity_id = ke.id AND a.subject_entity_id = ANY($2::text[]))))
        )
      ORDER BY ke.seq LIMIT $3`,
    params,
  )
  return rows.rows.map((row) => row.id)
}

type CandidateRow = { readonly id: string; readonly value: string } & (
  | { readonly part: "entity"; readonly kind: string }
  | { readonly part: "name"; readonly kind: IdentityName["kind"]; readonly defined_for: string | null }
  | { readonly part: "key"; readonly kind: IdentityKeyKind }
  | { readonly part: "assertion"; readonly kind: ManualDecision["kind"] }
)

/**
 * One round trip for at most VIEW_GROUP_CAP visible entities. UNION ALL keeps the row count additive even when
 * an entity has many names and keys. All keys matter to identity matching and vetoes, so none are cut off.
 */
async function candidatesOf(db: Queryable, tenant: string, ids: readonly string[]): Promise<{ candidates: IdentityCandidate[]; manual: ManualDecision[] }> {
  if (ids.length === 0) return { candidates: [], manual: [] }
  const result = await db.query<CandidateRow>(
    `/* ontology-identity-candidates */
     SELECT 'entity' AS part, id, entity_type AS kind, seq::text AS value, NULL::text AS defined_for
       FROM knowledge_entities WHERE tenant = $1 AND id = ANY($2::text[])
     UNION ALL
     SELECT 'name', entity_id, kind, name_key, defined_for
       FROM knowledge_entity_names WHERE tenant = $1 AND entity_id = ANY($2::text[])
     UNION ALL
     SELECT 'key', entity_id, key_kind, key_value, NULL
       FROM knowledge_entity_keys WHERE tenant = $1 AND entity_id = ANY($2::text[])
     UNION ALL
     SELECT 'assertion', subject_entity_id, kind, object_entity_id, NULL
       FROM knowledge_entity_assertions
      WHERE tenant = $1 AND status = 'active' AND subject_entity_id = ANY($2::text[]) AND object_entity_id = ANY($2::text[])`,
    [tenant, ids],
  )
  const candidates: IdentityCandidate[] = []
  const manual: ManualDecision[] = []
  for (const [id, parts] of Map.groupBy(result.rows, (row) => row.id)) {
    const entity = parts.find((row) => row.part === "entity")
    if (entity === undefined) continue
    const names: IdentityName[] = []
    const keys: { kind: IdentityKeyKind; value: string }[] = []
    for (const row of parts) {
      if (row.part === "name") names.push({ kind: row.kind, nameKey: row.value, ...(row.defined_for === null ? {} : { definedFor: row.defined_for }) })
      if (row.part === "key") keys.push({ kind: row.kind, value: row.value })
      if (row.part === "assertion") manual.push({ kind: row.kind, subject: id, object: row.value })
    }
    candidates.push({ id, type: entity.kind, seq: Number(entity.value), names, keys })
  }
  return { candidates, manual }
}

export type ViewerIdentity = IdentityResult & {
  /** Every candidate considered, in `seq` order. */
  readonly candidates: readonly string[]
  /** The candidate set reached `VIEW_GROUP_CAP` (or the expansion rounds ran out while it still grew). */
  readonly truncated: boolean
}

/**
 * The identity groups around `seeds` as the caller sees them. Seeds the caller cannot see are dropped silently: the
 * result is then the same as if they did not exist.
 */
export async function loadViewerIdentity(db: Queryable, tenant: string, scope: EntryScope, seeds: readonly string[]): Promise<ViewerIdentity> {
  let current = [...(await visibleEntityIds(db, tenant, scope, seeds))].slice(0, VIEW_GROUP_CAP)
  let truncated = false
  for (let round = 0; round < EXPANSION_ROUNDS && current.length > 0; round += 1) {
    const room = VIEW_GROUP_CAP - current.length
    if (room <= 0) { truncated = true; break }
    const found = await expansion(db, tenant, scope, current, room + 1)
    if (found.length === 0) break
    if (found.length > room) truncated = true
    current = [...current, ...found.slice(0, room)]
    if (round === EXPANSION_ROUNDS - 1 && found.length > 0) {
      // The last round still found something: there may be more beyond it.
      const more = await expansion(db, tenant, scope, current, 1)
      if (more.length > 0) truncated = true
    }
  }
  const { candidates, manual } = await candidatesOf(db, tenant, current)
  const result = resolveIdentity(candidates, manual)
  return { ...result, candidates: candidates.toSorted((a, b) => a.seq - b.seq).map((candidate) => candidate.id), truncated }
}
