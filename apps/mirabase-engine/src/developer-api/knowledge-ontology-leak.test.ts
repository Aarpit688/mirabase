import { afterEach, describe, expect, test } from "vitest"

import type { ExtractionResult, FactExtractor } from "../adapters/llm.js"
import { createApiKeyVerifier, createPgPrincipalDirectory, resolveAuthContext, type AuthServices } from "../access/auth/index.js"
import { processUntilIdle } from "../ingest.js"
import { promptEvent, scriptedClassifier, textParsers } from "../ingest/distill-test-support.js"
import { entityCard, entityClaims, findEntities } from "../ontology/card.js"
import { replaceEntryKnowledge, storedClaimOf } from "../ontology/claims-store.js"
import { localKey } from "../ontology/local-key.js"
import { validateClaim } from "../ontology/validate.js"
import { viewerOf } from "../ontology/viewer.js"
import { PlannerCache } from "../recall/context-router/planner.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { EngineError } from "../engine-error.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { FILE_ENV } from "./file-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// "One confidential file" over every knowledge endpoint and MCP tool, with typed knowledge in it (design
// ontology design P0b, sections 9.9 and 9.11). Real routes, keys, database and worker. For each way a caller is
// narrowed (a Space-narrowed key, a member with a read root, a key with a metadata scope), everything the caller reads is
// recorded, then a confidential file is written that the caller cannot read: a document whose memory fact and typed
// claims name the same contract (same contract number) and the same person as the public file, with a conflicting
// expiry date, a second responsible person and a secret amount. Everything the caller reads afterwards must be
// identical: the knowledge map, items (facts, tables, attention, search by meaning), an item by id, the aggregate,
// INDEX.md, the entity list and every entity detail, the MCP tool list and the four knowledge tools, and the typed
// reads built from the caller's own credentials (card, claims, lookup by name, the hidden typed ids as 404). A full
// reader sees the conflict, so the hidden rows were there.

const ENV = {
  ...FILE_ENV,
  MIRABASE_KNOWLEDGE_MAP: "on",
  MIRABASE_KNOWLEDGE_ONTOLOGY: "on",
  // Two reads are compared byte for byte: a deadline skip on a loaded machine must not make them differ.
  MIRABASE_CONTEXT_ENTITY_BUDGET_MS: "2000",
  MIRABASE_AUTO_SUMMARIZE: "off",
  MIRABASE_AUTO_CLASSIFY_DELAY_SECONDS: "0",
  MIRABASE_AUTO_DISTILL_DELAY_SECONDS: "0",
}

type Json = Record<string, unknown>

const SCRIPT: readonly (readonly [quote: string, id: string])[] = [
  ["采购合同 CY-001 到期日为 2026-06-30", "expiry"],
  ["张伟负责续签", "owner"],
  ["采购合同 CY-001 到期日为 2027-12-31，预算 9000417 元", "secret"],
]

const distiller: FactExtractor = {
  configured: true,
  extractFacts: (prompt: string): Promise<ExtractionResult> => {
    const event = promptEvent(prompt)
    const memoryFacts = SCRIPT.flatMap(([quote, id]) => !event.text.includes(quote) ? [] : [{
      id, kind: "decision", statement: quote, polarity: "positive", modality: "stated", explicitness: "explicit", sources: [{ rawEventId: event.id, quote }],
    }])
    return Promise.resolve({ kind: "generated", json: JSON.stringify({ memoryFacts, episodeRelations: [] }) })
  },
}

const CONTEXT_PLAN = { kind: "lookup", needs: [{ q: "采购合同 到期日 负责续签", src: ["knowledge"] }], entities: ["采购合同", "张伟", "王强"] }
const CONTEXT_TASK = "采购合同 CY-001 什么时候到期？谁负责续签？王强负责什么？"

type Opened = { readonly fixture: ApiKeyFixture; readonly app: ApiKeyFixture["app"]; readonly admin: SeededApiKey; readonly auth: AuthServices }
let opened: Opened | undefined

afterEach(async () => {
  await opened?.fixture.close()
  opened = undefined
})

