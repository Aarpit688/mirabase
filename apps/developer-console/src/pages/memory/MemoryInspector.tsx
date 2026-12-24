/**
 * The inspector of a memory (`open=memory:<id>`): reads the record by id and draws the whole `Inspector` (head, body,
 * verbs). The Memory page mounts it beside its list; another page mounts it for a record opened from one of its own
 * (lazily). `do=correct` draws the Correct form in the body; the corrected text is a held call like Confirm and Reject.
 * `ProfileInspector` is the view of `open=profile`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { ApiError, type Api } from "../../api.ts"
import { kindLabel } from "../../board.tsx"
import { useI18n, useStrings, type MessageKey } from "../../i18n.ts"
import {
  isUnavailable, knowledgeApi, MEMORY_LINKING_FEATURE, MEMORY_PROFILE_FEATURE, PROFILE_SECTIONS,
  type Evidence, type Profile, type RelatedMemory,
} from "../../knowledge-api.ts"
import { lifeEvents, lifeStateOf, type LifeState } from "../../layers/memory-life.ts"
import { hold, onSettled, settledNow, undoHeld, useSettled, type Settled } from "../../shell/held.ts"
import { notify } from "../../shell/notice-store.ts"
import { sourceIds, type Entry, type Memory } from "../../space-data.ts"
import { formatDateTime, formatShortDate } from "../../time.ts"
import { Skeleton, StateBlock, useErrorText } from "../../ui.tsx"
import { CameFrom as CameFromFile } from "../../x/CameFrom.tsx"
import { isComposing } from "../../x/composing.ts"
import { couldNot } from "../../x/errors.ts"
import { Inspector, useMayLeave } from "../../x/Inspector.tsx"
import { hrefOf, onLinkClick, useAddress, useOpen } from "../../x/open.ts"
import { opensEntry, useVerbs, type VerbScope } from "../../x/registry.ts"
import { StateMark, type MarkState } from "../../x/StateMark.tsx"
import type { Capabilities, PageProps, RecordInspectorProps, VerbChange } from "../../x/types.ts"
import { useCaps } from "../../x/use-caps.ts"
import { MEMORY_STRINGS, type MemoryKey } from "./strings.ts"
import "./memory.css"

/** The name of a memory's state where one is shown: the row, the inspector, the list's State column. */
export const STATE_LABEL: Readonly<Record<LifeState, MessageKey>> = {
  in_effect: "status.in_effect", candidate: "x.status.toReview", dormant: "status.dormant", replaced: "status.replaced",
  superseded: "status.replaced", rejected: "status.rejected", forgotten: "status.forgotten",
}

/** The states that carry the shared mark; one in effect carries none, and dormant and forgotten are plain words. */
export const STATE_MARK: Readonly<Partial<Record<LifeState, MarkState>>> = { candidate: "review", replaced: "replaced", superseded: "replaced", rejected: "rejected" }

/** A memory's state as every place of the page draws it: the shared mark where there is one, else the word. */
export function LifeMark({ state, quiet = false }: { readonly state: LifeState; readonly quiet?: boolean }) {
  const { t } = useI18n()
  const mark = STATE_MARK[state]
  if (mark !== undefined) return <StateMark state={mark} quiet={quiet} />
  return quiet ? null : <span className="x-mem-life">{t(STATE_LABEL[state])}</span>
}

type Read<T> = { readonly state: "reading" } | { readonly state: "ready"; readonly value: T } | { readonly state: "gone" } | { readonly state: "failed"; readonly message: string }

/** Reads one thing for a key; a newer key drops the answer of the one before. `again` reads it again in place. */
function useRead<T>(key: string | undefined, load: () => Promise<T>): readonly [Read<T> | undefined, () => void] {
  const errorText = useErrorText()
  const [read, setRead] = useState<{ readonly key: string; readonly read: Read<T> } | undefined>(undefined)
  const [turn, setTurn] = useState(0)
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    if (key === undefined) return
    let live = true
    latest.current().then(
      (value) => { if (live) setRead({ key, read: { state: "ready", value } }) },
      (error: unknown) => {
        if (!live) return
        setRead({ key, read: error instanceof ApiError && error.status === 404 ? { state: "gone" } : { state: "failed", message: errorText(error) } })
      },
    )
    return () => { live = false }
  }, [key, turn, errorText])
  const again = useCallback(() => { setTurn((now) => now + 1) }, [])
  return [key === undefined ? undefined : read?.key === key ? read.read : { state: "reading" }, again]
}

