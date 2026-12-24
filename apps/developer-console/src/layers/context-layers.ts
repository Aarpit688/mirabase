/**
 * The context compiler's choices, as pure functions: what kind of thing each item of a pack is, how long a text is in
 * tokens, and what a routing rule says. `pages/context/` draws them; `layers.test.ts` tests them.
 *
 * What the API gives (`schema/developer/retrieval.tsp`): per item `source`, `selected_by`, `detail`, `flags`; per
 * source `route.sources[].used` (exact tokens). Per-item tokens are not in the response.
 */

import { COMPUTED_TABLE_PREFIX } from "../knowledge-model.ts"

export const ITEM_KINDS = ["file", "fact", "table", "memory", "profile", "change", "skill"] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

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

/**
 * Which kind an item is. `selected_by` decides first (a knowledge fact or a computed table is a passage's replacement);
 * a computed table total is also known by its first words. The Context page groups by this.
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
