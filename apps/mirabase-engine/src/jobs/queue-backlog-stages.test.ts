import { expect, test } from "vitest"

import { runnableBacklog } from "./queue-metrics.js"
import type { QueueSnapshot } from "./queue-snapshot.js"

test("the autoscaling backlog leaves out jobs that no worker of this release takes", () => {
  const depth = (stage: string, due: number, oldestDueSeconds: number) =>
    ({ stage, lane: "fast", due, delayed: 0, paused: 0, running: 0, leaseExpired: 0, stranded: 0, oldestDueSeconds })
  // `other` is a stage of a later release (`knownStage`): after a rollback such a job waits, and gets older, for good.
  const snapshot = { stages: [depth("parse", 2, 5), depth("other", 1, 86_400), depth("distill", 7, 600)] } as unknown as QueueSnapshot
  expect(runnableBacklog(snapshot)).toEqual({ backlog: 2, oldestSeconds: 5 })
})