function Section({ title, count, children }: { readonly title: string; readonly count?: number | undefined; readonly children: ReactNode }) {
  return (
    <section className="x-mem-sec">
      <h3><span aria-hidden="true">/ </span>{title}{count !== undefined && <span className="x-mem-sec-n"> {count}</span>}</h3>
      {children}
    </section>
  )
}

/** A link to another memory in this inspector: the list, its filters and the record it was opened from stay. */
function MemoryLink({ id, children, className }: { readonly id: string; readonly children: ReactNode; readonly className?: string }) {
  const { params } = useAddress()
  const { ref } = useOpen()
  const href = hrefOf(typeof location === "undefined" ? "/memory" : location.pathname, { kind: "memory", id, ...(ref?.from === undefined ? {} : { from: ref.from }) }, params)
  return <a className={className ?? "x-mem-link"} href={href} onClick={onLinkClick}>{children}</a>
}

/** Where a memory came from: each source file with its quote where the knowledge layer has one, else the origin. */
function CameFrom({ api, memory, spaceId, caps }: { readonly api: Api; readonly memory: Memory; readonly spaceId: string | undefined; readonly caps: Capabilities }) {
  const s = useStrings(MEMORY_STRINGS)
  const ids = useMemo(() => sourceIds(memory), [memory])
  const [entries, setEntries] = useState<ReadonlyMap<string, Entry | "gone" | "unread">>(new Map())
  const [evidence, setEvidence] = useState<readonly Evidence[]>([])
  useEffect(() => {
    let live = true
    setEntries(new Map())
    for (const id of ids.slice(0, SOURCES_SHOWN)) {
      api.entry(id).then(
        (entry) => { if (live) setEntries((now) => new Map(now).set(id, entry)) },
        (error: unknown) => { if (live) setEntries((now) => new Map(now).set(id, error instanceof ApiError && error.status === 404 ? "gone" : "unread")) },
      )
    }
    return () => { live = false }
  }, [api, ids])
  useEffect(() => {
    let live = true
    setEvidence([])
    if (ids.length === 0) return
    // The quote is the knowledge layer's; where it is off, or the memory is not one of its facts, there is none.
    knowledgeApi(api).fact(memory.id).then((fact) => { if (live) setEvidence(fact.evidence ?? []) }, () => undefined)
    return () => { live = false }
  }, [api, memory.id, ids])
  if (ids.length === 0) {
    if (memory.origin !== "conversation" && memory.origin !== "direct") return null
    return <Section title={s("cameFrom")}><p className="x-mem-line"><span className="x-mem-grow">{s(memory.origin === "conversation" ? "origin.conversation" : "origin.direct")}</span></p></Section>
  }
  return (
    <Section title={s("cameFrom")} count={ids.length > 1 ? ids.length : undefined}>
      {ids.slice(0, SOURCES_SHOWN).map((id) => {
        const entry = entries.get(id)
        const quotes = evidence.filter((item) => item.entry_id === id && item.quote !== undefined && item.quote !== "")
        const path = typeof entry === "object" ? entry.file?.path ?? entry.title : quotes[0]?.path
        return (
          <CameFromFile
            key={id} fileId={id} spaceId={spaceId} quotes={quotes.slice(0, 2).map((quote) => quote.quote ?? "")} at={quotes[0]?.evidence_id}
            // Until the file is read nothing says its text can be opened: the link is the file then, not a place in it.
            opens={typeof entry === "object" && opensEntry(caps, entry)} gone={entry === "gone"}
            path={path ?? (entry === undefined ? undefined : s(entry === "gone" ? "source.gone" : "source.unread"))}
          />
        )
      })}
      {ids.length > SOURCES_SHOWN && <p className="x-mem-line x-mem-note">{s("source.count", { n: ids.length })}</p>}
    </Section>
  )
}
const SOURCES_SHOWN = 5

