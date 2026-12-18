import { Fragment, useEffect, useState, type ReactNode } from "react"

import { edition } from "#edition"
import type { Api } from "../../api.ts"
import { TrySaying } from "../../components/TrySaying.tsx"
import { guideStatus, hiddenKey, setGuideHidden } from "../../guide-store.ts"
import { useI18n, type MessageKey } from "../../i18n.ts"
import { browserStorage } from "../../mcp-toolsets.ts"
import { GUIDE_STEPS, type GuideProgress, type GuideStep } from "../../onboarding.ts"
import { processingSummaryText, type Counts } from "../../processing.ts"
import { StatusLabel } from "../../ui.tsx"
import { NextLink } from "../kit/AppLink.tsx"
import { ModuleFrame } from "../kit/ModuleFrame.tsx"

/**
 * Whether this person finished the checklist on an earlier visit, kept on this device. It only decides whether the
 * page holds room for the checklist while it loads, so the rows below do not jump; what is shown is the server's state.
 */
const onboardedKey = (principalId: string): string => `mirabase-console-onboarded:${principalId}`
export function readOnboarded(principalId: string): boolean {
  try { return browserStorage()?.getItem(onboardedKey(principalId)) === "1" } catch { return false }
}
export function rememberOnboarded(principalId: string, done: boolean): void {
  try {
    if (done) browserStorage()?.setItem(onboardedKey(principalId), "1")
    else browserStorage()?.removeItem(onboardedKey(principalId))
  } catch { /* Not remembered: the page holds one row more or less while it loads. */ }
}

/**
 * "Show the get-started checklist" from the command palette. "Hide checklist" is kept per person in the guide store
 * (`guide-store.ts`), which the sidebar badge reads too. Once an Overview has published the guide, it is shown again for
 * that person; before that (no Overview drawn in this tab yet) every person who hid it on this device gets it back.
 */
export function showSetupChecklist(): void {
  const storage = browserStorage()
  if (guideStatus() !== undefined) {
    setGuideHidden(storage, false)
    return
  }
  const prefix = hiddenKey("")
  try {
    if (storage !== undefined) {
      for (const key of Object.keys(storage)) if (key.startsWith(prefix) && storage.getItem(key) === "1") storage.setItem(key, "0")
    }
  } catch { /* Nothing to show again. */ }
}

/**
 * Whether an agent is connected (an active MCP connection), read only while the agent step has no milestone: accounts
 * that connected before milestones existed still finish the setup steps. `undefined` until known; a failed read is
 * "not connected" (when unsure, no tick).
 */
export function useAgentConnected(api: Api, enabled: boolean, tick: number): boolean | undefined {
  const [found, setFound] = useState<boolean | undefined>(undefined)
  useEffect(() => {
    if (!enabled) return undefined
    let stopped = false
    api.mcpConnections().then(
      (page) => { if (!stopped) setFound(page.data.some((connection) => connection.status === "active")) },
      () => { if (!stopped) setFound(false) },
    )
    return () => { stopped = true }
  }, [api, enabled, tick])
  return enabled ? found : false
}

/** The named link into the console that follows a finished step (and every step of a Member's), where this edition has the page. */
const STEP_LINK: Readonly<Record<GuideStep, { readonly href: string; readonly label: MessageKey }>> = {
  connect: { href: "/connections", label: "onboard.link.agent" },
  add: { href: "/files", label: "onboard.link.write" },
  ask: { href: "/context", label: "onboard.link.context" },
}

/** The steps a Member does themselves: content is added by an Owner or Admin, who also creates the API keys. */
const MEMBER_STEPS: readonly GuideStep[] = ["connect", "ask"]

type StepState = "done" | "next" | "todo"

/**
 * The get-started checklist: three outcomes, ticked by what the server saw (an agent connected, a file written, an answer
 * with its source), never by a click. Each step names what it does, and a finished step names where to see it. On an
 * empty Space the steps are open and the next step is the page's one solid button. Once the Space has data
 * (`collapsible`) the checklist is one line, progress and the next step as a named link, with "Show steps". "Hide
 * checklist" is per person. Once the first step is done the lines to send to the agent show under the steps.
 *
 * A Member (`guide` undefined: the milestones are an Owner's or Admin's) sees the two steps they can do themselves as
 * named links, with the same numbers as everyone else's, and one line saying who creates API keys; always open.
 */