async function open(): Promise<Opened> {
  const fixture = await createApiKeyFixture({
    engineEnv: ENV, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex(),
    parsers: textParsers(), classifier: scriptedClassifier(),
    engineOverrides: {
      distiller,
      // The planner names the contract and both people, so the entity route looks up the hidden name too.
      contextPlanner: {
        // A fresh cache on every read: a cache hit would show in `rules_fired` and differ between the two reads.
        configured: true, tiers: new Set(["standard", "deep"] as const), timeoutMs: 5000, model: "stub", get cache() { return new PlannerCache() },
        plan: () => Promise.resolve({ kind: "generated", json: JSON.stringify(CONTEXT_PLAN) }),
      },
      reranker: { model: "sync", rerank: (_query, candidates) => Promise.resolve(candidates.map((candidate) => ({ index: candidate.index, score: 0.9 }))) },
    },
  })
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  const auth: AuthServices = { verifier: createApiKeyVerifier(fixture.admin), directory: createPgPrincipalDirectory(fixture.admin) }
  opened = { fixture, app: fixture.appWithEnv(ENV), admin: await fixture.seedKey({ principalId: "principal-alice" }), auth }
  return opened
}

function send(at: Opened, method: string, route: string, body?: unknown, token = at.admin.token): Promise<Response> {
  return Promise.resolve(at.app.request(route, { method, headers: keyHeaders(token), ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
}

async function ok<T = Json>(response: Response, status = 200): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(status)
  return await response.json() as T
}

/**
 * Request ids, trace ids (also inside MCP text), timing and the token counts of a context pack differ per request;
 * everything else must be identical.
 */
function stable(value: unknown): unknown {
  const text = JSON.stringify(value).replace(/trc_[0-9a-f]+/gu, "trc").replace(/req_[0-9a-f]+/gu, "req")
  // A context pack's `tokens_used` counts its own random pack id, so it (and `unused_tokens`) differs per request.
  return JSON.parse(text, (key, inner: unknown) => (["request_id", "took_ms", "tokens_used", "unused_tokens"].includes(key) ? undefined : inner)) as unknown
}

async function write(at: Opened, path: string, text: string, options: { readonly space?: string; readonly metadata?: Json } = {}): Promise<{ entry: string; version: string; tenant: string }> {
  const query = `path=${encodeURIComponent(path)}${options.metadata === undefined ? "" : `&metadata=${encodeURIComponent(JSON.stringify(options.metadata))}`}`
  const response = await at.app.request(`/v2/spaces/${options.space ?? TREE_SPACE}/files?${query}`, {
    method: "PUT", headers: keyHeaders(at.admin.token, { "content-type": "text/markdown" }), body: text,
  })
  expect(response.status, await response.clone().text()).toBeLessThan(300)
  await processUntilIdle(at.fixture.engine)
  const entry = (await response.json() as { entry: { id: string } }).entry.id
  const row = (await at.fixture.admin.query<{ readonly tenant: string; readonly version: string }>(
    "SELECT tenant, current_version_id AS version FROM entries WHERE id = $1", [entry],
  )).rows[0]
  if (row === undefined) throw new Error("no entry")
  return { entry, version: row.version, tenant: row.tenant }
}

const CONTRACT_KEY = localKey({ identityKey: { kind: "contract_no", value: "CY-001" } })

/** What a contract file states as typed knowledge: the contract, its expiry date and who renews it. */
async function typed(at: Opened, file: { entry: string; version: string; tenant: string }, space: string, expiry: string, person: string): Promise<ReadonlyMap<string, string>> {
  const personKey = localKey({ name: person })
  const stored = (draft: Parameters<typeof validateClaim>[0], statement: string): ReturnType<typeof storedClaimOf> => {
    const check = validateClaim(draft)
    if (check.status !== "valid") throw new Error(JSON.stringify(check))
    return storedClaimOf(check.claim, { statement, evidence: [[{ entryId: file.entry, versionId: file.version, quote: statement, charStart: 0, charEnd: 4 }]] })
  }
  const written = await replaceEntryKnowledge(at.fixture.admin, {
    tenant: file.tenant, entryId: file.entry, spaceId: space, versionId: file.version, extractorKind: "contract",
    extractorVersion: "contract@1", extractionActivity: "ontology-contract@1", createdBy: "test",
    entities: [
      { type: "Contract", localKey: CONTRACT_KEY, displayName: "采购合同", keys: [{ kind: "contract_no", value: "CY-001" }], mentions: [{ surface: "采购合同", charStart: 0, charEnd: 4 }] },
      { type: "Person", localKey: personKey, displayName: person, mentions: [{ surface: person, charStart: 0, charEnd: person.length }] },
    ],
    claims: [
      stored({ subject: { type: "Contract", ref: CONTRACT_KEY }, predicate: "expiry_date", value: expiry }, `采购合同 到期日 ${expiry}`),
      stored({ subject: { type: "Person", ref: personKey }, predicate: "responsible_for", object: { type: "Contract", ref: CONTRACT_KEY }, qualifiers: { category: "续签" } }, `${person} 负责续签`),
    ],
  })
  return written.entityIds
}

const PUBLIC = "# 采购合同 CY-001\n\n采购合同 CY-001 到期日为 2026-06-30。\n张伟负责续签。\n"
const SECRET = "# 采购合同 CY-001 补充\n\n采购合同 CY-001 到期日为 2027-12-31，预算 9000417 元。\n王强负责续签。\n"
const HIDDEN = /9000417|2027-12-31|王强/u

type Rpc = { status: number; body: unknown }

async function rpc(at: Opened, token: string, method: string, params?: unknown): Promise<Rpc> {
  const response = await Promise.resolve(at.app.request("/mcp", {
    method: "POST", headers: keyHeaders(token), body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params === undefined ? {} : { params }) }),
  }))
  const text = await response.text()
  let body: unknown = text
  try { body = JSON.parse(text) as unknown } catch { /* not JSON: compared as text */ }
  return { status: response.status, body }
}

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try { return { ok: await run() } } catch (error) {
    if (error instanceof EngineError) return { error: { status: error.status, code: error.code, message: error.message, field: error.field } }
    throw error
  }
}

