// The Agents page (pages/Agents.tsx, pages/agents/): one row per agent, what each may do in words, and the changes a
// person can make with the requests they send. Sign-ins are shown by mounting the list with rows, because the local
// edition has none.
import assert from "node:assert/strict"
import { act } from "react"
import { after, before, beforeEach, test } from "node:test"

import { click, control, has, json, key as press, pause, rowNames, rowOf, startKit, text, type, until, view, type Kit, type Language } from "./pages/files/test-kit.ts"
import type { AccessKey, Principal, SpaceMember } from "./access-api.ts"
import { readAgents } from "./agents-model.ts"
import type { McpConnection, Session, Space } from "./api.ts"
import type { AgentSourcesRead } from "./pages/agents/contract.ts"

const SESSION = { account_id: "a", tenant_id: "t", principal_id: "prn_me", role: "owner", providers: [], current_terms_version: "", terms_accepted: true, created_at: "" }
const SPACES = [{ id: "s1", name: "Product", access_role: "owner" }, { id: "s2", name: "Research", access_role: "owner" }, { id: "s3", name: "Wiki", access_role: "owner" }] as unknown as readonly Space[]
const soon = new Date(Date.now() + 3 * 86_400_000).toISOString()
const key = (id: string, principal: string, extra: Partial<AccessKey> = {}): AccessKey => ({
  id, name: id, prefix: `mb_live_${id}`, capabilities: ["knowledge:read", "knowledge:write"], created_at: "2026-12-05T00:00:00Z", principal_id: principal, created_by: "prn_me", ...extra,
})
const PRINCIPALS: readonly Principal[] = [
  { id: "prn_me", kind: "human", roles: ["tenant_admin"], capabilities: ["knowledge:read", "knowledge:write", "knowledge:manage"], created_at: "2026-12-01T00:00:00Z" },
  { id: "prn_dana", kind: "human", roles: [], capabilities: ["knowledge:read", "knowledge:write"], created_at: "2026-12-01T00:00:00Z", display_name: "Dana" },
  { id: "prn_bot", kind: "agent", roles: [], capabilities: ["knowledge:read", "knowledge:write"], created_at: "2026-12-02T00:00:00Z", display_name: "Release notes" },
]
const KEYS: readonly AccessKey[] = [
  key("key_bot", "prn_bot", { name: "bot key", allowed_space_ids: ["s1", "s2"] }),
  key("key_ci", "prn_me", { name: "ci", revealable: true, expires_at: soon }),
  key("key_dana", "prn_dana", { name: "laptop", revealable: false, reveal_unavailable: "opted_out" } as Partial<AccessKey>),
  key("key_old", "prn_me", { name: "old", revoked_at: "2026-12-10T00:00:00Z" }),
]
const MEMBERS: Readonly<Record<string, readonly SpaceMember[]>> = {
  s1: [{ principal_id: "prn_bot", role: "editor", write_mode: "proposal", write_root: "/eng" }],
  s3: [{ principal_id: "prn_dana", role: "viewer", write_mode: "direct" }],
  s2: [{ principal_id: "prn_bot", role: "viewer", write_mode: "proposal" }],
}
const LOG = [
  { id: "req_2", created_at: "2026-12-22T10:02:00Z", method: "POST", route: "POST /v2/entries", status: 201, duration_ms: 40 },
  { id: "req_1", created_at: "2026-12-22T10:01:00Z", method: "GET", route: "GET /v2/spaces", status: 403, duration_ms: 4, error_code: "forbidden" },
]

let kit: Kit
let Agents: unknown
before(async () => {
  kit = await startKit("agents")
  Agents = (await kit.load<{ Agents: unknown }>("/src/pages/Agents.tsx")).Agents
})
after(async () => { await kit.close() })
beforeEach(() => { view.width = 1440 })

