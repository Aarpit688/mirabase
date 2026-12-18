/**
 * How the local edition reaches the engine: through the server that serves the page (`mirabase web`), never directly.
 *
 * That server holds the API key. It forwards `/api/mirabase/v2/…` to the engine with the key and answers its own
 * `/api/…` routes, and it refuses any `/api/` request without the token it wrote into the page it served (a page from
 * another origin cannot read that page, so it cannot learn the token). The page therefore sends no `Authorization`
 * header and no cookie, and never holds a key: the only key it ever shows is one it has just asked the server to issue.
 */

import { ApiError } from "../api.ts"

/** The header that carries the page's token on every `/api/` request (`TokenHeader` in the CLI's `internal/web`). */
export const TOKEN_HEADER = "X-Mirabase-Dashboard"
/** Where the serving process forwards engine paths from. */
export const PROXY_PREFIX = "/api/mirabase"

/**
 * Paths that only Mirabase Cloud serves: accounts and sign-in, team, billing, connected apps and the first-use
 * milestones. A self-hosted engine does not register them, so the local edition answers them itself with the 404 the
 * engine would give and sends nothing. Shared pages already treat that 404 as "this deployment does not have it".
 */
const CLOUD_ONLY = /^\/v2\/(?:auth|billing|oauth|onboarding|team)(?:[/?]|$)/u

export function isCloudOnly(path: string): boolean {
  return CLOUD_ONLY.test(path)
}

export type LocalPage = {
  /** The engine's address, for snippets and prompts. The page itself never sends a request there. */
  readonly apiUrl: string
  readonly token: string
}

type MetaSource = { readonly querySelector: (selector: string) => { getAttribute(name: string): string | null } | null }

/** Drops trailing slashes without a regex: `/\/+$/` is quadratic on a long run of slashes. */
function withoutTrailingSlashes(url: string): string {
  let end = url.length
  while (end > 0 && url[end - 1] === "/") end -= 1
  return url.slice(0, end)
}

/** Reads what the serving process wrote into the page: the engine's address and this page's token. */
export function readLocalPage(document: MetaSource | undefined, origin: string): LocalPage {
  const meta = (name: string): string => document?.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? ""
  const apiUrl = withoutTrailingSlashes(meta("mirabase-api-url"))
  return { apiUrl: apiUrl === "" ? origin : apiUrl, token: meta("mirabase-dashboard-token") }
}

function notFound(): Response {
  return new Response(JSON.stringify({ error: { code: "not_found", message: "This engine does not serve this operation." } }), {
    status: 404, headers: { "content-type": "application/json" },
  })
}

/**
 * The serving process words its own refusals as `{"error": "text"}`; the console reads `{"error": {code, message}}`.
 * Its refusals are passed on in the console's shape, so the page shows the sentence instead of "unexpected response".
 */
async function inConsoleShape(response: Response): Promise<Response> {
  if (response.ok || !(response.headers.get("content-type") ?? "").startsWith("application/json")) return response
  const text = await response.text()
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    body = undefined
  }
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined
  const out = typeof error === "string"
    ? JSON.stringify({ error: { code: response.status === 401 ? "local_key_missing" : "local_console", message: error } })
    : text
  return new Response(out, { status: response.status, statusText: response.statusText, headers: response.headers })
}

/**
 * The `fetch` the console's API client uses in the local edition. A request to `<apiUrl>/<path>` goes to the same
 * origin as `/api/mirabase/<path>` with the page's token; any `Authorization` header is dropped (the serving process
 * adds the key) and no cookie is sent. A request to anywhere else is refused here.
 */
export function localFetch(page: LocalPage, send: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    if (!url.startsWith(`${page.apiUrl}/`)) throw new TypeError("the local console only talks to its own server")
    const path = url.slice(page.apiUrl.length)
    if (isCloudOnly(path)) return notFound()
    const headers = new Headers(init?.headers)
    headers.delete("authorization")
    headers.delete("cookie")
    headers.set(TOKEN_HEADER, page.token)
    return inConsoleShape(await send(`${PROXY_PREFIX}${path}`, { ...init, headers, credentials: "omit" }))
  }
}

