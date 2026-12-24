/**
 * What the verbs of a request do (`VERBS.request` in `x/registry.ts`). Read on first use by `x/verb-loaders.ts`. All
 * of them open an address or copy an id: nothing on Activity changes a record.
 */
import type { RequestLog } from "../../observe/types.ts"
import { copyText } from "../../x/copy.ts"
import type { Verb } from "../../x/registry.ts"
import { agentHref } from "../agents/address.ts"
import { runHref } from "../context/address.ts"
import { RETRIEVAL_ROUTES } from "./activity-model.ts"
import { activityHref } from "./address.ts"

const first = (items: readonly RequestLog[], act: (log: RequestLog) => void): Promise<void> => {
  const [log] = items
  if (log !== undefined) act(log)
  return Promise.resolve()
}

/** A search, a context or an answer whose trace the log names: the Context page can read what is stored of it. */
const hasRun = (log: RequestLog): boolean => log.trace_id !== undefined && (RETRIEVAL_ROUTES as readonly string[]).includes(log.route)

/** A key's id is enough for both pages: they find the agent it belongs to (`rowOfRef` in `pages/agents/sources.ts`). */
export const REQUEST_VERBS: readonly Verb<RequestLog>[] = [
  { id: "openRun", label: "verb.openRun", foot: true, many: false, allowed: (_caps, log) => hasRun(log), run: (items, ctx) => first(items, (log) => { if (log.trace_id !== undefined) ctx.go(runHref([log.trace_id], log.space_id)) }) },
  { id: "openAgent", label: "verb.openAgent", foot: true, many: false, allowed: (_caps, log) => log.key_id !== undefined, run: (items, ctx) => first(items, (log) => { if (log.key_id !== undefined) ctx.go(agentHref({ kind: "key", id: log.key_id })) }) },
  { id: "filterAgent", label: "verb.filterAgent", many: false, allowed: (_caps, log) => log.key_id !== undefined, run: (items, ctx) => first(items, (log) => { if (log.key_id !== undefined) ctx.go(activityHref({ agent: { kind: "key", id: log.key_id } })) }) },
  { id: "copyRequestId", label: "verb.copyRequestId", many: false, allowed: () => true, run: async (items, ctx) => { if (items[0] !== undefined) await copyText(items[0].request_id, "id", ctx) } },
]
