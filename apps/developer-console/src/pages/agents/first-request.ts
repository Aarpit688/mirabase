/**
 * Waits for the first request of a new key, or for a new sign-in and its first request. No component here: the loop is
 * tested with its own clock. `Waiting.tsx` draws what it reports.
 */
import type { LastRequest } from "../../access-api.ts"
import { ApiError, type Api, type McpConnection } from "../../api.ts"
import { POLL_INTERVAL_MS } from "../../onboarding.ts"

/** What Open agent opens. */
export type Found = { readonly keyId: string } | { readonly connectionId: string }

/** One look: nothing yet; connected without a request; or a request, with the moment of the newest one. */
export type Seen = undefined | { readonly what: Found; readonly at?: string | undefined }

export type WaitState =
  | { readonly state: "waiting" }
  /** The last look failed; the next one may not. */
  | { readonly state: "retrying"; readonly error: unknown }
  /** This engine, or this person's role, has no answer to give: nothing is asked again. */
  | { readonly state: "never"; readonly error: unknown }
  | { readonly state: "idle"; readonly what: Found }
  /** Nothing was seen for `STOP_AFTER_MS`: nothing is asked until the person says so. */
  | { readonly state: "paused" }
  /** `first`: the time is the first request's. Otherwise only the newest one is known. */
  | { readonly state: "seen"; readonly what: Found; readonly at: string; readonly first: boolean }

/**
 * A look returns the newest request, so its time is the first one's only when the look before it was moments ago. A tab
 * left in the background is not asked, and then the newest request may be the tenth.
 */
export const FIRST_WITHIN_MS = 4 * POLL_INTERVAL_MS

/** The wait asks often at first, then less, and stops: a panel left open must not ask the log for hours. */
export const SLOW_AFTER_MS = 2 * 60_000
export const STOP_AFTER_MS = 10 * 60_000
export const SLOW_INTERVAL_MS = 10_000

type Timers = { readonly set: (run: () => void, ms: number) => unknown; readonly clear: (handle: unknown) => void }
const REFUSED: readonly number[] = [403, 404, 405]
const REAL: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>) } }

/**
 * Looks at once and then every `intervalMs`, later every `SLOW_INTERVAL_MS`, until a request was seen, the engine
 * refuses, `STOP_AFTER_MS` went by, or it is stopped. The time a tab is hidden does not count: nothing is asked then,
 * and the person comes back to a wait that still goes on.
 */
export function watchFirstRequest({ look, onState, onPace, hidden = () => false, now = Date.now, intervalMs = POLL_INTERVAL_MS, timers = REAL }: {
  readonly look: () => Promise<Seen>
  readonly onState: (state: WaitState) => void
  /** The time to the next look, each time it changes. */
  readonly onPace?: (ms: number) => void
  readonly hidden?: () => boolean
  readonly now?: () => number
  readonly intervalMs?: number
  readonly timers?: Timers
}): () => void {
  let stopped = false
  let handle: unknown
  // Nothing was asked of the key before it existed: the moment the wait starts counts as a look that found nothing.
  let nothingAt = now()
  let waited = 0
  let pace = intervalMs
  onPace?.(pace)
  const again = () => {
    if (stopped) return
    if (waited >= STOP_AFTER_MS) {
      stopped = true
      onState({ state: "paused" })
      return
    }
    const next = waited >= SLOW_AFTER_MS ? Math.max(intervalMs, SLOW_INTERVAL_MS) : intervalMs
    if (next !== pace) { pace = next; onPace?.(pace) }
    handle = timers.set(tick, pace)
  }
  function tick(): void {
    if (stopped) return
    if (hidden()) { handle = timers.set(tick, pace); return }
    waited += pace
    look().then((seen) => {
      if (stopped) return
      if (seen?.at !== undefined) {
        stopped = true
        onState({ state: "seen", what: seen.what, at: seen.at, first: now() - nothingAt <= FIRST_WITHIN_MS })
        return
      }
      nothingAt = now()
      onState(seen === undefined ? { state: "waiting" } : { state: "idle", what: seen.what })
      again()
    }, (error: unknown) => {
      if (stopped) return
      if (error instanceof ApiError && REFUSED.includes(error.status)) {
        stopped = true
        onState({ state: "never", error })
        return
      }
      onState({ state: "retrying", error })
      again()
    })
  }
  tick()
  return () => { stopped = true; timers.clear(handle) }
}

/** Looks at the request log of one key. */
export function lookAtKey(access: { readonly lastRequest: (keyId: string) => Promise<LastRequest | undefined> }, keyId: string): () => Promise<Seen> {
  return async () => {
    const last = await access.lastRequest(keyId)
    return last === undefined ? undefined : { what: { keyId }, at: last.created_at }
  }
}

/**
 * Looks for a sign-in this person made after the wait began. The first answer is what was there before; a later one
 * with a connection that is not in it is the agent that has just signed in.
 */
export function lookForSignIn(api: Pick<Api, "mcpConnections">, principalId: string): () => Promise<Seen> {
  let before: ReadonlySet<string> | undefined
  const mine = (item: McpConnection) => item.status === "active" && item.principal_id === principalId
  return async () => {
    const all = (await api.mcpConnections()).data
    if (before === undefined) {
      before = new Set(all.map((item) => item.id))
      return undefined
    }
    const known = before
    const fresh = all.filter((item) => mine(item) && !known.has(item.id)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
    return fresh === undefined ? undefined : { what: { connectionId: fresh.id }, at: fresh.last_used_at }
  }
}
