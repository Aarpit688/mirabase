import { z } from "zod"

import type { AuthContext, Capability } from "../../access/auth/index.js"
import { runWithInternalCloudAuth } from "../../access/auth/internal-request-context.js"
import { currentContext } from "../../observability/context.js"
import { newId } from "../../ids.js"
import { MCP_TRANSPORT_HEADER } from "./client-identity.js"
import { escapeHintLines, renderHintLine, type Hint } from "./agent-guide.js"
import { errorHint, hostOfRequest, missingCapabilityHint, readOnlyHint, type HintEnv } from "./error-hints.js"
import { developerErrorType, remediationFor } from "../developer-remediation.js"
import { MCP_WRITE_CAPABILITIES, oauthGrantOf, scopeForCapability, stepUpScopes } from "./oauth-scopes.js"
import { isNormalizedPath } from "./path-segment.js"
import { rpcError, rpcSuccess, type JsonRpcId, type JsonRpcResponse } from "./protocol.js"
import {
  forwardedHeaders,
  type CloudMcpResourceContext,
  type CloudResourceResult,
} from "./resource-bridge.js"

/**
 * In-process forwarding from tools to `/v2`. `requestCloudResource` is not reused: the `/v2` error envelope is wider
 * than the `/v1` one (`remediation`, `current_version_id`, `job_id`), the `/v1` schema is strict and loosening it would
 * change App behavior, and file write bodies are not JSON.
 *
 * Identity follows the `/v2` path: `Authorization` is forwarded unchanged and the inner request verifies the key again.
 * A revocation therefore takes effect on the next tool call, and key narrowing, rate limits and audit are those of
 * REST.
 */
const DeveloperErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    status: z.number().int().min(400).max(599),
    message: z.string().min(1),
    request_id: z.string().min(1),
    retryable: z.boolean(),
    field: z.string().min(1).optional(),
    remediation: z.object({ action: z.string() }).loose().optional(),
  }).loose(),
}).strict()

type DeveloperError = z.infer<typeof DeveloperErrorSchema>["error"]

export type DeveloperResourceRequest = {
  readonly method: "DELETE" | "GET" | "PATCH" | "POST" | "PUT"
  readonly path: string
  readonly body?: string
  readonly idempotencyKey?: string
  readonly headers?: Readonly<Record<string, string>>
}

/** Most clients pass only `content[].text` to the model, so the next step must be in the text. */
function errorText(error: DeveloperError): string {
  const details = [
    `code: ${error.code}`,
    `retryable: ${String(error.retryable)}`,
    ...(error.field === undefined ? [] : [`field: ${error.field}`]),
    ...(error.remediation === undefined ? [] : [`next: ${error.remediation.action}`]),
  ]
  return `${error.message} (${details.join("; ")})`
}

/**
 * Failed tool result: `isError: true`, with a sentence for the model in `content` and the full envelope for programs in
 * `_meta["dev.mirabase/error"]`.
 *
 * Do not add `structuredContent`. From MCP 2025-06-18, the `structuredContent` of a tool that declares `outputSchema`
 * must match it, and the official TypeScript SDK client validates it even when `isError` is set. `{error}` does not
 * match a success shape, so every 404, 403 and 429 would become `McpError -32602` in the client and the model would not
 * see the reason or the next step.
 */
function toolFailure(
  context: Pick<CloudMcpResourceContext, "id"> & Partial<Pick<CloudMcpResourceContext, "guide" | "source">>, error: DeveloperError, given?: Hint,
): JsonRpcResponse {
  // Where the error has a hint (a spend cap, a rate limit, a read-only connection), it is the first line of the text and
  // sits beside the envelope in `_meta`; not in `structuredContent`, which a failed result must not carry (above).
  const hint = given ?? errorHint(error, hintEnvOf(context))
  return rpcSuccess(context.id, {
    content: [{ type: "text", text: hint === undefined ? errorText(error) : `${renderHintLine(hint)}\n${errorText(error)}` }],
    isError: true,
    _meta: { "dev.mirabase/error": error, ...(hint === undefined ? {} : { "dev.mirabase/hint": hint }) },
  })
}

