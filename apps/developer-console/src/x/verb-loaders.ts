/**
 * Where the verbs of each kind are written: the `verbs.ts` of the kind's page, read on first use from any page (a
 * memory opened from a file's Learned tab, Y / N on Home, the palette). Types only come from the registry, so the two
 * files do not load each other.
 */
import type { OpenKind } from "./open.ts"
import type { Verb } from "./registry.ts"

export const VERB_LOADERS: Readonly<Partial<Record<OpenKind, () => Promise<readonly Verb<never>[]>>>> = {
  file: () => import("../pages/files/verbs.ts").then((module) => module.FILE_VERBS),
  memory: () => import("../pages/memory/verbs.ts").then((module) => module.MEMORY_VERBS),
  fact: () => import("../pages/knowledge/verbs.ts").then((module) => module.FACT_VERBS),
  table: () => import("../pages/knowledge/verbs.ts").then((module) => module.TABLE_VERBS),
  agent: () => import("../pages/agents/verbs.ts").then((module) => module.AGENT_VERBS),
  key: () => import("../pages/agents/verbs.ts").then((module) => module.KEY_VERBS),
  request: () => import("../pages/activity/verbs.ts").then((module) => module.REQUEST_VERBS),
}
