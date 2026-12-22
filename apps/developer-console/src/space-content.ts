import { useEffect, useState } from "react"

import type { Api } from "./api.ts"
import { keptRead, keptWrite } from "./kept.ts"
import { fromSpaceSummary, total, type ProcessingSummary } from "./processing.ts"

const keptTotal = (spaceId: string | undefined): number | undefined => {
  const kept = spaceId === undefined ? undefined : keptRead<ProcessingSummary>(`processing:${spaceId}`)
  return kept === undefined ? undefined : total(kept.counts)
}

/**
 * Whether a Space holds nothing at all, for the pages that do not read its content themselves (Context, Tasks, Request
 * logs): an empty Space gets the shared get-started state there, instead of a form or a list that can only come back
 * empty. The answer is the processing summary's, the one the Overview and Files keep for the tab, so a page opened after
 * them knows it from its first frame. `undefined` until it is known; a read that fails counts as "not empty", so the page
 * shows itself as usual.
 */
export function useBareSpace(api: Pick<Api, "spaceProcessing">, spaceId: string | undefined): boolean | undefined {
  const [found, setFound] = useState<{ readonly spaceId: string; readonly bare: boolean } | undefined>(undefined)
  useEffect(() => {
    // What is there does not go away by itself; what is missing may have arrived since it was last read.
    if (spaceId === undefined || (keptTotal(spaceId) ?? 0) > 0) return
    let live = true
    api.spaceProcessing(spaceId).then((body) => {
      if (!live) return
      const summary = fromSpaceSummary(body)
      if (summary !== undefined) keptWrite(`processing:${spaceId}`, summary)
      setFound({ spaceId, bare: summary !== undefined && total(summary.counts) === 0 })
    }, () => { if (live) setFound({ spaceId, bare: false }) })
    return () => { live = false }
  }, [api, spaceId])
  if (spaceId === undefined) return undefined
  if (found?.spaceId === spaceId) return found.bare
  const kept = keptTotal(spaceId)
  return kept === undefined ? undefined : kept === 0
}
