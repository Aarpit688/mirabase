/**
 * Space 的处理进度：一条进度条（排队、抽取、可检索、就绪、失败），一句状态，估得出时加上预计时间。
 *
 * 有在路上的资料时轮询：开始三秒一次，没进展就放慢，最慢半分钟一次；页面藏到后台时停下，回来再接着问；全部做完
 * 就停。来源和汇总规则在 `processing.ts`。
 */
import { useCallback, useEffect, useRef, useState } from "react"

import { ApiError, type Api, type EntryProcessing } from "./api.ts"
import { useI18n, type MessageKey, type Translate } from "./i18n.ts"
import {
  addSample, AWAIT_FIRST_MS, BUCKETS, PROGRESS_PAGES, countsEqual, enrichmentNote, estimateEta, etaParts, factsOf, filesOnly, fromEntries, fromSpaceSummary, inFlight, nextDelay, POLL_START_MS, PROBE_LIMIT,
  processingStatus, processingSummaryText, total, type Counts, type ProcessingSummary, type Sample,
} from "./processing.ts"
import { Disclosure } from "./layers/Disclosure.tsx"
import { keptRead, keptWrite } from "./kept.ts"
import type { Entry } from "./space-data.ts"
import { tallyText, type Tally } from "./tally.ts"

export type ProcessingState = {
  /** The files (and links and conversations) of the Space; memories written as such are not among them (`filesOnly`). */
  readonly summary: ProcessingSummary
  /** Everything the server counts, those memories included: changes whenever content of any kind arrives or is processed. */
  readonly everything: Counts
  readonly etaSeconds: number | undefined
  /** 第一次向服务端问过了（成功或失败）。之前的数来自看板读到的那一份，可能不全。 */
  readonly checked: boolean
  /** 正在问。手动刷新时按钮用它。 */
  readonly refreshing: boolean
  /** 有东西刚被放回处理队列（重新处理、恢复）：马上问一次，重新开始轮询。 */
  readonly kick: () => void
  /** 手动刷新：马上问一次；还在处理时接着按节奏轮询。 */
  readonly refresh: () => void
}

/** 汇总接口在这个部署上不存在或会话用不了：记住，不再每次都问。 */
function unsupported(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 405 || error.code === "api_key_required")
}

async function probeAll(api: Api, entries: readonly Entry[]): Promise<ReadonlyMap<string, EntryProcessing> | undefined> {
  const pending = entries.filter((entry) => entry.knowledge.state === "readable")
  if (pending.length === 0 || pending.length > PROBE_LIMIT) return undefined
  const found = new Map<string, EntryProcessing>()
  // 一次四个，不一口气发出去。
  for (let at = 0; at < pending.length; at += 4) {
    const results = await Promise.allSettled(pending.slice(at, at + 4).map((entry) => api.processing(entry.id)))
    for (const result of results) if (result.status === "fulfilled") found.set(result.value.entry_id, result.value)
  }
  return found
}

/** 轮询要用到的看板的那几样。 */
export type ProcessingSource = {
  readonly space: { readonly id: string } | undefined
  readonly snapshot: { readonly entries: readonly Entry[]; readonly more: { readonly entries?: string } }
  /**
   * 轮询读到的 Entry 交回看板：读到的那几页整段换掉，更早加载、这次没读到的部分不动。`reachedEnd`：这次读到了
   * 列表末尾，看板里多出来的就是已经删掉的。
   */
  readonly mergeEntries: (entries: readonly Entry[], reachedEnd: boolean) => void
}

/**
 * 一进来就问一次服务端（看板读到的只是前 300 个，不能拿它当总数）；之后有在路上的资料就接着问：开始三秒一次，
 * 没进展就放慢，最慢半分钟一次。页面藏到后台时停下，回来再接着问；全部做完就停。
 */
