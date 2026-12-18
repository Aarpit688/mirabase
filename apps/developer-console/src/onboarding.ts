/**
 * 首次使用的清单：六步，每一步做没做完都看服务端，不让用户自己打勾，点“下一步”也不算做完。
 *
 * 五步看服务端记下的里程碑（`GET /v2/onboarding`）：里程碑由引擎在真实的调用上记，第一把 Key、第一次 API 请求、
 * 第一次写入、第一次检索、第一次成功的回答、第一次 MCP 连接。读不到里程碑（普通成员、旧部署）时只有第一步还能从
 * Key 列表判断。
 *
 * “已索引，可以按语义检索了”，而 300 个文件里 246 个还在处理。所以这一步只在处理全部做完时才算完成；没做完时后两步
 * 照样能走，只是写明回答会缺什么。
 */

import { parseConnectClient } from "./connect-clients.ts"
import type { MessageKey } from "./i18n.ts"

export type OnboardingStep = "key" | "call" | "write" | "process" | "ask" | "agent"
export const STEPS: readonly OnboardingStep[] = ["key", "call", "write", "process", "ask", "agent"]

/** 清单那一行和侧栏用的短名。 */
export const STEP_LABEL: Readonly<Record<OnboardingStep, MessageKey>> = {
  key: "onboard.key", call: "onboard.call", write: "onboard.write", process: "onboard.process", ask: "onboard.ask", agent: "onboard.agent",
}

/** 服务端认得的步骤（看过哪一步、里程碑）。“处理文件”没有里程碑，进度直接问处理汇总。 */
export type ServerStep = Exclude<OnboardingStep, "process">
export function isServerStep(step: OnboardingStep): step is ServerStep {
  return step !== "process"
}

export type Milestone =
  | "key_created" | "first_request" | "first_write" | "first_search" | "first_answer" | "first_mcp_connection"
  /** An AI tool saved something / found something through MCP (an edition that records them). */
  | "first_mcp_write" | "first_mcp_recall"

export type OnboardingState = {
  readonly plan: "free" | "standard" | "legacy"
  readonly signup_mode: "approval" | "instant"
  /** 这个部署有没有接回答模型。没有时第四步改成检索。 */
  readonly answer_available: boolean
  readonly milestones: Readonly<Partial<Record<Milestone, string>>>
  /** 第一次 API 请求是哪一类客户端发的：`curl`、`mirabase-node`、`mirabase-python`、`mcp`…… */
  readonly first_client?: string
  /** MCP 客户端在 `initialize` 里报的名字（规范化过）。 */
  readonly mcp_client?: string
}

export type Progress = Readonly<Record<OnboardingStep, boolean>>

/** 第四步认哪个里程碑：有回答模型时要一次带引用的回答，没有时一次检索就算。 */
export function askMilestone(state: Pick<OnboardingState, "answer_available"> | undefined): Milestone {
  return state?.answer_available === false ? "first_search" : "first_answer"
}

/** 这一步做完的标志：哪个里程碑出现了。第一步另有 Key 列表兜底，见 `progressOf`。 */
export function milestoneOf(step: ServerStep, state: Pick<OnboardingState, "answer_available"> | undefined): Milestone {
  switch (step) {
    case "key": return "key_created"
    case "call": return "first_request"
    case "write": return "first_write"
    case "ask": return askMilestone(state)
    case "agent": return "first_mcp_connection"
  }
}

export function reachedAt(state: OnboardingState | undefined, step: ServerStep): string | undefined {
  return state?.milestones[milestoneOf(step, state)]
}

/**
 * `processed`：这个 Space 的处理全部做完了（`processingComplete`）。没给就当没做完：拿不准时不打勾。
 */
export function progressOf(input: { readonly state: OnboardingState | undefined; readonly liveKeys: number; readonly processed?: boolean }): Progress {
  const done = (step: ServerStep): boolean => reachedAt(input.state, step) !== undefined
  return {
    // A connection made by signing in (OAuth) has no key: it counts as the key step, so nobody who connected is told to create one.
    key: done("key") || input.liveKeys > 0 || done("agent"),
    call: done("call"),
    write: done("write"),
    process: input.processed === true,
    ask: done("ask"),
    agent: done("agent"),
  }
}

/**
 * 正在进行、还没做完的那一步：处理文件在有文件、还没处理完时是“进行中”，清单上和别的没做完的步骤分开画。
 */
export function inProgress(progress: Progress, step: OnboardingStep, started: boolean): boolean {
  return step === "process" && !progress.process && started
}

export function nextStep(progress: Progress): OnboardingStep | undefined {
  return STEPS.find((step) => !progress[step])
}

/** 两次轮询之间隔多久。 */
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

/** 每一步只报一次“看过了”（每次打开页面）：同一个标签页里来回切换不重复发。服务端不认得的步骤不报。 */
export function createViewLog(send: (step: ServerStep) => Promise<unknown>): (step: OnboardingStep) => void {
  const seen = new Set<OnboardingStep>()
  return (step) => {
    if (seen.has(step) || !isServerStep(step)) return
    seen.add(step)
    send(step).catch(() => undefined)
  }
}

// ---- 按结果分三步的引导 ----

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

/** Where a step of the guide is done on the Overview: a CSS selector for the block to bring into view. */
export function guideTargetOf(step: GuideStep, seen: { readonly connected: boolean; readonly holdsContent: boolean }): string {
  const connect = '[data-module="connect"]'
  if (step === "connect" || !seen.connected) return connect
  if (step === "ask" && seen.holdsContent) return '[data-module="ask"] input'
  return ".try-saying"
}
