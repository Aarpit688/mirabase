import { afterEach, describe, expect, test } from "vitest"

import { CONTEXT_TOKENIZER, countContextTokens } from "../../adapters/context-tokenizer.js"
import { HookFailedError, hookRegistry, type ProcessingHooks } from "../../adapters/registry/hooks.js"
import { contextPromptView } from "../../cloud-api/resources/developer-context-render.js"
import type { MemoryContextSection } from "../../contracts/memory-context-contract.js"
import { annotateRelativeDates } from "../relative-dates.js"
import { applyAfterRetrieveHooks } from "./after-retrieve.js"
import { packMeasures, type RoutedContext, type RoutedItem } from "./assemble.js"
import { renderCompactContext } from "./compact-render.js"
import { WHOLE_TEXT } from "./graded-detail.js"

// The last step of context routing: the deployment's afterRetrieve hooks on a finished pack. A pack is built by hand
// here, so each rule is tested on its own: what the hook is shown, that only "kept or not" and the text come back
// from it, and that the pack's numbers follow.

const PLAN = { metering: "json" } as const
const section = (text: string, entry: string): MemoryContextSection => ({
  source: "project", kind: "preference", text, confidence: 1,
  source_ref: { entry_id: entry, version_id: `ver-${entry}`, space_id: "col-a", recorded_at: "2026-11-01T00:00:00.000Z", valid_from: "2026-11-01T00:00:00.000Z" },
})
const item = (n: number, text: string, extra: Partial<RoutedItem> = {}): RoutedItem => ({
  entry_id: `ent-${String(n)}`, version_id: `ver-${String(n)}`, space_id: "col-a", title: `file-${String(n)}.md`, text,
  citation_id: `c${String(n)}`, source: "knowledge", path: `/file-${String(n)}.md`, detail: "full", selected_by: "task", ...extra,
})

function pack(items: readonly RoutedItem[], memory: { readonly view?: readonly MemoryContextSection[]; readonly task?: readonly MemoryContextSection[] } = {}): RoutedContext {
  const used = (source: string): number => items.filter((entry) => entry.source === source).reduce((sum, entry) => sum + packMeasures.item(PLAN, entry), 0)
  const memoryTokens = packMeasures.view(PLAN, memory.view ?? []) + packMeasures.taskMemory(PLAN, memory.task ?? [])
  return packMeasures.whole({
    ...(memory.view === undefined ? {} : { memory_view_etag: "etag-1", memory_view: { sections: memory.view } }),
    ...(memory.task === undefined ? {} : { memory_for_task: { sections: memory.task } }),
    items,
    route: {
      purpose: "task", tier: "fast", rules_fired: ["tier:fast"],
      sources: [
        { source: "memory", budget: 800, used: used("memory") + memoryTokens, picked: items.filter((entry) => entry.source === "memory").length, omitted: 0, why: "weight" },
        { source: "knowledge", budget: 2400, used: used("knowledge"), picked: items.filter((entry) => entry.source === "knowledge").length, omitted: 1, why: "weight" },
      ],
      unused_tokens: 500,
    },
    tokens_used: 0, budget_tokens: 4000, tokenizer: CONTEXT_TOKENIZER, omitted: { count: 1, max_score: 0.2 },
    scope_used: { space_ids: ["col-a"] }, partial: false,
  }, "pack-1", "json")
}

const apply = (context: RoutedContext) => applyAfterRetrieveHooks({ context, packId: "pack-1", plan: PLAN, tenant: "tenant-a", task: "who to contact" })
const register = (hooks: ProcessingHooks, id = "h"): void => { hookRegistry.register(id, hooks, "test") }
afterEach(() => { hookRegistry.clear() })

