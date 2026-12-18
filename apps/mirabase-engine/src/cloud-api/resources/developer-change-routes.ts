import type { Hono } from "hono"

import { CONTENT_CHANGE_OPS, MEMORY_OPS, PROCESSING_OPS, type ChangeFeed, type ChangeOp } from "../../change-feed/feed.js"
import {
  latestChangeCursor, parseChangeCursor, readDisplayNames, readScopedChanges, recentChangeStart, waitForChanges, withActorNames,
  type ChangeFilter, type ChangePage, type ChangeRow, type ChangeScope,
} from "../../change-feed/read.js"
import { MAX_WAIT_SECONDS } from "../../change-feed/waiters.js"
import type { Queryable } from "@mirabase/database"

import type { Engine } from "../../engine.js"
import { EngineError } from "../../engine-error.js"
import { unknownQueryParameter } from "../../requests/unknown-query.js"
import { recordAccessEvent } from "../../access/access-events.js"
import { requireCapability, type AuthContext, type AuthServices } from "../../access/auth/index.js"
import { developerSpaceId } from "../developer-default-space.js"
import { seesWriters } from "../lineage.js"
import { authenticateCloudRequest, type CloudHonoEnv } from "../http.js"
import { waiterOwner } from "../prefer-wait.js"
import { recheckApiKey } from "../../access/tenant-scope.js"
import { requireBranch } from "../../branches/store.js"
import { latestBranchPosition, parseBranchChangeCursor, readBranchFeed } from "../branches/reads.js"
import { branchQuery } from "./developer-branch-param.js"
import { requireVisibleSpace } from "./developer-space-routes.js"

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 100
/**
 * Maximum pages of raw events fully filtered out by the read root that one long poll reads in a row before waiting, so
 * a backlog outside the read root cannot hold the request.
 */
const MAX_FILTERED_PAGES = 20

/**
 * Reads the main-line change feed, rewritten and filtered by the caller's read root. The cursor advances with the raw
 * sequence read: a fully filtered page is not returned and a long poll keeps waiting; a non-waiting request still
 * returns a page (possibly empty) whose `cursor` is past those events.
 */
function mainFeedReader(
  engine: Engine, auth: AuthContext, scope: ChangeScope, start: bigint, limit: number, waiting: boolean, ops: ReadonlySet<ChangeOp> | undefined,
  filter: ChangeFilter | undefined,
): () => Promise<ChangePage> {
  let after = start
  return async () => {
    for (let pages = 1; ; pages += 1) {
      const { page, last } = await readScopedChanges(engine.db, scope, {
        after, limit, principalId: auth.principal_id, ...(ops === undefined ? {} : { ops }), ...(filter === undefined ? {} : { filter }),
        writers: { admin: seesWriters(auth) },
      })
      after = last
      if (!waiting || page.data.length > 0 || !page.has_more || pages >= MAX_FILTERED_PAGES) return page
    }
  }
}

function validationError(message: string, field: string): EngineError {
  return new EngineError("validation_error", 422, message, field)
}

function single(raw: Readonly<Record<string, readonly string[]>>, key: string): string | undefined {
  const values = raw[key]
  if (values === undefined) return undefined
  if (values.length !== 1) throw validationError("query parameter must be specified once", key)
  return values[0]
}

function integerParameter(value: string | undefined, field: string, range: { readonly min: number; readonly max: number; readonly fallback: number }): number {
  if (value === undefined) return range.fallback
  const parsed = /^\d{1,4}$/u.test(value) ? Number(value) : Number.NaN
  if (!(parsed >= range.min && parsed <= range.max)) {
    throw validationError(`${field} must be an integer from ${String(range.min)} to ${String(range.max)}`, field)
  }
  return parsed
}

/** The operations `ops=` may name: the content operations, and the processing and memory events that are on. */
export function readableChangeOps(feed: Pick<ChangeFeed, "processingEvents" | "memoryEvents">): readonly ChangeOp[] {
  return [...CONTENT_CHANGE_OPS, ...(feed.processingEvents ? PROCESSING_OPS : []), ...(feed.memoryEvents ? MEMORY_OPS : [])]
}

/**
 * `ops=`: comma-separated list of operations to read. Accepted only when processing or memory events are enabled;
 * otherwise it is a 422 like any unknown parameter. Absent means the original five operations.
 */
