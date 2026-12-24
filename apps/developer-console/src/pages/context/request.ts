/**
 * The requests of the Context page: the body a form makes, and the call. One run is one request with
 * `render: "compact"`, whose response feeds both the list and the prompt text.
 */
import { ApiError } from "../../api.ts"
import { runRetrieval, type StreamHandlers } from "../../observe/playground-api.ts"
import { buildRequest, EMPTY_FORM, type BuiltRequest, type Mode } from "../../observe/playground-model.ts"
import { DEFAULT_TIER, type ContextForm } from "./address.ts"

/** The most Spaces one request names. */
export const SPACES_MAX = 64

/** The body for a form: `mode` is the form's own, or `answer` for the same question answered. */
export function requestOf(form: ContextForm, spaceId: string, mode: Mode = form.mode, budget: number = form.budget): BuiltRequest {
  const built = buildRequest({
    ...EMPTY_FORM, mode, query: form.question, spaceIds: [...new Set([spaceId, ...form.moreSpaces])].slice(0, SPACES_MAX), explain: false,
    tier: mode === "search" ? "" : form.tier, budgetTokens: mode === "search" ? "" : String(budget), path: mode === "search" ? form.path : "",
    includeEvidence: false, metadata: form.labels, sourceTypes: form.types.join(","),
  })
  if (!built.ok) return built
  return {
    ...built,
    body: {
      ...built.body,
      ...(mode === "search" && form.tier !== DEFAULT_TIER ? { tier: form.tier } : {}),
      ...(mode === "context" ? { render: "compact" } : {}),
      ...(form.at === undefined ? {} : { as_of: form.at }),
    },
  }
}

/** Two forms that make the same requests: a result is shown as current only for the form that made it. */
export function sameRequest(a: ContextForm, b: ContextForm): boolean {
  const key = (form: ContextForm) => JSON.stringify([
    form.question.trim(), form.mode, form.tier, form.at ?? "", [...form.moreSpaces].sort(), form.labels.trim(), [...form.types].sort(),
    form.mode === "search" ? form.path.trim() : [form.budget, [...form.compare].sort((x, y) => x - y)],
  ])
  return key(a) === key(b)
}

/** A request that failed, with what the page needs beside the error: the request id, and when it may be sent again. */
export class RequestFailure extends Error {
  readonly error: unknown
  readonly requestId: string | undefined
  readonly retryAfterMs: number | undefined
  constructor(error: unknown, requestId: string | undefined, retryAfterMs: number | undefined) {
    super(error instanceof Error ? error.message : "request failed")
    this.error = error
    this.requestId = requestId
    this.retryAfterMs = retryAfterMs
  }
}

/** Set only for a refusal of too many requests at once: the other limits do not pass in a second. */
export const retryAfter = (error: unknown): number | undefined => (error instanceof RequestFailure ? error.retryAfterMs : undefined)

const RETRY_MS = 1000

export type Answered = { readonly body: Readonly<Record<string, unknown>>; readonly requestId?: string; readonly ms: number }

export async function send(api: { readonly baseUrl: string; readonly fetch: typeof fetch }, built: Extract<BuiltRequest, { ok: true }>, options: {
  readonly key?: string | undefined
  readonly signal: AbortSignal
  readonly stream?: StreamHandlers
}): Promise<Answered> {
  let requestId: string | undefined
  let again: number | undefined
  // `runRetrieval` keeps the code and the message of a refusal; the id, the limit and the wait are read here.
  const fetchImpl: typeof fetch = async (input, init) => {
    const response = await api.fetch(input, init)
    if (!response.ok) {
      requestId = response.headers.get("x-request-id") ?? undefined
      if (response.status === 429) {
        const body = await response.clone().json().catch(() => undefined) as { readonly error?: { readonly limit?: unknown } } | undefined
        const seconds = Number(response.headers.get("retry-after") ?? "")
        if (body?.error?.limit === "concurrency") again = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : RETRY_MS
      }
    }
    return response
  }
  try {
    const { body, requestId: id, ms } = await runRetrieval(api.baseUrl, built.path, built.body, {
      key: options.key, signal: options.signal, fetchImpl, ...(options.stream === undefined ? {} : { stream: options.stream }),
    })
    return { body, ms, ...(id === undefined ? {} : { requestId: id }) }
  } catch (error) {
    throw new RequestFailure(error, requestId, again)
  }
}

/** The reason under a `RequestFailure`, or the error itself. */
export const causeOf = (error: unknown): unknown => (error instanceof RequestFailure ? error.error : error)
export const codeOf = (error: unknown): string | undefined => { const cause = causeOf(error); return cause instanceof ApiError ? cause.code : undefined }
