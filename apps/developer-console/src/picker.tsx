/**
 * The console's dropdown (owner: 「这个下拉菜单太丑」 about the native Space select with its system ring and
 * rounded arrow). It is drawn the way the rest of the console is: a grey mono chip with a pixel caret, hover in the
 * site's blue, solid ink while open; the list is a flat panel with a hairline, no shadow (the site uses none), the
 * chosen row marked by a small square.
 *
 * It behaves as a listbox: Enter, Space or the arrows open it, the arrows and Home/End move, typing a letter jumps to
 * the next option starting with it, Enter or Space chooses, Escape or Tab closes and focus goes back to the button.
 * A click outside closes it. The list is a sibling of the button, so screen readers get `aria-expanded` and
 * `aria-activedescendant`, not a focus jump into a popup they did not ask for.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"

import type { Space } from "./api.ts"
import { useI18n } from "./i18n.ts"
import { typeAheadIndex } from "./picker-model.ts"

export type PickerOption<T extends string> = { readonly value: T; readonly label: string; readonly hint?: string }

/** A 5 x 3 pixel chevron in the current colour. */
function Caret({ open }: { readonly open: boolean }) {
  return (
    <svg className="picker-caret" viewBox="0 0 5 3" width={10} height={6} shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      <path fill="currentColor" d={open ? "M2 0h1v1h-1zM1 1h1v1h-1zM3 1h1v1h-1zM0 2h1v1h-1zM4 2h1v1h-1z" : "M0 0h1v1h-1zM4 0h1v1h-1zM1 1h1v1h-1zM3 1h1v1h-1zM2 2h1v1h-1z"} />
    </svg>
  )
}

