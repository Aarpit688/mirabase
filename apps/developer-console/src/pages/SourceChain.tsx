/**
 * The Source chain drawer: one place, opened from a file, a fact or a memory anywhere in the console, that shows the
 * chain files → knowledge → memory → context for that one thing.
 *
 * - From a file: who stored each version, what processing produced from the current one, the memories distilled from
 *   it, and who read or retrieved it.
 * - From a fact or a memory (a fact is a distilled memory, `fact:<memory_id>`): the source versions and quotes it
 *   rests on, the memories related to it, and how its first source was used.
 *
 * Nothing here is a new endpoint. It reads the source dossier and the fact's evidence (`knowledge_map`), the memories
 * of a source (`GET /v2/memories?entry_id=`, always there), and related memories (`memory_linking`). A read the
 * deployment does not have, or that this session may not make, leaves its part out: the drawer never shows a
 * placeholder for it.
 */
import { edition } from "#edition"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import type { Api } from "../api.ts"
import { kindLabel } from "../board.tsx"
import { useFeatures } from "../features.ts"
import { localeOf, lookup, useI18n, type Language, type MessageKey } from "../i18n.ts"
import {
  KNOWLEDGE_MAP_FEATURE, MEMORY_LINKING_FEATURE, isUnavailable, knowledgeApi,
  type Dossier, type FactDetail, type KnowledgeApi, type RelatedMemories, type RelatedMemory,
} from "../knowledge-api.ts"
import { countText, factDateLines, formatPlainDate } from "../knowledge-model.ts"
import { navigateTo } from "../nav.ts"
import { recordHref } from "../x/open.ts"
import { isReplacedMemory, type Memory } from "../space-data.ts"
import { ErrorNote, formatDateTime, useErrorText } from "../ui.tsx"
import { IndexSteps, Meta, Processing, Related, Time, Usage, Versions } from "./KnowledgeDossier.tsx"

/** How one memory stands to another, in words. */
const RELATION_LABEL: Readonly<Record<string, MessageKey>> = {
  "updates:out": "chain.rel.replaces", "updates:in": "chain.rel.replacedBy",
  "merged_from:out": "chain.rel.mergedFrom", "merged_from:in": "chain.rel.mergedInto",
  "supports:out": "related.rel.sameSentence", "supports:in": "related.rel.sameSentence",
  "extends:out": "chain.rel.extends", "extends:in": "chain.rel.extendedBy",
  "derives:out": "chain.rel.derives", "derives:in": "chain.rel.derivedFrom",
  "contradicts:out": "chain.rel.contradicts", "contradicts:in": "chain.rel.contradicts",
}

export function relationLabel(item: Pick<RelatedMemory, "relation" | "direction">, language: Language): string {
  return lookup(language, RELATION_LABEL[`${item.relation}:${item.direction}`] ?? "", item.relation)
}

/** What the drawer is opened on. A fact and a memory are the same object seen from two pages. */
export type ChainSubject =
  | { readonly kind: "file"; readonly entryId: string; readonly label: string }
  | {
    readonly kind: "fact" | "memory"
    readonly memoryId: string
    readonly text: string
    /** Its source Entries, when the caller already has them: used where the evidence cannot be read. */
    readonly sourceIds?: readonly string[]
    /** Names of those Entries the caller knows (path or title), by id. */
    readonly sourceLabels?: Readonly<Record<string, string>>
  }

export const CHAIN_LAYERS = ["files", "knowledge", "memory", "context"] as const
export type ChainLayer = (typeof CHAIN_LAYERS)[number]

const LAYER_LABEL: Readonly<Record<ChainLayer, MessageKey>> = {
  files: "chain.files", knowledge: "chain.knowledge", memory: "chain.memory", context: "chain.context",
}

type ChainControl = { readonly open: (subject: ChainSubject) => void; readonly close: () => void }

