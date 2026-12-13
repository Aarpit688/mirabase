/**
 * The steps of the `qdrant-storage` operator command (`qdrant-storage-cli.ts`): read a collection, compare its vector
 * placement with the target (`vector-storage.ts`), send the one `PATCH` that removes the difference, and wait for the
 * rebuild to finish. Kept apart from the entry point so the arguments and the wait can be tested without a process.
 */

import { DENSE_VECTOR, SPARSE_VECTOR } from "../search-projection/qdrant/collection.js"
import { qdrantCall, qdrantResult } from "../search-projection/qdrant/transport.js"
import type { QdrantTransport } from "../search-projection/qdrant/transport.js"
import type { CollectionStorageInfo, QdrantVectorStorage } from "../search-projection/qdrant/vector-storage.js"
import { collectionQuantizationRevert, collectionStorageDrift } from "../search-projection/qdrant/vector-storage.js"

/** How long `--wait` waits for a collection to turn green before it gives up, unless `--timeout-minutes` says otherwise. */
export const DEFAULT_WAIT_TIMEOUT_MINUTES = 30

export type QdrantStorageArgs = {
  readonly apply: boolean
  readonly wait: boolean
  readonly timeoutMs: number
}

/** `--apply`, `--wait` and `--timeout-minutes=<n>` (1 to 1440, only with `--wait`); anything else is an error. */
export function parseQdrantStorageArgs(argv: readonly string[]): QdrantStorageArgs {
  let apply = false
  let wait = false
  let minutes: number | undefined
  for (const arg of argv) {
    if (arg === "--") continue
    if (arg === "--apply") { apply = true; continue }
    if (arg === "--wait") { wait = true; continue }
    const match = /^--timeout-minutes=(.*)$/.exec(arg)
    if (match !== null) {
      const value = Number(match[1])
      if (!Number.isInteger(value) || value < 1 || value > 1440) {
        throw new Error(`qdrant-storage: --timeout-minutes expects a whole number from 1 to 1440, not ${String(match[1])}`)
      }
      minutes = value
      continue
    }
    throw new Error(`qdrant-storage accepts only --apply, --wait and --timeout-minutes=<n>, not ${arg}`)
  }
  if (minutes !== undefined && !wait) throw new Error("qdrant-storage: --timeout-minutes only applies with --wait")
  return { apply, wait, timeoutMs: (minutes ?? DEFAULT_WAIT_TIMEOUT_MINUTES) * 60_000 }
}

type CollectionStatus = CollectionStorageInfo & { readonly status?: string }

export async function readCollectionStatus(transport: QdrantTransport, collection: string): Promise<CollectionStatus | undefined> {
  const request = { method: "GET" as const, path: `/collections/${encodeURIComponent(collection)}` }
  const response = await qdrantCall(transport, request, [404])
  if (response.status === 404) return undefined
  return qdrantResult(request, response) as CollectionStatus
}

/**
 * Compares one collection and, with `apply`, sends the `PATCH`. Returns whether a `PATCH` was sent. With quantization
 * off nothing is sent; a collection that is still quantized is printed with the `PATCH` that would turn it off.
 */
export async function migrateCollectionStorage(
  transport: QdrantTransport,
  collection: string,
  sparse: boolean,
  storage: QdrantVectorStorage,
  apply: boolean,
  print: (line: Record<string, unknown>) => void,
): Promise<boolean> {
  const info = await readCollectionStatus(transport, collection)
  if (info === undefined) {
    print({ collection, exists: false })
    return false
  }
  if (storage.quantization === "off") {
    const revert = collectionQuantizationRevert(info, DENSE_VECTOR)
    if (revert.patch === undefined) print({ collection, status: info.status, quantized: false })
    else print({ collection, status: info.status, quantized: true, differences: revert.differences, revert_patch: revert.patch })
    return false
  }
  const drift = collectionStorageDrift(info, storage, { dense: DENSE_VECTOR, sparse: sparse ? SPARSE_VECTOR : undefined })
  if (drift.patch === undefined) {
    print({ collection, status: info.status, matches: true })
    return false
  }
  if (!apply) {
    print({ collection, status: info.status, matches: false, differences: drift.differences, patch: drift.patch })
    return false
  }
  await qdrantCall(transport, { method: "PATCH", path: `/collections/${encodeURIComponent(collection)}`, body: drift.patch })
  print({ collection, applied: true, differences: drift.differences })
  return true
}

/** The rebuild cannot finish on its own: `red` is a failed optimisation, `grey` an optimisation that was never started. */
export class CollectionNotRecoveringError extends Error {
  override readonly name = "CollectionNotRecoveringError"
}

export class CollectionWaitTimeoutError extends Error {
  override readonly name = "CollectionWaitTimeoutError"
}

/**
 * Polls until the collection reports `green` (or is gone). `red` and `grey` fail at once: the first is an optimiser
 * error, the second a pending optimisation Qdrant will not start without another update, and neither turns green by
 * waiting. Gives up after `timeoutMs`.
 */
export async function waitForGreen(
  transport: QdrantTransport,
  collection: string,
  options: {
    readonly timeoutMs: number
    readonly intervalMs?: number
    readonly now?: () => number
    readonly sleep?: (ms: number) => Promise<void>
  },
): Promise<{ readonly status: string; readonly seconds: number }> {
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const interval = options.intervalMs ?? 5_000
  const started = now()
  for (;;) {
    // Right after the PATCH the optimizer may not have started yet, so the first look is after a pause.
    await sleep(interval)
    const info = await readCollectionStatus(transport, collection)
    const seconds = Math.round((now() - started) / 1000)
    if (info === undefined) return { status: "missing", seconds }
    const status = info.status ?? "unknown"
    if (status === "green") return { status, seconds }
    if (status === "red" || status === "grey") {
      throw new CollectionNotRecoveringError(
        `collection ${collection} is ${status} after ${String(seconds)} s; ${status === "red" ? "the optimizer failed, see the Qdrant log" : "optimisation is pending and will not start on its own; any update to the collection starts it"}`,
      )
    }
    if (now() - started >= options.timeoutMs) {
      throw new CollectionWaitTimeoutError(
        `collection ${collection} is still ${status} after ${String(seconds)} s; the rebuild continues in Qdrant, check it again later`,
      )
    }
  }
}
