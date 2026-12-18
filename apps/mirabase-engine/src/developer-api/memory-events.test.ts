import { afterEach, describe, expect, test } from "vitest"

import type { ExtractionResult, FactExtractor } from "../adapters/llm.js"
import { withEngineTenant } from "../engine.js"
import { processUntilIdle } from "../ingest.js"
import { distillationReply, promptEvent, scriptedClassifier, textParsers } from "../ingest/distill-test-support.js"
import { eraseFacts } from "../cloud-api/memory-governance.js"
import { moveEntryAcrossSpaces } from "../entries/entry-space-move.js"
import { ingestFacts } from "../memory/facts.js"
import { recordRoundTrips, statementsOf, type RoundTrip } from "../testing/round-trips.js"
import { keyHeaders } from "./api-key-test-support.js"
import { FILE_ENV } from "./file-test-support.js"
import { TREE_SPACE, TREE_TENANT } from "./tree-test-support.js"
import { createHook, deliver, openWebhookWorld, send, SPACE, type WebhookWorld } from "./webhook-test-support.js"

// Memory events (`MIRABASE_DEVELOPER_MEMORY_EVENTS`, core migration `memory-change-events`): the change feed and
// webhooks report when a memory in a Space is created, updated, confirmed or forgotten, with ids and the memory's kind
// only, never its text. Real routes, keys, database and worker; the distillation model is scripted. Alice owns the
// Space and is a tenant admin; carol is an editor.

const EVENTS_ON = {
  ...FILE_ENV,
  MIRABASE_AUTO_SUMMARIZE: "off",
  MIRABASE_AUTO_CLASSIFY_DELAY_SECONDS: "0",
  MIRABASE_AUTO_DISTILL_DELAY_SECONDS: "0",
  MIRABASE_DEVELOPER_MEMORY_EVENTS: "on",
}
const MEMORY_OPS = "memory_created,memory_updated,memory_confirmed,memory_forgotten"
const FIRST = "周六上午我把旧机房的备份磁带搬去了北郊仓库"
const SECOND = "下周一要核对恢复手册的第三步"
const NOTE = `${FIRST}。\n${SECOND}。`
const DID = `做过：${FIRST}`
const TODO = `要做：${SECOND}`

const distiller: FactExtractor = {
  configured: true,
  extractFacts: (prompt: string): Promise<ExtractionResult> =>
    Promise.resolve({ kind: "generated", json: distillationReply(prompt.replace(/"text":"[^"\\]*\\n/u, "\"text\":\"")) }),
}

type Change = {
  readonly seq: number
  readonly op: string
  readonly entry_id: string
  readonly path?: string
  readonly actor_principal_id?: string
  readonly event_id?: string
  readonly memory_id?: string
  readonly memory_ref?: string
  readonly memory_kind?: string
}
type Feed = { readonly data: readonly Change[]; readonly cursor: string; readonly has_more: boolean }

let world: WebhookWorld | undefined

afterEach(async () => {
  await world?.fixture.close()
  world = undefined
})

async function open(env: Readonly<Record<string, string>> = EVENTS_ON, model: FactExtractor = distiller): Promise<WebhookWorld> {
  world = await openWebhookWorld({
    engineEnv: env, fixture: { parsers: textParsers(), classifier: scriptedClassifier() }, engineOverrides: { distiller: model },
  })
  return world
}

async function ok<T>(response: Response, status = 200): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(status)
  return await response.json() as T
}

async function settle(w: WebhookWorld): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await processUntilIdle(w.fixture.engine)
    const waiting = await w.fixture.admin.query(
      "UPDATE jobs SET run_after = now() WHERE stage = 'distill' AND status = 'queued' AND run_after > now() RETURNING id",
    )
    if (waiting.rows.length === 0) break
  }
}

