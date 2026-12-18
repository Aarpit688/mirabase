import assert from "node:assert/strict"
import { test } from "node:test"

import { isAgentKeyName } from "./agents-model.ts"
import { ApiError, type NewKey } from "./api.ts"
import {
  agentAddress, AgentKeysUnavailable, filterSpaces, issueAgentKey, keyNames, methodsFor, ROLE_CAPABILITIES, suggestKeyName, type AgentKeyRequest,
} from "./connect-agent.ts"
import { connectClient } from "./connect-clients.ts"

const SPACE = { is_default: false, access_role: "owner", created_at: "2026-12-01T00:00:00Z" }

test("OAuth where the engine signs in and the client can; a key where the client sends one and the session may issue it", () => {
  const cloud = { mode: "cloud" as const, signIn: true, allowKey: true }
  assert.deepEqual(methodsFor(connectClient("cursor"), cloud), { oauth: true, key: true, preferred: "oauth" })
  assert.deepEqual(methodsFor(connectClient("chatgpt"), cloud), { oauth: true, key: false, preferred: "oauth" })
  assert.deepEqual(methodsFor(connectClient("cursor"), { ...cloud, signIn: false }), { oauth: false, key: true, preferred: "key" })
  assert.deepEqual(methodsFor(connectClient("cursor"), { ...cloud, allowKey: false }), { oauth: true, key: false, preferred: "oauth" })
  const selfHosted = { mode: "self-hosted" as const, signIn: false, allowKey: true }
  assert.deepEqual(methodsFor(connectClient("codex"), selfHosted), { oauth: false, key: true, preferred: "key" })
  assert.deepEqual(methodsFor(connectClient("chatgpt"), selfHosted), { oauth: false, key: false, preferred: undefined })
})

test("a key for Claude's web connector goes to the lean address; everything else to /mcp", () => {
  assert.equal(agentAddress("https://api.mirabase.io", connectClient("claude"), "key"), "https://api.mirabase.io/mcp/lean")
  assert.equal(agentAddress("https://api.mirabase.io", connectClient("claude"), "oauth"), "https://api.mirabase.io/mcp")
  assert.equal(agentAddress("https://api.mirabase.io/", connectClient("cursor"), "key"), "https://api.mirabase.io/mcp")
})

test("a suggested name is the agent mark, the client and the day, numbered when the name is in use", () => {
  const now = new Date("2026-12-18T09:00:00Z")
  assert.equal(suggestKeyName("cursor", now), "Agent · cursor · 2026-12-18")
  assert.ok(isAgentKeyName(suggestKeyName("cursor", now)), "Connected agents recognises the key by its name")
  assert.equal(suggestKeyName("cursor", now, ["Agent · cursor · 2026-12-18"]), "Agent · cursor · 2026-12-18 (2)")
  assert.equal(suggestKeyName("cursor", now, ["Agent · cursor · 2026-12-18", "Agent · cursor · 2026-12-18 (2)"]), "Agent · cursor · 2026-12-18 (3)")
})

test("the Space search matches name or id, case ignored", () => {
  const spaces = [{ ...SPACE, id: "col_a", name: "Product" }, { ...SPACE, id: "col_b", name: "Research" }]
  assert.deepEqual(filterSpaces(spaces, "").map((space) => space.id), ["col_a", "col_b"])
  assert.deepEqual(filterSpaces(spaces, " prod ").map((space) => space.id), ["col_a"])
  assert.deepEqual(filterSpaces(spaces, "COL_B").map((space) => space.id), ["col_b"])
})

test("a person's key for an agent: the writing roles can propose memories, so the MCP server offers remember", () => {
  assert.deepEqual(ROLE_CAPABILITIES.viewer, ["knowledge:read"])
  assert.deepEqual(ROLE_CAPABILITIES.editor, ["knowledge:read", "knowledge:write", "memory:candidate"])
  assert.deepEqual(ROLE_CAPABILITIES.editor_review, ["knowledge:read", "knowledge:write", "memory:candidate"])
  assert.deepEqual(ROLE_CAPABILITIES.editor_confirm, ["knowledge:read", "knowledge:write", "memory:candidate", "memory:confirm"])
})

const REQUEST: AgentKeyRequest = { name: "cursor-2026-12-18", space_ids: ["col_a"], role: "editor" }

test("the agent-keys route first: its key is the agent's own", async () => {
  const sent: unknown[] = []
  const issued = await issueAgentKey({
    createAgentKey: async (input) => { sent.push(input); return { agent_id: "prn_a", key_id: "key_a", token: "mb_live_a", capabilities: ["knowledge:read"] } },
    createKey: async () => { throw new Error("not called") },
  }, { principalId: "prn_me", request: REQUEST })
  assert.deepEqual(sent, [REQUEST])
  assert.deepEqual(issued, { name: REQUEST.name, token: "mb_live_a", keyId: "key_a", personal: false })
})

