import { afterAll, beforeAll, expect, test } from "vitest"

import { countContextTokens } from "../adapters/context-tokenizer.js"
import { DeveloperContextResponseSchema } from "../cloud-api/resources/developer-retrieval-contract.js"
import { processUntilIdle } from "../ingest.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture } from "./api-key-test-support.js"
import { FILE_ENV, fileClient, FILES } from "./file-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// A release handoff. Six legitimate status reports cover the date, only one file names the rollback owner,
// and one gives the alert threshold. All of them must earn their place in the same compact prompt.
// Fast uses real lexical retrieval. Standard and deep use a deterministic reranker and no external services.
const TASK = "What is the Quokka regional deployment launch date? Who owns rollback approval? What is the paging threshold?"
const TEAM = "col-operations"
const RESTRICTED = "col-restricted"
const REGIONAL = "col-regional"
const RECENT = "col-recent"
const REPORTS = ["Lisbon", "Quito", "Seoul", "Cairo", "Manila", "Accra"]
const OWNER = "/oncall.md"
const ALERT = "/paging.md"
let fixture: ApiKeyFixture
let app: ApiKeyFixture["app"]
let token: string
let expandedToken: string
let modelCalls: number
const pending = new Map<string, string>()
let ownerVersion: string
let alertVersion: string

beforeAll(async () => {
  modelCalls = 0
  fixture = await createApiKeyFixture({
    engineEnv: FILE_ENV, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex(),
    engineOverrides: {
      reranker: {
        model: "pool-test",
        async rerank(query, candidates) {
          modelCalls += 1
          return candidates.map(({ index, text }) => ({
            index, score: query.includes("launch") && text.includes("Monday") ? 0.96
              : query.includes("rollback") && text.includes("Rina") ? 0.74
                : query.includes("paging") && text.includes("840") ? 0.62 : 0.01,
          }))
        },
      },
    },
  })
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  for (const space of [TEAM, REGIONAL, RECENT, RESTRICTED]) {
    await fixture.admin.query("INSERT INTO collections (id, tenant, name, owner_principal_id) VALUES ($1, 'tenant-acme', $1, 'principal-alice')", [space])
  }
  const admin = await fixture.seedKey({ principalId: "principal-alice" })
  token = (await fixture.seedKey({ principalId: "principal-alice", allowedSpaceIds: [TREE_SPACE, TEAM] })).token
  expandedToken = (await fixture.seedKey({ principalId: "principal-alice", allowedSpaceIds: [TREE_SPACE, TEAM, REGIONAL, RECENT] })).token
  app = fixture.appWithEnv(FILE_ENV)
  const inSpace = (space: string) => fileClient(app, () => admin.token, FILES.replace(TREE_SPACE, space))
  const report = (city: string, hour: number) =>
    `The Quokka regional deployment launch date is Monday for ${city} at ${String(hour)} UTC. ` +
    "The local coordinator schedules dry runs, reviews the service dashboard, confirms the signed checklist and prepares a customer notice. ".repeat(4)
  for (const [index, city] of REPORTS.entries()) {
    await inSpace(TREE_SPACE).write(`/release/${city}.md`, report(city, index + 8))
  }
  // At 500 compact tokens fast takes twelve candidates. Regional notices alone can fill that window.
  for (let region = 1; region <= 15; region++) {
    await inSpace(REGIONAL).write(`/region/${String(region)}.md`, report(`zone ${String(region)}`, region))
  }
  const ops = inSpace(TEAM)
  const first = await ops.write(OWNER, "Dana owns rollback approval for the release.")
  await processUntilIdle(fixture.engine)
  ownerVersion = (await ops.write(OWNER, "Rina owns rollback approval for the release.", { "if-match": `"${first.version_id}"` })).version_id
  alertVersion = (await ops.write(ALERT, "The paging threshold is 840 errors per hour.")).version_id
  await inSpace(RESTRICTED).write("/internal.md", "PRIVATE-MARKER Quokka regional deployment launch date, rollback approval, paging threshold.")
  await processUntilIdle(fixture.engine)
  await fixture.admin.query("UPDATE space_change_events SET created_at = created_at - interval '30 days'")
  // These writes deliberately stay in the fresh text buffer. No worker runs after them.
  for (const [path, text] of [
    ["/deadline.md", "区域部署日期定在星期三。"],
    ["/rollback.md", "回滚审批负责人是小唐。"],
    ["/alert.md", "告警触发阈值为每分钟九次。"],
  ] as const) pending.set(path, (await inSpace(RECENT).write(path, text)).version_id)
})

afterAll(async () => { await fixture.close() })

async function context(task: string, tier: "fast" | "standard" | "deep", key: string, spaces?: readonly string[]) {
  const budget = 500
  const calls = modelCalls
  const response = await app.request("/v2/retrieval/context", {
    method: "POST", headers: keyHeaders(key), body: JSON.stringify({ task, space_ids: spaces, budget_tokens: budget, render: "compact", tier }),
  })
  const body = await response.text()
  expect(response.status, body).toBe(200)
  if (tier === "fast") expect(modelCalls).toBe(calls)
  const result = DeveloperContextResponseSchema.parse(JSON.parse(body))
  const text = result.rendered?.text ?? ""
  expect(body).not.toMatch(/Dana|PRIVATE-MARKER/u)
  expect(result.tokens_used).toBe(countContextTokens(text))
  expect(result.tokens_used).toBeLessThanOrEqual(budget)
  for (const item of result.items) expect(text).toContain(`[${item.citation_id}]`)
  return { result, text }
}

for (const tier of ["fast", "standard", "deep"] as const) {
  test(`a multi-Space handoff under pressure: ${tier}`, async () => {
    const { result, text } = await context(TASK, tier, token)
    for (const answer of ["Monday", "Rina", "840"]) expect(text).toContain(answer)
    expect(result.items.find((item) => item.path === OWNER)?.version_id).toBe(ownerVersion)
    expect(result.items.find((item) => item.path === ALERT)?.version_id).toBe(alertVersion)
  })
}

test("fast: one high-volume topic cannot crowd the other needs out of lexical retrieval", async () => {
  const { text } = await context(TASK, "fast", expandedToken, [TREE_SPACE, TEAM, REGIONAL])
  for (const answer of ["Monday", "Rina", "840"]) expect(text).toContain(answer)
})

test("a narrower request does not fill a gap from a different Space", async () => {
  const { result, text } = await context(TASK, "fast", expandedToken, [TREE_SPACE, REGIONAL])
  expect(text).toContain("Monday")
  expect(text).not.toMatch(/Rina|840/u)
  expect(result.items.every((item) => item.space_id === TREE_SPACE || item.space_id === REGIONAL)).toBe(true)
})

test("fast: one Chinese question can draw from three just-written files before indexing", async () => {
  const { text, result } = await context("区域部署日期是哪天？回滚审批负责人是谁？告警触发阈值是多少？", "fast", expandedToken, [RECENT])
  for (const answer of ["星期三", "小唐", "九次"]) expect(text).toContain(answer)
  for (const [path, version] of pending) {
    expect(result.items.find((item) => item.path === path)).toMatchObject({ version_id: version, freshness: "pending_index" })
  }
})
