import { useEffect, useMemo, useState } from "react"

import type { Api } from "./api.ts"
import { keptRead, keptWrite } from "./kept.ts"
import { KNOWLEDGE_MAP_FEATURE, knowledgeApi, type KnowledgeMap } from "./knowledge-api.ts"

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
