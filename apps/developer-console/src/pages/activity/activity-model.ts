/**
 * What the Activity page works out from the request log and the audit log. Pure: no component, no edition, no clock of
 * its own (`now` is passed in), so every rule here has a test without a DOM.
 */
import { COMMON_ROUTES, isErrorCode, statusTone } from "../../observe/logs-model.ts"
import type { AuditEvent, RequestLog, RequestLogFilters, RetrievalTrace } from "../../observe/types.ts"
import type { OpenKind } from "../../x/open.ts"
import type { AgentSource } from "../agents/contract.ts"
import { rowOfKey } from "../agents/sources.ts"
import { logReads, type ActivityFilters, type AgentRef } from "./address.ts"

/** The log's largest page. */
export const PAGE_SIZE = 100

// ---- Several paged reads as one list ----

/** One paged read of the log: its filters, what was read so far, and the cursor while there is more. */
export type LogRead = { readonly filters: RequestLogFilters; readonly rows: readonly RequestLog[]; readonly next: string | undefined }

/** Newest first, as the log orders its rows: by time (which may carry microseconds), then by id. */
export function newestFirst(a: Pick<RequestLog, "created_at" | "id">, b: Pick<RequestLog, "created_at" | "id">): number {
  if (a.created_at !== b.created_at) {
    const apart = Date.parse(b.created_at) - Date.parse(a.created_at)
    if (apart !== 0 && !Number.isNaN(apart)) return apart
    return a.created_at < b.created_at ? 1 : -1
  }
  return a.id === b.id ? 0 : a.id < b.id ? 1 : -1
}

/**
 * The row below which the merged list would have holes: of the reads that go on, the last row that is the newest. A
 * read that ended has no say. `undefined`: every read ended, everything can be shown.
 */
export function horizonOf(reads: readonly LogRead[]): RequestLog | undefined {
  const ends = reads.flatMap((read) => (read.next === undefined ? [] : read.rows.slice(-1)))
  return [...ends].sort(newestFirst)[0]
}

/** The reads as one list, each request once, down to the horizon. `more`: requests that Live brought. */
export function mergeReads(reads: readonly LogRead[], more: readonly RequestLog[] = []): readonly RequestLog[] {
  const byId = new Map<string, RequestLog>()
  for (const log of [...reads.flatMap((read) => read.rows), ...more]) byId.set(log.id, log)
  const horizon = horizonOf(reads)
  return [...byId.values()].filter((log) => horizon === undefined || newestFirst(log, horizon) <= 0).sort(newestFirst)
}

/** The reads `Load more` goes on with: those that have not yet a whole page waiting under the horizon. */
export function dueReads(reads: readonly LogRead[]): readonly LogRead[] {
  const horizon = horizonOf(reads)
  return horizon === undefined ? [] : reads.filter((read) => read.next !== undefined && read.rows.filter((log) => newestFirst(log, horizon) > 0).length < PAGE_SIZE)
}

// ---- What this console asked for itself ----

/** The requests a person makes in the console on purpose; its other requests only fill its pages. */
export const RETRIEVAL_ROUTES = ["POST /v2/retrieval/search", "POST /v2/retrieval/context", "POST /v2/retrieval/answer"] as const
const isRetrieval = (route: string): boolean => (RETRIEVAL_ROUTES as readonly string[]).includes(route)

/** Whether the list adds the searches, contexts and answers sent from the console: not when a source or an agent is asked for. */
const addsConsole = (filters: ActivityFilters): boolean => filters.source === undefined && filters.agent === undefined

/** The extra reads for `You · Console`: one per route, because the log takes one route at a time. */
export function consoleReads(filters: ActivityFilters, now: number = Date.now()): readonly RequestLogFilters[] {
  if (!addsConsole(filters)) return []
  const routes = filters.operation === undefined ? RETRIEVAL_ROUTES : RETRIEVAL_ROUTES.filter((route) => route === filters.operation)
  return routes.flatMap((operation) => logReads({ ...filters, operation, source: "console" }, undefined, now))
}

