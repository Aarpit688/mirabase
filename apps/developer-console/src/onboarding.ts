/**
 * The one onboarding sequence: four steps with the same names and order on the Overview checklist, in the
 * setup dialog and as the Quickstart headings. Users never tick a step themselves: a step is done when the server
 * recorded its milestone (`GET /v2/onboarding`) OR when the account visibly did it already (a live key, files in the
 * Space, context retrievals, a connected agent). The second half matters for accounts that wrote files before the
 * milestones existed, through another member, or by a path that records none.
 *
 * Processing is not a step: it is a status line under "Write a file", since nobody can do anything for it.
 */

import type { Capability, NewKey } from "./api.ts"
import { parseConnectClient } from "./connect-clients.ts"
import type { MessageKey } from "./i18n.ts"

export type OnboardingStep = "key" | "write" | "context" | "agent"
export const STEPS: readonly OnboardingStep[] = ["key", "write", "context", "agent"]

/** The step's name, the same in the checklist, the setup dialog's title and the Quickstart heading. */
export const STEP_LABEL: Readonly<Record<OnboardingStep, MessageKey>> = {
  key: "onboard.key", write: "onboard.write", context: "onboard.context", agent: "onboard.agent",
}

/**
 * What the first-run block reports: it was on the page of a Space with nothing in it, and the way the person then took
 * (their first action in it, not only its tab). What follows (a write, an answer) the server sees by itself.
 */
export type StartStep = "first_screen" | "path_agent" | "path_console"

/**
 * The step names the server's view log knows (`POST /v2/onboarding/events`). They predate the four steps: "Retrieve
 * context" is reported as `ask`, and `call` is no longer sent.
 */
export type ServerStep = "key" | "call" | "write" | "ask" | "agent" | StartStep
export function serverStepOf(step: OnboardingStep): ServerStep {
  return step === "context" ? "ask" : step
}

export type Milestone =
  | "key_created" | "first_request" | "first_write" | "first_search" | "first_answer" | "first_mcp_connection"
  /** An AI tool saved something / found something through MCP (an edition that records them). */
  | "first_mcp_write" | "first_mcp_recall"

export type OnboardingState = {
  readonly plan: "free" | "standard" | "legacy"
  readonly signup_mode: "approval" | "instant"
  /** Whether this deployment has an answer model. */
  readonly answer_available: boolean
  readonly milestones: Readonly<Partial<Record<Milestone, string>>>
  /** The kind of client that sent the first API request: `curl`, `mirabase-node`, `mirabase-python`, `mcp`… */
  readonly first_client?: string
  /** The name the MCP client reported in `initialize` (normalised). */
  readonly mcp_client?: string
}

export type Progress = Readonly<Record<OnboardingStep, boolean>>

/** The milestones that complete a step; the first one recorded is when it was done. */
const MILESTONES: Readonly<Record<OnboardingStep, readonly Milestone[]>> = {
  key: ["key_created"],
  write: ["first_write"],
  // A search or a cited answer both retrieve context; there is no separate milestone for the context call.
  context: ["first_search", "first_answer"],
  agent: ["first_mcp_connection"],
}

/** When the step's milestone was recorded, if it was. */
export function reachedAt(state: OnboardingState | undefined, step: OnboardingStep): string | undefined {
  const times = MILESTONES[step].map((milestone) => state?.milestones[milestone]).filter((at): at is string => at !== undefined)
  return times.sort()[0]
}

/** What the console can see without milestones. Each count left out (unknown) counts as zero: when unsure, no tick. */
export type Observed = {
  readonly liveKeys: number
  /** Files in the Space (the processing summary's total, or the entries read so far). */
  readonly files?: number
  /** Context retrievals made with API keys in the last 7 days. */
  readonly contextRequests?: number
  /** An agent is connected: an active MCP connection or a key issued for an agent. */
  readonly agentConnected?: boolean
}

export function progressOf(input: { readonly state: OnboardingState | undefined } & Observed): Progress {
  const done = (step: OnboardingStep): boolean => reachedAt(input.state, step) !== undefined
  return {
    // A connection made by signing in (OAuth) has no key: it counts as the key step, so nobody who connected is told to create one.
    key: done("key") || input.liveKeys > 0 || done("agent"),
    write: done("write") || (input.files ?? 0) > 0,
    context: done("context") || (input.contextRequests ?? 0) > 0,
    agent: done("agent") || input.agentConnected === true,
  }
}

export function nextStep(progress: Progress): OnboardingStep | undefined {
  return STEPS.find((step) => !progress[step])
}

/** How many of the four steps are done. */
export function doneCount(progress: Progress): number {
  return STEPS.filter((step) => progress[step]).length
}

/**
 * The key Quickstart and the setup dialog create: it can read, search, answer and write (no Space management, no
 * memory confirmation), expires in 90 days, and is named with the minute it was made so several are told apart.
 */
export const QUICKSTART_CAPABILITIES: readonly Capability[] = ["knowledge:read", "knowledge:answer", "knowledge:write"]
export const QUICKSTART_KEY_DAYS = 90
/** "Quickstart 2026-12-17 13:05" (the prefix `Quickstart ` is what finds an earlier one). */
export const QUICKSTART_KEY_PREFIX = "Quickstart "

/** The local minute as `YYYY-MM-DD HH:mm`, for key names. */
export function keyStamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

export function quickstartKey(actorId: string, now: Date = new Date()): NewKey {
  return {
    actor_id: actorId,
    name: `${QUICKSTART_KEY_PREFIX}${keyStamp(now)}`,
    grant_capabilities: QUICKSTART_CAPABILITIES,
    expires_at: new Date(now.getTime() + QUICKSTART_KEY_DAYS * 86_400_000).toISOString(),
  }
}