type Routes = NonNullable<NonNullable<Parameters<Kit["engine"]>[0]>["routes"]>
function engineOf(change: Routes = {}) {
  return kit.engine({
    routes: {
      "GET /v2/spaces": () => json({ data: SPACES }), "GET /v2/api-keys": () => json({ data: KEYS }), "GET /v2/principals": () => json({ data: PRINCIPALS }),
      ...Object.fromEntries(SPACES.map((space) => [`GET /v2/spaces/${space.id}/members`, () => json({ data: MEMBERS[space.id] ?? [] })])),
      "GET /v2/request-logs": () => json({ data: LOG, retention_days: 30 }),
      ...change,
    },
  })
}
async function open(url: string, options: { readonly routes?: Routes; readonly role?: string; readonly language?: Language } = {}) {
  kit.reset(url)
  const engine = engineOf(options.routes)
  const host = await kit.mount(options.language ?? "en", Agents, { api: engine.api, session: { ...SESSION, role: options.role ?? "owner" }, space: SPACES[0], spaces: "ready", features: undefined })
  await until("the list", () => host.querySelector("tr[data-row]") !== null || host.querySelector(".x-list-state") !== null && !/Loading/u.test(text(host)))
  return { host, engine }
}
const inspector = (): HTMLElement => {
  const found = document.querySelector(".x-inspector")
  assert.ok(found, "no inspector")
  return found as unknown as HTMLElement
}
const sent = (engine: { readonly requests: readonly string[] }) => engine.requests.filter((request) => !request.startsWith("GET "))
/** Answers the question on screen; it does not take a click in its first moments. */
const confirm = async (label: string) => {
  await act(async () => { await pause(500) })
  const button = [...document.querySelectorAll(".x-confirm button")].find((item) => item.textContent?.trim() === label)
  assert.ok(button, `no "${label}" in: ${text(document.querySelector(".x-confirm") ?? undefined)}`)
  await click(button)
}
const nameCell = (name: string) => text(rowOf(name).querySelector(".x-cell-name") ?? undefined)

test("one row per agent and per key, in groups, with the person, the access in words and the days left; no total and no tokens", async () => {
  const { host } = await open("/agents")
  assert.deepEqual(rowNames(host), ["Agents", "Release notes", "API keys", "ci", "laptop"])
  assert.match(nameCell("laptop"), /laptop ?· Dana/u)
  assert.match(nameCell("ci"), /ci ?· You/u)
  assert.match(text(rowOf("Release notes")), /2 Spaces/u)
  assert.match(text(rowOf("laptop")), /Wiki/u, "a person's key without a limit reaches the Spaces of that person")
  assert.match(text(rowOf("ci")), /[34] days/u)
  assert.equal(rowOf("ci").querySelector('[data-soon="true"]') !== null, true)
  assert.match(text(rowOf("laptop")), /Never/u)
  assert.doesNotMatch(text(host), /tokens?\b/iu)
  assert.equal(text(host.querySelector("h1") ?? undefined), "Agents")
  assert.equal(document.querySelector(".x-inspector"), null)
})

test("the field finds a person; nothing found offers to clear; Expiring keeps what ends within a week", async () => {
  const { host } = await open("/agents?q=dana")
  assert.deepEqual(rowNames(host), ["API keys", "laptop"])
  await type(host.querySelector("input[type=search], .x-filterbar input")!, "zzz")
  await until("no rows", () => rowNames(host).length === 0)
  await click(control("Clear filters"))
  await until("all rows", () => rowNames(host).length === 5)
  const chip = [...host.querySelectorAll(".x-filterbar button")].find((item) => /^Expiring/u.test(item.textContent ?? ""))
  assert.match(chip?.textContent ?? "", /1/u)
  await click(chip!)
  assert.deepEqual(rowNames(host), ["API keys", "ci"])
})

test("ended keys are apart, by the address, and cannot be ticked", async () => {
  const { host } = await open("/agents?view=revoked")
  assert.deepEqual(rowNames(host), ["API keys", "old"])
  assert.match(text(rowOf("old")), /Revoked/u)
  assert.equal(has("Show active"), true)
})

test("a group closes and opens from its name without leaving the page", async () => {
  const { host } = await open("/agents")
  await click(rowOf("API keys").querySelector("a.x-row-link")!)
  assert.deepEqual(rowNames(host), ["Agents", "Release notes", "API keys"])
  assert.equal(location.pathname + location.search, "/agents")
  await click(rowOf("API keys").querySelector("a.x-row-link")!)
  assert.equal(rowNames(host).length, 5)
})

test("the inspector: state, access, the last requests with their link, and no count on a tab", async () => {
  const { engine } = await open("/agents?open=agent:prn_bot")
  const panel = inspector()
  await until("the requests", () => /Forbidden|forbidden/u.test(text(panel)))
  assert.match(text(panel), /Active/u)
  assert.match(text(panel), /Product/u)
  assert.match(text(panel), /\/eng/u)
  assert.equal(engine.requests.some((request) => request.includes("key_id=key_bot") && request.includes("limit=5")), true)
  assert.deepEqual([...panel.querySelectorAll("[role=tab]")].map((tab) => tab.textContent?.trim()), ["Overview", "Requests", "Writes", "Credential"])
  assert.equal(has("All requests", panel), true)
  await click([...panel.querySelectorAll("[role=tab]")][2]!)
  await until("the writes", () => panel.querySelectorAll(".x-agt-request").length === 1)
  assert.deepEqual(sent(engine), [])
})

