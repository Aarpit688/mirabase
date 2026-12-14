import { expect, test } from "vitest"

import { currentJobSignal } from "../processing-contracts/job-signal.js"
import { runWithJobSignal } from "./job-signal.js"

test("providers see only their worker's signal and a nested deadline restores the outer job", async () => {
  const first = new AbortController()
  const second = new AbortController()
  const deadline = new AbortController()
  await Promise.all([
    runWithJobSignal(first.signal, async () => {
      await runWithJobSignal(deadline.signal, async () => {
        await Promise.resolve()
        deadline.abort()
        expect(currentJobSignal()).toBe(deadline.signal)
      })
      expect(currentJobSignal()).toBe(first.signal)
      expect(currentJobSignal()?.aborted).toBe(false)
    }),
    runWithJobSignal(second.signal, async () => {
      await Promise.resolve()
      expect(currentJobSignal()).toBe(second.signal)
      expect(currentJobSignal()?.aborted).toBe(false)
      second.abort()
      expect(currentJobSignal()?.aborted).toBe(true)
    }),
  ])
  expect(currentJobSignal()).toBeUndefined()
})
