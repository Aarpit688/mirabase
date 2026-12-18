import { createHash, createHmac, randomBytes } from "node:crypto"

import type { Db, Queryable, Transaction } from "@mirabase/database"

import { developerApiEnabled, memoryEventsEnabled, processingEventsEnabled } from "../developer-api/config.js"
import type { EntryRow } from "../entries/entry-state.js"
import { entryIdOfDistilledFact } from "../memory-model/distilled-facts.js"
import { currentRequestAttribution } from "../observability/provider-calls.js"
import { pathCanBeLinked } from "../paths/eligibility.js"
import { notifyChangesCommitted } from "./committed.js"
import { createChangeWaiterHub, type ChangeWaiterHub } from "./waiters.js"

/**
 * Write side of the per-Space change feed.
 *
 * Write sites only call `recordChange`, which buffers what happened in the transaction. `appendChangeEvents` does the
 * actual write: the port wraps `Db.transaction` and runs it after the callback and before COMMIT, so the append is
 * always the last step of the transaction by construction. A rollback discards the buffer.
 *
 * When the switch is off the port does not wrap, the handle is not in `openTransactions`, and `recordChange` does
 * nothing and adds no statement. Write sites do not fetch the port from `engine`, because some paths have only the
 * transaction handle; whether the handle is registered is the switch.
 *
 * Lock order: every transaction that gets here already holds `FOR UPDATE` on the Space row, taken by the
 * `space_transition_write_fence` trigger (migration 0053) for transactions that change `entries` and by
 * `openPathWriter` for path-only ones. The row lock on heads and the `FOR KEY SHARE` of the foreign key therefore come
 * after the Space lock, so purge, job rollback and `/v2` writes cannot form a cycle.
 */
export type ChangeOp = "create" | "update" | "move" | "delete" | "restore" | ProcessingOp | MemoryOp

/** The content operations. `GET .../changes` without `ops` and the default webhook subscription deliver only these. */
export const CONTENT_CHANGE_OPS = ["create", "update", "move", "delete", "restore"] as const

/**
 * Processing events (`MIRABASE_DEVELOPER_PROCESSING_EVENTS`, off by default) report milestones of a version's
 * processing, not content changes. `searchable` is written in the publish transaction. `processed` is written in the
 * transaction that ends the version's last follow-up job, or in the publish transaction after `searchable` when there
 * is none. `processing_failed` is written in the transaction where the main chain gives up and the version becomes
 * failed or discarded. A version without searchable content gets only `processed` with `detail.state = "no_content"`.
 */
export const PROCESSING_OPS = ["searchable", "processed", "processing_failed"] as const
export type ProcessingOp = (typeof PROCESSING_OPS)[number]

/**
 * Facts carried by a processing event (`space_change_events.detail`, migration 0135): ids, states and counts only,
 * never text.
 */
export type ProcessingDetail = {
  readonly state: "searchable" | "processed" | "no_content" | "failed" | "discarded"
  readonly degraded?: boolean
  readonly memory_count?: number
  readonly error_code?: string
}

/**
 * Memory events (`MIRABASE_DEVELOPER_MEMORY_EVENTS`, off by default, core migration `memory-change-events`): a memory
 * in the Space was created, updated, confirmed or forgotten. The memory is a distilled fact (`distill:<entry>:…`, its
 * event on the entry it was distilled from) or a memory written into the Space (`POST /v2/memories`, its event on that
 * memory's own entry). Account memories belong to no Space and have none.
 *
 * - `memory_created`: a new memory, in effect or a candidate waiting for review.
 * - `memory_confirmed`: a candidate confirmed by review.
 * - `memory_updated`: any other change to what the memory says or whether it is in effect: reworded, closed by a
 *   correction or a rejection, retired when its source was distilled again without it, restored.
 * - `memory_forgotten`: forgotten at the user's request (`DELETE /v2/memories/{id}`, a request to forget made in a
 *   conversation) or erased for good.
 *
 * A transaction writes at most one memory event per memory, the strongest in the order above from last to first.
 */
export const MEMORY_OPS = ["memory_created", "memory_updated", "memory_confirmed", "memory_forgotten"] as const
export type MemoryOp = (typeof MEMORY_OPS)[number]

/**
 * Facts carried by a memory event (`space_change_events.detail`): ids and the kind only, never the memory's text.
 *
 * A distilled memory's id ends with the id the model gave the fact, which can be a slug of its statement
 * (`distill:<entry>:fact_<date>_<kind>_<slug>`). So the id is kept only while the memory is there to be read: erasing
 * the memory for good (`DELETE /v2/memories/{id}?mode=erase`, purge, the lifecycle sweep) or forgetting it at the
 * user's request (`DELETE /v2/memories/{id}`, a request to forget made in a conversation) removes `memory_id` from
 * every event that names it (`eraseMemoryIdsOfChanges`, `eraseChangePathsOfEntry`, `recordForgottenAtUserRequest`), and
 * the `memory_forgotten` is written without it. A restore or an undo writes `memory_updated` with the id again.
 * `memory_ref` stays: an opaque digest of the id (`memoryRefSigner`), the same on every event of one memory, so a
 * receiver can still tell which memory an event is about.
 */
