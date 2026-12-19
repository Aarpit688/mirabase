import type { Board } from "../../board.tsx"
import { localeOf, lookup, useI18n } from "../../i18n.ts"
import { Skeleton } from "../../ui.tsx"
import { AppLink } from "../kit/AppLink.tsx"
import { LOADING, ModuleFrame, READY } from "../kit/ModuleFrame.tsx"

/** The most Spaces the module lists; the rest are on the Spaces page. */
export const SPACE_ROWS = 6

const SKELETON = (
  <ul className="module-list" aria-hidden="true">
    {[160, 112, 136].map((width) => <li key={width} className="module-row"><Skeleton width={width} /><Skeleton width={56} /></li>)}
  </ul>
)

/**
 * The Spaces this person can open, the one the Overview shows marked. Choosing another one switches the whole
 * Overview to it (as the picker in the header does), so the list is a row of large targets rather than a small select.
 */
export function SpacesModule({ board }: { readonly board: Pick<Board, "spaces" | "space" | "setSpace" | "loading"> }) {
  const { t, language } = useI18n()
  const shown = board.spaces.slice(0, SPACE_ROWS)
  const more = board.spaces.length - shown.length
  const status = board.loading && board.spaces.length === 0 ? LOADING : READY
  return (
    <ModuleFrame
      id="spaces" title={t("nav.spaces")} className="spaces-module" status={status} skeleton={SKELETON}
      count={board.spaces.length > 0 ? board.spaces.length.toLocaleString(localeOf(language)) : undefined}
      action={<AppLink href="/spaces" className="module-link">{t("module.manage")}</AppLink>}
    >
      <ul className="module-list">
        {shown.map((space) => {
          const current = space.id === board.space?.id
          return (
            <li key={space.id}>
              <button
                type="button" className="module-row module-pick" aria-current={current ? "true" : undefined}
                onClick={() => { if (!current) board.setSpace(space.id) }}
              >
                <span className="module-row-name"><span className="module-row-label" title={space.name}>{space.name}</span></span>
                <span className="module-row-meta">
                  {lookup(language, `module.spaceRole.${space.access_role}`, lookup(language, "common.unknown", ""))}
                  {space.is_default && <> · {t("spaces.default")}</>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {more > 0 && <AppLink href="/spaces" className="module-more">{t("module.more", { n: more })} →</AppLink>}
    </ModuleFrame>
  )
}
