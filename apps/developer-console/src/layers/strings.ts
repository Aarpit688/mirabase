import { useCallback } from "react"

import { localeTable, tablesOf, useI18n, type Language } from "../i18n.ts"

/**
 * Text of the layer views (`src/layers/`): memory lifecycle, context composition, file history, knowledge relations.
 * Kept apart from `i18n.ts` like `observe/strings.ts`, so branches that edit the big table do not collide. Titles and
 * buttons are nouns or verb–object phrases; no vendor names.
 */
const en = {
  // memory lifecycle
  "ml.tab": "Lifecycle",
  "ml.decay": "Last served to an agent",
  "ml.decay.week": "Within 7 days",
  "ml.decay.month": "Within 30 days",
  "ml.decay.quarter": "Within 90 days",
  "ml.decay.idle": "Over 90 days",
  "ml.decay.never": "Never served",
  "ml.lanes": "Timeline",
  "ml.lanes.now": "Now",
  "ml.lanes.empty": "No memories in this state.",
  "ml.lanes.more": "Show {n} more",
  "ml.lane.hidden": "Text hidden",
  "ml.lane.show": "Show text",
  "ml.lane.hide": "Hide text",
  "ml.ended.replaced": "Replaced {date}",
  "ml.ended.superseded": "Closed {date}",
  "ml.ended.rejected": "Rejected {date}",
  "ml.ended.forgotten": "Forgotten {date}",
  "ml.event.recorded": "Took effect",
  "ml.event.replaced": "Replaced",
  "ml.event.forgotten": "Forgotten",
  "ml.event.served": "Last served",
  "ml.event.dormant": "Marked dormant",
  "ml.served.count": "Served {n} {n|time|times}",
  "ml.served.never": "Never served",
  "ml.dormant.quote_missing": "Dormant: source text removed",
  "ml.dormant.unused": "Dormant: not served for 90 days",
  "ml.replacedBy": "Now: {text}",
  "ml.down": "Dormant memories",
  "ml.down.marked": "Marked dormant",
  "ml.down.lead": "Dormant memories stay searchable but are left out of MEMORY.md, the index agents read first.",
  "ml.down.quote": "Source text removed",
  "ml.down.unused": "Not served for 90 days",
  "ml.down.mode": "Mode",
  "ml.down.mode.report": "Report only",
  "ml.down.mode.apply": "Mark dormant",
  "ml.down.view": "MEMORY.md after the last cleanup",
  "ml.down.before": "Before",
  "ml.down.after": "After",
  "ml.down.viewLine": "{memories} {memories|memory|memories} · {tokens} {tokens|token|tokens} at that time",
  "ml.down.undo": "Undo cleanup",
  "ml.down.undoing": "Undoing",
  "ml.down.undone": "Cleanup undone. Its marks are removed.",
  "ml.down.undoUntil": "Undo available until {time}",
  "ml.down.runUndone": "Undone",
  "ml.proposals": "Consolidation proposals",
  "ml.proposal.merge": "Merge",
  "ml.proposal.supersede": "Supersede",
  "ml.proposal.conflict": "Conflict",
  "ml.proposal.promote": "Promote",
  "ml.proposal.open": "Open",
  "ml.proposal.approved": "Approved",
  "ml.proposal.rejected": "Rejected",
  "ml.proposal.stale": "Stale",
  "ml.proposal.withdrawn": "Withdrawn",
  "ml.proposal.keep": "Keep",
  "ml.proposal.close": "Close",
  "ml.proposals.note": "Open proposals are decided through the API.",
  "ml.proposals.docs": "Read about memory proposals",
  "ml.proposal.notLoaded": "Memory not loaded",
  "ml.chains": "Value changes",
  "ml.chains.empty": "No replaced values.",
  "ml.chains.count": "{shown} of {n}",
  "ml.ledger": "Forget requests",
  "ml.ledger.summary": "{n} {n|request|requests} · {m} {m|memory|memories} forgotten",
  "ml.ledger.view": "View forget requests",
  // context composition
  "cx.detail.full": "Full text",
  "cx.detail.pointer": "Reference only",
  "cx.detail.card": "Summary",
  "cx.rule.other": "Other routing rule",
  "cx.src.memory": "Memory",
  "cx.src.agent_profile": "Agent profile",
  "cx.src.skills": "Skills",
  "cx.src.files": "Files",
  "cx.src.changes": "Recent changes",
  "cx.src.knowledge": "Knowledge",
  "cx.src.other": "Other",
  "cx.why.filled": "All that matched",
  "cx.why.filled_with_reflow": "All that matched, after reallocation",
  "cx.why.below_relevance_floor": "Below relevance threshold",
  "cx.why.budget_too_small": "Budget too small",
  "cx.why.budget_exhausted": "Budget used up",
  "cx.why.no_candidates": "No candidates",
  "cx.why.no_file_named_in_task": "No file named in the question",
  "cx.why.attached_to_items": "Attached to other items",
  "cx.why.memory_view_unchanged": "Memory view unchanged",
  "cx.why.other": "Other",
  "cx.val.task": "task",
  "cx.val.coding": "coding",
  "cx.val.research": "research",
  "cx.val.audit": "audit",
  "cx.val.debugging": "debugging",
  "cx.val.as_of": "a question about a past date",
  "cx.val.timeline": "a timeline question",
  "cx.val.error": "model error",
  "cx.val.invalid_json": "invalid plan",
  "cx.val.quota": "quota reached",
  "cx.val.timeout": "timed out",
  "cx.val.ambiguous_measure": "the measure is ambiguous",
  "cx.val.budget": "budget too small",
  "cx.val.other": "other",
  "rule.purpose.explicit": "Purpose set by the caller",
  "rule.purpose.inferred": "Purpose inferred from the task: {purpose}",
  "rule.purpose.planned": "Purpose set by the planner: {purpose}",
  "rule.budget.table": "Budget split for: {kind}",
  "rule.budget.entry_share_lifted": "One file exceeded its share in {source}; its best passage was trimmed to fit",
  "rule.tier.fast.lexical_only": "Fast tier: word match only",
  "rule.weights.caller": "Source weights set by the caller",
  "rule.weights.feedback": "Source weights adjusted by pack feedback",
  "rule.scope.no_visible_space": "No readable Space in scope",
  "rule.files.named_in_task": "Files named in the task were included",
  "rule.files.named_by_plan": "Files named by the planner were included",
  "rule.source.off.not_agent_caller": "{source} off: the caller is not an agent",
  "rule.source.off.weight_zero": "{source} off: weight set to 0",
  "rule.source.off.answer_default": "{source} off by default for answers",
  "rule.planner.planned": "Task planned by the model",
  "rule.planner.cache_hit": "Plan reused from cache",
  "rule.planner.fallback": "Planner skipped ({reason}); fixed rules used",
  "rule.planner.skipped.rerank_off": "Planner skipped: reranking is off",
  "rule.plan.weights.model": "Source weights set by the plan",
  "rule.plan.weights.needs": "Source weights set by the plan's needs",
  "rule.plan.weights_ignored.caller": "Plan weights ignored: the caller set weights",
  "rule.coverage.gaps": "Coverage check found {n} {n|gap|gaps}",
  "rule.coverage.filled": "Coverage fill added {n} {n|item|items}",
  "rule.rerank.budget_exceeded": "Reranking exceeded its time budget; fused order kept",
  "rule.coverage.rerank.budget_exceeded": "Coverage fill reranking exceeded its time budget",
  "rule.table_aggregate.computed": "Table total computed over every row",
  "rule.table.not_computed": "Table total not computed: {reason}",
  "rule.detail.full_items": "More full passages for the larger budget",
  "rule.knowledge.skipped": "Facts not used in place of passages: {reason}",
  "rule.time": "Time question: {mode}",
  // file history
  "fh.title": "Versions",
  "fh.loading": "Loading versions…",
  "fh.view": "View",
  "fh.unavailable": "Version history is not available on this deployment.",
  "fh.op.create": "Created",
  "fh.op.update": "Updated",
  "fh.op.revert": "Reverted",
  "fh.op.copy": "Copied",
  "fh.op.merge": "Merged",
  "fh.op.proposal_accept": "Proposal approved",
  "fh.write.patch": "Partial edit",
  "fh.write.rewrite": "Full rewrite",
  "fh.edits": "{n} {n|edit|edits}",
  "fh.changed": "{pct}% changed",
  "fh.by": "Written by {who}",
  "fh.unattributed": "Writer not shown",
  "fh.more": "{n} earlier {n|version|versions} not listed",
  "fh.older": "Earlier versions not listed",
  "fh.legend.patch": "Partial edit",
  "fh.legend.rewrite": "Full rewrite",
  "rc.title": "Recent changes",
  "rc.created": "Added",
  "rc.updated": "Changed",
  // knowledge relations
  "kr.title": "Facts and relations",
  "kr.loading": "Loading facts…",
  "kr.empty": "No facts.",
  "kr.note": "Facts with the sources that state them and the relations the service records.",
  "ke.title": "Entities",
  "ke.help": "About entities",
  "ke.note": "People, places and products your facts name, with how many facts name each. Only facts you can read count.",
  "ke.facts": "{n} {n|fact|facts}",
  "ke.lastSeen": "Last seen {at}",
  "ke.source": "Source",
  "ke.more": "The {shown} most-named {shown|entity|entities}",
  "kr.help": "About this view",
  "kr.states": "Stated in",
  "kr.rel.updates": "Updates",
  "kr.rel.extends": "Extends",
  "kr.rel.derives": "Derives",
  "kr.rel.contradicts": "Contradicts",
  "kr.rel.supports": "Same source sentence",
  "kr.rel.merged_from": "Merged from",
  "kr.outside": "Related fact not in this list",
  "kr.sources": "Sources",
  "kr.relations": "Relations",
  "kr.none": "None recorded",
  "kr.select": "Select a fact to see its quotes.",
  "kr.count": "The {n} {n|fact|facts} with the most sources, of {total}",
}

