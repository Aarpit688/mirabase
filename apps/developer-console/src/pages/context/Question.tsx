/**
 * The question, its options and Run. Editing it changes the address and sends nothing: only Run, or Enter in the
 * field, does. An option that needs typing (another budget, a time, labels, a path, a key) opens one line under the
 * options.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react"

import { useI18n, useStrings } from "../../i18n.ts"
import { holdPlaygroundKey } from "../../observe/playground-api.ts"
import { TIERS, toInstant } from "../../observe/playground-model.ts"
import { useKeys } from "../../shell/keys.ts"
import { useSpaces } from "../../space-store.ts"
import { formatDateTime } from "../../time.ts"
import { isComposing } from "../../x/composing.ts"
import { FilterChip, FilterPicker } from "../../x/FilterPicker.tsx"
import { Menu, type MenuEntry } from "../../x/Menu.tsx"
import { RadioGroup } from "../../x/RadioGroup.tsx"
import type { PageProps } from "../../x/types.ts"
import { budgetOf, compareWith, type ContextForm, type ContextMode, type ContextTier } from "./address.ts"
import { keyPrefixOf, num, oneLine } from "./format.ts"
import { heldKey, sendsKeys } from "./held-key.ts"
import { SPACES_MAX } from "./request.ts"
import { RunAsKey } from "./RunAsKey.tsx"
import { CONTEXT_STRINGS } from "./strings.ts"

export type QuestionProps = PageProps & {
  readonly form: ContextForm
  readonly onForm: (form: ContextForm) => void
  readonly running: boolean
  readonly onRun: () => void
  readonly onStop: () => void
  /** Takes the focus: a stored run holds no question. */
  readonly focus?: boolean
  /** Said in the empty field instead of the usual words. */
  readonly placeholder?: string | undefined
  /** Why Run is not offered. */
  readonly denied?: string | undefined
  /** What stopped the last Run before a request was sent. */
  readonly problem?: string | undefined
  /** A key was set or taken away. */
  readonly onKey: () => void
  /** Runs as a key instead of the signed-in person. */
  readonly keyed: boolean
  /** Before the options on a phone: the page bar has no room for its actions there. */
  readonly more?: ReactNode
}

const BUDGETS = [500, 1000, 2000, 4000, 8000, 16_000]
const DAYS = [1, 7, 30]
const DAY_MS = 86_400_000
/** The API looks back this far (`as_of_out_of_range`). */
const DAYS_MAX = 90
const TYPES = ["file", "note", "web", "agent-conversation"] as const
type Editing = "budget" | "at" | "labels" | "path" | "key"

/** The value of a `datetime-local` field for a time, in the person's own zone. */
function localTime(at: string | undefined): string {
  const date = at === undefined ? new Date() : new Date(at)
  const two = (value: number) => String(value).padStart(2, "0")
  return `${String(date.getFullYear())}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`
}

function isLabels(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === "object" && value !== null && !Array.isArray(value)
  } catch {
    return false
  }
}

/** One line with one field. An empty value removes the option; a wrong one says what is expected. */
function Edit({ label, type = "text", initial, mono = false, problem, onApply, onCancel }: {
  readonly label: string
  readonly type?: "text" | "datetime-local"
  readonly initial: string
  readonly mono?: boolean
  readonly problem: string
  /** False when the value cannot be used. */
  readonly onApply: (value: string) => boolean
  readonly onCancel: () => void
}) {
  const { t } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const id = useId()
  const [value, setValue] = useState(initial)
  const [wrong, setWrong] = useState(false)
  const submit = (event: FormEvent) => { event.preventDefault(); setWrong(!onApply(value.trim())) }
  return (
    <form className="x-ctx-edit" noValidate onSubmit={submit} onKeyDown={(event) => { if (event.key === "Escape" && !isComposing(event)) { event.stopPropagation(); onCancel() } }}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id} type={type} className={mono ? "x-ctx-input x-mono" : "x-ctx-input"} value={value} autoFocus autoComplete="off" spellCheck={false}
        aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? `${id}-problem` : undefined} onChange={(event) => { setValue(event.target.value); setWrong(false) }}
      />
      <button type="submit" className="x-button">{s("apply")}</button>
      <button type="button" className="x-link" onClick={onCancel}>{t("common.cancel")}</button>
      {wrong && <p id={`${id}-problem`} className="x-ctx-note" role="alert" data-tone="bad">{problem}</p>}
    </form>
  )
}

