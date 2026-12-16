import type { Api } from "./api.ts"
import { useI18n } from "./i18n.ts"
import { AppLink } from "./modules/kit/AppLink.tsx"
import { loadSpaces, type useSpaces } from "./space-store.ts"
import { StateBlock, useErrorText } from "./ui.tsx"

/**
 * What a page that needs a Space says when it has none to show: the list could not be read (with a button that reads
 * it again), or the account has no Space yet (with the way to make one). Nothing once there is a Space.
 */
export function SpaceNotice({ api, shared }: { readonly api: Pick<Api, "listSpaces">; readonly shared: ReturnType<typeof useSpaces> }) {
  const { t } = useI18n()
  const errorText = useErrorText()
  if (shared.spaces === undefined) {
    if (shared.error === undefined) return null
    return (
      <StateBlock
        tone="error" title={errorText(shared.error)}
        action={<button type="button" className="button button-primary" onClick={() => { loadSpaces(api, { force: true }).catch(() => undefined) }}>{t("common.retry")}</button>}
      />
    )
  }
  if (shared.spaces.length > 0) return null
  return (
    <StateBlock title={t("quickstart.noSpace")} action={<AppLink href="/spaces" className="button button-quiet">{t("overview.noSpace.action")}</AppLink>}>
      {t("overview.noSpace.body")}
    </StateBlock>
  )
}
