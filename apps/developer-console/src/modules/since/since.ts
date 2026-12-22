/**
 * What happened between the last visit and this one, from what the Overview has read: which agents worked and what they
 * did, the files and memories that were added. `SinceModule.tsx` draws it.
 */
import { agentActionOf, isAgentWrite, requesterName, type AgentRequests } from "../../agent-activity.ts"
import type { Language } from "../../i18n.ts"
import type { Entry, Memory } from "../../space-data.ts"
import type { Tally } from "../../tally.ts"

/** Rows named per column; the count says how many there are. */
export const SINCE_ROWS = 3

export type SinceAgent = {
  readonly id: string
  readonly name: string
  readonly keyId: string | undefined
  readonly requests: number
  readonly writes: number
}

export type SinceSummary = {
  readonly agents: readonly SinceAgent[]
  /** Not every request since then was read: the agents' figures are lower bounds. */
  readonly agentsPartial: boolean
  readonly files: { readonly tally: Tally; readonly newest: readonly Entry[] }
  readonly memories: { readonly tally: Tally; readonly newest: readonly Memory[] }
}

export function sinceSummary(input: {
  /** After this time… */
  readonly after: string
  /** …and up to the start of this visit: what the person does here now is not news to them. */
  readonly until: string
  readonly requests: AgentRequests
  readonly entries: readonly Entry[]
  readonly entriesComplete: boolean
  readonly memories: readonly Memory[]
  readonly memoriesComplete: boolean
  readonly language: Language
}): SinceSummary | undefined {
  const after = Date.parse(input.after)
  const until = Date.parse(input.until)
  const within = (at: string): boolean => {
    const time = Date.parse(at)
    return time > after && time <= until
  }
  const newestFirst = <T extends { readonly created_at: string }>(items: readonly T[]): readonly T[] =>
    items.filter((item) => within(item.created_at)).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const files = newestFirst(input.entries.filter((entry) => entry.file !== null))
  const memories = newestFirst(input.memories.filter((memory) => memory.status === "confirmed" || memory.status === "candidate"))

  const agents = new Map<string, SinceAgent>()
  const rows = input.requests.state === "ready" ? input.requests.rows : []
  for (const row of rows) {
    if (row.status >= 400 || !within(row.created_at)) continue
    const name = requesterName(row, input.language)
    const id = `${row.key_id ?? row.principal_id}\u0000${name}`
    const seen = agents.get(id) ?? { id, name, keyId: row.key_id, requests: 0, writes: 0 }
    agents.set(id, { ...seen, requests: seen.requests + 1, writes: seen.writes + (isAgentWrite(agentActionOf(row.route)) ? 1 : 0) })
  }
  if (files.length === 0 && memories.length === 0 && agents.size === 0) return undefined
  // A list that was not read to its end holds what changed last: once it reaches back past `after`, all that is new is in it.
  const tally = (found: number, items: readonly { readonly updated_at: string }[], complete: boolean): Tally =>
    ({ n: found, exact: complete || items.some((item) => Date.parse(item.updated_at) <= after) })
  return {
    agents: [...agents.values()].sort((a, b) => b.requests - a.requests || a.name.localeCompare(b.name)),
    agentsPartial: input.requests.state === "ready" && input.requests.from !== undefined && Date.parse(input.requests.from) > after,
    files: { tally: tally(files.length, input.entries, input.entriesComplete), newest: files.slice(0, SINCE_ROWS) },
    memories: { tally: tally(memories.length, input.memories, input.memoriesComplete), newest: memories.slice(0, SINCE_ROWS) },
  }
}
