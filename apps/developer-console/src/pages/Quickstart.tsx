import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { edition } from "#edition"
import { isAgentKeyName } from "../agents-model.ts"
import { isAwaitingApproval, managesTeam, type Api, type ApiKey, type IssuedKey, type Session } from "../api.ts"
import { useOnboarding } from "../board.tsx"
import { useMcpSignIn } from "../features.ts"
import { useI18n, type Language } from "../i18n.ts"
import { existingQuickstartKey, progressOf, quickstartKey, STEP_LABEL, type OnboardingStep } from "../onboarding.ts"
import { pendingNote, total } from "../processing.ts"
import { useProcessing, type ProcessingSource } from "../progress.tsx"
import { SpacePicker } from "../picker.tsx"
import { quickstartSteps } from "../snippets.ts"
import { setCurrentSpace, useSpaces } from "../space-store.ts"
import { parseConnectClient } from "../connect-clients.ts"
import { CodeBlock, CopyButton, docsUrl, ErrorNote, PageHeader, PagePending, formatDateTime, StatusLabel, useErrorText } from "../ui.tsx"
import { useContextRequests } from "../modules/chain/chain-data.ts"
import { ProcessingSummaryLine, useAgentConnected } from "../modules/checklist/Checklist.tsx"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { TokenReveal } from "./KeyPanels.tsx"

const NO_ENTRIES: ProcessingSource["snapshot"] = { entries: [], more: {} }
const IGNORE = (): void => undefined

/**
 * Where "Next" leads, in both editions: the developer docs' own pages. Their quickstart covers hosted and self-hosted
 * side by side. The second link differs: on Cloud the authentication page (console sign-in, accounts and keys); locally
 * the self-hosting page, since a local engine has no sign-in or accounts. Not a page under the site's `/docs`: it sends
 * every `/docs` address to the docs home.
 */
function nextLinks(language: Language): { readonly guide: string; readonly second: { readonly href: string; readonly label: "quickstart.next.selfHost" | "quickstart.next.auth" }; readonly reference: string } {
  const second = edition.name === "local"
    ? { href: docsUrl(language, "/self-hosting"), label: "quickstart.next.selfHost" as const }
    : { href: docsUrl(language, "/authentication"), label: "quickstart.next.auth" as const }
  return { guide: docsUrl(language, "/quickstart"), second, reference: docsUrl(language, "/api") }
}

/** The keys this person can list (an Owner or Admin): to find an earlier Quickstart key. `undefined` until read. */
function useKeys(api: Api, enabled: boolean, tick: number): readonly ApiKey[] | undefined {
  const [keys, setKeys] = useState<readonly ApiKey[] | undefined>(enabled ? undefined : [])
  useEffect(() => {
    if (!enabled) return undefined
    let stopped = false
    api.listKeys().then((page) => { if (!stopped) setKeys(page.data) }, () => { if (!stopped) setKeys([]) })
    return () => { stopped = true }
  }, [api, enabled, tick])
  return keys
}

/** One numbered step: its name (the checklist's), a Done mark once its milestone or state says so, then the body. */
function Step({ step, done, children }: { readonly step: OnboardingStep; readonly done: boolean; readonly children: ReactNode }) {
  const { t } = useI18n()
  return (
    <li>
      <div className="step">
        <h2 className="quickstart-step-title">
          <span>{t(STEP_LABEL[step])}</span>
          {done && <StatusLabel tone="ok">{t("quickstart.stepDone")}</StatusLabel>}
        </h2>
        {children}
      </div>
    </li>
  )
}

/** A command inside a step: a short label, an optional line, the code. */
function Command({ label, body, code, shell }: { readonly label: string; readonly body?: string; readonly code: string; readonly shell: string }) {
  return (
    <div className="quickstart-command">
      <h3 className="mono-label">{label}</h3>
      {body !== undefined && <p>{body}</p>}
      <CodeBlock code={code} label={shell} />
    </div>
  )
}

/**
 * Quickstart: the four steps of the checklist with the commands that do them: Create an API key, Write a
 * file (set the key, write, read it back), Retrieve context (search), Connect an agent. The Space the commands use is
 * chosen above step 1. Each step shows Done once its milestone or what the account holds says so. The page has one
 * solid button, step 1's, until that step is done.
 */
