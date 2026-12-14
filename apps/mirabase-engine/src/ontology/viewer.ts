import type { Queryable } from "../db/db-contract.js"
import type { AuthContext } from "../access/auth/index.js"
import { selectVisibleSpaceIds } from "../access/tenant-scope.js"
import { entryVisibility } from "../entries/entry-store.js"
import { visibleEntitySql, type EntryScope } from "./identity-store.js"

/**
 * The readability primitive of the ontology layer (ontology design P0b, sections 9.1 to 9.3). One rule
 * for every read: an output exists for a caller only if every source it is derived from is readable by that caller now,
 * and current. Every query of `card.ts` joins these fragments before its `LIMIT`, so a row the caller cannot read never
 * takes a place, a count or an ordering position.
 *
 * - `entryScopeOf`: the caller's read predicate over `entries`, the same as `readableEntrySql` of the memory routes
 *   (`entryVisibility`: Space membership and Space-bound keys, delegated MCP Space bounds, read roots, metadata scope,
 *   private agent memory). Knowledge is a developer API surface, so the read root always applies (`path_scoped`):
 *   narrowing never widens.
 * - `visibleEntitySql` (`identity-store.ts`): a local entity is visible when it is active, its entry passes the scope,
 *   is neither in the trash nor purged, its current version is published and indexed (a held proposal version hides it
 *   from everyone, its author included), and the entity has a mention in that version.
 * - `usableClaimSql`: a claim is usable when it is open, accepted, not rejected by the owner, verified unless unverified
 *   claims are asked for (section 10), its subject and object are visible, and some evidence set has every item in the
 *   entry's current version. Claims and evidence are single-entry, so every claim about a visible entity comes from a
 *   readable entry: hidden claims cannot crowd a per-entity limit.
 * - `readableSpaces`: the Space ids the caller can read at all; candidate lookups by name are restricted to them, so
 *   rows in Spaces the caller cannot read are not even scanned.
 */

export type Viewer = {
  readonly tenant: string
  readonly scope: EntryScope
  /** The Spaces the caller can read at all; absent: not restricted beyond `scope` (tests and the operator form). */
  readonly spaceIds?: readonly string[]
}

const developerAuth = (auth: AuthContext): AuthContext => (auth.path_scoped === true ? auth : { ...auth, path_scoped: true as const })

/** The caller's read predicate over an `entries` row, built from the caller's own credentials. */
export function entryScopeOf(auth: AuthContext): EntryScope {
  const scoped = developerAuth(auth)
  return {
    sql: (params, alias) => {
      const visibility = entryVisibility(params, scoped)
      return `${alias}.id IN (SELECT e.id ${visibility.from} WHERE ${visibility.where.join(" AND ")})`
    },
  }
}

/** The Space ids the caller can read. */
export function readableSpaces(db: Queryable, auth: AuthContext): Promise<readonly string[]> {
  return selectVisibleSpaceIds(db, developerAuth(auth))
}

/** The viewer of one request: its tenant, read predicate and readable Spaces. */
export async function viewerOf(db: Queryable, auth: AuthContext): Promise<Viewer> {
  return { tenant: auth.tenant_id, scope: entryScopeOf(auth), spaceIds: await readableSpaces(db, auth) }
}

export type UsableOptions = {
  /** Serve unverified claims too (default true, section 10). */
  readonly includeUnverified?: boolean
}

/**
 * SQL: the knowledge claim under `alias` is usable by the caller. Appends to `params`; `$1` must be the tenant. The
 * evidence condition: among the claim's evidence sets, one whose every item is in the claim's entry at the entry's
 * current version.
 */
export function usableClaimSql(params: unknown[], viewer: Viewer, alias: string, options: UsableOptions = {}): string {
  const subject = visibleEntitySql(params, viewer.scope, "us_s")
  const object = visibleEntitySql(params, viewer.scope, "us_o")
  const verified = options.includeUnverified === false ? `AND ${alias}.review_state = 'confirmed'` : ""
  return `${alias}.tenant = $1 AND ${alias}.recorded_to IS NULL AND ${alias}.validation_status = 'accepted'
      AND ${alias}.review_state IS DISTINCT FROM 'rejected' ${verified}
      AND EXISTS (SELECT 1 FROM knowledge_entities us_s WHERE us_s.tenant = ${alias}.tenant AND us_s.id = ${alias}.subject_entity_id AND ${subject})
      AND (${alias}.object_entity_id IS NULL
        OR EXISTS (SELECT 1 FROM knowledge_entities us_o WHERE us_o.tenant = ${alias}.tenant AND us_o.id = ${alias}.object_entity_id AND ${object}))
      AND EXISTS (
        SELECT 1 FROM knowledge_claim_evidence us_ev
          JOIN entries us_e ON us_e.tenant = us_ev.tenant AND us_e.id = ${alias}.entry_id
         WHERE us_ev.tenant = ${alias}.tenant AND us_ev.claim_id = ${alias}.id
         GROUP BY us_ev.set_no
        HAVING bool_and(us_ev.entry_id = us_e.id AND us_ev.version_id IS NOT DISTINCT FROM us_e.current_version_id))`
}

/** SQL: restricts the column `column` (a Space id) to the viewer's readable Spaces, when they are known. */
export function readableSpaceSql(params: unknown[], viewer: Viewer, column: string): string {
  if (viewer.spaceIds === undefined) return "TRUE"
  return `${column} = ANY($${String(params.push([...viewer.spaceIds]))}::text[])`
}

/**
 * The viewer of one request narrowed to `spaceIds` (the Spaces the request selected, or the one Space a read names):
 * the read predicate additionally requires the entry to be in one of them. Narrowing only: a Space the caller cannot
 * read stays unreadable.
 */
export async function viewerWithin(db: Queryable, auth: AuthContext, spaceIds: readonly string[]): Promise<Viewer> {
  const allowed = new Set(spaceIds)
  return {
    tenant: auth.tenant_id,
    spaceIds: (await readableSpaces(db, auth)).filter((space) => allowed.has(space)),
    scope: entryScopeWithin(auth, spaceIds),
  }
}

/** Use the identical entry predicate when a final source check needs no independent list of Space ids. */
export function entryScopeWithin(auth: AuthContext, spaceIds: readonly string[]): EntryScope {
  const base = entryScopeOf(auth)
  return {
    sql: (params, alias) => {
      const visible = base.sql(params, alias)
      return `(${visible} AND ${alias}.collection_id = ANY($${String(params.push([...spaceIds]))}::text[]))`
    },
  }
}
