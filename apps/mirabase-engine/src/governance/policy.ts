import type { Queryable, Transaction } from "@mirabase/database"

import { AGENT_ROLE, type AuthContext } from "../access/auth/index.js"
import { developerAccountRolesSql } from "../developer-api/account-state.js"
import { EngineError } from "../engine-error.js"

/**
 * Governance policy: who may act on a principal. The commands under `commands/` check no permission; the open routes
 * (`cloud-api/api-key-service.ts`, `principal-service.ts`, `space-statements.ts`) and the hosted team code decide with
 * this and then call a command. Moved here from `cloud-api/api-key-service.ts`, which
 * re-exports it, so the hosted layer no longer imports the delivery layer for it.
 */

/** The directory role of an administrator of the tenant (team Owner and Admins, the root principal). */
export const TENANT_ADMIN_ROLE = "tenant_admin"

function forbiddenIssue(message: string): EngineError {
  return new EngineError("forbidden", 403, message)
}

export type DirectoryFacts = {
  readonly id: string
  readonly roles: readonly string[]
  readonly capabilities: readonly string[]
  /**
   * The principal that created it (migration 0117); NULL is the tenant root. Ignored for people (principals with an
   * account row).
   */
  readonly created_by: string | null
}


export type PrincipalAction = "act_as" | "govern" | "revoke"

/**
 * The single authority check for governance actions aimed at a principal or its keys (issue, rotate, revoke, change
 * capabilities). Authority follows ownership of the principal. New actions of this kind must call it instead of
 * checking in the route.
 *
 * Ownership: a person (has a `developer_accounts` row) owns themselves. Any other principal (agent, end user without an
 * account) belongs to the principal that created it (`principals.created_by`, migration 0117); NULL is the tenant root.
 *
 * Rules:
 * - A caller may do anything to its own principal (narrowed keys are further limited by `assertActsForItself`).
 * - The tenant root may do anything: the team Owner, or a `tenant_admin` without an account row.
 * - A removed member may do nothing, even if the principal still has `tenant_admin`.
 * - Nobody may issue a key for, rotate into or change the capabilities of a removed member; revoking stays allowed.
 * - An Admin is refused for any target with `tenant_admin` (Owner, other Admins, the root principal), including
 *   revoking their keys.
 * - An Admin cannot act as another person (issue or rotate a key), but may change a Member's capabilities and revoke a
 *   Member's keys.
 * - An Admin may act on an agent or end user only if the Admin created it. Otherwise an Admin could issue a key for the
 *   Owner's agent and read the Owner's private Spaces.
 *
 * Account rows are not locked: the principal row is already locked in this transaction, and a role change must update
 * its `roles`, so it waits on that lock.
 */
export async function assertPrincipalAuthority(
  tx: Transaction,
  issuer: AuthContext,
  target: DirectoryFacts,
  action: PrincipalAction,
): Promise<void> {
  if (target.id === issuer.principal_id) return
  const accounts = (await tx.query<{ readonly principal_id: string; readonly role: string; readonly status: string }>(
    developerAccountRolesSql(),
    [issuer.tenant_id, [issuer.principal_id, target.id]],
  )).rows
  const own = accounts.find((row) => row.principal_id === issuer.principal_id)
  // A removed member's principal stays in the directory (what they wrote keeps its author), but nobody may hand it a
  // credential or capabilities again: removal revoked them in one transaction, and a key
  // issued afterwards would undo that. Revoking a key it still has stays allowed.
  if (action !== "revoke" && accounts.some((row) => row.principal_id === target.id && row.status === "removed")) {
    throw forbiddenIssue("A removed team member cannot be given API keys or capabilities")
  }
  if (own === undefined) return
  if (own.status === "removed") throw forbiddenIssue("A removed team member cannot manage principals or API keys")
  if (own.role === "owner") return
  if (target.roles.includes(TENANT_ADMIN_ROLE)) {
    throw forbiddenIssue("A team admin cannot act for or change a principal with equal or greater authority")
  }
  if (accounts.some((row) => row.principal_id === target.id)) {
    if (action === "act_as") throw forbiddenIssue("A team admin cannot issue API keys for another team member")
    return
  }
  if (target.created_by !== issuer.principal_id) {
    throw forbiddenIssue("A team admin can only manage the agents and end users they created")
  }
}

// Agents and If-Match (migration `agent-coordination`). Moved here from `cloud-api/agent-if-match.ts` so the
// delivery layer does not grow a use case (oss surface rule 12); routes may import this file (rule 13).

/**
 * The Space setting `require_if_match_for_agents` (migration `agent-coordination`): when it is on, an agent that
 * overwrites an existing file must say which version it read (`If-Match`, or `If-Match: *` to overwrite whatever is
 * there). Without it two agents editing the same file lose each other's work silently, because a write without
 * preconditions is last-write-wins.
 *
 * Only agent principals are held to it; a person and a tenant admin are not (a person sees what they overwrite, and an
 * admin repairs). Creating a new file is never affected. The setting is a guard for cooperating agents, not an access
 * control: an agent that sends `If-Match: *` overwrites as before.
 *
 * Paths that check it (every path that writes a new version over an existing file on behalf of an agent): `PUT files`,
 * `PATCH files`, `files/batch` puts, `uploads/{id}/complete` (and its preflight), the MCP write and edit tools (they
 * forward to these routes), file and entry revert, and branch file writes. Not checked: delete (no content is lost: it
 * goes to the trash), an import with `on_conflict: overwrite` (the caller asked for overwrite explicitly, for the whole
 * archive) and a branch merge (the branch carries its own base and the merge its own conflict check).
 */
export function heldToIfMatch(auth: AuthContext): boolean {
  return auth.roles.includes(AGENT_ROLE) && !auth.roles.includes(TENANT_ADMIN_ROLE)
}

/** NULL (never set, or written by an engine before the column) is off. */
export async function spaceRequiresIfMatchForAgents(db: Queryable, tenant: string, spaceId: string): Promise<boolean> {
  const row = (await db.query<{ readonly required: boolean | null }>(
    "SELECT require_if_match_for_agents AS required FROM collections WHERE tenant = $1 AND id = $2",
    [tenant, spaceId],
  )).rows[0]
  return row?.required === true
}

export function preconditionRequired(): EngineError {
  return new EngineError(
    "precondition_required", 428,
    "this Space requires agents to send If-Match when overwriting a file; read the file's etag (the version_id mira_read gives) and send it as If-Match (mira_save: if_match)",
    "If-Match",
  )
}

/**
 * Throws 428 `precondition_required` when the caller is an agent, the file exists, the request has no `If-Match` and
 * the Space requires one. Reads the setting only when the first three hold, so other writes send no extra statement.
 */
export async function assertAgentIfMatch(db: Queryable, auth: AuthContext, input: {
  readonly spaceId: string
  readonly exists: boolean
  readonly ifMatch: string | undefined
}): Promise<void> {
  if (!input.exists || input.ifMatch !== undefined || !heldToIfMatch(auth)) return
  if (await spaceRequiresIfMatchForAgents(db, auth.tenant_id, input.spaceId)) throw preconditionRequired()
}
