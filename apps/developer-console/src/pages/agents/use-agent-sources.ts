/**
 * The rows of the Agents page for a component: the edition's read, or the shared one. Not in `sources.ts`: this file
 * reads the edition, which a pure test cannot load. Activity uses it too, to name the agent of a request.
 */
import { useCallback, useEffect, useRef, useState } from "react"

import { edition } from "#edition"
import type { Api, Session } from "../../api.ts"
import type { AgentSourcesRead } from "./contract.ts"

export type AgentSourcesState =
  | { readonly state: "reading" }
  | { readonly state: "ready"; readonly read: AgentSourcesRead }
  | { readonly state: "failed"; readonly error: unknown }

async function readRows(api: Api, session: Session): Promise<AgentSourcesRead> {
  if (edition.agentSources !== undefined) return edition.agentSources({ api, session })
  const { readAgentSources } = await import("./sources.ts")
  return readAgentSources({ api, session }, { signIn: true })
}

/**
 * `reload` reads again and keeps what is on screen until the answer is there; it resolves with the new rows
 * (`undefined` when the read failed or a later one replaced it). `enabled: false` reads nothing.
 */
export function useAgentSources(api: Api, session: Session, enabled = true): AgentSourcesState & { readonly reload: () => Promise<AgentSourcesRead | undefined> } {
  const [state, setState] = useState<AgentSourcesState>({ state: "reading" })
  const turn = useRef(0)
  const reload = useCallback(async () => {
    const mine = ++turn.current
    try {
      const read = await readRows(api, session)
      if (mine !== turn.current) return undefined
      setState({ state: "ready", read })
      return read
    } catch (error) {
      if (mine === turn.current) setState((now) => (now.state === "ready" ? now : { state: "failed", error }))
      return undefined
    }
  }, [api, session])
  useEffect(() => {
    if (enabled) void reload()
    return () => { turn.current += 1 }
  }, [enabled, reload])
  return { ...state, reload }
}
