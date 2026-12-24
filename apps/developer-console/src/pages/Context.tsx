/**
 * The Context page: what an agent receives for a question. A question and its options make one request
 * (`render: "compact"`), whose response is both the list of items in their order and the exact text beside it. Compare
 * asks the same question with other budgets; Search shows plain hits; `run=<trace>` shows what is stored of a request
 * already made. Opening an address fills the form and sends nothing: only Run does.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { managesTeam, type Space } from "../api.ts"
import { useI18n, useStrings } from "../i18n.ts"
import { keptRead } from "../kept.ts"
import { GetStartedEmpty } from "../modules/kit/GetStartedEmpty.tsx"
import { hitsOf, snippets } from "../observe/playground-model.ts"
import type { ResultHit, RetrievalTrace } from "../observe/types.ts"
import { askNewSpace } from "../shell/new-space.ts"
import { announce, notify } from "../shell/notice-store.ts"
import { useBareSpace } from "../space-content.ts"
import { ageText } from "../time.ts"
import { StateBlock } from "../ui.tsx"
import { copyText } from "../x/copy.ts"
import { reasonOfError } from "../x/errors.ts"
import { Menu, type MenuEntry, type MenuItem } from "../x/Menu.tsx"
import { useAddress } from "../x/open.ts"
import { PageBar } from "../x/PageBar.tsx"
import type { PageProps } from "../x/types.ts"
import { useCaps } from "../x/use-caps.ts"
import { usePhone } from "../x/use-phone.ts"
import { contextHref, contextPatch, readContextForm, runIds, RUNS_MAX, type ContextForm } from "./context/address.ts"
import { runBudgets, waitFor, type Queue } from "./context/compare-queue.ts"
import { Composition } from "./context/Composition.tsx"
import { keyPrefixOf, num } from "./context/format.ts"
import { heldKey } from "./context/held-key.ts"
import { Hits } from "./context/Hits.tsx"
import { ItemDetail } from "./context/ItemDetail.tsx"
import { ItemList } from "./context/ItemList.tsx"
import { compositionOf, filesOf, rowsOf, type SentPack } from "./context/pack.ts"
import { PromptPane, type AnswerState, type PaneTab } from "./context/PromptPane.tsx"
import { Question } from "./context/Question.tsx"
import { causeOf, requestOf, RequestFailure, retryAfter, sameRequest, send } from "./context/request.ts"
import { RequestId } from "./context/RequestId.tsx"
import { changeRun, keepRun, newRunId, runOfTrace, tabRuns, useTabRuns, type AnswerResult, type BudgetRun, type DonePack, type SearchResult, type TabRun } from "./context/runs.ts"
import { StoredRun } from "./context/StoredRun.tsx"
import { CONTEXT_STRINGS } from "./context/strings.ts"
import "./context/context.css"

const TYPING_MS = 300
const RECENT_SHOWN = 5

const doneOf = (run: TabRun | undefined) => { const main = run?.budgets?.[0]; return main?.state === "done" ? main : undefined }
const keepable = (run: TabRun) => run.search !== undefined || doneOf(run) !== undefined
const currentPrefix = () => { const key = heldKey(); return key === undefined ? undefined : keyPrefixOf(key) }

/** The run of this tab that a form already has: Back and a link inside the console show it without a request. */
function runOfForm(form: ContextForm, spaceId: string, trace: string | undefined): TabRun | undefined {
  const named = runOfTrace(trace)
  if (named !== undefined) return named
  if (form.question.trim() === "" || trace !== undefined) return undefined
  return tabRuns().find((run) => run.spaceId === spaceId && run.keyPrefix === currentPrefix() && sameRequest(run.form, form))
}

function searchOf(body: Readonly<Record<string, unknown>>, ms: number, requestId: string | undefined): SearchResult {
  const pack = body as { readonly trace_id?: unknown; readonly partial?: unknown; readonly pending_processing?: { readonly entries?: number }; readonly as_of?: { readonly not_searchable?: { readonly count: number } } }
  return {
    hits: hitsOf("search", body), ms, partial: pack.partial === true, pending: pack.pending_processing?.entries ?? 0, changed: pack.as_of?.not_searchable?.count ?? 0,
    ...(typeof pack.trace_id === "string" ? { traceId: pack.trace_id } : {}), ...(requestId === undefined ? {} : { requestId }),
  }
}

