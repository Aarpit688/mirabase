/**
 * The trash of a Space, as a view of the Files list: the files moved there with their original path, who deleted them
 * (where anybody is recorded) and when. The verbs are the file verbs: Restore and Delete permanently, in the row menu
 * and the selection bar; Empty trash is the page's, at the right of the filter bar.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"

import type { Api, TrashedEntry } from "../../api.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import { queryText } from "../../routes.ts"
import type { Entry } from "../../space-data.ts"
import { ageText } from "../../time.ts"
import { useErrorText } from "../../ui.tsx"
import { List, type Column } from "../../x/List.tsx"
import type { BoardState, PageProps } from "../../x/types.ts"
import { iconOfRow } from "./FileList.tsx"
import { crumbOf, nameOfPath, rowOfEntry, type FileRow, type TrashData } from "./files-model.ts"
import { FILES_STRINGS } from "./strings.ts"

/** The path a trashed file had, else its title. */
export const trashedPath = (entry: TrashedEntry): string => entry.trash.path ?? entry.file?.path ?? entry.title

/** Newest deletion first; the files of one deletion by path, so a folder's files stay together. */
export function trashOrder(a: TrashedEntry, b: TrashedEntry): number {
  return Date.parse(b.trash.deleted_at) - Date.parse(a.trash.deleted_at) || trashedPath(a).localeCompare(trashedPath(b))
}

/** Who deleted an item: `You`, a member's name, `API key` for a key, `Unknown` for anyone else. Never an id. */
export function deletedBy(principal: string | undefined, self: string | undefined, names: ReadonlyMap<string, string>, words: { readonly you: string; readonly key: string; readonly unknown: string }): string {
  if (principal === undefined) return ""
  if (principal === self) return words.you
  const name = names.get(principal)
  if (name !== undefined && name !== "") return name
  return principal.startsWith("key_") ? words.key : words.unknown
}

export function TrashView({ api, trash, spaces, hasSpace, ticked, onTick, menuOf, onFocusRow, focusId, keep }: {
  readonly api: Pick<Api, "listMembers" | "whoami">
  readonly trash: TrashData
  readonly spaces: PageProps["spaces"]
  readonly hasSpace: boolean
  readonly ticked: ReadonlySet<string>
  readonly onTick: (ids: ReadonlySet<string>) => void
  readonly menuOf: (entry: Entry) => ReactNode
  readonly onFocusRow: (row: FileRow | undefined) => void
  readonly focusId: string | undefined
  readonly keep: URLSearchParams
}) {
  const s = useStrings(FILES_STRINGS)
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  const [self, setSelf] = useState<string | undefined>(undefined)
  const showWho = trash.items.some((entry) => entry.trash.deleted_by !== undefined)
  // Names are read only when somebody is recorded: a principal id is never shown.
  useEffect(() => {
    if (!showWho) return
    let live = true
    api.listMembers().then((page) => { if (live) setNames(new Map(page.data.map((member) => [member.principal_id, member.label]))) }, () => undefined)
    api.whoami().then((whoami) => { if (live) setSelf(whoami.principal.id) }, () => undefined)
    return () => { live = false }
  }, [api, showWho])

  const rows = useMemo((): readonly FileRow[] => [...trash.items].sort(trashOrder).map((entry) => {
    const path = trashedPath(entry)
    return { ...rowOfEntry(entry), path, name: nameOfPath(path) || entry.title, modified: entry.trash.deleted_at }
  }), [trash.items])
  const words = useMemo(() => ({ you: s("f.you"), key: s("f.apiKey"), unknown: t("common.unknown") }), [s, t])
  const columns = useMemo((): Column<FileRow>[] => [
    ...(showWho ? [{
      id: "by", head: s("f.col.deletedBy"), width: "minmax(0, 1fr)", hideBelow: 560, phone: "line" as const,
      cell: (row: FileRow) => <span>{deletedBy((row.entry as TrashedEntry).trash.deleted_by, self, names, words)}</span>,
    }] : []),
    {
      id: "deleted", head: s("f.col.deleted"), width: "96px", align: "end", phone: "side",
      cell: (row) => <span className="x-num" title={row.modified === undefined ? undefined : new Date(row.modified).toLocaleString(language)}>{ageText(row.modified, language)}</span>,
    },
  ], [s, language, showWho, self, names, words])

  const state: BoardState = spaces === "reading" || (hasSpace && trash.state === "loading") ? { kind: "loading" }
    : !hasSpace ? { kind: "empty", title: s("f.noSpace") }
      : trash.state === "error" ? { kind: "error", title: s("f.readFailed"), message: errorText(trash.error), retry: trash.reload }
        : rows.length === 0 ? { kind: "empty", title: s("f.trashEmpty") } : { kind: "ready" }
  const idOf = useCallback((row: FileRow) => row.id, [])
  const nameOf = useCallback((row: FileRow) => row.name, [])
  // A trashed file has no inspector: its link stays on the trash.
  const here = `/files${queryText(keep)}`
  return (
    <div className="x-f-list" onClickCapture={(event) => { if (event.target instanceof Element && event.target.closest("a.x-row-link") !== null) { event.preventDefault(); event.stopPropagation() } }}>
      <List
        rows={rows} idOf={idOf} nameOf={nameOf} hrefOf={() => here} columns={columns} label={s("f.trash")}
        selected={ticked} onSelect={onTick} state={state} iconOf={iconOfRow}
        afterName={(row) => (crumbOf(row.path) === "/" ? null : <span className="x-row-after x-f-where">{crumbOf(row.path)}</span>)}
        menuOf={(row) => menuOf(row.entry)} onFocusRow={onFocusRow} focusId={focusId}
        more={trash.complete || trash.state !== "ready" ? undefined : { loaded: rows.length, load: trash.more, busy: trash.busy, error: trash.moreError === undefined ? undefined : errorText(trash.moreError) }}
        hints={[{ keys: ["↑", "↓"], label: t("x.hint.move") }, { keys: ["X"], label: t("x.hint.select") }]}
      />
    </div>
  )
}