/** A request to one of the serving process's own routes (`/api/status`, `/api/agents`, `/api/agent-keys`). */
export async function localRequest<T>(page: LocalPage, path: string, body?: unknown, send: typeof fetch = (...args) => fetch(...args)): Promise<T> {
  let response: Response
  try {
    response = await send(path, {
      method: body === undefined ? "GET" : "POST",
      credentials: "omit",
      headers: { [TOKEN_HEADER]: page.token, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch {
    throw new ApiError(0, "network_error", "could not reach the local server")
  }
  const parsed = await response.json().catch(() => undefined) as { error?: unknown } | undefined
  // An ApiError, so `errorText` picks a translated sentence by status; the server's own (English) text stays in the
  // message for `console.debug` only.
  if (!response.ok) {
    const own = typeof parsed?.error === "string" ? parsed.error : undefined
    throw new ApiError(response.status, own === undefined ? "unexpected_response" : "local_error", own ?? `the local server answered ${String(response.status)}`)
  }
  return parsed as T
}

/** The role of the engine's administrators (`TENANT_ADMIN_ROLE` in the engine). */
const TENANT_ADMIN = "tenant_admin"
/** The capability administrative routes (request logs, issuing keys) require. */
const MANAGE = "knowledge:manage"

/**
 * What the key `mirabase web` holds may manage, as the role the shared pages gate on. `owner` only for an administrator's
 * key that is not narrowed: the principal has `tenant_admin`, the key names no Spaces and no metadata scope, and it may
 * use `knowledge:manage` (request logs and key issuing need it). Any other key (an agent's, one limited to some Spaces
 * or metadata, or one without `knowledge:manage`) is a `member`: the pages then do not offer key management, request
 * logs or the agent form, which the engine would refuse with 403. The engine's own authorization does not depend on
 * this.
 */
export function localRole(who: {
  readonly principal: { readonly roles?: readonly string[] }
  readonly key?: { readonly allowed_space_ids?: readonly string[]; readonly metadata_scope?: unknown }
  readonly effective_capabilities?: readonly string[]
}): "owner" | "member" {
  const admin = who.principal.roles?.includes(TENANT_ADMIN) === true
  const narrowed = who.key?.allowed_space_ids !== undefined || who.key?.metadata_scope !== undefined
  const manages = who.effective_capabilities?.includes(MANAGE) === true
  return admin && !narrowed && manages ? "owner" : "member"
}

/** `GET /api/status`: what the serving process is connected to. The key itself is never in it. */
export type LocalStatus = {
  readonly connected: boolean
  readonly base_url: string
  readonly key_prefix?: string
  readonly cli_version?: string
}

/**
 * What an agent's key may do, as the form offers it: the three recipes of the MCP guide, and `editor_review`, where the
 * agent's writes become proposals that a person accepts or rejects (`agentRoles` in the CLI's `internal/web`).
 */
export const AGENT_ROLES = ["viewer", "editor_review", "editor", "editor_confirm"] as const
export type AgentRole = (typeof AGENT_ROLES)[number]

/** The body of `POST /api/agent-keys`: the key is limited to exactly `space_ids`, and the agent joins each of them. */
export type AgentKeyRequest = {
  readonly name: string
  readonly space_ids: readonly string[]
  readonly role: AgentRole
}

/** `POST /api/agent-keys`: an Agent principal, its membership of each Space and a key limited to those Spaces. */
export type IssuedAgentKey = {
  readonly agent_id: string
  readonly key_id: string
  readonly prefix?: string
  readonly token: string
  readonly capabilities: readonly string[]
  /** The first of `space_ids`. */
  readonly space_id?: string
  readonly space_ids?: readonly string[]
}

/** One host of `GET /api/agents`: an agent application on this computer and whether it is configured for this engine. */
export type LocalAgentHost = {
  readonly host: string
  readonly name: string
  readonly status: "connected" | "pending" | "manual" | "skipped" | "error"
  readonly steps: readonly { readonly host: string; readonly status: string; readonly file?: string; readonly note?: string; readonly snippet?: string }[]
}

export const localPage: LocalPage = readLocalPage(
  typeof document === "undefined" ? undefined : document,
  typeof location === "undefined" ? "" : location.origin,
)
