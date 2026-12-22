import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react"

import type { Api } from "../../api.ts"
import { useI18n } from "../../i18n.ts"
import { AnswerView } from "../../observe/AnswerView.tsx"
import type { ResultHit } from "../../observe/types.ts"
import { ErrorNote, useErrorText } from "../../ui.tsx"
import { AppLink } from "../kit/AppLink.tsx"
import { ModuleFrame } from "../kit/ModuleFrame.tsx"
import { askSettling, askSpace, sourceCount, sourceHref, type AskOutcome } from "./ask-model.ts"

const SUGGESTIONS = ["ask.suggest.1", "ask.suggest.2", "ask.suggest.3"] as const

function SourceChips({ hits }: { readonly hits: readonly ResultHit[] }) {
  const { t } = useI18n()
  const unique = [...new Map(hits.map((hit) => [hit.entry_id, hit])).values()]
  return (
    <ul className="ask-sources" aria-label={t("ask.source")}>
      {unique.map((hit) => (
        <li key={hit.entry_id}>
          <AppLink href={sourceHref(hit)} className="chip ask-source" title={hit.path ?? hit.title}>{hit.path ?? hit.title}</AppLink>
        </li>
      ))}
    </ul>
  )
}

export type AskFormProps = {
  readonly api: Api
  readonly spaceId: string
  /** An answer with its sources (or, where no model can answer, passages) came back. */
  readonly onAsked?: (() => void) | undefined
  /** The question in the box to begin with; another one replaces it. */
  readonly initial?: string | undefined
  /** Questions offered as buttons. Default: three that suit any Space. */
  readonly suggestions?: readonly string[]
  /** Content was saved a moment ago: "nothing found" is asked again for a while (`askSettling`). */
  readonly settling?: boolean
  /** False while there is nothing to ask about yet: the form is there, its button disabled, `note` says why. */
  readonly ready?: boolean
  readonly note?: ReactNode
  /** Below an answer: what comes next. */
  readonly next?: ReactNode
  /** The block around the form has its one solid button elsewhere right now. */
  readonly quiet?: boolean
}

/**
 * One question, answered from what the Space holds, with the sources. It asks as the console session does
 * (`/v2/retrieval/answer`); where the deployment has no answer model it shows the most relevant passages instead.
 */
export function AskForm({ api, spaceId, onAsked, initial = "", suggestions, settling = false, ready = true, note, next, quiet = false }: AskFormProps) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const id = useId()
  const [question, setQuestion] = useState(initial)
  const [asked, setAsked] = useState("")
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [outcome, setOutcome] = useState<AskOutcome | undefined>(undefined)
  const [error, setError] = useState("")
  const controller = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => { controller.current?.abort() }, [])
  // Another Space is another question.
  useEffect(() => { setOutcome(undefined); setError(""); setAsked("") }, [spaceId])
  useEffect(() => { setQuestion(initial) }, [initial])

  const run = async (text: string) => {
    const trimmed = text.trim()
    if (trimmed === "" || busy || !ready) return
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    setBusy(true)
    setWaiting(false)
    setError("")
    setOutcome(undefined)
    setAsked(trimmed)
    try {
      const ask = () => askSpace(api, { spaceId, question: trimmed, signal: current.signal })
      const result = settling ? await askSettling(ask, { onWait: () => { setWaiting(true) }, stopped: () => current.signal.aborted }) : await ask()
      if (current.signal.aborted) return
      setOutcome(result)
      // Only an answer with its sources, or (where no model can answer) the passages that were found, is a first ask.
      if (result.kind === "answer" || (result.kind === "passages" && result.hits.length > 0)) onAsked?.()
    } catch (caught) {
      if (!current.signal.aborted) setError(errorText(caught))
    } finally {
      if (controller.current === current) {
        setBusy(false)
        setWaiting(false)
      }
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void run(question)
  }
  const offered = suggestions ?? SUGGESTIONS.map((key) => t(key))
  const answered = outcome?.kind === "answer" || (outcome?.kind === "passages" && outcome.hits.length > 0)
  return (
    <>
      <form className="ask-form" onSubmit={submit}>
        <label className="visually-hidden" htmlFor={`${id}-q`}>{t("ask.label")}</label>
        <input
          id={`${id}-q`} className="ask-input" value={question} maxLength={2000} placeholder={t("ask.placeholder")}
          onChange={(event) => { setQuestion(event.target.value) }}
        />
        <button type="submit" className={quiet ? "button button-quiet" : "button button-primary"} disabled={busy || !ready || question.trim() === ""} aria-busy={busy}>{busy ? t("ask.asking") : t("ask.submit")}</button>
      </form>
      {offered.length > 0 && (
        <div className="ask-suggest">
          {offered.map((text) => (
            <button key={text} type="button" className="button button-small button-quiet" disabled={busy || !ready} onClick={() => { setQuestion(text); void run(text) }}>{text}</button>
          ))}
        </div>
      )}
      {note !== undefined && note !== null && note !== false && <div className="ask-note muted small">{note}</div>}
      <div className="ask-result" aria-live="polite">
        {waiting && <p className="muted small" role="status">{t("ask.settling")}</p>}
        <ErrorNote>{error === "" ? "" : t("ask.failed", { reason: error })}</ErrorNote>
        {outcome?.kind === "answer" && (
          <>
            <AnswerView
              text={outcome.text} streaming={false} citations={new Set(outcome.citations.map((citation) => citation.citation_id))} sentences={undefined}
              onCite={() => { document.getElementById(`${id}-src`)?.focus() }}
            />
            <div id={`${id}-src`} tabIndex={-1}><SourceChips hits={outcome.citations} /></div>
            <p className="muted small">{t("ask.basedOn", { n: sourceCount(outcome.citations) })}</p>
          </>
        )}
        {outcome?.kind === "abstained" && <p className="note small" role="status">{t(outcome.reason === "deadline_exceeded" ? "ask.timeout" : "ask.abstain")}</p>}
        {outcome?.kind === "passages" && (
          <>
            <p className="muted small">{t("ask.searchOnly")}</p>
            {outcome.hits.length === 0 && <p className="note small" role="status">{t("ask.noHits")}</p>}
            {outcome.hits.map((hit) => (
              <blockquote key={`${hit.citation_id}`} className="ask-passage">
                {hit.text}
                <footer><SourceChips hits={[hit]} /></footer>
              </blockquote>
            ))}
          </>
        )}
        {asked !== "" && outcome !== undefined && (answered && next !== undefined ? next : <p className="muted small">{t("ask.inTool")}</p>)}
      </div>
    </>
  )
}

/** Ask your Space: a block of the Overview once there is content (step 3 of the guide). */
export function AskBox({ api, spaceId, onAsked }: Pick<AskFormProps, "api" | "spaceId" | "onAsked">) {
  const { t } = useI18n()
  return (
    <ModuleFrame id="ask" title={t("ask.title")} className="ask">
      <AskForm api={api} spaceId={spaceId} onAsked={onAsked} />
    </ModuleFrame>
  )
}
