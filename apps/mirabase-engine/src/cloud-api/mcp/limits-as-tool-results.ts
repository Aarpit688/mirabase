import type { MiddlewareHandler } from "hono"

import type { CloudHonoEnv } from "../http.js"
import type { AgentGuideEdition } from "./agent-guide.js"
import { developerToolFailure } from "./developer-bridge.js"
import { rpcSuccess, type JsonRpcId } from "./protocol.js"

/** A `tools/call` body is small; one that is larger, or declares more, is never read here, and its 429 or 402 stays an HTTP error. */
const MAX_CALL_BODY_BYTES = 1_000_000
/** How long the refused request's body may take to arrive; a slower upload keeps the plain HTTP error rather than holding the reply. */
const BODY_READ_DEADLINE_MS = 250

/**
 * On the MCP paths, a 429 (request rate) or 402 (spend cap) that refuses a single `tools/call` is answered as a failed
 * tool result: HTTP 200, `isError: true`, the envelope in `_meta` and the `hint` as the first line of the text. Most MCP
 * clients show the model nothing of an HTTP error, so the agent would not learn that it should wait, or that the account
 * has reached a cap and a retry cannot help. `initialize`, `tools/list` and batches keep their HTTP status: a transport
 * and a session must see the real error. The request body is read only after the refusal, through a stream capped at
 * `MAX_CALL_BODY_BYTES` (a missing, false or oversized `Content-Length` cannot make it buffer more), and only if no layer
 * has read it: a refusal by the rate limit comes before any layer does, so this is where that 429 becomes a tool result.
 * A 402 raised inside a tool call (the spend caps are checked by the `/v2` route the tool forwards to) is already a tool
 * result by the time it gets here (`toolFailure` in `developer-bridge.ts`); this layer converts a 402 only when a layer in
 * front of the handler refuses before the body is read, and otherwise leaves the HTTP 402.
 *
 * Mounted outside the error remediation, so it sees the envelope with `remediation`, `limit` and `cap`.
 */
export function mcpLimitsAsToolResults(guide: AgentGuideEdition | undefined): MiddlewareHandler<CloudHonoEnv> {
  return async (context, next) => {
    await next()
    const response = context.res
    if ((response.status !== 429 && response.status !== 402) || context.req.method !== "POST") return
    const declared = context.req.header("content-length")
    if (declared !== undefined && !(Number(declared) <= MAX_CALL_BODY_BYTES)) return
    const id = await toolCallId(context.req.raw)
    if (id === undefined) return
    const envelope: unknown = await response.clone().json().catch(() => undefined)
    const error = typeof envelope === "object" && envelope !== null ? (envelope as { readonly error?: unknown }).error : undefined
    const wait = Number(response.headers.get("retry-after"))
    const withWait = typeof error === "object" && error !== null && Number.isFinite(wait) && wait > 0 ? { ...error, retry_after_seconds: Math.ceil(wait) } : error
    const failure = developerToolFailure(id, withWait, { guide, source: context.req.raw })
    if (failure === undefined || !("result" in failure)) return
    const headers = new Headers(response.headers)
    headers.delete("content-length")
    headers.set("content-type", "application/json")
    context.res = new Response(JSON.stringify(rpcSuccess(id, failure.result)), { status: 200, headers })
  }
}

/** The text of the request body, read from a clone within `BODY_READ_DEADLINE_MS` and only up to `MAX_CALL_BODY_BYTES`; nothing for a larger, slower or already-read body. */
async function boundedBodyText(request: Request): Promise<string | undefined> {
  if (request.bodyUsed) return undefined
  const stream = request.clone().body
  if (stream === null) return undefined
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, BODY_READ_DEADLINE_MS) })
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), expired])
      if (next === undefined) {
        void reader.cancel().catch(() => undefined)
        return undefined
      }
      const { done, value } = next
      if (done) break
      size += value.byteLength
      if (size > MAX_CALL_BODY_BYTES) {
        // Not awaited: a clone is one branch of a tee, and cancelling it settles only when the other branch is cancelled too.
        void reader.cancel().catch(() => undefined)
        return undefined
      }
      chunks.push(value)
    }
  } finally {
    clearTimeout(timer)
    reader.releaseLock()
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

/** The JSON-RPC id of a request that is exactly one `tools/call`; nothing for anything else, including a body already read. */
async function toolCallId(request: Request): Promise<JsonRpcId | undefined> {
  try {
    const raw = await boundedBodyText(request)
    if (raw === undefined) return undefined
    const body: unknown = JSON.parse(raw)
    if (body === null || typeof body !== "object" || Array.isArray(body)) return undefined
    const { method, id } = body as { readonly method?: unknown; readonly id?: unknown }
    return method === "tools/call" && (typeof id === "string" || typeof id === "number") ? id : undefined
  } catch {
    return undefined
  }
}
