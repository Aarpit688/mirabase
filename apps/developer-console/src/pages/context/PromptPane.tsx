/** Beside the items: the exact text an agent receives (`rendered.text`), and the answer once it is asked for. */
import { useEffect, useMemo, useRef, type ReactNode } from "react"

import { useI18n, useStrings } from "../../i18n.ts"
import { answerParts } from "../../observe/playground-model.ts"
import type { ResultHit } from "../../observe/types.ts"
import { notify } from "../../shell/notice-store.ts"
import { copyText } from "../../x/copy.ts"
import { reasonOfError } from "../../x/errors.ts"
import { onLinkClick, recordHref } from "../../x/open.ts"
import { fileName, shownPath } from "../../x/paths.ts"
import { tabIds, Tabs } from "../../x/Tabs.tsx"
import { num } from "./format.ts"
import { placesOf, type SentPack, type SentRow } from "./pack.ts"
import { causeOf, codeOf, RequestFailure } from "./request.ts"
import type { AnswerResult } from "./runs.ts"
import { CONTEXT_STRINGS } from "./strings.ts"

export type AnswerState =
  | { readonly state: "none" }
  | { readonly state: "running"; readonly text: string }
  | { readonly state: "done"; readonly result: AnswerResult }
  | { readonly state: "failed"; readonly error: unknown }

export type PaneTab = "prompt" | "answer"

export type PromptPaneProps = {
  readonly pack: SentPack
  readonly rows: readonly SentRow[]
  readonly spaceId: string | undefined
  readonly marked: string | undefined
  readonly onMark: (id: string) => void
  readonly tab: PaneTab
  readonly onTab: (tab: PaneTab) => void
  readonly answer: AnswerState
  /** Absent when the person (or the key) may not ask for answers. */
  readonly onAnswer?: (() => void) | undefined
  readonly onStopAnswer: () => void
  readonly budget: number
  /** Opens the details of the marked item. */
  readonly onOpen: (id: string) => void
  /** The details of an item, over the pane. */
  readonly detail?: ReactNode
}

const NAME = "ctx-pane"

function Prompt({ text, rows, marked }: { readonly text: string; readonly rows: readonly SentRow[]; readonly marked: string | undefined }) {
  const box = useRef<HTMLPreElement>(null)
  const place = useMemo(() => placesOf(text, rows.map((row) => row.id)), [text, rows]).get(marked ?? "")
  useEffect(() => {
    const scroller = box.current
    const mark = scroller?.querySelector<HTMLElement>("mark")
    // Only the text itself scrolls: where the page is one long column, marking a row does not move the page.
    if (scroller === null || mark === null || mark === undefined || scroller.scrollHeight <= scroller.clientHeight) return
    const top = mark.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    if (top < 0 || top + Math.min(mark.offsetHeight, 60) > scroller.clientHeight) scroller.scrollTop += top - 40
  }, [place])
  return (
    <pre ref={box} className="x-ctx-prompt" tabIndex={0} data-testid="prompt-text">
      {place === undefined ? text : <>{text.slice(0, place[0])}<mark>{text.slice(...place)}</mark>{text.slice(place[1])}</>}
    </pre>
  )
}

/** The row an answer's source is in the list: the answer numbers its own evidence, so its marks are not the list's. */
function rowOfCitation(citation: ResultHit | undefined, rows: readonly SentRow[]): SentRow | undefined {
  if (citation === undefined) return undefined
  const same = rows.filter((row) => row.entryId === citation.entry_id && (row.versionId === undefined || row.versionId === citation.version_id))
  const text = citation.text?.trim()
  return same.find((row) => text !== undefined && text !== "" && (row.item?.text.includes(text) === true || (row.item !== undefined && text.includes(row.item.text.trim())))) ?? same[0]
}

function AnswerText({ text, citations, rows, spaceId, onMark }: { readonly text: string; readonly citations: readonly ResultHit[]; readonly rows: readonly SentRow[]; readonly spaceId: string | undefined; readonly onMark: (id: string) => void }) {
  const s = useStrings(CONTEXT_STRINGS)
  const byId = new Map(citations.map((citation) => [citation.citation_id, citation]))
  return (
    <p className="x-ctx-answer-text">
      {answerParts(text).map((part, index) => {
        if (part.kind === "text") return <span key={index}>{part.text}</span>
        const citation = byId.get(part.id)
        const row = rowOfCitation(citation, rows)
        if (row !== undefined) return <button key={index} type="button" className="x-ctx-cite" aria-label={s("answer.cite", { id: row.id })} onClick={() => { onMark(row.id) }}>[{row.id}]</button>
        // The answer may read a file the list does not have: its name stands for the number.
        if (citation === undefined) return <span key={index} className="x-muted">[{part.id}]</span>
        const place = citation.path ?? citation.title
        return <a key={index} className="x-ctx-cite" href={recordHref({ kind: citation.source === "memory" ? "memory" : "file", id: citation.entry_id }, citation.space_id ?? spaceId)} title={shownPath(place)} onClick={onLinkClick}>[{fileName(place)}]</a>
      })}
    </p>
  )
}

