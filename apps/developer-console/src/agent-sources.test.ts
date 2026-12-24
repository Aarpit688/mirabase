// The rows of the Agents page (pages/agents/sources.ts): one row per agent, one per key no agent holds, and nothing
// called complete that was not read whole.
import assert from "node:assert/strict"
import { test } from "node:test"

import { createAccessApi, type AccessKey, type Principal, type SpaceMember } from "./access-api.ts"
import { createApi, type McpConnection, type Session, type Space } from "./api.ts"
import { readAgents } from "./agents-model.ts"
import { logKeyIds, readAgentSources, rowName, rowOfKey, rowOfRef, rowsOf } from "./pages/agents/sources.ts"

const SPACES = [{ id: "s1", name: "Product" }, { id: "s2", name: "Research" }] as unknown as readonly Space[]
const SESSION = { principal_id: "prn_me", role: "owner" } as Session
const FAR = "2099-01-01T00:00:00Z"
const key = (id: string, principal: string, extra: Partial<AccessKey> = {}): AccessKey => ({
  id, name: id, prefix: "mb_live_ab", capabilities: ["knowledge:read", "knowledge:write"], created_at: "2026-12-05T00:00:00Z", principal_id: principal, created_by: "prn_me", ...extra,
})
const PRINCIPALS: readonly Principal[] = [
  { id: "prn_me", kind: "human", roles: ["tenant_admin"], capabilities: ["knowledge:read", "knowledge:write", "knowledge:manage"], created_at: "2026-12-01T00:00:00Z" },
  { id: "prn_dana", kind: "human", roles: [], capabilities: ["knowledge:read"], created_at: "2026-12-01T00:00:00Z", display_name: "Dana" },
  { id: "prn_bot", kind: "agent", roles: [], capabilities: ["knowledge:read", "knowledge:write"], created_at: "2026-12-02T00:00:00Z", display_name: null },
  { id: "prn_named", kind: "agent", roles: [], capabilities: ["knowledge:read"], created_at: "2026-12-03T00:00:00Z", display_name: "Release notes" },
]
const KEYS: readonly AccessKey[] = [
  key("key_bot", "prn_bot", { name: "Agent · cursor · 2026-12-05", allowed_space_ids: ["s1", "s2"], expires_at: FAR }),
  key("key_bot_old", "prn_bot", { revoked_at: "2026-12-04T00:00:00Z", created_at: "2026-12-03T00:00:00Z" }),
  key("key_named", "prn_named", { allowed_space_ids: ["s1"] }),
  key("key_mine", "prn_me", { name: "ci" }),
  key("key_dana", "prn_dana", { name: "laptop", revoked_at: "2026-12-04T00:00:00Z" }),
  key("key_oauth", "prn_me", { prefix: "mcp_oauth" }),
]
const MEMBERS: Readonly<Record<string, readonly SpaceMember[]>> = {
  s1: [{ principal_id: "prn_bot", role: "editor", write_mode: "proposal", write_root: "/eng" }, { principal_id: "prn_named", role: "viewer", write_mode: "direct" }],
  s2: [{ principal_id: "prn_bot", role: "editor", write_mode: "proposal" }],
}
const whole = <T>(items: readonly T[]) => Promise.resolve({ items, truncated: false })
const source = {
  principals: () => whole(PRINCIPALS), keys: () => whole(KEYS), members: (space: string) => whole(MEMBERS[space] ?? []),
  lastRequest: () => Promise.resolve(undefined), lastAgentRequest: () => Promise.resolve(undefined),
}
const connection = {
  id: "con_1", client: { name: "Claude Code", verified: true }, principal_id: "prn_dana", key_id: "key_con", scopes: ["mcp:read"], read_only: false,
  spaces: ["s1"], status: "active", created_at: "2026-12-06T00:00:00Z",
} as unknown as McpConnection
const read = await readAgents(source, SPACES, { isRefused: () => false })
const rows = rowsOf({ session: SESSION, spaces: SPACES, read, connections: [connection], found: [{ host: "cursor", name: "Cursor", status: "manual" }] })

test("an agent is one row with all its keys; a person's key is a row of its own; a sign-in's key is not listed twice", () => {
  assert.deepEqual(rows.map((row) => [row.group, row.kind, row.open, row.id]).toSorted(), [
    ["agent", "principal", "agent", "prn_bot"], ["agent", "principal", "agent", "prn_named"], ["agent", "signin", "agent", "con_1"],
    ["host", "host", undefined, "cursor"],
    ["key", "key", "key", "key_dana"], ["key", "key", "key", "key_mine"],
  ].toSorted())
  assert.deepEqual([...new Set(rows.map((row) => row.group))], ["agent", "key", "host"], "the order of the groups")
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length)
})

