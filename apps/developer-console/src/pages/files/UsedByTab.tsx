/**
 * The Used by tab of a file: who received it in a context request, from the dossier's usage alone (no request log is
 * read): one row per key or client with its count and last time, then how often it was read as a file and served as
 * memory. The window is the dossier's; `Your requests only` where the reader sees only its own. A reader is named
 * once, by its product; the console itself is the person looking, and is said so.
 */
import { useI18n, useStrings } from "../../i18n.ts"
import type { Dossier } from "../../knowledge-api.ts"
import { placeHref } from "../../routes.ts"
import { exactly, tallyOf, tallyText } from "../../tally.ts"
import { ageText } from "../../time.ts"
import { Skeleton, useErrorText } from "../../ui.tsx"
import { onLinkClick } from "../../x/open.ts"
import { whoText } from "./names.ts"
import { FILES_STRINGS } from "./strings.ts"

export function UsedByTab({ dossier, error, retry }: { readonly dossier: Dossier | null | undefined; readonly error?: unknown; readonly retry: () => void }) {
  const s = useStrings(FILES_STRINGS)
  const { t, language } = useI18n()
  const errorText = useErrorText()
  if (dossier === undefined) return <div aria-busy="true"><Skeleton height={12} width="60%" /><Skeleton height={12} width="48%" /></div>
  if (dossier === null) return <p className="x-f-note" role="alert">{errorText(error)} <button type="button" className="x-link" onClick={retry}>{t("common.retry")}</button></p>
  const { usage } = dossier
  const count = (value: number, complete = true): string => tallyText(tallyOf(value, complete), language)
  const rows = [...usage.retrievals.by].sort((a, b) => b.count - a.count || b.last_at.localeCompare(a.last_at))
  return (
    <div className="x-f-used">
      <div className="x-sec">
        <span className="x-lab">{s("f.used.requests")}</span>
        <span className="x-f-seccount">{count(usage.retrievals.total, usage.retrievals.scan_capped !== true)} · {s("f.used.window", { n: usage.window_days })}</span>
      </div>
      {usage.scope === "own" && <p className="x-f-note">{s("f.used.own")}</p>}
      {rows.length === 0
        ? <p className="x-f-note">{s("f.used.none", { n: usage.window_days })}</p>
        : (
          <ul className="x-f-rows" aria-label={s("f.used.requests")}>
            {rows.map((group, index) => {
              const id = group.key_id ?? group.principal_id
              const client = group.client_name ?? group.client
              const own = client === "console"
              const name = own ? s("f.used.console") : whoText(group.key_name, client, language) ?? s("f.used.unnamed")
              const body = (
                <>
                  <i className="x-icon" data-icon={own || (group.key_id === undefined && group.client === undefined) ? "person" : "agent"} aria-hidden="true" />
                  <span className="x-f-row-text" title={own ? undefined : [group.key_name, client].filter((part) => part !== undefined).join(" · ")}>{name}</span>
                  <span className="x-num x-f-row-count">{tallyText(exactly(group.count), language)}</span>
                  <span className="x-num x-f-row-time">{ageText(group.last_at, language)}</span>
                </>
              )
              return (
                <li key={`${id ?? name}-${String(index)}`}>
                  {id === undefined ? <span className="x-f-row" data-plain="true">{body}</span> : <a className="x-f-row" href={placeHref("activity", { agent: id })} onClick={onLinkClick}>{body}</a>}
                </li>
              )
            })}
          </ul>
        )}
      {usage.retrievals.scan_capped === true && <p className="x-f-note">{s("f.used.capped", { n: count(usage.retrievals.scanned) })}</p>}
      <div className="x-line"><span className="x-line-main">{s("f.used.read")}</span><span className="x-line-side x-num">{s("f.used.reads", { n: count(usage.reads.total) })}</span></div>
      <div className="x-line"><span className="x-line-main">{s("f.used.served")}</span><span className="x-line-side x-num">{usage.memory_served === undefined ? "–" : s("f.used.times", { n: count(usage.memory_served.count) })}</span></div>
    </div>
  )
}
