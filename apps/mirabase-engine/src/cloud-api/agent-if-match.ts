import type { Queryable } from "@mirabase/database"

import { AGENT_ROLE, type AuthContext } from "../access/auth/index.js"
import { EngineError } from "../engine-error.js"
import { TENANT_ADMIN_ROLE } from "../governance/policy.js"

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
