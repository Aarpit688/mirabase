import { afterEach, expect, test, vi } from "vitest"

import { createRerankBudget, RerankBudgetExceeded } from "./rerank-budget.js"

afterEach(() => {
  vi.useRealTimers()
})

test("without a budget each call gets the request's own signal", () => {
  const controller = new AbortController()
  const budget = createRerankBudget(undefined, controller.signal)
  expect(budget.start()).toBe(controller.signal)
  expect(createRerankBudget(undefined).start()).toBeUndefined()
  expect(budget.exceeded).toBe(false)
})

test("the deadline starts with the first call and cancels every call of the round with RerankBudgetExceeded", async () => {
  vi.useFakeTimers()
  const budget = createRerankBudget(800)
  await vi.advanceTimersByTimeAsync(5_000)
  // Nothing started yet: time spent before reranking does not count.
  const first = budget.start()
  expect(first?.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(500)
  // A call that starts later shares the same deadline instead of getting its own 800 ms.
  const second = budget.start()
  await vi.advanceTimersByTimeAsync(299)
  expect(second?.aborted).toBe(false)
  expect(budget.exceeded).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(first?.aborted).toBe(true)
  expect(second?.aborted).toBe(true)
  expect(first?.reason).toBeInstanceOf(RerankBudgetExceeded)
  expect(budget.exceeded).toBe(true)
})

test("a round that finishes in time is not cut short once disposed", async () => {
  vi.useFakeTimers()
  const budget = createRerankBudget(800)
  const signal = budget.start()
  await vi.advanceTimersByTimeAsync(300)
  budget.dispose()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(signal?.aborted).toBe(false)
  expect(budget.exceeded).toBe(false)
})

test("a caller cancellation cancels the calls with its own reason and is not an overrun", () => {
  const controller = new AbortController()
  const budget = createRerankBudget(800, controller.signal)
  const signal = budget.start()
  controller.abort(new Error("client went away"))
  expect(signal?.aborted).toBe(true)
  expect((signal?.reason as Error).message).toBe("client went away")
  expect(budget.exceeded).toBe(false)
  budget.dispose()
  const already = createRerankBudget(800, controller.signal)
  expect(already.start()?.aborted).toBe(true)
  already.dispose()
})