export function Quickstart({ api, session }: { readonly api: Api; readonly session: Session }) {
  const { t, language } = useI18n()
  const next = nextLinks(language)
  const errorText = useErrorText()
  const manages = managesTeam(session)
  // A connect intent that names an AI tool (`?connect=<tool>`, where Home sends `/?start=<tool>`): the flow opens on it.
  const [intent] = useState(() => parseConnectClient(typeof location === "undefined" ? null : new URLSearchParams(location.search).get("connect")))
  // The same Space list as the sidebar and Home: a browser that read it draws at once.
  const shared = useSpaces(api)
  const spacesKnown = shared.spaces !== undefined || shared.error !== undefined
  const signIn = useMcpSignIn(api)
  const [issued, setIssued] = useState<IssuedKey | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [tick, setTick] = useState(0)
  const space = shared.current
  const keys = useKeys(api, manages, tick)
  const onboarding = useOnboarding(api, manages && edition.Onboarding !== undefined)
  const source = useMemo((): ProcessingSource => ({ space, snapshot: NO_ENTRIES, mergeEntries: IGNORE }), [space])
  const processing = useProcessing(api, source)
  const liveKeys = keys === undefined ? 0 : keys.filter((key) => key.revoked_at === undefined).length
  // The same rule as the checklist on Home: a milestone, or what the account visibly holds.
  const requests = useContextRequests(api, manages, tick)
  const agentConnected = useAgentConnected(api, manages && edition.hasRoute("/connections"), tick)
  const progress = progressOf({
    state: onboarding.state, liveKeys, files: total(processing.summary.counts),
    contextRequests: requests.state === "ready" ? requests.total.n : 0,
    agentConnected: agentConnected === true || (keys ?? []).some((key) => key.revoked_at === undefined && isAgentKeyName(key.name)),
  })
  const earlier = keys === undefined ? undefined : existingQuickstartKey(keys)

  // The steps, the processing note and the connect panel appear together, so nothing below moves when one arrives.
  const revealed = useRef(false)
  if (spacesKnown && signIn !== undefined && (space === undefined || processing.checked) && keys !== undefined
    && requests.state !== "loading" && agentConnected !== undefined) revealed.current = true
  const shown = revealed.current

  const create = async () => {
    setBusy(true)
    setError("")
    try {
      setIssued(await api.createKey(quickstartKey(session.principal_id)))
      setTick((n) => n + 1)
      onboarding.reload()
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy(false)
    }
  }

  const steps = space === undefined
    ? undefined
    : quickstartSteps({ apiUrl: api.baseUrl, spaceId: space.id, ...(issued?.token === undefined ? {} : { token: issued.token }) })
  const pending = processing.checked ? pendingNote(processing.summary, language) : undefined
  const files = total(processing.summary.counts)

  const shell = t("code.shell")
  // External docs: text, "↗" and the words a screen reader says instead of the arrow.
  const external = <><span aria-hidden="true"> ↗</span><span className="visually-hidden">{t("site.newTab")}</span></>
  return (
    <>
      <PageHeader route="/quickstart" />
      {!shown && <PagePending rows={4} />}
      <div className="stack" hidden={!shown}>
        {space !== undefined && shared.spaces !== undefined && (
          <div className="quickstart-space">
            <span className="mono-label">{t("quickstart.space")}</span>
            {shared.spaces.length > 1
              ? <SpacePicker spaces={shared.spaces} current={space} onChange={setCurrentSpace} align="start" />
              : <span>{space.name}</span>}
            {/* The id is in every command below; here only as a labelled copy button, never as primary text. */}
            <CopyButton value={space.id} label={t("quickstart.copySpaceId")} />
          </div>
        )}
        <ol className="steps">
          <Step step="key" done={progress.key || issued !== undefined}>
            <p>{t("quickstart.step1.body")}</p>
            {issued === undefined
              ? (
                <>
                  {earlier !== undefined && (
                    <p className="note small">{t("quickstart.existing", { date: formatDateTime(earlier.created_at, language) })}</p>
                  )}
                  <button
                    type="button" className={earlier === undefined && !progress.key ? "button button-primary" : "button button-quiet"}
                    disabled={busy || !manages} onClick={() => { void create() }}
                  >
                    {t(earlier === undefined ? "quickstart.create" : "quickstart.createAnother")}
                  </button>
                </>
              )
              : <TokenReveal issued={issued} awaitingApproval={isAwaitingApproval(session)} />}
            <ErrorNote>{error}</ErrorNote>
          </Step>
          {steps === undefined
            ? shared.spaces !== undefined && <li><div className="step"><p className="muted">{t("quickstart.noSpace")}</p></div></li>
            : (
              <>
                <Step step="write" done={progress.write}>
                  <Command label={t("quickstart.setKey")} body={t("quickstart.step2.body")} code={steps.setup} shell={shell} />
                  <Command label={t("quickstart.writeFile")} body={t("quickstart.step3.body")} code={steps.write} shell={shell} />
                  <Command label={t("quickstart.readBack")} body={t("quickstart.step4.body")} code={steps.read} shell={shell} />
                  {files > 0 && <p className="small"><ProcessingSummaryLine counts={processing.summary.counts} /></p>}
                  <NextLink href="/files">{t("onboard.link.write")}</NextLink>
                </Step>
                <Step step="context" done={progress.context}>
                  <p>{t("quickstart.step5.body")}</p>
                  {pending !== undefined && <p className="note small" role="status">{t("quickstart.pending")}</p>}
                  <CodeBlock code={steps.context} label={shell} />
                  {edition.hasRoute("/context") && <NextLink href="/context">{t("onboard.link.context")}</NextLink>}
                </Step>
              </>
            )}
          <Step step="agent" done={progress.agent}>
            {/* "Connect an agent": the client, then OAuth or a key for this agent alone, then the steps. */}
            <edition.AgentConnect api={api} session={session} allowKey={!edition.demo && (edition.name === "hosted" || manages)} heading={false} initialClient={intent} />
            {edition.hasRoute("/connections") && <NextLink href="/connections">{t("onboard.link.agent")}</NextLink>}
          </Step>
        </ol>
        <ErrorNote>{shared.spaces === undefined && shared.error !== undefined ? errorText(shared.error) : ""}</ErrorNote>
        <section className="stack" aria-labelledby="quickstart-next">
          <h2 id="quickstart-next" className="section-title">{t("quickstart.next")}</h2>
          <ul className="links">
            <li><a href={next.guide} target="_blank" rel="noopener noreferrer">{t("quickstart.next.guide")}{external}</a></li>
            <li><a href={next.second.href} target="_blank" rel="noopener noreferrer">{t(next.second.label)}{external}</a></li>
            <li><a href={next.reference} target="_blank" rel="noopener noreferrer">{t("quickstart.next.reference")}{external}</a></li>
          </ul>
        </section>
      </div>
    </>
  )
}