export type MemoryDetail = {
  /** Absent once the memory is erased for good, or forgotten and not restored since. */
  readonly memory_id?: string
  readonly memory_ref: string
  /** The fact's kind (`experience`, `task`, …) or the written memory's kind (`preference`, `decision`, `progress`). */
  readonly memory_kind?: string
}

/** A memory event as recorded during the transaction; `resolveEvents` turns it into a `MemoryDetail` at commit. */
type MemoryDraftDetail = {
  readonly memory_id: string
  readonly memory_kind?: string
  /**
   * The memory is erased for good, or forgotten at the user's request, in this transaction: the event is written without
   * `memory_id`.
   */
  readonly erased?: true
}

export type ChangeDetail = ProcessingDetail | MemoryDetail

/** What one memory event replaces when a transaction records several for the same memory. */
const MEMORY_OP_STRENGTH: Readonly<Record<MemoryOp, number>> = {
  memory_updated: 1, memory_confirmed: 2, memory_created: 3, memory_forgotten: 4,
}

const MEMORY_OP_SET: ReadonlySet<string> = new Set(MEMORY_OPS)

/** The memory event a content change of a memory written into the Space stands for. */
const MEMORY_OP_OF_CONTENT: Readonly<Partial<Record<ChangeOp, MemoryOp>>> = {
  create: "memory_created", update: "memory_updated", restore: "memory_updated", delete: "memory_forgotten",
}

/**
 * SQL that leaves the memory events of `space_change_events` aliased as `alias` out: readers that look at what changed
 * in files (recall's recent changes, a branch's drift from main) are not told about memories, which change without
 * their file changing.
 */
export function notMemoryChangeOpSql(alias: string): string {
  return `${alias}.op NOT IN (${MEMORY_OPS.map((op) => `'${op}'`).join(", ")})`
}

function memoryChangeOpSql(alias: string): string {
  return `${alias}.op IN (${MEMORY_OPS.map((op) => `'${op}'`).join(", ")})`
}

export type ChangeDraft = {
  readonly entryId: string
  readonly op: ChangeOp
  /** Defaults to the entry's latest version at commit. */
  readonly versionId?: string
  /** Only for a move across Spaces: the same entry is recorded once in each Space. */
  readonly spaceId?: string
  readonly detail?: ProcessingDetail | MemoryDraftDetail
  /**
   * The caller's session the change came from (`session_id` on a `/v2` write, migration `agent-coordination`), so the
   * feed and the activity summary can be read per session. Only content writes that carry one set it.
   */
  readonly sessionId?: string
}

export type ChangeEvent = {
  readonly tenant: string
  readonly spaceId: string
  readonly entryId: string
  readonly op: ChangeOp
  readonly path: string | null
  readonly versionId: string | null
  readonly actorPrincipalId: string | null
  /**
   * Ancestors of the node after this event (before it, for `delete`), used to rewrite and filter the change feed by
   * read root. Null for an entry without a path. Node ids, not user text.
   */
  readonly ancestorIds?: readonly string[] | null
  /** Only for `move`: the ancestors before the move. */
  readonly priorAncestorIds?: readonly string[] | null
  readonly detail?: ChangeDetail
  /** Caller text: erased with the path on purge. */
  readonly sessionId?: string | null
  /**
   * The connection the change came through (migration `change-event-writer`), as `versions` records it
   * (`entries/version-writer.ts`): the OAuth or delegation grant, else the key. The writer's name is the key's, read
   * when the event is written. Absent with no actor, and for a person signed in without a key.
   */
  readonly writer?: ChangeWriter
}

export type ChangeWriter = { readonly connectionId: string | null; readonly keyId: string | null }

type OpenTransaction = {
  readonly drafts: ChangeDraft[]
  /** Paths recorded before their nodes are removed; they cannot be joined at commit. */
  readonly retiredPaths: Map<string, string>
  readonly retiredAncestors: Map<string, readonly string[]>
  /**
   * Ancestors before a move. If a file moves several times in one transaction the first value is kept: the caller sees
   * the difference across the transaction.
   */
  readonly priorAncestors: Map<string, readonly string[]>
  /**
   * Entries with a version that reached a terminal state in this transaction. `Prefer: wait` waiters are woken for
   * them; no event is written.
   */
  readonly settled: Set<string>
  /**
   * Whether processing events are on (`MIRABASE_DEVELOPER_PROCESSING_EVENTS=on`). When off, the map below stays empty.
   */
  readonly processing: boolean
  /**
   * Versions (version to entry) whose publish or follow-up job ended in this transaction. Checked before commit to
   * decide whether to write `processed`.
   */
  readonly finishedSteps: Map<string, string>
  /** Whether memory events are on (`MIRABASE_DEVELOPER_MEMORY_EVENTS=on`). When off, none is recorded. */
  readonly memory: boolean
  /** `memory_ref` of a memory event (`MemoryDetail`). */
  readonly memoryRef: MemoryRef
  actor: string | undefined
  writer: ChangeWriter | undefined
}

const openTransactions = new WeakMap<object, OpenTransaction>()

export function recordChange(tx: Transaction, draft: ChangeDraft): void {
  openTransactions.get(tx)?.drafts.push(draft)
}

/**
 * Savepoints inside a transaction: on a rollback to a savepoint the events recorded since must be dropped too, or the
 * commit would write events for rolled-back writes. Take `changeMark` before `SAVEPOINT` and call `rewindChanges` after
 * `ROLLBACK TO SAVEPOINT`.
 */
