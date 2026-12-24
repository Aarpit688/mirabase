/**
 * What the Agents page works out from the rows of `sources.ts` before it draws them: what the person may do to a row,
 * which rows a filter keeps, the phrase of an access, and the requests of several keys as one list. No component and
 * no edition here, so a test reads it as it is.
 */
import type { Capability, Session, TeamMember } from "../../api.ts"
import { managesTeam } from "../../api.ts"
import type { Language } from "../../i18n.ts"
import { buildDirectory, isLive, keyActions, type KeyActions } from "../../key-owners.ts"
import { scopeText } from "../../metadata-scope.ts"
import { endpointKey } from "../../observe/logs-model.ts"
import { observeLookup } from "../../observe/strings.ts"
import type { RequestLog } from "../../observe/types.ts"
import type { AgentFilters } from "./address.ts"
import type { AccessPhrase, AccessSpace, AgentSource } from "./contract.ts"
import { rowName } from "./sources.ts"
import type { AgentsKey } from "./strings.ts"

export type Say = (key: AgentsKey, values?: Readonly<Record<string, string | number>>) => string

/** A row and what the signed-in person may do to it. `reissue`: change its access, rotate, replace, show. */
export type AgentItem = AgentSource & { readonly may: KeyActions }

const NONE: KeyActions = { reissue: false, revoke: false }

/** The keys of a row that work now, newest first. */
export const liveKeys = (row: Pick<AgentSource, "keys">) => row.keys.filter((key) => isLive(key))

/**
 * An Admin acts by ownership (`keyActions`), so the team is needed to know whose a key is. `members` is `undefined`
 * where it was not read: the action is then offered and the engine decides.
 */
export function withRights(rows: readonly AgentSource[], session: Pick<Session, "principal_id" | "role">, members?: readonly TeamMember[]): readonly AgentItem[] {
  const directory = buildDirectory({ self: session.principal_id, members, keys: rows.flatMap((row) => row.keys) })
  return rows.map((row) => {
    if (row.kind === "host") return { ...row, may: NONE }
    if (row.kind === "signin") return { ...row, may: { reissue: false, revoke: row.personId === session.principal_id || managesTeam(session) } }
    if (!managesTeam(session)) return { ...row, may: NONE }
    const each = (liveKeys(row).length > 0 ? liveKeys(row) : row.keys).map((key) => keyActions(key, session, directory))
    return { ...row, may: { reissue: each[0]?.reissue ?? session.role === "owner", revoke: each.every((item) => item.revoke) } }
  })
}

const DAY = 86_400_000
/** A key that runs out within this many days is shown in red and counted by "Expiring". */
export const EXPIRING_DAYS = 7

/** Whole days left, at least 1 while it works; `undefined` for a row without an end or one that no longer works. */
export function daysLeft(row: Pick<AgentSource, "status" | "expiresAt">, now: number = Date.now()): number | undefined {
  if (row.status !== "active" || row.expiresAt === undefined) return undefined
  return Math.max(1, Math.ceil((Date.parse(row.expiresAt) - now) / DAY))
}

export function expiresSoon(row: Pick<AgentSource, "status" | "expiresAt">, now: number = Date.now()): boolean {
  const days = daysLeft(row, now)
  return days !== undefined && days <= EXPIRING_DAYS
}

const has = (text: string | undefined, needle: string): boolean => text !== undefined && text.toLocaleLowerCase().includes(needle)

/**
 * The rows a filter keeps. Without `view=revoked` only what works; with it only what no longer does, where an access
 * filter means nothing and is not applied. What was found on this computer has no access: any filter but text hides it.
 */
export function filterRows<T extends AgentSource>(rows: readonly T[], filters: AgentFilters, options: { readonly expiring: boolean; readonly language: Language; readonly self: string; readonly you: string; readonly now?: number }): readonly T[] {
  const needle = filters.q.trim().toLocaleLowerCase()
  return rows.filter((row) => {
    if ((row.status !== "active") !== filters.revoked) return false
    if (filters.kind !== undefined && row.group !== filters.kind) return false
    if (row.kind === "host" && (filters.space !== undefined || filters.access !== undefined || options.expiring)) return false
    if (!filters.revoked && filters.access !== undefined && row.access.level !== filters.access) return false
    if (!filters.revoked && options.expiring && !expiresSoon(row, options.now)) return false
    if (filters.space !== undefined && row.access.spaces !== "all" && !row.access.spaces.some((space) => space.id === filters.space)) return false
    return needle === "" || has(rowName(row, options.language), needle) || has(row.name, needle) || has(row.person, needle)
      || (row.personId === options.self && has(options.you, needle)) || has(row.client?.label, needle) || row.keys.some((key) => has(key.prefix, needle))
  })
}

