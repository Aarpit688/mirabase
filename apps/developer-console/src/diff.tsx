/** A unified diff as the console draws it: added and removed lines marked, or the reason there is nothing to draw. */
export type DiffContent = { readonly identical: boolean; readonly unified_diff?: string; readonly diff_omitted?: string }

export type DiffMessages = {
  readonly identical: string
  readonly omitted: (reason: string) => string
  readonly label: string
}

export function UnifiedDiff({ diff, messages }: { readonly diff: DiffContent; readonly messages: DiffMessages }) {
  return (
    <>
      {diff.identical && <p className="muted">{messages.identical}</p>}
      {diff.diff_omitted !== undefined && <p className="muted">{messages.omitted(diff.diff_omitted)}</p>}
      {diff.unified_diff !== undefined && diff.unified_diff !== "" && (
        <pre className="review-diff" tabIndex={0} aria-label={messages.label}>
          {diff.unified_diff.split("\n").map((line, index) => (
            <span key={index} data-line={line.startsWith("+") && !line.startsWith("+++") ? "added" : line.startsWith("-") && !line.startsWith("---") ? "removed" : line.startsWith("@@") ? "hunk" : undefined}>{line}{"\n"}</span>
          ))}
        </pre>
      )}
    </>
  )
}
