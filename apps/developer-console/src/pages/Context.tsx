/**
 * The Context page: the last link of the chain, what an agent receives. Two tabs: Inspect (one question, the context
 * pack grouped into facts, tables and passages, with why each item was chosen) and Retrieval (search, context and
 * answer requests, with the code that makes them; this was the Playground page). `?trace=` opens Retrieval with the
 * trace's request, as links from request logs do.
 *
 * Every source named here opens the Source chain drawer.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"

import type { Api, Session } from "../api.ts"
import { lookup, useI18n } from "../i18n.ts"
import { knowledgeApi, type ContextItem, type ContextPack, type KnowledgeApi } from "../knowledge-api.ts"
import { formatPlainDate, groupInspect, originOf, selectionOf, truncateQuote } from "../knowledge-model.ts"
import { ErrorNote, formatDateTime, PageHeader, useErrorText } from "../ui.tsx"
import { SpacePicker } from "../picker.tsx"
import { setCurrentSpace, useSpaces } from "../space-store.ts"
import { SpaceNotice } from "../space-notice.tsx"
import { Playground } from "./Playground.tsx"
import { ContextStrip } from "../layers/ContextStrip.tsx"
import { SourceLink } from "./SourceChain.tsx"

// ---- inspect ----

const TIERS = ["fast", "standard", "deep"] as const

function selectionText(selectedBy: string, language: "zh" | "en"): string {
  const { reason, n } = selectionOf(selectedBy)
  const label = lookup(language, `kn.by.${reason}`, reason)
  return n === undefined ? label : `${label} ${String(n)}`
}

function InspectItem({ item, statement }: { readonly item: ContextItem; readonly statement?: string }) {
  const { t, language } = useI18n()
  return (
    <li className="kn-hit">
      <div className="kn-hit-head">
        <span className="kn-cite">[{item.citation_id}]</span>
        <SourceLink entryId={item.entry_id} label={originOf(item)} />
        <span className="kn-tag" title={t("kn.inspect.selectedBy")}>{selectionText(item.selected_by, language)}</span>
        {item.flags?.map((flag) => <span key={flag.type} className="kn-tag kn-tag-warn">{lookup(language, `kn.flag.${flag.type}`, flag.type)}</span>)}
        {item.newer_source !== undefined && <span className="kn-tag kn-tag-warn kn-tag-case">{t("kn.inspect.olderThan", { c: item.newer_source })}</span>}
      </div>
      {statement !== undefined && <p className="kn-statement">{statement}</p>}
      <p className={statement === undefined ? "kn-hit-text" : "kn-hit-text kn-quote"}>{statement === undefined ? truncateQuote(item.text, 400) : truncateQuote(item.text, 160)}</p>
      <p className="kn-dates small muted">
        {item.stated_date !== undefined && <span>{t("kn.date.stated", { date: formatPlainDate(item.stated_date, language) })}</span>}
        {item.modified_at !== undefined && <span>{t("kn.date.version", { time: formatDateTime(item.modified_at, language) })}</span>}
      </p>
    </li>
  )
}

function InspectGroup({ title, items, render }: { readonly title: string; readonly items: readonly ContextItem[]; readonly render: (item: ContextItem) => ReactNode }) {
  const { t } = useI18n()
  return (
    <section className="kn-inspect-group" aria-label={title}>
      <h3>{title}<span>{items.length.toLocaleString("en-US")}</span></h3>
      {items.length === 0 ? <p className="muted small">{t("kn.inspect.none")}</p> : <ol>{items.map(render)}</ol>}
    </section>
  )
}

export function InspectResult({ pack, onTrace }: { readonly pack: ContextPack; readonly onTrace?: (() => void) | undefined }) {
  const { t } = useI18n()
  const groups = groupInspect(pack)
  const trace = `/context?trace=${encodeURIComponent(pack.pack_id)}`
  return (
    <div className="kn-inspect-result">
      {pack.items.length > 0 && <ContextStrip pack={pack} />}
      {pack.items.length === 0
        ? <p className="muted">{t("kn.inspect.empty")}</p>
        : (
          <div className="kn-inspect-groups">
            <InspectGroup title={t("kn.inspect.facts")} items={groups.facts} render={(item) => <InspectItem key={item.citation_id} item={item} statement={item.memory?.text ?? item.text} />} />
            <InspectGroup title={t("kn.inspect.tables")} items={groups.tables} render={(item) => <InspectItem key={item.citation_id} item={item} />} />
            <InspectGroup title={t("kn.inspect.passages")} items={groups.passages} render={(item) => <InspectItem key={item.citation_id} item={item} />} />
          </div>
        )}
      <p className="kn-inspect-foot small">
        <span>{t("kn.inspect.tokens", { used: pack.tokens_used.toLocaleString("en-US"), budget: pack.budget_tokens.toLocaleString("en-US") })}</span>
        {pack.partial && <span className="kn-alert">{t("kn.inspect.partial")}</span>}
        <a
          href={trace} className="text-link"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || onTrace === undefined) return
            event.preventDefault()
            history.replaceState(history.state, "", trace)
            onTrace()
          }}
        >
          {t("kn.inspect.playground")}
        </a>
      </p>
    </div>
  )
}

/** `spaceId` is undefined while the Space list is still being read: the form is drawn at once, running waits for it. */
export function Inspect({ client, spaceId, onTrace }: { readonly client: KnowledgeApi; readonly spaceId: string | undefined; readonly onTrace?: (() => void) | undefined }) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const [question, setQuestion] = useState("")
  const [tier, setTier] = useState<(typeof TIERS)[number]>("standard")
  const [budget, setBudget] = useState("")
  const [pack, setPack] = useState<ContextPack | undefined>(undefined)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState("")
  const budgetValue = budget.trim() === "" ? undefined : Number(budget)
  const budgetBad = budgetValue !== undefined && !(Number.isInteger(budgetValue) && budgetValue >= 500 && budgetValue <= 16000)
  useEffect(() => { setPack(undefined); setError("") }, [spaceId])
  const run = async () => {
    if (question.trim() === "" || budgetBad || spaceId === undefined) return
    setRunning(true)
    setError("")
    try {
      setPack(await client.inspect({ question: question.trim(), spaceId, tier, ...(budgetValue === undefined ? {} : { budgetTokens: budgetValue }) }))
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setRunning(false)
    }
  }
  return (
    <section className="kn-section" aria-label={t("kn.inspect")}>
      <form className="kn-inspect-form" onSubmit={(event) => { event.preventDefault(); void run() }}>
        <input
          type="search" value={question} maxLength={1000} placeholder={t("kn.inspect.placeholder")} aria-label={t("kn.inspect.placeholder")}
          onChange={(event) => { setQuestion(event.target.value) }}
        />
        <button type="submit" className="button button-primary" disabled={running || question.trim() === "" || budgetBad || spaceId === undefined} aria-busy={running}>
          {t(running ? "common.loading" : "kn.inspect.run")}
        </button>
        <div className="kn-inspect-options">
          <div className="segments" role="radiogroup" aria-label={t("kn.inspect.tier")}>
            {TIERS.map((item) => (
              <button key={item} type="button" role="radio" aria-checked={tier === item} onClick={() => { setTier(item) }}>{t(`kn.tier.${item}`)}</button>
            ))}
          </div>
          <label className="kn-budget">
            <span className="small muted">{t("kn.inspect.budget")}</span>
            <input
              type="number" inputMode="numeric" min={500} max={16000} step={100} value={budget} placeholder="4000"
              aria-invalid={budgetBad} onChange={(event) => { setBudget(event.target.value) }}
            />
          </label>
        </div>
      </form>
      {budgetBad && <p className="field-error">{t("kn.inspect.budgetRange")}</p>}
      <ErrorNote>{error}</ErrorNote>
      {pack !== undefined && <InspectResult pack={pack} onTrace={onTrace} />}
    </section>
  )
}


