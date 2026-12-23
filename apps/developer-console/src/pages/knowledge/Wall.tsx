/**
 * The wall of the Knowledge page: groups of cards, each group a grid. Reading order is DOM order; the wall is one tab
 * stop and the arrow keys move by index and column count (`moveCard`). A group asks for its first page when it comes
 * on screen; further pages are asked for by the foot's `Load more`, never by scrolling.
 */
import { useEffect, useRef, useState, type ReactNode } from "react"

import { localeOf, useI18n, useStrings } from "../../i18n.ts"
import type { TableItem } from "../../knowledge-api.ts"
import type { Settled } from "../../shell/held.ts"
import { useKeys } from "../../shell/keys.ts"
import { tallyText, type Tally } from "../../tally.ts"
import { Skeleton, useErrorText } from "../../ui.tsx"
import { followLink, onLinkClick } from "../../x/open.ts"
import { InRow } from "../../x/row-context.ts"
import { SourceStamp } from "../../x/SourceStamp.tsx"
import { FactState } from "./FactState.tsx"
import { kindText, Sentence } from "./Sentence.tsx"
import { KNOWLEDGE_STRINGS } from "./strings.ts"
import type { GroupData } from "./wall-data.ts"
import { cardState, decisionOf, moveCard, quoteShown, sourcesShown, tableName, type Card, type FactCard } from "./wall-model.ts"

/** A group as the wall draws it. */
export type ShownGroup = {
  readonly id: string
  /** The head's name; a single list has none and draws no head. */
  readonly title?: string | undefined
  /** A file's group is headed by its path, in mono, a link to the file. */
  readonly file?: { readonly id: string; readonly path: string } | undefined
  readonly count?: Tally | undefined
  readonly cards: readonly Card[]
  readonly data: GroupData
  /** The cards' own source is the head's file: a card does not repeat it. */
  readonly hideSource?: boolean | undefined
}

const COLUMN_NAMES_SHOWN = 6

function FactCardBody({ card, href, settled, hideSource }: { readonly card: FactCard; readonly href: string; readonly settled: Settled | undefined; readonly hideSource: boolean }) {
  const { language } = useI18n()
  const s = useStrings(KNOWLEDGE_STRINGS)
  const quote = quoteShown(card.text, card.quote)
  const sources = hideSource ? undefined : sourcesShown(card)
  return (
    <>
      <div className="x-kn-card-top"><span className="x-kn-tag">{kindText(card.kind, language)}</span></div>
      <a className="x-kn-card-link" href={href} tabIndex={-1} onClick={onLinkClick}><Sentence text={card.text} /></a>
      {quote !== undefined && <blockquote className="x-kn-card-quote">{quote}</blockquote>}
      {(sources !== undefined || cardState(card) !== undefined) && (
        <div className="x-kn-card-by">
          {sources !== undefined && (
            <span className="x-kn-card-paths">
              {sources.files.map((file, index) => (
                <span key={file.entry_id}>{index > 0 && " · "}<SourceStamp path={file.path} fileId={file.entry_id} /></span>
              ))}
              {sources.more > 0 && <span> · {s("kn.more", { n: sources.more })}</span>}
            </span>
          )}
          <FactState fact={card} settled={settled} />
        </div>
      )}
    </>
  )
}

function TableCardBody({ card, href }: { readonly card: TableItem; readonly href: string }) {
  const { t, language } = useI18n()
  const s = useStrings(KNOWLEDGE_STRINGS)
  const locale = localeOf(language)
  const shown = card.column_names.slice(0, COLUMN_NAMES_SHOWN)
  const more = card.column_names.length - shown.length
  return (
    <>
      <div className="x-kn-card-top">
        <span className="x-kn-tag">{t("x.kind.table")}</span>
        <span className="x-kn-card-shape">{s("kn.shape", { rows: card.rows.toLocaleString(locale), columns: card.columns.toLocaleString(locale) })}</span>
      </div>
      <a className="x-kn-card-link x-kn-card-name" href={href} tabIndex={-1} onClick={onLinkClick}>{tableName(card)}</a>
      {card.header_detected && shown.length > 0 && (
        <ul className="x-kn-card-columns" aria-label={s("kn.columns")}>
          {shown.map((name, index) => <li key={`${name}-${String(index)}`}>{name}</li>)}
          {more > 0 && <li className="x-kn-card-more">{s("kn.more", { n: more })}</li>}
        </ul>
      )}
      {card.path !== undefined && <div className="x-kn-card-by"><span className="x-kn-card-paths"><SourceStamp path={card.path} fileId={card.entry_id} /></span></div>}
    </>
  )
}