test("a row's access is one phrase with its folder, its name is its own, its person is a person", () => {
  const bot = rowOfRef(rows, { kind: "agent", id: "prn_bot" })!
  assert.deepEqual(bot.access, { level: "review", spaces: [{ id: "s1", name: "Product", writeRoot: "/eng" }, { id: "s2", name: "Research" }] })
  assert.deepEqual([rowName(bot, "en"), bot.expiresAt, bot.personId, bot.person], ["Cursor", FAR, "prn_me", undefined])
  assert.deepEqual(bot.keys.map((item) => item.id), ["key_bot", "key_bot_old"])
  assert.equal(rowOfRef(rows, { kind: "agent", id: "prn_named" })?.name, "Release notes")
  const signIn = rowOfRef(rows, { kind: "agent", id: "con_1" })!
  assert.deepEqual([signIn.person, signIn.access.level, signIn.connectionAccess?.reason], ["Dana", "read", "not_granted"])
  const revoked = rowOfRef(rows, { kind: "key", id: "key_dana" })!
  assert.deepEqual([revoked.status, revoked.access.level, revoked.person], ["revoked", "none", "Dana"])
  assert.equal(rowOfRef(rows, { kind: "key", id: "key_mine" })?.access.spaces, "all", "an administrator's key without a limit")
})

test("a key opens the agent that holds it, and a request finds its row", () => {
  assert.equal(rowOfRef(rows, { kind: "key", id: "key_bot_old" })?.id, "prn_bot")
  assert.equal(rowOfKey(rows, "key_con")?.id, "con_1")
  assert.deepEqual(logKeyIds(rowOfKey(rows, "key_bot")!), ["key_bot", "key_bot_old"])
  assert.equal(rowOfKey(rows, undefined), undefined)
  assert.equal(rowOfRef(rows, { kind: "agent", id: "gone" }), undefined)
})

/** An engine that answers the given routes; anything else is `404`. */
function engine(routes: Readonly<Record<string, unknown>>) {
  const asked: string[] = []
  const api = createApi("https://api.test", (async (input) => {
    const { pathname } = new URL(String(input))
    asked.push(pathname)
    const body = routes[pathname]
    if (typeof body === "number") return Response.json({ error: { code: "refused", message: "refused" } }, { status: body })
    return body === undefined ? Response.json({ error: { code: "not_found", message: pathname } }, { status: 404 }) : Response.json(body)
  }) as typeof fetch)
  return { api, asked }
}
const ALL = {
  "/v2/spaces": { data: SPACES }, "/v2/api-keys": { data: KEYS }, "/v2/principals": { data: PRINCIPALS },
  "/v2/spaces/s1/members": { data: MEMBERS["s1"] }, "/v2/spaces/s2/members": { data: MEMBERS["s2"] },
}

test("a read without sign-ins asks for none, and is complete when every part was read", async () => {
  const { api, asked } = engine(ALL)
  const result = await readAgentSources({ api, session: SESSION }, { signIn: false, found: () => Promise.reject(new Error("no hosts")) })
  assert.equal(asked.some((path) => path.startsWith("/v2/oauth")), false)
  assert.deepEqual([result.complete, result.signIn, result.rows.length], [true, "none", 4])
})

test("what could not be read is said: keys refused, people unread", async () => {
  const refused = await readAgentSources({ api: engine({ ...ALL, "/v2/api-keys": 403 }).api, session: SESSION }, { signIn: false })
  assert.equal(refused.complete, false)
  assert.notEqual(refused.keysError, undefined)
  const unnamed = await readAgentSources({ api: engine({ ...ALL, "/v2/principals": 403 }).api, session: SESSION }, { signIn: false })
  assert.equal(unnamed.complete, false, "whose keys are people's is not known")
})

test("a member sees sign-ins only: the keys are not asked for", async () => {
  const { api, asked } = engine({ ...ALL, "/v2/oauth/settings": { mcp_writes_enabled: true, default_connection_token_limit: null }, "/v2/oauth/connections": { data: [{ ...connection, principal_id: "prn_me" }] } })
  const result = await readAgentSources({ api, session: { ...SESSION, role: "member" } }, { signIn: true })
  assert.equal(asked.includes("/v2/api-keys"), false)
  assert.deepEqual(result.rows.map((row) => row.id), ["con_1"])
  assert.equal(result.complete, true)
})

test("the calls the pages build on: a page of the log, a page of changes, a principal's name", async () => {
  const sent: string[] = []
  const api = createApi("https://api.test", (async (input, init) => {
    const url = new URL(String(input))
    sent.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}${typeof init?.body === "string" ? ` ${init.body}` : ""}`)
    return Response.json({ data: [] })
  }) as typeof fetch)
  await api.requestLogs({ auth: "token" }, undefined, 100)
  await api.requestLogs({ request_id: "req_1" })
  await api.auditEvents({ key_id: "key_1" }, "next")
  await createAccessApi(api).setPrincipalName("prn_bot", "Release notes")
  assert.deepEqual(sent, [
    "GET /v2/request-logs?limit=100&auth=token", "GET /v2/request-logs?limit=50&request_id=req_1",
    "GET /v2/audit/events?limit=100&key_id=key_1&cursor=next", 'PATCH /v2/principals/prn_bot {"display_name":"Release notes"}',
  ])
})
