import { formatDecimal, type Language } from "../i18n.ts"
import type { RequestLog, RequestLogFilters } from "./types.ts"

/**
 * Pure functions of the Request logs page: filters to query parameters and to the page address, time ranges, status
 * classes, endpoint names, which requests open in the Context page's Test requests tab.
 */

export const RANGES = ["15m", "1h", "24h", "7d", "all"] as const
export type Range = (typeof RANGES)[number]

const RANGE_MS: Readonly<Record<Exclude<Range, "all">, number>> = {
  "15m": 15 * 60_000, "1h": 3_600_000, "24h": 86_400_000, "7d": 7 * 86_400_000,
}

export const AUTHS = ["api_key", "console", "token"] as const
export const STATUS_CLASSES = ["2xx", "3xx", "4xx", "5xx"] as const
/** Client slugs the server records (`RequestLog.client`); each has a label `logs.client.<slug>`. */
export const CLIENTS = ["sdk-typescript", "sdk-python", "cli", "mcp", "console", "curl", "browser", "postman", "python", "node", "go", "other", "unknown"] as const

export type LogFilterForm = {
  /** Kind of credential: by default only API key requests, so the console's own page reads are left out. */
  readonly auth: "" | (typeof AUTHS)[number]
  readonly statusClass: "" | (typeof STATUS_CLASSES)[number]
  readonly route: string
  readonly keyId: string
  readonly client: string
  readonly errorCode: string
  readonly range: Range
}

export const EMPTY_FILTERS: LogFilterForm = { auth: "api_key", statusClass: "", route: "", keyId: "", client: "", errorCode: "", range: "24h" }

/** An error code the server can filter by (`not_found`); anything else is not sent. */
export function isErrorCode(text: string): boolean {
  return /^[a-z][a-z0-9_]{0,63}$/u.test(text.trim())
}

/** The filters as the API's query parameters. Ranges count back from now; `now` is for tests. */
export function filtersOf(form: LogFilterForm, now: Date = new Date()): RequestLogFilters {
  const errorCode = form.errorCode.trim()
  return {
    ...(form.auth === "" ? {} : { auth: form.auth }),
    ...(form.statusClass === "" ? {} : { status_class: form.statusClass }),
    ...(form.route === "" ? {} : { route: form.route }),
    ...(form.keyId === "" ? {} : { key_id: form.keyId }),
    ...(form.client === "" ? {} : { client: form.client }),
    ...(isErrorCode(errorCode) ? { error_code: errorCode } : {}),
    ...(form.range === "all" ? {} : { since: new Date(now.getTime() - RANGE_MS[form.range]).toISOString() }),
  }
}

export function isFiltered(form: LogFilterForm): boolean {
  return form.auth !== EMPTY_FILTERS.auth || form.statusClass !== "" || form.route !== "" || form.keyId !== "" || form.client !== "" || form.errorCode.trim() !== "" || form.range !== EMPTY_FILTERS.range
}

export type StatusTone = "ok" | "redirect" | "client" | "server"

export function statusTone(status: number): StatusTone {
  return status >= 500 ? "server" : status >= 400 ? "client" : status >= 300 ? "redirect" : "ok"
}

/** The common endpoints are always offered, plus those seen in the loaded rows; the list grows while paging. */
export const COMMON_ROUTES: readonly string[] = [
  "POST /v2/retrieval/search", "POST /v2/retrieval/context", "POST /v2/retrieval/answer",
  "GET /v2/spaces/:space_id/files", "PUT /v2/spaces/:space_id/files", "POST /v2/spaces/:space_id/ingest",
  "GET /v2/entries", "GET /v2/memories", "POST /mcp",
]

export function routeChoices(seen: readonly RequestLog[], current: string): readonly string[] {
  return [...new Set([...COMMON_ROUTES, ...seen.map((log) => log.route), ...(current === "" ? [] : [current])])].sort()
}

const RETRIEVAL = new Map<string, "search" | "context" | "answer">([
  ["POST /v2/retrieval/search", "search"], ["POST /v2/retrieval/context", "context"], ["POST /v2/retrieval/answer", "answer"],
])

/** Retrieval requests with a trace open in the Test requests tab (the mode, and for search the question). */
export function playgroundTarget(log: RequestLog): { readonly mode: "search" | "context" | "answer"; readonly trace: string } | undefined {
  const mode = RETRIEVAL.get(log.route)
  return mode === undefined || log.trace_id === undefined ? undefined : { mode, trace: log.trace_id }
}

