import { abortReason } from "../adapters/abort.js"

/**
 * One time budget for all rerank calls of one round of a context request.
 *
 * A context request selects hits in up to four passes (the whole task, plus one per clause or planned need), and each
 * pass reranks its own candidates against its own query, concurrently. That per-pass query is what lets a passage that
 * answers one part of a task pass the relevance floor when it scores under it against the whole sentence, so the calls
 * stay separate; what they share is the deadline. It starts when the first pass starts its call, and when it passes,
 * every call still running is cancelled: the whole-task pass keeps its fused order (the route reports `partial: true`)
 * and a clause or need pass without scores is dropped, as after any rerank failure.
 */
export type RerankBudget = {
  /** The signal for one rerank call; the first call starts the deadline. */
  start(): AbortSignal | undefined
  /** True once the deadline cancelled the calls (a caller cancellation does not count). */
  readonly exceeded: boolean
  /** Clears the timer. Call once the round has settled. */
  dispose(): void
}

export function createRerankBudget(budgetMs: number | undefined, signal?: AbortSignal): RerankBudget {
  if (budgetMs === undefined) return { start: () => signal, exceeded: false, dispose: () => undefined }
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let exceeded = false
  const onAbort = (): void => {
    if (signal !== undefined) controller.abort(abortReason(signal))
  }
  signal?.addEventListener("abort", onAbort, { once: true })
  if (signal?.aborted === true) onAbort()
  return {
    start() {
      if (timer === undefined && !controller.signal.aborted) {
        timer = setTimeout(() => {
          exceeded = true
          controller.abort(new RerankBudgetExceeded(budgetMs))
        }, budgetMs)
      }
      return controller.signal
    },
    get exceeded() {
      return exceeded
    },
    dispose() {
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
    },
  }
}

/** The reason a rerank call is cancelled with when its round ran out of budget. */
export class RerankBudgetExceeded extends Error {
  override readonly name = "RerankBudgetExceeded"

  constructor(readonly budgetMs: number) {
    super(`rerank did not finish within ${String(budgetMs)} ms`)
  }
}
