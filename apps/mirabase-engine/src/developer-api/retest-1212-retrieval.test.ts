import { afterAll, beforeAll, describe, expect, test } from "vitest"

import type { AnswerContext } from "../adapters/llm.js"
import { createMemoryObjectStore } from "../object-store/index.js"
import { processUntilIdle } from "../ingest.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { FILE_ENV } from "./file-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// External retest 2026-12-12 (Cloud answers over a CSV ledger and a long handbook), reproduced on the `/v2` routes:
// a question naming a.csv file abstained at the default budget (`files` omitted=1, `budget_too_small`), a
// Chinese total over a 120-row ledger summed only the rows shown, an English question about the current owner
// missed the §14 errata of a long handbook at the default budget.

type Source = { readonly source: string; readonly budget: number; readonly used: number; readonly picked: number; readonly omitted: number; readonly why: string }
type Route = { readonly rules_fired: readonly string[]; readonly sources: readonly Source[] }
type Item = { readonly entry_id: string; readonly source: string; readonly text: string; readonly selected_by?: string }

let fixture: ApiKeyFixture
let app: ApiKeyFixture["app"]
let admin: SeededApiKey
let read: readonly AnswerContext[] = []

beforeAll(async () => {
  fixture = await createApiKeyFixture({
    objectStore: createMemoryObjectStore(), engineEnv: FILE_ENV, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex(),
    // Records what the model reads; the answer itself is not under test.
    answerer: { async generateAnswer(_question, contexts) { read = contexts; return { kind: "generated", answer: `noted [${contexts[0]?.label ?? "c1"}]` } } },
  })
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  admin = await fixture.seedKey({ principalId: "principal-alice" })
  app = fixture.appWithEnv(FILE_ENV)
}, 120_000)

afterAll(async () => { await fixture.close() })

async function put(path: string, body: string, type: string): Promise<string> {
  const response = await app.request(`/v2/spaces/${TREE_SPACE}/files?path=${encodeURIComponent(path)}`, {
    method: "PUT", headers: keyHeaders(admin.token, { "content-type": type }), body,
  })
  expect(response.status, path).toBeLessThan(300)
  return ((await response.json()) as { entry: { id: string } }).entry.id
}

async function context(task: string, budget: number): Promise<{ readonly items: readonly Item[]; readonly route: Route }> {
  const response = await app.request("/v2/retrieval/context", {
    method: "POST", headers: keyHeaders(admin.token, { "content-type": "application/json" }),
    body: JSON.stringify({ task, space_ids: [TREE_SPACE], budget_tokens: budget, render: "json" }),
  })
  expect(response.status).toBe(200)
  return (await response.json()) as { items: Item[]; route: Route }
}

/** The answer route at its default budget unless one is given; returns the route and what the model read. */
async function answer(question: string, budget?: number): Promise<{ readonly route: Route; readonly read: readonly AnswerContext[] }> {
  read = []
  const response = await app.request("/v2/retrieval/answer", {
    method: "POST", headers: keyHeaders(admin.token, { "content-type": "application/json" }),
    body: JSON.stringify({ question, space_ids: [TREE_SPACE], ...(budget === undefined ? {} : { budget_tokens: budget }) }),
  })
  expect(response.status).toBe(200)
  return { route: ((await response.json()) as { route: Route }).route, read }
}

const sourceOf = (route: Route, name: string): Source | undefined => route.sources.find((source) => source.source === name)

const WAREHOUSES = ["Shanghai", "Zurich", "Singapore", "Austin"] as const
const CATEGORIES = ["Humidor", "Cutter", "Lighter", "Case", "Relay"] as const

/** A stock ledger; row `target` holds the one Failover Relay, in Shanghai, bin `bin`. */
function ledger(count: number, target: number, bin: string): string {
  const rows = Array.from({ length: count }, (_, index) => {
    const category = CATEGORIES[index % 5]!
    const name = index === target ? "Failover Relay" : `${category} model ${String(index)}`
    const warehouse = index === target ? "Shanghai" : WAREHOUSES[index % 4]!
    return `CC-${category.slice(0, 3).toUpperCase()}-${String(100 + index)},${name},${category},${warehouse},${String(3 + (index % 9))},${index === target ? bin : `A-${String(index)}`},Supplier ${String(index % 7)} GmbH,reorder at ${String(2 + (index % 4))} units; checked by the night shift`
  })
  return ["sku,name,category,warehouse,qty_on_hand,bin,supplier,notes", ...rows].join("\n")
}

