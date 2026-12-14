import { expect, test } from "vitest"

import { countContextTokens } from "../../adapters/context-tokenizer.js"
import type { ChunkHit } from "../chunk-hit.js"
import { assembleContextPack, type AssembleInput, type RoutedContext } from "./assemble.js"
import { renderCompactContext } from "./compact-render.js"
import { planContext, type ContextMetering, type ContextTimeMode } from "./plan.js"

// Fixed, already-authorized candidates in descending score order. This isolates packing, not the
// planner or retrieval model. Gold is a literal answer in a full passage, independent of uncoveredNeeds.
type Workload = {
  readonly task: string
  readonly metering: ContextMetering
  readonly budgetTokens: number
  readonly ranked: readonly string[]
  readonly needs: readonly [query: string, selectedIndex: number, gold: string][]
  readonly expected: readonly [baseline: number, allocated: number]
  readonly time?: ContextTimeMode
  readonly dates?: readonly string[]
  readonly named?: string
}

const workloads: Workload[] = [
  {
    task: "Diagnose duplicate webhook deliveries and give the deduplication fix.", metering: "compact", budgetTokens: 500,
    ranked: [
      "The receiver exceeded the five-second timeout, so the broker retried.",
      "Delivery logs are retained for thirty days.",
      "The broker retries HTTP 503 responses.",
      "The webhook sandbox has isolated queues.",
      "Deduplication fix. Enforce a unique constraint on delivery_id.",
    ],
    needs: [["duplicate deliveries", 0, "five-second timeout"], ["deduplication fix", 4, "unique constraint on delivery_id"]],
    expected: [1, 2],
  },
  {
    task: "比较青岚和松塔的冷链报价。", metering: "json", budgetTokens: 850,
    ranked: [
      "青岚冷链首重每公斤 12 元，按月结算。", "青岚支持同城次日达。", "生鲜运输全程记录温度。", "青岚合同由物流部归档。",
      "华东仓库要求提前预约入库。", "青岚节假日暂停揽收。", "青岚冷链报价仅适用于华北地区。", "松塔报价为每公斤 15 元，含保温箱。",
    ],
    needs: [["青岚单价", 0, "每公斤 12 元"], ["松塔单价", 7, "每公斤 15 元"]],
    expected: [1, 2],
  },
  {
    task: "Review deploy.yaml, verify regional fallback and find the recovery owner.", metering: "compact", budgetTokens: 650,
    named: "/deploy.yaml",
    ranked: [
      "replicas: 4", "Regional fallback sends requests to Zurich.", "Fallback traffic goes through the edge proxy.",
      "The standby region uses another certificate.", "Recovery owner. Page the Amber rotation.",
    ],
    needs: [["replica count", 0, "replicas: 4"], ["regional fallback", 1, "to Zurich"], ["recovery owner", 4, "Amber rotation"]],
    expected: [2, 3],
  },
  {
    task: "How did storage limits change over time?", metering: "json", budgetTokens: 1_500, time: "timeline",
    dates: ["2025-01-03", "2025-04-12", "2025-09-01"],
    ranked: ["The pilot allowed 20 GB.", "The spring beta allowed 50 GB.", "General availability raised it to 100 GB."],
    needs: [["pilot limit", 0, "20 GB"], ["beta limit", 1, "50 GB"], ["release limit", 2, "100 GB"]],
    expected: [3, 3],
  },
  {
    task: "What is the current cache TTL and who owns the service?", metering: "compact", budgetTokens: 750, time: "current",
    dates: ["2025-11-03", "2025-06-15", "2025-08-01"],
    ranked: ["Cache TTL is 120 seconds.", "Cache TTL was 60 seconds.", "The service owner is the Meridian team."],
    needs: [["cache TTL", 0, "120 seconds"], ["service owner", 2, "Meridian team"]],
    expected: [2, 2],
  },
  {
    task: "Look up the returns address and the refund deadline.", metering: "json", budgetTokens: 1_000,
    ranked: ["Send returns to 41 Elm Street.", "Include the shipping label in the box.", "Keep a copy of your receipt."],
    // The deadline was never retrieved. A second pack cannot supply it.
    needs: [["returns address", 0, "41 Elm Street"], ["refund deadline", -1, "within 14 days"]],
    expected: [1, 1],
  },
]

test.each(workloads)("$task ($metering, $budgetTokens tokens)", (row) => {
  const { task, metering, budgetTokens } = row
  const plan = planContext({ task, metering, budgetTokens, tier: "standard", allowedSpaces: ["space"], capabilities: { agentCaller: false } })
  expect(plan.time).toBe(row.time ?? "none")
  const hits = row.ranked.map((text, index): ChunkHit => ({
    text, chunk_id: `chunk-${String(index)}`, entry_id: `entry-${String(index)}`, version_id: `version-${String(index)}`,
    seq: 0, score: 0.99 - index * 0.07, space_id: "space", title: index === 0 && row.named ? row.named.slice(1) : "Note",
    source_type: index === 0 && row.named ? "file" : "note", source_id: null, tier: "knowledge", content_role: null,
    user_relation: null, relation_reason: null,
  }))
  const input: AssembleInput = {
    task, plan, packId: "trc_quality", hits, taskChunkIds: new Set(hits.map((hit) => hit.chunk_id)),
    namedEntryIds: new Set(row.named ? ["entry-0"] : []), pinnedChunkIds: new Set(row.named ? ["chunk-0"] : []),
    paths: new Map(row.named ? [["entry-0", { path: row.named, underSystemRoot: false }]] : []),
    times: new Map((row.dates ?? []).map((date, index) => {
      const at = `${date}T00:00:00Z`
      return [`version-${String(index)}`, { occurred_at: at, modified_at: at }]
    })),
    changes: new Map(), skills: new Map(), profileChunkIds: new Set(), fresh: [], ledger: undefined, memoryView: undefined,
    rerankMinScore: 0.1, rerankApplied: true, floorRemoved: 0, partial: false,
  }
  const coverageNeeds = row.needs.map(([query, index]) => ({ query, hits: hits[index] ? [hits[index]] : [] }))
  const before = assembleContextPack(input)
  const after = assembleContextPack({ ...input, coverageNeeds })
  const gold = (pack: RoutedContext, full = true) => row.needs.filter(([, , answer]) =>
    pack.items.some((item) => (!full || item.detail === "full") && item.text.includes(answer))).length
  // Recount all visible text too, so promoting a pointer that already contained the answer is not a gain.
  expect([gold(before, false), gold(after, false)]).toEqual(row.expected)
  expect([gold(before), gold(after)]).toEqual(row.expected)
  if (row.expected[0] === row.expected[1]) expect(after).toEqual(before)
  if (row.named) expect(after.items[0]).toMatchObject({ source: "files", path: row.named, detail: "full" })
  if (row.time === "current") expect(after.items.find((item) => item.text.includes("60 seconds"))?.newer_source).toBe("c1")
  for (const pack of [before, after]) {
    const rendered = metering === "compact" ? renderCompactContext(pack) : JSON.stringify({ pack_id: input.packId, ...pack })
    expect(countContextTokens(rendered)).toBeLessThanOrEqual(budgetTokens)
    expect(pack.tokens_used).toBeLessThanOrEqual(budgetTokens)
    expect(pack.route.sources.every((source) => source.used <= source.budget)).toBe(true)
  }
})
