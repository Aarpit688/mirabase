/**
 * The address of the Activity page:
 *
 *   /activity?q=&range=15m|1h|24h|7d|all&agent=agent:<id>|key:<id>&status=2xx|3xx|4xx|5xx|failed
 *            &operation=<route or short name>&client=<kind>&error=<code>&source=api_key|token|console|all
 *            &view=changes|queue&open=request:<id>&tab=
 *
 * `status=failed` is every refusal and every server error. `source` is the kind of credential; without it the page
 * lists the requests of agents and keys, and all of them for one agent.
 *
 * What the request log cannot filter is not here: it has no filter for a Space, a person or one exact status, and it
 * takes one key at a time, so an agent with several keys is one read per key (`logKeyIds` in `pages/agents/sources.ts`).
 * The free text in `q` filters the loaded rows, unless it is an id (`pastedId`).
 */
import { AUTHS, CLIENTS, isErrorCode, logRoute, RANGE_MS, RANGES, STATUS_CLASSES, type Range } from "../../observe/logs-model.ts"
import type { RequestLogFilters } from "../../observe/types.ts"
import { queryText } from "../../routes.ts"
import { cutKeys } from "../../x/key-text.ts"
import { hrefOf, readRecord } from "../../x/open.ts"

export const ACTIVITY_PATH = "/activity"
export const ACTIVITY_VIEWS = ["requests", "changes", "queue"] as const
export type ActivityView = (typeof ACTIVITY_VIEWS)[number]
/** The range of an address that names none. */
export const DEFAULT_RANGE: Range = "24h"

/** The log keeps refusals (4xx) and server errors (5xx) apart: `failed` is both, in two reads (`logReads`). */
export const STATUS_FILTERS = [...STATUS_CLASSES, "failed"] as const
export const SOURCES = [...AUTHS, "all"] as const

export type AgentRef = { readonly kind: "agent" | "key"; readonly id: string }

export type ActivityFilters = {
  readonly view: ActivityView
  readonly q: string
  readonly range: Range
  readonly agent?: AgentRef
  readonly status?: (typeof STATUS_FILTERS)[number]
  readonly source?: (typeof SOURCES)[number]
  /** The full route, as the log has it. */
  readonly operation?: string
  readonly client?: string
  readonly error?: string
}

const oneOf = <T extends string>(list: readonly T[], value: string | null): T | undefined => list.find((item) => item === value)

/** `agent=agent:<id>`, `agent=key:<id>`; an id without a kind is a key's. */
function agentOf(value: string | null): AgentRef | undefined {
  if (value === null || value === "") return undefined
  if (!value.includes(":")) return { kind: "key", id: value }
  const ref = readRecord(value)
  return ref?.kind === "agent" || ref?.kind === "key" ? { kind: ref.kind, id: ref.id } : undefined
}

/** The filters of an address. A value the page does not know is left out. */
export function readActivity(params: URLSearchParams): ActivityFilters {
  const agent = agentOf(params.get("agent"))
  const status = oneOf(STATUS_FILTERS, params.get("status"))
  const source = oneOf(SOURCES, params.get("source"))
  const operation = logRoute(params.get("operation") ?? "")
  const client = oneOf(CLIENTS, params.get("client"))
  const error = params.get("error")?.trim() ?? ""
  return {
    view: oneOf(ACTIVITY_VIEWS, params.get("view")) ?? "requests", q: cutKeys(params.get("q") ?? ""), range: oneOf(RANGES, params.get("range")) ?? DEFAULT_RANGE,
    ...(agent === undefined ? {} : { agent }), ...(status === undefined ? {} : { status }), ...(operation === "" ? {} : { operation }),
    ...(client === undefined ? {} : { client }), ...(source === undefined ? {} : { source }), ...(isErrorCode(error) ? { error } : {}),
  }
}

/** For `setAddress`, and for links: only what differs from the defaults. */
export function activityPatch(filters: Partial<ActivityFilters>): Readonly<Record<string, string | undefined>> {
  const { view, q, range, agent, status, source, operation, client, error } = filters
  return {
    view: view === "requests" ? undefined : view, q: q === undefined || q === "" ? undefined : cutKeys(q), range: range === DEFAULT_RANGE ? undefined : range,
    agent: agent === undefined ? undefined : `${agent.kind}:${agent.id}`, status, source, operation, client, error,
  }
}

/** `All requests` of an agent, `Open in Activity`. */
export function activityHref(filters: Partial<ActivityFilters> = {}): string {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(activityPatch(filters))) if (value !== undefined && value !== "") params.set(name, value)
  return `${ACTIVITY_PATH}${queryText(params)}`
}

/** One request. `id` is the log's own id (`rql_…`). */
export const requestHref = (id: string): string => hrefOf(ACTIVITY_PATH, { kind: "request", id })

/**
 * The reads of the log that answer the filters, for the page to merge by time. One read takes one key, one kind of
 * credential and one class of status. `keyIds`: the keys of the chosen agent (`logKeyIds`), each read with every kind of
 * credential; none of them, no read. Without an agent: keys and sign-ins, as the console's own page reads would drown
 * both (`source=console` and `source=all` ask for them).
 */
export function logReads(filters: ActivityFilters, keyIds?: readonly string[], now: number = Date.now()): readonly RequestLogFilters[] {
  const same: RequestLogFilters = {
    ...(filters.operation === undefined ? {} : { route: filters.operation }),
    ...(filters.client === undefined ? {} : { client: filters.client }), ...(filters.error === undefined ? {} : { error_code: filters.error }),
    ...(filters.range === "all" ? {} : { since: new Date(now - RANGE_MS[filters.range]).toISOString() }),
  }
  const { source, status } = filters
  const auths = source === "all" ? [undefined] : source !== undefined ? [source] : keyIds === undefined ? (["api_key", "token"] as const) : [undefined]
  const classes = status === "failed" ? (["4xx", "5xx"] as const) : [status]
  return (keyIds ?? [undefined]).flatMap((key) => auths.flatMap((auth) => classes.map((one) => ({
    ...same, ...(auth === undefined ? {} : { auth }), ...(key === undefined ? {} : { key_id: key }), ...(one === undefined ? {} : { status_class: one }),
  }))))
}

/** What a pasted id asks the server for; `undefined` for text that is not one. */
export type PastedId = { readonly by: "request" | "log" | "trace"; readonly id: string }

/**
 * `req_…` is a request id (`requestLogs({ request_id })`), `rql_…` a row of the log (`requestLog`), `trc_…` the trace
 * of a retrieval (`requestLogs({ trace_id })`). A client may name its requests itself: such an id is ordinary text here.
 */
export function pastedId(text: string): PastedId | undefined {
  const id = text.trim()
  const kind = /^(req|rql|trc)_[\w-]+$/u.exec(id)?.[1]
  return kind === undefined ? undefined : { by: kind === "req" ? "request" : kind === "rql" ? "log" : "trace", id }
}