/** A Space with the folder its reads are held to: `Product docs /eng`. */
function spaceText(space: AccessSpace, say: Say): string {
  const name = space.name ?? say("where.many", { n: 1 })
  return space.readRoot === undefined ? name : `${name} ${space.readRoot}`
}

/** `Reads and writes Product docs /eng`. Says so when some Spaces were not read. */
export function accessText(access: AccessPhrase, say: Say): string {
  if (access.level === "none") return say("phrase.none")
  const [first, ...others] = access.spaces === "all" ? [] : access.spaces
  if (access.spaces !== "all" && first === undefined) return access.unread === true ? say("phrase.unread", { phrase: say("phrase.noSpace") }) : say("phrase.noSpace")
  const where = first === undefined ? say("where.all") : others.length > 0 ? say("where.many", { n: others.length + 1 }) : spaceText(first, say)
  // Its writes reach less than its reads: the folder is part of the phrase, or "writes Product docs" would be wrong.
  const only = access.level !== "read" && others.length === 0 && first?.writeRoot !== undefined && first.writeRoot !== first.readRoot ? first.writeRoot : undefined
  const said = only !== undefined ? say(access.level === "review" ? "phrase.reviewIn" : "phrase.writeIn", { where, folder: only }) : say(`phrase.${access.level}`, { where })
  // A name in Latin letters is set off from the Chinese characters before it.
  const phrase = said.replace(/([\u4e00-\u9fff])(?=[A-Za-z0-9])/gu, "$1 ")
  return access.unread === true ? say("phrase.unread", { phrase }) : phrase
}

/** The labels a key is held to, where one live key of the row has them. */
export function labelsOf(row: Pick<AgentSource, "keys">): string | undefined {
  const scopes = liveKeys(row).flatMap((key) => (key.metadata_scope === undefined ? [] : [scopeText(key.metadata_scope)]))
  return scopes.length === 0 ? undefined : [...new Set(scopes)].join("; ")
}

/** Requests that read although they are sent with POST. */
const READING_POSTS: ReadonlySet<string> = new Set([
  "/mcp", "/v2/retrieval/search", "/v2/retrieval/context", "/v2/retrieval/answer", "/v2/versions/batch-status",
])

/**
 * Whether a request asks for a change. An agent's tool call is logged twice, as `POST /mcp` and as the request it
 * becomes; the second one counts here, so a write over MCP is one line.
 */
export function isWrite(log: Pick<RequestLog, "method" | "route">): boolean {
  if (log.method === "GET" || log.method === "HEAD" || log.method === "OPTIONS") return false
  const path = log.route.slice(log.route.indexOf(" ") + 1)
  if (log.method !== "POST") return !path.startsWith("/mcp")
  return !READING_POSTS.has(path) && !path.startsWith("/mcp") && !/\/(aggregate|graph|feedback|reveal)$/u.test(path)
}

/** What a request did, by the name the console has for its route; else the route itself. */
export function operationText(log: Pick<RequestLog, "route">, language: Language): string {
  const key = endpointKey(log.route)
  return key === undefined ? log.route : observeLookup(language, key, log.route)
}

export type LogStream = { readonly key: string; readonly rows: readonly RequestLog[]; readonly next?: string | undefined }

/**
 * The requests of several keys as one list, newest first. A key whose log goes on may have more requests older than
 * the last one read: the list stops at the newest such point, so no request is missing between two that are shown.
 */
export function mergeLogs(streams: readonly LogStream[]): readonly RequestLog[] {
  const cut = streams.flatMap((stream) => (stream.next === undefined ? [] : stream.rows.at(-1)?.created_at ?? [])).toSorted().at(-1)
  return streams.flatMap((stream) => stream.rows).filter((log) => cut === undefined || log.created_at >= cut)
    .toSorted((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
}

/** The capabilities the console may hand on: what its own session holds. */
export const grantableOf = (granted: ReadonlySet<Capability>): readonly Capability[] => [...granted]
