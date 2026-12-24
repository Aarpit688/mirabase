/**
 * The memory layer's lifecycle, as pure functions: which state a memory is in, how long since an agent was last served
 * it, and the chains of values that replaced one another. `MemoryLife.tsx` draws them; `layers.test.ts` tests them.
 *
 * Every state here is one the service records. Nothing is inferred from age alone:
 * - `replaced`: another memory took over, and the service names it or dates it: a newer value of the same attribute
 *   (`valid_to`, still confirmed), or a memory an edit of the source or a correction closed (`replaced_by`).
 * - `superseded`: closed with no successor named: merged by an approved consolidation, recorded as already past, or a
 *   copy of a corrected statement that the correction's `supersedes` does not name.
 * - `dormant`: dreaming marked it (`quote_missing` or `unused`). Left out of `MEMORY.md`, still searchable.
 * - `forgotten`: removed at a user's request or by `DELETE /v2/memories/{id}`. Gone from every read but this list.
 * Down-weighting by recency is ranking inside retrieval and is not reported per memory, so the decay encoding uses only
 * the last time a memory was served, when the deployment reports it.
 */
import { HISTORY_LISTS, MEMORY_LISTS, type Memory, type MemoryList, type Snapshot } from "../space-data.ts"
import { tallyOf, type Tally } from "../tally.ts"

export const LIFE_STATES = ["in_effect", "candidate", "dormant", "replaced", "superseded", "rejected", "forgotten"] as const
export type LifeState = (typeof LIFE_STATES)[number]

/** A glyph per state, so the state never rests on colour alone. */
export const LIFE_GLYPH: Readonly<Record<LifeState, string>> = {
  in_effect: "●", candidate: "◇", dormant: "◌", replaced: "◐", superseded: "⊘", rejected: "−", forgotten: "×",
}

/**
 * The one swatch per state (glyph and colour): the status chip of the table and the detail card, the Profile, the
 * graph's nodes and legend, and the Timeline all draw a state with it, so a candidate looks the same everywhere.
 * In effect is solid, a candidate hollow, an ended state half, crossed or struck.
 */
export const LIFE_SWATCH: Readonly<Record<LifeState, { readonly glyph: string; readonly rgb: readonly [number, number, number] }>> = {
  in_effect: { glyph: LIFE_GLYPH.in_effect, rgb: [0, 128, 107] },
  candidate: { glyph: LIFE_GLYPH.candidate, rgb: [186, 49, 150] },
  dormant: { glyph: LIFE_GLYPH.dormant, rgb: [118, 134, 96] },
  replaced: { glyph: LIFE_GLYPH.replaced, rgb: [98, 103, 127] },
  superseded: { glyph: LIFE_GLYPH.superseded, rgb: [98, 103, 127] },
  rejected: { glyph: LIFE_GLYPH.rejected, rgb: [128, 128, 128] },
  forgotten: { glyph: LIFE_GLYPH.forgotten, rgb: [128, 128, 128] },
}

/** The CSS colour of a state's swatch. */
export function lifeColor(state: LifeState): string {
  const [r, g, b] = LIFE_SWATCH[state].rgb
  return `rgb(${String(r)}, ${String(g)}, ${String(b)})`
}

/** States a memory has left for good: no serving band, an end date instead. */
export const ENDED_STATES: ReadonlySet<LifeState> = new Set<LifeState>(["replaced", "superseded", "rejected", "forgotten"])

/**
 * When a memory left its state for good, as far as the service records it: the forget time for a forgotten one, and for
 * the others `valid_to`, which closing a memory sets, else the last update. `undefined` for a memory in effect.
 */
export function endedAt(memory: Pick<Memory, "valid_to" | "forgotten_at" | "updated_at">, state: LifeState): string | undefined {
  if (!ENDED_STATES.has(state)) return undefined
  if (state === "forgotten") return memory.forgotten_at ?? memory.updated_at
  return memory.valid_to ?? memory.updated_at
}

/** Where a memory's lane ends: the date it ended (`endedAt`, the date its label names), or now while it is in effect. */
export function laneEnd(memory: Pick<Memory, "status" | "valid_to" | "replaced_by" | "dormant" | "forgotten_at" | "updated_at">, now = Date.now()): number {
  const ended = endedAt(memory, lifeStateOf(memory, now))
  const at = ended === undefined ? Number.NaN : Date.parse(ended)
  return Number.isFinite(at) ? Math.min(at, now) : now
}