export function changeMark(tx: Transaction): number | undefined {
  return openTransactions.get(tx)?.drafts.length
}

export function rewindChanges(tx: Transaction, mark: number | undefined): void {
  const open = openTransactions.get(tx)
  if (open !== undefined && mark !== undefined) open.drafts.splice(mark)
}

/**
 * Records that a version of this entry reached a terminal state (published, no recallable content, failed, discarded,
 * canceled). Derived state is not a change, so no event is written; this only wakes `Prefer: wait` waiters, which would
 * otherwise wait for the 5-second recheck. Returns whether the handle is registered, that is, whether the switch is on.
 */
export function recordVersionSettled(tx: Transaction, entryId: string): boolean {
  const open = openTransactions.get(tx)
  open?.settled.add(entryId)
  return open !== undefined
}

/**
 * Records a processing event (`searchable`, `processing_failed`, or `processed` for a version without searchable
 * content). Does nothing when the switch is off or the handle is not registered.
 */
export function recordProcessingEvent(
  tx: Transaction,
  input: { readonly entryId: string; readonly versionId: string; readonly op: ProcessingOp; readonly detail: ProcessingDetail },
): void {
  const open = openTransactions.get(tx)
  if (open?.processing !== true) return
  open.drafts.push({ entryId: input.entryId, op: input.op, versionId: input.versionId, detail: input.detail })
}

/** Stages whose end triggers the check for `processed`. Snapshot, projection and deletion do not count. */
const PROCESSED_STAGES: ReadonlySet<string> = new Set(["publish", "relate", "classify", "summarize", "distill", "cue"])

/**
 * Notes that this transaction ended a job (done, failed for good, dead, canceled, capability not configured, parked).
 * For publish and follow-up stages, the version is checked for `processed` before commit.
 */
export function noteProcessingStepFinished(tx: Transaction, input: { readonly entryId: string; readonly versionId: string; readonly stage: string }): void {
  const open = openTransactions.get(tx)
  if (open?.processing !== true || !PROCESSED_STAGES.has(input.stage)) return
  open.finishedSteps.set(input.versionId, input.entryId)
}

type ProcessedFacts = {
  readonly status: string
  readonly busy: boolean
  readonly parked: boolean
  readonly failed: boolean
  readonly memory_count: number | null
}

// Follow-up jobs of the version: any queued or running job that is not parked means it is not done (a subset of the
// `jobs_active_stage_uq` predicate). Parked and failed jobs do not block `processed`; they make it `degraded`. A memory's
// cue job (`stage-cue.ts`) is waited for but never degrades: the memory works without generated cues, and the version
// status (`cloud-api/write-status.ts`) treats it the same way.
const PROCESSED_FACTS_SQL = `
SELECT v.status,
       EXISTS (SELECT 1 FROM jobs AS j WHERE j.version_id = v.id AND j.status IN ('queued', 'running') AND NOT j.parked
                 AND j.stage IN ('relate', 'classify', 'summarize', 'distill', 'cue')) AS busy,
       EXISTS (SELECT 1 FROM jobs AS j WHERE j.version_id = v.id AND j.status IN ('queued', 'running') AND j.parked
                 AND j.stage IN ('relate', 'classify', 'summarize', 'distill')) AS parked,
       EXISTS (SELECT 1 FROM jobs AS j WHERE j.version_id = v.id AND j.status IN ('failed', 'dead')
                 AND (j.status = 'failed' OR j.dead_reason IS NOT NULL)
                 AND j.stage IN ('relate', 'classify', 'summarize', 'distill')) AS failed,
       (SELECT cardinality(d.fact_ids) FROM entry_distillations AS d WHERE d.tenant = e.tenant AND d.entry_id = e.id) AS memory_count
  FROM versions AS v JOIN entries AS e ON e.id = v.entry_id
 WHERE v.id = $1`

/**
 * Decides whether the versions that ended a job are fully processed. When two follow-up jobs end concurrently, each
 * transaction sees the other as still running and neither would write. A transaction-level advisory lock per version
 * makes the later one wait and see the earlier commit. Locks are taken in version id order so several versions in one
 * transaction cannot deadlock. The lock is taken before the events are appended, so the heads row lock comes after it.
 */
async function processedDrafts(tx: Transaction, open: OpenTransaction): Promise<void> {
  for (const [versionId, entryId] of [...open.finishedSteps.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`mirabase.processed:${versionId}`])
    const facts = (await tx.query<ProcessedFacts>(PROCESSED_FACTS_SQL, [versionId])).rows[0]
    if (facts === undefined || facts.status !== "published" || facts.busy) continue
    open.drafts.push({
      entryId, op: "processed", versionId,
      detail: {
        state: "processed", degraded: facts.parked || facts.failed,
        ...(facts.memory_count === null ? {} : { memory_count: facts.memory_count }),
      },
    })
  }
}

/**
 * Attributes the events of this transaction to a principal. Authoritative write entry points call it once; background
 * jobs do not, so their events have no principal.
 */
export function attributeChanges(tx: Transaction, principalId: string): void {
  const open = openTransactions.get(tx)
  if (open === undefined) return
  open.actor = principalId
  // The connection is the request's, and only when it acts as this principal: a job or a write on another principal's
  // behalf records the actor without a writer.
  const request = currentRequestAttribution()
  const connectionId = request.connectionId ?? null
  const keyId = request.apiKeyId ?? null
  open.writer = request.principalId === principalId && (connectionId !== null || keyId !== null) ? { connectionId, keyId } : undefined
}