export function ChecklistModule({ guide, upNext, doneCount, empty, addStatus, collapsible: foldable = false, onStep, onHide }: {
  readonly guide: GuideProgress | undefined
  readonly upNext: GuideStep | undefined
  readonly doneCount: number
  /** The Space holds nothing yet: the example lines are the ones that work with nothing saved. */
  readonly empty: boolean
  /** The processing line under "Write a file", when the Space holds files. */
  readonly addStatus?: ReactNode
  /** The Space has data: the checklist folds to one line. */
  readonly collapsible?: boolean
  /** Opens a step; `undefined` for a Member (the rows are links). */
  readonly onStep: ((step: GuideStep) => void) | undefined
  readonly onHide: () => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  // A Member's checklist has no progress and no next step, so folded it would be an empty row: it is always open.
  const collapsible = foldable && guide !== undefined
  const shown = !collapsible || open
  const steps = guide === undefined ? MEMBER_STEPS : GUIDE_STEPS
  const meta = guide === undefined
    ? undefined
    : (
      <span className="onboard-meta">
        <span className="onboard-pips" aria-hidden="true">{GUIDE_STEPS.map((step) => <i key={step} className={guide[step] ? "is-on" : undefined} />)}</span>
        <span className="onboard-count">{t("onboard.progress", { n: doneCount, total: GUIDE_STEPS.length })}</span>
      </span>
    )
  // The next step: on an empty Space the one solid button of the page; once there is data a named link. Then the text
  // buttons that open or hide the checklist.
  const next = upNext === undefined || onStep === undefined || guide === undefined
    ? null
    : collapsible
      ? (
        <span className="onboard-line-action">
          <span className="onboard-next-key">{t("onboard.state.next")}</span>
          <button type="button" className="overview-next" onClick={() => { onStep(upNext) }}>{t(`guide.${upNext}.title`)}<span aria-hidden="true"> →</span></button>
        </span>
      )
      : <button type="button" className="button button-primary button-small" onClick={() => { onStep(upNext) }}>{t(`guide.${upNext}.title`)}</button>
  const action = (
    <span className="onboard-actions">
      {next}
      {collapsible && (
        <button type="button" className="button button-link onboard-toggle" aria-expanded={open} aria-controls="onboard-steps" onClick={() => { setOpen((now) => !now) }}>
          {t(open ? "onboard.hideSteps" : "onboard.showSteps")}
        </button>
      )}
      <button type="button" className="button button-link onboard-hide" onClick={onHide}>{t("onboard.hide")}</button>
    </span>
  )
  return (
    <ModuleFrame id="checklist" className={collapsible ? "onboard is-line" : "onboard"} title={t("onboard.title")} meta={meta} action={action}>
      {shown && guide !== undefined && upNext === undefined && <p className="note" role="status">{t("guide.allDone")}</p>}
      <div id="onboard-steps" className="onboard-body" hidden={!shown}>
        <ol data-steps={steps.length}>
          {steps.map((step) => {
            const state: StepState | undefined = guide === undefined ? undefined : guide[step] ? "done" : step === upNext ? "next" : "todo"
            const link = STEP_LINK[step]
            const head = (
              <>
                <span className="onboard-step">
                  <span className="onboard-number">{String(GUIDE_STEPS.indexOf(step) + 1).padStart(2, "0")}</span>
                  {state !== undefined && (
                    <StatusLabel tone={state === "done" ? "ok" : state === "todo" ? "pending" : "next"}>{t(`onboard.state.${state}`)}</StatusLabel>
                  )}
                </span>
                <span className="onboard-name">{t(`guide.${step}.title`)}</span>
                <span className="muted small onboard-body-line">{t(`guide.${step}.body`)}</span>
              </>
            )
            return (
              <li key={step} className={state === undefined || state === "todo" ? undefined : `is-${state}`}>
                {onStep === undefined
                  ? <div className="onboard-head">{head}</div>
                  : <button type="button" className="onboard-head" onClick={() => { onStep(step) }}>{head}</button>}
                {step === "add" && addStatus !== undefined && addStatus !== null && <span className="onboard-status">{addStatus}</span>}
                {(state === "done" || guide === undefined) && edition.hasRoute(link.href) && (
                  <span className="onboard-link"><NextLink href={link.href}>{t(link.label)}</NextLink></span>
                )}
              </li>
            )
          })}
        </ol>
        {guide === undefined && <p className="onboard-note small muted">{t("onboard.memberNote")}</p>}
      </div>
      {shown && guide?.connect === true && <TrySaying empty={empty} />}
    </ModuleFrame>
  )
}

/**
 * The processing summary as one line: "104 files: 99 ready · 2 searchable · 1 failed", only the Failed
 * segment in the error tone. Used under "Write a file" in the checklist, the setup dialog and Quickstart.
 */
export function ProcessingSummaryLine({ counts }: { readonly counts: Counts }) {
  const { language } = useI18n()
  const summary = processingSummaryText(counts, language)
  return (
    <span className="processing-summary" role="status">
      {summary.lead}
      {summary.segments.map((segment, index) => (
        <Fragment key={segment.state}>
          {index > 0 && " · "}
          <span className={segment.state === "failed" ? "is-failed" : undefined}>{segment.text}</span>
        </Fragment>
      ))}
    </span>
  )
}
