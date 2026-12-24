import { useStrings } from "../i18n.ts"
import type { Tally } from "../tally.ts"
import { Menu, type MenuGroup } from "./Menu.tsx"
import { X_STRINGS } from "./strings.ts"

export type PickOption = { readonly id: string; readonly label: string; readonly count?: Tally | undefined }
/** The options of one filter (`type`, `state`); `label` heads them in a picker of several (`/ TYPE`). */
export type PickGroup = { readonly id: string; readonly label?: string | undefined; readonly options: readonly PickOption[] }

/**
 * A filter in force, drawn as a chip that removes it (`PDF ×`). When the chip goes, the focus goes to the control
 * before it in the bar (the picker), not to the page.
 */
export function FilterChip({ label, mono = false, onRemove }: { readonly label: string; readonly mono?: boolean; readonly onRemove: () => void }) {
  const s = useStrings(X_STRINGS)
  return (
    <button
      type="button" className="x-chip" data-on="true" aria-label={s("pick.remove", { name: label })}
      onClick={(event) => {
        const bar = event.currentTarget.closest(".x-filterbar")
        const before = [...(bar?.querySelectorAll<HTMLElement>("button, input, a[href]") ?? [])]
        const back = before[before.indexOf(event.currentTarget) - 1]
        onRemove()
        // The chip is gone after the next render: only then is the focus lost, and only then is it given back.
        setTimeout(() => { if ((document.activeElement === null || document.activeElement === document.body) && back?.isConnected === true) back.focus() }, 0)
      }}
    >
      <span className={mono ? "x-mono" : undefined}>{label}</span><span aria-hidden="true">×</span>
    </button>
  )
}

/**
 * The one picker of a filter bar, a menu behind a button; the option in force is marked in the menu.
 *
 * - `required` (a status, a grouping): there is always a value. The face is the value (after the picker's name with
 *   `named`) and a chevron.
 * - One group, not required (`+ Kind`): without a value the face is `+ Kind`, dashed; with one it is the name and the
 *   value, and the menu starts with `Any`. Choosing the option in force removes it too.
 * - Several groups (`+ Filter` over Type and State): the face stays `+ Filter` and each value in force is a chip
 *   beside it, so the bar keeps one control however many filters there are.
 */
export function FilterPicker({ label, groups, values, onPick, required = false, named = false, align = "start", disabled = false }: {
  /** The picker's name: `Status`, `Kind`, `Filter`. */
  readonly label: string
  readonly groups: readonly PickGroup[]
  /** The option in force of each group, by group id. */
  readonly values: Readonly<Record<string, string | undefined>>
  /** `option` is `undefined` when the filter is removed. */
  readonly onPick: (group: string, option: string | undefined) => void
  readonly required?: boolean
  /** A required picker writes its name before the value (`Group Topic`). */
  readonly named?: boolean
  readonly align?: "start" | "end"
  /** The picker does not apply to the view in hand: its box stays, nothing opens. */
  readonly disabled?: boolean
}) {
  const s = useStrings(X_STRINGS)
  const several = groups.length > 1
  const only = several ? undefined : groups[0]
  const chosen = (group: PickGroup): PickOption | undefined => group.options.find((option) => option.id === values[group.id])
  const value = only === undefined ? undefined : chosen(only)
  const items: MenuGroup[] = disabled ? [] : groups.map((group) => ({
    group: group.id, label: several ? group.label : undefined,
    items: [
      ...(!required && !several && value !== undefined ? [{ id: `${group.id}:any`, label: s("pick.any"), checked: false, onSelect: () => { onPick(group.id, undefined) } }] : []),
      ...group.options.map((option) => {
        const on = values[group.id] === option.id
        return { id: `${group.id}:${option.id}`, label: option.label, count: option.count, checked: on, onSelect: () => { if (!on) onPick(group.id, option.id); else if (!required) onPick(group.id, undefined) } }
      }),
    ],
  }))
  const face = value !== undefined && (required || !several)
    ? <>{(named || !required) && <span className="x-pick-name">{label}</span>}<span className="x-pick-value">{value.label}</span><i className="x-icon" data-icon="down" data-size="12" aria-hidden="true" /></>
    : <><i className="x-icon" data-icon="plus" data-size="10" aria-hidden="true" />{label}</>
  return (
    <span className="x-picker" data-on={value !== undefined ? "true" : undefined}>
      <Menu label={label} items={items} align={align} face="pick">{face}</Menu>
      {several && groups.map((group) => {
        const option = chosen(group)
        return option === undefined ? null : <FilterChip key={group.id} label={option.label} onRemove={() => { onPick(group.id, undefined) }} />
      })}
    </span>
  )
}
