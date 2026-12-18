import assert from "node:assert/strict"
import { test } from "node:test"

import type { Principal } from "./access-api.ts"
import type { ApiKey, TeamMember } from "./api.ts"
import { buildDirectory, isLive, keyActions } from "./key-owners.ts"
import { scopeText } from "./metadata-scope.ts"

// Whose a key is and what an Admin may do with it, by the engine's ownership rule; and the names the console shows
// for members of a Space.

const key = (id: string, principal: string | undefined, extra: Partial<ApiKey> = {}): ApiKey => ({
  id, name: id, prefix: id, capabilities: ["knowledge:read"], created_at: "2026-12-01T00:00:00Z",
  ...(principal === undefined ? {} : { principal_id: principal }), ...extra,
})
const principal = (id: string, kind: Principal["kind"]): Principal => ({ id, kind, roles: [], capabilities: [], created_at: "2026-12-01T00:00:00Z" })
const member = (id: string, role: TeamMember["role"], email?: string): TeamMember => ({ principal_id: id, label: id, role, ...(email === undefined ? {} : { email }) })

test("directory: team members by email, other key holders as agents named by their newest live key", () => {
  const directory = buildDirectory({
    self: "prn_me",
    members: [member("prn_me", "admin", "me@example.com"), member("prn_lin", "member", "lin@example.com")],
    keys: [
      key("old", "prn_bot", { name: "Bot v1", created_at: "2026-01-01T00:00:00Z" }),
      key("new", "prn_bot", { name: "Bot v2", created_at: "2026-06-01T00:00:00Z" }),
      key("gone", "prn_bot", { name: "Bot v3", created_at: "2026-07-01T00:00:00Z", revoked_at: "2026-07-02T00:00:00Z" }),
    ],
  })
  assert.deepEqual(directory.get("prn_me"), { id: "prn_me", kind: "person", name: "me@example.com", role: "admin", self: true })
  assert.equal(directory.get("prn_lin")?.name, "lin@example.com")
  assert.deepEqual(directory.get("prn_bot"), { id: "prn_bot", kind: "agent", name: "Bot v2", self: false })
  // The caller first, then people, then agents.
  assert.deepEqual(directory.all.map((owner) => owner.id), ["prn_me", "prn_lin", "prn_bot"])
})

test("directory: self-hosted principals say their kind; with neither list a key holder is unknown", () => {
  const local = buildDirectory({
    self: "prn_root", principals: [principal("prn_root", "human"), principal("prn_agent", "agent")],
    keys: [key("a", "prn_agent", { name: "Coding agent" })],
  })
  assert.equal(local.get("prn_agent")?.kind, "agent")
  assert.equal(local.get("prn_agent")?.name, "Coding agent")
  assert.equal(local.get("prn_root")?.self, true)
  const blind = buildDirectory({ self: "prn_me", keys: [key("a", "prn_x")] })
  assert.equal(blind.get("prn_x")?.kind, "unknown")
  // An empty principal (no session yet) adds no "You" row.
  assert.deepEqual(buildDirectory({ self: "" }).all, [])
})

test("key actions: the Owner may do everything; an Admin by ownership", () => {
  const directory = buildDirectory({
    self: "prn_admin",
    members: [member("prn_owner", "owner"), member("prn_admin", "admin"), member("prn_admin2", "admin"), member("prn_member", "member")],
  })
  const owner = { principal_id: "prn_owner", role: "owner" as const }
  const admin = { principal_id: "prn_admin", role: "admin" as const }
  assert.deepEqual(keyActions(key("k", "prn_admin2"), owner, directory), { reissue: true, revoke: true })
  assert.deepEqual(keyActions(key("k", "prn_admin"), admin, directory), { reissue: true, revoke: true })
  assert.deepEqual(keyActions(key("k", "prn_owner"), admin, directory), { reissue: false, revoke: false })
  assert.deepEqual(keyActions(key("k", "prn_admin2"), admin, directory), { reissue: false, revoke: false })
  assert.deepEqual(keyActions(key("k", "prn_member"), admin, directory), { reissue: false, revoke: true })
  // Agents: only those the Admin created; where the console cannot tell, the engine decides.
  assert.deepEqual(keyActions(key("k", "prn_bot", { created_by: "prn_admin" }), admin, directory), { reissue: true, revoke: true })
  assert.deepEqual(keyActions(key("k", "prn_bot", { created_by: "prn_owner" }), admin, directory), { reissue: false, revoke: false })
  assert.deepEqual(keyActions(key("k", "prn_bot"), admin, directory), { reissue: true, revoke: true })
  assert.deepEqual(keyActions(key("k", undefined), admin, directory), { reissue: true, revoke: true })
})

test("a key is live until it is revoked or expires", () => {
  const now = Date.parse("2026-12-10T00:00:00Z")
  assert.equal(isLive(key("k", "p"), now), true)
  assert.equal(isLive(key("k", "p", { expires_at: "2026-12-09T00:00:00Z" }), now), false)
  assert.equal(isLive(key("k", "p", { revoked_at: "2026-12-01T00:00:00Z" }), now), false)
})

test("scope text: one line, keys separated by semicolons", () => {
  assert.equal(scopeText({ customer: ["acme", "shared"], tier: "gold" }), "customer = acme, shared; tier = gold")
})
