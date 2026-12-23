/**
 * The check every `<folder>/strings.ts` passes, for the piece's own test:
 * `assert.deepEqual(stringsProblems(FILES_STRINGS), [])`. The same rules as the big table: the same keys in English,
 * Chinese and Spanish, no empty text, the same variables.
 */
type Tables = Readonly<Record<string, Readonly<Record<string, string>>>>

/** The variables a text fills in: `{name}` and the counted `{n|one|other}`, by name. */
function variables(text: string, counted: boolean): readonly string[] {
  const pattern = counted ? /\{(\w+)(?:\|[^}]*)?\}/gu : /\{(\w+)\}/gu
  return [...new Set([...text.matchAll(pattern)].map((match) => match[1] ?? ""))].sort()
}

export function stringsProblems(tables: Tables): readonly string[] {
  const english = tables["en"] ?? {}
  const problems: string[] = []
  for (const [language, table] of Object.entries(tables)) {
    for (const key of Object.keys(english)) {
      const text = table[key]
      if (text === undefined || text.trim() === "") { problems.push(`${language}: ${key} is missing`); continue }
      if (language === "en") continue
      // A variable English only counts by may be left out where the language needs no plural there.
      const own = variables(text, true)
      const missing = variables(english[key] ?? "", false).filter((name) => !own.includes(name))
      const unknown = own.filter((name) => !variables(english[key] ?? "", true).includes(name))
      if (missing.length > 0 || unknown.length > 0) problems.push(`${language}: ${key} variables differ (missing ${missing.join(",")}; unknown ${unknown.join(",")})`)
    }
    for (const key of Object.keys(table)) if (!(key in english)) problems.push(`${language}: ${key} is not in English`)
  }
  return problems
}
