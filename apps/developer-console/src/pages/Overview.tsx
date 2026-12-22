import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { edition } from "#edition"
import { useAgentRequests } from "../agent-activity.ts"
import { isAgentKeyName } from "../agents-model.ts"
import { isAwaitingApproval, managesTeam, type Api, type Session } from "../api.ts"
import { BoardNotice, useBoard, useOnboarding, type Board } from "../board.tsx"
import { addsContent } from "../edition/types.ts"
import { guideChoiceMade, publishGuide, readGuideHidden, rememberGuideHidden, useGuideStatus } from "../guide-store.ts"
import { localeOf, useI18n } from "../i18n.ts"
import { browserStorage } from "../mcp-toolsets.ts"
import { parseConnectClient, type ConnectClientId } from "../connect-clients.ts"
import {
  createStepLog, GUIDE_STEPS, guideOpenOf, guideProgressOf, nextGuideStep, progressOf, reachedAt, startStepOf, watchMilestone, type GuideStep, type OnboardingStep,
} from "../onboarding.ts"
import { activityFeed, indexStatusOf, nextActionOf, pendingStateOf, type IndexStatus, type NextAction } from "../overview-model.ts"
import type { RequestLog } from "../observe/types.ts"
import { factsOf, total } from "../processing.ts"
import { useProcessing } from "../progress.tsx"
import { IconButton, PageHeader, RefreshMark, Skeleton, StateBlock, StatusLabel } from "../ui.tsx"
import { SpaceMeta } from "../picker.tsx"
import { sinceOf, useVisit } from "../visit.ts"
import { ACTIVITY_ROWS } from "../modules/activity/ActivityModule.tsx"
import { chainCells, useContextRequests, useKnowledgeMap } from "../modules/chain/chain-data.ts"
import { ProcessingSummaryLine, readOnboarded, rememberOnboarded, useAgentConnected } from "../modules/checklist/Checklist.tsx"
import type { StartPath } from "../modules/first-run/first-run.ts"
import type { FirstRunProps } from "../modules/first-run/FirstRun.tsx"
import { AppLink, NextLink } from "../modules/kit/AppLink.tsx"
import { arrangeModules } from "../modules/layout.ts"
import { ModuleLayout } from "../modules/ModuleLayout.tsx"
import { sinceSummary } from "../modules/since/since.ts"
import { OVERVIEW_MODULES, OVERVIEW_PLACEMENT, type OverviewContext } from "../modules/overview/registry.tsx"

export { ChainStrip, type ChainCell } from "../modules/chain/ChainStrip.tsx"

const NO_ROWS: readonly RequestLog[] = []

/** How often the milestones are read while a step of the guide is open. */
const GUIDE_POLL_MS = 5_000

/**
 * The status beside the Space: the short form of the processing summary ("Ready 99/104"), the failed count next to it
 * in the error tone (only that segment), and the one action the status leads to. An empty Space shows "No files" and
 * no action: the checklist holds the next step.
 */
function IndexLine({ status, known, action }: { readonly status: IndexStatus; readonly known: boolean; readonly action: NextAction }) {
  const { t, language } = useI18n()
  if (!known) return <span className="overview-index"><Skeleton width={120} height={16} /></span>
  const n = (value: number) => value.toLocaleString(localeOf(language))
  return (
    <span className="overview-index">
      <StatusLabel tone={status.total === 0 ? "pending" : status.pending > 0 ? "active" : "ok"}>
        {status.total === 0 ? t("overview.index.none") : t("proc.short", { n: n(status.indexed), total: n(status.total) })}
      </StatusLabel>
      {status.failed > 0 && <span className="overview-index-failed">{t("proc.seg.failed", { n: n(status.failed) })}</span>}
      {status.total > 0 && action.kind === "link" && <NextLink href={action.href} className="overview-next">{t(action.label)}</NextLink>}
    </span>
  )
}

/** The Space under the title (`SpaceMeta`): a labelled picker when there are several. */
function spaceMeta(board: Board, loading: boolean): ReactNode {
  return <SpaceMeta spaces={loading && board.spaces.length === 0 ? undefined : board.spaces} current={board.space} onChange={board.setSpace} />
}

/**
 * 概览：页头（所在的 Space、处理状态和下一步）下面是一组模块，按 `modules/overview/registry.tsx` 的位置排：上面一整行是
 * 上手和这个 Space（接入 Agent、空 Space 的说明、清单、从文件到上下文、记忆图谱），中间是最近动态，旁边一栏是账号速览
 * （Space、Key、用量），最下面留给整宽的模块。这里只读数据、算出每个模块要的东西，模块自己画，也自己管加载、空和出错。
 */
