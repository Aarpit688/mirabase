import { formatDecimal, type Language } from "../i18n.ts"
import type { RequestLog } from "./types.ts"

/**
 * What the request log says, in pure functions: time ranges, status classes, clients, endpoint names, and which requests
 * are a retrieval that Context can open. The filters and the address of the page are in `pages/activity/address.ts`.
 */

export const RANGES = ["15m", "1h", "24h", "7d", "all"] as const
export type Range = (typeof RANGES)[number]

export const RANGE_MS: Readonly<Record<Exclude<Range, "all">, number>> = {
  "15m": 15 * 60_000, "1h": 3_600_000, "24h": 86_400_000, "7d": 7 * 86_400_000,
}

export const AUTHS = ["api_key", "console", "token"] as const
export const STATUS_CLASSES = ["2xx", "3xx", "4xx", "5xx"] as const
/** Client slugs the server records (`RequestLog.client`); each has a label `logs.client.<slug>`. */
export const CLIENTS = ["sdk-typescript", "sdk-python", "cli", "mcp", "console", "curl", "browser", "postman", "python", "node", "go", "other", "unknown"] as const

/** An error code the server can filter by (`not_found`); anything else is not sent. */
export function isErrorCode(text: string): boolean {
  return /^[a-z][a-z0-9_]{0,63}$/u.test(text.trim())
}

export type StatusTone = "ok" | "redirect" | "client" | "server"

export function statusTone(status: number): StatusTone {
  return status >= 500 ? "server" : status >= 400 ? "client" : status >= 300 ? "redirect" : "ok"
}

/** The endpoints a filter always offers, also when no loaded row has one. */
export const COMMON_ROUTES: readonly string[] = [
  "POST /v2/retrieval/search", "POST /v2/retrieval/context", "POST /v2/retrieval/answer",
  "GET /v2/spaces/:space_id/files", "PUT /v2/spaces/:space_id/files", "POST /v2/spaces/:space_id/ingest",
  "GET /v2/entries", "GET /v2/memories", "POST /mcp",
]

const RETRIEVAL = new Map<string, "search" | "context" | "answer">([
  ["POST /v2/retrieval/search", "search"], ["POST /v2/retrieval/context", "context"], ["POST /v2/retrieval/answer", "answer"],
])

/** Retrieval requests with a trace open on the Context page: the mode and the trace. */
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

/** The route of the log for an address value: the full route, or a short name such as `retrieval.context`. */
export function logRoute(text: string): string {
  return ROUTE_ALIASES.get(text.trim()) ?? text.trim()
}
