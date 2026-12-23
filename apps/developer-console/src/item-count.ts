/**
 * How many items a Space holds, as every page says it: what `GET /v2/entries` lists, without the system files
 * (`isSystemPath`). The Files page lists these; Home, Knowledge and Spaces show the same number, read the same way.
 *
 * `GET /v2/spaces/{id}/processing` counts every Entry, so the system files and the texts behind memories that were
 * written as such are in it too. It says how processing goes, never how many files a person has.
 */
import type { Api } from "./api.ts"
import { isSystemPath } from "./layers/file-history.ts"
import type { Entry } from "./space-data.ts"
import { tallyOf, type Tally } from "./tally.ts"

/** Whether an Entry is an item of the Space: everything stored but the system files; what has no path is one too. */
export function isItem(entry: Pick<Entry, "file">): boolean {
  return entry.file === null || !isSystemPath(entry.file.path)
}

export type ItemState = "failed" | "processing" | "ready"

/** The three states an item is counted by: `processing` is readable and searchable together. */
export function stateOf(entry: Pick<Entry, "knowledge">): ItemState {
  const state = entry.knowledge.state
  return state === "failed" ? "failed" : state === "indexed" ? "ready" : "processing"
}

export type FileCounts = { readonly files: number; readonly bytes: number; readonly failed: number; readonly processing: number }

/** The items among these Entries, their bytes, and how many failed or are in progress. */
export function countsOf(entries: readonly Entry[]): FileCounts {
  let files = 0
  let bytes = 0
  let failed = 0
  let processing = 0
  for (const entry of entries) {
    if (!isItem(entry)) continue
    files += 1
    bytes += entry.file?.size ?? 0
    const state = stateOf(entry)
    if (state === "failed") failed += 1
    else if (state === "processing") processing += 1
  }
  return { files, bytes, failed, processing }
}

export type ItemTallies = { readonly items: Tally; readonly failed: Tally; readonly processing: Tally }

/** The counts of a Space from the batch the Files page opens with: exact when the list ends there, else lower bounds. */
export async function readItemCounts(api: Pick<Api, "more">, spaceId: string): Promise<ItemTallies> {
  const batch = await api.more("entries", spaceId)
  const complete = batch.next === undefined
  const counts = countsOf(batch.items)
  return { items: tallyOf(counts.files, complete), failed: tallyOf(counts.failed, complete), processing: tallyOf(counts.processing, complete) }
}