function parseOps(value: string | undefined, readable: readonly ChangeOp[]): ReadonlySet<ChangeOp> | undefined {
  if (value === undefined) return undefined
  const all: ReadonlySet<string> = new Set(readable)
  const ops = value.split(",").map((item) => item.trim())
  const known = (op: string): op is ChangeOp => all.has(op)
  if (ops.length === 0 || ops.some((op) => !known(op)) || new Set(ops).size !== ops.length) {
    throw validationError(`ops is a comma-separated list of distinct values from ${readable.join(", ")}`, "ops")
  }
  return new Set(ops.filter(known))
}

/** Query parameters that select changes by who made them and in which session; on `changes` and `activity`. */
const FILTER_PARAMETERS = ["actor_id", "exclude_actor", "session_id"] as const

/**
 * A principal named in a filter: its id, or `me` for the caller. An id of another tenant, or one that does not exist,
 * is accepted and matches nothing, so the answer says nothing about which ids exist.
 */
function principalParameter(raw: Readonly<Record<string, readonly string[]>>, key: string, auth: AuthContext): string | undefined {
  const value = single(raw, key)?.trim()
  if (value === undefined) return undefined
  if (value === "" || value.length > 256) throw validationError(`${key} is a principal id or me`, key)
  return value === "me" ? auth.principal_id : value
}

/**
 * `actor_id`, `exclude_actor` and `session_id`. They combine (all must hold); `actor_id` equal to `exclude_actor`
 * selects nothing by construction and is a 422, after `me` is resolved.
 */
export function parseChangeFilter(raw: Readonly<Record<string, readonly string[]>>, auth: AuthContext): ChangeFilter | undefined {
  const actorId = principalParameter(raw, "actor_id", auth)
  const excludeActor = principalParameter(raw, "exclude_actor", auth)
  const session = single(raw, "session_id")?.trim()
  if (session !== undefined && (session === "" || session.length > 256)) throw validationError("session_id is 1 to 256 characters", "session_id")
  if (actorId !== undefined && actorId === excludeActor) {
    throw validationError("actor_id and exclude_actor name the same principal; nothing could match", "exclude_actor")
  }
  if (actorId === undefined && excludeActor === undefined && session === undefined) return undefined
  return {
    ...(actorId === undefined ? {} : { actorId }),
    ...(excludeActor === undefined ? {} : { excludeActor }),
    ...(session === undefined ? {} : { sessionId: session }),
  }
}

/**
 * `connection_id` on `changes` only: the connection a change was written through, as `written_by` shows it to the
 * caller (`change-feed/read.ts`, `ChangeFilter`). Not on `activity`, whose conflict counts come from the request log,
 * which records no connection.
 */
function connectionParameter(raw: Readonly<Record<string, readonly string[]>>): string | undefined {
  const value = single(raw, "connection_id")?.trim()
  if (value === undefined) return undefined
  if (value === "" || value.length > 256) throw validationError("connection_id is 1 to 256 characters", "connection_id")
  return value
}

function parseChangesQuery(raw: Readonly<Record<string, readonly string[]>>, auth: AuthContext, feed: Pick<ChangeFeed, "processingEvents" | "memoryEvents">) {
  const opsAccepted = feed.processingEvents || feed.memoryEvents
  const allowed = [
    ...(opsAccepted ? ["cursor", "wait", "limit", "branch", "ops"] : ["cursor", "wait", "limit", "branch"]), ...FILTER_PARAMETERS, "connection_id",
  ]
  const unknown = Object.keys(raw).find((key) => !allowed.includes(key))
  if (unknown !== undefined) throw unknownQueryParameter(unknown, allowed)
  const cursor = single(raw, "cursor")
  if (cursor === "" || (cursor?.length ?? 0) > 1024) throw validationError("cursor is not valid", "cursor")
  const ops = opsAccepted ? parseOps(single(raw, "ops"), readableChangeOps(feed)) : undefined
  const parsed = parseChangeFilter(raw, auth)
  const connectionId = connectionParameter(raw)
  const filter = connectionId === undefined ? parsed : { ...parsed, connectionId }
  return {
    cursor,
    ...(ops === undefined ? {} : { ops }),
    ...(filter === undefined ? {} : { filter }),
    waitSeconds: integerParameter(single(raw, "wait"), "wait", { min: 0, max: MAX_WAIT_SECONDS, fallback: 0 }),
    limit: integerParameter(single(raw, "limit"), "limit", { min: 1, max: MAX_LIMIT, fallback: DEFAULT_LIMIT }),
  }
}