/** What a hint needs to know about this request: the edition's console and the client's host. */
export function hintEnvOf(context: Partial<Pick<CloudMcpResourceContext, "guide" | "source">>): HintEnv {
  return { guide: context.guide, host: hostOfRequest(context.source) }
}

/**
 * A failed tool result from an error envelope that did not come through `requestDeveloperResource`: the one a plugin
 * tool returns (`plugin-tools.ts`). Returns `undefined` when the value is not an envelope. `scope` is dropped: it makes
 * the transport send an OAuth step-up challenge, and only a real `/v2` refusal may ask the user for more access.
 */
export function developerToolFailure(
  id: JsonRpcId, error: unknown, context: Partial<Pick<CloudMcpResourceContext, "guide" | "source">> = {},
): JsonRpcResponse | undefined {
  if (typeof error !== "object" || error === null) return undefined
  const { scope: _scope, ...rest } = error as Record<string, unknown>
  const parsed = DeveloperErrorSchema.shape.error.safeParse({ request_id: currentContext()?.request_id ?? newId("req"), ...rest })
  return parsed.success ? toolFailure({ id, ...context }, parsed.data) : undefined
}

/**
 * The key lacks the capability the tool needs: the same envelope as the `/v2` 403 `forbidden`, returned as a tool
 * result (`isError: true`) instead of JSON-RPC -32003. The message names the missing capability so the agent knows what
 * to ask for.
 */
export function developerCapabilityDenied(id: JsonRpcId, capability: string, env: HintEnv = {}): JsonRpcResponse {
  const remediation = remediationFor("forbidden")
  return toolFailure({ id }, {
    code: "forbidden", type: developerErrorType(403), status: 403, message: `Missing required capability: ${capability}`,
    request_id: currentContext()?.request_id ?? newId("req"), retryable: false,
    ...(remediation === undefined ? {} : { remediation }),
  }, capabilityHint(capability, env))
}

/** Plain write access missing is a read-only connection; any other capability is named. */
function capabilityHint(capability: string, env: HintEnv): Hint {
  return capability === "knowledge:write" || capability === "memory:candidate" ? readOnlyHint(env) : missingCapabilityHint(capability, env)
}

/**
 * When a capability is missing, OAuth connections and static keys get different answers:
 * - Static key: `forbidden` (`developerCapabilityDenied`).
 * - OAuth connection missing a scope it was not granted: `insufficient_scope`. The envelope's `scope` is the held
 *   scopes plus the missing one, so a step-up keeps existing access; the transport adds `WWW-Authenticate`, and a
 *   client that supports step-up asks the user to authorize again.
 * - OAuth connection that holds the scope but still lacks the capability (the approver no longer has it):
 *   re-authorizing does not help, so `forbidden`.
 * - Read-only connection, or MCP writes disabled for the account: `insufficient_scope` without `scope`, because
 *   re-authorizing does not help; the message gives the reason.
 */
export function developerScopeDenied(id: JsonRpcId, capability: Capability, auth: AuthContext, env: HintEnv = {}): JsonRpcResponse {
  const grant = oauthGrantOf(auth)
  if (grant === undefined) return developerCapabilityDenied(id, capability, env)
  const requestId = currentContext()?.request_id ?? newId("req")
  if (grant.writes_blocked !== undefined && MCP_WRITE_CAPABILITIES.includes(capability)) {
    return toolFailure({ id }, {
      code: "insufficient_scope", type: developerErrorType(403), status: 403, request_id: requestId, retryable: false,
      message: grant.writes_blocked === "connection_read_only"
        ? "This connection is read only: the user can allow writes for it in the Mirabase console (Connected agents)."
        : "MCP writes are turned off for this account: an Owner or Admin can turn them on in the Mirabase console.",
      remediation: { action: "ask_user_to_allow_writes", doc_url: remediationFor("insufficient_scope")?.doc_url ?? "" },
    }, readOnlyHint(env, grant.writes_blocked))
  }
  const scope = scopeForCapability(capability)
  if (scope === undefined || grant.scopes.includes(scope)) return developerCapabilityDenied(id, capability, env)
  const remediation = remediationFor("insufficient_scope")
  return toolFailure({ id }, {
    code: "insufficient_scope", type: developerErrorType(403), status: 403, request_id: requestId, retryable: false,
    message: `This connection was not granted ${scope}: reconnect and approve it to use this tool.`,
    scope: stepUpScopes(grant.scopes, scope).join(" "),
    ...(remediation === undefined ? {} : { remediation }),
  }, capabilityHint(capability, env))
}

