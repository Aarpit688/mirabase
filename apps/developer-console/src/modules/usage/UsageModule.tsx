import { useCallback, useEffect, useState } from "react"

import { edition } from "#edition"
import type { Api, UsageFigure } from "../../api.ts"
import { lookup, useI18n } from "../../i18n.ts"
import { useErrorText } from "../../ui.tsx"
import { AppLink } from "../kit/AppLink.tsx"
import { LOADING, ModuleFrame, READY, type ModuleStatus } from "../kit/ModuleFrame.tsx"
import { Meter } from "./Meter.tsx"

/** The most figures the module shows; all of them are on the Usage page. */
export const USAGE_ROWS = 3

type Read =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly error: string }
  /** `totals` is absent when the server keeps the account's totals from this person (only an Owner or Admin reads them). */
  | { readonly state: "ready"; readonly totals: readonly UsageFigure[] | undefined }

/**
 * The account's usage against its limits (the first figures of the Usage page). Reads on its own, so a failure here
 * leaves the rest of the Overview as it is; `tick` re-reads with the Overview's Refresh.
 */
export function UsageModule({ api, tick }: { readonly api: Api; readonly tick: number }) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const [read, setRead] = useState<Read>({ state: "loading" })
  const [again, setAgain] = useState(0)
  const retry = useCallback(() => { setAgain((n) => n + 1) }, [])
  useEffect(() => {
    let stopped = false
    setRead((now) => now.state === "ready" ? now : { state: "loading" })
    api.usage().then(
      (page) => { if (!stopped) setRead({ state: "ready", totals: page.tenant_totals }) },
      (caught: unknown) => { if (!stopped) setRead({ state: "failed", error: errorText(caught) }) },
    )
    return () => { stopped = true }
  }, [api, tick, again, errorText])

  const status: ModuleStatus = read.state === "loading"
    ? LOADING
    : read.state === "failed"
      ? { kind: "error", title: t("module.usage.error"), message: read.error, retry }
      : read.totals === undefined
        ? { kind: "empty", tone: "limited", title: t("module.usage.limited.title"), body: t("module.usage.limited.body") }
        : read.totals.length === 0 ? { kind: "empty", title: t("empty.usage.title"), body: t("empty.usage.body") } : READY
  return (
    <ModuleFrame
      id="usage" title={t("nav.usage")} className="usage-module" status={status}
      meta={<span className="module-meta">{t("module.usage.month")}</span>}
      action={edition.hasRoute("/usage") ? <AppLink href="/usage" className="module-link">{t("module.details")}</AppLink> : undefined}
    >
      <div className="module-meters">
        {read.state === "ready" && read.totals?.slice(0, USAGE_ROWS).map((figure) => <Meter key={figure.metric} figure={figure} label={lookup(language, `module.usage.${figure.metric}`, lookup(language, `metric.${figure.metric}`, figure.metric))} />)}
      </div>
    </ModuleFrame>
  )
}
