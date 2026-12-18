import { afterAll, beforeAll, describe, expect, test } from "vitest"

import { PrincipalIdSchema, TenantIdSchema, type AuthContext } from "../access/auth/index.js"
import { KEY_REVEALS_PER_PRINCIPAL_PER_HOUR, KEY_REVEALS_PER_TENANT_PER_HOUR } from "../cloud-api/api-key-reveal.js"
import { revealApiKey } from "../cloud-api/api-key-service.js"
import { cloudHeaders } from "../cloud-api/test-fixture.js"
import { ALL_CAPABILITIES, createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { FILE_ENV } from "./file-test-support.js"

// `POST /v2/api-keys/{id}/reveal`: a key issued with the seal ring configured can be shown again, with the authority of
// rotation, an audit row, and hourly limits. Keys issued without a sealed copy, opted out, revoked or of an MCP
// connection cannot. On this deployment (no console sessions, no OIDC configured) a person reveals with the root key the
// operator was given; `seedKey` writes keys as the bootstrap command does, without `issued_by_key_id`. Keys issued
// through the API, such as agents' keys, cannot reveal.

const SEAL_KEY = Buffer.alloc(32, 7).toString("base64")
const ENV = { ...FILE_ENV, MIRABASE_API_KEY_SEAL_KEYS: `k1:${SEAL_KEY}` }

type Json = Record<string, unknown>
type IssuedKey = { readonly id: string; readonly token: string; readonly revealable?: boolean; readonly reveal_unavailable?: string }

async function ok<T = Json>(response: Response, status = 200): Promise<T> {
  const text = await response.clone().text()
  if (response.status !== status) throw new Error(`expected ${String(status)}, got ${String(response.status)}: ${text}`)
  return await response.json() as T
}

async function failure(response: Response): Promise<{ readonly status: number; readonly code: unknown; readonly action: unknown }> {
  const error = (await response.json() as { error?: Json }).error ?? {}
  return { status: response.status, code: error["code"], action: (error["remediation"] as Json | undefined)?.["action"] }
}

describe("with the seal ring configured", () => {
  let fixture: ApiKeyFixture
  let app: ApiKeyFixture["app"]
  let admin: SeededApiKey

  const send = (method: string, path: string, body?: unknown, token: string = admin.token): Promise<Response> =>
    Promise.resolve(app.request(path, { method, headers: keyHeaders(token), ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
  const issue = async (name: string, extra: Json = {}, token = admin.token): Promise<IssuedKey> =>
    ok<IssuedKey>(await send("POST", "/v2/api-keys", {
      actor_id: "principal-alice", name, grant_capabilities: ["knowledge:read"], ...extra,
    }, token), 201)
  const reveal = (id: string, token = admin.token): Promise<Response> => send("POST", `/v2/api-keys/${id}/reveal`, undefined, token)
  const clearReveals = () => fixture.admin.query("DELETE FROM access_events WHERE action = 'api_key.reveal'")

  beforeAll(async () => {
    fixture = await createApiKeyFixture({ engineEnv: ENV })
    await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
    admin = await fixture.seedKey({ principalId: "principal-alice" })
    app = fixture.appWithEnv(ENV)
  }, 120_000)

  afterAll(async () => { await fixture.close() })

  test("a new key is revealable, and reveal returns the same working token, uncached and audited", async () => {
    const issued = await issue("laptop agent")
    expect(issued).toMatchObject({ revealable: true })
    expect(issued).not.toHaveProperty("reveal_unavailable")
    expect((await ok<IssuedKey>(await send("GET", `/v2/api-keys/${issued.id}`))).revealable).toBe(true)

    const response = await reveal(issued.id)
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    const revealed = await ok<IssuedKey>(response)
    expect(revealed).toMatchObject({ id: issued.id, token: issued.token, revealable: true })
    // The same key works from a second client.
    expect((await ok<{ key: { id: string } }>(await send("GET", "/v2/whoami", undefined, revealed.token))).key.id).toBe(issued.id)

    const audit = await fixture.admin.query<{ readonly principal_id: string; readonly key_id: string; readonly outcome: string }>(
      "SELECT principal_id, key_id, outcome FROM access_events WHERE action = 'api_key.reveal' AND resource_id = $1", [issued.id],
    )
    expect(audit.rows).toEqual([{ principal_id: "principal-alice", key_id: admin.id, outcome: "allowed" }])
    // The sealed copy is never part of a view.
    expect(JSON.stringify(await ok(await send("GET", "/v2/api-keys")))).not.toContain("token_sealed")
    await clearReveals()
  })

  test("the sealed copy is bound to its row: moved to another key, it does not open", async () => {
    const first = await issue("first")
    const second = await issue("second")
    await fixture.admin.query(
      "UPDATE api_keys SET token_sealed = (SELECT token_sealed FROM api_keys WHERE id = $1) WHERE id = $2", [first.id, second.id],
    )
    expect(await failure(await reveal(second.id))).toMatchObject({ status: 409, code: "key_not_revealable", action: "rotate_key" })
    await clearReveals()
  })

  test("revealable: false is recorded, refused with 409, and kept by rotation", async () => {
    const issued = await issue("no reveal", { revealable: false })
    expect(issued).toMatchObject({ revealable: false, reveal_unavailable: "opted_out" })
    const stored = await fixture.admin.query("SELECT token_sealed, reveal_opt_out FROM api_keys WHERE id = $1", [issued.id])
    expect(stored.rows).toEqual([{ token_sealed: null, reveal_opt_out: true }])
    expect(await failure(await reveal(issued.id))).toMatchObject({ status: 409, code: "key_not_revealable" })
    const rotated = await ok<IssuedKey>(await send("POST", `/v2/api-keys/${issued.id}/rotate`))
    expect(rotated).toMatchObject({ revealable: false, reveal_unavailable: "opted_out" })
  })

  test("a key issued without a sealed copy says so, and rotating it gives a key that can be shown again", async () => {
    const old = await fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read"] })
    expect(await ok<IssuedKey>(await send("GET", `/v2/api-keys/${old.id}`))).toMatchObject({ revealable: false, reveal_unavailable: "not_sealed" })
    expect(await failure(await reveal(old.id))).toMatchObject({ status: 409, code: "key_not_revealable" })
    const rotated = await ok<IssuedKey>(await send("POST", `/v2/api-keys/${old.id}/rotate`))
    expect(rotated.revealable).toBe(true)
    expect((await ok<IssuedKey>(await reveal(rotated.id))).token).toBe(rotated.token)
    await clearReveals()
  })

  test("revoking a key deletes its sealed copy, and a revoked key is not shown", async () => {
    const issued = await issue("to revoke")
    await ok(await send("DELETE", `/v2/api-keys/${issued.id}`))
    const stored = await fixture.admin.query("SELECT token_sealed, token_seal_kid FROM api_keys WHERE id = $1", [issued.id])
    expect(stored.rows).toEqual([{ token_sealed: null, token_seal_kid: null }])
    expect(await ok<IssuedKey>(await send("GET", `/v2/api-keys/${issued.id}`))).toMatchObject({ revealable: false, reveal_unavailable: "not_live" })
    expect(await failure(await reveal(issued.id))).toMatchObject({ status: 409, code: "api_key_not_live" })
  })

  test("an expired key is not shown, although its sealed copy is still stored", async () => {
    const issued = await issue("expiring", { expires_at: "2099-01-01T00:00:00Z" })
    await fixture.admin.query("UPDATE api_keys SET expires_at = now() - interval '1 minute' WHERE id = $1", [issued.id])
    expect(await ok<IssuedKey>(await send("GET", `/v2/api-keys/${issued.id}`))).toMatchObject({ revealable: false, reveal_unavailable: "not_live" })
    expect(await failure(await reveal(issued.id))).toMatchObject({ status: 409, code: "api_key_not_live" })
  })

  test("rotation revokes the old key's sealed copy and seals the new one", async () => {
    const issued = await issue("rotating")
    const rotated = await ok<IssuedKey>(await send("POST", `/v2/api-keys/${issued.id}/rotate`))
    const stored = await fixture.admin.query<{ readonly id: string; readonly sealed: boolean }>(
      "SELECT id, token_sealed IS NOT NULL AS sealed FROM api_keys WHERE id = ANY($1::text[]) ORDER BY id = $2", [[issued.id, rotated.id], issued.id],
    )
    expect(stored.rows).toEqual([{ id: rotated.id, sealed: true }, { id: issued.id, sealed: false }])
  })

  test("only those who could rotate the key can show it", async () => {
    const target = await issue("target")
    // A member without tenant_admin.
    const carol = await fixture.seedKey({ principalId: "principal-carol" })
    expect(await failure(await reveal(target.id, carol.token))).toMatchObject({ status: 403, code: "forbidden" })
    // A key restricted to Spaces.
    const bound = await fixture.seedKey({ principalId: "principal-alice", allowedSpaceIds: ["col-default-alice"] })
    expect((await failure(await reveal(target.id, bound.token))).status).toBe(403)
    // A key narrower than the key it would show (fewer capabilities, the same principal): the token would widen it.
    const wide = await issue("wide", { grant_capabilities: ["knowledge:read", "knowledge:write"] })
    const narrow = await fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read"] })
    expect(await failure(await reveal(wide.id, narrow.token))).toMatchObject({ status: 403, code: "forbidden" })
    // Another tenant's key does not exist for this caller.
    const other = await fixture.seedKey({ principalId: "principal-bob", tenant: "tenant-beta" })
    expect((await failure(await reveal(other.id))).status).toBe(404)
    const denied = await fixture.admin.query<{ readonly outcome: string }>(
      "SELECT outcome FROM access_events WHERE action = 'api_key.reveal' AND outcome = 'denied'",
    )
    expect(denied.rows.length).toBeGreaterThanOrEqual(3)
    await clearReveals()
  })

  test("a key issued through the API cannot show keys, even one with every capability of an Owner", async () => {
    // What the console issues when it connects an agent: the person's own key, all capabilities, no Space restriction.
    const agent = await issue("agent on a laptop", { grant_capabilities: [...ALL_CAPABILITIES] })
    const sibling = await issue("agent on a workstation")
    const refused = await failure(await reveal(sibling.id, agent.token))
    expect(refused).toMatchObject({ status: 403, code: "forbidden" })
    // Not even itself: it has its own token already, and a yes here would tell an agent which keys it could read.
    expect((await failure(await reveal(agent.id, agent.token))).status).toBe(403)
    const audit = await fixture.admin.query<{ readonly key_id: string; readonly outcome: string }>(
      "SELECT key_id, outcome FROM access_events WHERE action = 'api_key.reveal' AND resource_id = $1", [sibling.id],
    )
    expect(audit.rows).toEqual([{ key_id: agent.id, outcome: "denied" }])
    // The root key still can.
    expect((await ok<IssuedKey>(await reveal(sibling.id))).token).toBe(sibling.token)
    await clearReveals()
  })

  test("a person signed in with OIDC can show a key, without a key of their own", async () => {
    const issued = await issue("for the OIDC caller")
    const response = await app.request(`/v2/api-keys/${issued.id}/reveal`, { method: "POST", headers: cloudHeaders("alice") })
    expect((await ok<IssuedKey>(response)).token).toBe(issued.token)
    await clearReveals()
  })

  test("an MCP connection or a delegated token cannot show keys", async () => {
    const issued = await issue("asked for by an MCP client")
    const base: AuthContext = {
      principal_id: PrincipalIdSchema.parse("principal-alice"),
      tenant_id: TenantIdSchema.parse("tenant-acme"),
      roles: ["tenant_admin"],
      entitlements: [],
      capabilities: [...ALL_CAPABILITIES],
    }
    const oauth: AuthContext = {
      ...base,
      api_key: { key_id: admin.id, oauth: { grant_id: "grant-1", resource: "http://localhost/mcp", scopes: ["mcp:read"], toolset: "lean" } },
    }
    await expect(revealApiKey(fixture.engine, oauth, issued.id)).rejects.toMatchObject({ code: "forbidden", status: 403 })
    const delegated = { ...base, delegation: {} } as unknown as AuthContext
    await expect(revealApiKey(fixture.engine, delegated, issued.id)).rejects.toMatchObject({ code: "forbidden", status: 403 })
    const allowed = await fixture.admin.query("SELECT 1 FROM access_events WHERE action = 'api_key.reveal' AND outcome = 'allowed'")
    expect(allowed.rows).toEqual([])
  })

  test("the key of an MCP connection has no token to show", async () => {
    const managed = await fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read"] })
    await fixture.admin.query("UPDATE api_keys SET prefix = 'mcp_oauth' WHERE id = $1", [managed.id])
    expect(await failure(await reveal(managed.id))).toMatchObject({ status: 409, code: "managed_key" })
    expect(await ok<IssuedKey>(await send("GET", `/v2/api-keys/${managed.id}`))).toMatchObject({ revealable: false, reveal_unavailable: "managed" })
  })

  test("a key without a usable copy is refused with 409 before the hourly limit is counted", async () => {
    await clearReveals()
    const old = await fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read"] })
    await fixture.admin.query(
      `INSERT INTO access_events (id, tenant, principal_id, action, resource_kind, resource_id, outcome)
       SELECT 'acc_full_' || n, 'tenant-acme', 'principal-alice', 'api_key.reveal', 'api_key', $1, 'allowed'
         FROM generate_series(1, $2::int) AS n`,
      [old.id, KEY_REVEALS_PER_PRINCIPAL_PER_HOUR],
    )
    expect(await failure(await reveal(old.id))).toMatchObject({ status: 409, code: "key_not_revealable", action: "rotate_key" })
    await clearReveals()
  })

  test("two reveals at once with one left: one is shown, the other is 429", async () => {
    await clearReveals()
    const issued = await issue("raced")
    await fixture.admin.query(
      `INSERT INTO access_events (id, tenant, principal_id, action, resource_kind, resource_id, outcome)
       SELECT 'acc_race_' || n, 'tenant-acme', 'principal-alice', 'api_key.reveal', 'api_key', $1, 'allowed'
         FROM generate_series(1, $2::int) AS n`,
      [issued.id, KEY_REVEALS_PER_PRINCIPAL_PER_HOUR - 1],
    )
    const statuses = (await Promise.all([reveal(issued.id), reveal(issued.id)])).map((response) => response.status)
    expect(statuses.sort()).toEqual([200, 429])
    await clearReveals()
  })

  test("the retention sweep deletes the sealed copies of expired keys only", async () => {
    const { sweepExpiredSealedTokens } = await import("../lifecycle/sealed-token-retention.js")
    const expiring = await issue("expired copy", { expires_at: "2099-01-01T00:00:00Z" })
    const live = await issue("live copy")
    await fixture.admin.query("UPDATE api_keys SET expires_at = now() - interval '1 minute' WHERE id = $1", [expiring.id])
    expect(await sweepExpiredSealedTokens(fixture.engine)).toBeGreaterThanOrEqual(1)
    const stored = await fixture.admin.query<{ readonly id: string; readonly sealed: boolean }>(
      "SELECT id, token_sealed IS NOT NULL AND token_seal_kid IS NOT NULL AS sealed FROM api_keys WHERE id = ANY($1::text[]) ORDER BY id = $2",
      [[expiring.id, live.id], expiring.id],
    )
    expect(stored.rows).toEqual([{ id: live.id, sealed: true }, { id: expiring.id, sealed: false }])
  })

  test("a principal shows keys at most 10 times an hour, then 429 with Retry-After", async () => {
    await clearReveals()
    const issued = await issue("limited")
    for (let index = 0; index < KEY_REVEALS_PER_PRINCIPAL_PER_HOUR; index += 1) await ok(await reveal(issued.id))
    const refused = await reveal(issued.id)
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(3_000)
    expect(await failure(refused)).toMatchObject({ status: 429, code: "key_reveal_limit_reached", action: "wait_and_retry" })
    await clearReveals()
  })

  test("an account shows keys at most 30 times an hour, whoever asks", async () => {
    await clearReveals()
    const issued = await issue("account limited")
    await fixture.admin.query(
      `INSERT INTO access_events (id, tenant, principal_id, action, resource_kind, resource_id, outcome)
       SELECT 'acc_reveal_' || n, 'tenant-acme', 'principal-other-' || n, 'api_key.reveal', 'api_key', $1, 'allowed'
         FROM generate_series(1, $2::int) AS n`,
      [issued.id, KEY_REVEALS_PER_TENANT_PER_HOUR],
    )
    expect(await failure(await reveal(issued.id))).toMatchObject({ status: 429, code: "key_reveal_limit_reached" })
    // Reveals older than an hour no longer count.
    await fixture.admin.query("UPDATE access_events SET created_at = now() - interval '61 minutes' WHERE action = 'api_key.reveal'")
    await ok(await reveal(issued.id))
    await clearReveals()
  })
})

describe("without the seal ring", () => {
  let fixture: ApiKeyFixture
  let app: ApiKeyFixture["app"]
  let admin: SeededApiKey

  const send = (method: string, path: string, body?: unknown): Promise<Response> =>
    Promise.resolve(app.request(path, { method, headers: keyHeaders(admin.token), ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))

  beforeAll(async () => {
    fixture = await createApiKeyFixture({ engineEnv: FILE_ENV })
    await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
    admin = await fixture.seedKey({ principalId: "principal-alice" })
    app = fixture.appWithEnv(FILE_ENV)
  }, 120_000)

  afterAll(async () => { await fixture.close() })

  test("keys are issued as before, say not_configured, and reveal is 503", async () => {
    const issued = await ok<IssuedKey>(await send("POST", "/v2/api-keys", {
      actor_id: "principal-alice", name: "plain", grant_capabilities: ["knowledge:read"],
    }), 201)
    expect(issued).toMatchObject({ revealable: false, reveal_unavailable: "not_configured" })
    const stored = await fixture.admin.query("SELECT token_sealed, token_seal_kid, reveal_opt_out FROM api_keys WHERE id = $1", [issued.id])
    expect(stored.rows).toEqual([{ token_sealed: null, token_seal_kid: null, reveal_opt_out: null }])
    expect(await failure(await send("POST", `/v2/api-keys/${issued.id}/reveal`))).toMatchObject({
      status: 503, code: "key_reveal_unavailable", action: "feature_not_enabled",
    })
    expect(await failure(await send("POST", "/v2/api-keys", {
      actor_id: "principal-alice", name: "wants reveal", grant_capabilities: ["knowledge:read"], revealable: true,
    }))).toMatchObject({ status: 503, code: "key_reveal_unavailable" })
  })
})