test("making an agent read-only asks, then sends the capabilities and one membership per Space", async () => {
  const { engine } = await open("/agents?open=agent:prn_bot", { routes: { "PATCH /v2/principals/prn_bot": () => json(PRINCIPALS[2]), "PUT /v2/principals/prn_bot/capabilities": () => json(PRINCIPALS[2]), "PUT /v2/spaces/s1/members/prn_bot": () => json({}), "PUT /v2/spaces/s2/members/prn_bot": () => json({}) } })
  const read = [...inspector().querySelectorAll("[role=radio], input[type=radio]")].find((item) => /^Read$/u.test((item.textContent || item.closest("label")?.textContent || "").trim()))
  assert.ok(read, text(inspector()))
  await click(read)
  assert.deepEqual(sent(engine), [])
  await confirm("Set read-only")
  await until("the requests", () => kit.notice() !== undefined)
  assert.ok(sent(engine)[0]?.includes("prn_bot"), sent(engine).join(", "))
  assert.ok(sent(engine).includes("PUT /v2/spaces/s1/members/prn_bot"))
  assert.equal(kit.notice(), "Access changed")
  assert.doesNotMatch(JSON.stringify(engine.bodies[0]?.body), /write/u, "no permission to write is left")
})

test("a change that failed is named with its Space", async () => {
  await open("/agents?open=agent:prn_bot", { routes: { "DELETE /v2/spaces/s1/members/prn_bot": 500 } })
  await click(control("Remove: Product", inspector()))
  await confirm("Remove")
  await until("the notice", () => kit.notice() !== undefined)
  assert.match(kit.notice() ?? "", /Product/u)
})

test("revoking asks with the name, then ends every key and membership of the agent", async () => {
  const { engine } = await open("/agents?open=agent:prn_bot", { routes: { "DELETE /v2/api-keys/key_bot": () => json(KEYS[0]), "DELETE /v2/spaces/s1/members/prn_bot": () => new Response(null, { status: 204 }), "DELETE /v2/spaces/s2/members/prn_bot": () => new Response(null, { status: 204 }) } })
  await until("the verbs", () => has("Revoke access", inspector()))
  await click(control("Revoke access", inspector()))
  assert.match(text(inspector()), /Release notes loses access at once\. Its files and memories stay\./u)
  assert.deepEqual(sent(engine), [])
  await confirm("Revoke access")
  await until("the notice", () => kit.notice() !== undefined)
  assert.deepEqual(sent(engine).toSorted(), ["DELETE /v2/api-keys/key_bot", "DELETE /v2/spaces/s1/members/prn_bot", "DELETE /v2/spaces/s2/members/prn_bot"])
  assert.equal(kit.notice(), "Access revoked")
})

test("ticked rows are revoked together after one question; what failed is counted", async () => {
  const { host, engine } = await open("/agents", { routes: { "DELETE /v2/api-keys/key_ci": () => json(KEYS[1]), "DELETE /v2/api-keys/key_dana": 500 } })
  for (const name of ["ci", "laptop"]) await click(rowOf(name).querySelector("input[type=checkbox]")!)
  await until("the bar", () => host.querySelector(".x-selectionbar") !== null)
  await click(control("Revoke access", host.querySelector(".x-selectionbar")!))
  assert.deepEqual(sent(engine), [])
  await confirm("Revoke access")
  await until("the notice", () => kit.notice() !== undefined)
  assert.deepEqual(sent(engine), ["DELETE /v2/api-keys/key_ci", "DELETE /v2/api-keys/key_dana"])
  assert.match(kit.notice() ?? "", /^1 of 2 revoked/u)
})

test("a role is changed from the Space's line, keeping how its writes are handled", async () => {
  const { engine } = await open("/agents?open=agent:prn_bot", { routes: { "PUT /v2/spaces/s2/members/prn_bot": () => json({}) } })
  const select = inspector().querySelector<HTMLSelectElement>('select[aria-label*="Research"]')!
  await act(async () => { select.value = "editor"; select.dispatchEvent(new Event("change", { bubbles: true })) })
  await until("the notice", () => kit.notice() !== undefined)
  assert.deepEqual(engine.bodies.find((item) => item.route.startsWith("PUT"))?.body, { role: "editor", write_mode: "proposal" })
})

