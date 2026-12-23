/**
 * The Space switcher: the Space in view behind one button (key `S`), and a popover with a filter field, every Space
 * with what needs a person there (failed files and memories to review, from the needs store), `New Space` and
 * `Manage Spaces`.
 *
 * Choosing a Space follows `spaceHref`: on a Space page the page stays and `?space=` is replaced (the open record and
 * the filters go); on an account page the Space's Home opens. It goes through `followLink`, so unsaved text is asked
 * about first. Closed without a choice, the focus goes back to where it was: the button, or the row `S` was pressed on.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react"

import { managesTeam, type Api, type Session, type Space } from "../api.ts"
import { useI18n, useStrings } from "../i18n.ts"
import type { RoutePath } from "../routes.ts"
import { loadSpaces, SPACE_PAGE_SIZE, SPACE_PAGES, useSpaces } from "../space-store.ts"
import { tallyText } from "../tally.ts"
import { useErrorText } from "../ui.tsx"
import { isComposing } from "../x/composing.ts"
import { followLink, spaceHref } from "../x/open.ts"
import { focusedNow, giveBack } from "./focus.ts"
import { KEY_ORDER, useKeys } from "./keys.ts"
import { modalOpen } from "./modal-store.ts"
import { useNeeds } from "./needs-store.ts"
import { onNewSpace } from "./new-space.ts"
import { notify } from "./notice-store.ts"
import { filterSpaces, initialOf, movedIndex, NavIcon, spaceNeed, usePopover, type NavMode, type SpaceNeed } from "./sidebar.ts"
import { stored } from "./store.ts"
import { FRAME_STRINGS } from "./strings.ts"

const NO_IDS: readonly string[] = []
type Draft = { readonly name: string; readonly busy: boolean; readonly problem: string }
const EMPTY_DRAFT: Draft = { name: "", busy: false, problem: "" }

export function SpaceSwitcher({ api, session, space, route, mode, manage }: {
  readonly api: Api
  readonly session: Session
  /** The Space in view; `undefined` while the Spaces are read or when there is none. */
  readonly space: Space | undefined
  readonly route: RoutePath | undefined
  readonly mode: NavMode
  /** The address of `Manage Spaces`; `undefined` where this session has no such page. */
  readonly manage: string | undefined
}) {
  const { t, language } = useI18n()
  const s = useStrings(FRAME_STRINGS)
  const errorText = useErrorText()
  const store = useSpaces(api)
  const needs = useNeeds(api)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const [draft, setDraft] = useState<Draft | undefined>(undefined)
  const button = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  // Who had the focus when `S` opened the list; `undefined` when the button did.
  const from = useRef<HTMLElement | null | undefined>(undefined)
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) giveBack(from.current === undefined ? button.current : from.current)
    from.current = undefined
  }
  const root = usePopover<HTMLDivElement>(open, close)
  const shown = useMemo(() => filterSpaces(store.spaces ?? [], query), [store.spaces, query])
  // Opened: an empty filter, the Space in view highlighted, the focus in the field; or, asked for a new Space, its form.
  const asksNew = useRef(false)
  useEffect(() => {
    if (!open) return
    setQuery("")
    setActive(Math.max(0, (store.spaces ?? []).findIndex((each) => each.id === space?.id)))
    if (asksNew.current) { asksNew.current = false; giveBack(nameField.current); return }
    setDraft(undefined)
    // Under a finger the field is not focused: the keyboard it would raise covers the Spaces.
    const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches
    if (touch) panel.current?.focus()
    else field.current?.focus()
  // Only the opening sets these: a list that arrives later keeps what the person typed.
  }, [open])
  useEffect(() => { setOpen(false) }, [route, mode])
  useEffect(() => onNewSpace(() => {
    from.current = undefined
    setOpen((now) => { asksNew.current = !now; return true })
    setDraft(EMPTY_DRAFT)
  }), [])
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" })
  }, [open, active])
  // Under a modal layer the switcher is inert: a list opened there could not be used.
  useKeys("page", { s: () => {
    if (modalOpen()) return false
    if (!open) from.current = focusedNow()
    setOpen(true)
    return undefined
  } }, KEY_ORDER.frame)

  const choose = (target: Space) => {
    close(true)
    if (target.id !== space?.id || route === undefined) followLink(spaceHref(route, target.id))
  }
  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposing(event)) return
    if (event.key === "Enter") {
      const target = shown[active]
      if (target === undefined) return
      event.preventDefault()
      choose(target)
      return
    }
    const next = movedIndex(event.key === "Home" || event.key === "End" ? "" : event.key, active, shown.length)
    if (next === undefined) return
    event.preventDefault()
    setActive(next)
  }
  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (draft === undefined || draft.busy) return
    const name = draft.name.trim()
    if (name === "") { setDraft({ ...draft, problem: t("spaces.nameRequired") }); return }
    setDraft({ ...draft, busy: true, problem: "" })
    try {
      const created = await api.createSpace(name)
      await loadSpaces(api, { force: true }).catch(() => undefined)
      notify({ text: s("space.created", { name: created.name }) })
      close(true)
      followLink(spaceHref(route, created.id))
    } catch (caught) {
      setDraft({ name: draft.name, busy: false, problem: errorText(caught) })
    }
  }

  const reading = store.spaces === undefined && store.error === undefined
  const name = space?.name
  const label = name !== undefined ? s("space.button", { name }) : reading ? s("space.reading") : s("space.none")
  /** `2 failed files, 14 memories to review`: the number is their sum, its colour is the worse of the two. */
  const needLabel = (need: SpaceNeed): string => [
    ...(need.failed.n > 0 ? [s("frame.count.failed", { n: tallyText(need.failed, language) })] : []),
    ...(need.review.n > 0 ? [s("frame.count.review", { n: tallyText(need.review, language) })] : []),
  ].join(language === "zh" ? "，" : ", ")
  const optionId = (index: number) => `${id}-option-${String(index)}`
  return (
    <div ref={root} className="x-space" data-mode={mode}>
      <button
        ref={button} type="button" className="x-space-button" data-short={s("space.short")} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
        aria-label={label} aria-keyshortcuts="S" title={name}
        onClick={() => { from.current = undefined; setOpen((now) => !now) }}
        onKeyDown={(event) => { if (event.key === "ArrowDown" && !open) { from.current = undefined; event.preventDefault(); setOpen(true) } }}
      >
        <span className="x-swatch" aria-hidden="true">{initialOf(name)}</span>
        <span className="x-space-name">{name ?? (reading ? "" : s("space.none"))}</span>
        <NavIcon name="down" size={12} />
      </button>
      {open && (
        <div ref={panel} id={id} tabIndex={-1} className="x-pop x-space-pop" role="dialog" aria-label={s("space.switch")} data-testid="space-switcher">
          <label className="x-space-find">
            <NavIcon name="search" size={12} />
            <input
              ref={field} type="text" role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
              aria-activedescendant={shown[active] === undefined ? undefined : optionId(active)}
              aria-label={s("space.filter")} placeholder={s("space.filter")} autoComplete="off" spellCheck={false}
              value={query} onChange={(event) => { setQuery(event.target.value); setActive(0) }} onKeyDown={onFieldKey}
            />
          </label>
          <ul ref={list} id={`${id}-list`} className="x-space-list" role="listbox" aria-label={s("space.switch")}>
            {shown.map((each, index) => {
              const need = spaceNeed(needs, each.id, stored<readonly string[]>(`ignored.${each.id}`, NO_IDS)[0]())
              return (
                <li key={each.id} role="presentation">
                  <a
                    id={optionId(index)} role="option" aria-selected={index === active} aria-current={each.id === space?.id ? "true" : undefined}
                    className="x-space-option" href={spaceHref(route, each.id)} tabIndex={-1}
                    onMouseEnter={() => { setActive(index) }}
                    onClick={(event) => {
                      // A click with a modifier key opens the Space in a new tab: the browser's.
                      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                      event.preventDefault()
                      choose(each)
                    }}
                  >
                    <span className="x-swatch" aria-hidden="true">{initialOf(each.name)}</span>
                    <span className="x-space-name">{each.name}</span>
                    {need !== undefined && (
                      <span className="x-need" data-tone={need.tone} aria-label={needLabel(need)}>{tallyText(need.total, language)}</span>
                    )}
                  </a>
                </li>
              )
            })}
          </ul>
          {reading && <p className="x-pop-note">{s("space.reading")}</p>}
          {store.spaces === undefined && store.error !== undefined && (
            <p className="x-pop-note" role="alert">
              {s("space.failed")}{" "}
              <button type="button" className="x-link" onClick={() => { loadSpaces(api, { force: true }).catch(() => undefined) }}>{t("common.retry")}</button>
            </p>
          )}
          {store.spaces !== undefined && shown.length === 0 && (
            <p className="x-pop-note">{store.spaces.length === 0 ? s("space.none") : s("space.noMatch", { q: query.trim() })}</p>
          )}
          {store.more === true && <p className="x-pop-note">{s("space.capped", { n: SPACE_PAGE_SIZE * SPACE_PAGES })}</p>}
          {(managesTeam(session) || manage !== undefined) && (
            <div className="x-pop-foot">
              {managesTeam(session) && draft === undefined && (
                <button type="button" className="x-pop-row" data-testid="space-new" onClick={() => { setDraft(EMPTY_DRAFT) }}>
                  <NavIcon name="plus" size={12} />
                  <span className="x-pop-row-text">{s("space.new")}</span>
                </button>
              )}
              {draft !== undefined && (
                <form className="x-space-form" noValidate onSubmit={(event) => { void create(event) }}>
                  <input
                    ref={nameField} type="text" autoFocus maxLength={512} aria-label={s("space.name")} placeholder={s("space.name")} autoComplete="off"
                    aria-invalid={draft.problem !== ""} aria-describedby={draft.problem === "" ? undefined : `${id}-problem`}
                    value={draft.name} disabled={draft.busy} onChange={(event) => { setDraft({ ...draft, name: event.target.value, problem: "" }) }}
                  />
                  <button type="submit" className="x-button" disabled={draft.busy}>{s("space.create")}</button>
                  <button type="button" className="x-button" disabled={draft.busy} onClick={() => { setDraft(undefined); field.current?.focus() }}>{t("common.cancel")}</button>
                  {draft.problem !== "" && <p id={`${id}-problem`} className="x-space-problem" role="alert">{draft.problem}</p>}
                </form>
              )}
              {manage !== undefined && (
                <a className="x-pop-row" href={manage} onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                  event.preventDefault()
                  close(false)
                  followLink(manage)
                }}>
                  <NavIcon name="settings" size={12} />
                  <span className="x-pop-row-text">{s("space.manage")}</span>
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
