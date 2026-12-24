import { ApiError } from "../api.ts"
import { createSseReader } from "./playground-model.ts"

/**
 * 检索测试台默认用登录会话跑（服务端 `SESSION_ROUTES` 放了 search、context、answer）。高级选项里可以换成一把 Key，
 * 测出来的就是这把 Key 看得到的东西（它的 Space 范围、标签范围）。Key 只放在这个模块的变量里，不进任何存储：
 * 刷新页面就没了，换页还在。
 */
let heldKey: string | undefined

export function playgroundKey(): string | undefined {
  return heldKey
}

export function holdPlaygroundKey(key: string | undefined): void {
  const trimmed = key?.trim()
  heldKey = trimmed === undefined || trimmed === "" ? undefined : trimmed
}

async function errorOf(response: Response): Promise<ApiError> {
  try {
    const body = await response.json() as { error?: { code?: unknown; message?: unknown } }
    const { code, message } = body.error ?? {}
    if (typeof code === "string" && typeof message === "string") return new ApiError(response.status, code, message)
  } catch {
    // 落到下面的通用错误。
  }
  return new ApiError(response.status, "unexpected_response", `unexpected response (${String(response.status)})`)
}

export type PlaygroundResult = {
  readonly status: number
  readonly ms: number
  readonly requestId: string | undefined
  readonly body: Readonly<Record<string, unknown>>
}

export type StreamHandlers = {
  readonly onStart: (data: Readonly<Record<string, unknown>>) => void
  readonly onDelta: (text: string) => void
  readonly onReplace: () => void
}

/**
 * 发一次检索。`stream` 的回答按事件读：`start`、`delta`、`replace`，最后一帧 `final` 就是完整的回答，`error` 抛成 `ApiError`。
 * 带 Key 时 `credentials: "omit"`：不需要会话，也不让 Cookie 跟着走。
 */
export async function runRetrieval(
  apiUrl: string,
  path: string,
  body: Readonly<Record<string, unknown>>,
  options: {
    /** 不给就用登录会话（带 Cookie）；给了就带这把 Key，Cookie 不跟着走。 */
    readonly key?: string | undefined
    readonly signal?: AbortSignal
    readonly stream?: StreamHandlers
    readonly fetchImpl?: typeof fetch
  },
): Promise<PlaygroundResult> {
  const started = performance.now()
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  let response: Response
  try {
    response = await doFetch(`${apiUrl}${path}`, {
      method: "POST",
      credentials: options.key === undefined ? "include" : "omit",
      headers: {
        ...(options.key === undefined ? {} : { authorization: `Bearer ${options.key}` }),
        "content-type": "application/json",
        ...(options.stream === undefined ? {} : { accept: "text/event-stream" }),
      },
      body: JSON.stringify(body),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error
    throw new ApiError(0, "network_error", "could not reach the API")
  }
  const requestId = response.headers.get("x-request-id") ?? undefined
  if (!response.ok) throw await errorOf(response)
  const handlers = options.stream
  if (handlers === undefined || response.headers.get("content-type")?.startsWith("text/event-stream") !== true || response.body === null) {
    return { status: response.status, ms: Math.round(performance.now() - started), requestId, body: await response.json() as Record<string, unknown> }
  }
  let final: Record<string, unknown> | undefined
  let failure: ApiError | undefined
  const reader = createSseReader((event, data) => {
    const record = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>
    if (event === "start") handlers.onStart(record)
    else if (event === "delta" && typeof record["text"] === "string") handlers.onDelta(record["text"])
    else if (event === "replace") handlers.onReplace()
    else if (event === "final") final = record
    else if (event === "error") {
      const error = (record["error"] ?? record) as { code?: unknown; message?: unknown; status?: unknown }
      failure = new ApiError(typeof error.status === "number" ? error.status : 500,
        typeof error.code === "string" ? error.code : "internal_error", typeof error.message === "string" ? error.message : "the answer failed")
    }
  })
  const decoder = new TextDecoder()
  const stream = response.body.getReader()
  for (;;) {
    const { done, value } = await stream.read()
    if (done) break
    reader.push(decoder.decode(value, { stream: true }))
  }
  reader.push(decoder.decode())
  reader.end()
  if (failure !== undefined) throw failure
  if (final === undefined) throw new ApiError(500, "stream_incomplete", "the answer stream ended without a final event")
  return { status: response.status, ms: Math.round(performance.now() - started), requestId, body: final }
}