export function useProcessing(api: Api, source: ProcessingSource, options: { readonly awaitingFirst?: boolean; readonly awaitingFirstMs?: number } = {}): ProcessingState {
  const awaitingFirst = options.awaitingFirst === true
  const awaiting = useRef(awaitingFirst)
  awaiting.current = awaitingFirst
  const awaitMs = options.awaitingFirstMs ?? AWAIT_FIRST_MS
  const spaceId = source.space?.id
  const { entries } = source.snapshot
  const partialList = source.snapshot.more.entries !== undefined
  // line and counts filled in late); the read behind it replaces it. Only on opening a Space: a reload of the same
  // Space (after a delete) counts its list again, as before.
  const keptOf = (id: string | undefined) => (id === undefined ? undefined : keptRead<ProcessingSummary>(`processing:${id}`))
  const [summary, setSummary] = useState<ProcessingSummary>(() => keptOf(spaceId) ?? fromEntries(entries, undefined, partialList))
  const [eta, setEta] = useState<number | undefined>(undefined)
  // Both flags name the Space they are about: on a switch the first render already reads "not checked" for the new
  // Space, instead of carrying the last Space's answer for a frame (a page that reveals on it would draw stale numbers).
  const [checkedFor, setCheckedFor] = useState<string | undefined>(undefined)
  const checked = checkedFor !== undefined && checkedFor === spaceId
  const [keptShownFor, setKeptShownFor] = useState<string | undefined>(() => (keptOf(spaceId) === undefined ? undefined : spaceId))
  const keptShown = keptShownFor !== undefined && keptShownFor === spaceId
  const summarizedFor = useRef<string | undefined>(undefined)
  const [refreshing, setRefreshing] = useState(false)
  const [generation, setGeneration] = useState(0)
  const spaceEndpoint = useRef(true)
  const samples = useRef<readonly Sample[]>([])
  const latest = useRef(source.mergeEntries)
  latest.current = source.mergeEntries
  /** 轮询自己交回去之后看板合成的那一份：认得出来，不当成“重新读过”。 */
  const own = useRef<readonly Entry[] | undefined>(undefined)
  /** 看板加载了几页 Entry：轮询就读几页，免得一次读满一千条。 */
  const pages = useRef(1)
  pages.current = Math.max(1, Math.ceil(entries.length / 100))

  // 看板重新读过（换了 Space、删了东西）时先按它算一遍，再重新问服务端。
  useEffect(() => {
    const opened = summarizedFor.current !== spaceId
    // The poll's own list only counts for the Space it was read from: after a switch it says nothing about this one.
    if (!opened && own.current !== undefined && entries.length >= own.current.length && own.current.every((entry, at) => entries[at] === entry)) return
    if (opened) own.current = undefined
    summarizedFor.current = spaceId
    const kept = opened ? keptOf(spaceId) : undefined
    // Only opening a Space decides whether its kept summary stands in for the server's answer; the board's fresh list of
    // the same Space landing before that answer does not take it back (the page would flip to "not checked" and back).
    if (opened) setKeptShownFor(kept === undefined ? undefined : spaceId)
    setSummary(kept ?? fromEntries(entries, undefined, partialList))
    samples.current = []
    setEta(undefined)
  }, [entries, partialList])
  useEffect(() => {
    spaceEndpoint.current = true
  }, [spaceId])

  const busy = inFlight(summary.counts) > 0
  // 还没问过服务端、或者有在路上的，就要问。
  // An empty Space whose first content is expected (the checklist is open) is read too, slowly, so the first write shows
  // without a manual refresh.
  const wanted = !checked || busy || awaitingFirst
  useEffect(() => {
    if (spaceId === undefined || !wanted) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let delay = POLL_START_MS
    let last = summary.counts

    const tick = async () => {
      timer = undefined
      if (stopped) return
      if (document.hidden) return // 回到前台时 `visibilitychange` 再接着问。
      setRefreshing(true)
      let next: ProcessingSummary | undefined
      let fresh: readonly Entry[] | undefined
      let reachedEnd = false
      let reads = 1
      try {
        if (spaceEndpoint.current) {
          try {
            next = fromSpaceSummary(await api.spaceProcessing(spaceId))
          } catch (caught) {
            if (unsupported(caught)) spaceEndpoint.current = false
          }
        }
        // 有汇总接口时，列表只为刷新每一行的状态：数变了才重读，免得每一轮都读几页（免费档每分钟 120 次读）。
        // 没有汇总接口时按列表数：读到的不是全部（看板还有没加载的，或者轮询只读了前几页）就只是下限。
        if (next === undefined || !countsEqual(next.counts, last)) {
          // 没有汇总接口时要靠列表数，就读满十页（一千条）；有汇总接口时只刷新看板已加载的那几页。
          const wanted = next === undefined ? PROGRESS_PAGES : pages.current
          const listed = await api.entries(spaceId, wanted)
          fresh = listed.items
          reachedEnd = !listed.truncated
          reads += Math.ceil(Math.max(1, fresh.length) / 100)
          next ??= fromEntries(fresh, await probeAll(api, fresh), listed.truncated)
        }
      } catch {
        // 网络断了一下：按没进展算，放慢再问。
      }
      if (stopped) return
      setRefreshing(false)
      setCheckedFor(spaceId)
      if (fresh !== undefined) {
        own.current = fresh
        latest.current(fresh, reachedEnd)
      }
      const progressed = next !== undefined && !countsEqual(next.counts, last)
      if (next !== undefined) {
        last = next.counts
        keptWrite(`processing:${spaceId}`, next)
        setSummary(next)
        // 预计时间说的是“其余的什么时候检索得到”：和汇总接口的 `eta_seconds` 一个意思，只看还检索不到的那些。
        const waiting = next.counts.queued + next.counts.processing
        samples.current = addSample(samples.current, { at: Date.now(), settled: total(next.counts) - waiting })
        setEta(next.etaSeconds ?? estimateEta(samples.current, waiting))
        if (inFlight(next.counts) === 0) {
          // Nothing in flight: done, unless the Space is still empty and its first content is awaited.
          if (!awaiting.current || total(next.counts) > 0) return
          timer = setTimeout(() => { void tick() }, awaitMs)
          return
        }
      }
      // 一轮读了几次就至少隔几秒再读：免费档每分钟 120 次读，轮询不能把它用光。
      delay = Math.max(progressed ? POLL_START_MS : nextDelay(delay, false), reads * 1000)
      timer = setTimeout(() => { void tick() }, delay)
    }
    const onVisible = () => {
      if (!document.hidden && timer === undefined && !stopped) {
        delay = POLL_START_MS
        void tick()
      }
    }
    document.addEventListener("visibilitychange", onVisible)
    // 第一次马上问；之后按节奏。
    timer = setTimeout(() => { void tick() }, checked ? delay : 0)
    return () => {
      stopped = true
      clearTimeout(timer)
      setRefreshing(false)
      document.removeEventListener("visibilitychange", onVisible)
    }
    // 只在开始、换 Space、重新踢一下时重排；轮询中的计数变化由 tick 自己处理，`summary` 不进依赖。
  }, [api, spaceId, wanted, generation])

  const kick = useCallback(() => {
    // 重新处理的那一份马上回到“处理中”：先这样显示，下一次轮询以服务端为准。
    setSummary((current) => current.counts.failed === 0 ? current : {
      ...current, counts: { ...current.counts, failed: current.counts.failed - 1, processing: current.counts.processing + 1 },
    })
    setGeneration((value) => value + 1)
  }, [])
  // 手动刷新：当成还没问过，马上问一次。
  const refresh = useCallback(() => {
    setCheckedFor(undefined)
    setGeneration((value) => value + 1)
  }, [])

  // Right after a switch, before the effect above has run for the new Space, `summary` and `keptShownFor` still describe
  // the last one. Answer for the Space being shown instead, so no frame shows one Space's counts under another's name.
  const switching = summarizedFor.current !== spaceId
  const keptNow = switching ? keptOf(spaceId) : undefined
  const shownSummary = switching ? keptNow ?? fromEntries(entries, undefined, partialList) : summary
  return { summary: filesOnly(shownSummary, entries, !partialList), everything: shownSummary.counts, etaSeconds: switching ? undefined : eta, checked: checked || keptShown || keptNow !== undefined, refreshing, kick, refresh }
}


