import { hookRegistry, runAfterRetrieve, type RetrievedResult } from "../../adapters/registry/hooks.js"
import type { MemoryContextSection } from "../../contracts/memory-context-contract.js"
import { packMeasures, type PackMetering, type RoutedContext, type RoutedItem } from "./assemble.js"
import { WHOLE_TEXT } from "./graded-detail.js"
import { ITEM_ORIGIN } from "./item-origin.js"
import type { ContextSource } from "./plan.js"

/**
 * Applies the deployment's `afterRetrieve` hooks (`adapters/registry/hooks.ts`) to a finished context pack. It runs
 * last: the pack's content has passed its final authorization and is packed, so a hook sees exactly what the caller
 * may read, and what it returns is not searched, ranked or authorized again.
 *
 * That is safe because of what a hook can do here, which this module enforces rather than trusts:
 *
 * - The hook gets one result per piece of text in the pack (each item's passage, the memory attached to an item, each
 *   memory section), under an id made for this call. It answers with ids. `runAfterRetrieve` fails the request on an
 *   id it did not hand out, so there is no way to name content that was not in the pack.
 * - For a kept result only `text` is taken from the hook. The entry, version, Space, path, citation id and every
 *   other field stay the engine's, so a hook cannot re-point a citation at another file.
 * - Dropping needs no check: less content is always within what the caller may read.
 *
 * The pack's numbers follow the change: `tokens_used` is recounted, the per-source `used` and `picked` are adjusted
 * with the same measures packing used, and a rewrite that makes the pack longer than its budget costs items from the
 * end. `route.rules_fired` says that hooks changed the pack (`hooks:after_retrieve:…`, counts only).
 *
 * With no hook registered, and when the hooks change nothing, the same object is returned.
 */
export type HookedPack = {
  readonly context: RoutedContext
  /** The item the pack had before the hooks, for an item of the returned context (by citation id). */
  readonly original: (item: { readonly citation_id?: string }) => RoutedItem | undefined
}

type Slot =
  | { readonly kind: "item"; readonly index: number }
  | { readonly kind: "attached"; readonly index: number }
  | { readonly kind: "view"; readonly index: number }
  | { readonly kind: "task"; readonly index: number }