/** Whether this transaction records memory events: the change feed wraps it and the switch is on. */
export function recordsMemoryEvents(tx: object): boolean {
  return openTransactions.get(tx)?.memory === true
}

/**
 * Records a memory event (`MEMORY_OPS`). `entryId` is the entry the event is written on: the source entry of a
 * distilled fact, or a written memory's own entry. The kind is read at commit when not given. Does nothing when the
 * switch is off or the handle is not registered. Takes any handle, so a caller holding only a `Queryable` that is the
 * transaction can record.
 */
export function recordMemoryEvent(
  tx: object,
  input: {
    readonly entryId: string; readonly memoryId: string; readonly op: MemoryOp; readonly memoryKind?: string
    /**
     * The memory is erased for good, or forgotten at the user's request, in this transaction (`MemoryDetail`): the event
     * carries `memory_ref` only.
     */
    readonly erased?: boolean
  },
): void {
  const open = openTransactions.get(tx)
  if (open?.memory !== true) return
  open.drafts.push({
    entryId: input.entryId, op: input.op,
    detail: {
      memory_id: input.memoryId,
      ...(input.memoryKind === undefined ? {} : { memory_kind: input.memoryKind }),
      ...(input.erased === true ? { erased: true as const } : {}),
    },
  })
}

/**
 * Records `op` for each of these memory ids: distilled facts on the entry they were distilled from, anything else on
 * the entry of that id (a written memory). Ids that name neither are dropped at commit.
 */
export function recordMemoryEvents(
  tx: object,
  memoryIds: readonly string[],
  op: MemoryOp,
  kinds?: ReadonlyMap<string, string>,
  options: { readonly erased?: boolean } = {},
): void {
  if (!recordsMemoryEvents(tx)) return
  for (const memoryId of new Set(memoryIds)) {
    const kind = kinds?.get(memoryId)
    recordMemoryEvent(tx, {
      entryId: entryIdOfDistilledFact(memoryId) ?? memoryId, memoryId, op,
      ...(kind === undefined ? {} : { memoryKind: kind }), ...(options.erased === true ? { erased: true } : {}),
    })
  }
}

/** `memory_ref` of a memory event: an opaque digest of the memory's id in its tenant, stable for the engine's secret. */
export type MemoryRef = (tenant: string, memoryId: string) => string

const MEMORY_REF_HEX_LENGTH = 32

function memoryRefSigner(secret: string): MemoryRef {
  return (tenant, memoryId) => createHmac("sha256", secret)
    .update(JSON.stringify(["mirabase.memory-ref/1", tenant, memoryId]), "utf8")
    .digest("hex")
    .slice(0, MEMORY_REF_HEX_LENGTH)
}

/**
 * Removes `memory_id` from the stored events of these memories, which are being erased for good (`MemoryDetail`): the
 * id can hold a slug of the memory's statement, and an erased memory leaves none of its text behind. `memory_ref` and
 * the kind stay. Runs whether or not memory events are on now: events written while they were on keep their ids
 * otherwise. Only distilled facts are named by events on another entry; a written memory's id is its entry's id. Read
 * through `space_change_events_memory_ix` (core migration `memory-change-events`), which holds memory events only, so
 * with memory events never on it is a probe of an empty index, not a scan of the feed.
 */
export async function eraseMemoryIdsOfChanges(tx: Queryable, tenantId: string, memoryIds: readonly string[]): Promise<void> {
  await dropMemoryIds(tx, tenantId, [...new Set(memoryIds)].filter((id) => entryIdOfDistilledFact(id) !== undefined))
}

/**
 * Removes `memory_id` from the stored events of these memories: a distilled fact's events are on the entry it was
 * distilled from, a written memory's on its own entry (its id).
 */
async function dropMemoryIds(tx: Queryable, tenantId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  const entryIds = [...new Set(ids.map((id) => entryIdOfDistilledFact(id) ?? id))]
  await tx.query(
    `UPDATE space_change_events SET detail = detail - 'memory_id'
      WHERE tenant = $1 AND entry_id = ANY($2::text[]) AND ${memoryChangeOpSql("space_change_events")}
        AND detail->>'memory_id' = ANY($3::text[])`,
    [tenantId, entryIds, ids],
  )
}

/**
 * A forget at the user's request (`DELETE /v2/memories/{id}` without erase, a request to forget made in a
 * conversation), which the feed treats as an erase (`MemoryDetail`) until the memory comes back: `memory_forgotten`
 * for `forgotten` carries `memory_ref` only, and `memory_id` leaves the stored events of `hidden` (every memory the
 * forget hides, `forgotten` included), whether or not memory events are on now, as for an erase. A restore or an undo
 * names the memory again (`memory_updated`). Sends nothing when the change feed does not wrap the transaction (the
 * developer API is off).
 */
export async function recordForgottenAtUserRequest(
  tx: Queryable,
  tenantId: string,
  forgotten: readonly string[],
  hidden: readonly string[] = forgotten,
): Promise<void> {
  if (!openTransactions.has(tx)) return
  recordMemoryEvents(tx, forgotten, "memory_forgotten", undefined, { erased: true })
  await dropMemoryIds(tx, tenantId, [...new Set([...forgotten, ...hidden])])
}