/** Every change from the start of the feed, as this token reads it. */
async function changes(w: WebhookWorld, ops?: string, token = w.admin.token): Promise<readonly Change[]> {
  const head = await ok<Feed>(await send(w, "GET", `${SPACE}/changes`, undefined, token))
  const out: Change[] = []
  let cursor = head.cursor.replace(/\.\d+$/u, ".0")
  for (;;) {
    const page = await ok<Feed>(await send(w, "GET", `${SPACE}/changes?cursor=${cursor}${ops === undefined ? "" : `&ops=${ops}`}`, undefined, token))
    out.push(...page.data)
    cursor = page.cursor
    if (!page.has_more) return out
  }
}

async function memoryEvents(w: WebhookWorld, token = w.admin.token): Promise<readonly Change[]> {
  return changes(w, MEMORY_OPS, token)
}

/** Ingests the note as a writer without `memory:confirm`, so its two facts are candidates. */
async function ingestNote(w: WebhookWorld, token: string): Promise<string> {
  const receipt = await ok<{ entry_id: string }>(await send(w, "POST", `${SPACE}/ingest`, { kind: "text", text: NOTE }, token), 202)
  await settle(w)
  return receipt.entry_id
}

async function factId(w: WebhookWorld, statement: string): Promise<string> {
  const id = (await w.fixture.admin.query<{ id: string }>("SELECT id FROM facts WHERE statement = $1 ORDER BY id LIMIT 1", [statement])).rows[0]?.id
  if (id === undefined) throw new Error(`no fact: ${statement}`)
  return id
}

const memoryPath = (id: string): string => `/v2/memories/${encodeURIComponent(id)}`

function only(list: readonly Change[], op: string, memoryId: string): readonly Change[] {
  return list.filter((change) => change.op === op && change.memory_id === memoryId)
}

describe("off by default", () => {
  test("no memory event is written, and ops naming one is refused", async () => {
    const w = await open({ ...EVENTS_ON, MIRABASE_DEVELOPER_MEMORY_EVENTS: "off" })
    const writer = await w.fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read", "knowledge:write"] })
    await ingestNote(w, writer.token)
    const id = await factId(w, DID)
    await ok(await send(w, "POST", `${memoryPath(id)}/review`, { decision: "confirm" }))
    await ok(await send(w, "DELETE", memoryPath(await factId(w, TODO))))
    const written = await w.fixture.admin.query("SELECT 1 FROM space_change_events WHERE op LIKE 'memory%'")
    expect(written.rows).toEqual([])
    expect((await send(w, "GET", `${SPACE}/changes?ops=memory_created`)).status).toBe(422)
    expect((await send(w, "POST", `${SPACE}/webhooks`, { url: "https://hooks.example.com/m", ops: ["memory_forgotten"] })).status).toBe(422)
  })

  test("an erase reads no more of the feed than the erased memory's entry, through the memory events' own index", async () => {
    const w = await open({ ...EVENTS_ON, MIRABASE_DEVELOPER_MEMORY_EVENTS: "off" })
    const entryId = await ingestNote(w, w.admin.token)
    const todo = await factId(w, TODO)
    const recorder = recordRoundTrips()
    let trips: readonly RoundTrip[]
    try {
      trips = (await recorder.during(async () => ok(await send(w, "DELETE", `${memoryPath(todo)}?mode=erase`)))).trips
    } finally {
      recorder.stop()
    }
    // The one statement of the erase that reads the feed: it takes the erased memory's id off events written while
    // memory events were on.
    const feed = statementsOf(trips).filter((sql) => sql.includes("space_change_events"))
    expect(feed).toHaveLength(1)
    // The test tables are small enough for a sequential scan to look cheapest; with it ruled out, the plan shows the
    // index the statement can use. The entry index (`path IS NOT NULL`) cannot serve it, and the primary key only by
    // reading every event of the tenant.
    await w.fixture.admin.query("SET enable_seqscan = off")
    try {
      const plan = (await w.fixture.admin.query<{ "QUERY PLAN": unknown }>(`EXPLAIN (FORMAT JSON) ${feed[0] ?? ""}`, [TREE_TENANT, [entryId], [todo]])).rows[0]
      const text = JSON.stringify(plan)
      expect(text).toContain("space_change_events_memory_ix")
      expect(text).not.toContain("Seq Scan")
    } finally {
      await w.fixture.admin.query("RESET enable_seqscan")
    }
  })
})

