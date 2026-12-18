import type { ReactNode } from "react"

import { edition } from "#edition"
import { lookup, useI18n, type Language } from "../../i18n.ts"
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

/** The request's name in words ("Retrieved context"); the raw audit action stays in the row's `title`. */
function actionText(action: string, language: Language): string {
  return lookup(language, `activity.action.${action}`, lookup(language, "activity.action.other", action))
}

/**
 * One row of recent activity: when and by which key, what, and the outcome; the whole row opens the record it is
 * about.
 */
function ActivityRow({ item, keyNames }: { readonly item: FeedItem; readonly keyNames: ReadonlyMap<string, string> }) {
  const { t } = useI18n()
  const by = item.kind === "event" && item.event.key_id !== undefined ? keyNames.get(item.event.key_id) : undefined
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
  if (item.href === undefined) return <li>{body}</li>
  return <li className="is-link"><AppLink href={item.href} className="activity-link">{body}</AppLink></li>
}

function activitySubject(item: FeedItem, t: T): ReactNode {
  if (item.kind === "event") {
    return (
      <EventSubject action={item.event.action} count={item.count} t={t} />
    )
  }
  const label = t(item.kind === "failed" ? "activity.failedSource" : "activity.newMemory")
  const text = item.kind === "failed" ? (item.entry.file?.path ?? item.entry.title) : item.memory.text
  return <span className="activity-subject"><span className="activity-kind">{label}</span><span className="activity-text">{text}</span></span>
}

function EventSubject({ action, count, t }: { readonly action: string; readonly count: number; readonly t: T }) {
  const { language } = useI18n()
  return (
    <span className="activity-subject" title={action}>
      <span className="activity-text">{actionText(action, language)}</span>
      {count > 1 && <span className="activity-repeat">{t("activity.repeat", { n: count })}</span>}
    </span>
  )
}

function activityOutcome(item: FeedItem, t: T): ReactNode {
  // A request that went through needs no label; only a refused or failed request is marked. The row keeps its grid,
  // so an empty outcome cell does not move the other cells.
  if (item.kind === "event") {
    if (item.event.outcome === "allowed") return null
    return <StatusLabel tone={OUTCOME_TONE[item.event.outcome]}>{t(`outcome.${item.event.outcome}`)}</StatusLabel>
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
 * Recent activity: requests made with API keys (named by their key), sources that failed and memories that were added,
 * newest first; a burst of identical requests is one row with a count. Each row opens the record it is about. The
 * header links to Request logs (all requests, with details) where this edition has it. Empty, it says what will be
 * listed.
 *
 * `withAction`: only a Space that already has content offers Open Quickstart here. A Space with nothing in it offers it
 * once, in the empty-Space panel; deciding by "has content" (known as soon as the board is read) rather than by "empty"
 * (known only after the processing summary) keeps the link from showing and then vanishing.
 */
export function ActivityModule({ loading, feed, withAction, keyNames = NO_NAMES }: {
  readonly loading: boolean
  readonly feed: readonly FeedItem[]
  readonly withAction: boolean
  /** Key names by key id, to say which key made a request. */
  readonly keyNames?: ReadonlyMap<string, string>
}) {
  const { t } = useI18n()
  const status = loading
    ? LOADING
    : feed.length === 0
      ? { kind: "empty" as const, title: t("activity.empty"), body: t("activity.empty.body"), action: withAction && edition.hasRoute("/quickstart") ? <NextLink href="/quickstart">{t("activity.empty.action")}</NextLink> : undefined }
      : READY
  return (
    <ModuleFrame
      id="activity" title={t("activity.title")} className="activity-section" status={status} skeleton={SKELETON}
      action={edition.hasRoute("/logs") ? <AppLink href="/logs" className="module-link">{t("activity.all")}</AppLink> : undefined}
    >
      <ul className="activity">{feed.map((item) => <ActivityRow key={item.key} item={item} keyNames={keyNames} />)}</ul>
    </ModuleFrame>
  )
}

const NO_NAMES: ReadonlyMap<string, string> = new Map()