/**
 * The reads this page and the queue make for themselves. With a key in place of a console session they are logged like
 * any request of that key, and a list that polls would fill with its own polling.
 */
const PAGE_ROUTES: ReadonlySet<string> = new Set([
  "GET /v2/request-logs", "GET /v2/request-logs/:log_id", "GET /v2/retrieval/traces/:trace_id", "GET /v2/audit/events", "GET /v2/queue",
])

/** Left out of the list, and counted: a read of this page by the person's own key, unless the filters ask for it. */
export function isOwnPageRead(log: RequestLog, self: string, filters: ActivityFilters): boolean {
  return addsConsole(filters) && filters.operation === undefined && log.principal_id === self && PAGE_ROUTES.has(log.route)
}

// ---- Live ----

export const LIVE_MS = 10_000
export const LIVE_LIMIT_MS = 10 * 60_000
/** A request is logged when it ends, under the time it began, so each read looks back a little and drops what it knows. */
export const LIVE_OVERLAP_MS = 60_000

/** What a tick of the timer does: nothing while the tab is hidden, and Live ends by itself after ten minutes. */
export function liveStep(at: { readonly startedAt: number; readonly now: number; readonly visible: boolean }): "read" | "skip" | "pause" {
  return at.now - at.startedAt >= LIVE_LIMIT_MS ? "pause" : at.visible ? "read" : "skip"
}

/**
 * The one read of a tick. Reading the log is itself written to the audit log, so Live never splits its read by
 * credential, key or class of status as the list does: it asks for what one read can say, and `inFilters` does the rest.
 */
export function liveRead(filters: ActivityFilters, keyIds: readonly string[] | undefined, since: number): RequestLogFilters {
  const { operation, client, error, source, status } = filters
  return {
    since: new Date(since - LIVE_OVERLAP_MS).toISOString(),
    ...(operation === undefined ? {} : { route: operation }), ...(client === undefined ? {} : { client }), ...(error === undefined ? {} : { error_code: error }),
    ...(keyIds?.length === 1 && keyIds[0] !== undefined ? { key_id: keyIds[0] } : {}),
    ...(source === undefined || source === "all" ? {} : { auth: source }),
    ...(status === undefined || status === "failed" ? {} : { status_class: status }),
  }
}

export const isFailed = (log: Pick<RequestLog, "status">): boolean => log.status >= 400

/** Whether a request belongs in the list of these filters: the same answer as `logReads` and `consoleReads` give. */
export function inFilters(log: RequestLog, filters: ActivityFilters, keyIds: readonly string[] | undefined): boolean {
  const { operation, client, error, source, status } = filters
  if (operation !== undefined && log.route !== operation) return false
  if (client !== undefined && log.client !== client) return false
  if (error !== undefined && log.error_code !== error) return false
  if (keyIds !== undefined && (log.key_id === undefined || !keyIds.includes(log.key_id))) return false
  if (status === "failed" ? !isFailed(log) : status !== undefined && `${String(Math.floor(log.status / 100))}xx` !== status) return false
  if (source !== undefined) return source === "all" || log.auth === source
  return log.auth !== "console" || keyIds !== undefined || isRetrieval(log.route)
}

// ---- A row's words ----

const OPERATIONS: ReadonlyMap<string, string> = new Map([
  ["POST /v2/retrieval/search", "retrieval.search"], ["POST /v2/retrieval/context", "retrieval.context"], ["POST /v2/retrieval/answer", "retrieval.answer"],
  ["GET /v2/spaces/:space_id/files", "files.read"], ["PUT /v2/spaces/:space_id/files", "files.write"], ["POST /v2/spaces/:space_id/ingest", "files.ingest"],
  ["GET /v2/entries", "entries.list"], ["GET /v2/memories", "memories.list"], ["POST /mcp", "mcp"],
])

/** The short name of an operation; a route without one is written as the log has it, without the version. */
export const operationName = (route: string): string => OPERATIONS.get(route) ?? route.replace(" /v2/", " /")

