/**
 * Home's first row: one question to the Space in view. Enter (or `Ask`) runs `POST /v2/retrieval/answer` as the
 * session and shows the answer under the field: the text, the files it rests on, and `Open in Context`, where the same
 * question shows what an agent would receive. Where the deployment has no answer model the closest passages stand in.
 *
 * The question is in the address (`q=`); `run=1` runs it once (the palette's `Ask <Space>: "…"`), then leaves.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react"

import { ApiError, type Api } from "../../api.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import { runRetrieval } from "../../observe/playground-api.ts"
import type { ResultHit } from "../../observe/types.ts"
import { keptRead, keptWrite } from "../../kept.ts"
import { useErrorText } from "../../ui.tsx"
import { isComposing } from "../../x/composing.ts"
import { onLinkClick, recordHref, spaceHref, useAddress } from "../../x/open.ts"
import { shownPath } from "../../x/paths.ts"
import { HOME_STRINGS } from "./strings.ts"

export type AskOutcome =
  | { readonly kind: "answer"; readonly text: string; readonly citations: readonly ResultHit[] }
  | { readonly kind: "abstained" }
  | { readonly kind: "passages"; readonly hits: readonly ResultHit[] }

type Transport = Pick<Api, "baseUrl" | "fetch">
type Answered = { readonly question: string; readonly result: AskOutcome }

function keptAnswer(spaceId: string, question: string): Answered | undefined {
  const kept = keptRead<Answered>(`home-answer:${spaceId}`)
  return kept !== undefined && kept.question === question.trim() && question.trim() !== "" ? kept : undefined
}

/** One question to one Space. An answer, an abstention, or (503 `answer_not_configured`) the three closest passages. */
export async function askSpace(api: Transport, spaceId: string, question: string, signal: AbortSignal): Promise<AskOutcome> {
  const options = { fetchImpl: api.fetch, signal }
  try {
    const { body } = await runRetrieval(api.baseUrl, "/v2/retrieval/answer", { question, space_ids: [spaceId] }, options)
    const text = typeof body["answer"] === "string" ? body["answer"] : ""
    if (body["status"] === "abstained" || text.trim() === "") return { kind: "abstained" }
    return { kind: "answer", text, citations: Array.isArray(body["citations"]) ? body["citations"] as readonly ResultHit[] : [] }
  } catch (caught) {
    if (!(caught instanceof ApiError) || caught.code !== "answer_not_configured") throw caught
  }
  const { body } = await runRetrieval(api.baseUrl, "/v2/retrieval/search", { query: question, space_ids: [spaceId] }, options)
  return { kind: "passages", hits: Array.isArray(body["data"]) ? (body["data"] as readonly ResultHit[]).slice(0, 3) : [] }
}

/** The sources of an answer, each file or memory once, in the order the answer cites them. */
export function sourcesOf(hits: readonly ResultHit[]): readonly ResultHit[] {
  const seen = new Set<string>()
  return hits.filter((hit) => {
    if (seen.has(hit.entry_id)) return false
    seen.add(hit.entry_id)
    return true
  })
}

/** The same question on the Context page. */
export function contextHref(spaceId: string, question: string): string {
  return `${spaceHref("/context", spaceId)}&q=${encodeURIComponent(question)}`
}

function Source({ hit, spaceId }: { readonly hit: ResultHit; readonly spaceId: string }) {
  const kind = hit.source === "memory" ? "memory" : "file"
  const name = hit.path ?? hit.title
  return (
    <a className="x-stamp" href={recordHref({ kind, id: hit.entry_id }, spaceId)} title={name} onClick={onLinkClick}>
      <i className="x-icon" data-icon={kind} data-size="10" aria-hidden="true" />{shownPath(name)}
    </a>
  )
}

