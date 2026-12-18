import { Component, type ReactNode } from "react"

import { useI18n } from "./i18n.ts"
import { StateBlock } from "./ui.tsx"

/**
 * Catches a page that fails to draw, above all a page whose chunk could not be read (`React.lazy` in `App.tsx` and the
 * edition): a tab opened before the console was updated asks for a chunk the new build no longer has, and a dropped
 * connection fails the read. Without this the whole console would go blank. React keeps a failed lazy read, so the way
 * back is to reload the page, which also loads the current build. `App.tsx` mounts one per page (keyed with the page, so
 * the next page starts clean) and one around the Source chain drawer.
 */
export class PageBoundary extends Component<{ readonly children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true }
  }

  override render(): ReactNode {
    return this.state.failed ? <PageLoadFailed /> : this.props.children
  }
}

function PageLoadFailed() {
  const { t } = useI18n()
  return (
    <StateBlock
      tone="error"
      title={t("page.loadFailed")}
      action={<button type="button" className="button button-small" onClick={() => { window.location.reload() }}>{t("page.reload")}</button>}
    >
      {t("page.loadFailedBody")}
    </StateBlock>
  )
}
