/**
 * The Context page: the last link of the chain, what an agent receives. Two tabs, both mounted so that switching keeps
 * each one's question and result: Inspect context (one question, the context pack grouped by the kinds the composition
 * strip names, with why each item was chosen) and Test requests (search, context and answer requests with the code
 * that makes them). The Space control in the page header sets the Space of both. "Test this request" hands the
 * inspected question, tier, budget and Space to Test requests in memory; `?trace=` (links from request logs) opens Test
 * requests with the logged request.
 *
 * Every source named here opens the Sources drawer.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"

import { managesTeam, type Api, type Session } from "../api.ts"
import { localeOf, lookup, useI18n } from "../i18n.ts"
import { knowledgeApi, type ContextItem, type ContextPack, type KnowledgeApi } from "../knowledge-api.ts"
import { formatPlainDate, originOf, selectionLabel, truncateQuote } from "../knowledge-model.ts"
import { kindOf, type ItemKind } from "../layers/context-layers.ts"
import { ContextStrip } from "../layers/ContextStrip.tsx"
import { Disclosure } from "../layers/Disclosure.tsx"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { GetStartedEmpty } from "../modules/kit/GetStartedEmpty.tsx"
import { Markdown } from "../observe/Markdown.tsx"
import { SpaceMeta } from "../picker.tsx"
import { useBareSpace } from "../space-content.ts"
import { loadSpaces, setCurrentSpace, useSpaces } from "../space-store.ts"
import { ErrorNote, ErrorState, PageHeader, PagePending, StateBlock, Time } from "../ui.tsx"
import { Playground, type TestHandoff } from "./Playground.tsx"
import { SourceLink } from "./SourceChain.tsx"

// ---- inspect ----

const TIERS = ["fast", "standard", "deep"] as const
export type InspectTier = (typeof TIERS)[number]

/** The request that produced a pack: the result is marked stale once the form no longer matches it. */
export type InspectRequest = {
  readonly question: string
  readonly tier: InspectTier
  readonly budget: number | undefined
  readonly spaceId: string
}

/** Groups of the Inspect list, named like the strip's kinds, so each item has one name on the page. */
const GROUPS: readonly { readonly title: "kn.inspect.facts" | "kn.inspect.tables" | "kn.inspect.memories" | "kn.inspect.passages" | "kn.inspect.changes"; readonly kinds: readonly ItemKind[]; readonly always: boolean }[] = [
  { title: "kn.inspect.facts", kinds: ["fact"], always: true },
  { title: "kn.inspect.tables", kinds: ["table"], always: true },
  { title: "kn.inspect.memories", kinds: ["memory", "profile"], always: false },
  { title: "kn.inspect.passages", kinds: ["file", "skill"], always: true },
  { title: "kn.inspect.changes", kinds: ["change"], always: false },
]

/** Text compared without case, spaces and punctuation: a quote that only repeats the statement is not shown again. */
export function sameText(a: string, b: string): boolean {
  const plain = (text: string) => text.toLowerCase().replaceAll(/[\s\p{P}\p{S}]+/gu, "")
  return plain(a) === plain(b)
}

/** The statement an item carries (a memory or a fact), when it has one apart from its quote. */
function statementOf(item: ContextItem, kind: ItemKind): string | undefined {
  if (item.memory !== undefined) return item.memory.text
  return kind === "fact" || kind === "memory" || kind === "profile" ? item.text : undefined
}

function InspectItem({ item, kind }: { readonly item: ContextItem; readonly kind: ItemKind }) {
  const { t, language } = useI18n()
  const statement = statementOf(item, kind)
  const quote = statement !== undefined && (statement === item.text || sameText(statement, item.text)) ? undefined : item.text
  // "Fact in place of passage" and "Recent change" only repeat the group's name.
  const redundant = (kind === "fact" && item.selected_by === "knowledge") || (kind === "change" && item.selected_by === "recent_change")
  const reason = redundant ? undefined : selectionLabel(item.selected_by, (key, fallback) => lookup(language, key, fallback))
  return (
    <li className="kn-hit">
      <div className="kn-hit-head">
        <span className="kn-cite">[{item.citation_id}]</span>
        <SourceLink entryId={item.entry_id} label={originOf(item)} />
        {reason !== undefined && <span className="kn-tag">{reason}</span>}
        {item.flags?.map((flag) => <span key={flag.type} className="kn-tag kn-tag-warn">{lookup(language, `kn.flag.${flag.type}`, lookup(language, "kn.by.other", "Other"))}</span>)}
        {item.newer_source !== undefined && <span className="kn-tag kn-tag-warn kn-tag-case">{t("kn.inspect.olderThan", { c: item.newer_source })}</span>}
      </div>
      {statement !== undefined && <p className="kn-statement">{statement}</p>}
      {quote !== undefined && (
        <div className={statement === undefined ? "kn-hit-text" : "kn-hit-text kn-quote"}>
          <Markdown text={truncateQuote(quote, statement === undefined ? 400 : 160)} className="md-compact" />
        </div>
      )}
      <p className="kn-dates small muted">
        {item.stated_date !== undefined && <span>{t("kn.date.stated", { date: formatPlainDate(item.stated_date, language) })}</span>}
        {item.modified_at !== undefined && <span>{t("kn.date.version", { time: "" }).trim()} <Time value={item.modified_at} /></span>}
      </p>
    </li>
  )
}

