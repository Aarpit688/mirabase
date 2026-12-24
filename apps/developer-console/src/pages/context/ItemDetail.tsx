/** One item over the prompt text: all of what was sent of it, why it was chosen, and the way to its file or memory. */
import { useEffect, useRef } from "react"

import { lookup, useI18n, useStrings } from "../../i18n.ts"
import { selectionLabel } from "../../knowledge-model.ts"
import { useLayerText } from "../../layers/strings.ts"
import { KEY_ORDER, useKeys } from "../../shell/keys.ts"
import { formatDateTime } from "../../time.ts"
import { onLinkClick } from "../../x/open.ts"
import { num } from "./format.ts"
import { rowHref, rowPlace } from "./ItemList.tsx"
import type { SentRow } from "./pack.ts"
import { CONTEXT_STRINGS } from "./strings.ts"

export function ItemDetail({ row, spaceId, onClose }: { readonly row: SentRow; readonly spaceId: string | undefined; readonly onClose: () => void }) {
  const { language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const { l } = useLayerText()
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => { close.current?.focus() }, [])
  useKeys("page", { Escape: onClose }, KEY_ORDER.inspector)
  const { item } = row
  const place = rowPlace(row)
  const href = rowHref(row, spaceId)
  const quote = item !== undefined && item.text.trim() !== row.text.trim() ? item.text : undefined
  return (
    <section className="x-ctx-detail" aria-label={s("details")} data-testid="item-detail">
      <header>
        <span className="x-tag">{s(`tag.${row.kind}`)}</span><span className="x-mono x-muted">[{row.id}]</span><span className="x-spacer" />
        <button ref={close} type="button" className="x-icon-button" aria-label={s("detail.close")} title={s("detail.close")} onClick={onClose}><i className="x-icon" data-icon="close" data-size="12" aria-hidden="true" /></button>
      </header>
      <div className="x-ctx-detail-body">
        <p className="x-ctx-said">{row.text}</p>
        {quote !== undefined && <><h3 className="x-lab">{s("detail.quote")}</h3><blockquote className="x-quote">{quote}</blockquote></>}
        <dl className="x-kv">
          {place !== undefined && <><dt>{s("col.source")}</dt><dd>{href === undefined ? place : <a className="x-link x-mono" href={href} onClick={onLinkClick}>{place}</a>}</dd></>}
          {place === undefined && href !== undefined && <><dt>{s("col.source")}</dt><dd><a className="x-link" href={href} onClick={onLinkClick}>{s("detail.open")}</a></dd></>}
          {item !== undefined && <><dt>{s("detail.why")}</dt><dd>{selectionLabel(item.selected_by, (key, fallback) => lookup(language, key, fallback))}</dd></>}
          <dt>{s("detail.form")}</dt><dd>{l(row.detail === "card" ? "cx.detail.card" : row.detail === "pointer" ? "cx.detail.pointer" : "cx.detail.full")} · {s("budget.tokens", { n: `≈${num(row.tokens, language)}` })}</dd>
          {(item?.stated_date ?? item?.occurred_at) !== undefined && <><dt>{s("detail.dated")}</dt><dd>{item?.stated_date ?? formatDateTime(item?.occurred_at ?? "", language)}</dd></>}
          {item?.modified_at !== undefined && <><dt>{s("detail.modified")}</dt><dd>{formatDateTime(item.modified_at, language)}</dd></>}
        </dl>
      </div>
    </section>
  )
}
