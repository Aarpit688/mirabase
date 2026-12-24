/**
 * What agents and code did in this account: the requests made with a key or over MCP, from the request log, and how
 * many there were in a week, from the usage counters. Home's Activity and its Space rail read them here. The person's
 * own page views are not among them: they would push everything an agent did out of a short list.
 */
import { useEffect, useState } from "react"

import { keyAgentName } from "./agents-model.ts"
import type { Api, UsageHistoryRow } from "./api.ts"
import { clientOfName, connectClient, localText } from "./connect-clients.ts"
import type { Language } from "./i18n.ts"
import { keptRead, keptWrite } from "./kept.ts"
import { observeLookup } from "./observe/strings.ts"
import type { RequestLog } from "./observe/types.ts"

/** What a request did, by its route: the names of `activity.action.*`. */
const ACTIONS = [
  [/^POST \/v2\/retrieval\/search$/u, "retrieval.search"],
  [/^POST \/v2\/retrieval\/context$/u, "retrieval.context"],
  [/^POST \/v2\/retrieval\/answer$/u, "retrieval.answer"],
  [/^GET \/v2\/(?:spaces\/:space_id\/tree|entries)$/u, "tree.read"],
  [/^GET \/v2\/(?:spaces\/:space_id\/files|entries\/:entry_id)(?:\/|$)/u, "entry.read"],
  [/^DELETE \/v2\/(?:spaces\/:space_id\/files|entries\/:entry_id)$/u, "entry.delete"],
  [/^(?:PUT|PATCH|POST) \/v2\/spaces\/:space_id\/files(?:\/|$)/u, "entry.write"],
  [/^POST \/v2\/(?:spaces\/:space_id\/ingest|uploads\/:upload_id\/complete)$/u, "entry.write"],
  [/^POST \/v2\/memories$/u, "memory.create"],
  [/^DELETE \/v2\/memories\/:memory_id$/u, "memory.forget"],
  [/^(?:PATCH|POST) \/v2\/memories\//u, "memory.update"],
  [/^GET \/v2\/memories(?:\/|$)/u, "memory.read"],
] as const satisfies readonly (readonly [RegExp, string])[]

export type AgentAction = (typeof ACTIONS)[number][1] | "other"

export function agentActionOf(route: string): AgentAction {
  return ACTIONS.find(([pattern]) => pattern.test(route))?.[1] ?? "other"
}

const WRITES: ReadonlySet<AgentAction> = new Set<AgentAction>(["entry.write", "entry.delete", "memory.create", "memory.forget", "memory.update"])

/** Whether the request changed what a Space holds. */
export function isAgentWrite(action: AgentAction): boolean {
  return WRITES.has(action)
}

/**
 * The rows that are something an agent did. An MCP tool call is logged as the call and as the request it became: only
 * the request is kept. `cli`: requests that came through the CLI are this console's own (`mirabase web` forwards every
 * page's requests with the key it holds), so they are left out there.
 */
export function agentRequests(rows: readonly RequestLog[], cli: boolean): readonly RequestLog[] {
  return rows.filter((row) => !row.route.endsWith(" /mcp") && !(cli && row.client === "cli"))
}

/** Who made a request: the MCP client by its name, else the agent the key was made for, else the kind of client. */
export function requesterName(row: Pick<RequestLog, "client" | "client_name" | "key_name">, language: Language): string {
  if (row.client_name !== undefined && row.client_name !== "") {
    const known = clientOfName(row.client_name)
    return known === undefined ? row.client_name : localText(connectClient(known).name, language)
  }
  if (row.key_name !== undefined && row.key_name !== "") return keyAgentName(row.key_name, language)
  return observeLookup(language, `logs.client.${row.client}`, observeLookup(language, "logs.client.other", row.client))
}

/** Pages of the log read at most per credential kind, 50 rows each: enough for a list, a lower bound for a busy account. */
const PAGES = 4

export type AgentRequests =
  /** `restricted`: this role does not read request logs, so nothing was asked. */
  | { readonly state: "restricted" | "loading" | "failed" }
  /** `from`: everything since this time was read; earlier rows may be missing. `undefined`: the whole log was read. */
  | { readonly state: "ready"; readonly rows: readonly RequestLog[]; readonly from: string | undefined }

async function readKind(api: Pick<Api, "requestLogs">, auth: "api_key" | "token", since: string | undefined): Promise<{ readonly rows: readonly RequestLog[]; readonly from: string | undefined }> {
  const rows: RequestLog[] = []
  let cursor: string | undefined
  for (let page = 0; page < PAGES; page += 1) {
    const read = await api.requestLogs({ auth }, cursor)
    rows.push(...read.data)
    cursor = read.next_cursor
    if (cursor === undefined) return { rows, from: undefined }
    // One page is enough for the list; more only until the time that was asked about.
    const oldest = rows.at(-1)?.created_at
    if (since === undefined || (oldest !== undefined && oldest <= since)) break
  }
  return { rows, from: rows.at(-1)?.created_at }
}

/** The newest agent requests, read back at least to `since` when it is given (or `PAGES` pages). */
export async function readAgentRequests(api: Pick<Api, "requestLogs">, since: string | undefined, cli: boolean): Promise<Extract<AgentRequests, { state: "ready" }>> {
  const kinds = await Promise.all([readKind(api, "api_key", since), readKind(api, "token", since)])
  const from = kinds.map((kind) => kind.from).filter((at): at is string => at !== undefined).sort().at(-1)
  const rows = agentRequests(kinds.flatMap((kind) => kind.rows), cli)
  const newestFirst = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at))
  return { state: "ready", rows: newestFirst, from }
}

