import { Hono } from "hono"
import { describe, expect, test } from "vitest"

import { developerErrorRemediation, metricsUnauthorizedMessage, unauthorizedMessage } from "./developer-remediation.js"

// MIRABASE_API_KEY is the operator secret on the server and the API key in the SDKs and the CLI. These are the two
// ways the mix-up reaches the server; the messages say so instead of "invalid".
describe("401 messages for a credential of the wrong kind", () => {
  test("/v2 with a token that is neither an API key nor an OIDC token names the operator secret", () => {
    const message = unauthorizedMessage("Bearer 9f2c4e1a7b3d5f60a1c2e3f4b5d6a7c8e9f0a1b2c3d4e5f6", undefined)
    expect(message).toMatch(/not a Mirabase API key \(API keys start with mb_live_\)/u)
    expect(message).toMatch(/MIRABASE_API_KEY in its environment is the operator secret for \/metrics/u)
    expect(message).toContain(".self-host/root-key.json")
  })

  test("the hosted build names no self-host variable or /metrics: there is no operator secret a caller could hold", () => {
    const message = unauthorizedMessage("Bearer 9f2c4e1a7b3d5f60a1c2e3f4b5d6a7c8e9f0a1b2c3d4e5f6", undefined, { hosted: true })
    expect(message).toBe("the bearer token is not a Mirabase API key (API keys start with mb_live_); create a key in the console and send it as Authorization: Bearer <API key>")
    expect(message).not.toContain("MIRABASE_API_KEY")
    expect(message).not.toContain("/metrics")
    expect(message).not.toContain("root-key.json")
    expect(unauthorizedMessage("Bearer mb_live_mistyped", undefined, { hosted: true })).toBe("the API key is not valid: it may be mistyped, expired or revoked")
  })

  test("/v2 with an API key or an OIDC token that does not verify keeps the plain message", () => {
    expect(unauthorizedMessage("Bearer mb_live_mistyped", undefined)).toBe("the API key is not valid: it may be mistyped, expired or revoked")
    expect(unauthorizedMessage("bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1In0.c2ln", undefined)).toMatch(/^the API key is not valid/u)
  })

  test("/mcp with an MCP OAuth access token that no longer verifies says so, not the operator secret", () => {
    const message = unauthorizedMessage(`Bearer mbat_${"A".repeat(43)}`, undefined)
    expect(message).toBe("the access token is not valid: it may be expired or revoked; reconnect the MCP client to sign in again")
    expect(message).not.toContain("MIRABASE_API_KEY")
    expect(message).not.toContain("root-key.json")
  })

  test("the header mistakes are unchanged", () => {
    expect(unauthorizedMessage(undefined, undefined)).toMatch(/Authorization header is missing/u)
    expect(unauthorizedMessage(undefined, "mb_live_x")).toMatch(/X-Api-Key header is not read/u)
    expect(unauthorizedMessage("Token mb_live_x", undefined)).toMatch(/Bearer scheme/u)
  })

  test("an empty key after Bearer (an unset variable in the client's config) says the key is empty, not the scheme", () => {
    const empty = "the API key after Bearer is empty; check that MIRABASE_API_KEY (or the variable your config reads) is set "
      + "in the environment that started the client"
    for (const header of ["Bearer ", "Bearer", "bearer   ", " Bearer\t"]) {
      expect(unauthorizedMessage(header, undefined)).toBe(empty)
      expect(unauthorizedMessage(header, undefined, { hosted: true })).toBe(empty)
    }
    expect(unauthorizedMessage("Bearer ", undefined, { hosted: true, mcpOAuth: true })).toBe(
      `${empty}, or remove the Authorization header and sign in through your MCP client (it starts OAuth from the `
        + "WWW-Authenticate header)",
    )
    // Another scheme, or Bearer glued to the token, still gets the scheme message.
    expect(unauthorizedMessage("Basic ", undefined)).toMatch(/Bearer scheme/u)
    expect(unauthorizedMessage("Bearermb_live_x", undefined)).toMatch(/Bearer scheme/u)
  })

  test("/mcp with MCP OAuth on and no header points at the client's OAuth sign-in as well as at keys", () => {
    const message = unauthorizedMessage(undefined, undefined, { hosted: true, mcpOAuth: true })
    expect(message).toBe(
      "the Authorization header is missing; sign in through your MCP client (it starts OAuth from the WWW-Authenticate header), "
        + "or send Authorization: Bearer <API key>",
    )
    // OAuth off (or /v2): only the key.
    expect(unauthorizedMessage(undefined, undefined, { hosted: true, mcpOAuth: false })).toBe(
      "the Authorization header is missing; send Authorization: Bearer <API key>",
    )
    // The X-Api-Key mistake keeps its own message either way.
    expect(unauthorizedMessage(undefined, "mb_live_x", { mcpOAuth: true })).toMatch(/X-Api-Key header is not read/u)
  })

  test("the middleware passes the MCP OAuth flag through to the 401 message", async () => {
    async function messageOf(options: { readonly hosted?: boolean; readonly mcpOAuth?: boolean }): Promise<unknown> {
      const stub = new Hono()
      stub.use("*", developerErrorRemediation(options))
      stub.post("/mcp", (context) => context.json({
        error: { code: "unauthorized", status: 401, message: "invalid or missing access token", request_id: "req", retryable: false },
      }, 401))
      const response = await Promise.resolve(stub.request("/mcp", { method: "POST" }))
      return ((await response.json()) as { error: { message: unknown } }).error.message
    }
    expect(await messageOf({ hosted: true, mcpOAuth: true })).toMatch(/sign in through your MCP client/u)
    expect(await messageOf({ hosted: true, mcpOAuth: false })).toBe("the Authorization header is missing; send Authorization: Bearer <API key>")
    expect(await messageOf({})).toBe("the Authorization header is missing; send Authorization: Bearer <API key>")
  })

  test("/metrics with an API key says it takes the operator secret", () => {
    expect(metricsUnauthorizedMessage("Bearer mb_live_abc")).toBe(
      "/metrics takes the operator secret (MIRABASE_API_KEY in the server's environment), not an API key",
    )
    expect(metricsUnauthorizedMessage("Bearer wrong-secret")).toBe("invalid bearer token")
    expect(metricsUnauthorizedMessage(undefined)).toBe("invalid bearer token")
  })
})