/** The one state a memory is shown in. A forgotten or closed memory wins over a mark it may still carry. */
export function lifeStateOf(memory: Pick<Memory, "status" | "valid_to" | "replaced_by" | "dormant" | "forgotten_at">, now = Date.now()): LifeState {
  if ((memory.status as string) === "forgotten" || memory.forgotten_at !== undefined) return "forgotten"
  if (memory.status === "rejected") return "rejected"
  if (memory.status === "superseded") return memory.replaced_by === undefined ? "superseded" : "replaced"
  if (memory.valid_to !== undefined && Date.parse(memory.valid_to) <= now) return "replaced"
  if (memory.dormant !== undefined) return "dormant"
  if (memory.status === "candidate") return "candidate"
  return "in_effect"
}

export function lifeCounts(memories: readonly Memory[], now = Date.now()): Readonly<Record<LifeState, number>> {
  const counts = Object.fromEntries(LIFE_STATES.map((state) => [state, 0])) as Record<LifeState, number>
  for (const memory of memories) counts[lifeStateOf(memory, now)] += 1
  return counts
}

// ---- counting: what the lists read so far can say about a state ----

/**
 * The lists each state is read from (`MEMORY_LISTS`), in the order "Load more" reads them. A replaced value is in the
 * default list (confirmed, with an end date) or closed; and which of the closed ones count as replaced can depend on the
 * memory that took over. So those two states are counted exactly only once both lists are read. Forgotten memories are
 * in none of them: the Timeline reads them itself.
 */
export const STATE_LISTS: Readonly<Record<LifeState, readonly MemoryList[]>> = {
  in_effect: ["memories"], candidate: ["memories"], dormant: ["memories"],
  replaced: ["superseded", "memories"], superseded: ["superseded", "memories"], rejected: ["rejected"], forgotten: [],
}

/**
 * Where the memory lists stand: how far each is read (`more`), which are still on their way, which failed, and which of
 * those still hold the rows of an earlier read (`stale`: some of them may be gone since).
 */
export type ListsRead = {
  readonly more: Snapshot["more"]
  readonly pending: readonly MemoryList[]
  readonly failed: readonly MemoryList[]
  readonly stale: readonly MemoryList[]
}

/** `awaited`: the board asks for the history lists, so one it does not hold is on its way unless its read failed. */
export function listsRead(snapshot: Pick<Snapshot, MemoryList | "more" | "unread">, awaited: boolean): ListsRead {
  const failed = snapshot.unread ?? []
  const stale = failed.filter((list) => (snapshot[list]?.length ?? 0) > 0)
  return { more: snapshot.more, failed, stale, pending: awaited ? HISTORY_LISTS.filter((list) => snapshot[list] === undefined && !failed.includes(list)) : [] }
}

/**
 * The count of one state (`undefined`: every state) as it may be written: exact when reading further pages cannot
 * change it, a lower bound while its lists have more, and `undefined` (shown as "–") when it is neither: a list is on
 * its way or could not be read, or the state is "closed" while a list has more. A closed memory becomes a replaced one
 * when the memory that took over is read, so the closed ones loaded so far are not even a lower bound. Every state
 * together is a lower bound where a list that failed was never read, and unknown where it still holds older rows.
 */
export function stateTally(state: LifeState | undefined, n: number, lists: ListsRead): Tally | undefined {
  const needed = state === undefined ? MEMORY_LISTS : STATE_LISTS[state]
  if (needed.some((list) => lists.pending.includes(list))) return undefined
  const failed = needed.some((list) => lists.failed.includes(list))
  const open = needed.some((list) => lists.more[list] !== undefined)
  if (state === undefined) return lists.stale.length > 0 ? undefined : tallyOf(n, !failed && !open)
  if (failed || (open && state === "superseded")) return undefined
  return tallyOf(n, !open)
}

// ---- decay: time since an agent was last served the memory ----

export const DECAY_BANDS = ["week", "month", "quarter", "idle", "never"] as const
export type DecayBand = (typeof DECAY_BANDS)[number]

/** Days that close each band. 90 is the dormancy rule's idle window (`DORMANCY_IDLE_DAYS`). */
export const DECAY_DAYS: Readonly<Record<Exclude<DecayBand, "idle" | "never">, number>> = { week: 7, month: 30, quarter: 90 }

/**
 * How a band is drawn: opacity of the mark and the style of its ring. The ring carries the meaning on its own (solid,
 * dashed, dotted, none), so the encoding does not depend on telling grey levels apart.
 */