export function Picker<T extends string>({ options, value, onChange, label, keyLabel, className, disabled = false, align = "start" }: {
  readonly options: readonly PickerOption<T>[]
  readonly value: T | undefined
  readonly onChange: (value: T) => void
  /** The accessible name (also the visible key when `keyLabel` is true). */
  readonly label: string
  /** Show the label before the button as the console's `/ KEY` (the page meta line); otherwise it is only spoken. */
  readonly keyLabel?: boolean
  readonly className?: string
  readonly disabled?: boolean
  /** Which edge of the button the list lines up with: `end` for a picker at the right of the page. */
  readonly align?: "start" | "end"
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const chosen = Math.max(0, options.findIndex((option) => option.value === value))
  const [active, setActive] = useState(chosen)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (root.current !== null && !root.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", outside)
    return () => { document.removeEventListener("pointerdown", outside) }
  }, [open])
  // The highlighted row stays in view while the arrows move through a long list.
  useEffect(() => {
    if (!open) return
    list.current?.querySelector<HTMLElement>(`[data-index="${String(active)}"]`)?.scrollIntoView({ block: "nearest" })
  }, [open, active])

  const show = (index: number) => {
    setActive(index)
    setOpen(true)
  }
  const choose = (index: number) => {
    const option = options[index]
    setOpen(false)
    button.current?.focus()
    if (option !== undefined && option.value !== value) onChange(option.value)
  }
  const onKey = (event: KeyboardEvent) => {
    const last = options.length - 1
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault()
        show(event.key === "ArrowUp" ? last : chosen)
      }
      return
    }
    if (event.key === "Escape") { event.preventDefault(); setOpen(false); button.current?.focus(); return }
    if (event.key === "Tab") { setOpen(false); return }
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(last, index + 1)); return }
    if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(0, index - 1)); return }
    if (event.key === "Home") { event.preventDefault(); setActive(0); return }
    if (event.key === "End") { event.preventDefault(); setActive(last); return }
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(active); return }
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      setActive((index) => typeAheadIndex(options.map((option) => option.label), index, event.key))
    }
  }

  const current = options[chosen]
  const listId = `${id}-list`
  const keyId = `${id}-key`
  return (
    <div ref={root} className={["picker", className].filter(Boolean).join(" ")} data-open={open || undefined} data-align={align}>
      {keyLabel === true && <span className="picker-key" id={keyId}>{label}</span>}
      <span className="picker-anchor">
      <button
        ref={button} type="button" role="combobox" className="picker-trigger" disabled={disabled}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${id}-opt-${String(active)}` : undefined}
        {...(keyLabel === true ? { "aria-labelledby": `${keyId} ${id}-value` } : { "aria-label": `${label}: ${current?.label ?? ""}` })}
        onClick={() => { if (open) setOpen(false); else show(chosen) }}
        onKeyDown={onKey}
      >
        <span className="picker-value" id={`${id}-value`} title={current?.label}>{current?.label ?? ""}</span>
        <Caret open={open} />
      </button>
      {open && (
        <ul ref={list} className="picker-menu" role="listbox" id={listId} aria-label={label} tabIndex={-1}>
          {options.map((option, index) => (
            <li
              key={option.value} id={`${id}-opt-${String(index)}`} data-index={index} role="option"
              aria-selected={index === chosen} data-active={index === active || undefined}
              onPointerMove={() => { if (index !== active) setActive(index) }}
              onPointerDown={(event) => { event.preventDefault() }}
              onClick={() => { choose(index) }}
            >
              <span className="picker-mark" aria-hidden="true" />
              <span className="picker-label">{option.label}</span>
              {option.hint !== undefined && <span className="picker-hint">{option.hint}</span>}
            </li>
          ))}
        </ul>
      )}
      </span>
    </div>
  )
}

/** The Space picker every page uses: the shared current Space (`space-store.ts`), the default marked. */
export function SpacePicker({ spaces, current, onChange, keyLabel = false, align = "end" }: {
  readonly spaces: readonly Space[]
  readonly current: Space | undefined
  readonly onChange: (id: string) => void
  readonly keyLabel?: boolean
  readonly align?: "start" | "end"
}): ReactNode {
  const { t } = useI18n()
  return (
    <Picker
      className="space-picker" label={t("overview.space")} keyLabel={keyLabel} align={align}
      options={spaces.map((space) => ({ value: space.id, label: space.name, ...(space.is_default ? { hint: t("picker.default") } : {}) }))}
      value={current?.id} onChange={onChange}
    />
  )
}

/**
 * The Space a page shows, as the mono meta row under its title: `/ SPACE <name>`, shown even with one Space. With
 * several Spaces the name is the Space picker, labelled. While the list loads, a skeleton of the same height holds the
 * place; once the read has failed, a dash takes it, never a lasting skeleton (the page shows the error). Every
 * Space-scoped page (Overview, Files, Knowledge, Memory, Context, Tasks) uses this one control.
 */
export function SpaceMeta({ spaces, current, onChange, loading = false, failed = false }: {
  readonly spaces: readonly Space[] | undefined
  readonly current: Space | undefined
  readonly onChange: (id: string) => void
  /** The list is being read: draw the placeholder even when an old list is known. */
  readonly loading?: boolean
  /** The list's read failed and no list is known: draw a dash, not the loading placeholder. */
  readonly failed?: boolean
}): ReactNode {
  const { t } = useI18n()
  if (spaces !== undefined && spaces.length > 1) {
    return <SpacePicker spaces={spaces} current={current} onChange={onChange} keyLabel align="start" />
  }
  if (current !== undefined) {
    return (
      <p className="page-meta">
        <span className="page-meta-key">{t("overview.space")}</span>
        <span className="page-meta-value" title={current.name}>{current.name}</span>
      </p>
    )
  }
  const pending = loading || (spaces === undefined && !failed)
  return (
    <p className="page-meta" aria-busy={pending || undefined}>
      <span className="page-meta-key">{t("overview.space")}</span>
      {pending ? <span className="skeleton" aria-hidden="true" style={{ width: 160, height: 16 }} /> : <span className="page-meta-value">–</span>}
    </p>
  )
}