test("folders: a write folder outside the read folder is refused here; both are sent", async () => {
  const { engine } = await open("/agents?open=agent:prn_bot", { routes: { "PUT /v2/spaces/s1/members/prn_bot": () => json({}), "PATCH /v2/spaces/s1/members/prn_bot": () => json({}) } })
  await click(inspector().querySelector('button[aria-expanded="false"][aria-label*="Product"]')!)
  const [reads, writes] = [...inspector().querySelectorAll(".x-agt-form input")] as unknown as HTMLInputElement[]
  assert.equal(writes?.value, "/eng")
  await type(reads!, "/other")
  assert.equal((control("Save access", inspector()) as HTMLButtonElement).disabled, true)
  await type(reads!, "/eng")
  await act(async () => { inspector().querySelector("form.x-agt-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
  await until("the notice", () => kit.notice() !== undefined)
  assert.deepEqual(engine.bodies.at(-1)?.body, { role: "editor", write_mode: "proposal", read_root: "/eng", write_root: "/eng" })
})

test("a Space is added, and an agent is renamed", async () => {
  const { engine } = await open("/agents?open=agent:prn_bot", { routes: { "PUT /v2/spaces/s3/members/prn_bot": () => json({}), "PATCH /v2/principals/prn_bot": () => json(PRINCIPALS[2]) } })
  const select = inspector().querySelector<HTMLSelectElement>(".x-agt-add select")!
  await act(async () => { select.value = "s3"; select.dispatchEvent(new Event("change", { bubbles: true })) })
  await click(inspector().querySelector(".x-agt-add button")!)
  await until("the Space", () => sent(engine).includes("PUT /v2/spaces/s3/members/prn_bot"))
  await click([...inspector().querySelectorAll("[role=tab]")][3]!)
  await until("the name", () => inspector().querySelector("form.x-agt-form input") !== null)
  await type(inspector().querySelector("form.x-agt-form input")!, "Notes")
  await act(async () => { inspector().querySelector("form.x-agt-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
  await until("the rename", () => engine.bodies.some((item) => item.route === "PATCH /v2/principals/prn_bot"))
  assert.deepEqual(engine.bodies.at(-1)?.body, { display_name: "Notes" })
})

test("Requests: older ones are loaded on demand; a log that fails says so and is tried again", async () => {
  let fail = true
  await open("/agents?open=agent:prn_bot&tab=requests", { routes: { "GET /v2/request-logs": (url) => {
    if (fail) return json({ error: { code: "internal_error", message: "boom" } }, 500)
    return url.searchParams.get("cursor") === null ? json({ data: [LOG[0]], next_cursor: "c2", retention_days: 30 }) : json({ data: [LOG[1]], retention_days: 30 })
  } } })
  await until("the failure", () => inspector().querySelector('[role="alert"]') !== null)
  assert.doesNotMatch(text(inspector()), /No requests in the log/u)
  fail = false
  await click(control("Retry", inspector()))
  await until("one", () => inspector().querySelectorAll(".x-agt-request").length === 1)
  assert.match(text(inspector()), /1 loaded/u)
  await click(control("Load more", inspector()))
  await until("two", () => inspector().querySelectorAll(".x-agt-request").length === 2)
  assert.equal(has("Load more", inspector()), false)
})

test("an Admin's list waits for the team, and offers nothing on the Owner's key", async () => {
  const { engine } = await open("/agents?open=key:key_dana&tab=credential", { role: "admin", routes: { "GET /v2/team/members": () => json({ data: [{ principal_id: "prn_dana", label: "Dana", role: "owner" }, { principal_id: "prn_me", label: "Me", role: "admin" }] }) } })
  await until("the key", () => /mb_live_key_dana/u.test(text(inspector())))
  assert.equal(engine.requests.some((request) => request.startsWith("GET /v2/team/members")), true)
  assert.equal(has("Rotate", inspector()), false)
})

test("on a phone the rows keep name, access and end; a row is a link to its record", async () => {
  view.width = 390
  const { host } = await open("/agents")
  assert.deepEqual(rowNames(host), ["Agents", "Release notes", "API keys", "ci", "laptop"])
  assert.match(text(rowOf("ci")), /days/u)
  assert.equal(rowOf("ci").querySelector("a.x-row-link")?.getAttribute("href")?.includes("open=key"), true)
})

test("no letter key rotates, shows or revokes", async () => {
  const { host, engine } = await open("/agents?open=key:key_ci&tab=credential")
  await until("the tab", () => has("Rotate", inspector()))
  for (const letter of "abdefghijklmnopqrstuvwxyz".split("")) {
    await press(rowOf("ci", host), letter)
    await press(inspector(), letter)
  }
  assert.deepEqual(sent(engine), [])
  assert.equal(document.querySelector(".x-confirm"), null)
})

test("rotate asks, shows the new secret once, and goes on with the new key", async () => {
  let keys = KEYS
  const { engine } = await open("/agents?open=key:key_ci&tab=credential&do=rotate", {
    routes: {
      "GET /v2/api-keys": () => json({ data: keys }),
      "POST /v2/api-keys/key_ci/rotate": () => {
        keys = [...KEYS.filter((item) => item.id !== "key_ci"), key("key_ci2", "prn_me", { name: "ci" })]
        return json({ ...key("key_ci2", "prn_me", { name: "ci" }), token: "mb_test_new_secret" })
      },
    },
  })
  await until("the question", () => /The current key stops working at once\./u.test(text(inspector())))
  assert.deepEqual(sent(engine), [])
  await confirm("Rotate")
  await until("the secret", () => text(inspector()).includes("mb_test_new_secret"))
  assert.equal(location.search.includes("do="), false)
  assert.equal(location.search.includes("secret"), false)
  await click(control("Done", inspector()))
  await until("the new key", () => location.search.includes("key_ci2") && document.querySelector(".x-inspector") !== null && /mb_live_key_ci2/u.test(text(inspector())))
  assert.equal(text(document.body).includes("mb_test_new_secret"), false)
})

test("Show key only for a key that can be shown; an address opens the question, not the secret; the end is text", async () => {
  const { engine } = await open("/agents?open=key:key_ci&tab=credential&do=show", { routes: { "POST /v2/api-keys/key_ci/reveal": () => json({ ...KEYS[1], token: "mb_test_shown" }) } })
  await until("the question", () => document.querySelector(".x-inspector .x-confirm") !== null)
  assert.deepEqual(sent(engine), [])
  await confirm("Show key")
  await until("the secret", () => text(inspector()).includes("mb_test_shown"))
  assert.equal(inspector().querySelector("input[type=date], select"), null)
  await open("/agents?open=key:key_dana&tab=credential")
  await until("the tab", () => has("Rotate", inspector()))
  assert.equal(has("Show key", inspector()), false)
  assert.doesNotMatch(text(inspector()), /undefined|keys\.reveal/u)
})

test("a key that may not be shown now: the refusal is said in words, and no secret is on the page", async () => {
  const refuse = (status: number, code: string) => ({ routes: { "POST /v2/api-keys/key_ci/reveal": () => json({ error: { code, message: code } }, status) } })
  await open("/agents?open=key:key_ci&tab=credential&do=show", refuse(429, "key_reveal_limit_reached"))
  await until("the question", () => document.querySelector(".x-inspector .x-confirm") !== null)
  await confirm("Show key")
  await until("the reason", () => /Keys were shown too often in the last hour\. Try again later\./u.test(text(document.body)))
  await open("/agents?open=key:key_ci&tab=credential&do=show", { ...refuse(403, "recent_sign_in_required"), language: "zh" })
  await until("the question", () => document.querySelector(".x-inspector .x-confirm") !== null)
  await confirm("显示 Key")
  await until("the reason", () => /请重新登录后再显示此 Key。/u.test(text(document.body)))
})

test("a part that was not read is named with Retry, and an empty rest is not called empty", async () => {
  const { host } = await open("/agents", { routes: { "GET /v2/api-keys": 500 } })
  await until("the notice", () => host.querySelector(".x-agt-unread, [role=alert]") !== null)
  assert.equal(has("Retry"), true)
  assert.doesNotMatch(text(host), /No agents or keys yet/u)
  const members = await open("/agents", { routes: { "GET /v2/spaces/s2/members": 500 } })
  assert.match(text(members.host.querySelector(".x-agt-unread") ?? undefined), /Research/u)
})

test("nothing at all is said as such, and only when everything was read", async () => {
  const { host } = await open("/agents", { routes: { "GET /v2/api-keys": () => json({ data: [] }), "GET /v2/principals": () => json({ data: [PRINCIPALS[0]] }) } })
  assert.match(text(host), /No agents or keys yet\./u)
  assert.equal(host.querySelector(".x-agt-unread"), null)
})

test("a member: no key is asked for, no New API key, no log", async () => {
  const { host, engine } = await open("/agents", { role: "member" })
  assert.equal(has("New API key"), false)
  assert.equal(has("Connect agent"), true)
  assert.equal(engine.requests.some((request) => /api-keys|request-logs|principals|oauth/u.test(request)), false)
  assert.doesNotMatch(text(host), /No agents or keys yet/u)
})

test("an address of a record that is not there says so", async () => {
  await open("/agents?open=key:gone")
  assert.match(text(inspector()), /not in the list|not found|No longer/iu)
})

// ---- Sign-ins: the list and the inspector with rows ----

const connection = (change: Partial<McpConnection> = {}): McpConnection => ({
  id: "con_1", client: { name: "Claude Code", client_id: "cli_1", verified: true }, principal_id: "prn_dana", key_id: "key_con", scopes: ["mcp:read", "mcp:write"], toolset: "default",
  read_only: false, spaces: ["s1"], status: "active", created_at: "2026-12-06T00:00:00Z", ...change,
} as unknown as McpConnection)

async function signIns(role: string, connections: readonly McpConnection[], url: string, routes: Routes = {}) {
  const { rowsOf } = await kit.load<typeof import("./pages/agents/sources.ts")>("/src/pages/agents/sources.ts")
  const { withRights } = await kit.load<typeof import("./pages/agents/agents-view.ts")>("/src/pages/agents/agents-view.ts")
  const { AgentInspector } = await kit.load<{ AgentInspector: unknown }>("/src/pages/agents/AgentInspector.tsx")
  const session = { ...SESSION, role } as unknown as Session
  const whole = <T>(items: readonly T[]) => Promise.resolve({ items, truncated: false })
  const read = role === "member" ? undefined : await readAgents({
    principals: () => whole(PRINCIPALS), keys: () => whole(KEYS), members: (space: string) => whole(MEMBERS[space] ?? []),
    lastRequest: () => Promise.resolve(undefined), lastAgentRequest: () => Promise.resolve(undefined),
  }, SPACES, { isRefused: () => false })
  const rows = withRights(rowsOf({ session, spaces: SPACES, read, connections, found: [], settings: { mcp_writes_enabled: true } } as unknown as Parameters<typeof rowsOf>[0]), session)
  const row = rows.find((item) => item.kind === "signin")
  assert.ok(row)
  kit.reset(url)
  const engine = engineOf(routes)
  let changed = 0
  const sources = { rows, spaces: SPACES, read, signIn: "read", complete: true, settings: { mcp_writes_enabled: true } } as unknown as AgentSourcesRead
  const tab = new URLSearchParams(url.split("?")[1]).get("tab") ?? "overview"
  const host = await kit.mount("en", AgentInspector, { api: engine.api, session, space: SPACES[0], spaces: "ready", features: undefined, row, read: sources, tab, onChanged: () => { changed += 1 } })
  await act(async () => { await pause(30) })
  return { host, engine, changed: () => changed }
}

test("another person's sign-in: who, its Space as granted, and a switch that asks because it reaches all their connections", async () => {
  const { host, engine, changed } = await signIns("owner", [connection()], "/agents?open=agent:con_1", { "PATCH /v2/oauth/connections/con_1": () => json(connection({ read_only: true })), "POST *": () => json({}), "PUT *": () => json({}), "PATCH *": () => json({}) })
  assert.match(text(host), /Dana · sign-in/u)
  assert.match(text(host), /This connection may/u)
  assert.match(text(host), /Product ?granted at sign-in/u)
  const read = [...host.querySelectorAll("[role=radio], input[type=radio]")].find((item) => /^Read$/u.test((item.textContent || item.closest("label")?.textContent || "").trim()))
  await click(read!)
  assert.deepEqual(sent(engine), [])
  assert.match(text(host.querySelector(".x-confirm") ?? undefined), /Dana/u)
  await confirm("Set read-only")
  await until("the change", () => changed() === 1)
  assert.equal(sent(engine).length, 1)
})

test("a sign-in shows no end and no key prefix; a member's inspector sends no log request", async () => {
  const tab = await signIns("owner", [connection()], "/agents?open=agent:con_1&tab=credential")
  assert.match(text(tab.host), /cli_1/u)
  assert.equal(has("Rotate", tab.host), false)
  const mine = await signIns("member", [connection({ principal_id: "prn_me" })], "/agents?open=agent:con_1")
  assert.deepEqual(mine.engine.requests.filter((request) => request.includes("request-logs")), [])
  assert.equal(has("All requests", mine.host), false)
  assert.equal(has("Open in Activity", mine.host), false)
})

test("the account's write switch asks before it changes every connection", async () => {
  const { host, engine, changed } = await signIns("owner", [connection()], "/agents?open=agent:con_1&tab=credential", { "PATCH *": () => json({ mcp_writes_enabled: false }), "PUT *": () => json({ mcp_writes_enabled: false }) })
  const off = [...host.querySelectorAll("[role=radio], input[type=radio]")][0]
  await click(off!)
  assert.deepEqual(sent(engine), [])
  await act(async () => { await pause(500) })
  await click(host.querySelector(".x-confirm button")!)
  await until("the change", () => changed() === 1)
  assert.deepEqual(engine.bodies.at(-1)?.body, { mcp_writes_enabled: false })
})

test("Chinese and Spanish draw every state without a key of the table or a brace", async () => {
  for (const language of ["zh", "es"] as const) {
    for (const url of ["/agents", "/agents?view=revoked", "/agents?open=agent:prn_bot", "/agents?open=agent:prn_bot&tab=credential", "/agents?open=key:key_ci&tab=writes", "/agents?open=key:gone"]) {
      const { host } = await open(url, { language })
      await act(async () => { await pause(30) })
      assert.doesNotMatch(text(host), /[{}]|agentKeys\.|undefined/u, `${language} ${url}`)
    }
  }
})

const NEW_TOKEN = "mb_live_brandnew_0123456789"
/** An engine that makes a key, and a clipboard that keeps what was copied (or refuses). */
const making = (extra: Record<string, unknown> = {}): Routes => ({ "POST /v2/api-keys": () => json({ ...key("key_new", "prn_me", { name: "fresh" }), token: NEW_TOKEN, ...extra }, 201) })
const clipboard = (works = true) => {
  const copied: string[] = []
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { if (!works) throw new Error("denied"); copied.push(value) } } })
  return copied
}
const question = () => document.querySelector('[data-testid="leave-question"]')
/** Opens the page and makes a key in one of the two panels. */
async function made(panel: "new" | "connect", extra: Record<string, unknown> = {}) {
  const create = panel === "new" ? "Create key" : "Create key and copy"
  const opened = await open(panel === "new" ? "/agents?new=key" : "/agents?connect=code", { routes: making(extra) })
  await until("the panel", () => document.querySelector(".x-inspector") !== null && has(create, inspector()))
  if (panel === "new") await type(inspector().querySelector("input[maxlength]")!, "fresh")
  await click(control(create, inspector()))
  await until("the key", () => text(inspector()).includes(NEW_TOKEN))
  return opened
}

for (const panel of ["new", "connect"] as const) {
  test(`a new key that was not copied is asked about before the panel is left (${panel})`, async () => {
    clipboard(false)
    const { host } = await made(panel)
    const stays = async (how: string, leave: () => Promise<unknown>) => {
      await leave()
      await until(`the question after ${how}`, () => question() !== null)
      assert.match(text(inspector()), /If you leave now, the key is no longer shown\./u)
      assert.equal(text(inspector()).includes(NEW_TOKEN), true)
      await click(control("Keep editing", inspector()))
      assert.equal(question(), null)
    }
    await stays("a row", () => click(rowOf("ci", host).querySelector("a.x-row-link")!))
    if (panel === "new") await stays("C", () => press(document.body, "c"))
    else {
      // C opens the panel that is open already: nothing is left, so nothing is asked.
      await press(document.body, "c")
      assert.equal(question() === null && text(inspector()).includes(NEW_TOKEN), true)
    }
    await stays("Escape", () => press(inspector(), "Escape"))
    const closing = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(closing as never)
    assert.equal(closing.defaultPrevented, true, "closing the tab asks too")
    await press(inspector(), "Escape")
    await click(control("Discard", inspector()))
    await until("the panel is gone", () => !text(document.body).includes(NEW_TOKEN))
  })

  test(`a copied key, a key that can be shown again, and Done ask nothing (${panel})`, async () => {
    const copied = clipboard()
    const { host } = await made(panel)
    await click(control("Copy: API key", inspector()))
    assert.equal(copied.includes(NEW_TOKEN), true)
    await click(rowOf("ci", host).querySelector("a.x-row-link")!)
    await until("the row", () => /Not used yet/u.test(text(document.querySelector(".x-inspector") ?? undefined)))
    assert.equal(question(), null)

    clipboard(false)
    await made(panel)
    await click(control("Done", inspector()))
    await until("closed", () => !text(document.body).includes(NEW_TOKEN))
    assert.equal(question(), null)

    const again = await made(panel, { revealable: true })
    assert.doesNotMatch(text(inspector()), /It is shown once\./u)
    await click(rowOf("ci", again.host).querySelector("a.x-row-link")!)
    await until("the row", () => /Not used yet/u.test(text(document.querySelector(".x-inspector") ?? undefined)))
    assert.equal(question(), null)
  })
}

test("leaving while a key is being rotated is asked about, and so is leaving its new secret", async () => {
  let answer: (() => void) | undefined
  const { host } = await open("/agents?open=key:key_ci&tab=credential&do=rotate", {
    routes: { "POST /v2/api-keys/key_ci/rotate": () => new Promise<Response>((resolve) => { answer = () => { resolve(json({ ...key("key_ci2", "prn_me", { name: "ci" }), token: "mb_test_new_secret" })) } }) as unknown as Response },
  })
  await until("the question", () => /The current key stops working at once\./u.test(text(inspector())))
  await confirm("Rotate")
  await until("the request", () => answer !== undefined)
  const leave = () => click(rowOf("laptop", host).querySelector("a.x-row-link")!)
  await leave()
  await until("the question", () => question() !== null)
  await click(control("Keep editing", inspector()))
  await act(async () => { answer?.() })
  await until("the secret", () => text(inspector()).includes("mb_test_new_secret"))
  await leave()
  await until("the question again", () => question() !== null)
  const closing = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(closing as never)
  assert.equal(closing.defaultPrevented, true)
  await click(control("Keep editing", inspector()))
  assert.equal(text(inspector()).includes("mb_test_new_secret"), true)
})

test("an agent with eleven keys reads the log of ten and says so", async () => {
  const many = Array.from({ length: 11 }, (_, index) => key(`key_${String(index)}`, "prn_bot", { name: `k${String(index)}` }))
  const { engine } = await open("/agents?open=agent:prn_bot&tab=requests", { routes: { "GET /v2/api-keys": () => json({ data: many }), "GET /v2/request-logs": (url) => json({ data: LOG.map((item) => ({ ...item, id: `${item.id}_${url.searchParams.get("key_id") ?? ""}` })), retention_days: 30 }) } })
  await until("the rows", () => inspector().querySelector(".x-agt-request") !== null)
  const asked = new Set(engine.requests.filter((request) => request.startsWith("GET /v2/request-logs?")).map((request) => new URLSearchParams(request.split("?")[1])).filter((query) => query.get("limit") !== "1").map((query) => query.get("key_id")))
  assert.equal(asked.size, 10)
  assert.match(text(inspector()), /\b10 newest keys\b/u)
})

test("a key pasted into the filter is not written into the address", async () => {
  const { host } = await open("/agents")
  await type(host.querySelector("input[type=search], .x-filterbar input")!, "mb_live_a1b2c3d4e5f6")
  await until("the address", () => location.search.includes("mb_live_a1b2"))
  assert.equal(location.href.includes("c3d4"), false)
})

test("what an agent may do with others' files: only the choice that waits for review says so", async () => {
  const { host: _ } = await open("/agents?open=agent:prn_bot&tab=access")
  await until("the tab", () => inspector().querySelector('[role="radio"], input[type="radio"]') !== null || /Apply at once/u.test(text(inspector())))
  assert.doesNotMatch(text(inspector()), /Nobody reviews it first/u, "this one proposes")
  await open("/agents?open=agent:prn_bot&tab=access", { routes: { "GET /v2/spaces/s1/members": () => json({ data: [{ ...MEMBERS["s1"]![0], write_mode: "direct" }] }), "GET /v2/spaces/s2/members": () => json({ data: [{ principal_id: "prn_bot", role: "editor", write_mode: "direct" }] }) } })
  await until("the hint", () => /The agent can change, move and delete files that others made\. Nobody reviews it first\./u.test(text(inspector())))
})