/**
 * Returns the scope to add for the first `insufficient_scope` failure in a JSON-RPC response (single or batch). The
 * transport uses it to decide whether to send the challenge header.
 */
export function insufficientScopeOf(response: unknown): string | undefined {
  const items = Array.isArray(response) ? response : [response]
  for (const item of items) {
    const result = (item as { readonly result?: { readonly isError?: unknown; readonly _meta?: Record<string, unknown> } } | null)?.result
    if (result?.isError !== true) continue
    const error = result._meta?.["dev.mirabase/error"] as { readonly code?: unknown; readonly scope?: unknown } | undefined
    if (error?.code === "insufficient_scope" && typeof error.scope === "string") return error.scope
  }
  return undefined
}

/**
 * Invalid arguments returned as a tool result, as required from MCP 2025-11-25 (see `mcpProtocolFeatures`). The
 * envelope has the shape of the `/v2` 422 `validation_error`, and the text has the field, reason and next step. Earlier
 * protocol versions still get JSON-RPC -32602.
 */
export function developerToolInvalidParams(id: JsonRpcId, tool: string, error: z.ZodError): JsonRpcResponse {
  const issue = error.issues[0]
  const field = issue === undefined || issue.path.length === 0 ? undefined : issue.path.join(".")
  const reason = issue?.message ?? "invalid input"
  const remediation = remediationFor("validation_error")
  return toolFailure({ id }, {
    code: "validation_error", type: developerErrorType(422), status: 422,
    message: `Invalid params for ${tool}: ${field === undefined ? "" : `${field}: `}${reason}`,
    request_id: currentContext()?.request_id ?? newId("req"), retryable: false,
    ...(field === undefined ? {} : { field }),
    ...(remediation === undefined ? {} : { remediation }),
  })
}

/**
 * On protocol 2025-06-18 and later, a successful result of a tool that declares `outputSchema` must carry a matching
 * `structuredContent`. The text copy stays: the specification recommends it for older clients, and most clients pass
 * only the text to the model. Failed results do not pass through here (`toolFailure` has no `structuredContent`).
 */
export function withStructuredContent(response: JsonRpcResponse): JsonRpcResponse {
  if (!("result" in response)) return response
  const result = response.result as { readonly content?: readonly { readonly type?: string; readonly text?: string }[]; readonly isError?: boolean; readonly structuredContent?: unknown }
  // A tool whose text is written for the model (`mira.context`) attaches its own structured result.
  if (result.structuredContent !== undefined) return response
  const text = result.content?.[0]
  if (result.isError !== false || result.content?.length !== 1 || text?.type !== "text" || text.text === undefined) return response
  const body: unknown = JSON.parse(text.text)
  if (body === null || typeof body !== "object" || Array.isArray(body)) return response
  return rpcSuccess(response.id, { content: result.content, structuredContent: body, isError: false })
}

/**
 * Successful tool result: the JSON appears once, in the text of `content`, so a client that passes both `content` and
 * `structuredContent` to the model does not pay for the tokens twice. `content` is used because every client reads it;
 * a tool without `outputSchema` need not send `structuredContent`.
 */
export function developerToolSuccess(id: JsonRpcId, body: unknown): JsonRpcResponse {
  // Names, paths and file text in the body were written by other people: one that carries the hint prefix is rewritten.
  return rpcSuccess(id, { content: [{ type: "text", text: escapeHintLines(JSON.stringify(body)) }], isError: false })
}

function internalFailure(context: CloudMcpResourceContext): JsonRpcResponse {
  return rpcError(context.id, { code: -32_603, message: "Internal error" })
}

