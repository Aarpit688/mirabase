/**
 * The page bar: the one row at the top of a page. Title, count, then the page's actions, at most one of them solid.
 * Inside the frame the bar is the frame's top row: the frame gives its element through `PageBarHost` and the page
 * draws into it. Without a frame (a page mounted alone) the bar is drawn where it stands.
 */
import { createContext, useContext, type ReactNode } from "react"
import { createPortal } from "react-dom"

import { useI18n } from "../i18n.ts"
import { tallyText, type Tally } from "../tally.ts"

/** The frame's bar element: `undefined` without a frame, `null` until the frame has drawn it. */
export const PageBarHost = createContext<HTMLElement | null | undefined>(undefined)

export function PageBar({ title, count, children }: {
  readonly title: string
  /** The page's total: a tally (`300+` when the list was not read to its end) or a ready text (`34 files · 2.9 MB`). */
  readonly count?: Tally | string | undefined
  /** The actions: outlined buttons, links, and at most one solid button. */
  readonly children?: ReactNode
}) {
  const { language } = useI18n()
  const host = useContext(PageBarHost)
  const bar = (
    <>
      <h1 className="x-pagebar-title">{title}</h1>
      {count !== undefined && <span className="x-pagebar-count" data-testid="page-count">{typeof count === "string" ? count : tallyText(count, language)}</span>}
      <span className="x-spacer" />
      {children !== undefined && children !== null && children !== false && <div className="x-pagebar-actions">{children}</div>}
    </>
  )
  if (host === undefined) return <header className="x-pagebar">{bar}</header>
  return host === null ? null : createPortal(bar, host)
}
