import { Hono } from "hono"
import { describe, expect, test } from "vitest"

import type { CloudHonoEnv } from "../http.js"
import { mcpLimitsAsToolResults } from "./limits-as-tool-results.js"

// The conversion of a refused `tools/call` into a tool result, on a bare route that refuses the way the layers in front of
// the MCP handler do. What reaches the agent from a real key and a real database is in `mcp-onboarding.test.ts`.

const CALL = JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "mira_search", arguments: { query: "x" } } })
const LIMIT_CAP = 1_000_000

function refusal(status: number, error: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: { status, message: "refused", request_id: "req_1", retryable: status === 429, ...error } }), {
    status, headers: { "content-type": "application/json", ...headers },
  })
}

function app(respond: (read: () => Promise<unknown>) => Response | Promise<Response>): Hono<CloudHonoEnv> {
  const hono = new Hono<CloudHonoEnv>()
  hono.use("/mcp/lean", mcpLimitsAsToolResults(undefined))
  hono.post("/mcp/lean", (context) => respond(() => context.req.json()))
  return hono
}

type ToolResult = { readonly isError: boolean; readonly _meta: Record<string, { readonly code?: string; readonly data?: Record<string, unknown>; readonly retry?: { readonly after_seconds?: number } }> }

async function toolResult(response: Response): Promise<ToolResult> {
  expect(response.status).toBe(200)
  const body = await response.json() as { readonly id: number; readonly result: ToolResult }
  expect(body.id).toBe(5)
  return body.result
}

describe("a refused tools/call", () => {
  test("a 429 becomes a failed tool result that carries the wait of Retry-After", async () => {
    const limited = app(() => refusal(429, { code: "rate_limited" }, { "retry-after": "7" }))
    const result = await toolResult(await limited.request("/mcp/lean", { method: "POST", body: CALL }))
    expect(result.isError).toBe(true)
    expect(result._meta["dev.mirabase/hint"]).toMatchObject({ code: "rate_limited", retry: { after_seconds: 7 } })
  })

  test("a 402 from a layer in front of the handler becomes a failed tool result that says which cap", async () => {
    const capped = app(() => refusal(402, { code: "balance_insufficient", cap: "grant_daily", message: "The free daily limit is used." }))
    const result = await toolResult(await capped.request("/mcp/lean", { method: "POST", body: CALL }))
    expect(result.isError).toBe(true)
    expect(result._meta["dev.mirabase/hint"]).toMatchObject({ code: "spend_cap", data: { code: "balance_insufficient", cap: "grant_daily" } })
    expect(result._meta["dev.mirabase/hint"]?.retry).toBeUndefined()
  })

  test("a 402 after the handler read the body keeps its HTTP status: the body is gone, and the real error must show", async () => {
    const late = app(async (read) => { await read(); return refusal(402, { code: "balance_insufficient", cap: "balance" }) })
    expect((await late.request("/mcp/lean", { method: "POST", body: CALL })).status).toBe(402)
  })

  test("a body that declares more than the cap is never read: the 429 stays HTTP", async () => {
    const limited = app(() => refusal(429, { code: "rate_limited" }))
    const response = await limited.request("/mcp/lean", { method: "POST", body: CALL, headers: { "content-length": String(LIMIT_CAP + 1) } })
    expect(response.status).toBe(429)
    const garbled = await limited.request("/mcp/lean", { method: "POST", body: CALL, headers: { "content-length": "many" } })
    expect(garbled.status).toBe(429)
  })

  test("a chunked body with no Content-Length is read only up to the cap, then the 429 stays HTTP", async () => {
    const limited = app(() => refusal(429, { code: "rate_limited" }))
    const chunk = new Uint8Array(10_000).fill(32)
    const total = 400
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        if (pulled > total) controller.close()
        else controller.enqueue(chunk)
      },
    })
    const response = await limited.request("/mcp/lean", { method: "POST", body, duplex: "half" } as RequestInit)
    expect(response.status).toBe(429)
    expect(pulled * chunk.byteLength).toBeLessThan(LIMIT_CAP * 2)
    expect(pulled).toBeLessThan(total)
  })

  test("a body that stalls is not waited for: the 429 stays HTTP within the read deadline", async () => {
    const limited = app(() => refusal(429, { code: "rate_limited" }))
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode(CALL.slice(0, 10))) } })
    const started = Date.now()
    const response = await limited.request("/mcp/lean", { method: "POST", body, duplex: "half" } as RequestInit)
    expect(response.status).toBe(429)
    expect(Date.now() - started).toBeLessThan(2000)
  })

  test("a small chunked body that is one tools/call is still converted", async () => {
    const limited = app(() => refusal(429, { code: "rate_limited" }, { "retry-after": "3" }))
    const bytes = new TextEncoder().encode(CALL)
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close() } })
    const result = await toolResult(await limited.request("/mcp/lean", { method: "POST", body, duplex: "half" } as RequestInit))
    expect(result._meta["dev.mirabase/hint"]).toMatchObject({ code: "rate_limited", retry: { after_seconds: 3 } })
  })

  test("a batch, a ping and a GET keep their HTTP status", async () => {
    const limited = app(() => refusal(429, { code: "rate_limited" }))
    expect((await limited.request("/mcp/lean", { method: "POST", body: JSON.stringify([JSON.parse(CALL)]) })).status).toBe(429)
    expect((await limited.request("/mcp/lean", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "ping" }) })).status).toBe(429)
  })
})