export async function applyAfterRetrieveHooks(input: {
  readonly context: RoutedContext
  readonly packId: string
  readonly plan: PackMetering
  readonly tenant: string
  readonly task: string
  readonly signal?: AbortSignal | undefined
}): Promise<HookedPack | undefined> {
  if (!hookRegistry.has("afterRetrieve")) return undefined
  const { context, packId, plan } = input
  const slots = new Map<string, Slot>()
  const results: RetrievedResult[] = []
  const offer = (slot: Slot, result: Omit<RetrievedResult, "id">): void => {
    const id = `r${String(results.length + 1)}`
    slots.set(id, slot)
    results.push({ id, ...result })
  }
  context.items.forEach((item, index) => {
    const located = {
      title: item.title, entry_id: item.entry_id, version_id: item.version_id,
      ...(item.space_id === undefined ? {} : { space_id: item.space_id }),
      ...(item.path === undefined ? {} : { path: item.path }),
      ...(item.url === undefined ? {} : { url: item.url }),
    }
    offer({ kind: "item", index }, { kind: "passage", text: item.text, ...located })
    if (item.memory !== undefined) offer({ kind: "attached", index }, { kind: "memory", text: item.memory.text, ...located })
  })
  const sectionResult = (section: MemoryContextSection): Omit<RetrievedResult, "id"> => ({
    kind: "memory", text: section.text,
    ...(section.source_ref.entry_id === undefined ? {} : { entry_id: section.source_ref.entry_id }),
    ...(section.source_ref.version_id === undefined ? {} : { version_id: section.source_ref.version_id }),
    ...(section.source_ref.space_id === undefined ? {} : { space_id: section.source_ref.space_id }),
  })
  const view = context.memory_view?.sections ?? []
  const taskMemory = context.memory_for_task?.sections ?? []
  view.forEach((section, index) => { offer({ kind: "view", index }, sectionResult(section)) })
  taskMemory.forEach((section, index) => { offer({ kind: "task", index }, sectionResult(section)) })
  if (results.length === 0) return undefined

  const outcome = await runAfterRetrieve(
    { tenant: input.tenant, space_ids: context.scope_used.space_ids, task: input.task, results },
    { signal: input.signal },
  )
  if (outcome.dropped === 0 && outcome.rewritten === 0) return undefined

  // Rebuild from the engine's own objects; from the hook only "kept or not" and the text.
  const kept = (kind: Slot["kind"], index: number): string | undefined => {
    for (const [id, slot] of slots) if (slot.kind === kind && slot.index === index) return outcome.kept.get(id)
    return undefined
  }
  let items: RoutedItem[] = []
  const droppedCitations: string[] = []
  context.items.forEach((item, index) => {
    const text = kept("item", index)
    if (text === undefined) { droppedCitations.push(item.citation_id); return }
    const memoryText = item.memory === undefined ? undefined : kept("attached", index)
    if (text === item.text && memoryText === item.memory?.text) { items.push(item); return }
    // The passage a focused excerpt was cut from is the text before the hook: it does not travel with a rewritten item,
    // and neither does the item's origin (its offset described the text before the hook).
    const { memory, [WHOLE_TEXT]: _whole, [ITEM_ORIGIN]: _origin, ...rest } = item
    items.push({ ...rest, text, ...(memory === undefined || memoryText === undefined ? {} : { memory: { ...memory, text: memoryText } }) })
  })
  for (const citation of droppedCitations) items = packMeasures.withoutCitation(items, citation)
  const sectionsAfter = (kind: "view" | "task", sections: readonly MemoryContextSection[]): readonly MemoryContextSection[] =>
    sections.flatMap((section, index) => {
      const text = kept(kind, index)
      return text === undefined ? [] : [text === section.text ? section : { ...section, text }]
    })
  const viewAfter = sectionsAfter("view", view)
  const taskAfter = sectionsAfter("task", taskMemory)

  const { memory_view: _view, memory_for_task: _task, ...bare } = context
  const { memory_view_etag: _etag, ...withoutView } = bare
  const build = (list: readonly RoutedItem[], trimmed: number, withMemory = true): RoutedContext => {
    const used = (source: ContextSource, from: readonly RoutedItem[]): number =>
      from.filter((item) => item.source === source).reduce((sum, item) => sum + packMeasures.item(plan, item), 0)
    const memoryDelta = packMeasures.view(plan, withMemory ? viewAfter : []) - packMeasures.view(plan, view)
      + packMeasures.taskMemory(plan, withMemory ? taskAfter : []) - packMeasures.taskMemory(plan, taskMemory)
    let freed = 0
    const sources = context.route.sources.map((report) => {
      const delta = used(report.source, list) - used(report.source, context.items) + (report.source === "memory" ? memoryDelta : 0)
      freed -= delta
      return {
        ...report,
        used: Math.max(0, report.used + delta),
        picked: Math.max(0, report.picked - context.items.filter((item) => item.source === report.source).length + list.filter((item) => item.source === report.source).length),
      }
    })
    const rules = [
      ...(outcome.dropped === 0 ? [] : [`hooks:after_retrieve:dropped:${String(outcome.dropped)}`]),
      ...(outcome.rewritten === 0 ? [] : [`hooks:after_retrieve:rewritten:${String(outcome.rewritten)}`]),
      ...(trimmed === 0 ? [] : [`hooks:after_retrieve:trimmed:${String(trimmed)}`]),
    ]
    return packMeasures.whole({
      ...(withMemory ? bare : withoutView),
      // An emptied view is still "the view was sent": the caller's etag stays valid for what this deployment gives it.
      ...(!withMemory || context.memory_view === undefined ? {} : { memory_view: { sections: viewAfter } }),
      ...(!withMemory || context.memory_for_task === undefined || taskAfter.length === 0 ? {} : { memory_for_task: { sections: taskAfter } }),
      items: list,
      route: { ...context.route, rules_fired: [...context.route.rules_fired, ...rules], sources, unused_tokens: Math.max(0, context.route.unused_tokens + freed) },
    }, packId, plan.metering, plan.compactView)
  }
  // A rewrite may be longer than what it replaced. The budget is the caller's; items go from the end until it holds.
  let trimmed = 0
  let hooked = build(items, trimmed)
  const limit = plan.metering === "compact" ? context.budget_tokens : Math.max(context.budget_tokens, context.tokens_used)
  // A rewritten memory block can exceed the entire prompt budget even with no passages. Drop it with its ETag first.
  const omitMemory = hooked.tokens_used > limit && viewAfter.length + taskAfter.length > 0
    && build([], items.length).tokens_used > limit
  if (omitMemory) {
    trimmed += viewAfter.length + taskAfter.length
    hooked = build(items, trimmed, false)
  }
  while (hooked.tokens_used > limit && items.length > 0) {
    const last = items[items.length - 1]
    items = packMeasures.withoutCitation(items.slice(0, -1), last?.citation_id ?? "")
    trimmed += 1
    hooked = build(items, trimmed, !omitMemory)
  }
  if (plan.metering === "compact") {
    hooked = { ...hooked, route: { ...hooked.route, unused_tokens: Math.max(0, hooked.budget_tokens - hooked.tokens_used) } }
  }
  const originals = new Map(context.items.map((item) => [item.citation_id, item]))
  return { context: hooked, original: (item) => (item.citation_id === undefined ? undefined : originals.get(item.citation_id)) }
}
