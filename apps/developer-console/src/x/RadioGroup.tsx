/**
 * One choice of a few, all in sight: the view of a list, the kind of a new memory, on or off. A radio group as the
 * keyboard expects it: one tab stop (the chosen option), and the arrows, Home and End move the choice. Drawn as the
 * segmented switch (`x-seg`) unless the caller names its own classes.
 */
import { useRef, type ReactNode } from "react"

import { isComposing } from "./composing.ts"

export type RadioOption<T extends string> = {
  readonly id: T
  readonly label: ReactNode
  /** The option's name when its label is an icon. */
  readonly name?: string
  readonly testId?: string
}

export function RadioGroup<T extends string>({ label, labelledBy, options, value, onChange, className = "x-seg", itemClass, disabled = false }: {
  /** The group's name for a screen reader; or `labelledBy`, the id of the text that names it. */
  readonly label?: string
  readonly labelledBy?: string
  readonly options: readonly RadioOption<T>[]
  readonly value: T
  readonly onChange: (value: T) => void
  readonly className?: string
  readonly itemClass?: string
  readonly disabled?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const chosen = options.some((option) => option.id === value) ? value : options[0]?.id
  const move = (to: number) => {
    const option = options[(to + options.length) % options.length]
    if (option === undefined) return
    if (option.id !== value) onChange(option.id)
    box.current?.querySelector<HTMLElement>(`[data-option="${CSS.escape(option.id)}"]`)?.focus()
  }
  return (
    <div
      ref={box} className={className} role="radiogroup" aria-label={label} aria-labelledby={labelledBy} aria-disabled={disabled ? true : undefined}
      onKeyDown={(event) => {
        if (disabled || isComposing(event) || event.metaKey || event.ctrlKey || event.altKey) return
        const at = options.findIndex((option) => option.id === chosen)
        const to = event.key === "ArrowRight" || event.key === "ArrowDown" ? at + 1
          : event.key === "ArrowLeft" || event.key === "ArrowUp" ? at - 1
            : event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : undefined
        if (to === undefined) return
        // The arrows are the group's here, not the list's or the page's.
        event.preventDefault()
        event.stopPropagation()
        move(to)
      }}
    >
      {options.map((option) => (
        <button
          key={option.id} type="button" role="radio" className={itemClass} data-option={option.id} data-testid={option.testId} aria-label={option.name}
          aria-checked={option.id === value} tabIndex={option.id === chosen ? 0 : -1} aria-disabled={disabled ? true : undefined}
          onClick={() => { if (!disabled && option.id !== value) onChange(option.id) }}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
