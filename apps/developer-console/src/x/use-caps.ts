/**
 * What the person may do on the Space in view, for `VerbScope.caps`. Not in `x/registry.ts`: this file reads the
 * edition, which a pure test cannot load.
 */
import { useMemo } from "react"

import { edition } from "#edition"
import { useCapabilities } from "../actions.tsx"
import type { Api, Session, Space } from "../api.ts"
import { capsOf } from "./registry.ts"
import type { Capabilities } from "./types.ts"

/**
 * The capabilities of the session (one `whoami` read), the person's role and write root in `space`, and the edition's
 * switches. Until the read answers, and where it cannot, every capability counts as held: verbs are drawn at once and
 * the server decides.
 */
export function useCaps(api: Api, session: Pick<Session, "role">, space: Pick<Space, "access_role" | "write_root"> | undefined): Capabilities {
  const granted = useCapabilities(api)
  return useMemo(() => capsOf(session, granted, edition, space), [session, granted, space])
}
