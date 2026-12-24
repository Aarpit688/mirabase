/**
 * Needs you: the rows of Home that ask the person for something, what an agent waits for first. Pure: Home gives what
 * it has read (the needs store, the keys, today's requests, the alerts, the usage), this decides the rows. At most
 * `cap` rows per kind, then one row for the rest of that kind. A count is true or a lower bound (`Tally`).
 */
import type { ApiKey, BillingAlert, Capability } from "../../api.ts"
import type { RequestLog } from "../../observe/types.ts"
import type { Entry, Memory } from "../../space-data.ts"
import { tallyOf, type Tally } from "../../tally.ts"

export const NEEDS_CAP = 2
/** A key that expires within this many days asks to be replaced. */
export const KEY_DAYS = 7
/** A usage meter at or above this share is a row, unless an alert already says it. */
export const USAGE_SHARE = 0.8

const DAY_MS = 86_400_000

export type FailCause = "rate" | "auth" | "server"

export type NeedRow =
  | { readonly type: "memory"; readonly key: string; readonly memory: Memory }
  | { readonly type: "moreReview"; readonly key: string; readonly n: Tally }
  | { readonly type: "failed"; readonly key: string; readonly entry: Entry }
  | { readonly type: "moreFailed"; readonly key: string; readonly n: Tally; readonly entries: readonly Entry[] }
  | { readonly type: "key"; readonly key: string; readonly apiKey: ApiKey; readonly days: number }
  | { readonly type: "moreKeys"; readonly key: string; readonly n: number }
  | { readonly type: "agent"; readonly key: string; readonly agent: string; readonly sample: RequestLog; readonly n: Tally; readonly cause: FailCause }
  /** `cause`: what the rest failed of, when it is one kind of failure. */
  | { readonly type: "moreAgents"; readonly key: string; readonly n: number; readonly cause: FailCause | undefined }
  | { readonly type: "alert"; readonly key: string; readonly alert: BillingAlert }
  | { readonly type: "moreAlerts"; readonly key: string; readonly n: Tally }
  | { readonly type: "usage"; readonly key: string; readonly percent: number; readonly resets: string }
  | { readonly type: "space"; readonly key: string; readonly spaceId: string; readonly name: string; readonly failed: Tally; readonly review: Tally }
  | { readonly type: "moreSpaces"; readonly key: string; readonly n: number }
  | { readonly type: "reviews"; readonly key: string; readonly n: number }

export type Usage = { readonly used: number; readonly limit: number; readonly resets: string }

export type NeedsInput = {
  readonly spaceId: string
  /** Failed files and memories to review of every Space, those this person can do something about (`actionable`). */
  readonly failed: readonly Entry[] | undefined
  readonly review: readonly Memory[] | undefined
  /** False when the store read a full page: counts are lower bounds. */
  readonly complete: boolean
  /** Failed files the person set aside in this Space (entry ids). */
  readonly ignored: readonly string[]
  /** Memories decided on this page (held or sent): they stay where they were, drawn settled. */
  readonly decided: ReadonlySet<string>
  /** The memory rows drawn so far on this page, in order: a row keeps its place while others are decided. */
  readonly drawn: readonly Memory[]
  /** Owners and Admins only; `undefined` for a Member and until read. */
  readonly keys: readonly ApiKey[] | undefined
  /** Today's agent requests (Owners and Admins); `requestsFrom`: the oldest time read, when not all of today was. */
  readonly requests: readonly RequestLog[] | undefined
  readonly requestsFrom: string | undefined
  readonly agentName: (row: RequestLog) => string
  readonly alerts: readonly BillingAlert[] | undefined
  /** More unacknowledged alerts than the page read. */
  readonly alertsMore: boolean
  readonly usage: Usage | undefined
  /** The names of the Spaces the person can open, by id. A Space that is not here is not named. */
  readonly spaceNames: ReadonlyMap<string, string> | undefined
  /** Local edition: proposals waiting on the Reviews page. */
  readonly reviews: number | undefined
  readonly now: Date
  readonly cap?: number
}

/**
 * What this person can do something about: a memory is theirs to settle with the capability to confirm, a failed file
 * theirs to reprocess with the one to write, and neither in a Space they only read (`readOnly`). The rest would be a
 * row that asks for what the person may not do.
 */