/**
 * Branch view: waiting and rechecking are the same as for main, topics are per Space, and pages come from the branch.
 */
async function branchChanges(engine: Engine, auth: AuthContext, input: {
  readonly scope: { readonly tenantId: string; readonly spaceId: string }
  readonly spaceId: string
  readonly branchId: string
  readonly query: ReturnType<typeof parseChangesQuery>
  readonly signal: AbortSignal
}) {
  const { scope, spaceId, branchId, query, signal } = input
  const branch = await requireBranch(engine.db, scope, branchId)
  const after = query.cursor === undefined ? await latestBranchPosition(engine.db, scope, branch) : parseBranchChangeCursor(scope, branchId, query.cursor)
  const page = await waitForChanges({
    read: async () => readBranchFeed(engine.db, scope, await requireBranch(engine.db, scope, branchId), { after, limit: query.limit }),
    reauthorize: async () => {
      await recheckApiKey(engine.db, auth)
      await requireVisibleSpace(engine, auth, spaceId)
    },
    enter: () => engine.changeFeed.waiters.enter({
      owner: waiterOwner(auth), topic: engine.changeFeed.topic(auth.tenant_id, spaceId),
    }),
    waitMs: query.waitSeconds * 1_000,
    signal,
  })
  if (page.data.length > 0) {
    await recordAccessEvent(engine.db, auth, { action: "changes.read", resourceKind: "branch", resourceId: branchId, spaceId })
  }
  return page
}

/** Maximum events an activity summary looks back over and maximum files listed per actor, so the read is bounded. */
const ACTIVITY_MAX_EVENTS = 1000
const ACTIVITY_FILES_PER_ACTOR = 50
const ACTIVITY_DEFAULT_DAYS = 7
const ACTIVITY_MAX_DAYS = 30

type ActivityFile = {
  readonly entry_id: string
  readonly path?: string
  readonly op: ChangeRow["op"]
  readonly version_id?: string
  readonly changed_at: string
  readonly change_count: number
}

type ActivityActor = {
  readonly principal_id?: string
  /** The principal's display name, null when it has none; only with `principal_id`. */
  readonly display_name?: string | null
  readonly last_changed_at: string
  readonly change_count: number
  /** 412 and 428 answers to this actor's writes in the Space within the window; absent with `session_id`. */
  readonly conflicts?: number
  readonly files: readonly ActivityFile[]
  readonly files_truncated?: true
}

type ConflictCount = { readonly principal_id: string; readonly conflicts: number; readonly last_at: string }

/**
 * Conflicts in the Space since `since`: requests answered 412 `precondition_failed` or 428 `precondition_required`, per
 * principal, read from the request log (`api_request_logs`, through the partial indexes `api_request_logs_412_ix` and `_428_ix`),
 * so counting adds no write to any request. The log is best effort (a tenant over its daily row cap stops logging), and
 * a 412 inside a batch item is not a request of its own, so the count is a lower bound. `only` limits it to one
 * principal: a caller with a read root sees only its own.
 */
async function readConflicts(db: Queryable, tenant: string, spaceId: string, input: {
  readonly since: string
  readonly filter: ChangeFilter | undefined
  readonly only: string | undefined
}): Promise<readonly ConflictCount[]> {
  const params: unknown[] = [tenant, spaceId, input.since]
  const conditions: string[] = []
  // A caller limited to itself that asks for someone else has nothing to count.
  if (input.only !== undefined && input.filter?.actorId !== undefined && input.filter.actorId !== input.only) return []
  const actor = input.only ?? input.filter?.actorId
  if (actor !== undefined) conditions.push(`principal_id = $${String(params.push(actor))}`)
  if (input.filter?.excludeActor !== undefined) conditions.push(`principal_id <> $${String(params.push(input.filter.excludeActor))}`)
  return (await db.query<ConflictCount>(conflictCountSql(conditions), params)).rows
}

