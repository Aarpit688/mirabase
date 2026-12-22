import type { ReactNode } from "react"

import { edition } from "#edition"
import { requesterName, type AgentAction } from "../../agent-activity.ts"
import { useI18n } from "../../i18n.ts"
import type { FeedItem } from "../../overview-model.ts"
import { Skeleton, StatusLabel, Time, type StatusTone } from "../../ui.tsx"
import { AppLink, NextLink } from "../kit/AppLink.tsx"
import { LOADING, ModuleFrame, READY } from "../kit/ModuleFrame.tsx"

/** The most rows the list shows. */
export const ACTIVITY_ROWS = 8
/** Rows held while loading: fewer than the most the list shows, so a short list does not collapse far. */
const SKELETON_ROWS = 6

const OUTCOME_TONE: Readonly<Record<"denied" | "failed", StatusTone>> = { denied: "warning", failed: "error" }

type T = ReturnType<typeof useI18n>["t"]

/** One row of recent activity: when and by which agent, what, and the outcome; the whole row opens what it is about. */
function ActivityRow({ item }: { readonly item: FeedItem }) {
  const { t, language } = useI18n()
  const by = item.kind === "request" ? requesterName(item.row, language) : undefined
  const body = (
    <>
      <span className="activity-when">
        <Time value={item.at} />
        {by !== undefined && <span className="activity-by" title={by}>{by}</span>}
      </span>
      {activitySubject(item, t)}
      {activityOutcome(item, t)}
    </>
  )
  return <li className="is-link"><AppLink href={item.href} className="activity-link">{body}</AppLink></li>
}

function activitySubject(item: FeedItem, t: T): ReactNode {
  if (item.kind === "request") return <RequestSubject action={item.action} route={item.row.route} count={item.count} t={t} />
  const label = t(item.kind === "failed" ? "activity.failedSource" : "activity.newMemory")
  const text = item.kind === "failed" ? (item.entry.file?.path ?? item.entry.title) : item.memory.text
  return <span className="activity-subject"><span className="activity-kind">{label}</span><span className="activity-text">{text}</span></span>
}

/** What the request did, in words ("Retrieved context"); its route stays in the row's `title`. */
function RequestSubject({ action, route, count, t }: { readonly action: AgentAction; readonly route: string; readonly count: number; readonly t: T }) {
  return (
    <span className="activity-subject" title={route}>
      <span className="activity-text">{t(`activity.action.${action}`)}</span>
      {count > 1 && <span className="activity-repeat">{t("activity.repeat", { n: count })}</span>}
    </span>
  )
}

function activityOutcome(item: FeedItem, t: T): ReactNode {
  // A request that went through needs no label; only a refused or failed request is marked. The row keeps its grid,
  // so an empty outcome cell does not move the other cells.
  if (item.kind === "request") {
    if (item.row.status < 400) return null
    const outcome = item.row.status === 401 || item.row.status === 403 ? "denied" : "failed"
    return <StatusLabel tone={OUTCOME_TONE[outcome]}>{t(`outcome.${outcome}`)}</StatusLabel>
  }
  if (item.kind === "failed") return <StatusLabel tone="error">{t("outcome.failed")}</StatusLabel>
  // A memory row states the memory's state, not its kind again.
  return item.memory.status === "candidate"
    ? <StatusLabel tone="next">{t("activity.memory.candidate")}</StatusLabel>
    : <StatusLabel tone="ok">{t("activity.memory.confirmed")}</StatusLabel>
}

const SKELETON = (
  <ul className="activity">
    {Array.from({ length: SKELETON_ROWS }, (_unused, index) => (
      <li key={index}><Skeleton width={96} /><Skeleton width={index % 3 === 0 ? 176 : 128} /><Skeleton width={48} /></li>
    ))}
  </ul>
)

/**
 * Recent activity: what agents and code did (named by the agent or its key), sources that failed and memories that were
 * added, newest first; a burst of identical requests is one row with a count. The person's own page views are not
 * activity. Each row opens what it is about. The header links to Request logs (all requests, with details) where this
 * edition has it. Empty, it says what will be listed.
 *
 * `withAction`: only a Space that already has content offers Open Quickstart here. A Space with nothing in it offers it
 * once, in the empty-Space panel; deciding by "has content" (known as soon as the board is read) rather than by "empty"
 * (known only after the processing summary) keeps the link from showing and then vanishing.
 */
export function ActivityModule({ loading, onRetry, feed, withAction }: {
  readonly loading: boolean
  /** The agents' requests could not be read; reads them again. The list would say "no activity" without knowing it. */
  readonly onRetry?: (() => void) | undefined
  readonly feed: readonly FeedItem[]
  readonly withAction: boolean
}) {
  const { t } = useI18n()
  const status = loading
    ? LOADING
    : onRetry !== undefined
    ? { kind: "error" as const, title: t("activity.failed"), retry: onRetry }
    : feed.length === 0
      ? { kind: "empty" as const, title: t("activity.empty"), body: t("activity.empty.body"), action: withAction && edition.hasRoute("/quickstart") ? <NextLink href="/quickstart">{t("activity.empty.action")}</NextLink> : undefined }
      : READY
  return (
    <ModuleFrame
      id="activity" title={t("activity.title")} className="activity-section" status={status} skeleton={SKELETON}
      action={edition.hasRoute("/logs") ? <AppLink href="/logs" className="module-link">{t("activity.all")}</AppLink> : undefined}
    >
      <ul className="activity">{feed.map((item) => <ActivityRow key={item.key} item={item} />)}</ul>
    </ModuleFrame>
  )
}
