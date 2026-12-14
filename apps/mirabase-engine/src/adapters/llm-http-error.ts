import { safeProviderErrorCode } from "../processing-contracts/provider-error-code.js"

const MAX_ERROR_BYTES = 16_384

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

// `param` names the request field a provider refused (OpenAI: `error.param`, such as `max_tokens` with
// `unsupported_parameter`): without it a 400 says that something in the request was wrong but not what. It is a field
// path the provider writes, not request content, and it still has to fit this bounded identifier alphabet, so nothing
// else from the body can reach the reason.
const REFUSED_REQUEST: ReadonlySet<number> = new Set([400, 422])
const SAFE_PARAM = /^[A-Za-z_][A-Za-z0-9_.\[\]-]{0,63}$/u

const FORMAT_FIELD = "response_format"

function mentionsFormat(value: unknown): boolean {
  return typeof value === "string" && value.includes(FORMAT_FIELD)
}

/**
 * Whether the server itself named `response_format` as what it refuses. In a JSON body only the places where a server
 * writes its own words or the refused field count: the error given as a string, `error.message`, `error.param`, the
 * same two at the top level, and FastAPI's `detail` (a string, or entries with `loc` and `msg`). The rest of the body
 * does not: a validation error about another field often echoes the whole request (`detail[].input`), and the request
 * carries `response_format`. A body that is not JSON is the server's message as a whole.
 */
function namesResponseFormat(body: string, parsed: unknown): boolean {
  if (parsed === undefined) return body.includes(FORMAT_FIELD)
  if (typeof parsed === "string") return parsed.includes(FORMAT_FIELD)
  const top = record(parsed)
  if (top === undefined) return false
  const error = record(top["error"])
  const detail = top["detail"]
  const entries = Array.isArray(detail) ? detail : []
  return [top["error"], error?.["message"], error?.["param"], top["message"], top["param"], detail].some(mentionsFormat)
    || entries.some((entry) => {
      const item = record(entry)
      const loc = item?.["loc"]
      return mentionsFormat(item?.["msg"]) || (Array.isArray(loc) && loc.some(mentionsFormat))
    })
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown
  } catch {
    return undefined
  }
}

/**
 * Reads the error stream once, with a size bound, and returns only the code and the refused field: never the body,
 * the message or credentials.
 */
export async function llmHttpFailureReason(response: Response, apiKey: string): Promise<string> {
  const reason = `llm status ${response.status}`
  if (response.body === null) return reason
  const reader = response.body.getReader()
  try {
    const decoder = new TextDecoder()
    let body = ""
    let bytes = 0
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > MAX_ERROR_BYTES) return reason
      body += decoder.decode(chunk.value, { stream: true })
    }
    body += decoder.decode()
    const json = parseJson(body)
    // Servers that name no `param` still say which field they refuse in the message, and not all of them answer in
    // JSON. `response_format` is the one the caller can act on (it resends without JSON mode, `sendChatOnce`), so a 400
    // or 422 whose own words name it is reported as that field. The word is this file's literal, not text from the
    // body.
    const refusedFormat = REFUSED_REQUEST.has(response.status) && namesResponseFormat(body, json)
    const parsed = record(json)
    const error = record(parsed?.["error"])
    const code = safeProviderErrorCode(error?.["code"] ?? parsed?.["code"])
    const rawParam = error?.["param"] ?? parsed?.["param"]
    const named = typeof rawParam === "string" && SAFE_PARAM.test(rawParam) && !(apiKey !== "" && rawParam.includes(apiKey))
      ? rawParam : undefined
    const param = named ?? (refusedFormat ? FORMAT_FIELD : undefined)
    const withCode = code === undefined || (apiKey !== "" && code.includes(apiKey)) ? reason : `${reason} code=${code}`
    return param === undefined ? withCode : `${withCode} param=${param}`
  } catch {
    // A failed read does not change the HTTP error semantics and must not propagate an exception that carries the raw
    // response.
    return reason
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
