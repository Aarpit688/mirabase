/**
 * The runs made in this tab, newest first, with their results: `Recent`, Back, and a `run=` link to one of them show
 * the whole page again without a request. Memory only: a reload forgets them, and so does another account.
 */
import { useSyncExternalStore } from "react"

import type { ResultHit } from "../../observe/types.ts"
import { onSpaceAccountChange } from "../../space-store.ts"
import type { ContextForm } from "./address.ts"
import type { QueueState } from "./compare-queue.ts"
import type { SentPack } from "./pack.ts"

export type DonePack = { readonly pack: SentPack; readonly requestId?: string; readonly ms: number }
export type BudgetRun = QueueState<DonePack>
export type SearchResult = { readonly hits: readonly ResultHit[]; readonly traceId?: string; readonly requestId?: string; readonly ms: number; readonly partial: boolean; readonly pending: number; readonly changed: number }
export type AnswerResult = { readonly text: string; readonly abstained: boolean; readonly citations: readonly ResultHit[]; readonly requestId?: string; readonly ms: number }

export type TabRun = {
  readonly id: number
  readonly at: string
  readonly spaceId: string
  readonly form: ContextForm
  /** The first characters of the key it ran as; absent for the signed-in person. */
  readonly keyPrefix?: string
  /** Context: the main budget first. */
  readonly budgets?: readonly BudgetRun[]
  readonly search?: SearchResult
  readonly answer?: AnswerResult
}

export const RECENT_RUNS_MAX = 12

let runs: readonly TabRun[] = []
let next = 1
const listeners = new Set<() => void>()
const set = (value: readonly TabRun[]) => { runs = value; for (const listener of listeners) listener() }
onSpaceAccountChange(() => { set([]) })

export const newRunId = (): number => next++

/** Adds a run or replaces it by its id. */
export function keepRun(run: TabRun): void {
  const at = runs.findIndex((item) => item.id === run.id)
  set(at < 0 ? [run, ...runs].slice(0, RECENT_RUNS_MAX) : runs.map((item) => (item.id === run.id ? run : item)))
}

export function changeRun(id: number, change: (run: TabRun) => TabRun): void {
  set(runs.map((run) => (run.id === id ? change(run) : run)))
}

export const tabRuns = (): readonly TabRun[] => runs
export const forgetRuns = (): void => { set([]) }

/** The run whose main request has this trace. */
export function runOfTrace(trace: string | undefined): TabRun | undefined {
  if (trace === undefined) return undefined
  return runs.find((run) => run.search?.traceId === trace || run.budgets?.some((budget) => budget.state === "done" && budget.pack.pack_id === trace) === true)
}

export function useTabRuns(): readonly TabRun[] {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, tabRuns, tabRuns)
}
