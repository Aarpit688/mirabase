/**
 * How far processing got, as three squares and the state's name: parsing, searchable, ready. A failed file has three
 * red squares. The name is always text, so the state is never colour alone.
 */
export function StageMeter({ step, failed = false, label, note }: {
  /** Squares filled: 0 queued, 1 parsing, 2 searchable, 3 ready. */
  readonly step: 0 | 1 | 2 | 3
  readonly failed?: boolean
  /** The state's name (`Parsing`, `Ready`, `Failed`). */
  readonly label: string
  /** What follows the name (`1 min left`, the failure's reason). */
  readonly note?: string | undefined
}) {
  return (
    <span className="x-stage" data-state={failed ? "failed" : step === 3 ? "ready" : "busy"}>
      <span className="x-stage-cells" aria-hidden="true">
        {[1, 2, 3].map((cell) => <i key={cell} data-on={!failed && cell <= step ? "true" : undefined} />)}
      </span>
      <span className="x-stage-label">{label}</span>
      {note !== undefined && <span className="x-stage-note" title={note}> · {note}</span>}
    </span>
  )
}