/** The older value this memory took over from (`supersedes`, read by id), and the newer one that took over from it. */
function Chain({ api, memory }: { readonly api: Api; readonly memory: Memory }) {
  const s = useStrings(MEMORY_STRINGS)
  const { language } = useI18n()
  const [older] = useRead(memory.supersedes, () => api.memory(memory.supersedes ?? ""))
  return (
    <>
      {older?.state === "ready" && (
        <Section title={s("replaces")}>
          <p className="x-mem-line">
            <MemoryLink id={older.value.id} className="x-mem-link x-mem-grow x-mem-old">{older.value.text}</MemoryLink>
            <time className="x-mem-note" dateTime={older.value.updated_at}>{formatShortDate(older.value.valid_to ?? older.value.updated_at, language)}</time>
          </p>
        </Section>
      )}
      {memory.replaced_by !== undefined && (
        <Section title={s("replacedBy")}>
          <p className="x-mem-line">
            <MemoryLink id={memory.replaced_by.id} className="x-mem-link x-mem-grow">{memory.replaced_by.text}</MemoryLink>
            {memory.valid_to !== undefined && <time className="x-mem-note" dateTime={memory.valid_to}>{formatShortDate(memory.valid_to, language)}</time>}
          </p>
        </Section>
      )}
    </>
  )
}

/** The memories linked to this one (`memory_linking`); nothing where the deployment has no links or there are none. */
function Related({ api, memory, features }: { readonly api: Api; readonly memory: Memory; readonly features: ReadonlySet<string> | undefined }) {
  const s = useStrings(MEMORY_STRINGS)
  const on = features?.has(MEMORY_LINKING_FEATURE) === true
  const [related] = useRead<readonly RelatedMemory[]>(on ? memory.id : undefined, () => knowledgeApi(api).related(memory.id).then((answer) => answer.data))
  if (related?.state !== "ready") return null
  // The value chain is drawn above (Replaces, Replaced by): the same memory is not listed twice.
  const rows = related.value.filter((item) => item.memory.id !== memory.supersedes && item.memory.id !== memory.replaced_by?.id)
  if (rows.length === 0) return null
  return (
    <Section title={s("related")} count={rows.length}>
      {rows.map((item) => (
        <p key={`${item.relation}:${item.memory.id}`} className="x-mem-line">
          <i className="x-icon" data-icon="memory" aria-hidden="true" />
          <MemoryLink id={item.memory.id} className="x-mem-link x-mem-grow">{item.memory.text}</MemoryLink>
          <span className="x-mem-note">{s(`relation.${item.relation}` as MemoryKey)}</span>
        </p>
      ))}
    </Section>
  )
}

function History({ memory }: { readonly memory: Memory }) {
  const s = useStrings(MEMORY_STRINGS)
  const { language } = useI18n()
  const events = lifeEvents(memory.last_served_at === undefined || memory.served !== undefined ? memory : { ...memory, served: { last_served_at: memory.last_served_at } })
  // One event is the date of the line under the text: the section would say it a second time.
  if (events.length < 2) return null
  return (
    <Section title={s("history")}>
      {events.map((event) => (
        <p key={`${event.kind}:${event.at}`} className="x-mem-line">
          <time className="x-mem-when" dateTime={event.at}>{formatDateTime(event.at, language)}</time>
          <span className="x-mem-grow">{s(`event.${event.kind}`)}</span>
        </p>
      ))}
    </Section>
  )
}

/** The Correct form (`do=correct`): the corrected text is held for 8 s like a decision; `⌘Enter` saves, Esc cancels. */
function CorrectForm({ api, memory, onDone, onFailed }: {
  readonly api: Api
  readonly memory: Memory
  /** Leaves the form. With unsaved text the inspector asks first, so the form may still be there afterwards. */
  readonly onDone: () => void
  /** The held correction was refused: the record is as it was. */
  readonly onFailed: () => void
}) {
  const s = useStrings(MEMORY_STRINGS)
  const { t, language } = useI18n()
  const [text, setText] = useState(memory.text)
  const field = useRef<HTMLTextAreaElement>(null)
  const saved = useRef(false)
  const next = text.trim()
  const changed = next !== "" && next !== memory.text.trim()
  useMayLeave(() => !saved.current && text.trim() !== memory.text.trim())
  useEffect(() => { field.current?.focus() }, [])
  const save = () => {
    if (!changed) return
    // Before the form leaves: saved text is not unsaved text.
    saved.current = true
    hold({
      id: `memory:${memory.id}`, label: s("settled.corrected"), ids: [memory.id], verb: "correct", newText: next,
      send: (how) => api.correctMemory(memory.id, next, how).then(() => undefined),
      failed: (error) => {
        notify({ tone: "bad", text: couldNot(t("verb.correct"), error, t, language) })
        onFailed()
      },
    })
    onDone()
  }
  return (
    <form
      className="x-mem-form" onSubmit={(event) => { event.preventDefault(); save() }}
      onKeyDown={(event) => {
        // A key that ends a composition (an input method's Enter or Esc) is not the form's.
        if (isComposing(event)) return
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); save() }
        // Esc closes one layer: the form, not the inspector behind it.
        else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onDone() }
      }}
    >
      <label className="x-mem-label" htmlFor="x-mem-correct">{s("correct.label")}</label>
      <textarea ref={field} id="x-mem-correct" rows={5} maxLength={4000} value={text} onChange={(event) => { setText(event.target.value) }} />
      <div className="x-mem-form-foot">
        <button type="submit" className="x-button" data-primary="true" disabled={!changed}>{s("correct.save")}</button>
        <button type="button" className="x-button" onClick={onDone}>{t("common.cancel")}</button>
      </div>
    </form>
  )
}

