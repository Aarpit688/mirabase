import { useCallback } from "react"

import { localeTable, pluralize, tablesOf, useI18n, type Language } from "../i18n.ts"

/**
 * The names of what a request record holds: its mode, the stages of a retrieval, the endpoint and the client
 * (`logs.*`). Kept apart from `i18n.ts`, like `layers/strings.ts`, so that branches editing the big table do not
 * collide. A code without a name is looked up with a fallback.
 */
const en = {
  "logs.stage.embed": "Query embedding",
  "logs.stage.dense": "Semantic search",
  "logs.stage.fts": "Keyword search",
  "logs.stage.rerank": "Reranking",
  "logs.stage.rehydrate": "Permission check and read",
  "logs.stage.other": "Other stage",
  "logs.endpoint.search": "Search",
  "logs.endpoint.context": "Retrieve context",
  "logs.endpoint.answer": "Generate an answer",
  "logs.endpoint.listFiles": "List files",
  "logs.endpoint.writeFile": "Write a file",
  "logs.endpoint.ingest": "Import content",
  "logs.endpoint.entries": "List files in all Spaces",
  "logs.endpoint.memories": "List memories",
  "logs.endpoint.mcp": "MCP request",
  "logs.client.sdk-typescript": "TypeScript SDK",
  "logs.client.sdk-python": "Python SDK",
  "logs.client.cli": "CLI",
  "logs.client.mcp": "MCP client",
  "logs.client.console": "Console",
  "logs.client.curl": "curl",
  "logs.client.browser": "Browser",
  "logs.client.postman": "Postman",
  "logs.client.python": "Python",
  "logs.client.node": "Node.js",
  "logs.client.go": "Go",
  "logs.client.other": "Other",
  "logs.client.unknown": "Unknown",
} as const

export type ObserveKey = keyof typeof en

// Chinese and Spanish are the `observe` table of `locales/<language>.json` (`localeTable` in `i18n.ts`).

export type ObserveTranslate = (key: ObserveKey, values?: Readonly<Record<string, string | number>>) => string

export function observeTranslator(language: Language): ObserveTranslate {
  return (key, values = {}) =>
    Object.entries(values).reduce(
      (text, [name, value]) => pluralize(text, name, String(value)).replaceAll(`{${name}}`, String(value)),
      localeTable(language, "observe")?.[key] ?? en[key],
    )
}

/** Dynamic keys (stages, clients, endpoints): the fallback when there is no message. */
export function observeLookup(language: Language, key: string, fallback: string): string {
  return localeTable(language, "observe")?.[key] ?? (en as Readonly<Record<string, string>>)[key] ?? fallback
}

export function useObserveText(): { readonly o: ObserveTranslate; readonly language: Language; readonly lookupO: (key: string, fallback: string) => string } {
  const { language } = useI18n()
  const lookupO = useCallback((key: string, fallback: string) => observeLookup(language, key, fallback), [language])
  return { o: observeTranslator(language), language, lookupO }
}

/** The table in every language, for the tests that compare the languages. */
export const OBSERVE_STRINGS = tablesOf<ObserveKey>("observe", en)
