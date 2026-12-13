import { afterEach, beforeEach, describe, expect, test } from "vitest"

import { conflictCountSql } from "../cloud-api/resources/developer-change-routes.js"
import { openDb } from "../db/db.js"
import { REQUEST_LOG_CONFLICT_INDEXES } from "../migrations/core-agent-coordination.js"
import { flushRequestLogs } from "../request-logs/sink.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { errorOf, FILE_ENV, fileClient, type FileClient, type Json } from "./file-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// Several agents in one Space (core migration `agent-coordination`): a principal's display name (G1), filtering changes
// and activity by actor and session (G2), and a Space setting that makes agents send If-Match to overwrite (G4), with
// the conflicts it causes counted in activity. Real routes, real keys, real database.

const SPACE = `/v2/spaces/${TREE_SPACE}`
const AGENT = "principal-agent"

type Change = { op: string; path?: string; actor_principal_id?: string; actor_display_name?: string | null }
type Feed = { data: Change[]; cursor: string; has_more: boolean }
type Actor = { principal_id?: string; display_name?: string | null; change_count: number; conflicts?: number; files: { path?: string }[] }
type Activity = { since: string; truncated: boolean; conflicts?: number; data: Actor[] }

let fixture: ApiKeyFixture
let app: ApiKeyFixture["app"]
let admin: SeededApiKey
let agent: SeededApiKey
let carol: SeededApiKey
let files: FileClient

beforeEach(async () => {
  fixture = await createApiKeyFixture({ engineEnv: FILE_ENV, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex() })
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  await fixture.admin.query(
    `UPDATE principals SET roles = ARRAY['agent'], capabilities = ARRAY['knowledge:read', 'knowledge:write'] WHERE id = '${AGENT}'`,
  )
  admin = await fixture.seedKey({ principalId: "principal-alice" })
  agent = await fixture.seedKey({ principalId: AGENT, capabilities: ["knowledge:read", "knowledge:write"] })
  carol = await fixture.seedKey({ principalId: "principal-carol" })
  app = fixture.appWithEnv(FILE_ENV)
  files = fileClient(app, () => admin.token)
  await ok(await send("PUT", `${SPACE}/members/${AGENT}`, { role: "editor", write_mode: "direct" }))
  await ok(await send("PUT", `${SPACE}/members/principal-carol`, { role: "editor", write_mode: "direct" }))
})

afterEach(async () => { await fixture.close() })

function send(method: string, path: string, body?: unknown, token = admin.token, headers: Readonly<Record<string, string>> = {}): Promise<Response> {
  return Promise.resolve(app.request(path, {
    method, headers: keyHeaders(token, headers), ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }))
}

async function ok<T = Json>(response: Response, status = 200): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(status)
  return await response.json() as T
}

async function allChanges(query: string, token = admin.token): Promise<Change[]> {
  const head = await ok<Feed>(await send("GET", `${SPACE}/changes`, undefined, token))
  const start = head.cursor.replace(/\.\d+$/u, ".0")
  const out: Change[] = []
  let cursor = start
  for (;;) {
    const page = await ok<Feed>(await send("GET", `${SPACE}/changes?cursor=${cursor}${query}`, undefined, token))
    out.push(...page.data)
    cursor = page.cursor
    if (!page.has_more) return out
  }
}

async function etagOf(path: string): Promise<string> {
  const response = await files.head(path)
  expect(response.status).toBe(200)
  return response.headers.get("etag") ?? ""
}