describe("a question that names a.csv file", () => {
  beforeAll(async () => {
    // Competing material, as in the tester's Space: a handbook that talks about the same warehouse and item.
    await put("/p16/warehouse-handbook.md", Array.from({ length: 40 }, (_, index) => `## Section ${String(index)}\n\nThe Shanghai warehouse keeps Failover Relay units; inventory counts are reviewed weekly in bin audit ${String(index)}. 上海仓的 Failover Relay 每周盘点。`).join("\n\n"), "text/markdown")
    await put("/p16/inventory.csv", ledger(120, 97, "NB-200"), "text/csv")
    await put("/p16/small/inventory-small.csv", ledger(12, 9, "NB-012"), "text/csv")
    await processUntilIdle(fixture.engine)
  }, 120_000)

  test.each([
    ["inventory.csv 里上海仓的 Failover Relay 有多少，在哪个货位？", "NB-200"],
    ["In inventory.csv, what is the bin of the Failover Relay in the Shanghai warehouse?", "NB-200"],
    ["inventory-small.csv 里上海仓的 Failover Relay 有多少，在哪个货位？", "NB-012"],
  ])("the answer at its default budget reads the named file and its matching row: %s", async (question, bin) => {
    const { route, read: contexts } = await answer(question)
    expect(sourceOf(route, "files")).toMatchObject({ picked: 1, omitted: 0 })
    expect(sourceOf(route, "files")?.why).not.toBe("budget_too_small")
    expect(contexts.some((context) => context.text.includes(bin))).toBe(true)
  })

  test("at budget 4000 the named file's item shows the row the task matches, not the file's first rows", async () => {
    const { items, route } = await context("inventory.csv 里上海仓的 Failover Relay 有多少，在哪个货位？", 4000)
    expect(route.rules_fired).toContain("files:named_in_task")
    const named = items.filter((item) => item.source === "files")
    expect(named).toHaveLength(1)
    expect(named[0]!.text).toContain("| Failover Relay |")
    expect(named[0]!.text).toContain("NB-200")
  })
})

/** 120 rows with short cells, so the whole table fits a 4000-token request but not the knowledge share alone. */
function stockLedger(): { readonly csv: string; readonly zurich: number; readonly humidor: number; readonly sku: number } {
  let zurich = 0, humidor = 0, sku = 0
  const rows = Array.from({ length: 120 }, (_, index) => {
    const warehouse = WAREHOUSES[index % 4]!
    const category = CATEGORIES[index % 5]!
    const code = `CC-${category.slice(0, 3).toUpperCase()}-${String(100 + (index % 12))}`
    const qty = 3 + (index % 9)
    if (warehouse === "Zurich") zurich += qty
    if (category === "Humidor") humidor += qty
    if (code === "CC-CAS-103") sku += qty
    return `${code},${category},${warehouse},${String(qty)}`
  })
  return { csv: ["sku,category,warehouse,qty_on_hand", ...rows].join("\n"), zurich, humidor, sku }
}

describe("totals the server does not compute", () => {
  let ledgerId: string
  beforeAll(async () => {
    await put("/p17/ops-notes.md", Array.from({ length: 60 }, (_, index) => `## 第 ${String(index)} 节 苏黎世仓\n\n苏黎世仓的在库数量每周合计一次，合计结果写进周报 ${String(index)}。盘点时按货位核对在库数量，合计不一致时以台账为准。`).join("\n\n"), "text/markdown")
    ledgerId = await put("/p17/cigar-craft-stock-ledger.csv", stockLedger().csv, "text/csv")
    await processUntilIdle(fixture.engine)
  }, 120_000)

  const rowsOf = (items: readonly Item[]): readonly Item[] => items.filter((item) => item.entry_id === ledgerId)

  test.each([
    ["cigar-craft-stock-ledger.csv 中苏黎世仓的在库数量合计是多少？"],
    ["cigar-craft-stock-ledger.csv 中 Humidor 类的在库数量合计是多少？"],
    ["cigar-craft-stock-ledger.csv 里 CC-CAS-103 各仓库的在库数量合计是多少？"],
  ])("the whole table is given when the request holds it, even past its source's share: %s", async (task) => {
    for (const budget of [4000, 16000]) {
      const { items, route } = await context(task, budget)
      // The rule reader refuses these wordings (a Chinese place name against English cells, a Chinese header): no
      // computed total, so the model needs every row.
      expect(route.rules_fired.some((rule) => rule.startsWith("table_aggregate:not_computed:"))).toBe(true)
      const whole = rowsOf(items).filter((item) => item.selected_by === "whole_table")
      expect(whole, `budget ${String(budget)}`).toHaveLength(1)
      expect(whole[0]!.text).toMatch(/^120 rows, complete table:/u)
      expect(whole[0]!.text.split("\n")).toHaveLength(122)
    }
  })

  test("at 4000 the table is given whole although the notes fill the knowledge share, and the pack still fits the request", async () => {
    const response = await app.request("/v2/retrieval/context", {
      method: "POST", headers: keyHeaders(admin.token, { "content-type": "application/json" }),
      body: JSON.stringify({ task: "cigar-craft-stock-ledger.csv 中苏黎世仓的在库数量合计是多少？", space_ids: [TREE_SPACE], budget_tokens: 4000, render: "json" }),
    })
    const body = (await response.json()) as { route: Route; tokens_used: number; items: readonly Item[] }
    expect(body.route.rules_fired).toContain("table:whole_for_aggregate")
    expect(body.tokens_used).toBeLessThanOrEqual(4000)
    // The table is taken first; the notes keep what is left.
    expect(sourceOf(body.route, "knowledge")?.picked).toBeGreaterThan(0)
  })

  test("an English total the server computes is unchanged: a computed result, no forced table", async () => {
    const { items, route } = await context("What is the total qty_on_hand in the Zurich warehouse in cigar-craft-stock-ledger.csv?", 4000)
    expect(route.rules_fired).toContain("table_aggregate:computed")
    expect(route.rules_fired).not.toContain("table:whole_for_aggregate")
    expect(rowsOf(items).some((item) => item.text.includes(`Result: ${String(stockLedger().zurich)}`))).toBe(true)
  })
})