export type LayerKey = keyof typeof en

// Chinese and Spanish are the `layers` table of `locales/<language>.json` (`localeTable` in `i18n.ts`).

export type LayerTranslate = (key: LayerKey, values?: Readonly<Record<string, string | number>>) => string

/** `{n|one|other}` picks the word by `n` (English and Spanish), as in `i18n.ts`. */
function plural(text: string, name: string, value: string): string {
  return text.replace(new RegExp(`\\{${name}\\|([^|}]*)\\|([^}]*)\\}`, "gu"), (_all, one: string, other: string) => (value === "1" ? one : other))
}

export function layerTranslator(language: Language): LayerTranslate {
  return (key, values = {}) => Object.entries(values).reduce(
    (text, [name, value]) => plural(text, name, String(value)).replaceAll(`{${name}}`, String(value)),
    localeTable(language, "layers")?.[key] ?? en[key],
  )
}

/** Dynamic keys (rule names, kinds); falls back when there is none. */
export function layerLookup(language: Language, key: string, fallback: string): string {
  return localeTable(language, "layers")?.[key] ?? (en as Readonly<Record<string, string>>)[key] ?? fallback
}

export function useLayerText(): { readonly l: LayerTranslate; readonly language: Language; readonly lookupL: (key: string, fallback: string) => string } {
  const { language } = useI18n()
  const lookupL = useCallback((key: string, fallback: string) => layerLookup(language, key, fallback), [language])
  return { l: layerTranslator(language), language, lookupL }
}

/** The table in every language, for the tests that compare the languages. */
export const LAYER_STRINGS = tablesOf<LayerKey>("layers", en)
