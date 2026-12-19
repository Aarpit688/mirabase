import { useEffect, useMemo, useState } from "react"

import type { Api } from "../../api.ts"
import type { Board } from "../../board.tsx"
import { localeOf, type Language, type MessageKey, type Translate } from "../../i18n.ts"
import { keptRead, keptWrite } from "../../kept.ts"
import { KNOWLEDGE_MAP_FEATURE, knowledgeApi, type KnowledgeMap } from "../../knowledge-api.ts"
import { attentionCount, attentionTotal, mapCount } from "../../knowledge-model.ts"
import type { factsOf } from "../../processing.ts"
import { tallyText, type Tally } from "../../tally.ts"
import type { ChainCell } from "./ChainStrip.tsx"

const WEEK_MS = 7 * 86_400_000

export type ContextRequests =
  | { readonly state: "restricted" | "loading" | "failed" }
  | { readonly state: "ready"; readonly total: Tally; readonly failed: Tally }

/**
 * Context requests made with API keys in the last 7 days, and how many ended in a server error (request logs).
 * `restricted`: this role cannot read request logs, so nothing is asked. `tick` re-reads (the Refresh button).
 */
export function useContextRequests(api: Api, manages: boolean, tick: number): ContextRequests {
  const [found, setFound] = useState<ContextRequests>({ state: manages ? "loading" : "restricted" })
  useEffect(() => {
    if (!manages) {
      setFound({ state: "restricted" })
      return
    }
    let stopped = false
    const since = new Date(Date.now() - WEEK_MS).toISOString()
    const filters = { route: "POST /v2/retrieval/context", auth: "api_key" as const, since }
    Promise.all([api.requestLogs(filters), api.requestLogs({ ...filters, status_class: "5xx" })]).then(([all, failed]) => {
      if (stopped) return
      setFound({
        state: "ready",
        total: { n: all.data.length, exact: all.next_cursor === undefined },
        failed: { n: failed.data.length, exact: failed.next_cursor === undefined },
      })
    }, () => { if (!stopped) setFound({ state: "failed" }) })
    return () => { stopped = true }
  }, [api, manages, tick])
  return found
}

/**
 * The knowledge map of the Space, where the deployment has it and this session may read it. `pending` while it is
 * being read for the first time: the Knowledge cell then waits for its own number instead of showing the searchable
 * count and swapping it for the fact count a moment later. A Space opened before in
 * this tab draws its last map at once.
 */
export type KnowledgeMapState = { readonly map: KnowledgeMap | undefined; readonly pending: boolean }

export function useKnowledgeMap(api: Api, spaceId: string | undefined, features: ReadonlySet<string> | undefined): KnowledgeMapState {
  const client = useMemo(() => knowledgeApi(api), [api])
  const on = features?.has(KNOWLEDGE_MAP_FEATURE) === true
  const keptMap = (id: string | undefined) => (id === undefined ? undefined : keptRead<KnowledgeMap>(`map:${id}`))
  const [state, setState] = useState<{ readonly for: string | undefined; readonly map: KnowledgeMap | undefined; readonly done: boolean }>(
    () => ({ for: spaceId, map: keptMap(spaceId), done: keptMap(spaceId) !== undefined }),
  )
  if (state.for !== spaceId) setState({ for: spaceId, map: keptMap(spaceId), done: keptMap(spaceId) !== undefined })
  useEffect(() => {
    if (!on || spaceId === undefined) return
    let stopped = false
    client.map(spaceId).then((found) => {
      keptWrite(`map:${spaceId}`, found)
      if (!stopped) setState({ for: spaceId, map: found, done: true })
    }, () => {
      if (!stopped) setState((now) => ({ ...now, for: spaceId, done: true }))
    })
    return () => { stopped = true }
  }, [client, spaceId, on])
  // The feature list is read at boot (`prefetchFeatures`), so it is known here; unknown counts as off, as before.
  const pending = on && spaceId !== undefined && !state.done
  return { map: on && state.for === spaceId ? state.map : undefined, pending }
}

