/** The names of who sent a request, or changed something, in the words of the page. */
import { useCallback, useEffect, useMemo, useState } from "react"

import type { Api, Session } from "../../api.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import type { RequestLog } from "../../observe/types.ts"
import { peopleOf } from "../../people.ts"
import type { AgentSource } from "../agents/contract.ts"
import { rowName } from "../agents/sources.ts"
import { whoOf, type Who } from "./activity-model.ts"
import { ACTIVITY_STRINGS } from "./strings.ts"

export type Words = {
  readonly icon: Who["icon"]
  /** `Claude Code`, `You`. */
  readonly name: string
  /** What stands after it: the person of an agent, or `Console`. */
  readonly after: string | undefined
  /** The person alone, for the export. */
  readonly person: string | undefined
  readonly who: Who
}

/** Names by principal. Read once, and only when something on the page needs the name of another person. */
export function usePeople(api: Api, self: string, needed: boolean): ReadonlyMap<string, string> {
  const s = useStrings(ACTIVITY_STRINGS)
  const you = s("you")
  const alone = useMemo(() => new Map([[self, you]]), [self, you])
  const [read, setRead] = useState<ReadonlyMap<string, string> | undefined>(undefined)
  useEffect(() => {
    if (!needed) return
    let live = true
    void peopleOf(api, self, you).then(({ names }) => { if (live) setRead(names) })
    return () => { live = false }
  }, [api, self, you, needed])
  return read ?? alone
}

export function useWho(session: Pick<Session, "principal_id">, sources: readonly AgentSource[], people: ReadonlyMap<string, string>): (log: RequestLog) => Words {
  const s = useStrings(ACTIVITY_STRINGS)
  const { language } = useI18n()
  return useCallback((log) => {
    const who = whoOf(log, sources, people)
    const person = who.personId === session.principal_id ? s("you") : who.person
    if (who.console) return { icon: who.icon, name: person ?? s("someone"), after: s("console"), person: person ?? who.personId, who }
    return { icon: who.icon, name: rowName({ name: who.name ?? "" }, language), after: person, person, who }
  }, [session.principal_id, sources, people, s, language])
}