/**
 * The statement of readConflicts; `conditions` are added with AND. The status test is written as `status = 412 OR status
 * = 428`, not `status IN (412, 428)`: each arm implies one partial index's predicate, so the planner can OR the two
 * index scans; an `IN` list is not split into arms for partial index matching, which leaves a scan of the tenant's log.
 * `agent-coordination.test.ts` checks the plan.
 */
export function conflictCountSql(conditions: readonly string[]): string {
  return `SELECT principal_id, count(*)::int AS conflicts,
            to_char(max(created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS last_at
       FROM api_request_logs
      WHERE tenant = $1 AND space_id = $2 AND created_at >= $3::timestamptz AND (status = 412 OR status = 428)
        AND error_code IN ('precondition_failed', 'precondition_required')${conditions.map((condition) => ` AND ${condition}`).join("")}
      GROUP BY principal_id`
}

/**
 * Summarizes events by actor, then by entry: each entry keeps its latest change (path, op, version, time) and its
 * change count. Actors and files are ordered by latest change. Input is in ascending sequence order, so later events
 * overwrite earlier ones.
 */
function summarizeActivity(
  events: readonly ChangeRow[],
  extras: { readonly names: ReadonlyMap<string, string | null>; readonly conflicts: readonly ConflictCount[] | undefined },
): ActivityActor[] {
  const actors = new Map<string, { last: string; count: number; files: Map<string, ActivityFile> }>()
  for (const event of events) {
    const key = event.actor_principal_id ?? ""
    const actor = actors.get(key) ?? { last: event.created_at, count: 0, files: new Map<string, ActivityFile>() }
    actor.last = event.created_at
    actor.count += 1
    const before = actor.files.get(event.entry_id)
    actor.files.set(event.entry_id, {
      entry_id: event.entry_id,
      ...(event.path === undefined ? {} : { path: event.path }),
      op: event.op,
      ...(event.version_id === undefined ? {} : { version_id: event.version_id }),
      changed_at: event.created_at,
      change_count: (before?.change_count ?? 0) + 1,
    })
    actors.set(key, actor)
  }
  const conflicts = new Map((extras.conflicts ?? []).map((row) => [row.principal_id, row]))
  const summarized: ActivityActor[] = [...actors].map(([principalId, actor]) => {
    const files = [...actor.files.values()].sort((a, b) => b.changed_at.localeCompare(a.changed_at))
    return {
      ...(principalId === "" ? {} : { principal_id: principalId, display_name: extras.names.get(principalId) ?? null }),
      last_changed_at: actor.last,
      change_count: actor.count,
      ...(extras.conflicts === undefined ? {} : { conflicts: principalId === "" ? 0 : conflicts.get(principalId)?.conflicts ?? 0 }),
      files: files.slice(0, ACTIVITY_FILES_PER_ACTOR),
      ...(files.length > ACTIVITY_FILES_PER_ACTOR ? { files_truncated: true as const } : {}),
    }
  })
  // An actor whose writes were all refused changed nothing, yet is the one others most need to see: it is listed with
  // no changes, and its latest conflict stands in for its latest change.
  for (const row of extras.conflicts ?? []) {
    if (actors.has(row.principal_id)) continue
    summarized.push({
      principal_id: row.principal_id, display_name: extras.names.get(row.principal_id) ?? null,
      last_changed_at: row.last_at, change_count: 0, conflicts: row.conflicts, files: [],
    })
  }
  return summarized.sort((a, b) => b.last_changed_at.localeCompare(a.last_changed_at))
}