/** The memory lane's estimate as a sentence, or "" without one. */
function memoryEtaText(t: Translate, seconds: number | undefined): string {
  if (seconds === undefined) return ""
  const parts = etaParts(seconds)
  return parts.key === "progress.eta.lessMinute" ? t("progress.memoryEtaSoon") : t("progress.memoryEta", { time: t(parts.key, parts.values) })
}

/** 五格按份数占宽度的那一条。排队和处理分不清时不画“排队”那一格（已经并进“处理中”）。 */
function Bar({ summary }: { readonly summary: ProcessingSummary }) {
  const buckets = BUCKETS.filter((bucket) => !(summary.merged && bucket === "queued"))
  return (
    <div className="progress-bar" aria-hidden="true">
      {buckets.map((bucket) => summary.counts[bucket] === 0 ? null : (
        <i key={bucket} className={`progress-${bucket}`} style={{ flexGrow: summary.counts[bucket] }} />
      ))}
    </div>
  )
}

/**
 * 引导第 4 步的主体：六个数（文件、可检索、处理中、排队中、失败、记忆），一条进度条，一句随状态变的话
 * （`processingStatus`），估得出时带预计时间；有失败的另起一行，链到只列失败文件的文件库。还在处理时自己轮询、不给刷新按钮；
 * 轮询停了才有“刷新状态”。
 *
 * 那句话在一个 `aria-live` 区里：数变了读屏软件会念新的那句，不用盯着看。
 */