function InspectGroup({ title, items }: { readonly title: string; readonly items: readonly ContextItem[] }) {
  const { t, language } = useI18n()
  return (
    <section className="kn-inspect-group" aria-label={title}>
      <h3>{title}<span>{items.length.toLocaleString(localeOf(language))}</span></h3>
      {items.length === 0 ? <p className="muted small">{t("kn.inspect.none")}</p> : <ol>{items.map((item) => <InspectItem key={item.citation_id} item={item} kind={kindOf(item)} />)}</ol>}
    </section>
  )
}

export function InspectResult({ pack, onTest }: { readonly pack: ContextPack; readonly onTest?: (() => void) | undefined }) {
  const { t } = useI18n()
  const groups = GROUPS.map((group) => ({ ...group, items: pack.items.filter((item) => group.kinds.includes(kindOf(item))) }))
    .filter((group) => group.always || group.items.length > 0)
  if (pack.items.length === 0) {
    return (
      <div className="kn-inspect-result">
        <StateBlock
          title={t("kn.inspect.empty")}
          action={<><NextLink href="/files">{t("kn.inspect.openFiles")}</NextLink><NextLink href="/knowledge">{t("kn.inspect.processing")}</NextLink></>}
        />
      </div>
    )
  }
  return (
    <div className="kn-inspect-result">
      <ContextStrip pack={pack} />
      <div className="kn-inspect-groups">
        {groups.map((group) => <InspectGroup key={group.title} title={t(group.title)} items={group.items} />)}
      </div>
      {(pack.partial || onTest !== undefined) && (
        <p className="kn-inspect-foot small">
          {pack.partial && <span className="kn-alert">{t("kn.inspect.partial")}</span>}
          {onTest !== undefined && (
            <button type="button" className="text-link next-link" onClick={onTest}>
              {t("kn.inspect.playground")}<span aria-hidden="true"> →</span>
            </button>
          )}
        </p>
      )}
    </div>
  )
}

/**
 * `spaceId` is undefined while the Space list is still being read (or could not be read): the form is drawn at once,
 * running waits for it.
 */
export function Inspect({ client, spaceId, onTest }: {
  readonly client: KnowledgeApi
  readonly spaceId: string | undefined
  readonly onTest?: ((request: InspectRequest) => void) | undefined
}) {
  const { t } = useI18n()
  // `?q=` (the palette's "Compile context for …") fills the field; nothing is sent until the person runs it.
  const [question, setQuestion] = useState(() => (typeof location === "undefined" ? "" : new URLSearchParams(location.search).get("q") ?? ""))
  const [tier, setTier] = useState<InspectTier>("standard")
  const [budget, setBudget] = useState("")
  const [pack, setPack] = useState<ContextPack | undefined>(undefined)
  const [ran, setRan] = useState<InspectRequest | undefined>(undefined)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<unknown>(undefined)
  const budgetValue = budget.trim() === "" ? undefined : Number(budget)
  const budgetBad = budgetValue !== undefined && !(Number.isInteger(budgetValue) && budgetValue >= 500 && budgetValue <= 16000)
  useEffect(() => { setPack(undefined); setRan(undefined); setError(undefined) }, [spaceId])
  const stale = ran !== undefined && (ran.question !== question.trim() || ran.tier !== tier || ran.budget !== budgetValue)
  const run = async () => {
    if (question.trim() === "" || budgetBad || spaceId === undefined || running) return
    const request: InspectRequest = { question: question.trim(), tier, budget: budgetValue, spaceId }
    setRunning(true)
    setError(undefined)
    try {
      setPack(await client.inspect({ question: request.question, spaceId, tier, ...(budgetValue === undefined ? {} : { budgetTokens: budgetValue }) }))
      setRan(request)
    } catch (caught) {
      setError(caught)
    } finally {
      setRunning(false)
    }
  }
  return (
    <section className="kn-section" aria-label={t("kn.inspect")}>
      <form className="kn-inspect-form" onSubmit={(event) => { event.preventDefault(); void run() }}>
        <label className="field kn-question">
          <span>{t("kn.inspect.question")}</span>
          <input type="search" value={question} maxLength={1000} placeholder={t("kn.inspect.placeholder")} onChange={(event) => { setQuestion(event.target.value) }} />
        </label>
        <button type="submit" className="button button-primary" disabled={question.trim() === "" || budgetBad || spaceId === undefined} aria-busy={running || undefined}>
          {t("kn.inspect.run")}
        </button>
        <div className="kn-inspect-options">
          <div className="segments" role="radiogroup" aria-label={t("kn.inspect.tier")}>
            {TIERS.map((item) => (
              <button key={item} type="button" role="radio" aria-checked={tier === item} title={t(`kn.tier.${item}.hint`)} onClick={() => { setTier(item) }}>{t(`kn.tier.${item}`)}</button>
            ))}
          </div>
          <Disclosure help label={t("ctx.tier.help")} className="help-pop"><p>{t("ctx.tier.helpBody")}</p></Disclosure>
          <label className="kn-budget">
            <span className="small muted">{t("kn.inspect.budget")}</span>
            <input
              type="number" inputMode="numeric" min={500} max={16000} step={100} value={budget}
              aria-invalid={budgetBad} onChange={(event) => { setBudget(event.target.value) }}
            />
          </label>
        </div>
      </form>
      {budgetBad && <p className="field-error">{t("kn.inspect.budgetRange")}</p>}
      <ErrorNote error={error} />
      {pack !== undefined && ran !== undefined && (
        <p className="kn-inspect-for small" data-stale={stale || undefined} role="status">
          {stale ? t("kn.inspect.stale") : t("kn.inspect.resultFor", { question: ran.question })}
        </p>
      )}
      {pack !== undefined && (
        <div className={stale ? "kn-inspect-stale" : undefined}>
          <InspectResult pack={pack} onTest={onTest === undefined || ran === undefined ? undefined : () => { onTest(ran) }} />
        </div>
      )}
    </section>
  )
}

