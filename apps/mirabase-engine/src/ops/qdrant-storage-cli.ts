/**
 * Shows, and on request changes, how the two projection collections keep their vectors (`vector-storage.ts`): int8
 * quantized copy in RAM, original vectors and the sparse index on disk. Operator command, not a user-facing surface.
 * This is the recommended way to migrate production collections; the engine itself only compares (and, with
 * `MIRABASE_QDRANT_STORAGE_MIGRATION=apply`, patches) on each process's first write.
 *
 *   MIRABASE_QDRANT_URL=… MIRABASE_QDRANT_API_KEY=… MIRABASE_QDRANT_COLLECTION=… MIRABASE_QDRANT_CENTROID_COLLECTION=… \
 *     node dist/ops/qdrant-storage-cli.js [--apply] [--wait [--timeout-minutes=30]]
 *
 * Without `--apply` it only reads and prints the differences. `--apply` sends one `PATCH /collections/{name}` per
 * collection that differs; Qdrant rebuilds the segments in the background and keeps answering searches. Running it
 * again is safe: a collection that already matches gets no request. `--wait` polls until each changed collection
 * reports `green` again (rebuilding needs temporary extra disk and memory for the segment being rebuilt); it exits
 * with an error at once on `red` or `grey`, and after `--timeout-minutes` (default 30) otherwise.
 *
 * The target follows `MIRABASE_QDRANT_QUANTIZATION` (default `int8`). With `off` nothing is sent; a collection that is
 * still quantized is printed with the `PATCH` body (`revert_patch`) that turns quantization off, for the operator to
 * send. Output is JSON lines with collection names, differences and status only.
 */

import { safeErrorText } from "../observability/redaction.js"
import { createQdrantRuntime } from "../search-projection/qdrant/config.js"
import { migrateCollectionStorage, parseQdrantStorageArgs, waitForGreen } from "./qdrant-storage.js"

async function main(): Promise<void> {
  const args = parseQdrantStorageArgs(process.argv.slice(2))
  const runtime = createQdrantRuntime(process.env)
  const print = (line: Record<string, unknown>): void => { console.log(JSON.stringify(line)) }
  print({ quantization: runtime.storage.quantization, oversampling: runtime.storage.oversampling, apply: args.apply })
  const changed: string[] = []
  for (const [collection, sparse] of [[runtime.collection, true], [runtime.centroidCollection, false]] as const) {
    if (await migrateCollectionStorage(runtime.transport, collection, sparse, runtime.storage, args.apply, print)) changed.push(collection)
  }
  if (args.wait) {
    for (const collection of changed) {
      print({ collection, ...(await waitForGreen(runtime.transport, collection, { timeoutMs: args.timeoutMs })) })
    }
  }
}

main().catch((error: unknown) => {
  console.error("mirabase qdrant-storage failed:", safeErrorText(error))
  process.exitCode = 1
})