export const DECAY_STYLE: Readonly<Record<DecayBand, { readonly opacity: number; readonly ring: "solid" | "dashed" | "dotted" | "none" }>> = {
  week: { opacity: 1, ring: "solid" },
  month: { opacity: 0.78, ring: "solid" },
  quarter: { opacity: 0.56, ring: "dashed" },
  idle: { opacity: 0.34, ring: "dotted" },
  never: { opacity: 0.34, ring: "none" },
}

/**
 * The band of a memory, or `undefined` when the deployment does not report serving for it (no `served`): the view then
 * draws no decay at all rather than a guess.
 */
export function decayOf(memory: Pick<Memory, "served">, now = Date.now(), state?: LifeState): DecayBand | undefined {
  // A memory that has ended is not served any more: a serving band beside it would say it still is.
  if (memory.served === undefined || (state !== undefined && ENDED_STATES.has(state))) return undefined
  const last = memory.served.last_served_at
  if (last === undefined || memory.served.count === 0) return "never"
  const days = (now - Date.parse(last)) / 86_400_000
  if (!Number.isFinite(days)) return undefined
  if (days <= DECAY_DAYS.week) return "week"
  if (days <= DECAY_DAYS.month) return "month"
  if (days <= DECAY_DAYS.quarter) return "quarter"
  return "idle"
}

/** Whether any memory carries serving data: the decay legend and encoding appear only then. */
/**
 * The live data adapter for serving: where the deployment runs dreaming, every distilled memory is
 * reported on (`last_served_at`, absent when never served), so it gets `served`; elsewhere nothing is added and the decay
 * view stays hidden. A memory that already has `served` (the demo) is left as it is.
 */
export function withLiveServing(memories: readonly Memory[], dreamingOn: boolean): readonly Memory[] {
  if (!dreamingOn) return memories
  return memories.map((memory) => memory.served !== undefined || !memory.id.startsWith("distill:") ? memory
    : { ...memory, served: memory.last_served_at === undefined ? {} : { last_served_at: memory.last_served_at } })
}

export function hasServing(memories: readonly Pick<Memory, "served">[]): boolean {
  return memories.some((memory) => memory.served !== undefined)
}

// ---- value changes: old value → new value ----

export type ValueStep = { readonly id: string; readonly text: string; readonly from?: string; readonly to?: string; readonly state: LifeState }
export type ValueChain = { readonly steps: readonly ValueStep[]; readonly changedAt: string }

/**
 * Chains of values, oldest first. Links come from `replaced_by` (evidence-based memory: a newer value of an attribute)
 * and `supersedes` (the newer memory names the one it closed). A memory outside the loaded list is still a step when a
 * link names it (`replaced_by` carries its text). Cycles are cut.
 */
export function valueChains(memories: readonly Memory[], now = Date.now()): readonly ValueChain[] {
  const byId = new Map(memories.map((memory) => [memory.id, memory]))
  const next = new Map<string, { readonly id: string; readonly text: string }>()
  for (const memory of memories) {
    if (memory.replaced_by !== undefined) next.set(memory.id, memory.replaced_by)
    if (memory.supersedes !== undefined && !next.has(memory.supersedes)) next.set(memory.supersedes, { id: memory.id, text: memory.text })
  }
  const hasPrevious = new Set([...next.values()].map((link) => link.id))
  const heads = [...next.keys()].filter((id) => !hasPrevious.has(id))
  const chains: ValueChain[] = []
  for (const head of heads) {
    const steps: ValueStep[] = []
    const seen = new Set<string>()
    let id: string | undefined = head
    let text = byId.get(head)?.text ?? ""
    while (id !== undefined && !seen.has(id)) {
      seen.add(id)
      const memory = byId.get(id)
      const link = next.get(id)
      const state = memory === undefined ? "in_effect" : lifeStateOf(memory, now)
      const from = memory?.valid_from ?? memory?.created_at
      // An ended value ends on the date its lane and its label use (`endedAt`), so one memory has one end date.
      const to = (memory === undefined ? undefined : endedAt(memory, state)) ?? memory?.valid_to
        ?? (link === undefined ? undefined : byId.get(link.id)?.valid_from ?? byId.get(link.id)?.created_at)
      steps.push({
        id, text: memory?.text ?? text, state,
        ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }),
      })
      text = link?.text ?? ""
      id = link?.id
    }
    if (steps.length > 1) chains.push({ steps, changedAt: steps[steps.length - 2]?.to ?? steps[steps.length - 1]?.from ?? "" })
  }
  return chains.sort((a, b) => b.changedAt.localeCompare(a.changedAt))
}

// ---- the lanes: one memory's life on a shared time axis ----

export type LifeEvent = { readonly kind: "recorded" | "replaced" | "dormant" | "forgotten" | "served"; readonly at: string }