test("without the route (404): a key of the person, limited to the listed Spaces and the role's capabilities", async () => {
  const keys: NewKey[] = []
  const api = {
    createAgentKey: async () => { throw new ApiError(404, "not_found", "not found") },
    createKey: async (input: NewKey) => { keys.push(input); return { id: "key_p", name: input.name, prefix: "mb", capabilities: input.grant_capabilities, created_at: "", token: "mb_live_p" } },
  }
  const now = new Date("2026-12-18T00:00:00Z")
  const issued = await issueAgentKey(api, { principalId: "prn_me", request: REQUEST, expiresInDays: 90, now })
  // A person's key is an agent's only by its name, so the name carries the agent mark.
  assert.deepEqual(issued, { name: "Agent · cursor-2026-12-18", token: "mb_live_p", keyId: "key_p", personal: true })
  assert.deepEqual(keys[0], {
    actor_id: "prn_me", name: "Agent · cursor-2026-12-18", grant_capabilities: ["knowledge:read", "knowledge:write", "memory:candidate"], allowed_space_ids: ["col_a"],
    expires_at: "2027-03-18T00:00:00.000Z",
  })
  // "All Spaces" sends every Space that exists now, and the key is limited to them like the agent-keys route's.
  await issueAgentKey(api, { principalId: "prn_me", request: { ...REQUEST, space_ids: ["col_a", "col_b"] } })
  assert.deepEqual(keys[1]?.allowed_space_ids, ["col_a", "col_b"])
  assert.equal(keys[1]?.expires_at, undefined)
  assert.equal(keys[1]?.name, "Agent · cursor-2026-12-18")
  // A name that carries the mark already is kept as it is.
  await issueAgentKey(api, { principalId: "prn_me", request: { ...REQUEST, name: "Agent · cursor · 2026-12-18" } })
  assert.equal(keys[2]?.name, "Agent · cursor · 2026-12-18")
  await assert.rejects(issueAgentKey(api, { principalId: "prn_me", request: { ...REQUEST, role: "editor_review" } }), AgentKeysUnavailable)
  assert.equal(keys.length, 3, "nothing is made for a choice a person's key cannot keep")
})

test("a session the route does not take (403 api_key_required) gets the person's key too", async () => {
  const issued = await issueAgentKey({
    createAgentKey: async () => { throw new ApiError(403, "api_key_required", "key only") },
    createKey: async (input: NewKey) => ({ id: "key_p", name: input.name, prefix: "mb", capabilities: input.grant_capabilities, created_at: "", token: "mb_live_p" }),
  }, { principalId: "prn_me", request: REQUEST })
  assert.equal(issued.personal, true)
})

test("a 404 that names a field is the route's answer, not a missing route: no key of the person is made", async () => {
  let made = 0
  await assert.rejects(issueAgentKey({
    createAgentKey: async () => { throw new ApiError(404, "not_found", "space not found", "space_ids") },
    createKey: async () => { made += 1; throw new Error("not called") },
  }, { principalId: "prn_me", request: REQUEST }), /space not found/u)
  assert.equal(made, 0)
})

test("any other refusal of the route is the answer: no key of the person is made", async () => {
  let made = 0
  await assert.rejects(issueAgentKey({
    createAgentKey: async () => { throw new ApiError(403, "forbidden", "no") },
    createKey: async () => { made += 1; throw new Error("not called") },
  }, { principalId: "prn_me", request: REQUEST }), /no/u)
  assert.equal(made, 0)
})

test("the names of the keys that exist: every page up to five, and none when the list is refused", async () => {
  const pages: Record<string, { data: { name: string }[]; next_cursor?: string }> = {
    first: { data: [{ name: "cursor-2026-12-18" }], next_cursor: "c2" },
    c2: { data: [{ name: "codex-2026-12-18" }] },
  }
  const seen: (string | undefined)[] = []
  const api = { listKeys: async (cursor?: string) => { seen.push(cursor); return pages[cursor ?? "first"] as never } }
  assert.deepEqual(await keyNames(api), ["cursor-2026-12-18", "codex-2026-12-18"])
  assert.deepEqual(seen, [undefined, "c2"])
  let calls = 0
  const endless = { listKeys: async () => { calls += 1; return { data: [{ name: `k${calls}` }], next_cursor: "more" } as never } }
  assert.equal((await keyNames(endless)).length, 5)
  assert.equal(calls, 5)
  assert.deepEqual(await keyNames({ listKeys: async () => { throw new ApiError(403, "forbidden", "no") } }), [])
})