describe("G1: display names", () => {
  test("set on create (trimmed), changed and cleared with PATCH; whoami returns it and the key name", async () => {
    const created = await ok<{ id: string; display_name: string | null }>(
      await send("POST", "/v2/principals", { kind: "agent", display_name: "  reviewer@wt-a  " }), 201,
    )
    expect(created.display_name).toBe("reviewer@wt-a")
    const plain = await ok<{ display_name: string | null }>(await send("POST", "/v2/principals", { kind: "agent" }), 201)
    expect(plain.display_name).toBeNull()

    expect((await ok<{ display_name: string | null }>(await send("PATCH", `/v2/principals/${AGENT}`, { display_name: "builder@wt-b" }))).display_name)
      .toBe("builder@wt-b")
    // The name changed, the capabilities did not.
    const read = await ok<{ display_name: string | null; capabilities: string[] }>(await send("GET", `/v2/principals/${AGENT}`))
    expect(read).toMatchObject({ display_name: "builder@wt-b", capabilities: ["knowledge:read", "knowledge:write"] })

    const whoami = await ok<{ display_name: string | null; key_name?: string; principal: { display_name: string | null } }>(
      await send("GET", "/v2/whoami", undefined, agent.token),
    )
    expect(whoami).toMatchObject({ display_name: "builder@wt-b", key_name: "test key", principal: { display_name: "builder@wt-b" } })

    expect((await ok<{ display_name: string | null }>(await send("PATCH", `/v2/principals/${AGENT}`, { display_name: null }))).display_name).toBeNull()
    expect((await ok<{ display_name: string | null }>(await send("GET", "/v2/whoami", undefined, agent.token))).display_name).toBeNull()
  })

  test("invalid names are 422 and change nothing: empty, over 64 characters, control characters, an empty PATCH", async () => {
    for (const name of ["   ", "x".repeat(65), "bad\u0007name", "line break"]) {
      const response = await send("PATCH", `/v2/principals/${AGENT}`, { display_name: name })
      expect(response.status, name).toBe(422)
      expect((await errorOf(response))["field"]).toBe("display_name")
    }
    // 64 code points of a non-BMP character is still 64.
    expect((await send("PATCH", `/v2/principals/${AGENT}`, { display_name: "\u{1F600}".repeat(64) })).status).toBe(200)
    expect((await send("PATCH", `/v2/principals/${AGENT}`, {})).status).toBe(422)
    expect((await send("POST", "/v2/principals", { kind: "agent", display_name: "" })).status).toBe(422)
  })

  test("a read-only key, a non-admin and another tenant cannot rename; the agent cannot rename itself", async () => {
    const readOnly = await fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read"] })
    expect((await send("PATCH", `/v2/principals/${AGENT}`, { display_name: "x" }, readOnly.token)).status).toBe(403)
    expect((await send("PATCH", `/v2/principals/${AGENT}`, { display_name: "x" }, agent.token)).status).toBe(403)
    expect((await send("PATCH", `/v2/principals/${AGENT}`, { display_name: "x" }, carol.token)).status).toBe(403)
    await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-bob'")
    const bob = await fixture.seedKey({ principalId: "principal-bob", tenant: "tenant-beta" })
    expect((await send("PATCH", `/v2/principals/${AGENT}`, { display_name: "x" }, bob.token)).status).toBe(404)
    const read = await ok<{ display_name: string | null }>(await send("GET", `/v2/principals/${AGENT}`))
    expect(read.display_name).toBeNull()
  })
})

