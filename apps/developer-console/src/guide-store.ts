/**
 * What the first-run guide tells the rest of the console: how far it is and whether this person hid it. The Overview reads
 * the milestones and publishes them here; the sidebar badge and the quick-jump action read them without owning the
 * milestones. "Hidden" is per person (a browser can be used by several), kept on this device.
 */
import { useSyncExternalStore } from "react"

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">

export const hiddenKey = (principalId: string): string => `mirabase-console-guide-hidden:${principalId}`

export function readGuideHidden(storage: Store | undefined, principalId: string): boolean {
  try { return storage?.getItem(hiddenKey(principalId)) === "1" } catch { return false }
}

/**
 * Kept as a choice either way: "0" is "show it", so a person who finished the guide and asked for the checklist back is
 * told apart from one who never chose (`guideChoiceMade`), whose finished checklist the Overview hides once.
 */
export function rememberGuideHidden(storage: Store | undefined, principalId: string, hidden: boolean): void {
  try { storage?.setItem(hiddenKey(principalId), hidden ? "1" : "0") } catch { /* 记不住只是下次打开时清单又出现 */ }
}

/** Whether this person ever hid or showed the checklist themselves. */
export function guideChoiceMade(storage: Store | undefined, principalId: string): boolean {
  try { return (storage?.getItem(hiddenKey(principalId)) ?? null) !== null } catch { return false }
}

export type GuideStatus = {
  readonly principalId: string
  readonly done: number
  readonly total: number
  readonly hidden: boolean
}

let status: GuideStatus | undefined
const listeners = new Set<() => void>()

/** The Overview's current state of the guide; `undefined` when this person has none (a Member). */
export function publishGuide(next: GuideStatus | undefined): void {
  if (status === next) return
  if (status !== undefined && next !== undefined && status.principalId === next.principalId && status.done === next.done && status.total === next.total && status.hidden === next.hidden) return
  status = next
  for (const listener of listeners) listener()
}

export function guideStatus(): GuideStatus | undefined {
  return status
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useGuideStatus(): GuideStatus | undefined {
  return useSyncExternalStore(subscribe, guideStatus, () => undefined)
}

/**
 * Hides or shows the checklist for the person the guide was published for, and tells everyone who shows it. Asking for
 * what is already so is no choice and writes nothing: "show" on a checklist on screen would otherwise stop the Overview
 * from hiding it once when it is finished.
 */
export function setGuideHidden(storage: Store | undefined, hidden: boolean): void {
  if (status === undefined || status.hidden === hidden) return
  rememberGuideHidden(storage, status.principalId, hidden)
  publishGuide({ ...status, hidden })
}

/** The sidebar badge: only while the guide is open and unfinished. */
export function guideBadge(current: GuideStatus | undefined): { readonly n: number; readonly total: number } | undefined {
  if (current === undefined || current.hidden || current.done >= current.total) return undefined
  return { n: current.done, total: current.total }
}
