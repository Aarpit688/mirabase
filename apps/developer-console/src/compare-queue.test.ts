import assert from "node:assert/strict"
import { test } from "node:test"

import { RETRIES_MAX, runBudgets, waitFor, type QueueState } from "./pages/context/compare-queue.ts"

type Result = { readonly tokens: number }
const BUSY = new Error("busy")
const retryAfter = (error: unknown) => (error === BUSY ? 1000 : undefined)
const short = (states: readonly QueueState<Result>[]) => states.map((state) => `${String(state.budget)}:${state.state}`).join(" ")

test("the main budget runs first and the others follow one at a time", async () => {
  const log: string[] = []
  let open = 0
  let most = 0
  const { finished } = runBudgets<Result>({
    budgets: [2000, 1000, 4000], retryAfter, onChange: () => undefined,
    run: async (budget) => {
      log.push(`start ${String(budget)}`)
      open += 1
      most = Math.max(most, open)
      await new Promise((resolve) => { setTimeout(resolve, 2) })
      open -= 1
      log.push(`end ${String(budget)}`)
      return { tokens: budget - 1 }
    },
  })
  const states = await finished
  assert.deepEqual(log, ["start 2000", "end 2000", "start 1000", "end 1000", "start 4000", "end 4000"])
  assert.equal(most, 1)
  assert.equal(short(states), "2000:done 1000:done 4000:done")
  assert.deepEqual(states[1], { budget: 1000, state: "done", tokens: 999 })
})

test("a refusal for concurrency waits as long as the server says and is sent again", async () => {
  const waits: number[] = []
  let calls = 0
  const { finished } = runBudgets<Result>({
    budgets: [2000], retryAfter, onChange: () => undefined, wait: async (ms) => { waits.push(ms) },
    run: async () => { calls += 1; if (calls < 3) throw BUSY; return { tokens: 1 } },
  })
  assert.equal(short(await finished), "2000:done")
  assert.deepEqual(waits, [1000, 1000])
})

test("a request that stays refused fails after the last retry", async () => {
  let calls = 0
  const { finished } = runBudgets<Result>({
    budgets: [2000], retryAfter, onChange: () => undefined, wait: async () => undefined,
    run: async () => { calls += 1; throw BUSY },
  })
  const [state] = await finished
  assert.equal(calls, RETRIES_MAX + 1)
  assert.ok(state?.state === "failed" && state.error === BUSY)
})

test("another budget that fails does not stop the rest; the main one does", async () => {
  const sent: number[] = []
  const start = (bad: number) => runBudgets<Result>({
    budgets: [2000, 1000, 4000], retryAfter, onChange: () => undefined,
    run: async (budget) => { sent.push(budget); if (budget === bad) throw new Error("no"); return { tokens: 1 } },
  }).finished
  assert.equal(short(await start(1000)), "2000:done 1000:failed 4000:done")
  sent.length = 0
  assert.equal(short(await start(2000)), "2000:failed 1000:stopped 4000:stopped")
  assert.deepEqual(sent, [2000])
})

test("Stop cancels the open request and the ones not started, also while it waits", async () => {
  const sent: number[] = []
  const open = runBudgets<Result>({
    budgets: [2000, 1000, 4000], retryAfter, onChange: () => undefined,
    run: (budget, signal) => {
      sent.push(budget)
      if (budget === 2000) return Promise.resolve({ tokens: 1 })
      return new Promise((_, reject) => { signal.addEventListener("abort", () => { reject(new Error("aborted")) }) })
    },
  })
  await new Promise((resolve) => { setTimeout(resolve, 2) })
  open.stop()
  assert.equal(short(await open.finished), "2000:done 1000:stopped 4000:stopped")
  assert.deepEqual(sent, [2000, 1000])

  let calls = 0
  const waiting = runBudgets<Result>({ budgets: [2000], retryAfter: () => 60_000, onChange: () => undefined, run: async () => { calls += 1; throw BUSY } })
  await new Promise((resolve) => { setTimeout(resolve, 2) })
  waiting.stop()
  assert.equal(short(await waiting.finished), "2000:stopped")
  assert.equal(calls, 1)
})

test("waiting ends at once when the signal is already aborted", async () => {
  await waitFor(60_000, AbortSignal.abort())
})