describe("G2: changes and activity filtered by actor and session", () => {
  beforeEach(async () => {
    await ok(await send("PATCH", `/v2/principals/${AGENT}`, { display_name: "builder@wt-b" }))
    await files.write("/a.md", "by agent\n", {}, agent.token)
    await files.write("/b.md", "by alice\n")
    expect((await files.put("/c.md", "agent session\n", {}, agent.token)).status).toBe(201)
    const sessioned = await app.request(`${SPACE}/files?path=${encodeURIComponent("/d.md")}&session_id=s-1`, {
      method: "PUT", headers: keyHeaders(agent.token, { "content-type": "text/markdown" }), body: "in session\n",
    })
    expect(sessioned.status, await sessioned.clone().text()).toBe(201)
  })

  test("changes carry actor_display_name; actor_id, exclude_actor (me) and session_id select", async () => {
    const all = await allChanges("")
    expect(all.filter((change) => change.actor_principal_id === AGENT).every((change) => change.actor_display_name === "builder@wt-b")).toBe(true)
    expect(all.filter((change) => change.actor_principal_id === "principal-alice").every((change) => change.actor_display_name === null)).toBe(true)

    const byAgent = await allChanges(`&actor_id=${AGENT}`)
    expect(byAgent.length).toBeGreaterThan(0)
    expect(byAgent.every((change) => change.actor_principal_id === AGENT)).toBe(true)

    const notMe = await allChanges("&exclude_actor=me")
    expect(notMe.length).toBe(all.length - all.filter((change) => change.actor_principal_id === "principal-alice").length)
    expect(notMe.some((change) => change.actor_principal_id === "principal-alice")).toBe(false)
    // `me` is the caller: the agent excluding itself sees only alice.
    const agentNotMe = await allChanges("&exclude_actor=me", agent.token)
    expect(agentNotMe.some((change) => change.actor_principal_id === AGENT)).toBe(false)

    const session = await allChanges("&session_id=s-1")
    expect(session.map((change) => change.op)).toEqual(["create"])
    expect(await allChanges(`&session_id=s-1&actor_id=principal-alice`)).toEqual([])
    // An id of another tenant, or one that does not exist, matches nothing and is not an error.
    expect(await allChanges("&actor_id=principal-bob")).toEqual([])
    expect(await allChanges("&actor_id=prn_does_not_exist")).toEqual([])
  })

  test("422: actor_id equal to exclude_actor (also through me), with a branch, and empty values", async () => {
    expect((await send("GET", `${SPACE}/changes?actor_id=${AGENT}&exclude_actor=${AGENT}`)).status).toBe(422)
    const viaMe = await send("GET", `${SPACE}/changes?actor_id=principal-alice&exclude_actor=me`)
    expect(viaMe.status).toBe(422)
    expect((await errorOf(viaMe))["field"]).toBe("exclude_actor")
    expect((await send("GET", `${SPACE}/activity?actor_id=me&exclude_actor=me`)).status).toBe(422)
    expect((await send("GET", `${SPACE}/changes?branch=nope&session_id=s-1`)).status).toBe(422)
    expect((await send("GET", `${SPACE}/changes?session_id=`)).status).toBe(422)
    expect((await send("GET", `${SPACE}/changes?actor_id=`)).status).toBe(422)
  })

  test("activity: display names on actors, and the same filters", async () => {
    const all = await ok<Activity>(await send("GET", `${SPACE}/activity`))
    expect(all.data.find((actor) => actor.principal_id === AGENT)).toMatchObject({ display_name: "builder@wt-b", change_count: 3, conflicts: 0 })
    expect(all.data.find((actor) => actor.principal_id === "principal-alice")).toMatchObject({ display_name: null, change_count: 1 })
    expect(all.conflicts).toBe(0)

    const others = await ok<Activity>(await send("GET", `${SPACE}/activity?exclude_actor=me`))
    expect(others.data.map((actor) => actor.principal_id)).toEqual([AGENT])
    const only = await ok<Activity>(await send("GET", `${SPACE}/activity?actor_id=principal-alice`))
    expect(only.data.map((actor) => actor.principal_id)).toEqual(["principal-alice"])
    const session = await ok<Activity>(await send("GET", `${SPACE}/activity?session_id=s-1`))
    expect(session.data).toHaveLength(1)
    expect(session.data[0]?.files.map((file) => file.path)).toEqual(["/d.md"])
    // The request log has no session: conflicts are not counted with session_id.
    expect(session.conflicts).toBeUndefined()
    expect(session.data[0]?.conflicts).toBeUndefined()
  })
})