export function ProcessPanel({ state, memories, failedHref, onOpenFailed }: {
  readonly state: ProcessingState
  /** 记忆的条数：记忆列表没读完时是下限。 */
  readonly memories: Tally
  readonly failedHref: string
  readonly onOpenFailed: (href: string) => void
}) {
  const { t, language } = useI18n()
  const { summary, etaSeconds } = state
  const facts = factsOf(summary)
  const status = processingStatus(summary, etaSeconds, language)
  const polling = summary.counts.queued + summary.counts.processing + summary.counts.searchable > 0
  // 预计时间两种接法：接在句中（“其余 246 个在处理，预计还需 4 分钟。”），或者另起一句（第一句不能改）。
  // 不到一分钟另有说法：“预计还需不到 1 分钟”“about less than a minute”都不通。
  const parts = status.eta === undefined ? undefined : etaParts(status.eta)
  const soon = parts?.key === "progress.eta.lessMinute"
  const time = parts === undefined ? "" : t(parts.key, parts.values)
  const eta = parts === undefined ? "" : soon ? t("process.etaSoon") : t("process.eta", { time })
  const etaSentence = parts === undefined ? "" : soon ? t("process.etaSentenceSoon") : t("process.etaSentence", { time })
  const counts: readonly (readonly [MessageKey, Tally, (string | undefined)?])[] = [
    ["stat.files", facts.total],
    ["stat.searchable", facts.searchable],
    [facts.queued === undefined ? "stat.pending" : "stat.processing", facts.processing],
    ...(facts.queued === undefined ? [] : [["stat.queued", facts.queued] as const]),
    ["stat.failed", facts.failed, facts.failed.n > 0 ? "is-alert" : undefined],
    ["stat.memories", memories],
  ]
  return (
    <div className="stack process-panel">
      <dl className="wizard-counts process-counts" aria-label={t("process.counts")}>
        {counts.map(([label, tally, tone]) => (
          <div key={label} className={tone}><dt>{t(label)}</dt><dd>{tallyText(tally, language)}</dd></div>
        ))}
      </dl>
      {facts.total.n > 0 && (
        <div
          role="progressbar" aria-label={t("stat.searchable")} aria-valuemin={0} aria-valuemax={facts.total.n} aria-valuenow={facts.searchable.n}
          aria-valuetext={`${tallyText(facts.searchable, language)} / ${tallyText(facts.total, language)}`}
        >
          <Bar summary={summary} />
        </div>
      )}
      <div className="process-status" role="status" aria-live="polite">
        <p>{t(status.headline.key, { ...status.headline.values, eta, etaSentence })}</p>
        {status.enriching !== undefined && <p className="muted small">{t("process.enriching", { n: status.enriching })}{memoryEtaText(t, status.memoryEta)}</p>}
      </div>
      {status.failed !== undefined && (
        <p className="note note-error small">
          {t("process.failed", { n: status.failed })}{" "}
          <a href={failedHref} onClick={(event) => { event.preventDefault(); onOpenFailed(failedHref) }}>{t("process.viewFailed")}</a>
        </p>
      )}
      {/* While files are processing the panel polls by itself, so it offers no Refresh; once polling has stopped it does. */}
      {!polling && (
        <button type="button" className="button button-small button-quiet wizard-action" disabled={state.refreshing} aria-busy={state.refreshing} onClick={state.refresh}>
          {t("process.refreshStatus")}
        </button>
      )}
    </div>
  )
}