const ChainContext = createContext<ChainControl>({ open: () => undefined, close: () => undefined })

/** From a file's chain to the file itself: its card in the Files page, and its contents where the console can read them. */
function OpenInFiles({ entryId }: { readonly entryId: string }) {
  const { t } = useI18n()
  const href = recordHref({ kind: "file", id: entryId, ...(edition.fileReads ? { tab: "content" } : {}) }, undefined)
  return (
    <a
      href={href} className="button button-small button-quiet"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigateTo(href)
      }}
    >
      {t("chain.openInFiles")}
    </a>
  )
}

/** Opens the Source chain drawer from anywhere below `ChainHost`. */
export function useChain(): ChainControl {
  return useContext(ChainContext)
}

/** A source named on a page: its name, a button that opens its chain. */
export function SourceLink({ entryId, label, className = "kn-source" }: { readonly entryId: string; readonly label: string; readonly className?: string }) {
  const chain = useChain()
  return (
    <button type="button" className={className} title={label} onClick={() => { chain.open({ kind: "file", entryId, label }) }}>
      {label}
    </button>
  )
}

/** The button under a file or a memory in a detail card. */
export function ChainButton({ subject }: { readonly subject: ChainSubject }) {
  const { t } = useI18n()
  const chain = useChain()
  return <button type="button" className="button button-small button-quiet chain-open" onClick={() => { chain.open(subject) }}>{t("chain.show")}</button>
}

// ---- the four steps at the top ----

/** The chain as four cells; the one the subject belongs to is marked. A value the page could not read is a dash. */
export function ChainSteps({ current, values }: { readonly current: ChainLayer; readonly values: Readonly<Partial<Record<ChainLayer, string>>> }) {
  const { t } = useI18n()
  return (
    <ol className="chain-steps" aria-label={t("chain.title")}>
      {CHAIN_LAYERS.map((layer) => (
        <li key={layer} aria-current={layer === current ? "step" : undefined}>
          <span className="chain-step-name">{t(LAYER_LABEL[layer])}</span>
          <span className="chain-step-value">{values[layer] ?? "–"}</span>
        </li>
      ))}
    </ol>
  )
}

function Section({ layer, count, children }: { readonly layer: ChainLayer; readonly count?: string | undefined; readonly children: ReactNode }) {
  const { t } = useI18n()
  return (
    <section className="kn-d-section chain-section" aria-label={t(LAYER_LABEL[layer])}>
      <h4 className="chain-layer">{t(LAYER_LABEL[layer])}{count !== undefined && <> <span className="kn-count">{count}</span></>}</h4>
      {children}
    </section>
  )
}

/** A part of the chain this deployment or this session cannot read: one muted line, not a silent gap. */
function Unavailable() {
  const { t } = useI18n()
  return <p className="small muted chain-unavailable">{t("chain.unavailable")}</p>
}