const TOPICS = ["release calendar", "capacity planning", "cache TTL policy", "scaling coefficient", "incident review", "on-call rotation", "vendor contracts", "data retention", "access reviews", "backup drills", "change freeze", "cost reports", "service levels"]

/** A long handbook whose §3 names the old owner and whose last section corrects it. */
function handbook(errata: string): string {
  const sections = TOPICS.map((topic, index) => `## §${String(index + 1)} ${topic}\n\n${Array.from({ length: 6 }, (_, paragraph) => `The ${topic} paragraph ${String(paragraph)} explains how the operations team handles ${topic} for the platform, which owner signs off, how reviews are scheduled, and what the operations owner checks before each quarter. ${index === 2 ? "The operations owner is Mira Chen, who is the current operations owner for the platform." : ""} 运维团队按季度复核${topic}。`).join("\n\n")}`)
  return `# Operations handbook\n\n${[...sections, errata].join("\n\n")}`
}

describe("the correction at the end of a long document", () => {
  beforeAll(async () => {
    await put("/p18/ops-handbook.md", handbook("## §14 Errata (2026-11-30)\n\nCorrections to earlier sections. §3: the operations owner is Lin Xiao (林晓) since 2026-11-15, replacing Mira Chen. §1: the release date moved to 2026-12-20. 勘误：第 3 节的负责人改为林晓，Mira Chen 已于 2026-11-15 卸任。"), "text/markdown")
    await put("/p18/team-2026-09.md", "# Team roster (September)\n\nThe operations owner is Mira Chen. Mira Chen owns the operations runbook and approves changes as the operations owner.", "text/markdown")
    await put("/p18/onboarding.md", "# Onboarding notes\n\nFor operations questions, contact the operations owner, Mira Chen, who maintains the on-call rotation and the operations handbook.", "text/markdown")
    // Held out: a different document shape, an update appended to a runbook rather than an errata section.
    await put("/p18-held-out/pager-runbook.md", `# Pager runbook\n\n${Array.from({ length: 14 }, (_, index) => `## Step ${String(index + 1)}\n\n${Array.from({ length: 5 }, () => `When the pager fires, the on-call lead triages the alert, checks the dashboards, and escalates to the database team if replication lag grows. ${index === 1 ? "The on-call lead is Tomas Berg, the current on-call lead for the pager." : ""}`).join("\n\n")}`).join("\n\n")}\n\n## Update 2026-12-01\n\nThe on-call lead is now Priya Raman; Tomas Berg moved to the storage team.`, "text/markdown")
    await processUntilIdle(fixture.engine)
  }, 120_000)

  test.each([undefined, 4000])("an English question about the current owner reads the errata (budget %s)", async (budget) => {
    const { read: contexts, route } = await answer("Who is the current operations owner?", budget)
    expect(route.rules_fired).toContain("time:current")
    expect(contexts.some((context) => context.text.includes("Lin Xiao"))).toBe(true)
    // The older files stay in the pack: the model is shown both and the newer statement.
    expect(contexts.some((context) => context.title.startsWith("team-2026-09"))).toBe(true)
  })

  test("held out: the update appended to a runbook is read for the current on-call lead", async () => {
    const { read: contexts } = await answer("Who is the current on-call lead for the pager?")
    expect(contexts.some((context) => context.text.includes("Priya Raman"))).toBe(true)
  })

  test("a question that is not about the current state keeps the one window from the best chunk", async () => {
    const { items, route } = await context("What does the operations team check in the cache TTL policy review?", 2500)
    expect(route.rules_fired).not.toContain("time:current")
    const handbookItems = items.filter((item) => item.text.includes("cache TTL policy paragraph"))
    expect(handbookItems.length).toBeLessThanOrEqual(1)
  })
})