export type ContextTab = "inspect" | "retrieval"

/** The tab an address opens: a trace link opens Test requests. */
export function contextTabOf(search: string): ContextTab {
  return new URLSearchParams(search).has("trace") ? "retrieval" : "inspect"
}

export function Context({ api, session }: { readonly api: Api; readonly session: Session }) {
  const { t } = useI18n()
  const client = useMemo(() => knowledgeApi(api), [api])
  const [tab, setTab] = useState<ContextTab>(() => contextTabOf(typeof location === "undefined" ? "" : location.search))
  const [handoff, setHandoff] = useState<TestHandoff | undefined>(undefined)
  const shared = useSpaces(api)
  const spaceFailed = shared.spaces === undefined && shared.error !== undefined
  const noSpaces = shared.spaces !== undefined && shared.spaces.length === 0
  // In an empty Space every question comes back empty: the page says how to fill it instead of offering the form.
  const bare = useBareSpace(api, shared.current?.id)
  const tabs: readonly (readonly [ContextTab, string])[] = [["inspect", t("ctx.tab.inspect")], ["retrieval", t("ctx.tab.retrieval")]]
  const test = (request: InspectRequest) => {
    setHandoff((before) => ({ ...request, seq: (before?.seq ?? 0) + 1 }))
    setTab("retrieval")
  }
  let body: ReactNode
  if (noSpaces) {
    body = (
      <StateBlock title={t("quickstart.noSpace")} action={<NextLink href="/spaces">{t("ctx.noSpaces.create")}</NextLink>}>
        {t("ctx.noSpaces.body")}
      </StateBlock>
    )
  } else if (bare === undefined && !spaceFailed) {
    body = <PagePending rows={2} />
  } else if (bare === true) {
    body = <GetStartedEmpty manages={managesTeam(session)} />
  } else {
    body = (
      <>
        <div id="ctx-panel-inspect" role="tabpanel" aria-labelledby="ctx-tab-inspect" className="ctx-panel" hidden={tab !== "inspect"}>
          <p className="ctx-lead muted small">{t("ctx.inspect.lead")}</p>
          <Inspect client={client} spaceId={shared.current?.id} onTest={test} />
        </div>
        <div id="ctx-panel-retrieval" role="tabpanel" aria-labelledby="ctx-tab-retrieval" className="ctx-panel" hidden={tab !== "retrieval"}>
          <p className="ctx-lead muted small">{t("ctx.retrieval.lead")}</p>
          <Playground api={api} session={session} handoff={handoff} spacesErrorShown={spaceFailed} />
        </div>
      </>
    )
  }
  return (
    <>
      <PageHeader route="/context" space={<SpaceMeta spaces={shared.spaces} current={shared.current} failed={shared.error !== undefined} onChange={setCurrentSpace} />} />
      <div className="ctx-tabs-row">
        <div className="tabs view-tabs" role="tablist" aria-label={t("context.title")}>
          {tabs.map(([id, label]) => (
            <button key={id} type="button" role="tab" id={`ctx-tab-${id}`} aria-controls={`ctx-panel-${id}`} aria-selected={tab === id} onClick={() => { setTab(id) }}>{label}</button>
          ))}
        </div>
        <Disclosure help label={t("ctx.tabs.help")}><p>{t("ctx.tabs.helpBody")}</p></Disclosure>
      </div>
      {spaceFailed && <ErrorState error={shared.error} onRetry={() => { loadSpaces(api, { force: true }).catch(() => undefined) }} />}
      {body}
    </>
  )
}