/**
 * How the inner request carries identity. Static key: `Authorization` is forwarded and the inner request verifies it
 * again. OAuth connection: the audience of an `mbat_` token is the MCP resource only and `/v2` rejects it (401
 * `token_audience_mismatch`), so the token is not forwarded. Instead `runWithInternalCloudAuth` hands the identity the
 * outer request just verified to the inner one in process; an external request cannot forge this marker. The outer
 * `/mcp` request verifies the token and re-reads the connection and its approver every time, so revocation and reduced
 * access still take effect on the next tool call.
 */
function dispatchInner(context: CloudMcpResourceContext, headers: Headers, dispatch: () => Response | Promise<Response>): Promise<Response> {
  if (oauthGrantOf(context.auth) === undefined) return Promise.resolve(dispatch())
  headers.delete("authorization")
  return Promise.resolve(runWithInternalCloudAuth(context.auth, dispatch))
}

export async function requestDeveloperResource(
  context: CloudMcpResourceContext,
  request: DeveloperResourceRequest,
): Promise<CloudResourceResult<unknown>> {
  // A path the URL parser would rewrite (dot segments) could reach another route than the tool names.
  if (!isNormalizedPath(request.path)) return { ok: false, response: internalFailure(context) }
  try {
    const headers = forwardedHeaders(context, request)
    for (const [name, value] of Object.entries(request.headers ?? {})) headers.set(name, value)
    // Product analytics attribute the inner request to MCP (`product-events.ts`). This does not affect authorization.
    headers.set(MCP_TRANSPORT_HEADER, "mcp")
    // Lets the request log recognize a request that comes from an MCP tool call and record the MCP client as its client
    // (`request-logs/client.ts`).
    headers.set("x-mirabase-via", "mcp")
    const agent = context.source.headers.get("user-agent")
    if (agent !== null) headers.set("user-agent", agent)
    // The session id issued at `initialize` names the MCP client (`request-logs/client.ts`); the inner request reads
    // it the same way the outer one does.
    const session = context.source.headers.get("mcp-session-id")
    if (session !== null) headers.set("mcp-session-id", session)
    const response = await dispatchInner(context, headers, () => context.app.request(request.path, {
      method: request.method, headers, signal: context.source.signal,
      ...(request.body === undefined ? {} : { body: request.body }),
    }))
    if (response.status === 204) return { ok: true, body: { accepted: true } }
    const decoded: unknown = await response.json().catch(() => undefined)
    if (response.ok) return decoded === undefined ? { ok: false, response: internalFailure(context) } : { ok: true, body: decoded }
    const parsed = DeveloperErrorSchema.safeParse(decoded)
    if (!parsed.success) return { ok: false, response: internalFailure(context), status: response.status }
    // The wait of a 429 is in `Retry-After`, not in the body; the hint of a rate limit reads it from the envelope.
    const wait = Number(response.headers.get("retry-after"))
    const error = Number.isFinite(wait) && wait > 0 && parsed.data.error.retry_after_seconds === undefined
      ? { ...parsed.data.error, retry_after_seconds: Math.ceil(wait) }
      : parsed.data.error
    return { ok: false, response: toolFailure(context, error), error, status: response.status }
  } catch {
    // This is the JSON-RPC boundary: a transport failure must not leak out in the shape of a REST envelope.
    return { ok: false, response: internalFailure(context) }
  }
}

/**
 * Fetches an original and returns its content only when it is text (`text/*`). Used by the read tools as a fallback,
 * because generated files have no `view=text`. Returns `undefined` when the original cannot be read or is not text; the
 * caller then returns the original error.
 */
export async function requestDeveloperText(context: CloudMcpResourceContext, path: string): Promise<string | undefined> {
  if (!isNormalizedPath(path)) return undefined
  try {
    const inner = forwardedHeaders(context, {})
    inner.set(MCP_TRANSPORT_HEADER, "mcp")
    const response = await dispatchInner(context, inner, () => context.app.request(path, { method: "GET", headers: inner, signal: context.source.signal }))
    if (!response.ok || response.headers.get("content-type")?.startsWith("text/") !== true) {
      await response.body?.cancel()
      return undefined
    }
    return await response.text()
  } catch {
    return undefined
  }
}

export function developerToolResponse(context: CloudMcpResourceContext, result: CloudResourceResult<unknown>): JsonRpcResponse {
  return result.ok ? developerToolSuccess(context.id, result.body) : result.response
}
