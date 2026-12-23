/**
 * Home's rail: the Space as its four layers, each a link with its true count, and Continue, the records last opened.
 * A count that is not known is `–`; one that was not read to its end, or whose last read failed, is a lower bound
 * (`100+`). Memory counts what is in effect, the number its page shows; what waits for a review stands beside it.
 * Context counts requests, for Owners and Admins. They are the account's: neither the request log nor the usage
 * counters say which Space a search was for, so an account with several Spaces is told that they are of all of them.
 */
import { useEffect, useMemo, useState } from "react"

import type { Api, Space } from "../../api.ts"
import { useWeekRequests } from "../../agent-activity.ts"
import { formatNumber, useI18n, useStrings } from "../../i18n.ts"
import { keptRead, keptWrite } from "../../kept.ts"
import { knowledgeApi } from "../../knowledge-api.ts"
import { mapCount } from "../../knowledge-model.ts"
import { useKnowledgeMap } from "../../knowledge-map.ts"
import { isItem, readItemCounts } from "../../item-count.ts"
import { lifeStateOf } from "../../layers/memory-life.ts"
import { dropRecent, recent, type RecentEntry } from "../../shell/store.ts"
import type { Memory } from "../../space-data.ts"
import { atLeast, tallyOf, tallyText, type Tally } from "../../tally.ts"
import { ageText } from "../../time.ts"
import { onLinkClick, recordHref, spaceHref } from "../../x/open.ts"
import { fileName } from "../../x/paths.ts"
import type { IconName } from "../../x/types.ts"
import type { FeedData } from "./Feed.tsx"
import { HOME_STRINGS } from "./strings.ts"

export const CONTINUE_ROWS = 5
export const CONTINUE_ROWS_PHONE = 3

/**
 * The items of a Space whose first page here was not the whole list (`wanted`), counted as the Files page counts them
 * (`item-count.ts`); `undefined` until read. A count read earlier in this tab is drawn meanwhile, and stays as a lower
 * bound when the read fails.
 */
function useItemCount(api: Pick<Api, "more">, spaceId: string, tick: number, wanted: boolean): Tally | undefined {
  const keptOf = (id: string): Tally | undefined => keptRead<Tally>(`home-items:${id}`)
  const [found, setFound] = useState<{ readonly for: string; readonly count: Tally | undefined }>(() => ({ for: spaceId, count: keptOf(spaceId) }))
  if (found.for !== spaceId) setFound({ for: spaceId, count: keptOf(spaceId) })
  useEffect(() => {
    if (!wanted) return
    let stopped = false
    readItemCounts(api, spaceId).then(({ items }) => {
      keptWrite(`home-items:${spaceId}`, items)
      if (!stopped) setFound({ for: spaceId, count: items })
    }, () => {
      if (!stopped) setFound((now) => (now.for === spaceId && now.count !== undefined ? { for: spaceId, count: atLeast(now.count.n) } : now))
    })
    return () => { stopped = true }
  }, [api, spaceId, tick, wanted])
  return found.for === spaceId ? found.count : undefined
}

/** The memories agents rely on now: not those to review, set aside, replaced or forgotten. */
const inEffect = (memory: Memory): boolean => lifeStateOf(memory) === "in_effect"

/** What changed after `since`, from the pages Home read: lower bounds when a page was not the whole list. */
export function changesSince(feed: FeedData, since: string | undefined): { readonly files: Tally; readonly memories: Tally; readonly replaced: Tally } | undefined {
  if (feed.state !== "ready" || since === undefined) return undefined
  const files = feed.entries.filter((entry) => entry.created_at > since && isItem(entry)).length
  const fresh = feed.memories.filter((memory) => memory.created_at > since && inEffect(memory))
  const replaced = fresh.filter((memory) => memory.supersedes !== undefined).length
  return {
    files: tallyOf(files, feed.entriesComplete && feed.stale !== true),
    memories: tallyOf(fresh.length - replaced, feed.memoriesComplete && feed.stale !== true),
    replaced: tallyOf(replaced, feed.memoriesComplete && feed.stale !== true),
  }
}