/** Everything a caller reads through every knowledge endpoint, the MCP tools and the typed reads, as one value. */
async function readAll(at: Opened, token: string, probes: { readonly contract: string; readonly hidden: readonly string[] }, space = TREE_SPACE): Promise<Json> {
  const base = `/v2/spaces/${space}`
  const body = async (method: string, route: string, payload?: unknown): Promise<unknown> => {
    const response = await send(at, method, route, payload, token)
    const parsed = response.headers.get("content-type")?.includes("json") === true ? await response.json() as unknown : await response.text()
    return stable({ status: response.status, body: parsed })
  }
  const facts = await send(at, "GET", `${base}/knowledge/items?limit=50&budget_tokens=8000`, undefined, token)
  const factIds = facts.status === 200 ? ((await facts.json()) as { data: { id: string }[] }).data.map((item) => item.id) : []
  const entities = await send(at, "GET", `${base}/knowledge/entities?limit=100`, undefined, token)
  const entityIds = entities.status === 200 ? ((await entities.json()) as { data: { id: string }[] }).data.map((item) => item.id) : []
  const out: Json = {
    map: await body("GET", `${base}/knowledge?view=full&budget_tokens=4000`),
    facts: await body("GET", `${base}/knowledge/items?limit=50&budget_tokens=8000`),
    tables: await body("GET", `${base}/knowledge/items?type=table&limit=50`),
    attention: await body("GET", `${base}/knowledge/items?type=attention&limit=50`),
    search: await body("GET", `${base}/knowledge/items?query=${encodeURIComponent("采购合同 到期日 负责续签")}&limit=20&budget_tokens=8000`),
    index: await body("GET", `${base}/files?path=${encodeURIComponent("/.mirabase/knowledge/INDEX.md")}`),
    entities: await body("GET", `${base}/knowledge/entities?limit=100`),
    entityByName: await body("GET", `${base}/knowledge/entities?limit=100&q=${encodeURIComponent("采购合同")}`),
  }
  for (const id of factIds) out[`item:${id}`] = await body("GET", `/v2/knowledge/items/${encodeURIComponent(id)}?view=evidence`)
  for (const id of entityIds) out[`entity:${id}`] = await body("GET", `/v2/knowledge/entities/${id}`)
  for (const [index, id] of probes.hidden.entries()) out[`entity-probe:${String(index)}`] = await body("GET", `/v2/knowledge/entities/${id}`)
  out["entity-unknown"] = await body("GET", "/v2/knowledge/entities/ent_00000000000000000000000000000000")
  // The Context Compiler with the entity route (design section 11): cards and passages, JSON and compact text.
  out["context"] = await body("POST", "/v2/retrieval/context", { task: CONTEXT_TASK, tier: "standard", render: "json" })
  out["context:compact"] = await body("POST", "/v2/retrieval/context", { task: CONTEXT_TASK, tier: "standard", render: "compact" })
  out["mcp:list"] = stable(await rpc(at, token, "tools/list"))
  out["mcp:map"] = stable(await rpc(at, token, "tools/call", { name: "mira.knowledge.map", arguments: { space_id: space } }))
  out["mcp:search"] = stable(await rpc(at, token, "tools/call", { name: "mira.knowledge.search", arguments: { space_id: space, query: "采购合同 到期日" } }))
  out["mcp:search-q"] = stable(await rpc(at, token, "tools/call", { name: "mira.knowledge.search", arguments: { space_id: space, q: "采购合同" } }))
  out["mcp:tables"] = stable(await rpc(at, token, "tools/call", { name: "mira.knowledge.search", arguments: { space_id: space, type: "table" } }))
  for (const id of factIds) out[`mcp:get:${id}`] = stable(await rpc(at, token, "tools/call", { name: "mira.knowledge.get", arguments: { id, view: "evidence" } }))
  // Typed reads, built from this caller's credentials exactly as a route would.
  const auth = await resolveAuthContext({ authorization: `Bearer ${token}` }, at.auth)
  const viewer = await viewerOf(at.fixture.admin, auth)
  out["typed:card"] = await failure(() => entityCard(at.fixture.admin, viewer, probes.contract, { includeHistory: true }))
  out["typed:claims"] = await failure(() => entityClaims(at.fixture.admin, viewer, probes.contract, { includeHistory: true }))
  for (const name of ["采购合同", "张伟", "王强"]) out[`typed:find:${name}`] = await failure(() => findEntities(at.fixture.admin, viewer, { name }))
  for (const [index, id] of probes.hidden.entries()) out[`typed:probe:${String(index)}`] = await failure(() => entityCard(at.fixture.admin, viewer, id))
  out["typed:unknown"] = await failure(() => entityCard(at.fixture.admin, viewer, "ent_00000000000000000000000000000000"))
  return out
}

