import { useEffect, useState } from "react"

import type { Api } from "../../api.ts"
import type { Tally } from "../../tally.ts"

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