export function Question({ api, session, space, form, onForm, running, onRun, onStop, focus = false, placeholder, denied, problem, onKey, keyed, more }: QuestionProps) {
  const { language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const { spaces } = useSpaces(api)
  const field = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const [editing, setEditing] = useState<Editing | undefined>(undefined)
  useEffect(() => { if (focus) field.current?.focus() }, [focus])
  useKeys("page", { "/": () => { field.current?.focus(); field.current?.select() } })
  const search = form.mode === "search"
  // A path is a search's option only: its line does not stay open in the other mode.
  useEffect(() => { if (!search) setEditing((now) => (now === "path" ? undefined : now)) }, [search])
  const edit = (what: Editing) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setEditing(what)
  }
  const close = () => {
    setEditing(undefined)
    const back = opener.current
    setTimeout(() => { if (back?.isConnected === true) back.focus() }, 0)
  }
  const change = (patch: Partial<ContextForm>) => { onForm({ ...form, ...patch }) }
  const setBudget = (budget: number) => { change({ budget, ...(form.compare.length === 0 ? {} : { compare: compareWith(budget) }) }) }
  const setAt = (at: string | undefined) => {
    const { at: _, ...rest } = form
    onForm(at === undefined ? rest : { ...rest, at })
  }
  const requests = search ? 1 : 1 + form.compare.length
  const blank = form.question.trim() === ""
  const run = () => { if (!blank && denied === undefined && !running) onRun() }

  const budgets = [...new Set([...BUDGETS, form.budget])].sort((a, b) => a - b)
  const others = (spaces ?? []).filter((item) => item.id !== space?.id && !form.moreSpaces.includes(item.id))
  const full = form.moreSpaces.length >= SPACES_MAX - 1
  const filters: readonly MenuEntry[] = [
    { group: "types", label: s("filter.types"), items: TYPES.filter((type) => !form.types.includes(type)).map((type) => ({ id: type, label: s(`type.${type}`), onSelect: () => { change({ types: [...form.types, type] }) } })) },
    { group: "typed", items: [
      { id: "labels", label: s("filter.labels"), onSelect: () => { edit("labels") } },
      ...(search ? [{ id: "path", label: s("filter.path"), onSelect: () => { edit("path") } }] : []),
      { id: "key", label: s("key"), reason: sendsKeys() ? undefined : s("key.local"), onSelect: () => { edit("key") } },
    ] },
  ]
  const tokens = (value: number) => s("budget.tokens", { n: num(value, language) })
  const held = keyed ? heldKey() : undefined
  const nameOf = (id: string) => spaces?.find((item) => item.id === id)?.name ?? id
  const comparison = form.compare.length === 2
    ? s("compare.two", { a: num(form.compare[0] ?? 0, language), b: num(form.compare[1] ?? 0, language) })
    : s("compare.one", { a: num(form.compare[0] ?? 0, language) })
  return (
    <div className="x-ctx-question">
      <form role="search" className="x-ctx-ask" onSubmit={(event) => { event.preventDefault(); run() }}>
        <i className="x-icon" data-icon="context" aria-hidden="true" />
        <input
          ref={field} type="text" name="q" value={form.question} maxLength={1000} aria-label={s("question")} aria-keyshortcuts="/" placeholder={placeholder ?? s("question.placeholder")}
          autoComplete="off" enterKeyHint="go" onChange={(event) => { change({ question: event.target.value }) }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return
            // Enter is handled here, so that the one that takes a candidate of an input method runs nothing.
            event.preventDefault()
            if (!isComposing(event)) run()
          }}
        />
        {running
          // Two buttons, not one that changes its type: a browser reads the type after the click was handled, so Stop would
          // turn into Run under the pointer and send the request again.
          ? <button key="stop" type="button" className="x-button" onClick={(event) => { event.preventDefault(); onStop() }}>{s("stop")}</button>
          : denied === undefined && <button key="run" type="submit" className="x-button" data-primary="true" disabled={blank}>{requests === 1 ? s("run") : s("run.many", { n: requests })}</button>}
      </form>
      {denied !== undefined && <p className="x-ctx-note">{denied}</p>}
      <div className="x-filterbar x-ctx-options">
        <div className="x-filterbar-left">
          {more}
          <RadioGroup<ContextMode> label={s("mode")} value={form.mode} onChange={(mode) => { change({ mode }) }} options={[{ id: "context", label: s("mode.context") }, { id: "search", label: s("mode.search") }]} />
          {!search && (
            <FilterPicker
              label={s("budget")} required named values={{ budget: String(form.budget) }}
              groups={[{ id: "budget", options: [...budgets.map((value) => ({ id: String(value), label: tokens(value) })), { id: "other", label: s("budget.other") }] }]}
              onPick={(_, value) => { if (value === "other") edit("budget"); else if (value !== undefined) setBudget(Number(value)) }}
            />
          )}
          <FilterPicker
            label={s("tier")} required named values={{ tier: form.tier }} groups={[{ id: "tier", options: TIERS.map((tier) => ({ id: tier, label: s(`tier.${tier}`) })) }]}
            onPick={(_, tier) => { if (tier !== undefined) change({ tier: tier as ContextTier }) }}
          />
          <FilterPicker
            label={s("at")} required named values={{ at: form.at === undefined ? "now" : "set" }}
            groups={[{ id: "at", options: [
              { id: "now", label: s("at.now") }, ...(form.at === undefined ? [] : [{ id: "set", label: formatDateTime(form.at, language) }]),
              ...DAYS.map((days) => ({ id: String(days), label: days === 1 ? s("at.day") : s("at.days", { n: days }) })), { id: "other", label: s("at.other") },
            ] }]}
            onPick={(_, value) => {
              if (value === "other") edit("at")
              else if (value === "now") setAt(undefined)
              else if (value !== undefined && value !== "set") setAt(new Date(Date.now() - Number(value) * DAY_MS).toISOString())
            }}
          />
          {others.length > 0 && (
            <Menu label={s("space")} align="start" face="pick" items={others.map((item) => ({ id: item.id, label: item.name, reason: full ? s("space.max") : undefined, onSelect: () => { change({ moreSpaces: [...form.moreSpaces, item.id] }) } }))}>
              <i className="x-icon" data-icon="plus" data-size="10" aria-hidden="true" />{s("space")}
            </Menu>
          )}
          {form.moreSpaces.map((id) => <FilterChip key={id} label={nameOf(id)} onRemove={() => { change({ moreSpaces: form.moreSpaces.filter((other) => other !== id) }) }} />)}
          <Menu label={s("filter")} align="start" face="pick" items={filters}><i className="x-icon" data-icon="plus" data-size="10" aria-hidden="true" />{s("filter")}</Menu>
          {form.types.map((type) => <FilterChip key={type} label={TYPES.some((known) => known === type) ? s(`type.${type as (typeof TYPES)[number]}`) : type} onRemove={() => { change({ types: form.types.filter((other) => other !== type) }) }} />)}
          {form.labels !== "" && <FilterChip label={s("filter.labels.on", { labels: oneLine(form.labels).slice(0, 40) })} onRemove={() => { change({ labels: "" }) }} />}
          {search && form.path !== "" && <FilterChip label={s("filter.path.on", { path: form.path })} onRemove={() => { change({ path: "" }) }} />}
          {held !== undefined && <FilterChip label={s("key.on", { prefix: keyPrefixOf(held) })} onRemove={() => { holdPlaygroundKey(undefined); onKey() }} />}
        </div>
        {!search && (
          <div className="x-filterbar-right">
            {form.compare.length === 0
              ? <button type="button" className="x-chip" aria-pressed={false} onClick={() => { change({ compare: compareWith(form.budget) }) }}>{s("compare")}</button>
              : <button type="button" className="x-chip" aria-pressed={true} onClick={() => { change({ compare: [] }) }}>{comparison}<span aria-hidden="true">×</span></button>}
          </div>
        )}
      </div>
      {problem !== undefined && editing === undefined && <p className="x-ctx-note" role="alert" data-tone="bad">{problem}</p>}
      {editing === "budget" && (
        <Edit label={s("budget.field")} initial={String(form.budget)} problem={s("budget.range")} onCancel={close} onApply={(value) => {
          const budget = budgetOf(value.replace(/[\s,.]/gu, ""))
          if (budget === undefined) return false
          setBudget(budget)
          close()
          return true
        }} />
      )}
      {editing === "at" && (
        <Edit label={s("at.field")} type="datetime-local" initial={localTime(form.at)} problem={s("at.range")} onCancel={close} onApply={(value) => {
          const at = toInstant(value)
          const age = at === undefined ? -1 : Date.now() - Date.parse(at)
          if (at === undefined || age < 0 || age > DAYS_MAX * DAY_MS) return false
          setAt(at)
          close()
          return true
        }} />
      )}
      {editing === "labels" && (
        <Edit label={s("filter.labels.field")} mono initial={form.labels} problem={s("filter.labels.problem")} onCancel={close} onApply={(value) => {
          if (value !== "" && !isLabels(value)) return false
          change({ labels: value })
          close()
          return true
        }} />
      )}
      {editing === "path" && <Edit label={s("filter.path.field")} mono initial={form.path} problem="" onCancel={close} onApply={(value) => { change({ path: value }); close(); return true }} />}
      {editing === "key" && <RunAsKey api={api} session={session} onCancel={close} onKey={() => { onKey(); close() }} />}
    </div>
  )
}
