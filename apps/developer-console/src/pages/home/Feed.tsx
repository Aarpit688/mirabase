/**
 * Home's Activity: one feed of what changed in the Space (`feed-model.ts` folds it), and the read behind it. The read
 * is one page of files, one of memories in effect and one of replaced memories; the rail's counts and its changes
 * since the last visit come from the same pages. Owners and Admins also see what agents did, and the way to the
 * request log.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"

import type { Api } from "../../api.ts"
import { agentActionOf, isAgentWrite, requesterName, type AgentRequests } from "../../agent-activity.ts"
import { formatNumber, useI18n, useStrings } from "../../i18n.ts"
import { keptRead, keptWrite } from "../../kept.ts"
import { placeHref } from "../../routes.ts"
import type { Entry, Memory } from "../../space-data.ts"
import { tallyOf, tallyText } from "../../tally.ts"
import { useErrorText } from "../../ui.tsx"
import { onLinkClick, recordHref, spaceHref } from "../../x/open.ts"
import { shownPath } from "../../x/paths.ts"
import type { IconName } from "../../x/types.ts"
import { clockText, dateOfDay, dayOf, dayText, feedItems, foldedStates, momentText, type FeedRow } from "./feed-model.ts"
import { useOpenLabel } from "./open-label.ts"
import { HOME_STRINGS } from "./strings.ts"

export type FeedLists = {
  readonly entries: readonly Entry[]
  /** False when the Space has more files than the page read: what is counted from it is a lower bound. */
  readonly entriesComplete: boolean
  readonly memories: readonly Memory[]
  readonly memoriesComplete: boolean
  readonly superseded: readonly Memory[]
  /** Local edition: who last changed a file, by entry id. */
  readonly actors: ReadonlyMap<string, string> | undefined
  /** The last read failed: these are the lists of the read before it, and nothing counted from them is a total. */
  readonly stale?: boolean
}

export type FeedData =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly error: string }
  | ({ readonly state: "ready" } & FeedLists)

type FeedApi = Pick<Api, "more" | "spaceActivity">

/** Reads the three lists; in the local edition also who changed which file (a deployment that refuses it gives none). */
export async function readFeed(api: FeedApi, spaceId: string, withActors: boolean): Promise<FeedLists> {
  const [entries, memories, superseded, activity] = await Promise.all([
    api.more("entries", spaceId, undefined, 1),
    api.more("memories", spaceId, undefined, 1),
    api.more("superseded", spaceId, undefined, 1).catch(() => ({ items: [] as readonly Memory[] })),
    withActors ? api.spaceActivity(spaceId).catch(() => undefined) : Promise.resolve(undefined),
  ])
  let actors: Map<string, string> | undefined
  if (activity !== undefined) {
    const newest = new Map<string, string>()
    actors = new Map()
    for (const actor of activity.data) {
      const name = actor.display_name ?? undefined
      if (name === undefined || name === "") continue
      for (const file of actor.files) {
        if ((newest.get(file.entry_id) ?? "") >= file.changed_at) continue
        newest.set(file.entry_id, file.changed_at)
        actors.set(file.entry_id, name)
      }
    }
  }
  return {
    entries: entries.items, entriesComplete: entries.next === undefined,
    memories: memories.items, memoriesComplete: memories.next === undefined,
    superseded: superseded.items, actors,
  }
}

/** The feed's lists for a Space. What was read before in this tab is drawn at once; `tick` reads again. */
export function useFeed(api: FeedApi, spaceId: string | undefined, withActors: boolean, tick: number): FeedData {
  const errorText = useErrorText()
  const keptOf = (id: string | undefined): FeedData => (id === undefined ? undefined : keptRead<FeedData>(`home-feed:${id}`)) ?? { state: "loading" }
  const [found, setFound] = useState<{ readonly for: string | undefined; readonly data: FeedData }>(() => ({ for: spaceId, data: keptOf(spaceId) }))
  if (found.for !== spaceId) setFound({ for: spaceId, data: keptOf(spaceId) })
  useEffect(() => {
    if (spaceId === undefined) return undefined
    let stopped = false
    readFeed(api, spaceId, withActors).then((lists) => {
      const data: FeedData = { state: "ready", ...lists }
      keptWrite(`home-feed:${spaceId}`, data)
      if (!stopped) setFound({ for: spaceId, data })
    }, (caught: unknown) => {
      if (!stopped) setFound((now) => (now.for === spaceId && now.data.state === "ready" ? { for: spaceId, data: { ...now.data, stale: true } } : { for: spaceId, data: { state: "failed", error: errorText(caught) } }))
    })
    return () => { stopped = true }
  }, [api, spaceId, withActors, tick, errorText])
  return found.for === spaceId ? found.data : { state: "loading" }
}

const ROW_ICON: Readonly<Record<FeedRow["type"], IconName>> = { file: "file", files: "folder", memory: "memory", agent: "agent", readers: "agent" }

