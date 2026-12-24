/**
 * The address of the Context page:
 *
 *   /context?space=<id>&spaces=<id>,<id>&q=&mode=context|search&budget=2000&tier=fast|standard|deep&at=<RFC 3339>
 *           &compare=1000,4000&path=&labels=<JSON>&types=<type>,<type>&run=<trace>[,<trace>,<trace>]
 *
 * A link fills the form and sends nothing: only a person's Run (or Enter) does. `run` names requests that were already
 * made: the page reads what is stored of them. `space` is the Space in view, `spaces` the ones added to it. A key used
 * for "Run as key" is never in an address.
 */
import { TIERS } from "../../observe/playground-model.ts"
import { queryText } from "../../routes.ts"

export const CONTEXT_PATH = "/context"
export type ContextMode = "context" | "search"
export type ContextTier = (typeof TIERS)[number]

/** The limits of `budget_tokens`, and what the form starts with. */
export const BUDGET_MIN = 500
export const BUDGET_MAX = 16_000
export const DEFAULT_BUDGET = 2_000
export const DEFAULT_TIER: ContextTier = "standard"
/** One question is compared over at most this many budgets, the main one included, and so many runs are shown. */
export const RUNS_MAX = 3

export type ContextForm = {
  readonly question: string
  readonly mode: ContextMode
  readonly budget: number
  readonly tier: ContextTier
  /** `as_of`: the state at this time. Absent: now. */
  readonly at?: string
  /** The other budgets, smallest first, at most two. Empty while Compare is off. */
  readonly compare: readonly number[]
  /** Spaces beside the one in view. */
  readonly moreSpaces: readonly string[]
  /** A folder; the API takes it for searches only. */
  readonly path: string
  /** `filter.metadata` as JSON text. */
  readonly labels: string
  /** `filter.source_types`. */
  readonly types: readonly string[]
}

export const EMPTY_CONTEXT_FORM: ContextForm = {
  question: "", mode: "context", budget: DEFAULT_BUDGET, tier: DEFAULT_TIER, compare: [], moreSpaces: [], path: "", labels: "", types: [],
}

const listOf = (value: string | null): readonly string[] => [...new Set((value ?? "").split(",").map((part) => part.trim()).filter((part) => part !== ""))]

/** A budget the API takes, or `undefined`. */
export function budgetOf(text: string | null): number | undefined {
  if (text === null || !/^\d{1,6}$/u.test(text.trim())) return undefined
  const value = Number(text)
  return value >= BUDGET_MIN && value <= BUDGET_MAX ? value : undefined
}

/** The budgets Compare starts with: half and double, within the limits and never the main one again. */
export function compareWith(budget: number): readonly number[] {
  return [...new Set([Math.max(BUDGET_MIN, Math.round(budget / 2)), Math.min(BUDGET_MAX, budget * 2)])].filter((value) => value !== budget)
}

/** The form an address fills. A value outside the API's limits is left out. */
export function readContextForm(params: URLSearchParams): ContextForm {
  const budget = budgetOf(params.get("budget")) ?? DEFAULT_BUDGET
  const at = params.get("at") ?? ""
  const inView = params.get("space")
  return {
    question: params.get("q") ?? "", mode: params.get("mode") === "search" ? "search" : "context", budget,
    tier: TIERS.find((tier) => tier === params.get("tier")) ?? DEFAULT_TIER,
    ...(at === "" || Number.isNaN(Date.parse(at)) ? {} : { at }),
    compare: listOf(params.get("compare")).flatMap((part) => budgetOf(part) ?? []).filter((value) => value !== budget).toSorted((a, b) => a - b).slice(0, RUNS_MAX - 1),
    moreSpaces: listOf(params.get("spaces")).filter((id) => id !== inView),
    path: params.get("path") ?? "", labels: params.get("labels") ?? "", types: listOf(params.get("types")),
  }
}

/** For `setAddress` and `Copy link`: what differs from the defaults, the rest removed. The stored run is removed too. */
export function contextPatch(form: ContextForm): Readonly<Record<string, string | undefined>> {
  const list = (values: readonly (string | number)[]) => (values.length === 0 ? undefined : values.join(","))
  const text = (value: string) => (value.trim() === "" ? undefined : value)
  return {
    q: text(form.question), mode: form.mode === "context" ? undefined : form.mode, budget: form.budget === DEFAULT_BUDGET ? undefined : String(form.budget),
    tier: form.tier === DEFAULT_TIER ? undefined : form.tier, at: form.at, compare: list(form.compare), spaces: list(form.moreSpaces),
    path: text(form.path), labels: text(form.labels), types: list(form.types), run: undefined,
  }
}

/** A link that fills the form, in a Space. */
export function contextHref(form: Partial<ContextForm>, spaceId: string | undefined): string {
  const params = new URLSearchParams(spaceId === undefined ? {} : { space: spaceId })
  for (const [name, value] of Object.entries(contextPatch({ ...EMPTY_CONTEXT_FORM, ...form }))) if (value !== undefined) params.set(name, value)
  return `${CONTEXT_PATH}${queryText(params)}`
}

/** The stored runs of an address, in its order. */
export const runIds = (params: URLSearchParams): readonly string[] => listOf(params.get("run")).slice(0, RUNS_MAX)

/** `Open run`. A trace names no Space, so the link names one only when the caller knows it. */
export function runHref(traces: readonly string[], spaceId?: string): string {
  const params = new URLSearchParams(spaceId === undefined ? {} : { space: spaceId })
  params.set("run", traces.slice(0, RUNS_MAX).join(","))
  return `${CONTEXT_PATH}${queryText(params)}`
}
