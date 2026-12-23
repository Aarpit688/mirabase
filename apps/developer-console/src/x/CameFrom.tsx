import { useStrings } from "../i18n.ts"
import { Skeleton } from "../ui.tsx"
import { onLinkClick } from "./open.ts"
import { shownPath } from "./paths.ts"
import { fileHref } from "./SourceStamp.tsx"
import { X_STRINGS } from "./strings.ts"
import type { IconName } from "./types.ts"

/**
 * One file a statement came from, in a fact's and a memory's inspector alike: the quote when the read gave one, then
 * the icon, the path (`shownPath`) and `Open file` at the right edge. The link opens the file in the record's own
 * Space, at the quote when the file's text can be opened (`opens`).
 */
export function CameFrom({ fileId, spaceId, path, quotes, at, opens, note, gone = false, icon = "file" }: {
  readonly fileId: string
  /** The Space of the record, not of the address. */
  readonly spaceId: string | undefined
  /** The file's path, or the title of an item without one; `undefined` while it is read (a skeleton holds the line). */
  readonly path: string | undefined
  readonly quotes?: readonly string[] | undefined
  /** The evidence or memory id the file's Content tab opens at. */
  readonly at?: string | undefined
  /** Whether the file's text can be opened here (`opensEntry`): only then the link names the Content tab. */
  readonly opens: boolean
  /** A line under the quote: the quote is older than the file, the file cannot be read. */
  readonly note?: string | undefined
  /** The file is deleted: no link. */
  readonly gone?: boolean | undefined
  readonly icon?: IconName | undefined
}) {
  const s = useStrings(X_STRINGS)
  const shown = path === undefined ? undefined : shownPath(path)
  return (
    <div className="x-came">
      {quotes?.filter((quote) => quote.trim() !== "").map((quote, index) => <blockquote key={index} className="x-quote">{quote}</blockquote>)}
      {note !== undefined && <p className="x-came-note">{note}</p>}
      <p className="x-came-by">
        <i className="x-icon" data-icon={icon} aria-hidden="true" />
        {shown === undefined ? <span className="x-came-path"><Skeleton width={160} height={10} /></span> : <span className="x-came-path" title={shown}>{shown}</span>}
        {!gone && <a className="x-link" href={fileHref(fileId, spaceId, opens ? at : undefined, opens)} onClick={onLinkClick}>{s("came.open")}</a>}
      </p>
    </div>
  )
}