/** The dated events of one memory, in time order. A dormant mark is an event when the API dates it (`marked_at`). */
export function lifeEvents(memory: Memory): readonly LifeEvent[] {
  const events: LifeEvent[] = [{ kind: "recorded", at: memory.valid_from ?? memory.created_at }]
  if (memory.valid_to !== undefined) events.push({ kind: "replaced", at: memory.valid_to })
  if (memory.dormant?.marked_at !== undefined) events.push({ kind: "dormant", at: memory.dormant.marked_at })
  if (memory.forgotten_at !== undefined) events.push({ kind: "forgotten", at: memory.forgotten_at })
  if (memory.served?.last_served_at !== undefined) events.push({ kind: "served", at: memory.served.last_served_at })
  return events.filter((event) => Number.isFinite(Date.parse(event.at))).sort((a, b) => a.at.localeCompare(b.at))
}

export type Extent = { readonly start: number; readonly end: number }

/** The time span the lanes share: first event to `now`, padded so a mark at either end is not cut. */
export function extentOf(memories: readonly Memory[], now = Date.now()): Extent {
  let start = now
  for (const memory of memories) for (const event of lifeEvents(memory)) start = Math.min(start, Date.parse(event.at))
  const span = Math.max(now - start, 86_400_000)
  return { start: start - span * 0.02, end: now + span * 0.02 }
}

/** Where a moment falls on the lanes, from 0 to 1, clamped. */
export function positionOf(at: string | number, extent: Extent): number {
  const time = typeof at === "number" ? at : Date.parse(at)
  if (!Number.isFinite(time) || extent.end <= extent.start) return 0
  return Math.min(1, Math.max(0, (time - extent.start) / (extent.end - extent.start)))
}

/**
 * The memories worth a lane, most telling first: every memory with a life event (forgotten, replaced, closed, dormant,
 * rejected), then candidates, then the rest by most recent. At most `limit`.
 */
export function laneOrder(memories: readonly Memory[], limit: number, now = Date.now()): readonly Memory[] {
  const rank: Readonly<Record<LifeState, number>> = { forgotten: 0, replaced: 1, superseded: 2, dormant: 3, rejected: 4, candidate: 5, in_effect: 6 }
  return [...memories]
    .sort((a, b) => rank[lifeStateOf(a, now)] - rank[lifeStateOf(b, now)] || (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
    .slice(0, limit)
}

/**
 * The ticks the axis can label at `width` pixels: neighbours closer than `gap` pixels are skipped, and so is any tick
 * that close to "Now", whose label sits at the right end.
 */
export function axisTicks(extent: Extent, width: number, now: number, gap = 56): readonly number[] {
  const at = (time: number): number => positionOf(time, extent) * width
  const kept: number[] = []
  for (const tick of ticksOf(extent)) {
    if (Math.abs(at(tick) - at(now)) < gap) continue
    const last = kept[kept.length - 1]
    if (last !== undefined && at(tick) - at(last) < gap) continue
    kept.push(tick)
  }
  return kept
}

/** Axis ticks: the first of each month for spans over 60 days, else every 7 days from the first whole day (UTC). */
export function ticksOf(extent: Extent): readonly number[] {
  const ticks: number[] = []
  const span = extent.end - extent.start
  const first = new Date(extent.start)
  if (span > 60 * 86_400_000) {
    const cursor = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1))
    while (cursor.getTime() < extent.end && ticks.length < 24) {
      ticks.push(cursor.getTime())
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }
    return ticks
  }
  const day = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate() + 1)
  for (let at = day; at < extent.end && ticks.length < 24; at += 7 * 86_400_000) ticks.push(at)
  return ticks
}

/**
 * Text a user asked to forget, with credential-like spans masked before it is shown: key and token shapes, long
 * hexadecimal or base64 runs, and the value after "password", "token", "secret" or "key". The rest stays readable, so
 * an owner can tell what a request covered without the console re-displaying a secret.
 */
export function maskSecrets(text: string): string {
  return text
    .replace(/(?<![A-Za-z])(password|passwd|pwd|token|secret|api[ _-]?key|key|密码|口令|令牌|密钥)(\s*[:=：]\s*|\s+is\s+|\s*是\s*)(\S+)/giu, (_match, label: string, sep: string) => `${label}${sep}••••••`)
    .replace(/\b(?:sk|pk|rk|ghp|gho|xox[abp]|AKIA|mb)[-_A-Za-z0-9]{12,}\b/g, "••••••")
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, "••••••")
    .replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, "••••••")
}