/** `tick` reads again (the Refresh button). What was last read in this tab is drawn meanwhile. */
export function useAgentRequests(api: Pick<Api, "requestLogs">, options: { readonly enabled: boolean; readonly since: string | undefined; readonly cli: boolean; readonly tick: number }): AgentRequests {
  const { enabled, since, cli, tick } = options
  const keptKey = `agent-requests:${since ?? ""}`
  const [found, setFound] = useState<AgentRequests>(() => (enabled ? keptRead<AgentRequests>(keptKey) ?? { state: "loading" } : { state: "restricted" }))
  useEffect(() => {
    if (!enabled) {
      setFound({ state: "restricted" })
      return
    }
    let stopped = false
    readAgentRequests(api, since, cli).then((read) => {
      keptWrite(keptKey, read)
      if (!stopped) setFound(read)
    }, () => { if (!stopped) setFound((now) => (now.state === "ready" ? now : { state: "failed" })) })
    return () => { stopped = true }
  }, [api, enabled, since, cli, tick, keptKey])
  return found
}

/** The days `useWeekRequests` counts, today included. */
export const WEEK_DAYS = 7

/**
 * The requests made with a key in the last seven days, in the whole account: exact, in one read (the request log would
 * have to be paged through). The console's own requests carry no key and are left out. `undefined`: this deployment
 * or this role has no usage history.
 */
export async function readWeekRequests(api: Pick<Api, "baseUrl" | "fetch">): Promise<number | undefined> {
  let sum = 0
  let cursor: string | undefined
  for (let page = 0; page < PAGES; page += 1) {
    const response = await api.fetch(`${api.baseUrl}/v2/usage/history?group_by=key&days=${String(WEEK_DAYS)}&limit=100${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`, { credentials: "include" })
    if (response.status === 403 || response.status === 404) return undefined
    if (!response.ok) throw new Error(`usage history ${String(response.status)}`)
    const body = await response.json() as { readonly data?: readonly UsageHistoryRow[]; readonly next_cursor?: string }
    for (const row of body.data ?? []) if (typeof row.api_key_id === "string") sum += row.requests ?? 0
    cursor = body.next_cursor
    if (cursor === undefined) return sum
  }
  return undefined
}

/** `readWeekRequests` for the person in view; `undefined` until read, and where there is no such number. */
export function useWeekRequests(api: Pick<Api, "baseUrl" | "fetch">, enabled: boolean, tick: number): number | undefined {
  const [found, setFound] = useState<number | undefined>(() => (enabled ? keptRead<number>("week-requests") : undefined))
  useEffect(() => {
    if (!enabled) { setFound(undefined); return undefined }
    let stopped = false
    const show = (n: number | undefined) => {
      if (n !== undefined) keptWrite("week-requests", n)
      if (!stopped) setFound(n)
    }
    // A failed read leaves what was read before it.
    readWeekRequests(api).then(show, () => undefined)
    return () => { stopped = true }
  }, [api, enabled, tick])
  return enabled ? found : undefined
}
