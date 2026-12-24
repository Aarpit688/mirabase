/**
 * The memories of the Memory page as rows of the shared `List`, in two forms: `rail`, the 300 px column beside the
 * graph and the list of a phone (two lines: the text; the kind and the file it came from), and `table`, the
 * full-width list with its columns and ticks. A row whose decision was made on this page stays, struck through, with
 * `Undo` while the call is still held; a corrected one shows its new text.
 */
import type { ReactNode } from "react"

import { kindLabel } from "../../board.tsx"
import { useI18n, useStrings } from "../../i18n.ts"
import { lifeStateOf } from "../../layers/memory-life.ts"
import { undoHeld, type Settled } from "../../shell/held.ts"
import { sourceIds, type Memory } from "../../space-data.ts"
import { ageText, formatDateTime, formatTimestamp } from "../../time.ts"
import { List, type Column } from "../../x/List.tsx"
import { fileName } from "../../x/paths.ts"
import { SourceStamp } from "../../x/SourceStamp.tsx"
import type { BoardState } from "../../x/types.ts"
import { LifeMark } from "./MemoryInspector.tsx"
import { firstSource } from "./rows.ts"
import { MEMORY_STRINGS } from "./strings.ts"

export type MemoryListProps = {
  readonly variant: "rail" | "table"
  readonly rows: readonly Memory[]
  /** The loaded files by id, for the path a memory came from. */
  readonly paths: ReadonlyMap<string, string>
  readonly hrefOf: (memory: Memory) => string
  readonly openId: string | undefined
  readonly state: BoardState
  /** The decisions made here that the lists do not say yet: held, or sent and not read again. */
  readonly settled: ReadonlyMap<string, Settled>
  readonly focusId: string | undefined
  readonly onFocusRow: (memory: Memory | undefined) => void
  /** The ticked rows; without `onSelect` the list has no ticks. */
  readonly selected?: ReadonlySet<string> | undefined
  readonly onSelect?: ((ids: ReadonlySet<string>) => void) | undefined
}

export function MemoryList(p: MemoryListProps) {
  const s = useStrings(MEMORY_STRINGS)
  const { t, language } = useI18n()
  /** A decision made here and not failed: the row says it instead of its state. */
  const decided = (memory: Memory): Settled | undefined => {
    const found = p.settled.get(memory.id)
    return found === undefined || found.state === "failed" ? undefined : found
  }
  const decision = (memory: Memory): ReactNode => {
    const found = decided(memory)
    if (found === undefined) return null
    return (
      <span className="x-mem-settled">
        <span>{found.verb === "confirm" ? t("x.status.confirmed") : found.verb === "reject" ? t("status.rejected") : s("settled.corrected")}</span>
        {found.state === "held" && <button type="button" className="x-link" tabIndex={-1} onClick={(event) => {
          // The button leaves with the decision: the keyboard stays on its row, not on the page.
          const row = event.currentTarget.closest<HTMLElement>("tr")
          undoHeld(memory.id)
          row?.focus()
        }}>{t("x.undo")}</button>}
      </span>
    )
  }
  /** Where a memory came from, in a few words: the file's path, else the origin, else how many sources it cites. */
  const origin = (memory: Memory, link: boolean): ReactNode => {
    const file = firstSource(memory, p.paths)
    if (file !== undefined) return link ? <SourceStamp path={file.path} fileId={file.id} spaceId={memory.space_id} /> : <span className="x-mem-path">{fileName(file.path)}</span>
    if (memory.origin === "conversation") return s("origin.conversation")
    if (memory.origin === "direct") return s("origin.direct")
    const cited = sourceIds(memory).length
    return cited === 0 ? (link ? "–" : null) : s("source.count", { n: cited })
  }
  const state = (memory: Memory): ReactNode => <LifeMark state={lifeStateOf(memory)} />
  const shared = {
    rows: p.rows, idOf: (memory: Memory) => memory.id, nameOf: (memory: Memory) => decided(memory)?.newText ?? memory.text, hrefOf: p.hrefOf, openId: p.openId,
    state: p.state, label: s("list"), nameHead: s("col.memory"), focusId: p.focusId, onFocusRow: p.onFocusRow,
    markOf: (memory: Memory) => {
      const found = decided(memory)
      return found === undefined || found.newText !== undefined ? undefined : "settled"
    },
  }
  if (p.variant === "rail") {
    return (
      <div className="x-mem-rail">
        <List<Memory>
          {...shared} columns={[]} lines="two"
          afterName={(memory) => {
            const life = lifeStateOf(memory)
            const from = origin(memory, false)
            // The square says the state (ink: in effect); the words are the kind and where it came from. The time
            // is in the inspector.
            return (
              <>
                <span className="x-mem-mark" data-state={life}>{life === "in_effect" ? <i aria-hidden="true" /> : <LifeMark state={life} quiet />}</span>
                <span className="x-mem-meta">
                  <span>{kindLabel(memory.kind, language)}</span>
                  {decided(memory) !== undefined ? decision(memory) : from !== null && <span className="x-mem-meta-from">{from}</span>}
                </span>
              </>
            )
          }}
        />
      </div>
    )
  }
  const columns: readonly Column<Memory>[] = [
    { id: "kind", head: s("kind"), width: "112px", hideBelow: 560, cell: (memory) => kindLabel(memory.kind, language) },
    { id: "state", head: s("col.state"), width: "minmax(104px, auto)", cell: (memory) => decision(memory) ?? state(memory) },
    { id: "source", head: s("source"), width: "minmax(140px, 1fr)", hideBelow: 900, cell: (memory) => origin(memory, true) },
    {
      id: "served", head: s("col.served"), width: "128px", hideBelow: 900,
      cell: (memory) => (memory.last_served_at === undefined ? "–" : <time dateTime={memory.last_served_at} title={formatTimestamp(memory.last_served_at, language)}>{formatDateTime(memory.last_served_at, language)}</time>),
    },
    {
      id: "changed", head: s("col.changed"), width: "128px", hideBelow: 700,
      cell: (memory) => <time dateTime={memory.updated_at} title={formatTimestamp(memory.updated_at, language)}>{ageText(memory.updated_at, language)}</time>,
    },
  ]
  return (
    <div className="x-mem-table">
      <List<Memory> {...shared} columns={columns} selected={p.selected} onSelect={p.onSelect} />
    </div>
  )
}