function Answer({ rows, spaceId, answer, onAnswer, onStopAnswer, budget, onMark }: Pick<PromptPaneProps, "rows" | "spaceId" | "answer" | "onAnswer" | "onStopAnswer" | "budget" | "onMark">) {
  const { t, language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  if (answer.state === "none") {
    if (onAnswer === undefined) return <p className="x-muted">{s("answer.denied")}</p>
    return <><button type="button" className="x-button" onClick={onAnswer}>{s("answer.get")}</button><p className="x-muted">{s("answer.note", { n: num(budget, language) })}</p></>
  }
  if (answer.state === "running") {
    return (
      <>
        <p className="x-muted" role="status">{s("answer.running")}… <button type="button" className="x-link" onClick={onStopAnswer}>{s("stop")}</button></p>
        {answer.text !== "" && <p className="x-ctx-answer-text">{answer.text.replace(/\s*\[c\d*\]?/gu, "")}</p>}
      </>
    )
  }
  if (answer.state === "failed") {
    if (codeOf(answer.error) === "answer_not_configured") return <p role="status">{s("answer.notConfigured")}</p>
    const id = answer.error instanceof RequestFailure ? answer.error.requestId : undefined
    return (
      <div role="alert">
        <p className="x-ctx-bad">{reasonOfError(causeOf(answer.error), t, language)}</p>
        {id !== undefined && <p className="x-muted x-mono">{s("failed.id", { id })}</p>}
        {onAnswer !== undefined && <button type="button" className="x-button" onClick={onAnswer}>{t("common.retry")}</button>}
      </div>
    )
  }
  const { result } = answer
  if (result.abstained) return <p>{s("answer.none")}</p>
  return (
    <>
      <AnswerText text={result.text} citations={result.citations} rows={rows} spaceId={spaceId} onMark={onMark} />
      <p className="x-muted">{s("ms", { n: num(result.ms, language) })}{result.requestId !== undefined && <> · <span className="x-mono">{result.requestId}</span></>}</p>
    </>
  )
}

export function PromptPane({ pack, rows, spaceId, marked, onMark, tab, onTab, answer, onAnswer, onStopAnswer, budget, onOpen, detail }: PromptPaneProps) {
  const { t, language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const text = pack.rendered?.text
  const ids = tabIds(NAME, tab)
  const copied = tab === "prompt" ? text : answer.state === "done" && !answer.result.abstained ? answer.result.text : undefined
  return (
    <aside className="x-ctx-pane" aria-label={s("pane")}>
      <div className="x-ctx-pane-head">
        <Tabs name={NAME} label={s("pane")} tab={tab} onTab={(id) => { onTab(id === "answer" ? "answer" : "prompt") }} tabs={[{ id: "prompt", label: s("prompt") }, { id: "answer", label: s("answer") }]} />
        <span className="x-spacer" />
        {tab === "prompt" && marked !== undefined && rows.some((row) => row.id === marked) && <button type="button" className="x-link" onClick={() => { onOpen(marked) }}>{s("details")}</button>}
        {copied !== undefined && <button type="button" className="x-link x-ctx-copy" onClick={() => { void copyText(copied, "text", { notify, language }) }}><i className="x-icon" data-icon="copy" data-size="12" aria-hidden="true" />{t("common.copy")}</button>}
      </div>
      <div className="x-ctx-pane-body" role="tabpanel" id={ids.panel} aria-labelledby={ids.tab}>
        {tab === "prompt"
          ? text === undefined ? <p className="x-ctx-answer x-muted">{s("prompt.none")}</p> : <Prompt text={text} rows={rows} marked={marked} />
          : <div className="x-ctx-answer"><Answer rows={rows} spaceId={spaceId} answer={answer} onAnswer={onAnswer} onStopAnswer={onStopAnswer} budget={budget} onMark={onMark} /></div>}
      </div>
      {detail}
    </aside>
  )
}