export function registerDeveloperChangeRoutes(app: Hono<CloudHonoEnv>, engine: Engine, authServices: AuthServices): void {
  // Recent activity: the change feed summarized by actor, for an agent to see what others are doing before it edits. It
  // reads the change feed with the same read-root rewriting, so it sees no more than `changes`.
  app.get("/v2/spaces/:space_id/activity", async (context) => {
    const auth = await authenticateCloudRequest(context, authServices)
    requireCapability(auth, "knowledge:read")
    const spaceId = developerSpaceId(context)
    const raw = context.req.queries()
    const allowed = ["days", ...FILTER_PARAMETERS]
    const unknown = Object.keys(raw).find((key) => !allowed.includes(key))
    if (unknown !== undefined) throw unknownQueryParameter(unknown, allowed)
    const days = integerParameter(single(raw, "days"), "days", { min: 1, max: ACTIVITY_MAX_DAYS, fallback: ACTIVITY_DEFAULT_DAYS })
    const filter = parseChangeFilter(raw, auth)
    await requireVisibleSpace(engine, auth, spaceId)
    const scope = { tenantId: auth.tenant_id, spaceId }
    const since = new Date(Date.now() - days * 86_400_000).toISOString()
    const start = await recentChangeStart(engine.db, scope, ACTIVITY_MAX_EVENTS)
    const { page, rooted } = await readScopedChanges(engine.db, scope, {
      after: start.after, limit: ACTIVITY_MAX_EVENTS, principalId: auth.principal_id, ...(filter === undefined ? {} : { filter }),
    })
    const recent = page.data.filter((event) => event.created_at >= since)
    // The request log has no session, so conflicts are not counted per session. A caller with a read root does not see
    // the whole Space's changes and sees only its own conflicts.
    const conflicts = filter?.sessionId === undefined
      ? await readConflicts(engine.db, auth.tenant_id, spaceId, { since, filter, only: rooted ? auth.principal_id : undefined })
      : undefined
    const names = await readDisplayNames(engine.db, auth.tenant_id, new Set([
      ...recent.flatMap((event) => (event.actor_principal_id === undefined ? [] : [event.actor_principal_id])),
      ...(conflicts ?? []).map((row) => row.principal_id),
    ]))
    if (recent.length > 0) {
      await recordAccessEvent(engine.db, auth, { action: "changes.read", resourceKind: "space", resourceId: spaceId, spaceId })
    }
    return context.json({
      since,
      // The look-back hit its cap and the event at the cap is still inside the window: earlier changes are not counted.
      truncated: start.capped && page.data.length > 0 && (page.data[0]?.created_at ?? "") >= since,
      ...(conflicts === undefined ? {} : { conflicts: conflicts.reduce((sum, row) => sum + row.conflicts, 0) }),
      data: summarizeActivity(recent, { names, conflicts }),
    })
  })

  app.get("/v2/spaces/:space_id/changes", async (context) => {
    const auth = await authenticateCloudRequest(context, authServices)
    requireCapability(auth, "knowledge:read")
    const spaceId = developerSpaceId(context)
    const query = parseChangesQuery(context.req.queries(), auth, engine.changeFeed)
    await requireVisibleSpace(engine, auth, spaceId)
    const scope = { tenantId: auth.tenant_id, spaceId }
    // Before the branch is resolved: the combination is refused whatever the branch is.
    if (query.filter !== undefined && Object.hasOwn(context.req.queries(), "branch")) {
      const field = [...FILTER_PARAMETERS, "connection_id"].find((key) => Object.hasOwn(context.req.queries(), key)) ?? "actor_id"
      throw validationError(`${field} applies to the main line only`, field)
    }
    const branchId = await branchQuery(engine, auth, spaceId, context.req.queries())
    if (branchId !== undefined && query.ops !== undefined) throw validationError("ops applies to the main line only", "ops")
    if (branchId !== undefined) {
      const page = await branchChanges(engine, auth, { scope, spaceId, branchId, query, signal: context.req.raw.signal })
      return context.json({ ...page, data: await withActorNames(engine.db, auth.tenant_id, page.data) })
    }
    // No cursor means from now: `tree` gives the full snapshot and its `cursor` continues here.
    const after = parseChangeCursor(scope, query.cursor ?? await latestChangeCursor(engine.db, scope))
    const page = await waitForChanges({
      read: mainFeedReader(engine, auth, scope, after, query.limit, query.waitSeconds > 0, query.ops, query.filter),
      reauthorize: async () => {
        await recheckApiKey(engine.db, auth)
        await requireVisibleSpace(engine, auth, spaceId)
      },
      enter: () => engine.changeFeed.waiters.enter({
        owner: waiterOwner(auth), topic: engine.changeFeed.topic(auth.tenant_id, spaceId),
      }),
      waitMs: query.waitSeconds * 1_000,
      signal: context.req.raw.signal,
    })
    // An empty page read no content; long-poll callers return every 30 seconds, so it is not recorded.
    if (page.data.length > 0) {
      await recordAccessEvent(engine.db, auth, {
        action: "changes.read", resourceKind: "space", resourceId: spaceId, spaceId,
      })
    }
    return context.json({ ...page, data: await withActorNames(engine.db, auth.tenant_id, page.data) })
  })
}
