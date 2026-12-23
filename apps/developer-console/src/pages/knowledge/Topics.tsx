/**
 * The left column of the Knowledge page: the topics the service computed (`All` first), then the tables of the Space.
 * A topic is a link that sets `topic=`; a table is a link that opens it. The current topic is outlined. On a phone
 * the column is a strip above the wall that scrolls sideways.
 */
import { useCallback, useState } from "react"

import { useI18n, useStrings } from "../../i18n.ts"
import type { KnowledgeTopic, TableItem } from "../../knowledge-api.ts"
import { countText } from "../../knowledge-model.ts"
import { Skeleton } from "../../ui.tsx"
import { onLinkClick } from "../../x/open.ts"
import { KNOWLEDGE_STRINGS } from "./strings.ts"
import { tableName, topicTitle } from "./wall-model.ts"

export const TABLES_SHOWN = 4

/** A topic's name in the interface language: a stand-in name of the service reads `Untitled topic`. */
export function useTopicName(): (topic: Pick<KnowledgeTopic, "label" | "label_source">) => string {
  const s = useStrings(KNOWLEDGE_STRINGS)
  return useCallback((topic) => topicTitle(topic, (keyword) => (keyword === "" ? s("kn.topicUntitled") : s("kn.topicUntitledWord", { keyword }))), [s])
}

export function Topics({ topics, topic, hrefOfTopic, tables, tableTotal, hrefOfTable, openId, pending }: {
  /** `undefined` on a deployment that computes no topics: the block is not drawn. */
  readonly topics: readonly KnowledgeTopic[] | undefined
  readonly topic: string | undefined
  readonly hrefOfTopic: (id: string | undefined) => string
  readonly tables: readonly TableItem[]
  /** How many tables the Space has; the map lists the first of them. */
  readonly tableTotal: number
  readonly hrefOfTable: (table: TableItem) => string
  readonly openId: string | undefined
  /** The map is still read: the column holds its place. */
  readonly pending: boolean
}) {
  const { language } = useI18n()
  const s = useStrings(KNOWLEDGE_STRINGS)
  const [all, setAll] = useState(false)
  const nameOf = useTopicName()
  const shown = all ? tables : tables.slice(0, TABLES_SHOWN)
  const hidden = tables.length - TABLES_SHOWN
  if (pending) {
    return (
      <nav className="x-kn-side" aria-label={s("kn.topics")} aria-busy="true">
        <p className="x-kn-label">{s("kn.topics")}</p>
        {[70, 52, 64, 44].map((width) => <span key={width} className="x-kn-side-pending"><Skeleton height={10} width={`${String(width)}%`} /></span>)}
      </nav>
    )
  }
  if (topics === undefined && tableTotal === 0) return null
  return (
    <div className="x-kn-side">
      {topics !== undefined && (
        <nav aria-label={s("kn.topics")}>
          <p className="x-kn-label">{s("kn.topics")}</p>
          <ul>
            <li><a href={hrefOfTopic(undefined)} aria-current={topic === undefined ? "true" : undefined} onClick={onLinkClick}><span>{s("kn.all")}</span></a></li>
            {topics.map((item) => (
              <li key={item.id}>
                <a href={hrefOfTopic(item.id)} aria-current={topic === item.id ? "true" : undefined} onClick={onLinkClick}>
                  <span>{nameOf(item)}</span>
                  {item.facts !== undefined && <span className="x-kn-count">{countText(item.facts, language)}</span>}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {tableTotal > 0 && (
        <nav aria-label={s("kn.tablesHead")}>
          <p className="x-kn-label">{s("kn.tablesHead")}</p>
          <ul>
            {shown.map((table) => (
              <li key={table.id}>
                <a href={hrefOfTable(table)} data-open={openId === table.id ? "true" : undefined} onClick={onLinkClick}>
                  <span>{tableName(table)}</span>
                  <span className="x-kn-count">{countText(table.rows, language)}</span>
                </a>
              </li>
            ))}
            {hidden > 0 && (
              <li><button type="button" className="x-kn-side-more" aria-expanded={all} onClick={() => { setAll(!all) }}>{all ? s("kn.fewer") : s("kn.more", { n: hidden })}</button></li>
            )}
          </ul>
        </nav>
      )}
    </div>
  )
}