export function actionable(
  needs: { readonly failed: readonly Entry[]; readonly review: readonly Memory[] } | undefined, granted: ReadonlySet<Capability>, readOnly: ReadonlySet<string>,
): Pick<NeedsInput, "failed" | "review"> {
  if (needs === undefined) return { failed: undefined, review: undefined }
  return {
    failed: granted.has("knowledge:write") ? needs.failed.filter((entry) => entry.space_id === undefined || !readOnly.has(entry.space_id)) : [],
    review: granted.has("memory:confirm") ? needs.review.filter((memory) => memory.space_id === undefined || !readOnly.has(memory.space_id)) : [],
  }
}

/** The start of the local day of `now`. */
export function dayStart(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

/** Whole days until a key expires, counted in calendar days: 0 is today. `undefined` for no expiry or a past one. */
export function daysLeft(expiresAt: string | undefined, now: Date): number | undefined {
  if (expiresAt === undefined) return undefined
  const at = Date.parse(expiresAt)
  if (Number.isNaN(at) || at <= now.getTime()) return undefined
  return Math.floor((dayStart(new Date(at)).getTime() - dayStart(now).getTime()) / DAY_MS)
}

/** Why a request failed, for the rows of an agent that fails: 5xx, 401 / 403, 429. Anything else is not a failure here. */
export function failCauseOf(status: number): FailCause | undefined {
  if (status >= 500) return "server"
  if (status === 429) return "rate"
  if (status === 401 || status === 403) return "auth"
  return undefined
}

/** The credential a request came with: the key, else the client a person signed in to. */
export function credentialOf(row: Pick<RequestLog, "key_id" | "principal_id" | "client_name" | "client">): string {
  return row.key_id ?? `${row.principal_id}:${row.client_name ?? row.client}`
}

/** A usage figure as the row it is: `undefined` below the share, without a limit, or when an alert already says it. */
export function usageNeed(usage: Usage | undefined, alerts: readonly BillingAlert[] | undefined): { readonly percent: number; readonly resets: string } | undefined {
  if (usage === undefined || usage.limit <= 0 || usage.used / usage.limit < USAGE_SHARE) return undefined
  const covered = (alerts ?? []).some((alert) => alert.kind === "budget_threshold" || alert.kind === "balance_depleted" || alert.kind === "low_balance" || alert.kind === "debt")
  return covered ? undefined : { percent: Math.floor((usage.used / usage.limit) * 100), resets: usage.resets }
}

/** The memory rows: those drawn stay in place; undecided ones fill up to `cap`. */
export function memoryRows(input: Pick<NeedsInput, "spaceId" | "review" | "decided" | "drawn" | "cap">): { readonly rows: readonly Memory[]; readonly rest: number } {
  const cap = input.cap ?? NEEDS_CAP
  const live = (input.review ?? []).filter((memory) => memory.space_id === input.spaceId && !input.decided.has(memory.id))
  const liveIds = new Set(live.map((memory) => memory.id))
  const rows = input.drawn.filter((memory) => input.decided.has(memory.id) || liveIds.has(memory.id))
  let open = rows.filter((memory) => !input.decided.has(memory.id)).length
  const have = new Set(rows.map((memory) => memory.id))
  for (const memory of live) {
    if (open >= cap) break
    if (have.has(memory.id)) continue
    rows.push(memory)
    open += 1
  }
  return { rows, rest: live.length - open }
}

export function needRows(input: NeedsInput): readonly NeedRow[] {
  const cap = input.cap ?? NEEDS_CAP
  const rows: NeedRow[] = []

  // 1. Memories to review, in the Space in view.
  const memories = memoryRows(input)
  for (const memory of memories.rows) rows.push({ type: "memory", key: `memory:${memory.id}`, memory })
  if (memories.rest > 0) rows.push({ type: "moreReview", key: "moreReview", n: tallyOf(memories.rest, input.complete) })

  // 2. Failed files of this Space, without those set aside.
  const failed = (input.failed ?? []).filter((entry) => entry.space_id === input.spaceId && !input.ignored.includes(entry.id))
  for (const entry of failed.slice(0, cap)) rows.push({ type: "failed", key: `failed:${entry.id}`, entry })
  if (failed.length > cap) rows.push({ type: "moreFailed", key: "moreFailed", n: tallyOf(failed.length - cap, input.complete), entries: failed.slice(cap) })

  // 3. Keys that expire within a week, soonest first.
  const expiring = (input.keys ?? [])
    .filter((key) => key.revoked_at === undefined)
    .map((key) => ({ key, days: daysLeft(key.expires_at, input.now) }))
    .filter((item): item is { key: ApiKey; days: number } => item.days !== undefined && item.days <= KEY_DAYS)
    .sort((a, b) => a.days - b.days || a.key.name.localeCompare(b.key.name))
  for (const { key, days } of expiring.slice(0, cap)) rows.push({ type: "key", key: `key:${key.id}`, apiKey: key, days })
  if (expiring.length > cap) rows.push({ type: "moreKeys", key: "moreKeys", n: expiring.length - cap })

  // 4. Agents whose requests failed today, most failures first.
  const today = dayStart(input.now).toISOString()
  const failing = new Map<string, { sample: RequestLog; n: number; causes: Map<FailCause, number> }>()
  for (const row of input.requests ?? []) {
    const cause = failCauseOf(row.status)
    if (cause === undefined || row.created_at < today) continue
    const id = credentialOf(row)
    const seen = failing.get(id) ?? { sample: row, n: 0, causes: new Map<FailCause, number>() }
    seen.n += 1
    seen.causes.set(cause, (seen.causes.get(cause) ?? 0) + 1)
    failing.set(id, seen)
  }
  // Not all of today was read when the oldest row read is later than midnight: the counts are lower bounds.
  const wholeDay = input.requestsFrom === undefined || input.requestsFrom <= today
  const agents = [...failing].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
  const mainCause = (causes: ReadonlyMap<FailCause, number>): FailCause => [...causes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "server"
  for (const [id, seen] of agents.slice(0, cap)) {
    rows.push({ type: "agent", key: `agent:${id}`, agent: id, sample: seen.sample, n: tallyOf(seen.n, wholeDay), cause: mainCause(seen.causes) })
  }
  if (agents.length > cap) {
    const causes = new Set(agents.slice(cap).map(([, seen]) => (mainCause(seen.causes) === "server" ? "server" as const : "auth" as const)))
    rows.push({ type: "moreAgents", key: "moreAgents", n: agents.length - cap, cause: causes.size === 1 ? [...causes][0] : undefined })
  }

  // 5. Alerts that nobody acknowledged; a full meter only when no alert says it.
  const alerts = (input.alerts ?? []).filter((alert) => alert.acknowledged_at === undefined)
  for (const alert of alerts.slice(0, cap)) rows.push({ type: "alert", key: `alert:${alert.id}`, alert })
  if (alerts.length > cap) rows.push({ type: "moreAlerts", key: "moreAlerts", n: tallyOf(alerts.length - cap, !input.alertsMore) })
  const usage = usageNeed(input.usage, alerts)
  if (usage !== undefined) rows.push({ type: "usage", key: "usage", ...usage })

  // 6. Other Spaces: one row per Space with a need, the one with most first.
  const others = new Map<string, { failed: number; review: number }>()
  const count = (spaceId: string | undefined, what: "failed" | "review") => {
    if (spaceId === undefined || spaceId === input.spaceId) return
    const seen = others.get(spaceId) ?? { failed: 0, review: 0 }
    seen[what] += 1
    others.set(spaceId, seen)
  }
  for (const entry of input.failed ?? []) count(entry.space_id, "failed")
  for (const memory of input.review ?? []) count(memory.space_id, "review")
  const spaces = [...others]
    .map(([spaceId, n]) => ({ spaceId, name: input.spaceNames?.get(spaceId), ...n }))
    .filter((space): space is typeof space & { name: string } => space.name !== undefined)
    .sort((a, b) => b.failed + b.review - (a.failed + a.review) || a.name.localeCompare(b.name))
  // One Space left over is drawn itself: `1 more Space` would take the same row and say less.
  const named = spaces.length === cap + 1 ? spaces.length : cap
  for (const space of spaces.slice(0, named)) {
    rows.push({ type: "space", key: `space:${space.spaceId}`, spaceId: space.spaceId, name: space.name, failed: tallyOf(space.failed, input.complete), review: tallyOf(space.review, input.complete) })
  }
  if (spaces.length > named) rows.push({ type: "moreSpaces", key: "moreSpaces", n: spaces.length - named })

  // 7. Local edition: proposals waiting for a review.
  if (input.reviews !== undefined && input.reviews > 0) rows.push({ type: "reviews", key: "reviews", n: input.reviews })
  return rows
}

/** The figure Home's usage row reads: this month's model tokens against their limit, and when the month ends. */
export function usageOf(totals: readonly { readonly metric: string; readonly window_start: string; readonly used: number; readonly limit?: number }[] | undefined, noLimitAtZero: boolean): Usage | undefined {
  const figure = totals?.find((total) => total.metric === "model_tokens")
  if (figure === undefined || figure.limit === undefined || (noLimitAtZero && figure.limit === 0)) return undefined
  const start = new Date(figure.window_start)
  if (Number.isNaN(start.getTime())) return undefined
  const resets = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)).toISOString()
  return { used: figure.used, limit: figure.limit, resets }
}
