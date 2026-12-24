// What the Agents page works out before it draws (pages/agents/agents-view.ts) and its texts.
import assert from "node:assert/strict"
import { test } from "node:test"

import type { AccessKey } from "./access-api.ts"
import type { Session, TeamMember } from "./api.ts"
import { stringsOf } from "./i18n.ts"
import { stringsProblems } from "./x/strings-check.ts"
import type { RequestLog } from "./observe/types.ts"
import { readAgentFilters } from "./pages/agents/address.ts"
import { accessText, daysLeft, expiresSoon, filterRows, isWrite, mergeLogs, operationText, withRights } from "./pages/agents/agents-view.ts"
import type { AccessPhrase, AgentSource } from "./pages/agents/contract.ts"
import { AGENTS_STRINGS } from "./pages/agents/strings.ts"

const text = stringsOf(AGENTS_STRINGS)
const NOW = Date.parse("2026-12-23T12:00:00Z")
const key = (id: string, change: Partial<AccessKey> = {}): AccessKey => ({
  id, name: id, prefix: `mb_${id}`, capabilities: ["knowledge:read"], created_at: "2026-12-05T00:00:00Z", principal_id: "prn_me", created_by: "prn_me", ...change,
})
const row = (id: string, change: Partial<AgentSource> = {}): AgentSource => ({
  id, open: "key", kind: "key", group: "key", name: id, access: { level: "read", spaces: "all" }, status: "active", keys: [], ...change,
})

test("every text is there in three languages, with the same values", () => {
  assert.deepEqual(stringsProblems(AGENTS_STRINGS), [])
})

test("an access is one phrase: the Space by name, several by number, a narrower write folder said", () => {
  const say = (access: AccessPhrase, language: "en" | "zh" | "es" = "en") => accessText(access, text(language))
  const docs = { id: "s1", name: "Docs" }
  assert.equal(say({ level: "read", spaces: [docs] }), "Reads Docs")
  assert.equal(say({ level: "write", spaces: [docs, { id: "s2", name: "Wiki" }] }), "Reads and writes 2 Spaces")
  assert.match(say({ level: "write", spaces: [{ ...docs, writeRoot: "/eng" }] }), /Docs.*\/eng/u)
  assert.match(say({ level: "write", spaces: [{ ...docs, readRoot: "/eng", writeRoot: "/eng" }] }), /Docs \/eng$/u)
  assert.equal(say({ level: "write", spaces: [] }), "No Spaces")
  assert.notEqual(say({ level: "read", spaces: [docs], unread: true }), "Reads Docs", "a part that was not read is said")
  for (const language of ["zh", "es"] as const) assert.doesNotMatch(say({ level: "read", spaces: [docs] }, language), /[{}|]/u)
})

test("the plural forms leave no marks of the table behind", () => {
  for (const language of ["en", "zh", "es"] as const) {
    for (const n of [1, 2]) for (const name of ["writes.none", "req.keys", "revoke.many", "found", "days", "where.many", "req.kept"] as const) assert.doesNotMatch(text(language)(name, { n }), /[{}|]/u, `${language} ${name}`)
  }
})

test("days left: at least one while it works, red within a week, none for what ended or never ends", () => {
  assert.equal(daysLeft(row("a", { expiresAt: "2026-12-23T13:00:00Z" }), NOW), 1)
  assert.equal(daysLeft(row("a", { expiresAt: "2026-12-30T12:00:00Z" }), NOW), 7)
  assert.deepEqual(["2026-12-30T12:00:00Z", "2026-12-30T13:00:00Z"].map((expiresAt) => expiresSoon(row("a", { expiresAt }), NOW)), [true, false])
  assert.equal(daysLeft(row("a"), NOW), undefined)
  assert.equal(expiresSoon(row("a", { status: "expired", expiresAt: "2026-12-01T00:00:00Z" }), NOW), false)
})