describe("distilled memories", () => {
  test("created, confirmed, forgotten, restored and erased: one event each, with ids and kind and never the text", async () => {
    const w = await open()
    const writer = await w.fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read", "knowledge:write"] })
    const entryId = await ingestNote(w, writer.token)
    const did = await factId(w, DID)
    const todo = await factId(w, TODO)

    const created = await memoryEvents(w)
    expect(created.map((change) => [change.op, change.memory_id, change.memory_kind, change.entry_id])).toEqual(expect.arrayContaining([
      ["memory_created", did, "experience", entryId], ["memory_created", todo, "task", entryId],
    ]))
    expect(created).toHaveLength(2)
    for (const change of created) expect(change.event_id).toBe(`${TREE_SPACE}:${String(change.seq)}`)
    // The feed without `ops` stays as it was: content events only.
    expect((await changes(w)).every((change) => !change.op.startsWith("memory_"))).toBe(true)

    await ok(await send(w, "POST", `${memoryPath(did)}/review`, { decision: "confirm" }))
    await ok(await send(w, "DELETE", memoryPath(todo)))
    await ok(await send(w, "POST", `${memoryPath(todo)}/restore`))
    await ok(await send(w, "DELETE", `${memoryPath(did)}?mode=erase`))

    const all = await memoryEvents(w)
    // Forgotten, then restored: the forget names the memory by `memory_ref` only, the restore by its id again (see
    // "ids of memories forgotten or erased").
    const todoRef = only(created, "memory_created", todo)[0]?.memory_ref
    expect(all.filter((change) => change.op === "memory_forgotten" && change.memory_ref === todoRef)).toHaveLength(1)
    expect(only(all, "memory_updated", todo)).toEqual([expect.objectContaining({ memory_ref: todoRef })])
    // Erased for good: its events name the memory by `memory_ref` only (see "ids of memories erased for good").
    const didRef = only(created, "memory_created", did)[0]?.memory_ref
    const ofDid = (op: string) => all.filter((change) => change.op === op && change.memory_ref === didRef)
    expect(ofDid("memory_confirmed")).toHaveLength(1)
    expect(ofDid("memory_confirmed")[0]?.actor_principal_id).toBe("principal-alice")
    expect(ofDid("memory_forgotten")).toHaveLength(1)
    // Ids and kinds only: neither the statements nor the quotes they came from. (The scripted model names its facts
    // after their quotes, so the ids are left out of this check; a memory id is the one `/v2/memories` returns.)
    expect(JSON.stringify(all)).not.toMatch(new RegExp(`${DID}|${TODO}`, "u"))
    const text = JSON.stringify(all.map(({ memory_id: _id, ...rest }) => rest))
    for (const words of [FIRST, SECOND, DID, TODO]) expect(text).not.toContain(words)
  })

  test("writing the same facts again changes nothing and writes no event", async () => {
    const w = await open()
    await ingestNote(w, w.admin.token)
    const before = await memoryEvents(w)
    const rows = (await w.fixture.admin.query<{ id: string; kind: string; statement: string; status: string; review_state: string | null; sources: { rawEventId: string }[] }>(
      "SELECT id, kind, statement, status, review_state, sources FROM facts WHERE statement = ANY($1::text[]) ORDER BY id", [[DID, TODO]],
    )).rows
    expect(rows).toHaveLength(2)
    await ingestFacts(withEngineTenant(w.fixture.engine, TREE_TENANT), rows.map((row) => ({
      id: row.id, kind: row.kind, statement: row.statement, status: row.status as "active", reviewState: row.review_state, sources: row.sources,
    })), { provenance: "manual" })
    expect(await memoryEvents(w)).toEqual(before)
  })

  test("a correction creates the replacement and updates the memory it closes", async () => {
    const w = await open()
    await ingestNote(w, w.admin.token)
    const did = await factId(w, DID)
    const replacement = await ok<{ id: string }>(await send(w, "POST", `${memoryPath(did)}/correct`, { text: "磁带其实搬去了南郊仓库" }))
    const all = await memoryEvents(w)
    expect(only(all, "memory_updated", did)).toHaveLength(1)
    expect(only(all, "memory_created", replacement.id)).toHaveLength(1)
  })

  test("webhooks deliver memory events only when subscribed to them", async () => {
    const w = await open()
    const plain = await createHook(w)
    const forgets = await createHook(w, { url: "https://hooks.example.com/forgets", ops: ["memory_forgotten"] })
    await ingestNote(w, w.admin.token)
    const todo = await factId(w, TODO)
    await ok(await send(w, "DELETE", memoryPath(todo)))
    for (let round = 0; round < 5 && await deliver(w) > 0; round += 1) { /* drain */ }
    const events = (id: string) => w.transport.sent.filter((request) => request.payload.webhook_id === id).flatMap((request) => request.payload.events)
    expect(events(plain.id).some((change) => change.op.startsWith("memory_"))).toBe(false)
    expect(events(forgets.id).map((change) => change.op)).toEqual(["memory_forgotten"])
    expect(events(forgets.id)[0]).toMatchObject({ memory_kind: "task", memory_ref: expect.stringMatching(/^[0-9a-f]{32}$/u) })
    // Forgotten at the user's request: the id, which can hold a slug of the memory, is not sent.
    expect(events(forgets.id)[0]).not.toHaveProperty("memory_id")
    expect(JSON.stringify(events(forgets.id))).not.toContain(todo)
  })
})