export function SpaceRail({ api, space, spaces, features, feed, review, since, requests, agentsOnly, hints, tick }: {
  readonly api: Api
  readonly space: Space
  /** How many Spaces the account has; `undefined` until read. */
  readonly spaces: number | undefined
  readonly features: ReadonlySet<string> | undefined
  readonly feed: FeedData
  /** The memories of this Space that wait for a review, as the sidebar counts them; `undefined` until read. */
  readonly review: Tally | undefined
  /** When the visit before this one ended; `undefined` on a first visit: no changes are named. */
  readonly since: string | undefined
  /** The person may see the account's requests (Owners and Admins, where the counters hold only agents' requests). */
  readonly requests: boolean
  /** This console adds no content: files come from agents and keys, and the Files row says so in a new Space. */
  readonly agentsOnly: boolean
  /** A new Space: each layer says what it is instead of what changed. */
  readonly hints: boolean
  readonly tick: number
}) {
  const { t, language } = useI18n()
  const s = useStrings(HOME_STRINGS)
  const { map } = useKnowledgeMap(api, space.id, features)
  const week = useWeekRequests(api, requests && !hints, tick)
  const ready = feed.state === "ready" ? feed : undefined
  const counted = useItemCount(api, space.id, tick, ready?.entriesComplete === false)
  const text = (tally: Tally | undefined): string => (tally === undefined ? "–" : tallyText(tally, language))
  // The number the Files page shows: from the page Home read when that was the whole list, else counted as Files does.
  const listed = ready === undefined ? undefined : tallyOf(ready.entries.filter(isItem).length, ready.entriesComplete && ready.stale !== true)
  const files = text(ready === undefined || ready.entriesComplete ? listed : counted ?? listed)
  const facts = map === undefined ? "–" : mapCount(map, "facts.count", map.facts.count, language)
  const memories = text(ready === undefined ? undefined : tallyOf(ready.memories.filter(inEffect).length, ready.memoriesComplete && ready.stale !== true))
  const changes = hints ? undefined : changesSince(feed, since)
  const toReview = review !== undefined && review.n > 0
  const memorySide = [
    toReview ? s("home.rail.review", { n: text(review) }) : "",
    changes !== undefined && changes.memories.n > 0 ? s("home.rail.newMemories", { n: text(changes.memories) }) : "",
    // The row has room for two notes; the feed beside it names every memory that was updated.
    changes !== undefined && changes.replaced.n > 0 && !toReview ? s("home.rail.replaced", { n: text(changes.replaced) }) : "",
  ].filter((part) => part !== "").join(" · ")
  const rows: readonly { readonly id: string; readonly icon: IconName; readonly name: string; readonly href: string; readonly value: string; readonly unit?: string; readonly side: string }[] = [
    {
      id: "files", icon: "file", name: t("nav.files"), href: spaceHref("/files", space.id), value: files,
      side: hints ? s(agentsOnly ? "home.rail.hint.filesAgents" : "home.rail.hint.files") : changes !== undefined && changes.files.n > 0 ? s("home.rail.newFiles", { n: text(changes.files) }) : "",
    },
    {
      id: "knowledge", icon: "knowledge", name: t("nav.knowledge"), href: spaceHref("/knowledge", space.id), value: facts,
      ...(map === undefined || hints ? {} : { unit: s("home.rail.facts", { n: map.facts.count }) }), side: hints ? s("home.rail.hint.knowledge") : "",
    },
    { id: "memory", icon: "memory", name: t("nav.memory"), href: spaceHref("/memory", space.id), value: memories, side: hints ? s("home.rail.hint.memory") : memorySide },
    {
      id: "context", icon: "context", name: t("nav.context"), href: spaceHref("/context", space.id), value: hints ? "–" : week === undefined ? "" : formatNumber(week, language),
      ...(week === undefined || hints ? {} : { unit: s("home.rail.requests", { n: week }) }),
      side: hints ? s("home.rail.hint.context") : week === undefined ? "" : s(spaces === 1 ? "home.rail.week" : "home.rail.weekAll"),
    },
  ]
  return (
    <section className="x-home-block" data-block="space" aria-labelledby="x-home-space">
      <div className="x-home-head"><h2 id="x-home-space" className="x-lab">{space.name}</h2></div>
      <ul className="x-home-spine">
        {rows.map((row) => (
          <li key={row.id}>
            <a className="x-home-spine-row" data-row={row.id} href={row.href} onClick={onLinkClick}>
              <i className="x-icon" data-icon={row.icon} aria-hidden="true" />
              <span className="x-home-spine-name">{row.name}</span>
              <span className="x-home-spine-value">{row.value}{row.unit !== undefined && <small> {row.unit}</small>}</span>
              <span className="x-home-spine-side">{row.side}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

const KIND_ICON: Readonly<Record<RecentEntry["kind"], IconName>> = {
  file: "file", fact: "fact", table: "table", memory: "memory", agent: "agent", key: "key", request: "request", space: "space", person: "person", profile: "profile",
}

type Named = { readonly name: string } | { readonly gone: true }

/** The name of an opened record, read once and kept for the tab. `gone`: the record answers 404. */
async function readName(api: Api, entry: RecentEntry): Promise<Named | undefined> {
  const kept = keptRead<Named>(`home-name:${entry.kind}:${entry.id}`)
  if (kept !== undefined) return kept
  try {
    let name: string | undefined
    if (entry.kind === "file") {
      const file = await api.entry(entry.id)
      name = file.file === null ? file.title : fileName(file.file.path)
    } else if (entry.kind === "memory") name = (await api.memory(entry.id)).text
    else if (entry.kind === "fact") name = (await knowledgeApi(api).fact(entry.id)).text
    else if (entry.kind === "table") {
      const table = await knowledgeApi(api).table(entry.id)
      name = table.sheet ?? (table.path === undefined ? undefined : fileName(table.path))
    }
    if (name === undefined || name === "") return undefined
    const found: Named = { name }
    keptWrite(`home-name:${entry.kind}:${entry.id}`, found)
    return found
  } catch (caught) {
    const status = (caught as { readonly status?: unknown } | null)?.status
    if (status !== 404) return undefined
    const found: Named = { gone: true }
    keptWrite(`home-name:${entry.kind}:${entry.id}`, found)
    return found
  }
}

/** The records of this Space last opened, newest first; the first `max` are drawn (and only those are read). */
export function continueRows(all: readonly RecentEntry[], spaceId: string, max: number): readonly RecentEntry[] {
  return all.filter((entry) => entry.space === undefined || entry.space === spaceId).slice(0, max)
}

export function Continue({ api, spaceId, max }: { readonly api: Api; readonly spaceId: string; readonly max: number }) {
  const { t, language } = useI18n()
  const s = useStrings(HOME_STRINGS)
  const [dropped, setDropped] = useState(0)
  // `dropped` counts the records that answered 404 and left the list: the next ones move up.
  const rows = useMemo(() => continueRows(recent(), spaceId, max), [spaceId, max, dropped])
  const [names, setNames] = useState<ReadonlyMap<string, string>>(() => new Map())
  const idOf = (entry: RecentEntry): string => `${entry.kind}:${entry.id}`
  useEffect(() => {
    let stopped = false
    for (const entry of rows) {
      void readName(api, entry).then((found) => {
        if (stopped) return
        // Unreadable now: the row says what kind of record it is, and the next visit asks again.
        if (found === undefined) setNames((now) => (now.has(idOf(entry)) ? now : new Map(now).set(idOf(entry), "")))
        else if ("gone" in found) {
          dropRecent(entry)
          setDropped((n) => n + 1)
        } else {
          setNames((now) => (now.get(idOf(entry)) === found.name ? now : new Map(now).set(idOf(entry), found.name)))
        }
      })
    }
    return () => { stopped = true }
  }, [api, rows])
  if (rows.length === 0) return null
  const now = new Date()
  return (
    <section className="x-home-block" data-block="continue" aria-labelledby="x-home-continue">
      <div className="x-home-head"><h2 id="x-home-continue" className="x-lab">{s("home.continue")}</h2></div>
      <ul className="x-home-continue" data-testid="continue">
        {rows.map((entry) => {
          const kept = keptRead<Named>(`home-name:${idOf(entry)}`)
          const name = names.get(idOf(entry)) ?? (kept !== undefined && "name" in kept ? kept.name : undefined)
          const readable = entry.kind === "file" || entry.kind === "memory" || entry.kind === "fact" || entry.kind === "table"
          return (
            <li key={idOf(entry)}>
              <a className="x-home-continue-row" href={recordHref({ kind: entry.kind, id: entry.id }, entry.space ?? spaceId)} onClick={onLinkClick}>
                <i className="x-icon" data-icon={KIND_ICON[entry.kind]} aria-hidden="true" />
                <span className="x-home-continue-name">
                  {name === undefined && readable ? <span className="skeleton" aria-label={t("common.loading")} /> : name === undefined || name === "" ? t(`x.kind.${entry.kind}`) : name}
                </span>
                <time dateTime={entry.time}>{ageText(entry.time, language, now)}</time>
              </a>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