export function MemoryInspector({ api, session, space, features, id, parent, onStep, onChanged }: RecordInspectorProps) {
  const s = useStrings(MEMORY_STRINGS)
  const { t, language } = useI18n()
  const { ref, step, close } = useOpen()
  const [read, again] = useRead<Memory>(id, () => api.memory(id))
  const memory = read?.state === "ready" ? read.value : undefined
  const caps = useCaps(api, session, space)
  const told = useRef(onChanged)
  told.current = onChanged
  const scope = useMemo<VerbScope>(() => ({
    api, spaceId: space?.id, caps,
    done: (change: VerbChange) => {
      told.current?.(change)
      // Forgotten: there is no record to show any more.
      if (change.removed?.includes(id) === true) { close(); return }
      // A decision still held or on its way is read when it has settled; anything else is shown as the server has it now.
      if (change.changed?.every((changed) => settledNow().has(changed)) !== true) again()
    },
  }), [api, space?.id, caps, id, close, again])

  // What was decided on this memory here, until it is read again: the mark of the decision whose answer the read is of.
  const mark = useSettled().get(id)
  const awaited = useRef<Settled | undefined>(undefined)
  const [seen, setSeen] = useState<Settled | undefined>(undefined)
  useEffect(() => onSettled(() => {
    const now = settledNow().get(id)
    if (now === undefined) return
    awaited.current = now.state === "sent" ? now : undefined
    again()
  }), [id, again])
  useEffect(() => {
    // The memory as the server has it after the decision was sent: the decision is in it.
    if (memory === undefined || awaited.current === undefined) return
    setSeen(awaited.current)
    awaited.current = undefined
  }, [memory])
  const settled = mark === undefined || mark.state === "failed" || mark === seen ? undefined : mark

  // A memory that is not decided here offers its verbs; a decided one none until it is read again.
  const items = useMemo(() => (memory === undefined || settled !== undefined ? [] : [memory]), [memory, settled])
  const verbs = useVerbs<Memory>("memory", items, scope)
  const correcting = ref?.do === "correct" && memory !== undefined && verbs.menu.some((verb) => verb.id === "correct" && verbs.reasonOf(verb) === undefined)
  const leaveForm = () => { if (ref !== undefined) { const { do: _do, ...rest } = ref; step(rest) } }
  const life = memory === undefined ? undefined : lifeStateOf(memory)
  const readOnly = caps.known && caps.spaceRole === "viewer"

  let body: ReactNode
  if (read === undefined || read.state === "reading") {
    body = <div className="x-mem-pending" aria-busy="true"><Skeleton width="92%" height={16} /><Skeleton width="64%" height={16} /><Skeleton width="40%" height={10} /></div>
  } else if (read.state === "gone") {
    body = <StateBlock title={s("notFound")} />
  } else if (read.state === "failed") {
    body = <StateBlock tone="error" title={s("readFailed")} action={<button type="button" className="x-button" onClick={again}>{t("common.retry")}</button>}>{read.message}</StateBlock>
  } else if (memory !== undefined && life !== undefined) {
    const since = memory.valid_from ?? memory.created_at
    body = correcting ? <CorrectForm key={memory.id} api={api} memory={memory} onDone={leaveForm} onFailed={again} /> : (
      <>
        {/* A correction shows its new text, which Undo takes back; a confirmed or rejected memory its own, struck through. */}
        <p className="x-mem-text" data-mark={settled === undefined || settled.newText !== undefined ? undefined : "settled"}>{settled?.newText ?? memory.text}</p>
        <p className="x-mem-state">
          {settled !== undefined ? (
            <>
              <span>{settled.verb === "confirm" ? t("x.status.confirmed") : settled.verb === "reject" ? t("status.rejected") : s("settled.corrected")}</span>
              {settled.state === "held" && <button type="button" className="x-link" onClick={() => { undoHeld(id) }}>{t("x.undo")}</button>}
            </>
          ) : (
            <>
              <LifeMark state={life} />
              <time dateTime={since}>{formatDateTime(since, language)}</time>
              {memory.last_served_at !== undefined && <span>{s("served", { time: formatDateTime(memory.last_served_at, language) })}</span>}
            </>
          )}
        </p>
        <CameFrom api={api} memory={memory} spaceId={memory.space_id ?? space?.id} caps={caps} />
        <Chain api={api} memory={memory} />
        <Related api={api} memory={memory} features={features} />
        <History memory={memory} />
      </>
    )
  }
  return (
    <Inspector<Memory>
      // The head names the record by its kind; the page already says that it is a memory.
      icon="memory" title={memory === undefined ? t("x.kind.memory") : kindLabel(memory.kind, language)} parent={parent}
      meta={readOnly ? t("x.readOnly", { owner: t("x.spaceOwner") }) : undefined}
      verbs={correcting || settled !== undefined ? undefined : verbs} onStep={onStep}
    >
      {body}
    </Inspector>
  )
}