/**
 * Writes the public file with its typed knowledge, reads everything as `token`, writes the confidential file with its
 * typed knowledge, reads again: identical, nothing of the secret. Hidden typed ids are probed both times (the first
 * time they do not exist yet, so the 404 of a hidden id is compared with the 404 of an unknown one).
 */
async function pairwise(at: Opened, token: string, publicFile: { entry: string; version: string; tenant: string }, secret: { readonly space: string; readonly path: string; readonly metadata?: Json }): Promise<void> {
  const publicIds = await typed(at, publicFile, TREE_SPACE, "2026-06-30", "张伟")
  const contract = publicIds.get(`Contract:${CONTRACT_KEY}`) ?? ""
  const placeholder = ["ent_11111111111111111111111111111111", "ent_22222222222222222222222222222222"]
  const before = await readAll(at, token, { contract, hidden: placeholder })
  expect(JSON.stringify(before)).toContain("2026-06-30")
  const file = await write(at, secret.path, SECRET, { space: secret.space, ...(secret.metadata === undefined ? {} : { metadata: secret.metadata }) })
  const hiddenIds = [...(await typed(at, file, secret.space, "2027-12-31", "王强")).values()]
  // The same ids map to the same keys in `before`: compare with the placeholders replaced.
  const after = await readAll(at, token, { contract, hidden: hiddenIds })
  const renamed = JSON.parse(hiddenIds.reduce((text, id, index) => text.split(id).join(placeholder[index] ?? id), JSON.stringify(after))) as Json
  expect(renamed).toEqual(before)
  // Values only: the lookup by the hidden name carries that name in its label.
  expect(JSON.stringify(Object.values(after))).not.toMatch(HIDDEN)

  // Positive control: the owner's typed card has both dates as a conflict and both responsible people.
  const ownerAuth = await resolveAuthContext({ authorization: `Bearer ${at.admin.token}` }, at.auth)
  const owner = await viewerOf(at.fixture.admin, ownerAuth)
  const card = await entityCard(at.fixture.admin, owner, contract)
  expect(card.conflicts).toBeGreaterThan(0)
  expect(JSON.stringify(card)).toMatch(/2027-12-31/u)
  expect(JSON.stringify(card)).toMatch(/王强/u)
  const pack = await ok(await send(at, "POST", "/v2/retrieval/context", { task: CONTEXT_TASK, tier: "standard", render: "json", space_ids: [...new Set([TREE_SPACE, secret.space])] }))
  expect(JSON.stringify(pack)).toMatch(/knowledge_entity[^]*2027-12-31/u)
}

