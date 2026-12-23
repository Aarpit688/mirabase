import { useI18n } from "../i18n.ts"
import { tallyText, type Tally } from "../tally.ts"

export type TabItem = { readonly id: string; readonly label: string; readonly count?: Tally | undefined }

/** The id of a tab's button and of its panel, so a panel can name its tab (`aria-labelledby`). */
export function tabIds(name: string, id: string): { readonly tab: string; readonly panel: string } {
  return { tab: `${name}-tab-${id}`, panel: `${name}-panel-${id}` }
}

/**
 * A tab list: one tab stop, arrow keys move and choose, the current tab has the ink underline. `name` makes the ids
 * (`tabIds`); the caller draws the panel with `role="tabpanel"`.
 */
export function Tabs({ name, label, tabs, tab, onTab }: {
  readonly name: string
  readonly label: string
  readonly tabs: readonly TabItem[]
  readonly tab: string
  readonly onTab: (id: string) => void
}) {
  const { language } = useI18n()
  const to = (index: number) => {
    const next = tabs[(index + tabs.length) % tabs.length]
    if (next === undefined) return
    onTab(next.id)
    // The tab keeps its element when it becomes the current one, so the focus can move before the next render.
    document.getElementById(tabIds(name, next.id).tab)?.focus()
  }
  return (
    <div className="x-tabs" role="tablist" aria-label={label}>
      {tabs.map((item, index) => (
        <button
          key={item.id} type="button" role="tab" className="x-tab" id={tabIds(name, item.id).tab} aria-controls={tabIds(name, item.id).panel}
          aria-selected={item.id === tab} tabIndex={item.id === tab ? 0 : -1}
          onClick={() => { onTab(item.id) }}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") { event.preventDefault(); to(index + 1) }
            else if (event.key === "ArrowLeft") { event.preventDefault(); to(index - 1) }
            else if (event.key === "Home") { event.preventDefault(); to(0) }
            else if (event.key === "End") { event.preventDefault(); to(tabs.length - 1) }
          }}
        >
          {item.label}{item.count !== undefined && <span className="x-tab-count"> {tallyText(item.count, language)}</span>}
        </button>
      ))}
    </div>
  )
}