/**
 * Records the path of a node about to be deleted, which cannot be looked up at commit, together with its ancestors for
 * read root checks.
 */
export function rememberRetiredPath(tx: Transaction, entryId: string, path: string, ancestorIds?: readonly string[]): void {
  const open = openTransactions.get(tx)
  open?.retiredPaths.set(entryId, path)
  if (ancestorIds !== undefined) open?.retiredAncestors.set(entryId, ancestorIds)
}

export function rememberPriorAncestors(tx: Transaction, entryId: string, ancestorIds: readonly string[]): void {
  const open = openTransactions.get(tx)
  if (open !== undefined && !open.priorAncestors.has(entryId)) open.priorAncestors.set(entryId, ancestorIds)
}

export const SPACE_CHANGE_CHANNEL = "mirabase_space_change"

export type ChangeFeed = {
  readonly enabled: boolean
  readonly processingEvents: boolean
  /** `MIRABASE_DEVELOPER_MEMORY_EVENTS=on`: memory events are written and can be read with `ops`. */
  readonly memoryEvents: boolean
  readonly instrument: (db: Db) => Db
  readonly topic: (tenant: string, spaceId: string) => string
  readonly waiters: ChangeWaiterHub
}

type EntryFacts = {
  readonly id: string
  readonly tenant: string
  readonly collection_id: string | null
  readonly tier: EntryRow["tier"]
  readonly memory_scope: string | null
  readonly memory_kind: string | null
  readonly source_type: string
  readonly latest_version_id: string | null
  readonly node_space_id: string | null
  readonly node_ancestor_ids: readonly string[] | null
  readonly path: string | null
}

// Paths and ancestor names are read in the same statement and reflect the state just before commit, so a `create`
// recorded before `linkFile` still gets its path.
const ENTRY_FACTS_SQL = `
  SELECT e.id, e.tenant, e.collection_id, e.tier, e.memory_scope, e.memory_kind, e.source_type, e.latest_version_id,
         n.space_id AS node_space_id, n.ancestor_ids AS node_ancestor_ids,
         CASE WHEN n.id IS NULL THEN NULL ELSE '/' || array_to_string(ARRAY(
           SELECT ancestor.name
             FROM unnest(n.ancestor_ids) WITH ORDINALITY AS step(id, position)
             JOIN path_nodes AS ancestor ON ancestor.tenant = n.tenant AND ancestor.id = step.id
            ORDER BY step.position
         ) || n.name, '/') END AS path
    FROM entries AS e
    LEFT JOIN path_nodes AS n ON n.entry_id = e.id
   WHERE e.id = ANY($1::text[])`

function isMemoryDraftDetail(detail: ChangeDraft["detail"]): detail is MemoryDraftDetail {
  return detail !== undefined && "memory_id" in detail
}

/**
 * The drafts with memory events added for content changes of written memories, then one memory event per memory: the
 * strongest (`MEMORY_OP_STRENGTH`), at the place of the first. Content and processing drafts keep their order. An
 * erase in any of them makes the kept event an erase.
 */
function withMemoryEvents(open: OpenTransaction, facts: ReadonlyMap<string, EntryFacts>): readonly ChangeDraft[] {
  if (!open.memory) return open.drafts
  const out: ChangeDraft[] = []
  const memory = new Map<string, number>()
  const add = (draft: ChangeDraft & { readonly detail: MemoryDraftDetail }): void => {
    const at = memory.get(draft.detail.memory_id)
    const before = at === undefined ? undefined : out[at]
    if (at === undefined || before === undefined || !isMemoryDraftDetail(before.detail)) {
      memory.set(draft.detail.memory_id, out.length)
      out.push(draft)
      return
    }
    const prior = before.detail
    const kept = MEMORY_OP_STRENGTH[draft.op as MemoryOp] > MEMORY_OP_STRENGTH[before.op as MemoryOp] ? draft : before
    const keptDetail = kept === draft ? draft.detail : prior
    const kind = keptDetail.memory_kind ?? prior.memory_kind ?? draft.detail.memory_kind
    const erased = prior.erased === true || draft.detail.erased === true
    out[at] = {
      ...kept,
      detail: { memory_id: draft.detail.memory_id, ...(kind === undefined ? {} : { memory_kind: kind }), ...(erased ? { erased: true as const } : {}) },
    }
  }
  for (const draft of open.drafts) {
    if (MEMORY_OP_SET.has(draft.op) && isMemoryDraftDetail(draft.detail)) {
      add({ ...draft, detail: draft.detail })
      continue
    }
    out.push(draft)
    const entry = facts.get(draft.entryId)
    const translated = MEMORY_OP_OF_CONTENT[draft.op]
    if (translated !== undefined && entry?.memory_kind !== null && entry?.memory_kind !== undefined && draft.spaceId === undefined) {
      add({ entryId: draft.entryId, op: translated, detail: { memory_id: draft.entryId, memory_kind: entry.memory_kind } })
    }
  }
  return out
}

