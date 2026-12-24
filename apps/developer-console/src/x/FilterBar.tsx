import { useEffect, useRef, type ReactNode } from "react"

import { useI18n } from "../i18n.ts"
import { useKeys } from "../shell/keys.ts"
import { announce } from "../shell/notice-store.ts"
import { tallyText } from "../tally.ts"
import { isComposing } from "./composing.ts"
import { onLinkClick } from "./open.ts"
import type { CountChip, FieldProps } from "./types.ts"
import { usePhone } from "./use-phone.ts"

/** The id of the filter field: `/` puts the focus there. */
export const FILTER_FIELD_ID = "x-filter"

/** A result is said this long after the last change, so typing a word says one count, not one per letter. */
export const FOUND_REST_MS = 600

/**
 * The filter bar under the page bar: the filter field, the page's pickers (`left`), then the count chips, last in the
 * left group so nothing stands to their right; `right` holds the view switch and links. `/` moves the focus to the
 * field; Esc in the field clears it (not the Esc that ends an input method's composition). What the filter found
 * (`field.found`) is said to a screen reader when the typing rests. A count chip's square has its colour only while
 * the count is above 0. On a phone the field is short (its placeholder reads `Filter`, its name stays
 * the whole label) and the bar scrolls sideways.
 */
export function FilterBar({ field, left, chips, right, id = FILTER_FIELD_ID }: {
  /** The field's DOM id; only a second filter bar on the same screen passes its own. */
  readonly id?: string | undefined
  readonly field?: FieldProps | undefined
  readonly left?: ReactNode
  readonly chips?: readonly CountChip[] | undefined
  readonly right?: ReactNode
}) {
  const { t, language } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const phone = usePhone()
  const value = field?.value ?? ""
  const found = field?.found
  useEffect(() => {
    if (value === "" || found === undefined) return
    const timer = setTimeout(() => { announce(found) }, FOUND_REST_MS)
    return () => { clearTimeout(timer) }
  }, [value, found])
  useKeys("page", {
    "/": () => {
      // Only the first filter bar of a screen answers the key.
      if (input.current === null || id !== FILTER_FIELD_ID) return false
      input.current.focus()
      input.current.select()
    },
  })
  return (
    <div className="x-filterbar" role="search">
      <div className="x-filterbar-left">
        {field !== undefined && (
          <span className="x-field">
            <i className="x-icon" data-icon="search" data-size="12" aria-hidden="true" />
            <input
              ref={input} id={id} type="search" value={field.value} placeholder={phone ? t("x.filter") : field.label} aria-label={field.label} title={field.label}
              autoComplete="off" spellCheck={false} aria-keyshortcuts={id === FILTER_FIELD_ID ? "/" : undefined}
              onChange={(event) => { field.onChange(event.target.value) }}
              onKeyDown={(event) => { if (event.key === "Escape" && field.value !== "" && !isComposing(event)) { event.stopPropagation(); event.preventDefault(); field.onChange("") } }}
            />
            {id === FILTER_FIELD_ID && <kbd className="x-kbd" aria-hidden="true">/</kbd>}
            {field.note !== undefined && <span className="x-field-note">{field.note}</span>}
          </span>
        )}
        {left}
        {chips?.map((chip) => {
          const none = chip.count !== undefined && chip.count.n === 0
          const body = <>{chip.label}{chip.count !== undefined && <span className="x-chip-count" data-none={none ? "true" : undefined}> {tallyText(chip.count, language)}</span>}</>
          // The square keeps its place at 0, so nothing moves when the first one fails; only its colour says "some".
          const tone = chip.tone === undefined ? undefined : none ? "none" : chip.tone
          return chip.href !== undefined
            ? <a key={chip.id} className="x-chip" data-tone={tone} data-on={chip.on === true ? "true" : undefined} href={chip.href} onClick={onLinkClick}>{body}</a>
            : <button key={chip.id} type="button" className="x-chip" data-tone={tone} aria-pressed={chip.on === true} onClick={chip.onToggle}>{body}</button>
        })}
      </div>
      {right !== undefined && right !== null && right !== false && <div className="x-filterbar-right">{right}</div>}
    </div>
  )
}
