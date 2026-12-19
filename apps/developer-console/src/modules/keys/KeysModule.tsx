import type { ApiKey } from "../../api.ts"
import { useI18n } from "../../i18n.ts"
import { tallyOf, tallyText } from "../../tally.ts"
import { Skeleton, Time } from "../../ui.tsx"
import { AppLink, NextLink } from "../kit/AppLink.tsx"
import { LOADING, ModuleFrame, READY } from "../kit/ModuleFrame.tsx"

/** The most keys the module lists. */
export const KEY_ROWS = 4

/** Most recently used first; keys never used after them, newest first. */
export function recentKeys(keys: readonly ApiKey[], rows: number = KEY_ROWS): readonly ApiKey[] {
  const at = (key: ApiKey): string => key.last_used_at ?? ""
  return [...keys].sort((a, b) => at(b).localeCompare(at(a)) || b.created_at.localeCompare(a.created_at)).slice(0, rows)
}

const SKELETON = (
  <ul className="module-list" aria-hidden="true">
    {[128, 96].map((width) => <li key={width} className="module-row"><Skeleton width={width} /><Skeleton width={88} /></li>)}
  </ul>
)

/**
 * The API keys in use: how many, and the ones used last with when. Only for a team Owner or Admin (the key list is
 * theirs); an account without a key gets a named link to the keys page (the checklist holds the solid button). `keys` is the first page of the list: with more
 * pages after it (`complete` false) the count is a floor, `20+`, and the module never says there is no key.
 */
export function KeysModule({ keys, loading, complete = true }: { readonly keys: readonly ApiKey[]; readonly loading: boolean; readonly complete?: boolean }) {
  const { t, language } = useI18n()
  const status = loading && keys.length === 0
    ? LOADING
    : keys.length === 0 && complete
      ? { kind: "empty" as const, title: t("empty.keys.title"), body: t("module.keys.empty"), action: <NextLink href="/keys">{t("module.keys.manage")}</NextLink> }
      : READY
  return (
    <ModuleFrame
      id="keys" title={t("nav.keys")} className="keys-module" status={status} skeleton={SKELETON}
      count={keys.length > 0 ? tallyText(tallyOf(keys.length, complete), language) : undefined}
      action={<AppLink href="/keys" className="module-link">{t("module.manage")}</AppLink>}
    >
      <ul className="module-list">
        {recentKeys(keys).map((key) => (
          <li key={key.id} className="module-row">
            <span className="module-row-name">
              <span className="module-row-label" title={key.name}>{key.name}</span>
              <code className="module-row-code">{key.prefix}…</code>
            </span>
            <span className="module-row-meta">
              {key.last_used_at === undefined
                ? t("keys.neverUsed")
                : <>{t("keys.lastUsed")} <Time value={key.last_used_at} /></>}
            </span>
          </li>
        ))}
      </ul>
    </ModuleFrame>
  )
}