describe("ids of memories forgotten or erased", () => {
  // The scripted model, like the real one (`prompts/fact-extraction.ts`, `fact_<date>_<kind>_<slug>`), names each fact
  // after its text, so a distilled memory's id holds a slug of the memory. Forgetting or erasing the memory must take it
  // out of the feed, which keeps events for 90 days and sends them to webhooks.
  async function storedDetails(w: WebhookWorld): Promise<string> {
    const rows = (await w.fixture.admin.query<{ detail: unknown }>(
      "SELECT detail FROM space_change_events WHERE op LIKE 'memory%' ORDER BY seq",
    )).rows
    return JSON.stringify(rows.map((row) => row.detail))
  }

  test("an erase removes the id from every event of the memory; memory_ref ties them together", async () => {
    const w = await open()
    const writer = await w.fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read", "knowledge:write"] })
    await ingestNote(w, writer.token)
    const did = await factId(w, DID)
    const todo = await factId(w, TODO)
    expect(did).toContain(FIRST)
    await ok(await send(w, "POST", `${memoryPath(did)}/review`, { decision: "confirm" }))
    const before = await memoryEvents(w)
    const ref = only(before, "memory_created", did)[0]?.memory_ref ?? ""
    expect(ref).toMatch(/^[0-9a-f]{32}$/u)
    expect(only(before, "memory_confirmed", did)[0]?.memory_ref).toBe(ref)
    expect(only(before, "memory_created", todo)[0]?.memory_ref).not.toBe(ref)

    await ok(await send(w, "DELETE", `${memoryPath(did)}?mode=erase`))

    const after = await memoryEvents(w)
    const ofDid = after.filter((change) => change.memory_ref === ref)
    expect(ofDid.map((change) => change.op)).toEqual(["memory_created", "memory_confirmed", "memory_forgotten"])
    for (const change of ofDid) expect(change).not.toHaveProperty("memory_id")
    expect(ofDid[2]).toMatchObject({ memory_kind: "experience" })
    // The other memory of the entry keeps its id.
    expect(only(after, "memory_created", todo)).toHaveLength(1)
    expect(JSON.stringify(after)).not.toContain(FIRST)
    expect(await storedDetails(w)).not.toContain(FIRST)
    expect(await storedDetails(w)).toContain(SECOND)
  })

  test("a forget removes the id like an erase; restoring the memory names it again", async () => {
    const w = await open()
    await ingestNote(w, w.admin.token)
    const todo = await factId(w, TODO)
    expect(todo).toContain(SECOND)
    const ref = only(await memoryEvents(w), "memory_created", todo)[0]?.memory_ref ?? ""
    expect(ref).toMatch(/^[0-9a-f]{32}$/u)

    await ok(await send(w, "DELETE", memoryPath(todo)))

    const forgotten = (await memoryEvents(w)).filter((change) => change.memory_ref === ref)
    expect(forgotten.map((change) => change.op)).toEqual(["memory_created", "memory_forgotten"])
    for (const change of forgotten) expect(change).not.toHaveProperty("memory_id")
    expect(forgotten[1]).toMatchObject({ memory_kind: "task" })
    expect(await storedDetails(w)).not.toContain(SECOND)
    expect(await storedDetails(w)).toContain(FIRST)

    await ok(await send(w, "POST", `${memoryPath(todo)}/restore`))

    const restored = (await memoryEvents(w)).filter((change) => change.memory_ref === ref)
    expect(restored.map((change) => [change.op, change.memory_id])).toEqual([
      ["memory_created", undefined], ["memory_forgotten", undefined], ["memory_updated", todo],
    ])
  })

  test("a purge forgets the entry's memories and leaves none of their ids", async () => {
    const w = await open()
    const entryId = await ingestNote(w, w.admin.token)
    const refs = new Map((await memoryEvents(w)).map((change) => [change.memory_id ?? "", change.memory_ref ?? ""]))
    expect(refs.size).toBe(2)
    expect((await send(w, "DELETE", `/v2/entries/${entryId}`)).status).toBeLessThan(300)
    expect((await send(w, "POST", `/v2/entries/${entryId}/purge`)).status).toBe(202)
    await settle(w)
    const after = await memoryEvents(w)
    for (const ref of refs.values()) {
      expect(after.filter((change) => change.memory_ref === ref && change.op === "memory_forgotten")).toHaveLength(1)
    }
    expect(after.some((change) => change.memory_id !== undefined)).toBe(false)
    const stored = await storedDetails(w)
    for (const words of [FIRST, SECOND]) expect(stored).not.toContain(words)
  })

  test("the lifecycle sweep's erase, which writes no event, still removes the ids", async () => {
    const w = await open()
    await ingestNote(w, w.admin.token)
    const todo = await factId(w, TODO)
    await w.fixture.engine.db.transaction(async (tx) => {
      await eraseFacts(tx, TREE_TENANT, [todo], { memoryEvents: false })
    })
    const after = await memoryEvents(w)
    expect(after.filter((change) => change.op === "memory_forgotten")).toEqual([])
    expect(await storedDetails(w)).not.toContain(SECOND)
  })
})