/** Kinds of the distilled facts named by memory events that did not give one; a fact erased since has none. */
async function factKinds(tx: Transaction, drafts: readonly ChangeDraft[]): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(drafts.flatMap((draft) => isMemoryDraftDetail(draft.detail) && draft.detail.memory_kind === undefined
    && draft.detail.memory_id !== draft.entryId ? [draft.detail.memory_id] : []))]
  if (ids.length === 0) return new Map()
  const rows = await tx.query<{ readonly id: string; readonly kind: string }>("SELECT id, kind FROM facts WHERE id = ANY($1::text[])", [ids])
  return new Map(rows.rows.map((row) => [row.id, row.kind]))
}

/**
 * A memory event's stored detail (`MemoryDetail`) with its kind filled in, or undefined when the event names no memory
 * of the entry: an id that is its entry's own must be a written memory.
 */
function memoryDetailOf(
  detail: MemoryDraftDetail, entry: EntryFacts, draft: ChangeDraft, kinds: ReadonlyMap<string, string>, memoryRef: MemoryRef,
): MemoryDetail | undefined {
  if (detail.memory_id === draft.entryId && entry.memory_kind === null) return undefined
  const kind = detail.memory_kind ?? (detail.memory_id === draft.entryId ? entry.memory_kind ?? undefined : kinds.get(detail.memory_id))
  return {
    ...(detail.erased === true ? {} : { memory_id: detail.memory_id }),
    memory_ref: memoryRef(entry.tenant, detail.memory_id),
    ...(kind === undefined ? {} : { memory_kind: kind }),
  }
}

/**
 * The Space each entry left in this transaction, from the `delete` a move across Spaces records in the old Space
 * (`entries/entry-space-move.ts`). The memories of a moved entry are retired in the same transaction; they belonged to
 * the old Space, so their events are written there, not in the Space the entry moved to.
 */
function spacesLeft(drafts: readonly ChangeDraft[]): ReadonlyMap<string, string> {
  const left = new Map<string, string>()
  for (const draft of drafts) {
    if (draft.op === "delete" && draft.spaceId !== undefined && !left.has(draft.entryId)) left.set(draft.entryId, draft.spaceId)
  }
  return left
}

async function resolveEvents(tx: Transaction, open: OpenTransaction): Promise<readonly ChangeEvent[]> {
  const ids = [...new Set(open.drafts.map((draft) => draft.entryId))]
  const facts = new Map((await tx.query<EntryFacts>(ENTRY_FACTS_SQL, [ids])).rows.map((row) => [row.id, row]))
  const drafts = withMemoryEvents(open, facts)
  const kinds = open.memory ? await factKinds(tx, drafts) : new Map<string, string>()
  const left = open.memory ? spacesLeft(drafts) : new Map<string, string>()
  return drafts.flatMap((draft): readonly ChangeEvent[] => {
    const entry = facts.get(draft.entryId)
    if (entry === undefined || !pathCanBeLinked(entry)) return []
    const memoryDraft = isMemoryDraftDetail(draft.detail) ? draft.detail : undefined
    const spaceId = draft.spaceId ?? (memoryDraft === undefined ? undefined : left.get(draft.entryId)) ?? entry.collection_id
    if (spaceId === null) return []
    const detail = isMemoryDraftDetail(draft.detail) ? memoryDetailOf(draft.detail, entry, draft, kinds, open.memoryRef) : draft.detail
    if (memoryDraft !== undefined && detail === undefined) return []
    const live = entry.node_space_id === spaceId
    const livePath = live ? entry.path : null
    return [{
      tenant: entry.tenant,
      spaceId,
      entryId: draft.entryId,
      op: draft.op,
      path: livePath ?? open.retiredPaths.get(draft.entryId) ?? null,
      versionId: draft.versionId ?? entry.latest_version_id,
      actorPrincipalId: open.actor ?? null,
      ancestorIds: (live ? entry.node_ancestor_ids : null) ?? open.retiredAncestors.get(draft.entryId) ?? null,
      priorAncestorIds: draft.op === "move" ? open.priorAncestors.get(draft.entryId) ?? null : null,
      ...(detail === undefined ? {} : { detail }),
      ...(draft.sessionId === undefined ? {} : { sessionId: draft.sessionId }),
      ...(open.actor === undefined || open.writer === undefined ? {} : { writer: open.writer }),
    }]
  })
}

function bySpace(events: readonly ChangeEvent[]): readonly (readonly ChangeEvent[])[] {
  const groups = new Map<string, ChangeEvent[]>()
  for (const event of events) {
    const key = JSON.stringify([event.tenant, event.spaceId])
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [event])
    else group.push(event)
  }
  // A transaction that spans several Spaces locks the heads rows in a fixed order.
  return [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, group]) => group)
}

/**
 * The writer's display name: the key's name, frozen when the event is written, as for versions
 * (`entries/entry-version.ts`). RLS keeps the lookup in the tenant; a delegation or a session has no key and no name.
 */
const WRITER_NAME_SQL = (keyParam: string): string => `(SELECT name FROM api_keys WHERE id = ${keyParam}::text)`

/**
 * The row lock behind `seq + n` is held until commit, so sequence order equals commit order and a rollback leaves no
 * gap. Do not replace it with a global sequence plus xmin: a transaction that takes its number first can commit later,
 * and a reader that has passed it would lose the event for good.
 *
 * One statement does three things: heads, events and the notification. PostgreSQL delivers the notification only at
 * COMMIT.
 */