describe("afterRetrieve on a finished pack", () => {
  const ITEMS = [
    item(1, "Write to ada@example.com about the launch."),
    item(2, "The launch moved to Friday.", { memory: { id: "fact-1", kind: "event", text: "Ada (ada@example.com) owns the launch." }, flags: [{ type: "conflict", citation_id: "c3" }], newer_source: "c3" }),
    item(3, "The launch is on Thursday.", { source: "memory", memory_kind: "event" }),
  ]

  test("with no hook, and with hooks that change nothing, the pack is the same object", async () => {
    const context = pack(ITEMS)
    expect(await apply(context)).toBeUndefined()
    register({ afterRetrieve: () => undefined })
    register({ afterRetrieve: ({ results }) => results.map((result) => ({ id: result.id, text: result.text })) }, "echo")
    register({ beforeIngest: () => undefined }, "other-point")
    expect(await apply(context)).toBeUndefined()
  })

  test("the hook is shown every piece of text in the pack and the task, and nothing it could use as a handle on other content", async () => {
    let seen: unknown
    register({ afterRetrieve: (input) => { seen = input; return undefined } })
    await apply(pack(ITEMS, { view: [section("Answer in Chinese.", "mem-1")], task: [section("Ada prefers e-mail.", "mem-2")] }))
    expect(seen).toEqual({
      tenant: "tenant-a", space_ids: ["col-a"], task: "who to contact",
      results: [
        { id: "r1", kind: "passage", text: "Write to ada@example.com about the launch.", title: "file-1.md", entry_id: "ent-1", version_id: "ver-1", space_id: "col-a", path: "/file-1.md" },
        { id: "r2", kind: "passage", text: "The launch moved to Friday.", title: "file-2.md", entry_id: "ent-2", version_id: "ver-2", space_id: "col-a", path: "/file-2.md" },
        { id: "r3", kind: "memory", text: "Ada (ada@example.com) owns the launch.", title: "file-2.md", entry_id: "ent-2", version_id: "ver-2", space_id: "col-a", path: "/file-2.md" },
        { id: "r4", kind: "passage", text: "The launch is on Thursday.", title: "file-3.md", entry_id: "ent-3", version_id: "ver-3", space_id: "col-a", path: "/file-3.md" },
        { id: "r5", kind: "memory", text: "Answer in Chinese.", entry_id: "mem-1", version_id: "ver-mem-1", space_id: "col-a" },
        { id: "r6", kind: "memory", text: "Ada prefers e-mail.", entry_id: "mem-2", version_id: "ver-mem-2", space_id: "col-a" },
      ],
    })
  })

  test("a rewrite changes the text only; every other field stays the engine's", async () => {
    const context = pack(ITEMS)
    register({ afterRetrieve: ({ results }) => results.map((result) => ({
      id: result.id, text: result.text.replace(/[\w.]+@[\w.]+\w/gu, "[email]"),
      // Ignored: a hook cannot re-point a result at another file.
      entry_id: "ent-secret", version_id: "ver-secret", path: "/secret.md", citation_id: "c9", source: "skills",
    })) })
    const hooked = await apply(context)
    expect(hooked?.context.items).toEqual([
      { ...ITEMS[0], text: "Write to [email] about the launch." },
      { ...ITEMS[1], memory: { id: "fact-1", kind: "event", text: "Ada ([email]) owns the launch." } },
      ITEMS[2],
    ])
    expect(hooked?.context.route.rules_fired).toEqual(["tier:fast", "hooks:after_retrieve:rewritten:2"])
    // Recounted over the pack as returned (the added rule is part of it).
    expect(hooked?.context.tokens_used).not.toBe(context.tokens_used)
    expect(hooked?.context.tokens_used).toBe(packMeasures.whole(hooked?.context ?? context, "pack-1", "json").tokens_used)
    // The in-process matchers get the items as they were packed.
    expect(hooked?.original({ citation_id: "c1" })).toBe(ITEMS[0])
    expect(hooked?.original({})).toBeUndefined()
  })

  test("a drop removes the item, the flags that point to it, and its share of the numbers", async () => {
    const context = pack(ITEMS, { view: [section("Answer in Chinese.", "mem-1"), section("Ada prefers e-mail.", "mem-2")] })
    // Keep the first two passages; drop the attached memory, the third item and one view section.
    register({ afterRetrieve: () => [{ id: "r1" }, { id: "r2" }, { id: "r5" }] })
    const hooked = await apply(context)
    const { memory: _memory, flags: _flags, newer_source: _newer, ...second } = ITEMS[1] as RoutedItem
    expect(hooked?.context.items).toEqual([ITEMS[0], second])
    expect(hooked?.context.memory_view).toEqual({ sections: [section("Answer in Chinese.", "mem-1")] })
    expect(hooked?.context.memory_view_etag).toBe("etag-1")
    expect(hooked?.context.route.rules_fired.at(-1)).toBe("hooks:after_retrieve:dropped:3")
    const before = Object.fromEntries(context.route.sources.map((report) => [report.source, report]))
    const after = Object.fromEntries((hooked?.context.route.sources ?? []).map((report) => [report.source, report]))
    expect(after["memory"]).toMatchObject({ picked: 0, budget: 800, omitted: 0 })
    expect(after["memory"]?.used).toBe(packMeasures.view(PLAN, [section("Answer in Chinese.", "mem-1")]))
    expect(after["knowledge"]).toMatchObject({ picked: 2, omitted: 1 })
    expect(after["knowledge"]?.used).toBe(packMeasures.item(PLAN, ITEMS[0] as RoutedItem) + packMeasures.item(PLAN, second))
    const freed = (before["memory"]?.used ?? 0) - (after["memory"]?.used ?? 0) + (before["knowledge"]?.used ?? 0) - (after["knowledge"]?.used ?? 0)
    expect(hooked?.context.route.unused_tokens).toBe(500 + freed)
    expect(hooked?.context.omitted).toEqual(context.omitted)
    expect(hooked?.context.tokens_used).toBeLessThan(context.tokens_used)
  })

  test("dropping everything leaves an empty pack, not an error", async () => {
    register({ afterRetrieve: () => [] })
    const hooked = await apply(pack(ITEMS, { view: [section("Answer in Chinese.", "mem-1")], task: [section("Ada prefers e-mail.", "mem-2")] }))
    expect(hooked?.context.items).toEqual([])
    expect(hooked?.context.memory_view).toEqual({ sections: [] })
    expect(hooked?.context.memory_for_task).toBeUndefined()
  })

  test.each(["view", "task"] as const)("an oversized rewritten %s memory cannot exceed the JSON budget or evict the passage", async (kind) => {
    const items = [item(1, "Launch today.")]
    const context = { ...pack(items, { [kind]: [section("Brief.", "mem-1")] }), budget_tokens: 500 }
    expect(context.tokens_used).toBeLessThan(context.budget_tokens)
    register({ afterRetrieve: ({ results }) => results.map(({ id, text, kind }) => ({
      id, text: kind === "memory" ? "long ".repeat(800) : text,
    })) })
    const result = (await apply(context))?.context
    expect(result?.items).toEqual(items)
    expect(result?.memory_view).toBeUndefined()
    expect(result?.memory_view_etag).toBeUndefined()
    expect(result?.memory_for_task).toBeUndefined()
    expect(result?.route.sources.find(({ source }) => source === "memory")?.used).toBe(0)
    expect(result?.tokens_used).toBeLessThanOrEqual(context.budget_tokens)
  })

  test("compact rewrites count resolved dates and an oversized memory cannot displace all evidence", async () => {
    const plan = { metering: "compact", compactView: contextPromptView({}) } as const
    const context = packMeasures.whole({
      ...pack([item(1, "Launch today."), item(2, "Summary.")], { view: [section("Brief.", "mem-1")] }), budget_tokens: 500,
    }, "pack-1", plan.metering, plan.compactView)
    const stamp = "[2026-12-01 (Tue) 09:00] Ada: "
    register({ afterRetrieve: ({ results }) => results.map(({ id, kind }) => ({
      id, text: kind === "memory" ? "long ".repeat(600) : stamp + (id === "r1" ? "Launch today." : "today ".repeat(60)),
    })) })
    const result = (await applyAfterRetrieveHooks({ context, packId: "pack-1", plan, tenant: "tenant-a", task: "launch" }))?.context
    expect(result?.items.map((passage) => passage.citation_id)).toEqual(["c1"])
    expect(result?.memory_view).toBeUndefined()
    expect(result?.memory_view_etag).toBeUndefined()
    const rendered = renderCompactContext({ items: [item(1, annotateRelativeDates(stamp + "Launch today."))] })
    expect(result?.tokens_used).toBe(countContextTokens(rendered))
    expect(result?.route.unused_tokens).toBe(500 - countContextTokens(rendered))
  })

  test("a hook that names a result it was not given fails the request and returns nothing", async () => {
    register({ afterRetrieve: ({ results }) => [...results.map((result) => ({ id: result.id })), { id: "r99", text: "a file of another tenant" }] })
    await expect(apply(pack(ITEMS))).rejects.toBeInstanceOf(HookFailedError)
    hookRegistry.clear()
    register({ afterRetrieve: () => { throw new Error("redaction service is down") } })
    await expect(apply(pack(ITEMS))).rejects.toThrow('hook_failed: afterRetrieve hook "h" threw an error')
  })

  test("a rewrite that outgrows the budget costs items from the end, and the passage a focused excerpt was cut from does not travel", async () => {
    const context = { ...pack([item(1, "short", { [WHOLE_TEXT]: "short, cut from a longer passage about ada@example.com" }), item(2, "second"), item(3, "third")]), budget_tokens: 400 }
    register({ afterRetrieve: ({ results }) => results.map((result) => ({ id: result.id, text: result.id === "r1" ? "long ".repeat(300) : result.text })) })
    const hooked = await apply(context)
    expect(hooked?.context.items.map((entry) => entry.citation_id)).toEqual([])
    expect(hooked?.context.route.rules_fired.slice(-2)).toEqual(["hooks:after_retrieve:rewritten:1", "hooks:after_retrieve:trimmed:3"])
    hookRegistry.clear()
    register({ afterRetrieve: ({ results }) => results.map((result) => ({ id: result.id, text: result.id === "r1" ? "short [email]" : `${result.text} ${"more ".repeat(60)}` })) })
    const fits = await apply({ ...context, budget_tokens: 420 })
    expect(fits?.context.items.map((entry) => entry.citation_id)).toEqual(["c1", "c2"])
    expect(fits?.context.tokens_used).toBeLessThanOrEqual(420)
    expect(fits?.context.items[0]?.[WHOLE_TEXT]).toBeUndefined()
    expect(fits?.context.route.rules_fired.at(-1)).toBe("hooks:after_retrieve:trimmed:1")
  })
})
