/**
 * The context compiler's choices, as pure functions: which layer each item of a pack came from, at which detail, and
 * what share of the token budget it took. `ContextStrip.tsx` draws them; `layers.test.ts` tests them.
 *
 * What the API gives (`schema/developer/retrieval.tsp`): per item `source`, `selected_by`, `detail`, `flags`; per
 * source `route.sources[].used` (exact tokens); `tokens_used`, `budget_tokens`, `route.unused_tokens`. Per-item tokens
 * are not in the response, so an item's share is its source's exact `used`, split across the source's items by text
 * length. The view says so ("≈").
 */

import { COMPUTED_TABLE_PREFIX } from "../knowledge-model.ts"

export const ITEM_KINDS = ["file", "fact", "table", "memory", "profile", "change", "skill"] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

/** The product layer an item kind belongs to. Skills and the agent profile are the agent's own files. */
export type ProductLayer = "files" | "knowledge" | "memory"
export const LAYER_OF_KIND: Readonly<Record<ItemKind, ProductLayer>> = {
  file: "files", table: "files", change: "files", skill: "files", fact: "knowledge", memory: "memory", profile: "memory",
}

/** A one-letter mark per kind, drawn on the strip so a segment is readable without its colour. */
export const KIND_MARK: Readonly<Record<ItemKind, string>> = { file: "F", fact: "K", table: "T", memory: "M", profile: "P", change: "C", skill: "S" }

export type PackItem = {
  readonly citation_id: string
  readonly source: string
  readonly selected_by: string
  readonly detail: string
  readonly text: string
  readonly title?: string
  readonly path?: string
  readonly flags?: readonly { readonly type: string }[]
}

export type PackRoute = {
  readonly rules_fired: readonly string[]
  readonly sources?: readonly { readonly source: string; readonly budget: number; readonly used: number; readonly picked: number; readonly omitted: number; readonly why: string }[]
  readonly unused_tokens?: number
}

export type Pack = { readonly items: readonly PackItem[]; readonly tokens_used: number; readonly budget_tokens: number; readonly route: PackRoute }

/**
 * Which kind an item is. `selected_by` decides first (a knowledge fact or a computed table is a passage's replacement);
 * a computed table total is also known by its first words. The strip and the Inspect list both group by this.
 */
export function kindOf(item: Pick<PackItem, "source" | "selected_by"> & { readonly text?: string }): ItemKind {
  if (item.selected_by === "knowledge") return "fact"
  if (item.selected_by === "whole_table" || item.selected_by === "computed_table" || item.text?.startsWith(COMPUTED_TABLE_PREFIX) === true) return "table"
  if (item.source === "memory") return "memory"
  if (item.source === "agent_profile") return "profile"
  if (item.source === "changes") return "change"
  if (item.source === "skills") return "skill"
  return "file"
}

/** The kind of a whole source in a trace (no items): the "knowledge" source holds knowledge facts, not files. */
export function kindOfSource(source: string): ItemKind {
  return kindOf({ source, selected_by: source === "knowledge" ? "knowledge" : "" })
}

/** Rough tokens of a text: CJK characters count one each, the rest one per four characters. Only for splitting a source's exact total. */
export function estimateTokens(text: string): number {
  let cjk = 0
  for (const char of text) if (/[　-鿿가-힯＀-￯]/u.test(char)) cjk += 1
  const rest = [...text].length - cjk
  return Math.max(1, cjk + Math.ceil(rest / 4))
}

export type ItemShare = {
  readonly item: PackItem
  readonly kind: ItemKind
  readonly layer: ProductLayer
  /** Tokens attributed to the item: exact for the source, split by length inside it. */
  readonly tokens: number
  /** Share of the budget, 0 to 1. */
  readonly share: number
}

export type PackShares = {
  readonly items: readonly ItemShare[]
  /** The pack's own envelope and the memory view: `tokens_used` minus what the items took. Never negative. */
  readonly other: number
  readonly unused: number
  readonly budget: number
  readonly used: number
}

/**
 * Each item's share of the budget. With `route.sources`, a source's `used` is split across its items by estimated
 * length (sums are exact per source); without it, each item's own estimate is used and capped by `tokens_used`.
 */
export function packShares(pack: Pack): PackShares {
  const budget = Math.max(pack.budget_tokens, pack.tokens_used, 1)
  const estimates = pack.items.map((item) => estimateTokens(item.text))
  const sources = pack.route.sources
  const tokens = pack.items.map((item, index) => {
    const own = estimates[index] ?? 0
    const source = sources?.find((entry) => entry.source === item.source)
    if (source === undefined) return own
    const total = pack.items.reduce((sum, other, at) => (other.source === item.source ? sum + (estimates[at] ?? 0) : sum), 0)
    return total === 0 ? 0 : (source.used * own) / total
  })
  let sum = tokens.reduce((total, value) => total + value, 0)
  const scale = sum > pack.tokens_used && sum > 0 ? pack.tokens_used / sum : 1
  const items = pack.items.map((item, index): ItemShare => {
    const kind = kindOf(item)
    const value = Math.round((tokens[index] ?? 0) * scale)
    return { item, kind, layer: LAYER_OF_KIND[kind], tokens: value, share: value / budget }
  })
  sum = items.reduce((total, item) => total + item.tokens, 0)
  const unused = pack.route.unused_tokens ?? Math.max(0, pack.budget_tokens - pack.tokens_used)
  return { items, other: Math.max(0, pack.tokens_used - sum), unused, budget, used: pack.tokens_used }
}

/** Tokens per product layer, in a fixed order, for the summary line. */
export function layerTotals(shares: PackShares): Readonly<Record<ProductLayer, number>> {
  const totals: Record<ProductLayer, number> = { files: 0, knowledge: 0, memory: 0 }
  for (const item of shares.items) totals[item.layer] += item.tokens
  return totals
}

// ---- rules in plain words ----

/**
 * A rule name split into the message key that explains it and the values it names. The key is looked up in the
 * strings; an unknown rule keeps its code. Rule names never quote the task (`route.rules_fired`).
 */
export function ruleParts(rule: string): { readonly key: string; readonly values: Readonly<Record<string, string>> } {
  const parts = rule.split(":")
  const [head = "", second = "", third = ""] = parts
  if (head === "purpose") return { key: `rule.purpose.${second}`, values: { purpose: third } }
  if (head === "budget" && second === "table") return { key: "rule.budget.table", values: { kind: parts.slice(2).join(":") } }
  if (head === "budget" && second === "entry_share_lifted") return { key: "rule.budget.entry_share_lifted", values: { source: third } }
  if (head === "source" && second === "off") return { key: `rule.source.off.${parts[3] ?? ""}`, values: { source: third } }
  if (head === "table_aggregate" && second === "not_computed") return { key: "rule.table.not_computed", values: { reason: third } }
  if (head === "coverage" && second === "rerank") return { key: `rule.coverage.${parts.slice(1).join(".")}`, values: {} }
  if (head === "coverage") return { key: `rule.coverage.${second}`, values: { n: third } }
  if (head === "planner" && second === "fallback") return { key: "rule.planner.fallback", values: { reason: third } }
  if (head === "detail" && second === "full_items") return { key: "rule.detail.full_items", values: {} }
  if (head === "knowledge" && second === "skipped") return { key: "rule.knowledge.skipped", values: { reason: third } }
  if (head === "time") return { key: "rule.time", values: { mode: second } }
  return { key: `rule.${rule.replaceAll(":", ".")}`, values: {} }
}
