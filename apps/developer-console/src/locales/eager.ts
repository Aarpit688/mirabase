import type { LazyLanguage, LocaleFile } from "../i18n.ts"
import es from "./es.json" with { type: "json" }
import zh from "./zh.json" with { type: "json" }

// What `#locales` is outside the browser (`package.json`): every language is here from the start, so tests and
// scripts translate into any of them without waiting. The browser gets `lazy.ts`.

/** The languages already here when the module is read: all of them. */
export const bundled: { readonly [language in LazyLanguage]?: LocaleFile } = { zh, es }

/** Reads a language's file. */
export function readLocale(language: LazyLanguage): Promise<LocaleFile> {
  return Promise.resolve({ zh, es }[language])
}
