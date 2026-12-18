import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"

import type { Queryable } from "@mirabase/database"

import { PrincipalIdSchema, TenantIdSchema, type AuthContext } from "../access/auth/index.js"
import { recentSignInRequired } from "../cloud-api/api-key-reveal.js"
import { revealApiKey } from "../cloud-api/api-key-service.js"
import { cloudHeaders } from "../cloud-api/test-fixture.js"
import { assertHostedKeyRevealReady, type KeyRevealRequester } from "../hosted-seam/ports.js"
import { ALL_CAPABILITIES, createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { FILE_ENV } from "./file-test-support.js"

// Showing a key again in a build with console sign-in (the hosted build): requests made with an API key are refused
// whatever the key, the recent sign-in check sees who asks and can refuse, and without a check nothing is shown. The
// hosted ports are not installed here; only the seam that reveal reads (`keyRevealSeam`) is replaced.

const seam = vi.hoisted(() => ({
  hosted: false,
  check: undefined as undefined | { assertRecentSignIn: (q: Queryable, requester: KeyRevealRequester) => Promise<void> },
}))

vi.mock("../hosted-seam/ports.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../hosted-seam/ports.js")>()
  return {
    ...actual,
    keyRevealSeam: () => ({ hosted: seam.hosted, check: seam.check }),
    assertRecentSignInForKeyReveal: async (q: Queryable, requester: KeyRevealRequester) => {
      await seam.check?.assertRecentSignIn(q, requester)
    },
  }
})

const SEAL_KEY = Buffer.alloc(32, 9).toString("base64")
const ENV = { ...FILE_ENV, MIRABASE_API_KEY_SEAL_KEYS: `k1:${SEAL_KEY}` }

type Json = Record<string, unknown>
type IssuedKey = { readonly id: string; readonly token: string }

async function failure(response: Response): Promise<{ readonly status: number; readonly code: unknown }> {
  const error = (await response.json() as { error?: Json }).error ?? {}
  return { status: response.status, code: error["code"] }
}

describe("in a build with console sign-in", () => {
  let fixture: ApiKeyFixture
  let app: ApiKeyFixture["app"]
  let root: SeededApiKey
  const seen: KeyRevealRequester[] = []

  const issue = async (name: string): Promise<IssuedKey> => {
    const response = await app.request("/v2/api-keys", {
      method: "POST",
      headers: keyHeaders(root.token),
      body: JSON.stringify({ actor_id: "principal-alice", name, grant_capabilities: ["knowledge:read"] }),
    })
    expect(response.status).toBe(201)
    return await response.json() as IssuedKey
  }
  const allowedReveals = async (): Promise<number> => (await fixture.admin.query(
    "SELECT 1 FROM access_events WHERE action = 'api_key.reveal' AND outcome = 'allowed'",
  )).rows.length

  beforeAll(async () => {
    fixture = await createApiKeyFixture({ engineEnv: ENV })
    await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
    root = await fixture.seedKey({ principalId: "principal-alice" })
    app = fixture.appWithEnv(ENV)
  }, 120_000)

  afterAll(async () => { await fixture.close() })

  beforeEach(async () => {
    seen.length = 0
    seam.hosted = true
    seam.check = { assertRecentSignIn: async (_q, requester) => { seen.push(requester) } }
    await fixture.admin.query("DELETE FROM access_events WHERE action = 'api_key.reveal'")
  })

  test("a request made with an API key is refused, even with the root key, before the check runs", async () => {
    const issued = await issue("laptop")
    const response = await app.request(`/v2/api-keys/${issued.id}/reveal`, { method: "POST", headers: keyHeaders(root.token) })
    expect(await failure(response)).toEqual({ status: 403, code: "forbidden" })
    expect(seen).toEqual([])
    expect(await allowedReveals()).toBe(0)
  })

  test("a person signed in reaches the check, which sees who asks, and gets the token", async () => {
    const issued = await issue("workstation")
    const response = await app.request(`/v2/api-keys/${issued.id}/reveal`, { method: "POST", headers: cloudHeaders("alice") })
    expect(response.status).toBe(200)
    expect((await response.json() as IssuedKey).token).toBe(issued.token)
    expect(seen).toEqual([{ tenantId: "tenant-acme", principalId: "principal-alice", keyId: undefined, consoleSessionId: undefined }])
    expect(await allowedReveals()).toBe(1)
  })

  test("the console session the request came in on is passed to the check", async () => {
    const issued = await issue("from the console")
    const person: AuthContext = {
      principal_id: PrincipalIdSchema.parse("principal-alice"),
      tenant_id: TenantIdSchema.parse("tenant-acme"),
      roles: ["tenant_admin"],
      entitlements: [],
      capabilities: [...ALL_CAPABILITIES],
    }
    expect((await revealApiKey(fixture.engine, person, issued.id, { consoleSessionId: "sess-1" })).token).toBe(issued.token)
    expect(seen).toEqual([{ tenantId: "tenant-acme", principalId: "principal-alice", keyId: undefined, consoleSessionId: "sess-1" }])
  })

  test("a check that refuses: 403, nothing decrypted, nothing counted", async () => {
    const issued = await issue("stale session")
    seam.check = { assertRecentSignIn: async () => { throw recentSignInRequired() } }
    const response = await app.request(`/v2/api-keys/${issued.id}/reveal`, { method: "POST", headers: cloudHeaders("alice") })
    expect(await failure(response)).toEqual({ status: 403, code: "recent_sign_in_required" })
    expect(await allowedReveals()).toBe(0)
    const denied = await fixture.admin.query<{ readonly outcome: string }>(
      "SELECT outcome FROM access_events WHERE action = 'api_key.reveal' AND resource_id = $1", [issued.id],
    )
    expect(denied.rows.map((row) => row.outcome)).toEqual(["denied"])
  })

  test("without a check nothing is shown: 503, and the server would not have started", async () => {
    const issued = await issue("no check")
    seam.check = undefined
    const response = await app.request(`/v2/api-keys/${issued.id}/reveal`, { method: "POST", headers: cloudHeaders("alice") })
    expect(await failure(response)).toEqual({ status: 503, code: "key_reveal_unavailable" })
    expect(() => assertHostedKeyRevealReady("server", true, { hosted: true, check: undefined })).toThrow(/keyReveal/u)
    expect(() => assertHostedKeyRevealReady("server", false, { hosted: true, check: undefined })).not.toThrow()
    expect(() => assertHostedKeyRevealReady("server", true, { hosted: false, check: undefined })).not.toThrow()
  })
})