describe("one confidential file over every knowledge endpoint and MCP tool (section 9.9)", () => {
  test("a Space-narrowed key", async () => {
    const at = await open()
    const publicFile = await write(at, "/contracts/cy-001.md", PUBLIC)
    const other = await ok<{ id: string }>(await send(at, "POST", "/v2/spaces", { name: "private" }), 201)
    const narrowed = await at.fixture.seedKey({ principalId: "principal-alice", allowedSpaceIds: [TREE_SPACE] })
    await pairwise(at, narrowed.token, publicFile, { space: other.id, path: "/contracts/cy-001-secret.md" })
  }, 120_000)

  test("a member with a read root", async () => {
    const at = await open()
    const publicFile = await write(at, "/contracts/cy-001.md", PUBLIC)
    await ok(await send(at, "PUT", `/v2/spaces/${TREE_SPACE}/members/principal-carol`, { role: "viewer", read_root: "/contracts" }))
    const carol = await at.fixture.seedKey({ principalId: "principal-carol", capabilities: ["knowledge:read"] })
    await pairwise(at, carol.token, publicFile, { space: TREE_SPACE, path: "/secret/cy-001-secret.md" })
  }, 120_000)

  test("a key with a metadata scope", async () => {
    const at = await open()
    const query = `path=${encodeURIComponent("/a/cy-001.md")}&metadata=${encodeURIComponent(JSON.stringify({ customer: "a" }))}`
    const put = await at.app.request(`/v2/spaces/${TREE_SPACE}/files?${query}`, { method: "PUT", headers: keyHeaders(at.admin.token, { "content-type": "text/markdown" }), body: PUBLIC })
    expect(put.status).toBeLessThan(300)
    await processUntilIdle(at.fixture.engine)
    const entry = (await put.json() as { entry: { id: string } }).entry.id
    const row = (await at.fixture.admin.query<{ readonly tenant: string; readonly version: string }>("SELECT tenant, current_version_id AS version FROM entries WHERE id = $1", [entry])).rows[0]
    if (row === undefined) throw new Error("no entry")
    const issued = await ok<{ token: string }>(await send(at, "POST", "/v2/api-keys", {
      actor_id: "principal-alice", name: "scoped", metadata_scope: { customer: "a" }, grant_capabilities: ["knowledge:read"],
    }), 201)
    await pairwise(at, issued.token, { entry, version: row.version, tenant: row.tenant }, { space: TREE_SPACE, path: "/b/cy-001-secret.md", metadata: { customer: "b" } })
  }, 120_000)
})
