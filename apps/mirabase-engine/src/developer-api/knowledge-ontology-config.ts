import { knowledgeMapEnabled } from "./knowledge-map-config.js"

type Env = Readonly<Record<string, string | undefined>>

/**
 * Deployment switch of the ontology layer (ontology design P0b, section 9):
 * `MIRABASE_KNOWLEDGE_ONTOLOGY` is `off` (default), `shadow` (extract and store typed knowledge, serve nothing from it)
 * or `on` (also serve it). It is part of the knowledge layer and depends on both switches below it: with the developer
 * API off the value is not read; with the developer API on it is checked (anything else fails at startup with a message
 * naming only the variable), and it takes effect only when `MIRABASE_KNOWLEDGE_MAP` is `on` too, otherwise it is `off`.
 *
 * What reads the mode: the Context Compiler's entity route (`on` only, `cloud-api/resources/developer-retrieval-routes.ts`
 * and the startup check in `engine.ts`). Extraction has no worker caller yet, so `shadow` behaves as `off` for now.
 */
export const KNOWLEDGE_ONTOLOGY_ENV = "MIRABASE_KNOWLEDGE_ONTOLOGY"

export const KNOWLEDGE_ONTOLOGY_MODES = ["off", "shadow", "on"] as const
export type KnowledgeOntologyMode = (typeof KNOWLEDGE_ONTOLOGY_MODES)[number]

/**
 * The mode; throws on a value that is not a mode (when the developer API is on). `off` when the developer API is off,
 * whatever the value, and `off` when the knowledge layer (`MIRABASE_KNOWLEDGE_MAP`) is not on.
 */
export function knowledgeOntologyMode(env: Env): KnowledgeOntologyMode {
  if (env["MIRABASE_DEVELOPER_API"]?.trim() !== "on") return "off"
  const value = env[KNOWLEDGE_ONTOLOGY_ENV]?.trim().toLowerCase() ?? ""
  if (value === "") return "off"
  const mode = KNOWLEDGE_ONTOLOGY_MODES.find((candidate) => candidate === value)
  if (mode === undefined) throw new Error(`${KNOWLEDGE_ONTOLOGY_ENV} is invalid; expected off, shadow or on`)
  return knowledgeMapEnabled(env) ? mode : "off"
}

export const CONTEXT_ENTITY_BUDGET_ENV = "MIRABASE_CONTEXT_ENTITY_BUDGET_MS"
export const CONTEXT_ENTITY_CONCURRENCY_ENV = "MIRABASE_CONTEXT_ENTITY_CONCURRENCY"

export type ContextEntityRouteConfig = {
  /** The deadline of the entity route in one context request, in milliseconds (default 150, 20 to 2000). */
  readonly budgetMs: number
  /** Entity routes running at once in this process (default 4, 1 to 64); one more is skipped, not queued. */
  readonly concurrency: number
}

function boundedInteger(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim() ?? ""
  if (raw === "") return fallback
  if (!/^\d{1,6}$/u.test(raw)) throw new Error(`${name} is invalid; expected an integer from ${String(min)} to ${String(max)}`)
  const value = Number(raw)
  if (value < min || value > max) throw new Error(`${name} is invalid; expected an integer from ${String(min)} to ${String(max)}`)
  return value
}

/**
 * Bounds of the Context Compiler's entity route (`recall/context-router/entity-route.ts`), read only when the ontology
 * mode is `on`. A value that is not an integer in range fails at startup with a message naming only the variable.
 */
export function contextEntityRouteConfig(env: Env): ContextEntityRouteConfig {
  return {
    budgetMs: boundedInteger(env, CONTEXT_ENTITY_BUDGET_ENV, 150, 20, 2000),
    concurrency: boundedInteger(env, CONTEXT_ENTITY_CONCURRENCY_ENV, 4, 1, 64),
  }
}
