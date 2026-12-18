/**
 * Whose key or membership a row is about, and what the caller may do with a key.
 *
 * The console reads people from the team list (`GET /v2/team/members`, Mirabase Cloud) or from the principals
 * (`GET /v2/principals`, a self-hosted engine read with an administrator key). An agent has no name of its own: it is
 * called by its newest live key, as on the Connected agents page (`agents-model.ts`). Ids are never the visible name.
 */
import type { Principal } from "./access-api.ts"
import type { ApiKey, Session, TeamMember, TeamRole } from "./api.ts"

export type Owner = {
  readonly id: string
  /** `unknown`: the console could read neither the team list nor the principals. */
  readonly kind: "person" | "agent" | "unknown"
  /** Email or label of a team member, the newest live key's name for an agent; absent when nothing names it. */
  readonly name?: string
  readonly self: boolean
  /** Team role of a person on Mirabase Cloud. */
  readonly role?: TeamRole
}

export type Directory = {
  readonly get: (id: string | undefined) => Owner | undefined
  /** Every person and agent the console knows, the caller first, then people, then agents, each by name. */
  readonly all: readonly Owner[]
}

/** Whether a key still works: not revoked and not past its expiry. */
export function isLive(key: Pick<ApiKey, "revoked_at" | "expires_at">, now: number = Date.now()): boolean {
  return key.revoked_at === undefined && (key.expires_at === undefined || new Date(key.expires_at).getTime() > now)
}

/** The name of a principal from its keys: the newest live one, else the newest of any. */
function keyName(keys: readonly ApiKey[], principal: string): string | undefined {
  const own = [...keys.filter((key) => key.principal_id === principal)].sort((a, b) => b.created_at.localeCompare(a.created_at))
  return (own.find((key) => isLive(key)) ?? own[0])?.name
}

/**
 * Builds the directory. `members` (Cloud) makes every principal outside the team an agent; `principals` (self-hosted)
 * says the kind directly. With neither, principals other than the caller are `unknown`.
 */
export function buildDirectory(input: {
  readonly self: string
  readonly members?: readonly TeamMember[] | undefined
  readonly principals?: readonly Principal[] | undefined
  readonly keys?: readonly ApiKey[] | undefined
}): Directory {
  const keys = input.keys ?? []
  const owners = new Map<string, Owner>()
  for (const member of input.members ?? []) {
    owners.set(member.principal_id, {
      id: member.principal_id, kind: "person", name: member.email ?? member.label, role: member.role, self: member.principal_id === input.self,
    })
  }
  for (const principal of input.principals ?? []) {
    if (owners.has(principal.id)) continue
    const name = keyName(keys, principal.id)
    owners.set(principal.id, {
      id: principal.id, kind: principal.kind === "agent" ? "agent" : "person", ...(name === undefined ? {} : { name }), self: principal.id === input.self,
    })
  }
  const known = input.members !== undefined || input.principals !== undefined
  for (const key of keys) {
    const id = key.principal_id
    if (id === undefined || owners.has(id)) continue
    const name = keyName(keys, id)
    owners.set(id, { id, kind: id === input.self ? "person" : known ? "agent" : "unknown", ...(name === undefined ? {} : { name }), self: id === input.self })
  }
  if (input.self !== "" && !owners.has(input.self)) owners.set(input.self, { id: input.self, kind: "person", self: true })
  const rank = (owner: Owner): number => (owner.self ? 0 : owner.kind === "person" ? 1 : owner.kind === "agent" ? 2 : 3)
  const all = [...owners.values()].sort((a, b) => rank(a) - rank(b) || (a.name ?? a.id).localeCompare(b.name ?? b.id))
  return { get: (id) => (id === undefined ? undefined : owners.get(id)), all }
}

export type KeyActions = {
  /** Issue a restricted key from it, or rotate it: both issue a key for the key's principal. */
  readonly reissue: boolean
  readonly revoke: boolean
}

const ALL: KeyActions = { reissue: true, revoke: true }
const NONE: KeyActions = { reissue: false, revoke: false }

/**
 * What the caller may do with a key, by the engine's ownership rule (`ApiKeys_rotate` and `ApiKeys_revoke`): the Owner
 * may do everything. An Admin acts on its own keys; never on the Owner's or another Admin's; on another member's keys
 * only to revoke them; and on agents and end users only when the Admin created them. Where the console cannot tell
 * (no principal on the key, an unknown owner) it offers the action and the engine decides.
 */
export function keyActions(key: ApiKey, session: Pick<Session, "principal_id" | "role">, directory: Directory): KeyActions {
  if (session.role !== "admin") return ALL
  if (key.principal_id === undefined || key.principal_id === session.principal_id) return ALL
  const owner = directory.get(key.principal_id)
  if (owner?.kind === "person") {
    if (owner.role === "owner" || owner.role === "admin") return NONE
    return owner.role === "member" ? { reissue: false, revoke: true } : ALL
  }
  if (key.created_by === undefined) return ALL
  return key.created_by === session.principal_id ? ALL : NONE
}
