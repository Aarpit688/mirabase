import { useObserveText } from "./strings.ts"
import { Markdown } from "./Markdown.tsx"
import type { ExplainSummary } from "./types.ts"

/**
 * An answer with its citation links, and the sentence-by-sentence evidence when the server explains it. Lifted out of the
 * retrieval test bench so the Overview's question box draws answers the same way.
 */
export function AnswerView({ text, streaming, citations, sentences, onCite }: {
  readonly text: string
  /** The answer is still streaming in. */
  readonly streaming: boolean
  readonly citations: ReadonlySet<string>
  readonly sentences: ExplainSummary["sentences"]
  readonly onCite: (id: string) => void
}) {
  const { o } = useObserveText()
  return (
    <section className="panel stack pg-answer" aria-live="polite">
      <h2>{o("pg.answer")}</h2>
      <Markdown text={text} streaming={streaming} className="pg-answer-text" renderCite={(id, key) => (
        <a key={key} href={`#hit-${id}`} className={`pg-cite-link${citations.has(id) ? "" : " is-unknown"}`}
          onClick={(event) => { event.preventDefault(); onCite(id) }}>[{id}]</a>
      )} />
      {sentences !== undefined && sentences.length > 0 && (
        <div className="table-wrap">
          <table className="pg-sentences">
            <caption className="sr-only">{o("pg.sentences")}</caption>
            <thead><tr><th scope="col">{o("pg.sentences")}</th><th scope="col">{o("pg.evidence")}</th></tr></thead>
            <tbody>
              {sentences.map((sentence, index) => (
                <tr key={index}>
                  <td className="prose-cell">{sentence.text.replaceAll(/\s*\[c[1-9]\d*\]/gu, "")}</td>
                  <td className="nowrap">{sentence.citation_ids.map((id) => (
                    <a key={id} href={`#hit-${id}`} className="pg-cite-link" onClick={(event) => { event.preventDefault(); onCite(id) }}>{id}</a>
                  ))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