/** Seconds since the run began: the page never looks stuck. */
function Elapsed({ since }: { readonly since: number }) {
  const s = useStrings(CONTEXT_STRINGS)
  const { language } = useI18n()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = setInterval(() => { setNow(Date.now()) }, 100); return () => { clearInterval(timer) } }, [])
  const seconds = Math.max(0, now - since) / 1000
  return <span className="x-num" aria-hidden="true">{s("seconds", { s: seconds.toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}</span>
}

function Workspace({ space, ...props }: PageProps & { readonly space: Space }) {
  const { api, session } = props
  const { t, language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const { params, set } = useAddress()
  const address = params.toString()
  const phone = usePhone()
  const caps = useCaps(api, session, space)
  const recent = useTabRuns()
  const traces = runIds(params)
  const [form, setForm] = useState<ContextForm>(() => runOfTrace(traces[0])?.form ?? readContextForm(params))
  const [run, setRun] = useState<TabRun | undefined>(() => runOfForm(readContextForm(params), space.id, traces[0]))
  const [keyPrefix, setKeyPrefix] = useState(currentPrefix)
  const [since, setSince] = useState<number | undefined>(undefined)
  const [failure, setFailure] = useState<unknown>(undefined)
  const [stopped, setStopped] = useState(false)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  const [marked, setMarked] = useState<string | undefined>(undefined)
  const [opened, setOpened] = useState<string | undefined>(undefined)
  const [pane, setPane] = useState<PaneTab>("prompt")
  const [answering, setAnswering] = useState<{ readonly runId: number; readonly state: AnswerState } | undefined>(undefined)

  const written = useRef(address)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const stop = useRef<(() => void) | undefined>(undefined)
  const stopAnswer = useRef<(() => void) | undefined>(undefined)
  const latest = useRef<TabRun | undefined>(run)
  const running = since !== undefined
  const stored = traces.length > 0 && run === undefined && !running && failure === undefined && !stopped

  const show = (next: TabRun | undefined) => { latest.current = next; setRun(next) }
  const halt = () => { stop.current?.(); stop.current = undefined; stopAnswer.current?.(); stopAnswer.current = undefined; setSince(undefined); setAnswering((now) => (now?.state.state === "running" ? undefined : now)) }
  useEffect(() => () => { clearTimeout(timer.current); stop.current?.(); stopAnswer.current?.() }, [])

  // ---- the form and the address ----
  const write = (next: ContextForm, replace: boolean) => {
    clearTimeout(timer.current)
    set(contextPatch(next), { replace })
    written.current = new URLSearchParams(location.search).toString()
  }
  const change = (next: ContextForm) => {
    setForm(next)
    setProblem(undefined)
    clearTimeout(timer.current)
    // Beside a stored run the address keeps naming that run until the question is run again.
    if (stored) return
    if (next.question === form.question) write(next, true)
    else timer.current = setTimeout(() => { write(next, true) }, TYPING_MS)
  }
  const clear = () => { setFailure(undefined); setStopped(false); setProblem(undefined); setMarked(undefined); setOpened(undefined); setPane("prompt"); setAnswering(undefined) }
  useEffect(() => {
    if (address === written.current) return
    // Back, or a link: the address was not written by this page.
    written.current = address
    clearTimeout(timer.current)
    halt()
    clear()
    const now = new URLSearchParams(address)
    const trace = runIds(now)[0]
    const next = readContextForm(now)
    show(runOfForm(next, space.id, trace))
    setForm(runOfTrace(trace)?.form ?? next)
  }, [address, space.id])

  const pick = (chosen: TabRun) => { halt(); clear(); show(chosen); setForm(chosen.form); write(chosen.form, false) }
  const asked = keptRead<{ readonly question: string }>(`home-answer:${space.id}`)?.question
  const mine = recent.filter((item) => item.spaceId === space.id)

  // ---- running ----
  const update = (next: TabRun) => { show(next); if (keepable(next)) keepRun(next) }
  const problemOf = (reason: string) => s(reason === "json" ? "filter.labels.problem" : reason === "date" ? "at.range" : reason === "number" ? "budget.range" : "copyCode.needs")
  const start = () => {
    const first = requestOf(form, space.id)
    if (!first.ok) { setProblem(problemOf(first.problem.reason)); return }
    halt()
    clear()
    write(form, !stored && traces.length === 0)
    const key = heldKey()
    const next: TabRun = { id: newRunId(), at: new Date().toISOString(), spaceId: space.id, form, ...(key === undefined ? {} : { keyPrefix: keyPrefixOf(key) }) }
    show(undefined)
    setSince(Date.now())
    if (form.mode === "search") void search(next, first, key)
    else void budgets(next, [form.budget, ...form.compare].slice(0, RUNS_MAX), key)
  }
  const search = async (next: TabRun, built: Extract<ReturnType<typeof requestOf>, { ok: true }>, key: string | undefined) => {
    const controller = new AbortController()
    stop.current = () => { controller.abort() }
    try {
      for (let attempt = 0; ; attempt += 1) {
        try {
          const { body, ms, requestId } = await send(api, built, { key, signal: controller.signal })
          if (controller.signal.aborted) return
          const result = searchOf(body, ms, requestId)
          update({ ...next, search: result })
          announce(s("hits", { n: num(result.hits.length, language), m: num(new Set(result.hits.map((hit) => hit.entry_id)).size, language) }))
          break
        } catch (error) {
          const pause = attempt >= 5 ? undefined : retryAfter(error)
          if (pause === undefined || controller.signal.aborted) throw error
          await waitFor(pause, controller.signal)
          if (controller.signal.aborted) throw error
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error)
    }
    if (!controller.signal.aborted) { stop.current = undefined; setSince(undefined) }
  }
  /** Runs budgets of a run; `merge` puts a budget that was run again back among the others. */
  const budgets = async (next: TabRun, list: readonly number[], key: string | undefined, merge = false) => {
    let live = true
    const queue: Queue<DonePack> = runBudgets<DonePack>({
      budgets: list, retryAfter,
      run: async (budget, signal) => {
        const built = requestOf(next.form, next.spaceId, "context", budget)
        if (!built.ok) throw new Error(problemOf(built.problem.reason))
        const { body, ms, requestId } = await send(api, built, { key, signal })
        return { pack: body as unknown as SentPack, ms, ...(requestId === undefined ? {} : { requestId }) }
      },
      onChange: (states) => {
        if (!live) return
        // An answer that came meanwhile belongs to the run as it is now.
        const base = latest.current?.id === next.id ? latest.current : next
        update({ ...base, budgets: merge ? (base.budgets ?? []).map((item) => states.find((state) => state.budget === item.budget) ?? item) : states })
      },
    })
    stop.current = () => { live = false; queue.stop() }
    const states = await queue.finished
    if (!live) return
    stop.current = undefined
    setSince(undefined)
    const main = states[0]
    if (merge || main === undefined) return
    if (main.state === "failed") { setFailure(main.error); show(undefined) }
    if (main.state === "done") {
      const rows = rowsOf(main.pack)
      announce(`${s("used.all", { n: num(main.pack.tokens_used, language), m: num(main.pack.budget_tokens, language) })}. ${s("items", { n: num(rows.length, language), m: num(filesOf(rows), language) })}`)
    }
  }
  const cancel = () => {
    const now = latest.current
    halt()
    if (now?.budgets !== undefined && doneOf(now) !== undefined) {
      update({ ...now, budgets: now.budgets.map((item): BudgetRun => (item.state === "waiting" || item.state === "running" ? { budget: item.budget, state: "stopped" } : item)) })
      return
    }
    show(undefined)
    setStopped(true)
  }

  // ---- what is on screen ----
  const main = doneOf(run)
  const rows = useMemo(() => (main === undefined ? [] : rowsOf(main.pack)), [main])
  const parts = useMemo(() => (main === undefined ? [] : compositionOf(main.pack, rows)), [main, rows])
  const stale = run !== undefined && !running && (run.keyPrefix !== keyPrefix || !sameRequest(run.form, form))
  const sameKey = run?.keyPrefix === keyPrefix
  const denied = keyPrefix === undefined && caps.known && !caps.granted.has("knowledge:read") ? s("run.denied") : undefined
  const mayAnswer = keyPrefix !== undefined || !caps.known || caps.granted.has("knowledge:answer")

  const answer = async () => {
    if (run === undefined) return
    const built = requestOf(run.form, run.spaceId, "answer")
    if (!built.ok) return
    const controller = new AbortController()
    stopAnswer.current = () => { controller.abort() }
    let text = ""
    const say = (state: AnswerState) => { if (!controller.signal.aborted) setAnswering({ runId: run.id, state }) }
    say({ state: "running", text })
    try {
      const { body, ms, requestId } = await send(api, { ...built, body: { ...built.body, stream: true } }, {
        key: heldKey(), signal: controller.signal,
        stream: { onStart: () => undefined, onDelta: (delta) => { text += delta; say({ state: "running", text }) }, onReplace: () => { text = ""; say({ state: "running", text }) } },
      })
      if (controller.signal.aborted) return
      const result: AnswerResult = {
        text: typeof body["answer"] === "string" ? body["answer"] : text, abstained: body["status"] === "abstained",
        citations: (body["citations"] as readonly ResultHit[] | undefined) ?? [], ms, ...(requestId === undefined ? {} : { requestId }),
      }
      if (latest.current?.id === run.id) show({ ...latest.current, answer: result })
      changeRun(run.id, (kept) => ({ ...kept, answer: result }))
      setAnswering(undefined)
      announce(result.abstained ? s("answer.none") : s("answer"))
    } catch (error) {
      say({ state: "failed", error })
    }
  }
  const answerState: AnswerState = answering !== undefined && answering.runId === run?.id ? answering.state : run?.answer === undefined ? { state: "none" } : { state: "done", result: run.answer }

  const closeDetail = () => {
    const id = opened
    setOpened(undefined)
    setTimeout(() => { document.querySelector<HTMLElement>(`.x-ctx-list [data-row="${id ?? ""}"]`)?.focus() }, 0)
  }
  const fromTrace = (read: readonly RetrievalTrace[]) => {
    const [first, ...others] = read
    if (first === undefined) return
    const budget = first.summary.budget_tokens
    setForm((now) => ({
      ...now, mode: first.kind === "search" ? "search" : "context", ...(budget === undefined ? {} : { budget }),
      tier: (["fast", "standard", "deep"] as const).find((tier) => tier === first.summary.tier) ?? now.tier,
      compare: [...new Set(others.flatMap((other) => other.summary.budget_tokens ?? []))].filter((value) => value !== budget).toSorted((a, b) => a - b).slice(0, RUNS_MAX - 1),
      // Only a search's question is stored; what the person has typed meanwhile stays.
      question: now.question === "" ? first.query ?? "" : now.question,
    }))
  }

  // ---- the bar ----
  const built = requestOf(form, space.id)
  const copyCode = (which: "curl" | "typescript" | "python") => { if (built.ok) void copyText(snippets(api.baseUrl, form.mode, built.body)[which], "text", { notify, language }) }
  const codes: readonly MenuItem[] = ([["curl", "curl"], ["typescript", "TypeScript"], ["python", "Python"]] as const).map(([id, label]) => ({
    id, label, reason: built.ok ? undefined : problemOf(built.problem.reason), onSelect: () => { copyCode(id) },
  }))
  const link = () => { void copyText(`${location.origin}${stored ? `${location.pathname}${location.search}` : contextHref(form, space.id)}`, "link", { notify, language }) }
  const recents: readonly MenuItem[] = [
    ...mine.map((item) => ({ id: String(item.id), label: item.form.question, hint: ageText(item.at, language), onSelect: () => { pick(item) } })),
    ...(asked === undefined || mine.some((item) => item.form.question === asked) ? [] : [{ id: "home", label: asked, hint: s("recent.home"), onSelect: () => { change({ ...form, question: asked }) } }]),
  ]
  const recentItems: readonly MenuItem[] = recents.length > 0 ? recents : [{ id: "none", label: s("recent"), reason: s("recent.none"), onSelect: () => undefined }]
  const more: readonly MenuEntry[] = [
    { group: "recent", label: s("recent"), items: recentItems }, { group: "code", label: s("copyCode"), items: codes },
    { group: "link", items: [{ id: "link", label: t("verb.copyLink"), onSelect: link }] },
  ]
  const bar = (
    <PageBar title={s("title")}>
      <span className="x-ctx-bare"><Menu label={s("recent")} items={recentItems}>{s("recent")}<i className="x-icon" data-icon="down" data-size="10" aria-hidden="true" /></Menu></span>
      <Menu label={s("copyCode")} items={codes}>{s("copyCode")}<i className="x-icon" data-icon="down" data-size="10" aria-hidden="true" /></Menu>
      <button type="button" className="x-button" onClick={link}>{t("verb.copyLink")}</button>
    </PageBar>
  )

  // ---- the result ----
  const requestId = main?.requestId ?? run?.search?.requestId
  const hits = run?.search?.hits
  const filtered = form.types.length > 0 || form.labels !== "" || (form.mode === "search" && form.path !== "")
  const pending = main?.pack.pending_processing?.entries ?? run?.search?.pending ?? 0
  const unsearchable = main?.pack.as_of?.not_searchable
  const changed = unsearchable?.count ?? run?.search?.changed ?? 0
  const notes = [
    ...(stale ? [s("stale")] : []), ...(main?.pack.partial === true || run?.search?.partial === true ? [s("partial")] : []),
    ...(pending > 0 ? [s("processing", { n: num(pending, language) })] : []),
    ...(changed > 0 ? [unsearchable?.capped === true ? s("changedMany", { n: num(changed, language) }) : s("changed", { n: num(changed, language) })] : []),
  ]
  const facts = main !== undefined
    ? [s("used.all", { n: num(main.pack.tokens_used, language), m: num(main.pack.budget_tokens, language) }), s("items", { n: num(rows.length, language), m: num(filesOf(rows), language) }), s("ms", { n: num(main.ms, language) })]
    : run?.search !== undefined
      ? [s("hits", { n: num(run.search.hits.length, language), m: num(new Set(run.search.hits.map((hit) => hit.entry_id)).size, language) }), s("ms", { n: num(run.search.ms, language) })]
      : []
  const nothing = (main !== undefined && rows.length === 0) || hits?.length === 0
  const detail = rows.find((row) => row.id === opened)
  const result = (): ReactNode => {
    if (failure !== undefined) {
      const id = failure instanceof RequestFailure ? failure.requestId : undefined
      return (
        <div className="x-ctx-state">
          <StateBlock tone="error" title={s("failed")} action={<button type="button" className="x-button" onClick={start}>{t("common.retry")}</button>}>{reasonOfError(causeOf(failure), t, language)}</StateBlock>
          {id !== undefined && <RequestId id={id} />}
        </div>
      )
    }
    if (stored) return <StoredRun api={api} session={session} traces={traces} spaceId={params.get("space") ?? undefined} onRead={fromTrace} />
    if (run === undefined && !running) {
      return (
        <div className="x-ctx-state">
          {recents.length > 0 && (
            <section className="x-ctx-recent">
              <h2 className="x-lab">{s("recent")}</h2>
              <ul>{recents.slice(0, RECENT_SHOWN).map((item) => <li key={item.id}><button type="button" onClick={item.onSelect}><span>{item.label}</span><span className="x-muted">{item.hint}</span></button></li>)}</ul>
            </section>
          )}
          <p className="x-muted">{stopped ? s("stopped") : s("empty")}</p>
        </div>
      )
    }
    const searching = running && run === undefined && form.mode === "search"
    return (
      <>
        <div className="x-ctx-result">
          {facts.length > 0
            ? <p><b>{facts[0]}</b>{facts.slice(1).map((fact) => ` · ${fact}`)}{run?.keyPrefix !== undefined && ` · ${s("asKey", { prefix: run.keyPrefix })}`}</p>
            : <p role="status">{s("running")}… {since !== undefined && <Elapsed since={since} />}</p>}
          <span className="x-spacer" />
          {requestId !== undefined && <RequestId id={requestId} />}
        </div>
        {notes.map((note) => <p key={note} className="x-ctx-note" role="status">{note}</p>)}
        {main !== undefined && <Composition parts={parts} budget={main.pack.budget_tokens} />}
        {nothing && <div className="x-ctx-state"><StateBlock title={s(filtered ? "none" : "none.plain")} /></div>}
        {(searching || run?.search !== undefined) && hits?.length !== 0 && <Hits hits={hits} spaceId={run?.spaceId ?? space.id} />}
        {run?.budgets !== undefined && (!nothing || run.budgets.length > 1) && (
          <div className="x-ctx-body">
            <ItemList
              runs={run.budgets} spaceId={run.spaceId} marked={marked} opens={phone} onFocusRow={setMarked} onMark={(id) => { setMarked(id); setPane("prompt") }} onOpen={(id) => { setMarked(id); setOpened(id) }}
              onRetry={running || !sameKey ? undefined : (budget) => { setSince(Date.now()); void budgets(run, [budget], heldKey(), true) }}
            />
            {main !== undefined && (
              <PromptPane
                pack={main.pack} rows={rows} spaceId={run.spaceId} marked={marked} onMark={(id) => { setMarked(id); setPane("prompt") }} tab={pane} onTab={setPane} answer={answerState}
                onAnswer={mayAnswer && sameKey ? () => { void answer() } : undefined} onStopAnswer={() => { stopAnswer.current?.(); setAnswering(undefined) }} budget={main.budget}
                onOpen={setOpened} detail={detail === undefined ? undefined : <ItemDetail key={detail.id} row={detail} spaceId={run.spaceId} onClose={closeDetail} />}
              />
            )}
          </div>
        )}
      </>
    )
  }
  return (
    <div className="x-page x-ctx-page">
      {bar}
      <div className="x-split"><div className="x-split-main">
        <Question
          {...props} space={space} form={form} onForm={change} running={running} onRun={start} onStop={cancel} denied={denied} problem={problem} keyed={keyPrefix !== undefined}
          focus={stored} placeholder={stored ? s("stored.question") : undefined} onKey={() => { setKeyPrefix(currentPrefix()) }}
          more={phone ? <Menu label={s("more")} items={more} align="start" /> : undefined}
        />
        {result()}
      </div></div>
    </div>
  )
}

export function Context(props: PageProps) {
  const { api, session, space, spaces } = props
  const { t } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const { params } = useAddress()
  // In an empty Space every question comes back empty: the page says how to fill it instead of offering the form.
  const bare = useBareSpace(api, space?.id)
  const page = (body: ReactNode) => <div className="x-page x-ctx-page"><PageBar title={s("title")} />{body}</div>
  if (space === undefined) {
    if (spaces !== "none") return page(<div className="x-ctx-state" aria-busy="true"><span className="skeleton x-ctx-wait" aria-label={t("common.loading")} /></div>)
    return page(<div className="x-ctx-state"><StateBlock title={t("quickstart.noSpace")} action={managesTeam(session) ? <button type="button" className="x-button" onClick={askNewSpace}>{t("spaces.new")}</button> : undefined} /></div>)
  }
  if (bare === true && !params.has("spaces") && !params.has("run")) return page(<div className="x-ctx-state"><GetStartedEmpty manages={managesTeam(session)} /></div>)
  return <Workspace key={space.id} {...props} space={space} />
}
