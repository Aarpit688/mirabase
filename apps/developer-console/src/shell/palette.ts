export type PaletteItem = {
  readonly id: string
  readonly group: string
  readonly label: string
  /** The label's language when it is not the page's (a language named in its own language). */
  readonly lang?: string | undefined
  readonly meta?: string | undefined
  readonly keywords: string
  readonly current?: boolean | undefined
  readonly run: () => void
}

export function filterPaletteItems(items: readonly PaletteItem[], query: string): readonly PaletteItem[] {
  const trimmed = query.trim().toLowerCase()
  if (trimmed === "") return items
  const tokens = trimmed.split(/\s+/u).filter(Boolean)
  return items
    .map((item) => {
      const label = item.label.toLowerCase()
      const keywords = item.keywords.toLowerCase()
      const group = item.group.toLowerCase()
      let score = 0
      for (const token of tokens) {
        if (label.startsWith(token)) score += 6
        else if (label.includes(token)) score += 4
        else if (keywords.includes(token)) score += 3
        else if (group.includes(token)) score += 1
        else return { item, score: -1 }
      }
      return { item, score }
    })
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item)
}