export async function appendChangeEvents(
  tx: Transaction,
  events: readonly ChangeEvent[],
  topic: ChangeFeed["topic"],
): Promise<readonly string[]> {
  const topics: string[] = []
  for (const group of bySpace(events)) {
    const first = group[0]
    if (first === undefined) continue
    const digest = topic(first.tenant, first.spaceId)
    topics.push(digest)
    if (group.some((event) => event.detail !== undefined)) {
      await appendWithDetail(tx, group, digest)
      continue
    }
    await tx.query(
      `WITH head AS (
         INSERT INTO space_change_heads (tenant, space_id, seq) VALUES ($1, $2, $3)
         ON CONFLICT (tenant, space_id) DO UPDATE SET seq = space_change_heads.seq + EXCLUDED.seq
         RETURNING seq
       ), written AS (
         INSERT INTO space_change_events
           (tenant, space_id, seq, entry_id, op, path, version_id, actor_principal_id, created_at, ancestor_ids, prior_ancestor_ids, session_id,
            connection_id, key_id, writer_name)
         SELECT $1::text, $2::text, head.seq - $3::bigint + item.position, item.entry_id, item.op, item.path,
                item.version_id, $9::text, clock_timestamp(),
                CASE WHEN item.ancestors IS NULL THEN NULL
                     ELSE ARRAY(SELECT jsonb_array_elements_text(item.ancestors::jsonb)) END,
                CASE WHEN item.prior IS NULL THEN NULL
                     ELSE ARRAY(SELECT jsonb_array_elements_text(item.prior::jsonb)) END,
                item.session_id, $14::text, $15::text, ${WRITER_NAME_SQL("$15")}
           FROM head, unnest($4::text[], $5::text[], $6::text[], $7::text[], $11::text[], $12::text[], $13::text[])
             WITH ORDINALITY AS item(entry_id, op, path, version_id, ancestors, prior, session_id, position)
       )
       SELECT pg_notify($10, $8) FROM head`,
      [
        first.tenant, first.spaceId, group.length,
        group.map((event) => event.entryId),
        group.map((event) => event.op),
        group.map((event) => event.path),
        group.map((event) => event.versionId),
        digest,
        first.actorPrincipalId,
        SPACE_CHANGE_CHANNEL,
        // Ancestor lists differ in length and do not fit a two-dimensional array, so they are passed as JSON text and
        // expanded in SQL.
        group.map((event) => ancestorsJson(event.ancestorIds)),
        group.map((event) => ancestorsJson(event.priorAncestorIds)),
        group.map((event) => event.sessionId ?? null),
        first.writer?.connectionId ?? null,
        first.writer?.keyId ?? null,
      ],
    )
  }
  return topics
}

async function appendWithDetail(tx: Transaction, group: readonly ChangeEvent[], digest: string): Promise<void> {
  const first = group[0]
  if (first === undefined) return
  await tx.query(
    `WITH head AS (
       INSERT INTO space_change_heads (tenant, space_id, seq) VALUES ($1, $2, $3)
       ON CONFLICT (tenant, space_id) DO UPDATE SET seq = space_change_heads.seq + EXCLUDED.seq
       RETURNING seq
     ), written AS (
       INSERT INTO space_change_events
         (tenant, space_id, seq, entry_id, op, path, version_id, actor_principal_id, created_at, ancestor_ids, prior_ancestor_ids, detail, session_id,
          connection_id, key_id, writer_name)
       SELECT $1::text, $2::text, head.seq - $3::bigint + item.position, item.entry_id, item.op, item.path,
              item.version_id, $9::text, clock_timestamp(),
              CASE WHEN item.ancestors IS NULL THEN NULL
                   ELSE ARRAY(SELECT jsonb_array_elements_text(item.ancestors::jsonb)) END,
              CASE WHEN item.prior IS NULL THEN NULL
                   ELSE ARRAY(SELECT jsonb_array_elements_text(item.prior::jsonb)) END,
              item.detail::jsonb, item.session_id, $15::text, $16::text, ${WRITER_NAME_SQL("$16")}
         FROM head, unnest($4::text[], $5::text[], $6::text[], $7::text[], $11::text[], $12::text[], $13::text[], $14::text[])
           WITH ORDINALITY AS item(entry_id, op, path, version_id, ancestors, prior, detail, session_id, position)
     )
     SELECT pg_notify($10, $8) FROM head`,
    [
      first.tenant, first.spaceId, group.length,
      group.map((event) => event.entryId),
      group.map((event) => event.op),
      group.map((event) => event.path),
      group.map((event) => event.versionId),
      digest,
      first.actorPrincipalId,
      SPACE_CHANGE_CHANNEL,
      group.map((event) => ancestorsJson(event.ancestorIds)),
      group.map((event) => ancestorsJson(event.priorAncestorIds)),
      group.map((event) => (event.detail === undefined ? null : JSON.stringify(event.detail))),
      group.map((event) => event.sessionId ?? null),
      first.writer?.connectionId ?? null,
      first.writer?.keyId ?? null,
    ],
  )
}

function ancestorsJson(ids: readonly string[] | null | undefined): string | null {
  return ids === null || ids === undefined ? null : JSON.stringify(ids)
}

/**
 * Notification only, no sequence, so heads is not touched. The topic is the Space digest, so long-polling callers are
 * woken too and find nothing new.
 */
