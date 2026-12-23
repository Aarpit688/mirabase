import { useContext } from "react"

import { onLinkClick, recordHref, useAddress } from "./open.ts"
import { shownPath } from "./paths.ts"
import { InRow } from "./row-context.ts"

/**
 * The address of a file's inspector in a Space; with `at`, its Content tab at that quote. `opens: false` (an item
 * whose text cannot be opened here, `opensEntry`) links to the file alone, so the address does not change after
 * loading.
 */
export function fileHref(fileId: string, spaceId: string | undefined, at?: string, opens = true): string {
  return recordHref({ kind: "file", id: fileId, ...(at === undefined || !opens ? {} : { tab: "content", at }) }, spaceId)
}

/**
 * Where a statement came from: the file's path in mono (`shownPath`), a link to the file's inspector. In a fact or
 * memory inspector `at` (the evidence or memory id) opens the file's Content tab at the quote. Lists carry no line or
 * version number. The link leaves for the Files page, also from inside a fact or memory inspector. Inside a row or a
 * card it is no tab stop: the row is.
 */
export function SourceStamp({ path, fileId, at, opens, spaceId }: {
  readonly path: string
  readonly fileId: string
  readonly at?: string | undefined
  /** Whether the file's text can be opened here; `false` links to the file alone. */
  readonly opens?: boolean | undefined
  /** The Space of the record; the Space of the address when absent. */
  readonly spaceId?: string | undefined
}) {
  const { params } = useAddress()
  const inRow = useContext(InRow)
  const shown = shownPath(path)
  return <a className="x-stamp" href={fileHref(fileId, spaceId ?? params.get("space") ?? undefined, at, opens ?? true)} title={shown} tabIndex={inRow ? -1 : undefined} onClick={onLinkClick}>{shown}</a>
}