/** The newest live key made by Quickstart or the setup dialog, if there is one. */
export function existingQuickstartKey<K extends { readonly name: string; readonly created_at: string; readonly revoked_at?: string; readonly expires_at?: string }>(
  keys: readonly K[], now: Date = new Date(),
): K | undefined {
  return keys
    .filter((key) => key.name.startsWith(QUICKSTART_KEY_PREFIX) && key.revoked_at === undefined && (key.expires_at === undefined || Date.parse(key.expires_at) > now.getTime()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
}

/** How long between two polls. */
export const POLL_INTERVAL_MS = 3_000

type Timers = {
  readonly set: (run: () => void, ms: number) => unknown
  readonly clear: (handle: unknown) => void
}

const REAL_TIMERS: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>) },
}

/**
 * 等某一步的里程碑出现：每隔 `intervalMs` 读一次，读到 `done` 为真就停。页面在后台（`hidden()`）时这一轮不发请求，
 * 下一轮再看。读失败不报错，下一轮再试。返回的函数立即停止，之后到的回答也不再交出去。
 */
export function watchMilestone(options: {
  readonly load: () => Promise<OnboardingState>
  readonly done: (state: OnboardingState) => boolean
  readonly onState: (state: OnboardingState) => void
  readonly hidden?: () => boolean
  readonly intervalMs?: number
  readonly timers?: Timers
}): () => void {
  const timers = options.timers ?? REAL_TIMERS
  const interval = options.intervalMs ?? POLL_INTERVAL_MS
  let stopped = false
  let handle: unknown
  const schedule = (): void => {
    if (!stopped) handle = timers.set(tick, interval)
  }
  function tick(): void {
    if (stopped) return
    if (options.hidden?.() === true) {
      schedule()
      return
    }
    options.load().then((state) => {
      if (stopped) return
      options.onState(state)
      if (options.done(state)) stopped = true
      else schedule()
    }, () => { schedule() })
  }
  schedule()
  return () => {
    stopped = true
    timers.clear(handle)
  }
}

/** Each step is reported once per page load. A report that fails is dropped: nothing on the page waits for it. */
export function createStepLog(send: (step: ServerStep) => Promise<unknown>): (step: ServerStep) => void {
  const seen = new Set<ServerStep>()
  return (step) => {
    if (seen.has(step)) return
    seen.add(step)
    send(step).catch(() => undefined)
  }
}

/** Each step is reported as seen once per page load; switching back and forth in the same tab does not report again. */
export function createViewLog(send: (step: ServerStep) => Promise<unknown>): (step: OnboardingStep) => void {
  const log = createStepLog(send)
  return (step) => { log(serverStepOf(step)) }
}

// ---- The first-run guide in three steps, by outcome ----

/**
 * The first-run guide by outcome, not by mechanism: connect an AI tool, add something to remember, ask and see the source.
 * Any order. Each step is ticked by a fact the server reported (the milestones of `GET /v2/onboarding`), never by
 * the person ticking a box and never by something the console assumes.
 */
export type GuideStep = "connect" | "add" | "ask"
export const GUIDE_STEPS: readonly GuideStep[] = ["connect", "add", "ask"]

export type GuideProgress = Readonly<Record<GuideStep, boolean>>

export function guideProgressOf(input: { readonly state: OnboardingState | undefined }): GuideProgress {
  const { state } = input
  const reached = (milestone: Milestone): boolean => state?.milestones[milestone] !== undefined
  return {
    connect: reached("first_mcp_connection"),
    add: reached("first_write"),
    // A cited answer, an AI tool that found something, or (where no model can answer) a search.
    ask: reached("first_answer") || reached("first_mcp_recall") || (state?.answer_available === false && reached("first_search")),
  }
}

export function nextGuideStep(progress: GuideProgress): GuideStep | undefined {
  return GUIDE_STEPS.find((step) => !progress[step])
}

/** A `?start` value: a step, a tile of the host picker (or `pick`) which is the connect step, or nothing: the first step not done. */
export function startStepOf(wanted: string, next: GuideStep | undefined): GuideStep {
  const step = GUIDE_STEPS.find((item) => item === wanted)
  if (step !== undefined) return step
  if (wanted === "pick" || parseConnectClient(wanted) !== undefined) return "connect"
  return next ?? "connect"
}

/**
 * What opening a step of the guide does on the Overview, from the checklist or from an empty page (`/?start=<step>`).
 * Adding content and connecting an agent both open the first-run block (`modules/first-run/`) on their tab; asking goes to
 * the question box once there is something to ask about. A console that cannot add content itself opens its setup
 * dialog's write step when it has one (`dialogWrite`: the first file is written with a key there), else the agent's tab.
 */
export type GuideOpen =
  | { readonly kind: "start"; readonly path: "console" | "agent" }
  | { readonly kind: "dialog"; readonly step: OnboardingStep }
  | { readonly kind: "ask" }

export function guideOpenOf(step: GuideStep, input: {
  /** This console adds content itself (`addsContent`). */
  readonly adds: boolean
  /** The edition's setup dialog can write the first file. */
  readonly dialogWrite: boolean
  readonly holdsContent: boolean
}): GuideOpen {
  if (step === "connect") return { kind: "start", path: "agent" }
  if (step === "ask" && input.holdsContent) return { kind: "ask" }
  if (input.adds) return { kind: "start", path: "console" }
  return input.dialogWrite ? { kind: "dialog", step: "write" } : { kind: "start", path: "agent" }
}