export function Ask({ api, spaceId, spaceName, waiting, pending = false, step = false, inputRef, onAsked }: {
  readonly api: Api
  readonly spaceId: string
  /** The Space's name for `Ask <Space>`; a setup step, which is not given it, says `Ask a question`. */
  readonly spaceName?: string | undefined
  /** Why a question cannot be asked yet, as the visible text of the field (`Available when the first file is ready`). */
  readonly waiting?: string | undefined
  /** Home is still being read: the field has its place from the first frame and takes a question a moment later. */
  readonly pending?: boolean
  /** Inside a setup step: a quieter field, and `Ask` outlined (the step's upload is the solid button). */
  readonly step?: boolean
  readonly inputRef?: RefObject<HTMLInputElement | null>
  /** An answer with a source (or passages) came back: the setup step is done. */
  readonly onAsked?: () => void
}) {
  const { t } = useI18n()
  const s = useStrings(HOME_STRINGS)
  const errorText = useErrorText()
  const { params, set } = useAddress()
  const id = useId()
  const asked = params.get("q") ?? ""
  const [question, setQuestion] = useState(asked)
  const [busy, setBusy] = useState(false)
  // The last answer of this Space is kept for the tab: Back from `Open in Context` shows it without asking again, and
  // it stays when the setup steps give way to Home's own field.
  const [outcome, setOutcome] = useState<Answered | undefined>(() => keptAnswer(spaceId, asked))
  const [error, setError] = useState<string | undefined>(undefined)
  const controller = useRef<AbortController | undefined>(undefined)
  const done = useRef(onAsked)
  done.current = onAsked
  useEffect(() => () => { controller.current?.abort() }, [])
  // Another Space is another question; an address that names one (Back, the palette) fills the field.
  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return }
    controller.current?.abort()
    setBusy(false)
    setOutcome(keptAnswer(spaceId, asked))
    setError(undefined)
  // Another Space only: the question of the address changes with every answer.
  }, [spaceId])
  useEffect(() => { setQuestion(asked) }, [asked, spaceId])

  const disabled = waiting !== undefined || pending
  const run = useCallback(async (text: string) => {
    const trimmed = text.trim()
    if (trimmed === "") return
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    setBusy(true)
    setError(undefined)
    try {
      const result = await askSpace(api, spaceId, trimmed, current.signal)
      if (current.signal.aborted) return
      setOutcome({ question: trimmed, result })
      keptWrite(`home-answer:${spaceId}`, { question: trimmed, result })
      if (result.kind === "answer" || (result.kind === "passages" && result.hits.length > 0)) done.current?.()
    } catch (caught) {
      if (current.signal.aborted) return
      setOutcome(undefined)
      setError(caught instanceof ApiError && caught.status === 504 ? s("home.ask.timeout") : errorText(caught))
    } finally {
      if (controller.current === current) setBusy(false)
    }
  }, [api, spaceId, errorText, s])

  // `run=1`: asked once, then the parameter leaves so that Back and a reload do not ask again.
  const autorun = params.get("run") === "1"
  useEffect(() => {
    if (!autorun || pending) return
    set({ run: undefined }, { replace: true })
    if (!disabled && asked.trim() !== "") void run(asked)
  }, [autorun, pending, asked, disabled, run, set])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = question.trim()
    if (disabled || busy || trimmed === "") return
    set({ q: trimmed }, { replace: true })
    void run(trimmed)
  }
  const label = spaceName === undefined ? s("home.setup.ask") : s("home.ask", { space: spaceName })
  const result = outcome?.result
  const sources = result?.kind === "answer" ? sourcesOf(result.citations) : []
  return (
    <div className="x-home-askbox" data-step={step ? "true" : undefined}>
      <form className="x-home-ask" role="search" onSubmit={submit} data-disabled={disabled ? "true" : undefined}>
        <i className="x-icon" data-icon="request" aria-hidden="true" />
        <label className="visually-hidden" htmlFor={`${id}-q`}>{label}</label>
        <input
          ref={inputRef} id={`${id}-q`} type="text" enterKeyHint="search" autoComplete="off" maxLength={2000}
          value={waiting !== undefined ? "" : question} placeholder={waiting ?? label} disabled={disabled}
          aria-describedby={waiting !== undefined ? `${id}-w` : outcome !== undefined || error !== undefined ? `${id}-a` : undefined}
          onChange={(event) => { setQuestion(event.target.value) }}
          // The Enter that takes a candidate of an input method is not the question's.
          onKeyDown={(event) => { if (event.key === "Enter" && isComposing(event)) event.preventDefault() }}
        />
        {/* The reason is the field's placeholder for the eye; a disabled field's placeholder is not always read out. */}
        {waiting !== undefined && <span id={`${id}-w`} className="visually-hidden">{waiting}</span>}
        <button type="submit" className="x-button" data-primary={step ? undefined : "true"} data-size={step ? "small" : undefined} disabled={disabled || busy} aria-busy={busy}>{s("home.ask.submit")}</button>
      </form>
      <div id={`${id}-a`} className="x-home-answer" role="region" aria-live="polite" aria-label={s("home.ask.answer")} aria-busy={busy} hidden={!busy && outcome === undefined && error === undefined}>
        {busy && outcome === undefined && error === undefined && <span className="skeleton x-home-answer-wait" aria-label={t("common.loading")} />}
        {error !== undefined && (
          <p className="x-home-answer-note" data-tone="bad">
            <span>{s("home.ask.failed")} {error}</span>
            <button type="button" className="x-button" data-size="small" onClick={() => { void run(asked === "" ? question : asked) }}>{t("common.retry")}</button>
          </p>
        )}
        {outcome !== undefined && result !== undefined && (
          <>
            {/* The sources stand below as links: the answer's own markers (`[c8]`) would say it a second time, unreadably. */}
            {result.kind === "answer" && <p className="x-home-answer-text">{result.text.replaceAll(/\s*\[c[1-9]\d*\]/gu, "")}</p>}
            {result.kind === "abstained" && <p className="x-home-answer-note">{s("home.ask.abstain")}</p>}
            {result.kind === "passages" && (
              <>
                <p className="x-home-answer-note">{s(result.hits.length === 0 ? "home.ask.noHits" : "home.ask.passages")}</p>
                {result.hits.length > 0 && (
                  <ul className="x-home-passages">
                    {result.hits.map((hit) => (
                      <li key={hit.citation_id}><Source hit={hit} spaceId={spaceId} />{hit.text !== undefined && <span>{hit.text}</span>}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <div className="x-home-answer-foot">
              {sources.length > 0 && (
                <span className="x-home-sources" role="group" aria-label={s("home.ask.sources")}>
                  {sources.map((hit) => <Source key={hit.entry_id} hit={hit} spaceId={spaceId} />)}
                </span>
              )}
              <a className="x-link" href={contextHref(spaceId, outcome.question)} onClick={onLinkClick}>{s("home.ask.openContext")}</a>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