export type ContextTab = "inspect" | "retrieval"

/** The tab an address opens: a trace link opens Retrieval. */
export function contextTabOf(search: string): ContextTab {
  return new URLSearchParams(search).has("trace") ? "retrieval" : "inspect"
}

export function Context({ api, session }: { readonly api: Api; readonly session: Session }) {
  const { t } = useI18n()
  const client = useMemo(() => knowledgeApi(api), [api])
  const [tab, setTab] = useState<ContextTab>(() => contextTabOf(typeof location === "undefined" ? "" : location.search))
  const shared = useSpaces(api)
  const spaces = shared.spaces ?? []
  const spaceId = shared.current?.id
  const spaceError = shared.spaces === undefined && shared.error !== undefined
  // The Playground reads `?trace=` when it mounts: a trace link from Inspect switches tabs, the remount reads it.
  const [generation, setGeneration] = useState(0)
  const tabs: readonly (readonly [ContextTab, string])[] = [["inspect", t("ctx.tab.inspect")], ["retrieval", t("ctx.tab.retrieval")]]
  let body: ReactNode = null
  if (tab === "retrieval") body = <Playground key={generation} api={api} session={session} embedded />
  // The form does not wait for the Space list; running does.
  else if (!spaceError) body = <Inspect client={client} spaceId={spaceId} onTrace={() => { setGeneration((value) => value + 1); setTab("retrieval") }} />
  return (
    <>
      <PageHeader
        title={t("context.title")}
        subtitle={t("context.purpose")}
        action={tab === "inspect" && spaces.length > 1 ? <SpacePicker spaces={spaces} current={shared.current} onChange={setCurrentSpace} /> : undefined}
      />
      <div className="segments view-tabs" role="tablist" aria-label={t("context.title")}>
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`ctx-tab-${id}`} aria-controls="ctx-panel" aria-selected={tab === id} onClick={() => { setTab(id) }}>{label}</button>
        ))}
      </div>
      <SpaceNotice api={api} shared={shared} />
      <div id="ctx-panel" role="tabpanel" aria-labelledby={`ctx-tab-${tab}`} className="ctx-panel">{body}</div>
    </>
  )
}
