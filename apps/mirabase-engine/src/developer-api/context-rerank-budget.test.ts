import { afterEach, beforeEach, expect, test } from "vitest"

import type { Reranker } from "../adapters/rerank.js"
import { DeveloperContextResponseSchema, type DeveloperContextResponse } from "../cloud-api/resources/developer-retrieval-contract.js"
import { processUntilIdle } from "../ingest.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { FILE_ENV, fileClient, type FileClient } from "./file-test-support.js"

// The context rerank budget (`MIRABASE_CONTEXT_RERANK_BUDGET_MS`, `recall/rerank-budget.ts`): real routes, a real key and
// a real database; the reranker is a fake that answers at once for some queries and hangs for others until it is
// cancelled.

const CONTEXT = "/v2/retrieval/context"
const BUDGET_MS = 200
const ENV = {
  ...FILE_ENV, MIRABASE_CONTEXT_RERANK_BUDGET_MS: String(BUDGET_MS),
  // Applies only to a request that names it.
  MIRABASE_RETRIEVAL_PROFILES: JSON.stringify({ version: "mirabase.retrieval-profiles/1", profiles: { wide: { rerank_pool: 48 } } }),
}
const DIET = "饮食禁忌：我对花生过敏，订餐时要避开花生制品。"
const HOME = "我上个月搬到杭州了，现在住在西湖区。"
const NOISE = "餐厅装修的预算评审安排在下周三下午。"
const TASK = "帮我订一家餐厅，注意我的饮食禁忌，餐厅要在我现在住的城市"

let fixture: ApiKeyFixture
let app: ApiKeyFixture["app"]
let admin: SeededApiKey
let files: FileClient
let hangs: (query: string) => boolean
/** A reranker that ignores its signal (as a plugin might) and answers only after this many milliseconds. */
let deaf: number | undefined
let calls: { query: string; cancelled: boolean; sent: number }[]

const reranker: Reranker = {
  model: "context-rerank-budget",
  rerank(query, candidates, topN, signal) {
    const call = { query, cancelled: false, sent: candidates.length }
    calls.push(call)
    const scored = candidates.map((candidate) => ({ index: candidate.index, score: 0.5 })).slice(0, topN)
    if (deaf !== undefined) return new Promise((resolve) => setTimeout(() => resolve(scored), deaf))
    if (!hangs(query)) return Promise.resolve(scored)
    return new Promise((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the test reranker was never cancelled")), 10_000)
      signal?.addEventListener("abort", () => {
        clearTimeout(timer)
        call.cancelled = true
        reject(signal.reason)
      }, { once: true })
    })
  },
}

beforeEach(async () => {
  calls = []
  hangs = () => false
  deaf = undefined
  fixture = await createApiKeyFixture({
    engineEnv: ENV, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex(),
    engineOverrides: { reranker },
  })
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  admin = await fixture.seedKey({ principalId: "principal-alice" })
  app = fixture.appWithEnv(ENV)
  files = fileClient(app, () => admin.token)
  await files.write("/profile/diet.md", DIET)
  await files.write("/profile/home.md", HOME)
  await files.write("/work/budget.md", NOISE)
  await processUntilIdle(fixture.engine)
})

afterEach(async () => {
  await fixture.close()
})

async function context(body: Readonly<Record<string, unknown>>): Promise<{ readonly result: DeveloperContextResponse; readonly ms: number }> {
  const started = performance.now()
  const response = await app.request(CONTEXT, { method: "POST", headers: keyHeaders(admin.token), body: JSON.stringify(body) })
  const ms = performance.now() - started
  expect(response.status, await response.clone().text()).toBe(200)
  return { result: DeveloperContextResponseSchema.parse(await response.json()), ms }
}

test("a reranker over budget is cancelled: the pack keeps the fused order, says partial and names the rule", async () => {
  hangs = () => true
  const { result, ms } = await context({ task: TASK })
  expect(calls.length).toBeGreaterThan(1)
  expect(calls.every((call) => call.cancelled)).toBe(true)
  expect(result.partial).toBe(true)
  expect(result.route.rules_fired).toContain("rerank:budget_exceeded")
  expect(result.items.some((item) => item.source === "knowledge")).toBe(true)
  // Bounded by the budget, not by the reranker (which would hang for 10 s).
  expect(ms).toBeLessThan(5_000)
})

test("a reranker that ignores its signal is still cut off at the deadline", async () => {
  deaf = 3_000
  const { result, ms } = await context({ task: TASK })
  expect(calls.length).toBeGreaterThan(0)
  expect(result.partial).toBe(true)
  expect(result.route.rules_fired).toContain("rerank:budget_exceeded")
  expect(ms).toBeLessThan(2_500)
})

test("one deadline for the round: a clause pass that runs over is dropped, the whole-task scores stand", async () => {
  hangs = (query) => query !== TASK
  const { result } = await context({ task: TASK })
  const clauses = calls.filter((call) => call.query !== TASK)
  expect(clauses.length).toBeGreaterThan(0)
  expect(clauses.every((call) => call.cancelled)).toBe(true)
  expect(calls.find((call) => call.query === TASK)?.cancelled).toBe(false)
  expect(result.partial).toBe(false)
  expect(result.route.rules_fired).toContain("rerank:budget_exceeded")
})

test("a reranker within budget changes nothing", async () => {
  const { result } = await context({ task: TASK })
  expect(calls.length).toBeGreaterThan(1)
  expect(calls.some((call) => call.cancelled)).toBe(false)
  expect(result.partial).toBe(false)
  expect(result.route.rules_fired).not.toContain("rerank:budget_exceeded")
})

test("a clause pass sends at most 20 candidates, unless a retrieval profile sets rerank_pool", async () => {
  for (let index = 1; index <= 30; index += 1) {
    await files.write(`/restaurants/r${String(index)}.md`, `餐厅第${String(index)}家：城市里的餐厅，饮食禁忌菜单，订餐电话。`)
  }
  await processUntilIdle(fixture.engine)
  await context({ task: TASK })
  const whole = calls.filter((call) => call.query === TASK)
  const clauses = calls.filter((call) => call.query !== TASK)
  expect(clauses.length).toBeGreaterThan(0)
  expect(Math.max(...whole.map((call) => call.sent))).toBeGreaterThan(20)
  expect(Math.max(...clauses.map((call) => call.sent))).toBe(20)
  calls = []
  await context({ task: TASK, profile: "wide" })
  expect(Math.max(...calls.filter((call) => call.query !== TASK).map((call) => call.sent))).toBeGreaterThan(20)
})
