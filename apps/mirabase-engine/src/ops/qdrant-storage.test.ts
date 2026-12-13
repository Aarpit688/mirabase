import { expect, test } from "vitest"

import type { QdrantRequest, QdrantResponse, QdrantTransport } from "../search-projection/qdrant/transport.js"
import { UNQUANTIZED_VECTOR_STORAGE } from "../search-projection/qdrant/vector-storage.js"
import {
  CollectionNotRecoveringError,
  CollectionWaitTimeoutError,
  DEFAULT_WAIT_TIMEOUT_MINUTES,
  migrateCollectionStorage,
  parseQdrantStorageArgs,
  waitForGreen,
} from "./qdrant-storage.js"

function statuses(sequence: readonly (string | undefined)[]): { transport: QdrantTransport; sent: QdrantRequest[] } {
  const sent: QdrantRequest[] = []
  let next = 0
  return {
    sent,
    transport: {
      send: (request): Promise<QdrantResponse> => {
        sent.push(request)
        const status = sequence[Math.min(next, sequence.length - 1)]
        next += 1
        if (status === undefined) return Promise.resolve({ status: 404, body: { status: { error: "Not found" } } })
        return Promise.resolve({ status: 200, body: { result: { status } } })
      },
    },
  }
}

/** A clock that only moves when the command sleeps, so a 30-minute wait runs instantly. */
function fakeClock(): { now: () => number; sleep: (ms: number) => Promise<void> } {
  let time = 0
  return { now: () => time, sleep: (ms) => { time += ms; return Promise.resolve() } }
}

test("arguments: --wait has a default timeout, --timeout-minutes sets it, anything else fails", () => {
  expect(parseQdrantStorageArgs([])).toStrictEqual({ apply: false, wait: false, timeoutMs: DEFAULT_WAIT_TIMEOUT_MINUTES * 60_000 })
  expect(parseQdrantStorageArgs(["--", "--apply", "--wait", "--timeout-minutes=5"])).toStrictEqual({ apply: true, wait: true, timeoutMs: 300_000 })
  for (const bad of [["--timeout-minutes=0", "--wait"], ["--timeout-minutes=1.5", "--wait"], ["--timeout-minutes=x", "--wait"], ["--force"]]) {
    expect(() => parseQdrantStorageArgs(bad)).toThrow(/qdrant-storage/)
  }
  expect(() => parseQdrantStorageArgs(["--timeout-minutes=5"])).toThrow(/only applies with --wait/)
})

test("wait: returns once the collection is green", async () => {
  const { transport, sent } = statuses(["yellow", "yellow", "green"])
  await expect(waitForGreen(transport, "c", { timeoutMs: 60_000, ...fakeClock() })).resolves.toStrictEqual({ status: "green", seconds: 15 })
  expect(sent).toHaveLength(3)
})

test("wait: red and grey fail at once instead of polling forever", async () => {
  for (const status of ["red", "grey"]) {
    const { transport, sent } = statuses(["yellow", status, "green"])
    await expect(waitForGreen(transport, "c", { timeoutMs: 60 * 60_000, ...fakeClock() })).rejects.toBeInstanceOf(CollectionNotRecoveringError)
    expect(sent).toHaveLength(2)
  }
})

test("wait: gives up after the timeout while the collection stays yellow", async () => {
  const { transport, sent } = statuses(["yellow"])
  const failure = await waitForGreen(transport, "c", { timeoutMs: 30 * 60_000, ...fakeClock() }).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(CollectionWaitTimeoutError)
  // One look every 5 seconds for 30 minutes.
  expect(sent).toHaveLength(360)
})

test("wait: a collection that disappeared ends the wait", async () => {
  const { transport } = statuses([undefined])
  await expect(waitForGreen(transport, "c", { timeoutMs: 60_000, ...fakeClock() })).resolves.toStrictEqual({ status: "missing", seconds: 5 })
})

test("off: a quantized collection is printed with the revert PATCH and nothing is sent", async () => {
  const sent: QdrantRequest[] = []
  const transport: QdrantTransport = {
    send: (request) => {
      sent.push(request)
      return Promise.resolve({
        status: 200,
        body: { result: { status: "green", config: { params: { vectors: { dense: { on_disk: true, quantization_config: { scalar: { type: "int8" } } } } } } } },
      })
    },
  }
  const lines: Record<string, unknown>[] = []
  await expect(migrateCollectionStorage(transport, "c", true, UNQUANTIZED_VECTOR_STORAGE, true, (line) => { lines.push(line) })).resolves.toBe(false)
  expect(sent.map((request) => request.method)).toEqual(["GET"])
  expect(lines).toEqual([expect.objectContaining({ collection: "c", quantized: true, revert_patch: { vectors: { dense: { quantization_config: "Disabled" } } } })])
})