/** Latency: milliseconds under a second, seconds above, with the interface language's decimal mark. */
export function formatLatency(ms: number, language: Language): string {
  return ms < 1000 ? `${String(ms)} ms` : `${formatDecimal(ms / 1000, ms < 10_000 ? 2 : 1, language)} s`
}

/** The names of the common endpoints (`logs.endpoint.<n>`); other routes have no name and are shown as they are. */
const ENDPOINT_NAMES: ReadonlyMap<string, string> = new Map([
  ["POST /v2/retrieval/search", "search"], ["POST /v2/retrieval/context", "context"], ["POST /v2/retrieval/answer", "answer"],
  ["GET /v2/spaces/:space_id/files", "listFiles"], ["PUT /v2/spaces/:space_id/files", "writeFile"], ["POST /v2/spaces/:space_id/ingest", "ingest"],
  ["GET /v2/entries", "entries"], ["GET /v2/memories", "memories"], ["POST /mcp", "mcp"],
])

/** The message key naming an endpoint, or undefined for a route without a name. */
export function endpointKey(route: string): string | undefined {
  const name = ENDPOINT_NAMES.get(route)
  return name === undefined ? undefined : `logs.endpoint.${name}`
}

/** Short route names other pages use in links (`route=retrieval.context`), and the full route they stand for. */
const ROUTE_ALIASES: ReadonlyMap<string, string> = new Map([
  ["retrieval.search", "POST /v2/retrieval/search"], ["retrieval.context", "POST /v2/retrieval/context"], ["retrieval.answer", "POST /v2/retrieval/answer"],
])

const oneOf = <T extends string>(list: readonly T[], value: string | null): T | undefined =>
  value !== null && (list as readonly string[]).includes(value) ? value as T : undefined

/**
 * The filters a page address asks for (`/logs?key=key_1&range=7d`): `key`, `range`, `status` (`5xx`), `route` (full or
 * a short name such as `retrieval.context`), `client`, `source` (`api_key`, `console`, `token`, `all`) and `code`.
 * Values the page does not know are ignored. A link to one key's requests shows them from every credential kind (an
 * MCP connection's requests included) unless it names a source.
 */
export function filtersFromQuery(search: string): LogFilterForm {
  const query = new URLSearchParams(search)
  const key = query.get("key")?.trim() ?? ""
  const source = query.get("source")
  const route = query.get("route")?.trim() ?? ""
  const code = query.get("code")?.trim() ?? ""
  const client = query.get("client")
  return {
    auth: source === "all" ? "" : oneOf(AUTHS, source) ?? (key === "" ? EMPTY_FILTERS.auth : ""),
    statusClass: oneOf(STATUS_CLASSES, query.get("status")) ?? "",
    route: ROUTE_ALIASES.get(route) ?? route,
    keyId: key,
    client: oneOf(CLIENTS, client) ?? "",
    errorCode: isErrorCode(code) ? code : "",
    range: oneOf(RANGES, query.get("range")) ?? EMPTY_FILTERS.range,
  }
}

/** The page address for the filters: only what differs from the defaults, in a fixed order; "" for the defaults. */
export function queryOfFilters(form: LogFilterForm): string {
  const query = new URLSearchParams()
  if (form.keyId !== "") query.set("key", form.keyId)
  if (form.range !== EMPTY_FILTERS.range) query.set("range", form.range)
  if (form.statusClass !== "") query.set("status", form.statusClass)
  if (form.route !== "") query.set("route", form.route)
  if (form.client !== "") query.set("client", form.client)
  // A key link shows every source; the source is written only when it differs from what the address implies.
  const implied = form.keyId === "" ? EMPTY_FILTERS.auth : ""
  if (form.auth !== implied) query.set("source", form.auth === "" ? "all" : form.auth)
  if (form.errorCode.trim() !== "") query.set("code", form.errorCode.trim())
  const text = query.toString()
  return text === "" ? "" : `?${text}`
}

/** A key the filter or a row names: its id, name, and when it was created (an MCP connection: when it connected). */
export type KeyRef = { readonly id: string; readonly name: string; readonly created_at?: string | undefined }

/**
 * The ids of keys whose name another key also has (Cursor connected twice): those get their created date next to the
 * name, so the two can be told apart.
 */
export function sharedNameIds(keys: readonly KeyRef[]): ReadonlySet<string> {
  const ids = new Map<string, Set<string>>()
  for (const key of keys) ids.set(key.name, (ids.get(key.name) ?? new Set()).add(key.id))
  return new Set([...ids.values()].filter((group) => group.size > 1).flatMap((group) => [...group]))
}