/** A sentence with one value set in mono (a path): the template is cut where the value goes. */
function withMono(template: string, value: ReactNode): ReactNode {
  const [before = "", after = ""] = template.split("\u0000")
  return <>{before}{value}{after}</>
}

export function Feed({ data, requests, reach, spaceId, manager, visit, canAdd, onUpload, memberNote, onRetry, onRetryRequests }: {
  readonly data: FeedData
  /** What agents did; `restricted` for a Member, who sees the feed without those rows. */
  readonly requests: AgentRequests
  /** The Spaces a key is limited to, by key id (`FeedInput.reach`). */
  readonly reach?: ReadonlyMap<string, readonly string[]> | undefined
  readonly spaceId: string
  readonly manager: boolean
  /** When the visit before this one ended. */
  readonly visit: string | undefined
  /** The person may add files here: an empty feed offers `Upload files`. */
  readonly canAdd: boolean
  readonly onUpload: () => void
  /** What an empty Space says to someone who cannot add to it. */
  readonly memberNote: string
  readonly onRetry: () => void
  readonly onRetryRequests: () => void
}) {
  const { t, language } = useI18n()
  const s = useStrings(HOME_STRINGS)
  const openLabel = useOpenLabel()
  const now = new Date()
  const items = useMemo(() => (data.state !== "ready" ? [] : feedItems({
    spaceId, entries: data.entries, memories: data.memories, superseded: data.superseded, actors: data.actors, visit,
    requests: requests.state === "ready" ? requests.rows : undefined, requestsFrom: requests.state === "ready" ? requests.from : undefined, reach,
    agentName: (row) => requesterName(row, language),
    isWrite: (row) => isAgentWrite(agentActionOf(row.route)),
  })), [data, requests, reach, spaceId, visit, language])
  const number = (n: number): string => formatNumber(n, language)
  const today = dayOf(now.toISOString())
  const yesterday = dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toISOString())

  const effectOfEntry = (entry: Entry): { readonly effect: string; readonly bad?: boolean } => {
    const { state, parsed } = entry.knowledge
    if (state === "failed") return { effect: t("state.failed"), bad: true }
    if (parsed !== undefined) return { effect: parsed.sheets !== undefined ? t("parsed.rows", { n: number(parsed.rows ?? 0) }) : t("parsed.passages", { n: number(parsed.passages) }) }
    return { effect: t(state === "indexed" ? "state.indexed" : state === "searchable" ? "state.searchable" : "state.readable") }
  }

  // Said only of a day that was read back to its start: an earlier request may have failed.
  const noErrors = (whole: boolean): string => (whole ? s("home.feed.noErrors") : "")
  const draw = (row: FeedRow): { readonly text: ReactNode; readonly effect: string; readonly bad?: boolean } => {
    switch (row.type) {
      case "file": {
        // A path is set in mono; an entry without a file (a note, a conversation) is named by its title, in words.
        const name = row.entry.file === null ? row.entry.title : shownPath(row.entry.file.path)
        const link = <a className={row.entry.file === null ? "x-home-feed-link" : "x-home-feed-link x-mono"} href={recordHref({ kind: "file", id: row.entry.id }, spaceId)} onClick={onLinkClick}>{name}</a>
        const key = row.actor === undefined ? (row.what === "added" ? "home.feed.added" : "home.feed.changed") : (row.what === "added" ? "home.feed.actorAdded" : "home.feed.actorChanged")
        return { text: withMono(s(key, { path: "\u0000", actor: row.actor ?? "" }), link), ...effectOfEntry(row.entry) }
      }
      case "files": {
        const states = foldedStates(row.entries)
        const folder = <a className="x-home-feed-link x-mono" href={`${spaceHref("/files", spaceId)}&path=${encodeURIComponent(row.folder === "/" ? "/" : `/${row.folder}`)}`} onClick={onLinkClick}>{row.folder}</a>
        return {
          text: withMono(s("home.feed.addedMany", { n: number(row.entries.length), folder: "\u0000" }), folder),
          effect: states.failed > 0 ? s("home.feed.failedCount", { n: number(states.failed) }) : states.processing > 0 ? s("home.feed.processing", { n: number(states.processing) }) : s("home.feed.allReady"),
          bad: states.failed > 0,
        }
      }
      case "memory": {
        const link = <a className="x-home-feed-link" href={recordHref({ kind: "memory", id: row.memory.id }, spaceId)} onClick={onLinkClick}>{row.memory.text}</a>
        const replaced = row.memory.supersedes !== undefined
        const effect = replaced
          ? (row.was === undefined ? "" : s("home.feed.was", { old: row.was }))
          : row.from === "conversation" ? s("home.feed.fromConversation") : row.from?.name === undefined ? "" : s("home.feed.from", { file: row.from.name })
        return { text: withMono(s(replaced ? "home.feed.replaced" : "home.feed.newMemory", { text: "\u0000" }), link), effect }
      }
      case "agent": {
        const count = (n: number): string => tallyText(tallyOf(n, row.whole), language)
        const values = { agent: "\u0000", n: count(row.writes), m: count(row.requests - row.writes) }
        const template = !row.counted ? s(row.writes === 0 ? "home.feed.madeSome" : "home.feed.wroteSome", { agent: "\u0000" })
          : row.writes === 0 ? s("home.feed.made", { agent: "\u0000", n: count(row.requests) })
          : row.writes === row.requests ? s("home.feed.wrote", values) : s("home.feed.wroteAndMade", values)
        // The log can be filtered by a key; an agent a person signed in to has none, and its name is text.
        const name = row.keyId === undefined ? <strong className="x-home-feed-agent">{row.agent}</strong>
          : <a className="x-home-feed-link x-home-feed-agent" href={placeHref("activity", { agent: row.keyId, range: dayOf(row.at) === today ? undefined : now.getTime() - Date.parse(row.at) < 7 * 86_400_000 ? "7d" : "all" })} onClick={onLinkClick}>{row.agent}</a>
        return {
          text: withMono(template, name),
          effect: row.failed > 0 ? (row.counted ? s("home.feed.failedCount", { n: count(row.failed) }) : s("home.feed.failedSome"))
            : row.rateLimited > 0 ? (row.counted ? s("home.feed.rateLimited", { n: count(row.rateLimited) }) : s("home.feed.rateLimitedSome")) : noErrors(row.whole),
          bad: row.failed > 0 || row.rateLimited > 0,
        }
      }
      case "readers":
        return { text: s("home.feed.readers", { a: number(row.agents), n: tallyText(tallyOf(row.requests, row.whole), language) }), effect: noErrors(row.whole) }
    }
  }

  return (
    <section className="x-home-block" data-block="activity" aria-labelledby="x-home-activity">
      <div className="x-home-head">
        <h2 id="x-home-activity" className="x-lab">{s("home.activity")}</h2>
        <span className="x-spacer" />
        {manager && <a className="x-link" href={placeHref("activity")} onClick={onLinkClick}>{openLabel("activity")}</a>}
      </div>
      {data.state === "loading" && (
        <div className="x-home-feed" aria-busy="true" aria-label={t("common.loading")}>
          {[0, 1, 2, 3, 4, 5].map((row) => <div key={row} className="x-home-feed-row" data-skeleton="true"><span className="skeleton" /></div>)}
        </div>
      )}
      {data.state === "failed" && (
        <p className="x-home-state" role="alert">
          <span>{s("home.feed.error")} {data.error}</span>
          <button type="button" className="x-button" data-size="small" onClick={onRetry}>{t("common.retry")}</button>
        </p>
      )}
      {data.state === "ready" && items.length === 0 && (
        <p className="x-home-state">
          <span>{canAdd ? s("home.feed.empty") : data.entries.length === 0 ? memberNote : s("home.feed.empty")}</span>
          {canAdd && <button type="button" className="x-button" data-size="small" onClick={onUpload}><i className="x-icon" data-icon="upload" data-size="10" aria-hidden="true" />{t("x.uploadFiles")}</button>}
        </p>
      )}
      {data.state === "ready" && items.length > 0 && (
        <ol className="x-home-feed" data-testid="feed">
          {items.map((item) => {
            if (item.type === "day") {
              const date = dateOfDay(item.day)
              const text = item.day === today ? s("home.today", { date: dayText(date, now, language) })
                : item.day === yesterday ? s("home.yesterday") : dayText(date, now, language)
              return <li key={item.key} className="x-home-day"><h3>{text}</h3></li>
            }
            if (item.type === "visit") {
              return <li key={item.key} className="x-home-visit" data-testid="visit-line"><span>{s("home.visit")} · {momentText(item.at, now, language)}</span></li>
            }
            const { text, effect, bad } = draw(item.row)
            return (
              <li key={item.key} className="x-home-feed-row" data-type={item.row.type}>
                <time className="x-home-feed-time" dateTime={item.row.at}>{clockText(item.row.at, language)}</time>
                <i className="x-icon" data-icon={ROW_ICON[item.row.type]} data-size="12" aria-hidden="true" />
                <span className="x-home-feed-text">{text}</span>
                <span className="x-home-feed-effect" data-tone={bad === true ? "bad" : undefined} title={effect}>{effect}</span>
              </li>
            )
          })}
        </ol>
      )}
      {manager && requests.state === "failed" && data.state === "ready" && (
        <p className="x-home-partial">
          <span>{s("home.feed.partial")}</span>
          <button type="button" className="x-button x-home-bare" data-size="small" onClick={onRetryRequests}>{t("common.retry")}</button>
        </p>
      )}
    </section>
  )
}
