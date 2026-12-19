import type { LazyLanguage, LocaleFile } from "../i18n.ts"

// What `#locales` is in the browser (the `browser` condition in `package.json`, which Vite's client build sets): no
// language but English is in the script of the first screen, and each of the others is a chunk of its own, read when
// the console is first shown in it (`loadLanguage` in `i18n.ts`). `scripts/bundle-budget.mjs` measures the first
// screen; `i18n-parity.test.ts` checks that nothing else imports a language's file.

/** The languages already here when the page starts: none. */
export const bundled: { readonly [language in LazyLanguage]?: LocaleFile } = {}

// One `import()` per language, each naming its file, so the bundler makes one chunk of each. Written without
// `with { type: "json" }`: the bundler reads JSON by its extension, and with the attribute it leaves the address as
// `./zh.json`, which the built console does not have (`i18n-loader.test.ts` builds the console and checks).
const files: Readonly<Record<LazyLanguage, () => Promise<{ readonly default: LocaleFile }>>> = {
  zh: () => import("./zh.json"),
  es: () => import("./es.json"),
}

/** Reads a language's file. Rejects when the chunk cannot be fetched (offline, a tab opened before an update). */
export async function readLocale(language: LazyLanguage): Promise<LocaleFile> {
  return (await files[language]()).default
}
