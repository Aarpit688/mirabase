/** Context responses for the tests of the Context page, in the shape and the text layout the engine sends. */
import type { SentPack } from "./pack.ts"

export type PackOptions = {
  readonly budget?: number
  readonly packId?: string
  /** Leaves the second passage out and counts it as omitted. */
  readonly short?: boolean
  readonly pending?: number
}

export function packOf({ budget = 2000, packId = "trc_1", short = false, pending }: PackOptions = {}): SentPack {
  const item = (change: Record<string, unknown>) => ({
    title: "x", source: "files", source_type: "file", detail: "full", selected_by: "retrieval", space_id: "col_1", version_id: "ver_1", ...change,
  })
  const items = [
    item({ citation_id: "c1", entry_id: "ent_price", path: "/pricing.md", title: "pricing.md", text: "Enterprise contracts are billed once a year.", source: "knowledge", selected_by: "knowledge", memory: { id: "mem_f1", kind: "fact", text: "Enterprise is billed yearly." } }),
    item({ citation_id: "c2", entry_id: "ent_price", path: "/pricing.md", title: "pricing.md", text: "The Enterprise plan costs 900 a month and includes support." }),
    ...(short ? [] : [item({ citation_id: "c3", entry_id: "ent_faq", path: "/help/faq.md", title: "faq.md", text: "Refunds take five days." })]),
  ]
  const text = [
    "Context for the question.",
    "Memory:\n- [m1] (preference) Answer in short sentences. · from chat",
    "[c1] /pricing.md\nEnterprise is billed yearly.",
    "[c2] /pricing.md\nThe Enterprise plan costs 900 a month and includes support.",
    ...(short ? [] : ["[c3] /help/faq.md\nRefunds take five days."]),
  ].join("\n\n")
  const used = short ? 84 : 98
  return {
    pack_id: packId, partial: false, tokens_used: used, budget_tokens: budget, items,
    memory_view: { sections: [{ kind: "preference", text: "Answer in short sentences.", source_ref: { memory_id: "mem_p1", space_id: "col_1" } }] },
    route: {
      purpose: "task", tier: "standard", rules_fired: [], unused_tokens: budget - used,
      sources: [
        { source: "memory", budget: 400, used: 14, picked: 1, omitted: 0, why: "filled" },
        { source: "knowledge", budget: 400, used: 12, picked: 1, omitted: 0, why: "filled" },
        { source: "files", budget: 1000, used: short ? 40 : 54, picked: short ? 1 : 2, omitted: short ? 1 : 0, why: short ? "budget_exhausted" : "filled" },
      ],
    },
    omitted: short ? { count: 1, max_score: 0.61 } : { count: 0, max_score: null },
    rendered: { format: "compact", text }, ...(pending === undefined ? {} : { pending_processing: { entries: pending } }),
  } as unknown as SentPack
}