/** The kind a section of the profile is made of: said by its heading, so not again on each of its rows. */
const SECTION_KIND: Readonly<Partial<Record<string, string>>> = { identity: "profile", preferences: "preference", ways_of_working: "workflow" }

/** `open=profile`: the standing memories about the person a Space is about, in sections (`memory_profile`). */
export function ProfileInspector({ api, space, features }: PageProps) {
  const s = useStrings(MEMORY_STRINGS)
  const { t, language } = useI18n()
  const on = features?.has(MEMORY_PROFILE_FEATURE) === true
  const [read, again] = useRead<Profile | undefined>(on && space !== undefined ? space.id : undefined, () => knowledgeApi(api).profile(space?.id ?? "").catch((error: unknown) => {
    if (isUnavailable(error)) return undefined
    throw error
  }))
  const profile = read?.state === "ready" ? read.value : undefined
  const sections = (profile?.sections ?? []).filter((section) => section.items.length > 0)
  let body: ReactNode
  if (features !== undefined && !on) body = <StateBlock title={s("pf.off")} />
  else if (read === undefined || read.state === "reading") body = <div className="x-mem-pending" aria-busy="true"><Skeleton width="60%" height={12} /><Skeleton width="80%" height={12} /><Skeleton width="50%" height={12} /></div>
  else if (read.state === "failed") body = <StateBlock tone="error" title={s("pf.failed")} action={<button type="button" className="x-button" onClick={again}>{t("common.retry")}</button>}>{read.message}</StateBlock>
  else if (read.state === "gone" || profile === undefined) body = <StateBlock title={s("pf.off")} />
  else if (sections.length === 0) body = <StateBlock title={s("pf.empty")} />
  else {
    body = sections.map((section) => (
      <Section key={section.name} title={PROFILE_SECTIONS.includes(section.name) ? s(`pf.section.${section.name}`) : section.title} count={section.items.length}>
        {section.items.map((item) => (
          <p key={item.id} className="x-mem-line">
            <MemoryLink id={item.id} className="x-mem-link x-mem-grow">{item.text}</MemoryLink>
            {item.stale === true ? <span className="x-mem-note">{s("pf.stale")}</span>
              : item.status === "candidate" ? <StateMark state="review" />
                : item.kind !== SECTION_KIND[section.name] && <span className="x-mem-note">{kindLabel(item.kind, language)}</span>}
          </p>
        ))}
      </Section>
    ))
  }
  return (
    <Inspector icon="profile" title={t("x.kind.profile")} crumb={profile === undefined ? undefined : s("pf.tokens", { n: profile.tokens.toLocaleString(language === "es" ? "es-ES" : "en-US") })}>
      {body}
    </Inspector>
  )
}