test("filters: text finds people and key prefixes, a Space keeps what reaches every Space, ended rows are apart", () => {
  const rows = [
    row("ci", { keys: [key("abc")] }),
    row("laptop", { person: "Dana", personId: "prn_dana", access: { level: "write", spaces: [{ id: "s1" }] } }),
    row("old", { status: "revoked" }),
    row("cursor", { kind: "host", group: "host", open: undefined as never }),
  ]
  const ids = (query: string, expiring = false) => filterRows(rows, readAgentFilters(new URLSearchParams(query)), { expiring, language: "en", self: "prn_me", you: "you", now: NOW }).map((item) => item.id)
  assert.deepEqual(ids(""), ["ci", "laptop", "cursor"])
  assert.deepEqual(ids("q=dana"), ["laptop"])
  assert.deepEqual(ids("q=mb_abc"), ["ci"])
  assert.deepEqual(ids("space=s1"), ["ci", "laptop"])
  assert.deepEqual(ids("space=s2"), ["ci"])
  assert.deepEqual(ids("access=write"), ["laptop"])
  assert.deepEqual(ids("view=revoked"), ["old"])
  assert.deepEqual(ids("", true), [])
})

test("rights: a member ends their own sign-in only; an Admin does not touch the Owner's key", () => {
  const signIn = (id: string, personId: string) => row(id, { kind: "signin", group: "agent", open: "agent", personId })
  const rows = [signIn("mine", "prn_me"), signIn("theirs", "prn_dana"), row("k", { keys: [key("k", { principal_id: "prn_boss", created_by: "prn_boss" })] })]
  const may = (role: string, members?: readonly TeamMember[]) => withRights(rows, { principal_id: "prn_me", role } as Session, members).map((item) => [item.may.reissue, item.may.revoke])
  assert.deepEqual(may("member"), [[false, true], [false, false], [false, false]])
  assert.deepEqual(may("owner"), [[false, true], [false, true], [true, true]])
  const boss = [{ principal_id: "prn_boss", role: "owner" }, { principal_id: "prn_me", role: "admin" }] as unknown as readonly TeamMember[]
  assert.equal(may("admin", boss)[2]?.[0], false)
})

const log = (id: string, at: string, change: Partial<RequestLog> = {}): RequestLog => ({ id, created_at: at, method: "GET", route: "GET /v2/spaces", status: 200, duration_ms: 5, ...change } as RequestLog)

test("a write is a request that asks for a change, not a search sent with POST and not the MCP envelope", () => {
  const write = (method: string, route: string) => isWrite({ method, route: `${method} ${route}` })
  assert.deepEqual([write("GET", "/v2/entries"), write("POST", "/mcp"), write("POST", "/v2/retrieval/search"), write("POST", "/v2/retrieval/context")], [false, false, false, false])
  assert.deepEqual([write("POST", "/v2/entries"), write("DELETE", "/v2/entries/:entry_id"), write("PATCH", "/v2/entries/:entry_id")], [true, true, true])
  assert.equal(operationText({ route: "POST /v2/retrieval/search" }, "en"), "Search")
  assert.equal(operationText({ route: "GET /v2/not-a-route" }, "en"), "GET /v2/not-a-route")
})

test("the logs of several keys are one list without a hole: it stops where a key's unread part begins", () => {
  const a = { key: "a", next: "more", rows: [log("a3", "2026-12-23T03:00:00Z"), log("a2", "2026-12-23T02:00:00Z")] }
  const b = { key: "b", rows: [log("b4", "2026-12-23T04:00:00Z"), log("b1", "2026-12-23T01:00:00Z")] }
  assert.deepEqual(mergeLogs([a, b]).map((item) => item.id), ["b4", "a3", "a2"])
  assert.deepEqual(mergeLogs([{ ...a, next: undefined }, b]).map((item) => item.id), ["b4", "a3", "a2", "b1"])
})