/** The cards a group holds while its first page is read: three boxes of a card's height. */
function PendingCards() {
  return (
    <div className="x-kn-grid" aria-hidden="true">
      {[62, 80, 48].map((width) => (
        <div key={width} className="x-kn-card x-kn-card-pending"><Skeleton height={10} width={36} /><Skeleton height={12} width={`${String(width)}%`} /><Skeleton height={10} width="40%" /></div>
      ))}
    </div>
  )
}

export function Wall({ groups, hrefOf, openId, settled, label, see, retry, onFocusCard, empty }: {
  readonly groups: readonly ShownGroup[]
  readonly hrefOf: (card: Card) => string
  /** The id of the open card (`fact:<memory id>`, `table:<entry id>:<sheet>`). */
  readonly openId: string | undefined
  readonly settled: ReadonlyMap<string, Settled>
  /** The wall's name for a screen reader. */
  readonly label: string
  readonly see: (id: string) => void
  readonly retry: (id: string) => void
  /**
   * Told which card the person moved to, for the keys of the page's verbs (Y N E): `undefined` until a card had the
   * focus, and again once that card left the wall. A key never acts on a card nobody chose.
   */
  readonly onFocusCard?: ((card: Card | undefined) => void) | undefined
  /** What a group read to its end with no card says. */
  readonly empty: string
}) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const root = useRef<HTMLDivElement>(null)
  const cards = groups.flatMap((group) => group.cards)
  // The tab stop: the card and its place. When the card leaves (a rejected fact), the one that took its place is the
  // stop, so the wall goes on where the person was.
  const [stop, setStop] = useState<{ readonly id: string; readonly index: number; readonly chosen: boolean } | undefined>(undefined)
  const found = stop === undefined ? -1 : cards.findIndex((card) => card.id === stop.id)
  const at = found >= 0 ? found : Math.min(stop?.index ?? 0, Math.max(0, cards.length - 1))
  const focused = cards[at]
  const chosen = found >= 0 && stop?.chosen === true ? cards[found] : undefined
  const told = useRef(onFocusCard)
  told.current = onFocusCard
  useEffect(() => { told.current?.(chosen) }, [chosen?.id])
  useEffect(() => () => { told.current?.(undefined) }, [])
  // Previous and Next of the inspector: the tab stop follows the open card, which is brought into view. Any other
  // record (an address, a table of the column at the left) leaves the wall where it is: it may still grow above it.
  const drawn = useRef(cards)
  drawn.current = cards
  const lastOpen = useRef<number | undefined>(undefined)
  useEffect(() => {
    const index = openId === undefined ? -1 : drawn.current.findIndex((card) => card.id === openId)
    const before = lastOpen.current
    lastOpen.current = index < 0 ? undefined : index
    if (openId === undefined || index < 0) return
    setStop((now) => (now?.id === openId ? now : { id: openId, index, chosen: false }))
    if (before !== undefined && Math.abs(index - before) <= 1) root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(openId)}"]`)?.scrollIntoView({ block: "nearest" })
  }, [openId])

  // A group asks for its first page when it comes on screen. Without the observer (no layout) every group counts.
  const seen = useRef(see)
  seen.current = see
  const ids = groups.map((group) => group.id).join("\n")
  useEffect(() => {
    const sections = [...(root.current?.querySelectorAll<HTMLElement>("[data-group]") ?? [])]
    if (typeof IntersectionObserver !== "function") {
      for (const section of sections) seen.current(section.dataset["group"] ?? "")
      return
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting && entry.target instanceof HTMLElement) seen.current(entry.target.dataset["group"] ?? "")
    }, { rootMargin: "240px 0px" })
    for (const section of sections) observer.observe(section)
    return () => { observer.disconnect() }
  }, [ids])

  const inside = (event: KeyboardEvent): boolean => event.target instanceof Node && root.current?.contains(event.target) === true
  const columns = (): number => {
    const grid = root.current?.querySelector(".x-kn-grid")
    if (grid === null || grid === undefined || typeof getComputedStyle !== "function") return 1
    const tracks = getComputedStyle(grid).gridTemplateColumns.split(" ").filter((track) => track !== "" && track !== "none").length
    return Math.max(1, tracks)
  }
  const go = (index: number) => {
    const next = Math.min(Math.max(0, index), cards.length - 1)
    const card = cards[next]
    if (card === undefined) return
    setStop({ id: card.id, index: next, chosen: true })
    root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(card.id)}"]`)?.focus()
  }
  const sizes = groups.map((group) => group.cards.length)
  const when = (run: () => void) => (event: KeyboardEvent): void | false => {
    if (!inside(event) || cards.length === 0) return false
    run()
  }
  const move = (key: "left" | "right" | "up" | "down") => when(() => { go(moveCard(sizes, columns(), at, key)) })
  useKeys("list", {
    ArrowRight: move("right"), ArrowLeft: move("left"), ArrowDown: move("down"), ArrowUp: move("up"),
    j: move("right"), k: move("left"),
    Home: when(() => { go(0) }), End: when(() => { go(cards.length - 1) }),
    Enter: when(() => { if (focused !== undefined) followLink(hrefOf(focused)) }),
  })

  let index = -1
  return (
    <div ref={root} className="x-kn-wall" data-keys="list" role="group" aria-label={label}>
      {groups.map((group) => {
        const head: ReactNode = group.file !== undefined
          ? <h2 className="x-kn-group-path"><SourceStamp path={group.file.path} fileId={group.file.id} /></h2>
          : group.title !== undefined && <h2>{group.title}</h2>
        const state = group.data.state
        return (
          <section key={group.id} className="x-kn-group" data-group={group.id} aria-busy={state === "loading" || state === "idle"}>
            {head !== false && (
              <header className="x-kn-group-head">
                {head}
                {group.count !== undefined && <span className="x-kn-count">{tallyText(group.count, language)}</span>}
              </header>
            )}
            {(state === "idle" || state === "loading") && <PendingCards />}
            {state === "failed" && (
              <p className="x-kn-group-note" role="alert">
                {errorText(group.data.error)}
                <button type="button" className="x-link" onClick={() => { retry(group.id) }}>{t("common.retry")}</button>
              </p>
            )}
            {state === "ready" && group.cards.length === 0 && <p className="x-kn-group-note">{empty}</p>}
            {state === "ready" && group.cards.length > 0 && (
              <div className="x-kn-grid" role="list">
                {group.cards.map((card) => {
                  index += 1
                  const mine = index
                  const held = settled.get(card.id)
                  const href = hrefOf(card)
                  return (
                    <article
                      key={card.id} className="x-kn-card" role="listitem" data-row={card.id} data-type={card.type} tabIndex={mine === at ? 0 : -1}
                      data-open={card.id === openId ? "true" : undefined} aria-current={card.id === openId ? "true" : undefined}
                      data-mark={card.type === "fact" && decisionOf(card, held) === "reject" ? "settled" : undefined}
                      onFocus={() => { setStop({ id: card.id, index: mine, chosen: true }) }}
                    >
                      <InRow.Provider value={true}>
                        {card.type === "table"
                          ? <TableCardBody card={card} href={href} />
                          : <FactCardBody card={card} href={href} settled={held} hideSource={group.hideSource === true} />}
                      </InRow.Provider>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