describe("an entry moved to another Space", () => {
  test("its memories are retired in the Space they belonged to, not in the one it moved to", async () => {
    const w = await open()
    const entryId = await ingestNote(w, w.admin.token)
    const did = await factId(w, DID)
    const other = await ok<{ id: string }>(await send(w, "POST", "/v2/spaces", { name: "Other" }), 201)
    const moved = await moveEntryAcrossSpaces(withEngineTenant(w.fixture.engine, TREE_TENANT), {
      entryId, sourceCollectionId: TREE_SPACE, targetCollectionId: other.id,
    })
    expect(moved.kind).toBe("moved")
    expect(only(await memoryEvents(w), "memory_updated", did)).toHaveLength(1)
    const there = await ok<Feed>(await send(w, "GET", `/v2/spaces/${other.id}/changes?cursor=${
      (await ok<Feed>(await send(w, "GET", `/v2/spaces/${other.id}/changes`))).cursor.replace(/\.\d+$/u, ".0")
    }&ops=${MEMORY_OPS}`))
    expect(there.data.filter((change) => change.memory_id === did)).toEqual([])
  })
})

describe("trash", () => {
  test("trashing the entry suspends its memories, and restoring it brings them back: an update each way", async () => {
    const w = await open()
    const entryId = await ingestNote(w, w.admin.token)
    const did = await factId(w, DID)
    expect((await send(w, "DELETE", `/v2/entries/${entryId}`)).status).toBeLessThan(300)
    await settle(w)
    expect(only(await memoryEvents(w), "memory_updated", did)).toHaveLength(1)
    expect((await send(w, "POST", `/v2/entries/${entryId}/restore`)).status).toBeLessThan(300)
    await settle(w)
    expect(only(await memoryEvents(w), "memory_updated", did)).toHaveLength(2)
  })
})

