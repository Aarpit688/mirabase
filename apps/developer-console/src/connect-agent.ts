/**
 * The model of "Connect an agent", shared by both editions (`modules/connect/ConnectAgent.tsx` draws it):
 *
 * 1. the client the agent runs in (`connect-clients.ts`),
 * 2. how it signs in: OAuth, where the engine has MCP sign-in and the client supports it, or an API key made for this
 *    agent alone,
 * 3. the steps for that pair; for a key, the form (name, Spaces, access) and then the key, the client's setup with the
 *    key and the prompt that hands it to the agent.
 *
 * A key is made with the agent-keys recipe of `mirabase web` (`POST /api/agent-keys` in the CLI's `internal/web`): an
 * Agent principal, its membership of each chosen Space, and a key limited to those Spaces. An engine that serves the
 * same recipe as `POST /v2/agent-keys` takes the same body. Where the route cannot be used (an engine without it
 * answers 404; a console session it does not take, 403 `api_key_required`), the console issues a key to the
 * signed-in person instead (`issueAgentKey`).
 */
import { agentKeyName, markedAgentKeyName } from "./agents-model.ts"
import { ApiError, type Api, type Capability, type IssuedKey, type Space } from "./api.ts"
import { mcpAddress, type ConnectClient, type ConnectMode } from "./connect-clients.ts"

/**
 * What an agent's key may do, as the form offers it: the three recipes of the MCP guide, and `editor_review`, where the
 * agent's writes become proposals that a person accepts or rejects (`agentRoles` in the CLI's `internal/web`).
 */
export const AGENT_ROLES = ["viewer", "editor_review", "editor", "editor_confirm"] as const
export type AgentRole = (typeof AGENT_ROLES)[number]

/**
 * The capabilities each role grants to a key `issueAgentKey` makes for the person. The writing roles carry
 * `memory:candidate`: without it (or `memory:confirm`) the MCP server does not offer `remember`, and the form promises
 * that an editor can propose memories.
 */
export const ROLE_CAPABILITIES: Readonly<Record<AgentRole, readonly Capability[]>> = {
  viewer: ["knowledge:read"],
  editor_review: ["knowledge:read", "knowledge:write", "memory:candidate"],
  editor: ["knowledge:read", "knowledge:write", "memory:candidate"],
  editor_confirm: ["knowledge:read", "knowledge:write", "memory:candidate", "memory:confirm"],
}

/** The body of `POST /api/agent-keys` and `POST /v2/agent-keys`: the key is limited to exactly `space_ids`. */
export type AgentKeyRequest = {
  readonly name: string
  readonly space_ids: readonly string[]
  readonly role: AgentRole
}

/** The answer: an Agent principal, its membership of each Space and a key limited to those Spaces. */
export type IssuedAgentKey = {
  readonly agent_id: string
  readonly key_id: string
  readonly prefix?: string
  readonly token: string
  readonly capabilities: readonly Capability[] | readonly string[]
  /** The first of `space_ids`. */
  readonly space_id?: string
  readonly space_ids?: readonly string[]
}

/** A key the flow issued, and whether it belongs to the signed-in person rather than an agent of its own. */
export type IssuedForAgent = {
  readonly name: string
  readonly token: string
  readonly keyId: string
  readonly personal: boolean
}

/** A key lists at most this many Spaces (the engine's limit on `allowed_space_ids`). */
export const MAX_KEY_SPACES = 100
/** From this many Spaces on, the Space list has a search field. */
export const SPACE_SEARCH_FROM = 8

export type ConnectMethod = "oauth" | "key"

export type Methods = {
  readonly oauth: boolean
  readonly key: boolean
  /** The method chosen before the person picks one: OAuth where it can be used. */
  readonly preferred: ConnectMethod | undefined
}

/**
 * The methods one client has here. OAuth needs MCP sign-in on the engine (Mirabase Cloud) and a client that signs in;
 * a key needs a client that can send one (not ChatGPT) and a session that may issue keys.
 */
export function methodsFor(client: ConnectClient, input: { readonly mode: ConnectMode; readonly signIn: boolean; readonly allowKey: boolean }): Methods {
  const oauth = input.mode === "cloud" && input.signIn && client.auth.cloud === "oauth"
  const key = input.allowKey && client.keySteps !== undefined && client.auth[input.mode] !== "unsupported"
  return { oauth, key, preferred: oauth ? "oauth" : key ? "key" : undefined }
}

/**
 * The MCP address a client is given. A key for Claude's web connector goes to the lean address the docs name for it;
 * everything else uses `/mcp`.
 */
