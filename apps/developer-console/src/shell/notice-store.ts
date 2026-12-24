/**
 * The frame's notices: one at a time, bottom left of main, kept across pages. A notice stays 8 s (the timer waits
 * while the pointer or the focus is on it); a failure stays until it is closed. `shell/notices.tsx` draws it.
 */
import type { NoticeInput } from "../x/types.ts"

export const NOTICE_MS = 8000

export type ShownNotice = NoticeInput & { readonly id: string; readonly tone: "ok" | "bad" }

let shown: ShownNotice | undefined
/** What the live region says. `at` changes with every text, so the same words twice are heard twice. */
export type Said = { readonly text: string; readonly at: number }
let said: Said = { text: "", at: 0 }
let timer: ReturnType<typeof setTimeout> | undefined
let paused = false
let serial = 0
const listeners = new Set<() => void>()

function tell(): void {
  for (const listener of listeners) listener()
}

function arm(): void {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  if (shown === undefined || shown.tone === "bad" || paused) return
  const mine = shown
  timer = setTimeout(() => { if (shown === mine) dismissNotice() }, NOTICE_MS)
}

/** Shows a notice in place of the one shown. */
export function notify(notice: NoticeInput): void {
  serial += 1
  const next: ShownNotice = { ...notice, id: notice.id ?? `n${String(serial)}`, tone: notice.tone ?? "ok" }
  // Another notice is another element: the pointer or the focus that held the last one is not on it yet, and one that
  // was closed under the pointer never told that it left.
  if (shown?.id !== next.id) paused = false
  shown = next
  said = { text: notice.text, at: serial }
  arm()
  tell()
}

/**
 * Says something to a screen reader through the notices' live region, without a notice: a decision that was made, the
 * number of rows a filter left. The same text twice is heard twice; call it when a value has settled, not per key.
 */
export function announce(text: string): void {
  serial += 1
  said = { text, at: serial }
  tell()
}

/** Closes the notice shown; with an id, only that one. */
export function dismissNotice(id?: string): void {
  if (shown === undefined || (id !== undefined && shown.id !== id)) return
  shown = undefined
  arm()
  tell()
}

/** Runs the undo of the notice shown and closes it. False when there is nothing to undo. */
export function undoNotice(): boolean {
  const undo = shown?.undo
  if (undo === undefined) return false
  dismissNotice()
  undo()
  return true
}

/** The pointer or the focus is on the notice: its time does not run. */
export function pauseNotice(on: boolean): void {
  if (paused === on) return
  paused = on
  arm()
}

export function currentNotice(): ShownNotice | undefined {
  return shown
}

/** The last text for the live region: the notice's, or an announcement. */
export function liveText(): string {
  return said.text
}

/** The same with its number, by which the live region is written again when the words are the same. */
export function liveSaid(): Said {
  return said
}

export function watchNotices(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