/** The operations to choose from: the common ones, those of the loaded rows and the one in force, by name. */
export function operationChoices(seen: readonly RequestLog[], current: string | undefined): readonly string[] {
  const routes = new Set([...COMMON_ROUTES, ...seen.map((log) => log.route), ...(current === undefined ? [] : [current])])
  return [...routes].sort((a, b) => operationName(a).localeCompare(operationName(b)))
}

/** The error codes to choose from: those of the loaded rows and the one in force. A code the log cannot filter by is left out. */
export function errorChoices(seen: readonly RequestLog[], current: string | undefined): readonly string[] {
  return [...new Set([...seen.flatMap((log) => (log.error_code === undefined ? [] : [log.error_code])), ...(current === undefined ? [] : [current])])].filter(isErrorCode).sort()
}

const CLIENT_SHORT: Readonly<Record<string, string>> = { "sdk-typescript": "sdk-ts", "sdk-python": "sdk-py" }
/** `2.1.14` -> `2.1`. */
const shortVersion = (version: string): string => /^v?\d+\.\d+/u.exec(version)?.[0] ?? version

/**
 * The program that sent the request, as a product token: `claude-code/2.1`, `sdk-ts/0.11`, `console`. An MCP client
 * gives its own name; one that sent only a token has it in the version. `undefined` when the log knows none.
 */
export function clientText(log: Pick<RequestLog, "client" | "client_name" | "client_version">, whole = false): string | undefined {
  const given = log.client_version ?? ""
  const slash = given.indexOf("/")
  const name = log.client_name ?? (log.client === "mcp" && slash > 0 ? given.slice(0, slash) : CLIENT_SHORT[log.client] ?? log.client)
  if (name === "unknown" || name === "") return undefined
  const version = slash > 0 ? given.slice(slash + 1) : given
  return version === "" ? name : `${name}/${whole ? version : shortVersion(version)}`
}

/** Who sent a request, before it is worded: an agent or key with the person behind it, or a person in the console. */
export type Who = {
  readonly icon: "agent" | "key" | "person"
  /** The name as given (`rowName` words it); `undefined` when it is a person whose name is `person`. */
  readonly name?: string
  readonly personId?: string
  readonly person?: string
  readonly console: boolean
  /** The row of the Agents page it belongs to. */
  readonly agent?: AgentRef
}

export function whoOf(log: RequestLog, rows: readonly AgentSource[], people: ReadonlyMap<string, string>): Who {
  if (log.auth === "console") {
    const person = people.get(log.principal_id)
    return { icon: "person", console: true, personId: log.principal_id, ...(person === undefined ? {} : { person }) }
  }
  const row = rowOfKey(rows, log.key_id)
  if (row === undefined) return { icon: log.auth === "token" ? "agent" : "key", console: false, name: log.key_name ?? log.key_prefix ?? log.key_id ?? log.principal_id }
  const person = row.person ?? (row.personId === undefined ? undefined : people.get(row.personId))
  return {
    icon: row.group === "key" ? "key" : "agent", console: false, name: row.name,
    ...(row.personId === undefined ? {} : { personId: row.personId }), ...(person === undefined ? {} : { person }),
    ...(row.open === undefined ? {} : { agent: { kind: row.open, id: row.id } }),
  }
}

/** The word beside a failed request (`reason.<word>` of the strings), or the code itself where the page has none. */
export type ReasonWord = "noAccess" | "needsReview" | "unavailable" | "modelFailed" | "noModel" | "rateLimit" | "limitReached" | "notFound" | "conflict" | "tooLarge" | "notValid" | "timedOut" | "serverError"
const REASONS: Readonly<Record<string, ReasonWord>> = {
  forbidden: "noAccess", outside_read_root: "noAccess", outside_write_root: "noAccess", insufficient_scope: "noAccess", proposal_required: "needsReview", rate_limited: "rateLimit",
  quota_exceeded: "limitReached", budget_exceeded: "limitReached", balance_insufficient: "limitReached", key_token_limit_reached: "limitReached", tenant_limit_reached: "limitReached",
  not_found: "notFound", conflict: "conflict", payload_too_large: "tooLarge", validation_error: "notValid", deadline_exceeded: "timedOut", internal_error: "serverError",
  service_unavailable: "unavailable", table_unavailable: "unavailable", object_store_unavailable: "unavailable", original_unavailable: "unavailable",
  model_failed: "modelFailed", answer_not_configured: "noModel", embedding_not_configured: "noModel",
}
export function reasonOf(log: Pick<RequestLog, "status" | "error_code">): { readonly word: ReasonWord } | { readonly code: string } | undefined {
  if (!isFailed(log)) return undefined
  const word = log.error_code === undefined ? undefined : REASONS[log.error_code]
  if (word !== undefined) return { word }
  if (log.error_code !== undefined) return { code: log.error_code }
  return statusTone(log.status) === "server" ? { word: "serverError" } : undefined
}

