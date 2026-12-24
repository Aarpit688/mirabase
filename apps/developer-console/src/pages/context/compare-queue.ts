/**
 * One question over up to three budgets. The main budget runs first, alone; the others follow one after the other, so
 * the page never has more than one of these requests open (and, with an answer, two). A refusal for too many requests
 * at once waits as long as the server says and tries again. `stop` cancels the open request and the ones not started.
 *
 * Nothing here knows the network: the caller gives `run` and says what a refusal means.
 */

export type QueueState<T> =
  | { readonly budget: number; readonly state: "waiting" | "running" | "stopped" }
  | { readonly budget: number; readonly state: "failed"; readonly error: unknown }
  | ({ readonly budget: number; readonly state: "done" } & T)

/** A request that is refused for concurrency is sent again at most this many times. */
export const RETRIES_MAX = 5

export type QueueOptions<T> = {
  /** The main budget first. */
  readonly budgets: readonly number[]
  readonly run: (budget: number, signal: AbortSignal) => Promise<T>
  /** How long to wait before the same request may be sent again; `undefined` when the failure is final. */
  readonly retryAfter: (error: unknown) => number | undefined
  readonly onChange: (states: readonly QueueState<T>[]) => void
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>
}

export type Queue<T> = {
  /** Resolves when nothing runs any more; never rejects. */
  readonly finished: Promise<readonly QueueState<T>[]>
  readonly stop: () => void
}

/** Resolves after `ms`, or at once when the signal is aborted. */
export function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve(); return }
    const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve() }
    const timer = setTimeout(done, ms)
    signal.addEventListener("abort", done)
  })
}

export function runBudgets<T>({ budgets, run, retryAfter, onChange, wait = waitFor }: QueueOptions<T>): Queue<T> {
  const controller = new AbortController()
  const { signal } = controller
  let states: readonly QueueState<T>[] = budgets.map((budget) => ({ budget, state: "waiting" as const }))
  const put = (index: number, next: QueueState<T>) => {
    states = states.map((state, at) => (at === index ? next : state))
    onChange(states)
  }
  const one = async (index: number, budget: number): Promise<void> => {
    put(index, { budget, state: "running" })
    for (let attempt = 0; ; attempt += 1) {
      try {
        const result = await run(budget, signal)
        put(index, signal.aborted ? { budget, state: "stopped" } : { budget, state: "done", ...result })
        return
      } catch (error) {
        const pause = signal.aborted || attempt >= RETRIES_MAX ? undefined : retryAfter(error)
        if (pause !== undefined) await wait(pause, signal)
        if (signal.aborted) { put(index, { budget, state: "stopped" }); return }
        if (pause === undefined) { put(index, { budget, state: "failed", error }); return }
      }
    }
  }
  const all = async (): Promise<readonly QueueState<T>[]> => {
    for (const [index, budget] of budgets.entries()) {
      // Without the main result there is nothing to compare with: the others are not sent.
      if (signal.aborted || states[0]?.state === "failed") put(index, { budget, state: "stopped" })
      else await one(index, budget)
    }
    return states
  }
  onChange(states)
  return { finished: all(), stop: () => { controller.abort() } }
}