function MemoryRows({ memories, onOpen }: { readonly memories: readonly Memory[]; readonly onOpen: (subject: ChainSubject) => void }) {
  const { language } = useI18n()
  return (
    <ul className="chain-memories">
      {memories.map((memory) => {
        const status = isReplacedMemory(memory) ? "superseded" : memory.status
        return (
          <li key={memory.id}>
            <button type="button" onClick={() => { onOpen({ kind: "memory", memoryId: memory.id, text: memory.text, sourceIds: (memory.sources ?? []).map((source) => source.entry_id) }) }}>
              <span className={`glyph glyph-memory glyph-${status}`} aria-hidden="true" />
              <span className="chain-memory-text">{memory.text}</span>
              <span className="kn-tag kn-tag-quiet">{kindLabel(memory.kind, language)}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

// ---- from a file ----

export type FileChainData = {
  /** `undefined`: the deployment has no knowledge map, or this session may not read dossiers. */
  readonly dossier?: Dossier | undefined
  /** The memories distilled from the file; `more` when the first page was not all of them. */
  readonly memories?: { readonly items: readonly Memory[]; readonly more: boolean } | undefined
}

/** The chain of one file, given what was read. Rendered on its own in the tests. */
export function FileChainView({ label, data, onOpen }: { readonly label: string; readonly data: FileChainData; readonly onOpen: (subject: ChainSubject) => void }) {
  const { t, language } = useI18n()
  const { dossier, memories } = data
  const n = (value: number) => value.toLocaleString(localeOf(language))
  const memoryCount = memories === undefined ? undefined : `${n(memories.items.length)}${memories.more ? "+" : ""}`
  const openFile = (entryId: string, name: string) => { onOpen({ kind: "file", entryId, label: name }) }
  return (
    <>
      <p className="kn-drawer-kind">{t("chain.title")}</p>
      <h3 className="kn-drawer-title" tabIndex={-1}>{dossier?.metadata.title ?? label}</h3>
      {dossier?.metadata.path !== undefined && <p className="small muted kn-break"><code>{dossier.metadata.path}</code></p>}
      <ChainSteps
        current="files"
        values={{
          ...(dossier === undefined ? {} : {
            files: t("chain.n.versions", { n: n(dossier.stored_by.versions) }),
            knowledge: t("chain.n.facts", { n: n(dossier.processing.outputs.facts.count) }),
            context: t("chain.n.retrievals", { n: n(dossier.usage.retrievals.total) }),
          }),
          ...(memoryCount === undefined ? {} : { memory: t("chain.n.memories", { n: memoryCount }) }),
        }}
      />
      <Section layer="files">
        {dossier === undefined ? <Unavailable /> : <Versions storedBy={dossier.stored_by} />}
      </Section>
      <Section layer="knowledge">
        {dossier === undefined ? <Unavailable /> : <Processing processing={dossier.processing} steps={false} />}
      </Section>
      <Section layer="memory" count={memoryCount}>
        {memories === undefined
          ? <Unavailable />
          : memories.items.length === 0 ? <p className="small muted">{t("chain.noMemories")}</p> : <MemoryRows memories={memories.items} onOpen={onOpen} />}
      </Section>
      <Section layer="context">
        {dossier === undefined ? <Unavailable /> : <Usage usage={dossier.usage} />}
      </Section>
      {dossier !== undefined && (
        <details className="chain-more">
          <summary>{t("chain.details")}</summary>
          <Meta meta={dossier.metadata} />
          <IndexSteps processing={dossier.processing} errors={false} />
          <Time time={dossier.time} />
          <Related relations={dossier.relations} truncated={dossier.relations_truncated === true} onOpen={openFile} />
        </details>
      )}
    </>
  )
}

// ---- from a fact or a memory ----

export type MemoryChainData = {
  /** The fact's evidence (`knowledge_map`). Absent for a memory that is not a distilled fact, or where it cannot be read. */
  readonly detail?: FactDetail | undefined
  /** `memory_linking`. */
  readonly related?: RelatedMemories | undefined
  /** The dossier of its first source: how that source was used. */
  readonly source?: Dossier | undefined
}

/** The chain of one fact or memory, given what was read. Rendered on its own in the tests. */
export function MemoryChainView({ subject, data, onOpen }: {
  readonly subject: Extract<ChainSubject, { readonly kind: "fact" | "memory" }>
  readonly data: MemoryChainData
  readonly onOpen: (subject: ChainSubject) => void
}) {
  const { t, language } = useI18n()
  const { detail, related, source } = data
  const n = (value: number) => value.toLocaleString(localeOf(language))
  const evidence = detail?.evidence ?? []
  const sourceIds = evidence.length > 0 ? [...new Set(evidence.map((item) => item.entry_id))] : (subject.sourceIds ?? [])
  const dates = detail === undefined ? [] : factDateLines(detail.dates)
  return (
    <>
      <p className="kn-drawer-kind">{t("chain.title")}</p>
      <h3 className="kn-drawer-title" tabIndex={-1}>{subject.text}</h3>
      <ChainSteps
        current={subject.kind === "fact" ? "knowledge" : "memory"}
        values={{
          ...(sourceIds.length === 0 ? {} : { files: t("chain.n.sources", { n: n(sourceIds.length) }) }),
          ...(detail === undefined ? {} : { knowledge: t("chain.n.quotes", { n: n(evidence.length) }) }),
          ...(related === undefined ? {} : { memory: t("chain.n.related", { n: `${n(related.data.length)}${related.has_more ? "+" : ""}` }) }),
          ...(source?.usage.memory_served === undefined ? {} : { context: t("chain.n.served", { n: n(source.usage.memory_served.count) }) }),
        }}
      />
      {sourceIds.length > 0 && (
        <Section layer="files" count={n(sourceIds.length)}>
          {evidence.length > 0
            ? (
              <ol className="chain-evidence">
                {evidence.map((item) => {
                  const name = item.path ?? subject.sourceLabels?.[item.entry_id] ?? t("chain.unnamed")
                  return (
                  <li key={item.evidence_id}>
                    <p className="kn-d-line">
                      <button type="button" className="kn-source" title={name} onClick={() => { onOpen({ kind: "file", entryId: item.entry_id, label: name }) }}>
                        {name}
                      </button>
                      {item.stale && <span className="kn-tag kn-tag-quiet">{t("kn.evidence.stale")}</span>}
                    </p>
                    {/* Which version the quote is from, in words; the version id is only in the tooltip. */}
                    <p className="small muted kn-d-meta"><span title={item.version_id}>{t(item.stale ? "chain.version.earlier" : "chain.version.current")}</span></p>
                    {item.quote !== undefined && <blockquote className="kn-quote">{item.quote}</blockquote>}
                  </li>
                  )
                })}
              </ol>
            )
            : (
              <ul className="chain-evidence">
                {sourceIds.map((entryId) => {
                  const name = subject.sourceLabels?.[entryId] ?? t("chain.unnamed")
                  return (
                    <li key={entryId}>
                      <button type="button" className="kn-source" title={name} onClick={() => { onOpen({ kind: "file", entryId, label: name }) }}>{name}</button>
                    </li>
                  )
                })}
              </ul>
            )}
        </Section>
      )}
      {detail !== undefined && (
        <Section layer="knowledge">
          <p className="kn-d-line">
            <span className="kn-tag">{kindLabel(detail.kind, language)}</span>
            {detail.status === "candidate" && <span className="kn-tag kn-tag-quiet">{t("kn.fact.candidate")}</span>}
            <span className="small muted">{t("kn.fact.sources", { n: countText(detail.sources.files, language), m: countText(detail.sources.independent, language) })}</span>
          </p>
          {dates.length > 0 && (
            <p className="kn-dates small muted">
              {dates.map((line) => (
                <span key={line.key}>
                  {line.key === "stated" && t("kn.date.stated", { date: formatPlainDate(line.value, language) })}
                  {line.key === "occurred" && t("kn.date.occurred", { date: formatPlainDate(line.value.slice(0, 10), language) })}
                  {line.key === "written" && t("kn.date.written", { time: formatDateTime(line.value, language) })}
                </span>
              ))}
            </p>
          )}
          {evidence.length === 0 && detail.quote !== undefined && <blockquote className="kn-quote">{detail.quote}</blockquote>}
        </Section>
      )}
      {related === undefined && <Section layer="memory"><Unavailable /></Section>}
      {related !== undefined && (
        <Section layer="memory" count={`${n(related.data.length)}${related.has_more ? "+" : ""}`}>
          {related.data.length === 0
            ? <p className="small muted">{t("chain.noRelated")}</p>
            : (
              <ul className="chain-memories">
                {related.data.map((item) => (
                  <li key={`${item.relation}-${item.direction}-${item.memory.id}`}>
                    <button type="button" onClick={() => { onOpen({ kind: "memory", memoryId: item.memory.id, text: item.memory.text, sourceIds: (item.memory.sources ?? []).map((row) => row.entry_id) }) }}>
                      <span className="kn-tag">{relationLabel(item, language)}</span>
                      <span className="chain-memory-text">{item.memory.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </Section>
      )}
      {source === undefined && sourceIds.length > 0 && <Section layer="context"><Unavailable /></Section>}
      {source !== undefined && (
        <Section layer="context">
          <p className="small muted kn-break">{t("chain.usageOf", { name: source.metadata.path ?? source.metadata.title })}</p>
          <Usage usage={source.usage} />
        </Section>
      )}
    </>
  )
}

// ---- loading ----

type Loaded =
  | { readonly kind: "file"; readonly data: FileChainData }
  | { readonly kind: "memory"; readonly data: MemoryChainData }

/** A read that may be missing here: the value, or `undefined` when the deployment or the session does not have it. */
async function optional<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read
  } catch (caught) {
    if (isUnavailable(caught)) return undefined
    throw caught
  }
}

/** Everything the drawer shows for one subject. Reads only what the deployment's feature list says exists. */
export async function loadChain(client: KnowledgeApi, features: ReadonlySet<string>, subject: ChainSubject): Promise<Loaded> {
  const map = features.has(KNOWLEDGE_MAP_FEATURE)
  if (subject.kind === "file") {
    const [dossier, memories] = await Promise.all([
      map ? optional(client.dossier(subject.entryId)) : undefined,
      optional(client.memoriesOf(subject.entryId)),
    ])
    return { kind: "file", data: { dossier, memories: memories === undefined ? undefined : { items: memories.data, more: memories.next_cursor !== undefined } } }
  }
  const [detail, related] = await Promise.all([
    map ? optional(client.fact(`fact:${subject.memoryId}`)) : undefined,
    features.has(MEMORY_LINKING_FEATURE) ? optional(client.related(subject.memoryId)) : undefined,
  ])
  const first = detail?.evidence?.[0]?.entry_id ?? subject.sourceIds?.[0]
  const source = map && first !== undefined ? await optional(client.dossier(first)) : undefined
  return { kind: "memory", data: { detail, related, source } }
}

function subjectKey(subject: ChainSubject): string {
  return subject.kind === "file" ? `file:${subject.entryId}` : `memory:${subject.memoryId}`
}

function Body({ client, features, subject, onOpen }: {
  readonly client: KnowledgeApi
  readonly features: ReadonlySet<string> | undefined
  readonly subject: ChainSubject
  readonly onOpen: (subject: ChainSubject) => void
}) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const [loaded, setLoaded] = useState<Loaded | undefined>(undefined)
  const [error, setError] = useState("")
  const key = subjectKey(subject)
  const latest = useRef(subject)
  latest.current = subject
  useEffect(() => {
    if (features === undefined) return
    let stopped = false
    setLoaded(undefined)
    setError("")
    loadChain(client, features, latest.current).then((found) => { if (!stopped) setLoaded(found) }, (caught: unknown) => { if (!stopped) setError(errorText(caught)) })
    return () => { stopped = true }
  }, [client, features, key, errorText])
  if (error !== "") {
    return (
      <>
        <p className="kn-drawer-kind">{t("chain.title")}</p>
        <h3 className="kn-drawer-title" tabIndex={-1}>{subject.kind === "file" ? subject.label : subject.text}</h3>
        <ErrorNote>{error}</ErrorNote>
      </>
    )
  }
  if (loaded === undefined) {
    return (
      <>
        <p className="kn-drawer-kind">{t("chain.title")}</p>
        <h3 className="kn-drawer-title" tabIndex={-1}>{subject.kind === "file" ? subject.label : subject.text}</h3>
        <p className="muted small" role="status">{t("common.loading")}</p>
      </>
    )
  }
  if (subject.kind === "file") return <FileChainView label={subject.label} data={loaded.kind === "file" ? loaded.data : {}} onOpen={onOpen} />
  return <MemoryChainView subject={subject} data={loaded.kind === "memory" ? loaded.data : {}} onOpen={onOpen} />
}

/**
 * Holds the one drawer of the console. Pages call `useChain().open(...)`; following a link inside the drawer opens
 * the next subject in place, and Back returns to the one before. Esc closes it.
 */
export function ChainHost({ api, resetKey, children }: { readonly api: Api; readonly resetKey?: string; readonly children: ReactNode }) {
  const { t } = useI18n()
  const client = useMemo(() => knowledgeApi(api), [api])
  const features = useFeatures(api)
  const [trail, setTrail] = useState<readonly ChainSubject[]>([])
  const panel = useRef<HTMLElement>(null)
  const subject = trail.at(-1)
  // What had focus when the drawer opened: Esc and × give focus back to it.
  const opener = useRef<HTMLElement | null>(null)
  const open = useCallback((next: ChainSubject) => {
    // The latest control outside the drawer that opened it, so focus goes back to the link the drawer now answers.
    if (document.activeElement instanceof HTMLElement && !(panel.current?.contains(document.activeElement) ?? false)) opener.current = document.activeElement
    setTrail([next])
  }, [])
  const close = useCallback(() => {
    opener.current = null
    setTrail([])
  }, [])
  const dismiss = useCallback(() => {
    const back = opener.current
    close()
    if (back?.isConnected === true) back.focus()
    else document.getElementById("main")?.focus()
  }, [close])
  const follow = useCallback((next: ChainSubject) => {
    setTrail((current) => (current.length > 0 && subjectKey(current.at(-1) as ChainSubject) === subjectKey(next) ? current : [...current, next]))
  }, [])
  const control = useMemo(() => ({ open, close }), [open, close])
  const shown = subject !== undefined
  const key = subject === undefined ? "" : subjectKey(subject)
  useEffect(() => {
    if (!shown) return
    // Esc closes the topmost layer only. Heard first (capture), so the card under the drawer never sees it; one that
    // comes from a palette, picker or dialog opened over the drawer belongs to that layer and is left alone. The detail card
    // (a dialog when it floats, below the drawer) is not such a layer.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('[role="dialog"]:not(.detail), [role="listbox"], [role="combobox"]') !== null) return
      event.preventDefault()
      event.stopImmediatePropagation()
      dismiss()
    }
    window.addEventListener("keydown", onKey, true)
    return () => { window.removeEventListener("keydown", onKey, true) }
  }, [shown, dismiss])
  useEffect(() => { if (key !== "") panel.current?.querySelector<HTMLElement>(".kn-drawer-title")?.focus() }, [key])
  // The drawer belongs to the page it was opened on: changing page closes it.
  useEffect(() => { close() }, [resetKey, close])
  useEffect(() => {
    window.addEventListener("popstate", close)
    return () => { window.removeEventListener("popstate", close) }
  }, [close])
  return (
    <ChainContext.Provider value={control}>
      {children}
      {subject !== undefined && (
        <aside ref={panel} className="kn-drawer chain-drawer" aria-label={t("chain.title")}>
          <div className="chain-drawer-bar">
            <button type="button" className="button button-small button-quiet" disabled={trail.length <= 1} onClick={() => { setTrail((current) => current.slice(0, -1)) }}>{t("chain.back")}</button>
            {subject.kind === "file" && <OpenInFiles entryId={subject.entryId} />}
            <button type="button" className="button button-small button-quiet" onClick={dismiss}>{t("common.close")}</button>
          </div>
          <Body client={client} features={features} subject={subject} onOpen={follow} />
        </aside>
      )}
    </ChainContext.Provider>
  )
}
