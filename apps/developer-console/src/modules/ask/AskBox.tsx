import { useEffect, useId, useRef, useState, type FormEvent } from "react"

import type { Api } from "../../api.ts"
import { useI18n } from "../../i18n.ts"
import { AnswerView } from "../../observe/AnswerView.tsx"
import type { ResultHit } from "../../observe/types.ts"
import { recordHref } from "../../overview-model.ts"
import { ErrorNote, useErrorText } from "../../ui.tsx"
import { AppLink } from "../kit/AppLink.tsx"
import { ModuleFrame } from "../kit/ModuleFrame.tsx"
import { askSpace, sourceCount, type AskOutcome } from "./ask-model.ts"

const SUGGESTIONS = ["ask.suggest.1", "ask.suggest.2", "ask.suggest.3"] as const

function SourceChips({ hits }: { readonly hits: readonly ResultHit[] }) {
  const { t } = useI18n()
  const unique = [...new Map(hits.map((hit) => [hit.entry_id, hit])).values()]
  return (
    <ul className="ask-sources" aria-label={t("ask.source")}>
      {unique.map((hit) => (
        <li key={hit.entry_id}>
          <AppLink href={recordHref({ kind: "file", id: hit.entry_id })} className="chip ask-source">{hit.path ?? hit.title}</AppLink>
        </li>
      ))}
    </ul>
  )
}

/**
 * Ask your Space: one question, answered from what it holds, with the sources (step 3 of the guide, and a block of the
 * Overview once there is content). It asks as the console session does (`/v2/retrieval/answer`); where the deployment has
 * no answer model it shows the most relevant passages instead.
 */
export function AskBox({ api, spaceId, onAsked }: { readonly api: Api; readonly spaceId: string; readonly onAsked?: (() => void) | undefined }) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const id = useId()
  const [question, setQuestion] = useState("")
  const [asked, setAsked] = useState("")
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<AskOutcome | undefined>(undefined)
  const [error, setError] = useState("")
  const controller = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => { controller.current?.abort() }, [])
  // Another Space is another question.
  useEffect(() => { setOutcome(undefined); setError(""); setAsked("") }, [spaceId])

  const run = async (text: string) => {
    const trimmed = text.trim()
    if (trimmed === "" || busy) return
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    setBusy(true)
    setError("")
    setOutcome(undefined)
    setAsked(trimmed)
    try {
      const result = await askSpace(api, { spaceId, question: trimmed, signal: current.signal })
      if (current.signal.aborted) return
      setOutcome(result)
      // Only an answer with its sources, or (where no model can answer) the passages that were found, is a first ask.
      if (result.kind !== "abstained") onAsked?.()
    } catch (caught) {
      if (!current.signal.aborted) setError(errorText(caught))
    } finally {
      if (controller.current === current) setBusy(false)
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void run(question)
  }
  return (
    <ModuleFrame id="ask" title={t("ask.title")} className="ask">
      <form className="ask-form" onSubmit={submit}>
        <label className="visually-hidden" htmlFor={`${id}-q`}>{t("ask.label")}</label>
        <input
          id={`${id}-q`} className="ask-input" value={question} maxLength={2000} placeholder={t("ask.placeholder")}
          onChange={(event) => { setQuestion(event.target.value) }}
        />
        <button type="submit" className="button button-primary" disabled={busy || question.trim() === ""} aria-busy={busy}>{busy ? t("ask.asking") : t("ask.submit")}</button>
      </form>
      <div className="ask-suggest">
        {SUGGESTIONS.map((key) => (
          <button key={key} type="button" className="button button-small button-quiet" disabled={busy} onClick={() => { setQuestion(t(key)); void run(t(key)) }}>{t(key)}</button>
        ))}
      </div>
      <div className="ask-result" aria-live="polite">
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
        {asked !== "" && outcome !== undefined && <p className="muted small">{t("ask.inTool")}</p>}
      </div>
    </ModuleFrame>
  )
}