describe("G4: require If-Match for agents", () => {
  async function requireIfMatch(on: boolean): Promise<void> {
    const space = await ok<{ require_if_match_for_agents: boolean }>(await send("PATCH", SPACE, { require_if_match_for_agents: on }))
    expect(space.require_if_match_for_agents).toBe(on)
  }

  test("false by default; only the owner can change it; every member sees it", async () => {
    expect((await ok<{ require_if_match_for_agents: boolean }>(await send("GET", SPACE))).require_if_match_for_agents).toBe(false)
    const denied = await send("PATCH", SPACE, { require_if_match_for_agents: true }, carol.token)
    expect(denied.status).toBe(403)
    expect((await errorOf(denied))["field"]).toBe("require_if_match_for_agents")
    expect((await send("PATCH", SPACE, { require_if_match_for_agents: true }, agent.token)).status).toBe(403)
    await requireIfMatch(true)
    expect((await ok<{ require_if_match_for_agents: boolean }>(await send("GET", SPACE, undefined, agent.token))).require_if_match_for_agents).toBe(true)
    expect((await ok<{ require_if_match_for_agents: boolean }>(await send("GET", SPACE, undefined, carol.token))).require_if_match_for_agents).toBe(true)
    await requireIfMatch(false)
    expect((await ok<{ require_if_match_for_agents: boolean }>(await send("GET", SPACE))).require_if_match_for_agents).toBe(false)
  })

  test("an agent overwriting without If-Match gets 428 on PUT, PATCH, batch put and revert; with If-Match it writes", async () => {
    const first = await files.write("/shared.md", "one\n")
    await files.write("/shared.md", "two\n")
    await requireIfMatch(true)

    const put = await files.put("/shared.md", "agent\n", {}, agent.token)
    expect(put.status).toBe(428)
    expect(await errorOf(put)).toMatchObject({ code: "precondition_required", status: 428, field: "If-Match", retryable: false })
    expect((await files.patch("/shared.md", [{ old_text: "two", new_text: "agent" }], {}, agent.token)).status).toBe(428)
    const batch = await ok<{ data: { status: number; error?: { code: string } }[] }>(
      await files.batch([{ op: "put", path: "/shared.md", content: "agent\n" }, { op: "put", path: "/batch-new.md", content: "new\n" }], {}, agent.token),
    )
    expect(batch.data.map((item) => item.status)).toEqual([428, 201])
    expect(batch.data[0]?.error?.code).toBe("precondition_required")
    const revert = await send("POST", `/v2/entries/${first.entry.id}/revert`, { version_id: first.version_id }, agent.token)
    expect(revert.status).toBe(428)
    // Nothing was written by the refused requests.
    expect(await (await files.get("/shared.md")).text()).toBe("two\n")

    const etag = await etagOf("/shared.md")
    expect((await files.put("/shared.md", "agent\n", { "if-match": etag }, agent.token)).status).toBe(200)
    expect((await files.patch("/shared.md", [{ old_text: "agent", new_text: "agent2" }], { "if-match": await etagOf("/shared.md") }, agent.token)).status).toBe(200)
    expect((await files.put("/shared.md", "star\n", { "if-match": "*" }, agent.token)).status).toBe(200)
    expect((await send("POST", `/v2/entries/${first.entry.id}/revert`, { version_id: first.version_id }, agent.token, { "if-match": await etagOf("/shared.md") })).status)
      .toBe(200)
  })

  test("creating is not affected; people and admins are not affected; off again restores last-write-wins", async () => {
    await files.write("/shared.md", "one\n")
    await requireIfMatch(true)
    expect((await files.put("/new.md", "created\n", {}, agent.token)).status).toBe(201)
    expect((await files.put("/new2.md", "created\n", { "if-none-match": "*" }, agent.token)).status).toBe(201)
    expect((await files.put("/shared.md", "carol\n", {}, carol.token)).status).toBe(200)
    expect((await files.put("/shared.md", "alice\n")).status).toBe(200)
    // A deletion is not an overwrite.
    expect((await files.remove("/new2.md", {}, agent.token)).status).toBe(200)
    await requireIfMatch(false)
    expect((await files.put("/shared.md", "agent\n", {}, agent.token)).status).toBe(200)
  })

  test("a branch write over an existing file needs If-Match too; a new path on the branch does not", async () => {
    await files.write("/shared.md", "main\n")
    await requireIfMatch(true)
    const branch = await ok<{ id: string }>(await send("POST", `${SPACE}/branches`, { name: "agent-work" }, agent.token), 201)
    const onBranch = (path: string, headers: Readonly<Record<string, string>> = {}): Promise<Response> => Promise.resolve(app.request(
      `${SPACE}/files?path=${encodeURIComponent(path)}&branch=${branch.id}`,
      { method: "PUT", headers: keyHeaders(agent.token, { "content-type": "text/markdown", ...headers }), body: "branch\n" },
    ))
    const refused = await onBranch("/shared.md")
    expect(refused.status, await refused.clone().text()).toBe(428)
    expect((await onBranch("/branch-only.md")).status).toBeLessThan(300)
    expect((await onBranch("/branch-only.md")).status).toBe(428)
    expect((await onBranch("/shared.md", { "if-match": "*" })).status).toBeLessThan(300)
  })

  test("conflicts: 412 and 428 answers are counted overall and per actor; an actor with only conflicts is listed", async () => {
    await ok(await send("PATCH", `/v2/principals/${AGENT}`, { display_name: "builder@wt-b" }))
    await files.write("/shared.md", "one\n")
    await requireIfMatch(true)
    expect((await files.put("/shared.md", "x\n", {}, agent.token)).status).toBe(428)
    expect((await files.put("/shared.md", "x\n", {}, agent.token)).status).toBe(428)
    expect((await files.put("/shared.md", "x\n", { "if-match": "\"ver_stale\"" }, agent.token)).status).toBe(412)
    expect((await files.put("/shared.md", "x\n", { "if-match": "\"ver_stale\"" }, carol.token)).status).toBe(412)
    await flushRequestLogs()

    const activity = await ok<Activity>(await send("GET", `${SPACE}/activity`))
    expect(activity.conflicts).toBe(4)
    expect(activity.data.find((actor) => actor.principal_id === AGENT)).toMatchObject({
      display_name: "builder@wt-b", change_count: 0, conflicts: 3, files: [],
    })
    expect(activity.data.find((actor) => actor.principal_id === "principal-carol")).toMatchObject({ change_count: 0, conflicts: 1 })
    expect(activity.data.find((actor) => actor.principal_id === "principal-alice")).toMatchObject({ change_count: 1, conflicts: 0 })

    const others = await ok<Activity>(await send("GET", `${SPACE}/activity?exclude_actor=${AGENT}`))
    expect(others.conflicts).toBe(1)
    expect(others.data.some((actor) => actor.principal_id === AGENT)).toBe(false)
    expect((await ok<Activity>(await send("GET", `${SPACE}/activity?actor_id=${AGENT}`))).conflicts).toBe(3)
    // Another Space of the same tenant has none.
    const other = await ok<{ id: string }>(await send("POST", "/v2/spaces", { name: "Other" }), 201)
    expect((await ok<Activity>(await send("GET", `/v2/spaces/${other.id}/activity`))).conflicts).toBe(0)
  })

  test("conflicts: the count can use both partial indexes of the request log", async () => {
    const db = await openDb()
    try {
      await db.transaction(async (tx) => {
        // The live log's other indexes (its primary key leads with tenant) win on an empty table, so the plan is
        // checked on a copy of the table that has only the two conflict indexes, built from their real definitions.
        // With sequential scans priced out, the copy can be read through them only when the statement is two arms.
        await tx.exec("CREATE TEMP TABLE conflict_plan_logs (LIKE api_request_logs) ON COMMIT DROP")
        const definitions = (await tx.query<{ readonly definition: string }>(
          "SELECT pg_get_indexdef(indexrelid) AS definition FROM pg_index WHERE indexrelid IN ('api_request_logs_412_ix'::regclass, 'api_request_logs_428_ix'::regclass)",
        )).rows.map((row) => row.definition)
        expect(definitions).toHaveLength(2)
        for (const definition of definitions) {
          await tx.exec(definition.replace(/ ON [^ ]*api_request_logs /u, " ON conflict_plan_logs ").replace(/api_request_logs_(4\d\d)_ix/u, "conflict_plan_logs_$1_ix"))
        }
        await tx.exec("ANALYZE conflict_plan_logs")
        await tx.exec("SET LOCAL enable_seqscan = off")
        const params = ["t", "s", "2026-12-01T00:00:00Z", "p"]
        const plan = async (sql: string): Promise<string> =>
          (await tx.query<{ readonly "QUERY PLAN": string }>(`EXPLAIN ${sql.replace("FROM api_request_logs", "FROM conflict_plan_logs")}`, params))
            .rows.map((row) => row["QUERY PLAN"]).join("\n")
        const ored = await plan(conflictCountSql(["principal_id <> $4"]))
        for (const index of REQUEST_LOG_CONFLICT_INDEXES) expect(ored, ored).toContain(index.replace("api_request_logs", "conflict_plan_logs"))
        // The `IN` list the reader used before reaches neither.
        const listed = await plan(conflictCountSql(["principal_id <> $4"]).replace("(status = 412 OR status = 428)", "status IN (412, 428)"))
        expect(listed, listed).not.toMatch(/conflict_plan_logs_4\d\d_ix|Bitmap Index Scan/u)
      })
    } finally {
      await db.close()
    }
  })
})
