/**
 * What each Space holds, for the Spaces table: how many files (`GET /v2/spaces/{id}/processing`, the same summary the
 * Overview reads) and how much storage (`GET /v2/usage`, the per-Space figures the Usage page shows). Both are read
 * once per list; a figure that cannot be read stays unknown and is drawn as a dash, never as zero.
 */
import { useEffect, useState } from "react"

import type { Api, UsagePage } from "./api.ts"
import { fromSpaceSummary, total } from "./processing.ts"

export type SpaceFigures = {
  /** Files in the Space; `undefined` when the summary could not be read. */
  readonly files?: number
  /** Bytes stored for the Space; `undefined` when usage could not be read. */
  readonly storageBytes?: number
}

/** Pages of `/v2/usage` read at most (each holds a figure per metric and Space). */
export const USAGE_PAGES = 10
/** Spaces whose file count is read at most; the rest stay unknown. */
export const FILE_COUNT_SPACES = 100
/** File counts read at the same time. */
const CONCURRENCY = 4

/** The `storage_bytes` figure of each Space in the usage pages. */
export function storageBySpace(pages: readonly Pick<UsagePage, "data">[]): ReadonlyMap<string, number> {
  const found = new Map<string, number>()
  for (const page of pages) {
    for (const figure of page.data) if (figure.metric === "storage_bytes") found.set(figure.space_id, figure.used)
  }
  return found
}

/**
 * The storage figures read, and whether every page was read. The engine keeps a counter only for a Space that has
 * stored something, so when the whole list was read, a Space without a figure stores nothing (0 bytes); when the list
 * was cut short, its figure is unknown.
 */
export type StorageRead = { readonly bySpace: ReadonlyMap<string, number>; readonly complete: boolean }

async function readStorage(api: Pick<Api, "usage">, signal: { readonly stopped: boolean }): Promise<StorageRead | undefined> {
  const pages: UsagePage[] = []
  let cursor: string | undefined
  try {
    do {
      const page = await api.usage(cursor)
      pages.push(page)
      cursor = page.next_cursor
    } while (cursor !== undefined && pages.length < USAGE_PAGES && !signal.stopped)
  } catch {
    return undefined
  }
  return { bySpace: storageBySpace(pages), complete: cursor === undefined }
}

/** The bytes a Space stores: its figure, 0 when the whole list was read and it has none, else unknown. */
export function storageOf(read: StorageRead | undefined, spaceId: string): number | undefined {
  if (read === undefined) return undefined
  return read.bySpace.get(spaceId) ?? (read.complete ? 0 : undefined)
}

async function readFiles(api: Pick<Api, "spaceProcessing">, spaceIds: readonly string[], signal: { readonly stopped: boolean }): Promise<ReadonlyMap<string, number>> {
  const found = new Map<string, number>()
  const queue = spaceIds.slice(0, FILE_COUNT_SPACES)
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined && !signal.stopped; id = queue.shift()) {
      try {
        const summary = fromSpaceSummary(await api.spaceProcessing(id))
        if (summary !== undefined) found.set(id, total(summary.counts))
      } catch { /* Unknown: the cell shows a dash. */ }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  return found
}

/**
 * The figures of these Spaces, read again when the list of ids changes. `undefined` while they are read, so the cells
 * hold their place instead of showing a dash that turns into a number.
 */
export function useSpaceFigures(api: Pick<Api, "usage" | "spaceProcessing">, spaceIds: readonly string[]): ReadonlyMap<string, SpaceFigures> | undefined {
  const key = spaceIds.join(",")
  const [figures, setFigures] = useState<{ readonly key: string; readonly map: ReadonlyMap<string, SpaceFigures> } | undefined>(undefined)
  useEffect(() => {
    if (key === "") return undefined
    const signal = { stopped: false }
    const ids = key.split(",")
    void Promise.all([readStorage(api, signal), readFiles(api, ids, signal)]).then(([storage, files]) => {
      if (signal.stopped) return
      const map = new Map<string, SpaceFigures>(ids.map((id) => {
        const bytes = storageOf(storage, id)
        const count = files.get(id)
        return [id, { ...(count === undefined ? {} : { files: count }), ...(bytes === undefined ? {} : { storageBytes: bytes }) }]
      }))
      setFigures({ key, map })
    })
    return () => { signal.stopped = true }
  }, [api, key])
  return figures?.key === key ? figures.map : undefined
}