export function Overview({ api, session, demo, features }: { readonly api: Api; readonly session: Session; readonly demo: boolean; readonly features?: ReadonlySet<string> | undefined }) {
  const { t, language } = useI18n()
  const board = useBoard(api)
  // Keys, the setup dialog, request logs and recent activity are a team Owner's or Admin's; a Member reads none of them.
  const manages = managesTeam(session)
  // The first-use checklist and its dialog are the edition's: one without accounts has neither, and reads no milestones.
  const Wizard = edition.Onboarding
  // The get-started guide is for whoever sets things up where there are accounts: the server's milestones tick it, and
  // nothing else does. An edition without accounts has no checklist (it has the shared empty states, the host picker and
  // the question box), so a key that exists is never mistaken for an AI tool that connected.
  const guided = manages && Wizard !== undefined
  const onboarding = useOnboarding(api, guided)
  const [wizard, setWizard] = useState<OnboardingStep | undefined>(undefined)
  // A client named by `?start=<client>`: the full connect flow opens on it.
  const [connectInitial, setConnectInitial] = useState<ConnectClientId | undefined>(undefined)
  // The first-run block: the way to start it shows, and the Space it was opened for. An empty Space opens it by itself;
  // then it stays for this visit, so writing, waiting and asking happen in one place.
  const [startPath, setStartPath] = useState<StartPath>("console")
  const [startedIn, setStartedIn] = useState<string | undefined>(undefined)
  // The Space this page saw empty, and the one something was added to here: content that arrives in the first without
  // the second came from an agent or the API.
  const [seenEmpty, setSeenEmpty] = useState<string | undefined>(undefined)
  const [addedIn, setAddedIn] = useState<string | undefined>(undefined)
  // The control a step of the guide brings into view and focuses once it is drawn; `n` makes asking twice scroll twice.
  const [focusRequest, setFocusRequest] = useState<{ readonly selector: string; readonly n: number } | undefined>(undefined)

  // 处理进度：一进来就问服务端要总数（看板只加载了前 300 个），还在处理时接着轮询。
  // An empty Space of someone who can add content is waiting for its first one: read it slowly (visible tab only) so it
  // shows without a manual refresh.
  const awaitingFirst = manages && !board.loading && board.error === "" && board.space !== undefined
    && board.snapshot.entries.length === 0 && board.snapshot.memories.length === 0
  const processing = useProcessing(api, board, { awaitingFirst })
  // 处理的数变了，记忆多半也变了：记忆的条数跟着重读一次（只读记忆，不重读整个看板）。
  const settled = processing.everything.ready + processing.everything.failed + processing.everything.searchable
  const lastSettled = useRef(settled)
  useEffect(() => {
    if (settled === lastSettled.current) return
    lastSettled.current = settled
    board.refreshMemories()
  }, [settled, board])
  const facts = factsOf(processing.summary)
  const { map, pending: mapPending } = useKnowledgeMap(api, board.space?.id, features)
  const [tick, setTick] = useState(0)
  const requests = useContextRequests(api, manages, tick)
  // What agents did, back to the last visit: an Owner's or Admin's (request logs are theirs). Where this console's own
  // requests travel through the CLI's server with a key, those are left out.
  const visit = useVisit(session.principal_id)
  const since = useMemo(() => (demo ? undefined : sinceOf(visit, session.created_at)), [demo, visit, session.created_at])
  const agentRequests = useAgentRequests(api, { enabled: manages, since: since?.at, cli: edition.name === "local", tick })
  const agentConnected = useAgentConnected(api, guided && onboarding.loaded && reachedAt(onboarding.state, "agent") === undefined, tick)

  // The setup dialog's four steps: each is done by its milestone or by what the account visibly holds (files in the
  // Space, context retrievals in the last 7 days, a connected agent).
  const files = Math.max(total(processing.summary.counts), board.snapshot.entries.length)
  const progress = progressOf({
    state: onboarding.state, liveKeys: board.liveKeys, files,
    contextRequests: requests.state === "ready" ? requests.total.n : 0,
    // An active MCP connection, or a live key issued for an agent ("Create key for an agent").
    agentConnected: agentConnected === true || board.keys.some((key) => key.revoked_at === undefined && isAgentKeyName(key.name)),
  })
  // The get-started guide on this page has three outcomes of its own, ticked only by the server's milestones.
  const storage = browserStorage()
  const holdsContent = board.snapshot.entries.length > 0 || board.snapshot.memories.length > 0
  const guideProgress = guideProgressOf({ state: onboarding.state })
  const guideNext = nextGuideStep(guideProgress)
  const guideDone = GUIDE_STEPS.filter((step) => guideProgress[step]).length
  // Whether the checklist shows is decided once the milestones are read; after that a reload (refresh, polling) keeps
  // the last answer, so the checklist does not vanish and come back.
  const checklistSettled = guided && onboarding.loaded && !board.loading
  const everSettled = useRef(false)
  const lastNext = useRef<GuideStep | undefined>(undefined)
  if (checklistSettled) {
    everSettled.current = true
    lastNext.current = guideNext
  }
  const upNext = everSettled.current ? lastNext.current : undefined

  const loading = board.loading
  const failed = !loading && board.error !== ""
  const noSpace = !loading && !failed && board.space === undefined
  // 清单：读完之后才知道显不显示。读的时候先占位，除非上次来时已经全部做完（记在本机，只管占位）。
  const checklistKnown = guided && everSettled.current
  const [onboarded] = useState(() => readOnboarded(session.principal_id))
  // "Hide checklist" is per person and kept on this device; the sidebar badge and the quick-jump action share it.
  const [hidden, setHidden] = useState(() => readGuideHidden(storage, session.principal_id))
  const published = useGuideStatus()
  useEffect(() => {
    if (published?.principalId === session.principal_id && published.hidden !== hidden) setHidden(published.hidden)
  }, [published, hidden, session.principal_id])
  useEffect(() => {
    if (guided && checklistKnown) publishGuide({ principalId: session.principal_id, done: guideDone, total: GUIDE_STEPS.length, hidden })
  }, [guided, checklistKnown, guideDone, hidden, session.principal_id])
  const hideGuide = () => {
    rememberGuideHidden(storage, session.principal_id, true)
    publishGuide({ principalId: session.principal_id, done: guideDone, total: GUIDE_STEPS.length, hidden: true })
    setHidden(true)
  }
  // Someone who finished the guide on an earlier visit does not get the checklist back: hide it once. Not after they
  // asked for it back (the quick-jump action) or hid it themselves: their own choice stands.
  const autoHidden = useRef(false)
  useEffect(() => {
    if (autoHidden.current || !checklistKnown || guideNext !== undefined || !onboarded || hidden) return
    if (guideChoiceMade(storage, session.principal_id)) return
    autoHidden.current = true
    hideGuide()
  }, [checklistKnown, guideNext, onboarded, hidden, storage, session.principal_id])
  useEffect(() => {
    if (checklistKnown) rememberOnboarded(session.principal_id, upNext === undefined || hidden)
  }, [checklistKnown, upNext, hidden, session.principal_id])
  const refresh = () => {
    board.reload()
    onboarding.reload()
    setTick((n) => n + 1)
  }

  const status = indexStatusOf(processing.summary.counts)
  // One reveal: the blocks under the title depend on what the Space holds, how far processing is and how far the
  // checklist is. One placeholder holds the place until all three are known and the blocks are drawn together; a Space
  // opened before in this tab draws at once from what was kept. Once shown for a Space they stay through a refresh.
  const bodyReady = !loading && (failed || noSpace || board.denied || processing.checked) && (!guided || failed || noSpace || checklistKnown || onboarded || hidden)
    // "Since your last visit" is at the top of the page: it is drawn with the rest or not at all.
    && (since === undefined || agentRequests.state !== "loading")
  const revealed = useRef(new Set<string>())
  if (bodyReady) revealed.current.add(board.space?.id ?? "")
  const shown = bodyReady || revealed.current.has(board.space?.id ?? "")
  // The checklist and the connect panel belong to the account, not the Space: once drawn they stay while another Space
  // loads, and only the Space's own blocks wait behind the placeholder below.
  const accountShown = shown || revealed.current.size > 0
  const empty = !loading && !failed && !noSpace && !board.denied && processing.checked
    && board.snapshot.entries.length === 0 && board.snapshot.memories.length === 0 && total(processing.everything) === 0
  const hasData = !loading && !failed && !noSpace && (board.snapshot.entries.length > 0 || board.snapshot.memories.length > 0)
  const adds = addsContent(edition) && !demo && !isAwaitingApproval(session)
  const action = nextActionOf(status, pendingStateOf(board.snapshot.entries), adds)
  const spaceId = board.space?.id
  useEffect(() => {
    if (!empty || spaceId === undefined) return
    setSeenEmpty(spaceId)
    setStartedIn(spaceId)
  }, [empty, spaceId])
  // Nothing in the Space as last read. Unlike `empty` it holds through a refresh, so nothing comes and goes meanwhile.
  const bare = !holdsContent && total(processing.everything) === 0
  // A client named in the address is what the person came for: its flow takes the place of the block.
  const starting = connectInitial === undefined && manages && !demo && shown && !failed && !noSpace && !board.denied && board.space !== undefined && (empty || startedIn === board.space.id)
  // A step of the guide (`guideOpenOf`): the first-run block on its tab, the question box, or (in a console that cannot
  // add content) the setup dialog's write step. A client named in the address opens the full connect flow on it.
  const openGuideStep = (step: GuideStep, client?: ConnectClientId) => {
    const focus = (selector: string) => { setFocusRequest((now) => ({ selector, n: (now?.n ?? 0) + 1 })) }
    if (client !== undefined) {
      setConnectInitial(client)
      focus('[data-module="connect"] button')
      return
    }
    const open = guideOpenOf(step, { adds, dialogWrite: guided && Wizard !== undefined, holdsContent })
    if (open.kind === "dialog") { setWizard(open.step); return }
    if (open.kind === "ask") { focus('[data-module="ask"] input'); return }
    setStartPath(open.path)
    setStartedIn(spaceId)
    focus(`[data-module="first-run"] [data-path="${open.path}"] ${open.path === "console" ? "textarea" : "button"}`)
  }
  // After the render that draws it (the block may appear only now).
  useEffect(() => {
    if (focusRequest === undefined) return
    const target = document.querySelector<HTMLElement>(focusRequest.selector)
    target?.scrollIntoView({ block: "center" })
    target?.focus({ preventScroll: true })
  }, [focusRequest])
  // `/?start`, `/?start=<step>` and `/?start=<client>` (from an empty page or the sign-up) open what they name, once. The
  // address is cleaned for everyone, including a Member, who has no setup steps.
  useEffect(() => {
    if (!shown) return
    const wanted = new URLSearchParams(location.search).get("start")
    if (wanted === null) return
    history.replaceState(history.state, "", location.pathname)
    if (!manages) return
    // Without the guide's milestones a bare `?start` is the first step that is open: adding content.
    openGuideStep(startStepOf(wanted, guided ? guideNext : "add"), parseConnectClient(wanted))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, guided])
  // The checklist ticks without a refresh: while a step is open, the milestones are read again every few seconds (not
  // while the tab is hidden), so a tool that connected or a file an AI tool saved shows here as it happens.
  const guideOpen = guided && onboarding.loaded && guideNext !== undefined
  useEffect(() => {
    if (!guideOpen) return
    return watchMilestone({
      load: () => api.onboarding(),
      done: (state) => nextGuideStep(guideProgressOf({ state })) === undefined,
      onState: onboarding.update,
      hidden: () => document.hidden,
      intervalMs: GUIDE_POLL_MS,
    })
  }, [guideOpen, api, onboarding.update])
  const requestRows = agentRequests.state === "ready" ? agentRequests.rows : NO_ROWS
  const feed = useMemo(
    () => activityFeed(requestRows, board.snapshot.entries, board.snapshot.memories, ACTIVITY_ROWS),
    [requestRows, board.snapshot.entries, board.snapshot.memories],
  )
  const missed = useMemo(() => (since === undefined ? undefined : sinceSummary({
    after: since.at, until: visit.start, requests: agentRequests, language,
    entries: board.snapshot.entries, entriesComplete: board.snapshot.more.entries === undefined,
    memories: board.snapshot.memories, memoriesComplete: board.snapshot.more.memories === undefined,
  })), [since, visit.start, agentRequests, language, board.snapshot])
  // Back in a tab left open for a while: a new visit, so the page reads everything again.
  const visited = useRef(visit.start)
  useEffect(() => {
    if (visited.current === visit.start) return
    visited.current = visit.start
    refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit.start])

  // What the first run reports, where the edition records the guide's steps: the block was on the page of an empty Space,
  // and the way the person took. The write and the answer that follow are recorded by the server that serves them.
  const report = useMemo(() => (guided ? createStepLog(api.onboardingEvent) : () => undefined), [api, guided])
  const firstScreen = starting && empty
  useEffect(() => { if (firstScreen) report("first_screen") }, [firstScreen, report])
  const firstRun: FirstRunProps | undefined = !starting || board.space === undefined ? undefined : {
    api, session, space: board.space, adds, path: startPath, onPath: setStartPath, empty: bare,
    arrived: holdsContent && seenEmpty === board.space.id && addedIn !== board.space.id,
    connected: guideProgress.connect, counts: processing.summary.counts,
    onAdded: () => {
      setAddedIn(spaceId)
      board.reload()
      processing.kick()
      onboarding.reload()
    },
    onAsked: onboarding.reload,
    onUse: (path) => { report(path === "agent" ? "path_agent" : "path_console") },
    onClose: bare ? undefined : () => { setStartedIn(undefined) },
  }

  const context: OverviewContext = {
    api, session, demo, board, manages, loading, failed, noSpace, empty, hasData, shown, accountShown, guided, connectInitial, firstRun,
    fresh: firstRun !== undefined && bare && board.spaces.length <= 1 && board.keys.length === 0,
    guide: {
      progress: guideProgress, upNext: guideNext, doneCount: guideDone, hidden,
      // The processing line under "Write a file", once the Space holds files.
      addStatus: total(processing.summary.counts) > 0 ? <ProcessingSummaryLine counts={processing.summary.counts} /> : undefined,
      onHide: hideGuide,
      onAsked: onboarding.reload,
    },
    cells: chainCells({ t, language, loading, facts, map, mapPending, board, requests }),
    feed, feedLoading: agentRequests.state === "loading", onFeedRetry: agentRequests.state === "failed" ? refresh : undefined, openStep: openGuideStep, tick,
    since: since === undefined || missed === undefined ? undefined : { since, summary: missed },
  }
  const arrangement = arrangeModules(OVERVIEW_PLACEMENT, OVERVIEW_MODULES, context)
  // The header's line on how to use the page is about "From files to context", so it is said while that section is on the
  // page: an empty Space has none yet. While a Space is being read the header keeps what it said before; on the first
  // read it goes by whether the guide was finished here on an earlier visit, so for most people the text never changes.
  const layered = useRef(onboarded)
  if (shown) layered.current = arrangement.top.some((module) => module.id === "chain")

  return (
    <div className="dash">
      <PageHeader
        route="/"
        // The product sentence, the same one the sign-in page says, for everyone; the line on how to use the page follows it.
        intro={layered.current ? t("product.sentence") : undefined}
        subtitle={layered.current ? undefined : t("product.sentence")}
        space={(
          <div className="overview-meta">
            {spaceMeta(board, loading)}
            {!failed && !noSpace && board.space !== undefined && (
              <IndexLine status={status} known={shown && processing.checked && !loading} action={action} />
            )}
          </div>
        )}
        action={<IconButton label={t("overview.refresh")} busy={loading} onClick={refresh}><RefreshMark /></IconButton>}
      />
      {loading && <p className="visually-hidden" role="status">{t("overview.loading")}</p>}
      {demo && <p className="note note-warning" role="status">{t("overview.demo")}</p>}
      {failed
        ? (
          // The board's error is already one translated sentence (`useErrorText`): never the server's own text.
          <StateBlock
            tone="error" title={t("overview.error.title")}
            action={<button type="button" className="button button-quiet" onClick={refresh}>{t("common.retry")}</button>}
          >
            {board.error}
            {/* A code the console has no sentence for: one muted line, for support. */}
            {board.errorCode !== undefined && <span className="error-code"> {t("error.codeLine", { code: board.errorCode })}</span>}
          </StateBlock>
        )
        : <BoardNotice board={board} />}
      {noSpace && (
        <StateBlock title={t("quickstart.noSpace")} action={<AppLink href="/spaces" className="button button-quiet">{t("overview.noSpace.action")}</AppLink>}>
          {t("overview.noSpace.body")}
        </StateBlock>
      )}

      <ModuleLayout arrangement={arrangement} label={t("module.rail")} />

      {wizard !== undefined && Wizard !== undefined && (
        <Wizard
          api={api} session={session} board={board} onboarding={onboarding} progress={progress} processing={processing}
          lit={[files > 0, facts.searchable.n > 0, board.memoryTally.n > 0, requests.state === "ready" && requests.total.n > 0]}
          step={wizard} onStep={setWizard}
          onClose={() => { setWizard(undefined); onboarding.reload() }}
        />
      )}
    </div>
  )
}
