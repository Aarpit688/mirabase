import { TrySaying } from "../../components/TrySaying.tsx"
import { useI18n } from "../../i18n.ts"
import { browserStorage } from "../../mcp-toolsets.ts"
import { GUIDE_STEPS, type GuideProgress, type GuideStep } from "../../onboarding.ts"
import { StatusLabel } from "../../ui.tsx"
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
  } catch { /* 记不住只是加载时多占或少占一行 */ }
}

/**
 * The get-started checklist: three outcomes, ticked by what the server saw (an AI tool connected, something saved, an
 * answer with its source), never by a click. The product sentence sits under the title; "Hide checklist" is per person.
 * Once the first step is done the lines to say to the AI tool show under it.
 */
export function ChecklistModule({ guide, upNext, doneCount, empty, onStep, onHide }: {
  readonly guide: GuideProgress
  readonly upNext: GuideStep | undefined
  readonly doneCount: number
  /** The Space holds nothing yet: the example lines are the ones that work with nothing saved. */
  readonly empty: boolean
  readonly onStep: (step: GuideStep) => void
  readonly onHide: () => void
}) {
  const { t } = useI18n()
  const total = GUIDE_STEPS.length
  const meta = (
    <span className="onboard-meta">
      <span className="onboard-pips" aria-hidden="true">{GUIDE_STEPS.map((step) => <i key={step} className={guide[step] ? "is-on" : undefined} />)}</span>
      <span className="onboard-count">{t("guide.progress", { n: doneCount, total })}</span>
    </span>
  )
  return (
    <ModuleFrame
      id="checklist" className="onboard" title={t("guide.title")} meta={meta}
      action={<button type="button" className="button button-small button-quiet" onClick={onHide}>{t("guide.hide")}</button>}
    >
      <p className="muted onboard-sentence">{t("product.sentence")}</p>
      {upNext === undefined && <p className="note" role="status">{t("guide.allDone")}</p>}
      <div id="onboard-steps" className="onboard-body">
        <ol>
          {GUIDE_STEPS.map((step, index) => {
            const state = guide[step] ? "done" : step === upNext ? "next" : "todo"
            return (
              <li key={step} className={state === "todo" ? undefined : `is-${state}`}>
                <button type="button" onClick={() => { onStep(step) }}>
                  <span className="onboard-step">
                    <span className="onboard-number">{String(index + 1).padStart(2, "0")}</span>
                    <StatusLabel tone={state === "done" ? "ok" : state === "todo" ? "pending" : state}>{t(`guide.state.${state}`)}</StatusLabel>
                  </span>
                  <span className="onboard-name">{t(`guide.${step}.title`)}</span>
                  <span className="muted small onboard-body-line">{t(`guide.${step}.body`)}</span>
                </button>
              </li>
            )
          })}
        </ol>
      </div>
      {guide.connect && <TrySaying empty={empty} />}
    </ModuleFrame>
  )
}