async function notifySettled(tx: Transaction, entryIds: ReadonlySet<string>, topic: ChangeFeed["topic"]): Promise<readonly string[]> {
  const spaces = await tx.query<{ readonly tenant: string; readonly collection_id: string }>(
    "SELECT DISTINCT tenant, collection_id FROM entries WHERE id = ANY($1::text[]) AND collection_id IS NOT NULL",
    [[...entryIds]],
  )
  const digests = spaces.rows.map((row) => topic(row.tenant, row.collection_id))
  if (digests.length > 0) {
    await tx.query("SELECT pg_notify($1, item.digest) FROM unnest($2::text[]) AS item(digest)", [SPACE_CHANGE_CHANNEL, digests])
  }
  return digests
}

/**
 * A purge step. Events cannot be deleted, which would leave a gap, but the path and the caller's session id are user
 * text and must not remain. Nor must the ids of the entry's memories, erased with it (`MemoryDetail`): every memory
 * event on the entry loses `memory_id` and keeps `memory_ref`.
 */
export async function eraseChangePathsOfEntry(tx: Queryable, tenantId: string, entryId: string): Promise<void> {
  await tx.query(
    `UPDATE space_change_events
        SET path = NULL, session_id = NULL,
            detail = CASE WHEN ${memoryChangeOpSql("space_change_events")} THEN detail - 'memory_id' ELSE detail END
      WHERE tenant = $1 AND entry_id = $2
        AND (path IS NOT NULL OR session_id IS NOT NULL OR (${memoryChangeOpSql("space_change_events")} AND detail->>'memory_id' IS NOT NULL))`,
    [tenantId, entryId],
  )
}

function instrumentDb(
  db: Db, topic: ChangeFeed["topic"], waiters: ChangeWaiterHub,
  switches: { readonly processing: boolean; readonly memory: boolean; readonly memoryRef: MemoryRef },
): Db {
  return {
    query: (sql, params) => db.query(sql, params),
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
    transaction: async (callback) => {
      let published: readonly string[] = []
      let appendedEvents = false
      const result = await db.transaction(async (tx) => {
        const open: OpenTransaction = {
          drafts: [], retiredPaths: new Map(), retiredAncestors: new Map(), priorAncestors: new Map(), settled: new Set(),
          processing: switches.processing, memory: switches.memory, memoryRef: switches.memoryRef, finishedSteps: new Map(),
          actor: undefined, writer: undefined,
        }
        openTransactions.set(tx, open)
        const outcome = await callback(tx)
        if (open.finishedSteps.size > 0) await processedDrafts(tx, open)
        // Runs before the append: appending events must stay the last step of the transaction.
        const settled = open.settled.size > 0 ? await notifySettled(tx, open.settled, topic) : []
        const appended = open.drafts.length > 0 ? await appendChangeEvents(tx, await resolveEvents(tx, open), topic) : []
        published = [...settled, ...appended]
        appendedEvents = appended.length > 0
        return outcome
      })
      // Wakes in-process waiters after commit. Other processes rely on NOTIFY.
      for (const digest of published) waiters.publish(digest)
      if (appendedEvents) notifyChangesCommitted()
      return result
    },
  }
}

/**
 * The key of the feed's digests (the Hub's topics, `memory_ref`): `MIRABASE_API_KEY`, which is required when the switch
 * is on (`resolveDeveloperApiConfig`) and is the same on all replicas, so a memory's `memory_ref` stays the same across
 * restarts and replicas. It stays in this closure and never enters `engine.env`.
 *
 * What a rotation does depends on the digest. Topics live only in memory: during a rotation they differ between
 * replicas and the Hub falls back to the 5-second recheck, slower but not wrong. `memory_ref` is stored with each
 * event: events written after the rotation carry a new `memory_ref` for the same memory, and during a rolling change
 * replicas write different ones (`docs/environment-variables.json` says so to operators).
 *
 * It can be missing only in test setups that bypass `resolveCloudRuntime`, which get a random in-process value.
 */
function feedSecret(env: Readonly<Record<string, string | undefined>>): string {
  return env["MIRABASE_API_KEY"]?.trim() || randomBytes(32).toString("hex")
}

function topicSigner(secret: string): ChangeFeed["topic"] {
  return (tenant, spaceId) => createHmac("sha256", secret)
    .update(JSON.stringify(["mirabase.space-change/1", tenant, spaceId]), "utf8")
    .digest("hex")
}

function disabledTopic(tenant: string, spaceId: string): string {
  return createHash("sha256").update(JSON.stringify([tenant, spaceId]), "utf8").digest("hex")
}

export function createChangeFeed(env: Readonly<Record<string, string | undefined>>): ChangeFeed {
  const enabled = developerApiEnabled(env)
  const processingEvents = processingEventsEnabled(env)
  const memoryEvents = memoryEventsEnabled(env)
  const secret = enabled ? feedSecret(env) : ""
  const topic = enabled ? topicSigner(secret) : disabledTopic
  const memoryRef = memoryRefSigner(secret)
  const waiters = createChangeWaiterHub()
  return {
    enabled,
    processingEvents,
    memoryEvents,
    instrument: enabled
      ? (db) => instrumentDb(db, topic, waiters, { processing: processingEvents, memory: memoryEvents, memoryRef })
      : (db) => db,
    topic,
    waiters,
  }
}