describe("readers of file changes", () => {
  test("a branch's main_changed_paths does not count memory events", async () => {
    const w = await open()
    const writer = await w.fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read", "knowledge:write"] })
    await ingestNote(w, writer.token)
    const branch = await ok<{ id: string; main_changed_paths: number }>(await send(w, "POST", `${SPACE}/branches`, { name: "draft" }), 201)
    expect(branch.main_changed_paths).toBe(0)
    await ok(await send(w, "POST", `${memoryPath(await factId(w, DID))}/review`, { decision: "confirm" }))
    await ok(await send(w, "DELETE", memoryPath(await factId(w, TODO))))
    expect((await memoryEvents(w)).filter((change) => change.op === "memory_confirmed" || change.op === "memory_forgotten")).toHaveLength(2)
    const read = await ok<{ main_changed_paths: number }>(await send(w, "GET", `${SPACE}/branches/${branch.id}`))
    expect(read.main_changed_paths).toBe(0)
  })
})

describe("closing a memory's validity", () => {
  test("PATCH valid_to is an update of the memory", async () => {
    const w = await open()
    await ingestNote(w, w.admin.token)
    const did = await factId(w, DID)
    await ok(await send(w, "POST", `${memoryPath(did)}/review`, { decision: "confirm" }))
    await ok(await send(w, "PATCH", memoryPath(did), { valid_to: new Date(Date.now() + 60_000).toISOString() }))
    expect(only(await memoryEvents(w), "memory_updated", did)).toHaveLength(1)
  })
})

