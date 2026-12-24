import { useEffect, useMemo, useState } from "react"

import { edition } from "#edition"
import { createAccessApi, type Principal } from "./access-api.ts"
import type { Api, ApiKey, TeamMember } from "./api.ts"
import { buildDirectory, type Directory } from "./key-owners.ts"

/** The team's members (Mirabase Cloud), at most 1,000; `undefined` when the list cannot be read. */
async function teamMembers(api: Pick<Api, "listMembers">): Promise<readonly TeamMember[] | undefined> {
  try {
    const members: TeamMember[] = []
    let cursor: string | undefined
    do {
      const page = await api.listMembers(cursor)
      members.push(...page.data)
      cursor = page.next_cursor
    } while (cursor !== undefined && members.length < 1000)
    return members
  } catch {
    return undefined
  }
}

type People = {
  readonly members?: readonly TeamMember[] | undefined
  readonly principals?: readonly Principal[] | undefined
  /** Every key of the account, when the caller did not pass the list it already holds. */
  readonly keys?: readonly ApiKey[] | undefined
  readonly read: boolean
}

/**
 * The people and agents of the account, to name the principals on the Agents page and in Space access. Mirabase Cloud:
 * the team list (a console session cannot list principals). A self-hosted engine: the principals (no team there).
 * Agents are named by their keys: pass the key list when the page holds it, otherwise it is read here. Any part that
 * is refused is left out; the directory then knows less, and the engine still decides every action.
 */
export function useDirectory(api: Api, self: string | undefined, keys?: readonly ApiKey[]): { readonly directory: Directory; readonly read: boolean } {
  const [people, setPeople] = useState<People>({ read: false })
  const ownKeys = keys === undefined
  useEffect(() => {
    let live = true
    const access = createAccessApi(api)
    const keyRead = ownKeys ? access.keys().then((read) => read.items, () => undefined) : Promise.resolve(undefined)
    const peopleRead = edition.name === "local"
      ? access.principals().then((read) => ({ principals: read.items }), () => ({}))
      : teamMembers(api).then((members) => ({ members }))
    void Promise.all([peopleRead, keyRead]).then(([found, read]) => {
      if (live) setPeople({ ...found, ...(read === undefined ? {} : { keys: read }), read: true })
    })
    return () => { live = false }
  }, [api, ownKeys])
  const directory = useMemo(
    () => buildDirectory({ self: self ?? "", members: people.members, principals: people.principals, keys: keys ?? people.keys }),
    [keys, people, self],
  )
  return { directory, read: people.read }
}
