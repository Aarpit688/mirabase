/**
 * What needs a person, in every Space they can read: files that failed and memories to review. One read for the
 * sidebar badges, the Space switcher's counts, Home's Needs you and the `To review` chips, so a number is the same
 * wherever it stands. It is read again when a verb ran (the registry), when the held decisions were sent (the frame),
 * when Home opens or its Retry is pressed, and when the tab comes back into view after a minute (`refreshNeeds`).
 */
import { useEffect, useSyncExternalStore } from "react"

import type { Api } from "../api.ts"
import type { Entry, Memory } from "../space-data.ts"
import { tallyOf, type Tally } from "../tally.ts"

export type NeedsApi = Pick<Api, "entriesEverywhere" | "memoriesEverywhere">

export type Needs = {
  /** Failed files of every Space, newest first as the API lists them; each carries its `space_id`. */
  readonly failed: readonly Entry[]
  /** Memories to review of every Space. */
  readonly review: readonly Memory[]
  /** False when either list has more than the page read (100): counts are then lower bounds (`100+`). */
  readonly complete: boolean
}

/** A tab that comes back into view shows counts at most this old: an agent may have saved something meanwhile. */
export const NEEDS_FRESH_MS = 60_000

let needs: Needs | undefined
let source: NeedsApi | undefined
let reading = false
let stale = false
/** The last read failed: the counts are the ones before it, or none. */
let broken = false
let readAt = 0
let due: ReturnType<typeof setTimeout> | undefined
let watching = false
const listeners = new Set<() => void>()

function tell(): void {
  for (const listener of listeners) listener()
}

async function read(api: NeedsApi): Promise<void> {
  if (reading) { stale = true; return }
  reading = true
  readAt = Date.now()
  try {
    const [failed, review] = await Promise.all([api.entriesEverywhere({ state: "failed" }), api.memoriesEverywhere({ status: "candidate" })])
    if (source !== api) return
    needs = { failed: failed.data, review: review.data, complete: failed.next_cursor === undefined && review.next_cursor === undefined }
    broken = false
    tell()
  } catch {
    // Unreadable: the counts stay as they were (none on the first read) and nothing is drawn for them.
    if (source !== api) return
    broken = true
    tell()
  } finally {
    reading = false
    if (stale && source !== undefined) { stale = false; void read(source) }
  }
}

/**
 * Reads the needs again: after a verb ran, after an upload finished, on Retry. Several calls at one moment (the verb
 * and the frame both hear that a decision was sent) are one read. Nothing happens before the first `useNeeds`.
 */
export function refreshNeeds(): void {
  if (source === undefined || due !== undefined) return
  due = setTimeout(() => {
    due = undefined
    if (source !== undefined) void read(source)
  }, 0)
}

/** Reads the needs again when the tab comes back after `NEEDS_FRESH_MS`; the first `useNeeds` starts it. */
export function watchTab(): void {
  if (watching || typeof document === "undefined" || typeof document.addEventListener !== "function") return
  watching = true
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - readAt >= NEEDS_FRESH_MS) refreshNeeds()
  })
}

/** Sign-out or another account: the counts of the last one are dropped. */
export function resetNeeds(): void {
  needs = undefined
  source = undefined
  stale = false
  broken = false
  if (due !== undefined) clearTimeout(due)
  due = undefined
  tell()
}

/** For a test: the read now, without a component. */
export async function loadNeeds(api: NeedsApi): Promise<Needs | undefined> {
  source = api
  await read(api)
  return needs
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The needs of every Space; `undefined` until read (draw no count, keep its box). Read once, shared by every caller. */
export function useNeeds(api: NeedsApi): Needs | undefined {
  useEffect(() => {
    watchTab()
    if (source === api) return
    source = api
    needs = undefined
    broken = false
    void read(api)
  }, [api])
  return useSyncExternalStore(subscribe, () => needs, () => undefined)
}

/** Whether the last read of the needs failed: what is shown is older, or nothing. `refreshNeeds` tries again. */
export function useNeedsFailed(): boolean {
  return useSyncExternalStore(subscribe, () => broken, () => false)
}

/**
 * The two counts of one Space. `ignored` holds the failed files the person set aside there
 * (`stored("ignored.<spaceId>", [])`, entry ids): they are not counted.
 */
export function needCount(all: Needs, spaceId: string, ignored: readonly string[] = []): { readonly failed: Tally; readonly review: Tally } {
  const failed = all.failed.filter((entry) => entry.space_id === spaceId && !ignored.includes(entry.id)).length
  const review = all.review.filter((memory) => memory.space_id === spaceId).length
  return { failed: tallyOf(failed, all.complete), review: tallyOf(review, all.complete) }
}
