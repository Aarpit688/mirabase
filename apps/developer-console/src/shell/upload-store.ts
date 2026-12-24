/**
 * The upload queue the frame keeps across pages. Only the list lives here; the dock that draws it and the code that
 * sends the files (`pages/files/UploadDock.tsx`) load with the first file and take their work from this store.
 */
import { useSyncExternalStore } from "react"

export type UploadTarget = { readonly spaceId: string; readonly folder: string }

export type UploadState = "waiting" | "sending" | "done" | "failed"

export type UploadItem = {
  readonly id: string
  readonly file: File
  readonly target: UploadTarget
  readonly state: UploadState
  /** The Entry the file became, for `Open`. */
  readonly entryId?: string
  /** Why it failed, kept as caught; the dock puts it in words. */
  readonly error?: unknown
}

export type UploadQueue = {
  readonly items: readonly UploadItem[]
  /** The dock is asked for before a file is chosen: it shows `Upload to <folder>` and the folder picker. */
  readonly asking: UploadTarget | undefined
  /** The Space in view: a row that goes to another one says which. */
  readonly viewed: string | undefined
}

const EMPTY: UploadQueue = { items: [], asking: undefined, viewed: undefined }
let queue: UploadQueue = EMPTY
let serial = 0
const listeners = new Set<() => void>()

function set(next: UploadQueue): void {
  queue = next
  for (const listener of listeners) listener()
}

/** Adds files to the queue for a folder of a Space. The dock sends them one after another. */
export function queueUpload(files: readonly File[], target: UploadTarget): void {
  if (files.length === 0) return
  const added = files.map((file): UploadItem => { serial += 1; return { id: `u${String(serial)}`, file, target, state: "waiting" } })
  set({ ...queue, items: [...queue.items, ...added], asking: undefined })
}

/** Opens the dock on its first line, before a file is chosen; `undefined` closes that line. */
export function askUpload(target: UploadTarget | undefined): void {
  set({ ...queue, asking: target })
}

/**
 * The frame says which Space is in view. A question asked for another Space (`Upload to /specs/`) closes: files chosen
 * now would go to a Space that is no longer on the screen. Files already chosen keep their target.
 */
export function viewUploads(spaceId: string | undefined): void {
  const asking = queue.asking?.spaceId === spaceId ? queue.asking : undefined
  if (queue.viewed === spaceId && queue.asking === asking) return
  set({ ...queue, viewed: spaceId, asking })
}

/** Sign-out or another account: the list, the files still waiting and the question belong to the last one. */
export function resetUploads(): void {
  set({ ...EMPTY, viewed: queue.viewed })
}

/** The dock's own writes: a file's state as it is sent. */
export function updateUpload(id: string, change: Partial<Pick<UploadItem, "state" | "entryId" | "error" | "target">>): void {
  set({ ...queue, items: queue.items.map((item) => (item.id === id ? { ...item, ...change } : item)) })
}

/** Takes finished files out of the list (the dock's Close: files waiting or on their way stay), or one file by id. */
export function clearUploads(id?: string): void {
  set({ ...queue, items: queue.items.filter((item) => (id === undefined ? item.state === "waiting" || item.state === "sending" : item.id !== id)) })
}

export function uploadQueue(): UploadQueue {
  return queue
}

export function watchUploads(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export type UploadCounts = { readonly active: number; readonly done: number; readonly failed: number }

/** Files still to send or being sent, sent, and failed. */
export function uploadCounts(items: readonly UploadItem[]): UploadCounts {
  return {
    active: items.filter((item) => item.state === "waiting" || item.state === "sending").length,
    done: items.filter((item) => item.state === "done").length,
    failed: items.filter((item) => item.state === "failed").length,
  }
}

let counts: UploadCounts = { active: 0, done: 0, failed: 0 }
let countedFor: readonly UploadItem[] | undefined
function countsNow(): UploadCounts {
  if (countedFor !== queue.items) {
    countedFor = queue.items
    const next = uploadCounts(queue.items)
    if (next.active !== counts.active || next.done !== counts.done || next.failed !== counts.failed) counts = next
  }
  return counts
}
const NO_UPLOADS: UploadCounts = { active: 0, done: 0, failed: 0 }

/** The counts of the queue, for the frame (whether the dock is needed) and for a page that waits for its files. */
export function useUploads(): UploadCounts {
  return useSyncExternalStore(watchUploads, countsNow, () => NO_UPLOADS)
}

/** The whole queue, for the dock. */
export function useUploadQueue(): UploadQueue {
  return useSyncExternalStore(watchUploads, uploadQueue, () => EMPTY)
}
