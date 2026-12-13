import type { Transaction } from "../db/db-contract.js"
import { guardTenantLifecycleWrite } from "../db/tenant-lifecycle-fence.js"
import { EngineError } from "../engine-error.js"
import { newAssertionId } from "./ids.js"
import { loadViewerIdentity, visibleEntityIds, type EntryScope } from "./identity-store.js"
import type { IdentityGroup } from "./identity.js"

/**
 * The owner's manual identity decisions (ontology design P0b, sections 8.4 and 9.8): `merge`, `notSame`
 * and `split`. Reversible: nothing is deleted. Each decision is a row of `knowledge_entity_assertions` that names who
 * decided it, when and why (`principal_id`, `recorded_at`, `note`); undoing a decision sets `status = 'reverted'`,
 * `reverted_at` and `reverted_reason` (`<command> by <principal>`) and writes the opposite decision as a new row, so the
 * table is the audit record of every merge and split.
 *
 * Order of checks, the same for every command and every id argument:
 *
 * 1. `authorize` before any lookup (the tenant owner, `knowledge:manage`, not an agent key). Failure: 403 with the same
 *    body whatever the ids are. The caller supplies the check; until the team feature exists it is the tenant owner.
 * 2. Visibility of every id under the caller's `scope`. Not visible: 404 `not_found` "Entity not found", identical to an
 *    unknown id; nothing is written.
 * 3. Validation against the caller's own view (the two ids must be of one type).
 * 4. The write, under the tenant lifecycle lock in shared mode.
 *
 * A command acts on the caller's own grouping: a merge joins every visible member of one group to every visible member
 * of the other, pairwise, so for any other viewer the edge between two members both visible to them exists whatever else
 * they can or cannot read. Nothing hidden from the caller is touched, counted or returned.
 */

export type OwnerCommandContext = {
  readonly tenant: string
  /** The principal deciding; recorded on every assertion it writes or reverts. */
  readonly principalId: string
  /** Step 1: the caller may make identity decisions in this tenant. Runs before any lookup. */
  readonly authorize: (tx: Transaction) => Promise<boolean>
  /** The caller's read predicate over entries. */
  readonly scope: EntryScope
  readonly note?: string
}

export type CommandResult = {
  /** The groups of the touched entities after the command, as the caller sees them (visible ids only). */
  readonly groups: readonly IdentityGroup[]
  readonly written: number
  readonly reverted: number
}

const forbidden = (): EngineError => new EngineError("forbidden", 403, "Only the tenant owner can make identity decisions")
const entityNotFound = (): EngineError => new EngineError("not_found", 404, "Entity not found", "entity_id")

async function checked(tx: Transaction, context: OwnerCommandContext, ids: readonly string[]): Promise<void> {
  if (!(await context.authorize(tx))) throw forbidden()
  const visible = new Set(await visibleEntityIds(tx, context.tenant, context.scope, ids))
  for (const id of ids) if (!visible.has(id)) throw entityNotFound()
}

async function typesOf(tx: Transaction, tenant: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
  const rows = await tx.query<{ readonly entity_type: string }>(
    "SELECT DISTINCT entity_type FROM knowledge_entities WHERE tenant = $1 AND id = ANY($2::text[])", [tenant, ids],
  )
  return new Set(rows.rows.map((row) => row.entity_type))
}

function groupOf(identity: Awaited<ReturnType<typeof loadViewerIdentity>>, id: string): readonly string[] {
  const root = identity.groupOf.get(id)
  return identity.groups.find((group) => group.id === root)?.members ?? [id]
}

function pairs(left: readonly string[], right: readonly string[]): { subjects: string[]; objects: string[] } {
  const subjects: string[] = [], objects: string[] = []
  for (const a of left) for (const b of right) {
    if (a === b) continue
    subjects.push(a < b ? a : b)
    objects.push(a < b ? b : a)
  }
  return { subjects, objects }
}

async function revert(
  tx: Transaction, context: OwnerCommandContext, kind: "same_as" | "different_from", list: { subjects: string[]; objects: string[] }, command: string,
): Promise<number> {
  if (list.subjects.length === 0) return 0
  const rows = await tx.query<{ readonly id: string }>(
    `UPDATE knowledge_entity_assertions a SET status = 'reverted', reverted_at = now(), reverted_reason = $5
       FROM unnest($3::text[], $4::text[]) AS p(subject, object)
      WHERE a.tenant = $1 AND a.kind = $2 AND a.status = 'active' AND a.subject_entity_id = p.subject AND a.object_entity_id = p.object
      RETURNING a.id`,
    [context.tenant, kind, list.subjects, list.objects, `${command} by ${context.principalId}`],
  )
  return rows.rows.length
}

