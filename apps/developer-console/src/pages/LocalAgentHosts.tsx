import { useEffect, useState } from "react"

import { localPage, localRequest, type LocalAgentHost } from "../edition/local-transport.ts"
import { useI18n } from "../i18n.ts"
import { CodeBlock, PagePending } from "../ui.tsx"

/**
 * "Configured on this computer" (local edition only): the agent applications `mirabase web` knows how to configure, and
 * whether each one's configuration points at this engine (`GET /api/agents`, a dry run that writes nothing). Read-only.
 * A host that is not configured shows the snippet to add by hand, the same one `mirabase connect` prints, with its note
 * above it: the note says what else to do, such as which variable to set. A host whose entry is there but is not the one
 * `mirabase connect` writes says what would change, with the note, which has the reason, below it.
 */
export function LocalAgentHosts() {
  const { t } = useI18n()
  const [hosts, setHosts] = useState<readonly LocalAgentHost[] | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    localRequest<{ readonly data: readonly LocalAgentHost[] }>(localPage, "/api/agents")
      .then((found) => { if (live) setHosts(found.data) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [])
  return (
    <aside className="ak-hosts" aria-labelledby="ak-hosts-title">
      <h3 id="ak-hosts-title" className="section-title">{t("agentKeys.hosts.title")}</h3>
      {failed && <p className="small muted">{t("agentKeys.hosts.failed")}</p>}
      {/* Two placeholder rows under the heading until /api/agents answers, so the list does not push in. */}
      {!failed && hosts === undefined && <PagePending rows={2} />}
      {hosts !== undefined && (
        <ul>
          {hosts.map((host) => {
            const manual = host.steps.find((step) => step.snippet !== undefined && step.snippet !== "")
            const note = host.steps.find((step) => step.note !== undefined && step.note !== "")?.note
            const changed = host.status === "pending" ? host.steps.find((step) => step.change !== undefined && step.change !== "") : undefined
            return (
              <li key={host.host} data-status={host.status}>
                <span className="ak-host-name">{host.name}</span>
                <span className="small muted">{t(`agentKeys.hosts.${host.status}`)}</span>
                {host.status !== "connected" && manual?.snippet !== undefined && (
                  <details>
                    <summary>{t("agentKeys.hosts.snippet")}</summary>
                    {manual.note !== undefined && <p className="small muted">{manual.note}</p>}
                    <CodeBlock code={manual.snippet} label={host.name} wrap />
                  </details>
                )}
                {changed?.change !== undefined && (
                  <details>
                    <summary>{t("agentKeys.hosts.change", { change: changed.change })}</summary>
                    {changed.note !== undefined && <p className="small muted">{changed.note}</p>}
                  </details>
                )}
                {host.status === "error" && note !== undefined && <p className="small muted">{note}</p>}
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}
