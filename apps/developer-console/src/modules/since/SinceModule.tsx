import type { ReactNode } from "react"

import { useI18n } from "../../i18n.ts"
import { recordHref } from "../../overview-model.ts"
import { tallyText } from "../../tally.ts"
import { Time } from "../../ui.tsx"
import type { Since } from "../../visit.ts"
import { AppLink } from "../kit/AppLink.tsx"
import { ModuleFrame } from "../kit/ModuleFrame.tsx"
import { SINCE_ROWS, type SinceSummary } from "./since.ts"

function Column({ title, count, href, children }: { readonly title: string; readonly count: string; readonly href: string; readonly children: ReactNode }) {
  return (
    <div className="since-column">
      <h3 className="since-head"><AppLink href={href} className="module-link">{title}</AppLink><span className="module-count">{count}</span></h3>
      <ul className="since-list">{children}</ul>
    </div>
  )
}

/**
 * What a returning person missed: the agents that worked and what they did, the files and the memories that were added
 * between the last visit and this one. A column with nothing in it is left out, and so is the whole block (the caller has
 * no summary then). Every name opens its record, every heading its page.
 */
export function SinceModule({ since, summary }: { readonly since: Since; readonly summary: SinceSummary }) {
  const { t, language } = useI18n()
  const { agents, files, memories } = summary
  const shown = agents.slice(0, SINCE_ROWS)
  return (
    <ModuleFrame
      id="since" title={t(since.kind === "visit" ? "since.title" : "since.week")} className="since"
      meta={since.kind === "visit" ? <span className="since-at"><Time value={since.at} /></span> : undefined}
    >
      <div className="since-columns">
        {agents.length > 0 && (
          <Column title={t("since.agents")} count={tallyText({ n: agents.length, exact: !summary.agentsPartial }, language)} href="/logs?range=7d">
            {shown.map((agent) => (
              <li key={agent.id}>
                <AppLink className="since-name" href={`/logs?${agent.keyId === undefined ? "" : `key=${encodeURIComponent(agent.keyId)}&`}range=7d`} title={agent.name}>{agent.name}</AppLink>
                <span className="muted small">
                  {t("since.requests", { n: tallyText({ n: agent.requests, exact: !summary.agentsPartial }, language), count: agent.requests })}
                  {agent.writes > 0 && ` · ${t("since.writes", { n: tallyText({ n: agent.writes, exact: !summary.agentsPartial }, language), count: agent.writes })}`}
                </span>
              </li>
            ))}
          </Column>
        )}
        {files.newest.length > 0 && (
          <Column title={t("since.files")} count={tallyText(files.tally, language)} href="/files">
            {files.newest.map((entry) => (
              <li key={entry.id}>
                <AppLink className="since-name" href={recordHref({ kind: "file", id: entry.id })} title={entry.file?.path ?? entry.title}>{entry.file?.path ?? entry.title}</AppLink>
                <span className="muted small"><Time value={entry.created_at} /></span>
              </li>
            ))}
          </Column>
        )}
        {memories.newest.length > 0 && (
          <Column title={t("since.memories")} count={tallyText(memories.tally, language)} href="/memory">
            {memories.newest.map((memory) => (
              <li key={memory.id}>
                <AppLink className="since-name" href={recordHref({ kind: "memory", id: memory.id })} title={memory.text}>{memory.text}</AppLink>
                <span className="muted small"><Time value={memory.created_at} /></span>
              </li>
            ))}
          </Column>
        )}
      </div>
    </ModuleFrame>
  )
}