export function agentAddress(apiUrl: string, client: ConnectClient, method: ConnectMethod): string {
  const base = mcpAddress(apiUrl)
  return client.id === "claude" && method === "key" ? `${base}/lean` : base
}

/**
 * The name a new key is offered under: the agent mark both editions give agent keys (`agentKeyName`), the client's id
 * (when one was chosen) and the day, so the Connected agents page recognises the key and tells two agents apart. A name
 * already in use (a key that exists, or one this flow made) is given the next number (`Agent · cursor · 2026-12-18 (2)`).
 */
export function suggestKeyName(clientId: string | undefined, now: Date, taken: readonly string[] = []): string {
  const base = agentKeyName(now.toISOString().slice(0, 10), clientId)
  if (!taken.includes(base)) return base
  let n = 2
  while (taken.includes(`${base} (${n})`)) n += 1
  return `${base} (${n})`
}

/** How many pages of `GET /v2/api-keys` `keyNames` reads at most. */
const KEY_NAME_PAGES = 5

/**
 * The names of the keys that exist, for `suggestKeyName`: up to five pages of the key list. A session that may not list
 * keys gets none; the offer is then only checked against the names this flow made.
 */
export async function keyNames(api: Pick<Api, "listKeys">): Promise<readonly string[]> {
  const names: string[] = []
  let cursor: string | undefined
  try {
    for (let page = 0; page < KEY_NAME_PAGES; page += 1) {
      const result = await api.listKeys(cursor)
      names.push(...result.data.map((key) => key.name))
      cursor = result.next_cursor
      if (cursor === undefined) break
    }
  } catch {
    // The names only improve the offer; a refusal leaves the ones read so far.
  }
  return names
}

/** The Spaces whose name or id holds the query, case ignored; an empty query keeps them all. */
export function filterSpaces(spaces: readonly Space[], query: string): readonly Space[] {
  const needle = query.trim().toLocaleLowerCase()
  if (needle === "") return spaces
  return spaces.filter((space) => space.name.toLocaleLowerCase().includes(needle) || space.id.toLocaleLowerCase().includes(needle))
}

/** Raised when the engine has no agent-keys route and the chosen access cannot be given to a person's key. */
export class AgentKeysUnavailable extends Error {
  override readonly name = "AgentKeysUnavailable"
}

/**
 * Whether a refusal of `POST /v2/agent-keys` means this caller cannot use the route at all: the engine does not serve it
 * (404 without a `field`, 405), or it takes API keys only and this is a console session (403 `api_key_required`). A 404
 * that names a field (a Space that does not exist) is the route's own answer and is shown as it is.
 */
function routeMissing(caught: unknown): boolean {
  if (!(caught instanceof ApiError)) return false
  return (caught.status === 404 && caught.field === undefined) || caught.status === 405
    || (caught.status === 403 && caught.code === "api_key_required")
}

/**
 * Issues a key for one agent through the API. `POST /v2/agent-keys` first; where this caller cannot use it
 * (`routeMissing`), a key of the signed-in person with the role's capabilities, limited to the chosen Spaces, and
 * `expiresInDays` when given. "All Spaces" in the form sends every Space that exists now, so both kinds of key reach
 * the same Spaces; neither reaches a Space created later. A person's key cannot make writes wait for review (that is a membership's write mode),
 * so `editor_review` is refused there with `AgentKeysUnavailable` and nothing is created.
 */
export async function issueAgentKey(
  api: Pick<Api, "createAgentKey" | "createKey">,
  input: { readonly principalId: string; readonly request: AgentKeyRequest; readonly expiresInDays?: number | undefined; readonly now?: Date },
): Promise<IssuedForAgent> {
  const { request } = input
  try {
    const issued = await api.createAgentKey(request)
    return { name: request.name, token: issued.token, keyId: issued.key_id, personal: false }
  } catch (caught) {
    if (!routeMissing(caught)) throw caught
  }
  if (request.role === "editor_review") throw new AgentKeysUnavailable("review")
  const now = input.now ?? new Date()
  // A person's key is an agent's only by its name: it carries the agent mark, so Connected agents lists it.
  const name = markedAgentKeyName(request.name)
  const issued: IssuedKey = await api.createKey({
    actor_id: input.principalId,
    name,
    grant_capabilities: ROLE_CAPABILITIES[request.role],
    allowed_space_ids: request.space_ids,
    ...(input.expiresInDays === undefined ? {} : { expires_at: new Date(now.getTime() + input.expiresInDays * 86_400_000).toISOString() }),
  })
  if (issued.token === undefined) throw new Error("The key was created, but its value is not in the response. Revoke it on the API keys page and create another.")
  return { name, token: issued.token, keyId: issued.id, personal: true }
}