/** Every word of the text is somewhere in the row. */
export function matchesText(text: string, parts: readonly (string | undefined)[]): boolean {
  const row = parts.filter((part) => part !== undefined).join("\n").toLowerCase()
  return text.toLowerCase().split(/\s+/u).every((word) => row.includes(word))
}

/** The local calendar day of a time, as a key. */
export function dayOf(at: string | number | Date): string {
  const date = new Date(at)
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1)}-${String(date.getDate())}`
}

/** Whether a day is today or yesterday on the person's clock. Yesterday is a calendar day, also when the clocks change. */
export function nearDay(at: string, now: number): "today" | "yesterday" | undefined {
  const today = new Date(now)
  const before = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  return dayOf(at) === dayOf(today) ? "today" : dayOf(at) === dayOf(before) ? "yesterday" : undefined
}

// ---- The export ----

/** One field: quoted where it must be, and a text a spreadsheet would run as a formula starts with an apostrophe. */
function field(value: string | number | undefined): string {
  if (value === undefined) return ""
  const text = typeof value === "string" && /^[=+\-@\t\r]/u.test(value) ? `'${value}` : String(value)
  return /[",\n\r]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export const CSV_COLUMNS = ["time", "status", "error_code", "agent", "person", "credential", "operation", "client", "client_version", "latency_ms", "request_id", "trace_id", "log_id"] as const

/** The rows as CSV. The heads are the API's words, the same in every language; `nameOf` gives the names on screen. */
export function csvOf(rows: readonly RequestLog[], nameOf: (log: RequestLog) => { readonly name: string; readonly person: string | undefined }): string {
  const lines = rows.map((log) => {
    const { name, person } = nameOf(log)
    return [log.created_at, log.status, log.error_code, name, person, log.auth, log.route, log.client_name ?? log.client, log.client_version, log.duration_ms, log.request_id, log.trace_id, log.id].map(field).join(",")
  })
  return `${[CSV_COLUMNS.join(","), ...lines].join("\r\n")}\r\n`
}

// ---- A trace ----

export type TokenPart = { readonly source: string; readonly used: number; /** Its width in the strip, in percent. */ readonly share: number }

/** The strip of tokens per source. `undefined` for a trace without a token count (a search). */
export function tokensOf(summary: RetrievalTrace["summary"]): { readonly used: number; readonly budget: number | undefined; readonly parts: readonly TokenPart[] } | undefined {
  if (summary.tokens_used === undefined) return undefined
  const sources = (summary.sources ?? []).filter((source) => (source.used ?? 0) > 0)
  const whole = Math.max(summary.budget_tokens ?? 0, summary.tokens_used, sources.reduce((sum, source) => sum + (source.used ?? 0), 0), 1)
  return { used: summary.tokens_used, budget: summary.budget_tokens, parts: sources.map(({ source, used = 0 }) => ({ source, used, share: (used / whole) * 100 })) }
}

/** What the answer cited, by file, in the order the files first appear. */
export function receivedOf(citations: RetrievalTrace["citations"]): readonly { readonly entryId: string; readonly items: number }[] {
  const counts = new Map<string, number>()
  for (const { entry_id: id } of citations) counts.set(id, (counts.get(id) ?? 0) + 1)
  return [...counts].map(([entryId, items]) => ({ entryId, items }))
}

/** The memories at the head of a context or an answer; a search has no order of sources. */
export const memoriesFirst = (trace: Pick<RetrievalTrace, "kind" | "summary">): number =>
  (trace.kind === "search" ? 0 : trace.summary.sources?.find((source) => source.source === "memory")?.picked ?? 0)

/** The help for a failed request (`help.<key>`). A 429 says only what its code says: the log holds no limit and no plan. */
export type HelpKey = "access" | "review" | "model" | "noModel" | "notFound" | "conflict" | "tooLarge" | "notValid" | "rate" | "quota" | "jobs" | "slow" | "timeout" | "server" | "other"
const HELP: Readonly<Record<string, HelpKey>> = {
  rate_limited: "rate", quota_exceeded: "quota", budget_exceeded: "quota", balance_insufficient: "quota", key_token_limit_reached: "quota", tenant_limit_reached: "quota",
  too_many_jobs: "jobs", too_many_waiters: "slow", deadline_exceeded: "timeout",
  proposal_required: "review", model_failed: "model", answer_not_configured: "noModel", embedding_not_configured: "noModel",
}
export function helpOf(log: Pick<RequestLog, "status" | "error_code">): HelpKey {
  const own = log.error_code === undefined ? undefined : HELP[log.error_code]
  if (own !== undefined) return own
  const { status } = log
  return status === 403 ? "access" : status === 404 ? "notFound" : status === 409 ? "conflict" : status === 413 ? "tooLarge" : status === 400 || status === 422 ? "notValid"
    : status === 429 ? "slow" : status >= 500 ? "server" : "other"
}

// ---- What changed ----

/** Reads whose names do not end in `.read`. Everything else is shown, so that no change is dropped for being unknown here. */
const READS: ReadonlySet<string> = new Set([
  "entry.card", "entry.dossier", "entry.snapshot", "entry.classification", "entry.lineage",
  "version.content", "version.content_url", "version.diff", "version.metadata", "version.original", "branch.diff",
  "export.download", "tenant.export", "retrieval.recall", "retrieval.answer", "retrieval.search", "retrieval.context", "retrieval.trace_read",
  "knowledge.table.aggregate", "memory.list", "memory.view", "memory.provenance", "memory.forget_request.list",
  "mira.context", "mira.answer", "mira.search", "mira.recall", "mira.whoami", "mira.activity", "mira.list_recent", "mira.entry_counts", "mira.import_status",
])
export const isReadEvent = (action: string): boolean => action.endsWith(".read") || READS.has(action)

export type ChangeVerb =
  | "create" | "change" | "remove" | "show" | "revoke" | "rotate" | "merge" | "abandon" | "rollBack" | "delete" | "trash" | "restore" | "purge" | "start" | "cancel"
  | "correct" | "confirm" | "review" | "exclude" | "erase" | "forget" | "undo" | "approve" | "reject" | "withdraw" | "transfer" | "connect" | "invite" | "join" | "leave" | "close"
export type ChangeObject =
  | "access" | "key" | "identity" | "memoryChange" | "branch" | "file" | "export" | "import" | "job" | "memory" | "consolidation" | "forgetRequest" | "memoryProposal" | "memorySettings" | "member" | "proposal"
  | "snapshot" | "space" | "spaceOwner" | "webhook" | "webhookSecret" | "agent" | "agentAccess" | "agentSettings" | "person" | "invitation" | "team" | "teamOwner" | "role" | "teamSettings" | "budget" | "keyLimit"

const CHANGES: Readonly<Record<string, readonly [ChangeVerb, ChangeObject]>> = {
  "acl.set": ["change", "access"], "acl.remove": ["remove", "access"],
  "api_key.issue": ["create", "key"], "api_key.reveal": ["show", "key"], "api_key.revoke": ["revoke", "key"], "api_key.rotate": ["rotate", "key"],
  "branch.create": ["create", "branch"], "branch.merge": ["merge", "branch"], "branch.abandon": ["abandon", "branch"], "branch.rollback": ["rollBack", "branch"],
  "entry.delete": ["delete", "file"], "entry.trash": ["trash", "file"], "entry.restore": ["restore", "file"], "entry.purge": ["purge", "file"],
  "export.create": ["create", "export"], "import.create": ["start", "import"], "job.cancel": ["cancel", "job"], "tree_job.cancel": ["cancel", "job"],
  "memory.create": ["create", "memory"], "memory.update": ["change", "memory"], "memory.correct": ["correct", "memory"], "memory.confirm": ["confirm", "memory"], "memory.review": ["review", "memory"],
  "memory.exclude": ["exclude", "file"], "memory.erase": ["erase", "memory"], "memory.forget": ["forget", "memory"], "memory.restore": ["restore", "memory"], "memory.undo": ["undo", "memoryChange"],
  "memory.dream.start": ["start", "consolidation"], "memory.dream.undo": ["undo", "consolidation"], "memory.forget_request.undo": ["undo", "forgetRequest"],
  "memory.proposal.approve": ["approve", "memoryProposal"], "memory.proposal.reject": ["reject", "memoryProposal"], "memory.settings.update": ["change", "memorySettings"],
  "principal.create": ["create", "identity"], "principal.update": ["change", "identity"],
  "proposal.create": ["create", "proposal"], "proposal.approve": ["approve", "proposal"], "proposal.reject": ["reject", "proposal"], "proposal.withdraw": ["withdraw", "proposal"],
  "snapshot.create": ["create", "snapshot"], "snapshot.delete": ["delete", "snapshot"],
  "space.create": ["create", "space"], "space.update": ["change", "space"], "space.delete": ["delete", "space"], "space.transfer_owner": ["transfer", "spaceOwner"],
  "webhook.create": ["create", "webhook"], "webhook.update": ["change", "webhook"], "webhook.delete": ["delete", "webhook"], "webhook.rotate_secret": ["rotate", "webhookSecret"],
  "delegation.revoke": ["revoke", "agentAccess"], "oauth.grant_create": ["connect", "agent"], "oauth.grant_update": ["change", "agentAccess"], "oauth.grant_revoke": ["revoke", "agentAccess"], "oauth.settings_update": ["change", "agentSettings"],
  "team.invite": ["invite", "person"], "team.invite_revoke": ["withdraw", "invitation"], "team.join": ["join", "team"], "team.leave": ["leave", "team"], "team.close": ["close", "team"],
  "team.member_remove": ["remove", "member"], "team.member_update": ["change", "role"], "team.update": ["change", "teamSettings"], "team.transfer_ownership": ["transfer", "teamOwner"],
  "billing.controls": ["change", "budget"], "billing.key_limit": ["change", "keyLimit"],
}

/** The sentence of an action, as a verb and what it was done to; `undefined` for a word this console does not know. */
export function changeOf(action: string): { readonly verb: ChangeVerb; readonly object: ChangeObject } | undefined {
  const found = Object.hasOwn(CHANGES, action) ? CHANGES[action] : undefined
  return found === undefined ? undefined : { verb: found[0], object: found[1] }
}
/** Every sentence there is, for the test that words them all. */
export const KNOWN_CHANGES: readonly string[] = Object.keys(CHANGES)

/** After these the record is not there to open. */
const GONE: ReadonlySet<string> = new Set(["entry.delete", "entry.trash", "entry.purge", "memory.erase", "memory.forget", "space.delete"])

/**
 * The record an event names, where the console has a page for it. A record that lives in a Space opens only when the
 * event says which one, and nothing opens that the event itself took away.
 */
export function recordOf(event: AuditEvent): { readonly kind: OpenKind; readonly id: string } | undefined {
  const { resource_kind: kind, resource_id: id, space_id: space } = event
  if (id === undefined || (event.outcome === "allowed" && GONE.has(event.action))) return undefined
  if (kind === "api_key") return { kind: "key", id }
  if (kind === "entry") return space === undefined ? undefined : { kind: "file", id }
  // A forget request is named under the kind of what it forgets.
  if (kind === "memory") return space === undefined || event.action.startsWith("memory.forget_request.") ? undefined : { kind: "memory", id }
  return undefined
}

/** A page of changes can hold few of them: `Load more` reads on until it has this many, or has read this many pages. */
export const CHANGES_WANTED = 25
export const CHANGE_PAGES = 5