/** Where the Memory page lists the candidates (its `?status=` state chip). */
export const CANDIDATES_HREF = "/memory?status=candidate"
/** Request logs filtered to the failed context retrievals of the last 7 days (`filtersFromQuery` reads all three). */
export const FAILED_CONTEXT_HREF = "/logs?range=7d&status=5xx&route=retrieval.context"

/**
 * The four cells of the chain: files, knowledge, memory, context. Each is one number and, where it applies, one count of
 * what needs attention (left out when there is none); a number not known yet is pending, one this role cannot read
 * says who can.
 */
export function chainCells({ t, language, loading, facts, map, mapPending, board, requests }: {
  readonly t: Translate
  readonly language: Language
  readonly loading: boolean
  readonly facts: ReturnType<typeof factsOf>
  readonly map: KnowledgeMap | undefined
  /** The map is being read for the first time: the Knowledge cell waits for it. */
  readonly mapPending: boolean
  readonly board: Pick<Board, "inEffectTally" | "candidateTally">
  readonly requests: ContextRequests
}): readonly ChainCell[] {
  const attentionOf = (tally: Tally, key: MessageKey, href: string, alert: boolean, title?: string): ChainCell["attention"] =>
    tally.n === 0 ? undefined : { text: t(key, { n: tallyText(tally, language) }), href, alert, ...(title === undefined ? {} : { title }) }
  return [
    {
      layer: "files", href: "/files", unit: "chain.unit.files", value: loading ? undefined : tallyText(facts.total, language), pending: loading,
      attention: loading ? undefined : attentionOf(facts.failed, "chain.att.failed", "/files?state=failed", true),
    },
    map === undefined
      ? mapPending
        ? { layer: "knowledge", href: "/knowledge", unit: "chain.unit.facts", value: undefined, pending: true }
        : { layer: "knowledge", href: "/knowledge", unit: "chain.unit.searchable", value: loading ? undefined : tallyText(facts.searchable, language), pending: loading }
      : {
        layer: "knowledge", href: "/knowledge", unit: "chain.unit.facts", value: mapCount(map, "facts.count", map.facts.count, language),
        attention: attentionOf({ n: attentionTotal(map), exact: true }, "chain.att.attention", "/knowledge#kn-attention", false, attentionBreakdown(map, t, language)),
      },
    {
      layer: "memory", href: "/memory", unit: "chain.unit.inEffect", value: loading ? undefined : tallyText(board.inEffectTally, language), pending: loading,
      attention: loading ? undefined : attentionOf(board.candidateTally, "chain.att.review", CANDIDATES_HREF, false),
    },
    {
      layer: "context", href: "/context", unit: requests.state === "restricted" ? "chain.unit.restricted" : "chain.unit.requests",
      value: requests.state === "ready" ? tallyText(requests.total, language) : undefined, pending: requests.state === "loading",
      ...(requests.state === "ready" ? { attention: attentionOf(requests.failed, "chain.att.failed", FAILED_CONTEXT_HREF, true) } : {}),
    },
  ]
}

/** What the Knowledge cell's "to check" count is made of, for its tooltip: "Failed 2 · Duplicates 3". */
function attentionBreakdown(map: KnowledgeMap, t: Translate, language: Language): string {
  const parts: readonly (readonly [MessageKey, number])[] = [
    ["kn.att.failed", attentionCount(map, "failed")],
    ["kn.att.duplicate", attentionCount(map, "duplicate")],
    ["kn.att.superseded", attentionCount(map, "superseded")],
    ["kn.att.notExtracted", attentionCount(map, "not_extracted")],
  ]
  return parts.filter(([, n]) => n > 0).map(([key, n]) => `${t(key)} ${n.toLocaleString(localeOf(language))}`).join(" · ")
}