describe("a request to forget made in a conversation", () => {
  const PIN = "My PIN is 4321"
  const REQUEST = "Please forget my PIN"
  const YEAR = new Date().getUTCFullYear() + 1
  const at = (day: number, minute = 0) => `${String(YEAR)}-01-${String(day).padStart(2, "0")}T09:${String(minute).padStart(2, "0")}:00Z`
  // The script of `forget-request-scope.test.ts`: a PIN, and a request to forget it.
  const pinModel: FactExtractor = {
    configured: true,
    extractFacts: (prompt: string): Promise<ExtractionResult> => {
      const event = promptEvent(prompt)
      const facts: unknown[] = []
      if (event.text.includes(PIN)) {
        // Named the way the real model names facts (`fact_<date>_<kind>_<slug>`): the id holds the PIN.
        facts.push({
          id: `fact_${String(YEAR)}0101_profile_user_pin_is_4321`, kind: "profile", statement: "User's PIN is 4321.", status: "active",
          sources: [{ rawEventId: event.id, quote: PIN }],
        })
      }
      if (event.text.includes(REQUEST)) {
        facts.push({
          id: "forget_pin", kind: "directive", statement: "User asked to forget their PIN.", status: "active", validFrom: at(5),
          predicate: { name: "forget", subject: "user", object: "PIN", category: "attribute", cardinality: "single" },
          polarity: "positive", modality: "stated", explicitness: "explicit",
          sources: [{ rawEventId: event.id, quote: REQUEST }],
        })
      }
      return Promise.resolve({ kind: "generated", json: JSON.stringify({ memoryFacts: facts, episodeRelations: [] }) })
    },
  }

  async function talk(w: WebhookWorld, day: number, text: string, token = w.admin.token): Promise<void> {
    const response = await w.app.request(`${SPACE}/ingest`, {
      method: "POST", headers: keyHeaders(token),
      body: JSON.stringify({
        kind: "conversation", session_id: `s-${String(day)}`,
        messages: [{ role: "user", content: `${text}.`, timestamp: at(day) }, { role: "assistant", content: "Noted.", timestamp: at(day, 1) }],
      }),
    })
    expect(response.status, await response.clone().text()).toBe(202)
    await settle(w)
  }

  async function pinRef(w: WebhookWorld): Promise<{ readonly id: string; readonly ref: string }> {
    const id = (await w.fixture.admin.query<{ id: string }>("SELECT id FROM facts WHERE kind = 'profile'")).rows[0]?.id ?? ""
    expect(id).toContain("4321")
    const ref = only(await memoryEvents(w), "memory_created", id)[0]?.memory_ref ?? ""
    expect(ref).toMatch(/^[0-9a-f]{32}$/u)
    return { id, ref }
  }

  async function storedDetails(w: WebhookWorld): Promise<string> {
    return JSON.stringify((await w.fixture.admin.query<{ detail: unknown }>("SELECT detail FROM space_change_events WHERE op LIKE 'memory%'")).rows)
  }

  test("forgets what it covers like an erase: memory_forgotten and the earlier events keep memory_ref only", async () => {
    const w = await open({ ...EVENTS_ON, MIRABASE_MEMORY_EVIDENCE: "on", MIRABASE_MEMORY_DIRECTIVES: "apply" }, pinModel)
    const forgets = await createHook(w, { url: "https://hooks.example.com/forgets", ops: ["memory_forgotten"] })
    await talk(w, 1, PIN)
    const pin = await pinRef(w)
    await talk(w, 5, REQUEST)
    const ids = (await w.fixture.admin.query<{ id: string; kind: string; status: string }>(
      "SELECT id, kind, status FROM facts WHERE kind IN ('profile', 'directive') ORDER BY kind",
    )).rows
    const directive = ids.find((row) => row.kind === "directive")?.id ?? ""
    expect(ids.find((row) => row.kind === "profile")?.status).toBe("deleted")
    const all = await memoryEvents(w)
    expect(only(all, "memory_created", directive)).toEqual([expect.objectContaining({ memory_kind: "directive" })])
    const ofPin = all.filter((change) => change.memory_ref === pin.ref)
    expect(ofPin.map((change) => change.op)).toEqual(["memory_created", "memory_forgotten"])
    for (const change of ofPin) expect(change).not.toHaveProperty("memory_id")
    expect(ofPin[1]).toMatchObject({ memory_kind: "profile" })
    expect(JSON.stringify(all)).not.toContain("4321")
    expect(await storedDetails(w)).not.toContain("4321")
    // A webhook subscribed to forgets only never saw the id, and is not sent it now.
    for (let round = 0; round < 5 && await deliver(w) > 0; round += 1) { /* drain */ }
    const sent = w.transport.sent.filter((request) => request.payload.webhook_id === forgets.id).flatMap((request) => request.payload.events)
    expect(sent.map((change) => change.op)).toEqual(["memory_forgotten"])
    expect(JSON.stringify(sent)).not.toContain("4321")
  })

  test("undoing the request names the memory again with memory_updated", async () => {
    const w = await open({ ...EVENTS_ON, MIRABASE_MEMORY_EVIDENCE: "on", MIRABASE_MEMORY_DIRECTIVES: "apply" }, pinModel)
    await talk(w, 1, PIN)
    const pin = await pinRef(w)
    await talk(w, 5, REQUEST)
    const directive = (await w.fixture.admin.query<{ id: string }>("SELECT id FROM facts WHERE kind = 'directive'")).rows[0]?.id ?? ""
    await ok(await send(w, "POST", `/v2/forget-requests/${encodeURIComponent(directive)}/undo`))
    const ofPin = (await memoryEvents(w)).filter((change) => change.memory_ref === pin.ref)
    expect(ofPin.map((change) => [change.op, change.memory_id])).toEqual([
      ["memory_created", undefined], ["memory_forgotten", undefined], ["memory_updated", pin.id],
    ])
  })

  test("a memory already withdrawn by an earlier request is not forgotten again by the next one", async () => {
    const w = await open({ ...EVENTS_ON, MIRABASE_MEMORY_EVIDENCE: "on", MIRABASE_MEMORY_DIRECTIVES: "apply" }, pinModel)
    // Said by a writer without `memory:confirm`: the PIN is a candidate, which a request withdraws without retiring.
    const writer = await w.fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read", "knowledge:write"] })
    await talk(w, 1, PIN, writer.token)
    const pin = (await w.fixture.admin.query<{ id: string; status: string; review_state: string | null }>(
      "SELECT id, status, review_state FROM facts WHERE kind = 'profile'",
    )).rows[0]
    expect(pin).toMatchObject({ status: "deleted", review_state: "pending" })
    const { ref } = await pinRef(w)
    const forgotten = async () => (await memoryEvents(w)).filter((change) => change.op === "memory_forgotten" && change.memory_ref === ref)
    await talk(w, 5, REQUEST)
    expect(await forgotten()).toHaveLength(1)
    await talk(w, 6, REQUEST)
    const directives = (await w.fixture.admin.query("SELECT id FROM facts WHERE kind = 'directive' AND status <> 'deleted'")).rows
    expect(directives).toHaveLength(2)
    expect(await forgotten()).toHaveLength(1)
    expect(JSON.stringify(await memoryEvents(w))).not.toContain("4321")
  })
})