/**
 * The Files page's processing section, drawn from the first frame at one height: a title with a "?" for what the states
 * mean, one status line and the bar (its Refresh is in the page header). Until the first read it says it is
 * reading; then the disjoint counts (`processingSummaryText`), Failed in the error tone, the time left when
 * known, and a muted note when the counts include links and conversations (the table lists files only). With no Space
 * to read (`unavailable`: the page shows why) the line is "–".
 */
export function ProgressStrip({ state, nonFile, unavailable = false }: {
  readonly state: ProcessingState
  /** Links and conversations the counts include (the Files table lists files only); undefined until they are counted. */
  readonly nonFile?: Tally | undefined
  readonly unavailable?: boolean
}) {
  const { t, language } = useI18n()
  const { summary, etaSeconds } = state
  const all = total(summary.counts)
  const text = processingSummaryText(summary.counts, language)
  const busy = inFlight(summary.counts) > 0
  const eta = busy && etaSeconds !== undefined ? etaParts(etaSeconds) : undefined
  const ready = !unavailable && state.checked && nonFile !== undefined
  // Searchable is not done: say how many files search finds while follow-up processing still runs, and how long
  // memory extraction has left, which for a large import is hours while the time to searchable is minutes.
  const enriching = !unavailable && state.checked ? enrichmentNote(summary) : undefined
  return (
    <section className={busy ? "progress" : "progress progress-idle"} aria-labelledby="progress-title">
      <div className="progress-head">
        <h2 id="progress-title" className="section-title">{t("progress.title")}</h2>
        <Disclosure label={t("progress.help")} help className="progress-help">
          <p>{t("progress.help.waiting")}</p>
          <p>{t("progress.help.searchable")}</p>
          <p>{t("progress.help.ready")}</p>
        </Disclosure>
      </div>
      <p className="progress-line" role="status" aria-live="polite">
        {unavailable
          ? <span className="muted">–</span>
          : !state.checked
          ? <span className="muted">{t("progress.reading")}</span>
          : (
            <>
              {text.lead}
              {text.segments.map((segment, index) => (
                <span key={segment.state} className={`progress-seg progress-seg-${segment.state}${segment.state === "failed" ? " progress-failed" : ""}`}>
                  {index > 0 && <span className="progress-sep"> · </span>}
                  <span className="progress-swatch" aria-hidden="true" />{segment.text}
                </span>
              ))}
              {eta !== undefined && <span className="muted">{eta.key === "progress.eta.lessMinute" ? t("progress.etaSoon") : t("progress.eta", { time: t(eta.key, eta.values) })}</span>}
              {summary.partial === true && <span className="muted">{t("progress.partial", { n: all })}</span>}
            </>
          )}
      </p>
      <div className="progress-track">{!unavailable && state.checked && all > 0 && <Bar summary={summary} />}</div>
      {enriching !== undefined && (
        <p className="muted small progress-note progress-enriching">
          {t("progress.enriching", { n: enriching.n })}{memoryEtaText(t, enriching.memoryEtaSeconds)}
        </p>
      )}
      {/* Until both the status and the count of links and conversations are read, the note's line is held, so the strip
          keeps its height and the note appears once, with its final count. */}
      {ready && nonFile.n > 0 && <p className="muted small progress-note">{t("proc.includes", { n: tallyText(nonFile, language) })}</p>}
      {!ready && <p className="muted small progress-note" aria-hidden="true">{"\u00a0"}</p>}
    </section>
  )
}
