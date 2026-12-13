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

/** The caller's read predicate over an `entries` row. `params` is appended to in place. */
export type EntryScope = {
  readonly sql: (params: unknown[], entryAlias: string) => string
}

/** SQL: the local entity under `alias` is visible under `scope`. Appends to `params`; `$1` must be the tenant. */
export function visibleEntitySql(params: unknown[], scope: EntryScope, alias: string): string {
  return `${alias}.tenant = $1 AND ${alias}.status = 'active' AND EXISTS (
      SELECT 1 FROM entries vis_e
        JOIN versions vis_v ON vis_v.id = vis_e.current_version_id AND vis_v.entry_id = vis_e.id
       WHERE vis_e.tenant = ${alias}.tenant AND vis_e.id = ${alias}.entry_id
         AND vis_e.deleted = FALSE AND vis_e.deletion_mode IS DISTINCT FROM 'purge'
         AND vis_v.status = 'published' AND vis_v.index_state = 'indexed'
         AND EXISTS (SELECT 1 FROM knowledge_entity_mentions vis_m
                      WHERE vis_m.tenant = ${alias}.tenant AND vis_m.entity_id = ${alias}.id AND vis_m.version_id = vis_e.current_version_id)
         AND ${scope.sql(params, "vis_e")})`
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

type CandidateRow = { readonly id: string; readonly entity_type: string; readonly seq: string | number }
type NameRow = { readonly entity_id: string; readonly kind: IdentityName["kind"]; readonly name_key: string; readonly defined_for: string | null }
type KeyRow = { readonly entity_id: string; readonly key_kind: IdentityKeyKind; readonly key_value: string }
type AssertionRow = { readonly kind: ManualDecision["kind"]; readonly subject_entity_id: string; readonly object_entity_id: string }

/** Names, keys and the manual decisions among the given (already visible) entities. */
async function candidatesOf(db: Queryable, tenant: string, ids: readonly string[]): Promise<{ candidates: IdentityCandidate[]; manual: ManualDecision[] }> {
  const [entities, names, keys, assertions] = await Promise.all([
    db.query<CandidateRow>("SELECT id, entity_type, seq FROM knowledge_entities WHERE tenant = $1 AND id = ANY($2::text[])", [tenant, ids]),
    db.query<NameRow>("SELECT entity_id, kind, name_key, defined_for FROM knowledge_entity_names WHERE tenant = $1 AND entity_id = ANY($2::text[])", [tenant, ids]),
    db.query<KeyRow>("SELECT entity_id, key_kind, key_value FROM knowledge_entity_keys WHERE tenant = $1 AND entity_id = ANY($2::text[])", [tenant, ids]),
    db.query<AssertionRow>(
      `SELECT kind, subject_entity_id, object_entity_id FROM knowledge_entity_assertions
        WHERE tenant = $1 AND status = 'active' AND subject_entity_id = ANY($2::text[]) AND object_entity_id = ANY($2::text[])`,
      [tenant, ids],
    ),
  ])
  const candidates = entities.rows.map((row): IdentityCandidate => ({
    id: row.id, type: row.entity_type, seq: Number(row.seq),
    names: names.rows.filter((name) => name.entity_id === row.id)
      .map((name) => ({ kind: name.kind, nameKey: name.name_key, ...(name.defined_for === null ? {} : { definedFor: name.defined_for }) })),
    keys: keys.rows.filter((key) => key.entity_id === row.id).map((key) => ({ kind: key.key_kind, value: key.key_value })),
  }))
  const manual = assertions.rows.map((row): ManualDecision => ({ kind: row.kind, subject: row.subject_entity_id, object: row.object_entity_id }))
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
