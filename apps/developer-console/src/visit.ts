/**
 * When this person was last here, for "since your last visit". Kept on this device, per person: the time the console was
 * last in front of them. After half an hour away the next look is a new visit, and the time they left becomes the end of
 * the one before. No request is made for it and nothing is sent.
 */
import { useEffect, useSyncExternalStore } from "react"

import { browserStorage } from "./mcp-toolsets.ts"

/** Away for longer than this, coming back is a new visit. */
export const VISIT_GAP_MS = 30 * 60_000
/** How often "still here" is written down while the console is in front. */
const SEEN_EVERY_MS = 60_000

export type Visit = {
  readonly start: string
  /** When the visit before this one ended; `undefined` on the first visit on this device. */
  readonly previous: string | undefined
}

type Store = Pick<Storage, "getItem" | "setItem">
type Kept = { readonly start: string; readonly seen: string; readonly previous?: string }

const visitKey = (principalId: string): string => `mirabase-console-visit:${principalId}`

function read(storage: Store | undefined, principalId: string): Kept | undefined {
  try {
    const kept = JSON.parse(storage?.getItem(visitKey(principalId)) ?? "null") as Partial<Kept> | null
    const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value))
    if (kept === null || typeof kept !== "object" || !isTime(kept.start) || !isTime(kept.seen)) return undefined
    return { start: kept.start, seen: kept.seen, ...(isTime(kept.previous) ? { previous: kept.previous } : {}) }
  } catch {
    return undefined
  }
}

/** Writes down that the person is here now, starts a new visit when they were away, and answers with the visit. */
export function touchVisit(storage: Store | undefined, principalId: string, now: Date = new Date()): Visit {
  const at = now.toISOString()
  const before = read(storage, principalId)
  const next: Kept = before === undefined
    ? { start: at, seen: at }
    : now.getTime() - Date.parse(before.seen) > VISIT_GAP_MS ? { start: at, seen: at, previous: before.seen } : { ...before, seen: at }
  try { storage?.setItem(visitKey(principalId), JSON.stringify(next)) } catch { /* Not kept: the next visit counts as the first one here. */ }
  return { start: next.start, previous: next.previous }
}

// ---- the visit of this tab ----

let current: { readonly principalId: string; readonly visit: Visit } | undefined
const listeners = new Set<() => void>()

function touch(principalId: string): Visit {
  const visit = touchVisit(browserStorage(), principalId)
  if (current === undefined || current.principalId !== principalId || current.visit.start !== visit.start || current.visit.previous !== visit.previous) {
    current = { principalId, visit }
    for (const listener of listeners) listener()
  }
  return current.visit
}

/** Keeps the visit of the signed-in person up to date while the console is in front (the shell calls it). */
export function useVisitKeeper(principalId: string): void {
  useEffect(() => {
    const here = () => { if (!document.hidden) touch(principalId) }
    here()
    const timer = setInterval(here, SEEN_EVERY_MS)
    document.addEventListener("visibilitychange", here)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", here)
    }
  }, [principalId])
}

/** The visit this is. Coming back to a tab left open starts a new one, and whoever reads this draws again. */
export function useVisit(principalId: string): Visit {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => (current?.principalId === principalId ? current.visit : touch(principalId)),
    () => (current?.principalId === principalId ? current.visit : { start: "", previous: undefined }),
  )
}

/** The time to count from: the end of the last visit, or, for an account that is not new on a device that is, a week. */
export type Since = { readonly at: string; readonly kind: "visit" | "week" }

const DAY_MS = 86_400_000

export function sinceOf(visit: Visit, accountCreatedAt: string): Since | undefined {
  if (visit.previous !== undefined) return { at: visit.previous, kind: "visit" }
  const start = Date.parse(visit.start)
  const created = Date.parse(accountCreatedAt)
  if (Number.isNaN(start) || Number.isNaN(created) || start - created < DAY_MS) return undefined
  return { at: new Date(Math.max(created, start - 7 * DAY_MS)).toISOString(), kind: "week" }
}
