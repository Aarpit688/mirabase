/** Search mode: what a search returned, best first, each leading to its file or memory. */
import { useI18n, useStrings } from "../../i18n.ts"
import type { ResultHit } from "../../observe/types.ts"
import { Skeleton } from "../../ui.tsx"
import { onLinkClick, recordHref } from "../../x/open.ts"
import { shownPath } from "../../x/paths.ts"
import { oneLine, scoreText } from "./format.ts"
import { CONTEXT_STRINGS } from "./strings.ts"

const SKELETON_ROWS = 6

export function Hits({ hits, spaceId }: { /** `undefined` while the search runs. */ readonly hits: readonly ResultHit[] | undefined; readonly spaceId: string }) {
  const { language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  return (
    <ol className="x-ctx-hits" aria-label={s("mode.search")} aria-busy={hits === undefined ? true : undefined}>
      {hits === undefined && Array.from({ length: SKELETON_ROWS }, (_, index) => <li key={index} aria-hidden="true"><div className="x-ctx-hit"><span /><span className="x-ctx-text"><Skeleton width="80%" height={11} /><Skeleton width="30%" height={9} /></span></div></li>)}
      {hits?.map((hit, index) => {
        const memory = hit.memory !== undefined || hit.source === "memory"
        const place = hit.path === undefined ? hit.url ?? hit.title : shownPath(hit.path)
        return (
          <li key={`${hit.citation_id}:${String(index)}`}>
            <a className="x-ctx-hit" href={recordHref(memory ? { kind: "memory", id: hit.memory?.id ?? hit.entry_id } : { kind: "file", id: hit.entry_id }, hit.space_id ?? spaceId)} onClick={onLinkClick}>
              <span className="x-num x-mono">{hit.score === undefined ? "–" : scoreText(hit.score, language)}</span>
              <span className="x-ctx-text"><span className="x-ctx-snippet">{oneLine(hit.text ?? hit.memory?.text ?? hit.title)}</span><span className="x-ctx-place"><span>{place}</span>{hit.freshness !== undefined && <span className="x-ctx-form">{s(hit.index_failed === true ? "index.failed" : "index.pending")}</span>}</span></span>
            </a>
          </li>
        )
      })}
    </ol>
  )
}