async function assert(
  tx: Transaction, context: OwnerCommandContext, kind: "same_as" | "different_from", list: { subjects: string[]; objects: string[] },
): Promise<number> {
  if (list.subjects.length === 0) return 0
  const ids = list.subjects.map(() => newAssertionId())
  const rows = await tx.query<{ readonly id: string }>(
    `INSERT INTO knowledge_entity_assertions (id, tenant, kind, subject_entity_id, object_entity_id, principal_id, note)
     SELECT p.id, $1, $2, p.subject, p.object, $6, $7 FROM unnest($3::text[], $4::text[], $5::text[]) AS p(subject, object, id)
     ON CONFLICT (tenant, kind, subject_entity_id, object_entity_id) WHERE status = 'active' DO NOTHING
     RETURNING id`,
    [context.tenant, kind, list.subjects, list.objects, ids, context.principalId, context.note ?? null],
  )
  return rows.rows.length
}

async function groupsAfter(tx: Transaction, context: OwnerCommandContext, ids: readonly string[]): Promise<readonly IdentityGroup[]> {
  const identity = await loadViewerIdentity(tx, context.tenant, context.scope, ids)
  const roots = new Set(ids.map((id) => identity.groupOf.get(id)))
  return identity.groups.filter((group) => roots.has(group.id))
}

/** `merge A B`: A's group and B's group are one for the caller, and for every viewer who can see members of both. */
export async function mergeEntities(tx: Transaction, context: OwnerCommandContext, a: string, b: string): Promise<CommandResult> {
  await checked(tx, context, [a, b])
  if ((await typesOf(tx, context.tenant, [a, b])).size !== 1) throw new EngineError("validation_error", 422, "Only entities of one type can be merged", "other_id")
  await guardTenantLifecycleWrite(tx, context.tenant)
  const identity = await loadViewerIdentity(tx, context.tenant, context.scope, [a, b])
  const list = pairs(groupOf(identity, a), groupOf(identity, b))
  const reverted = await revert(tx, context, "different_from", list, "merge")
  const written = await assert(tx, context, "same_as", list)
  return { groups: await groupsAfter(tx, context, [a, b]), written, reverted }
}

/** `not-same A B`: no rule joins A's group and B's group again for any viewer who sees both; a manual merge is undone. */
export async function markNotSame(tx: Transaction, context: OwnerCommandContext, a: string, b: string): Promise<CommandResult> {
  await checked(tx, context, [a, b])
  if ((await typesOf(tx, context.tenant, [a, b])).size !== 1) throw new EngineError("validation_error", 422, "Only entities of one type can be told apart", "other_id")
  await guardTenantLifecycleWrite(tx, context.tenant)
  const identity = await loadViewerIdentity(tx, context.tenant, context.scope, [a, b])
  const left = groupOf(identity, a), right = groupOf(identity, b)
  const shared = new Set(left.filter((id) => right.includes(id)))
  // Already one group: split the two named entities apart; otherwise every pair across the two groups.
  const list = shared.size > 0 ? pairs([a], [b]) : pairs(left, right)
  const reverted = await revert(tx, context, "same_as", list, "not-same")
  const written = await assert(tx, context, "different_from", list)
  return { groups: await groupsAfter(tx, context, [a, b]), written, reverted }
}

/**
 * `split A`: A leaves its group. The caller's manual `same_as` between A and the rest of the group are reverted and a
 * manual `different_from` is written between A and every other visible member, so rules no longer join them either.
 */
export async function splitEntity(tx: Transaction, context: OwnerCommandContext, a: string): Promise<CommandResult> {
  await checked(tx, context, [a])
  await guardTenantLifecycleWrite(tx, context.tenant)
  const identity = await loadViewerIdentity(tx, context.tenant, context.scope, [a])
  const others = groupOf(identity, a).filter((id) => id !== a)
  const list = pairs([a], others)
  const reverted = await revert(tx, context, "same_as", list, "split")
  const written = await assert(tx, context, "different_from", list)
  return { groups: await groupsAfter(tx, context, [a, ...others]), written, reverted }
}

export type AssertionRecord = {
  readonly id: string
  readonly kind: "same_as" | "different_from"
  readonly subject_entity_id: string
  readonly object_entity_id: string
  readonly principal_id: string
  readonly note: string | null
  readonly status: "active" | "reverted"
  readonly reverted_reason: string | null
  readonly recorded_at: string
  readonly reverted_at: string | null
}

/**
 * The decision history touching one entity, oldest first, for the caller: the entity must be visible, and only rows
 * whose other end is visible are returned (a decision about a hidden entity is neither listed nor counted).
 */
export async function identityHistory(tx: Transaction, context: OwnerCommandContext, id: string): Promise<readonly AssertionRecord[]> {
  await checked(tx, context, [id])
  const rows = await tx.query<AssertionRecord>(
    `SELECT id, kind, subject_entity_id, object_entity_id, principal_id, note, status, reverted_reason,
            recorded_at::text AS recorded_at, reverted_at::text AS reverted_at
       FROM knowledge_entity_assertions
      WHERE tenant = $1 AND (subject_entity_id = $2 OR object_entity_id = $2)
      ORDER BY recorded_at, id`,
    [context.tenant, id],
  )
  const others = rows.rows.map((row) => (row.subject_entity_id === id ? row.object_entity_id : row.subject_entity_id))
  const visible = new Set(await visibleEntityIds(tx, context.tenant, context.scope, others))
  return rows.rows.filter((row) => visible.has(row.subject_entity_id === id ? row.object_entity_id : row.subject_entity_id))
}