describe("memories written into the Space", () => {
  test("a project memory is created and forgotten; an agent's private memory writes no event", async () => {
    const w = await open()
    const project = await ok<{ id: string }>(await send(w, "POST", "/v2/memories", {
      scope: "project", space_id: TREE_SPACE, kind: "preference", text: "Chapters are written in the first person.",
    }), 201)
    const ref = only(await memoryEvents(w), "memory_created", project.id)[0]?.memory_ref ?? ""
    expect(ref).toMatch(/^[0-9a-f]{32}$/u)
    await ok(await send(w, "DELETE", memoryPath(project.id)))
    await ok(await send(w, "POST", `${memoryPath(project.id)}/restore`))
    const all = await memoryEvents(w)
    // Forgotten like a distilled memory: by `memory_ref` only, until the restore names it again.
    expect(all.filter((change) => change.memory_ref === ref).map((change) => [change.op, change.memory_id, change.entry_id, change.memory_kind])).toEqual([
      ["memory_created", undefined, project.id, "preference"],
      ["memory_forgotten", undefined, project.id, "preference"],
      ["memory_updated", project.id, project.id, "preference"],
    ])
    expect(JSON.stringify(all)).not.toContain("first person")

    await w.fixture.admin.query(
      "UPDATE principals SET roles = ARRAY['agent'], capabilities = ARRAY['knowledge:read', 'knowledge:write'] WHERE id = 'principal-agent'",
    )
    await w.fixture.admin.query(
      "INSERT INTO space_acl (tenant, space_id, principal_id, role, write_mode) VALUES ($1, $2, 'principal-agent', 'editor', 'direct')",
      [TREE_TENANT, TREE_SPACE],
    )
    const agent = await w.fixture.seedKey({ principalId: "principal-agent", capabilities: ["knowledge:read", "knowledge:write"] })
    const own = await ok<{ id: string }>(await send(w, "POST", "/v2/memories", {
      scope: "agent", space_id: TREE_SPACE, kind: "progress", text: "Drafted chapter twelve.",
    }, agent.token), 201)
    expect((await memoryEvents(w)).some((change) => change.memory_id === own.id || change.entry_id === own.id)).toBe(false)
  })
})
