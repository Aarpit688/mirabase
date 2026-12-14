import { currentJobSignal } from "../processing-contracts/job-signal.js"
import { createInflightLimiter, type InflightLimiter } from "./inflight-limiter.js"
import type { LlmEndpoint } from "./llm-protocol.js"

/**
 * `{prefix}MAX_INFLIGHT`: how many requests the model server behind an endpoint handles at once. A model server on the
 * operator's own machine answers one request, or a few, at a time and queues the rest (Ollama: `OLLAMA_NUM_PARALLEL`;
 * LM Studio: Max Concurrent Predictions). A request in that queue sends nothing, so to the caller it looks like a hung
 * one and is given up after the idle timeout while the server still intends to answer it. With the limit set, calls
 * beyond it wait here, before they are sent and before their timers start.
 *
 * One queue per server and model (base URL and model name), shared by every caller in the process: answers, memory
 * extraction, summaries, classification and the smaller background calls. When two endpoint groups name the same
 * server and model with different limits, the smaller one applies to both. A call someone is waiting on (made outside
 * a job: an answer, a context plan) goes ahead of queued background calls, and with a limit of two or more one slot is
 * never given to background work (`inflight-limiter.ts`).
 *
 * An endpoint without the setting has no queue and its calls are sent at once, as before the setting existed.
 */
const limiters = new Map<string, InflightLimiter>()

function serverKey(endpoint: LlmEndpoint): string {
  return `${endpoint.baseUrl.replace(/(?<!\/)\/+$/u, "")}\n${endpoint.model}`
}

function limiterOf(endpoint: LlmEndpoint, limit: number): InflightLimiter {
  const key = serverKey(endpoint)
  const existing = limiters.get(key)
  if (existing !== undefined) {
    existing.lower(limit)
    return existing
  }
  const created = createInflightLimiter(limit)
  limiters.set(key, created)
  return created
}

/**
 * Runs one model call within the endpoint's in-flight limit. `signal` is the caller's: a call whose caller gives up
 * while it waits leaves the queue with the abort reason and is never sent.
 */
export function withLlmInflight<T>(endpoint: LlmEndpoint, signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
  if (endpoint.maxInflight === undefined) return work()
  return limiterOf(endpoint, endpoint.maxInflight).run(work, {
    interactive: currentJobSignal() === undefined,
    ...(signal === undefined ? {} : { signal }),
  })
}

/** Forgets every queue. Tests only: the queues are process-wide and would carry over between cases. */
export function resetLlmInflightForTests(): void {
  limiters.clear()
}
