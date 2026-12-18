import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { edition } from "#edition"
import { managesTeam, type Api, type Session } from "../api.ts"
import { BoardNotice, useBoard, useOnboarding, type Board } from "../board.tsx"
import { guideChoiceMade, publishGuide, readGuideHidden, rememberGuideHidden, useGuideStatus } from "../guide-store.ts"
import { useI18n } from "../i18n.ts"
import { browserStorage } from "../mcp-toolsets.ts"
import { parseConnectClient, type ConnectClientId } from "../connect-clients.ts"
import { useFirstContentNote } from "../first-content.ts"
import { GUIDE_STEPS, guideProgressOf, guideTargetOf, nextGuideStep, progressOf, startStepOf, watchMilestone, type GuideStep, type OnboardingStep } from "../onboarding.ts"
import { activityFeed, indexStatusOf, indexTone, nextActionOf, pendingStateOf, type IndexStatus, type NextAction } from "../overview-model.ts"
import { factsOf, processingComplete, total } from "../processing.ts"
import { useProcessing } from "../progress.tsx"
import { IconButton, RefreshMark, Skeleton, StateBlock, StatusLabel } from "../ui.tsx"
import { SpacePicker } from "../picker.tsx"
import { ACTIVITY_ROWS } from "../modules/activity/ActivityModule.tsx"
import { chainCells, useContextRequests, useKnowledgeMap } from "../modules/chain/chain-data.ts"
import { readOnboarded, rememberOnboarded } from "../modules/checklist/Checklist.tsx"
import { AppLink } from "../modules/kit/AppLink.tsx"
import { arrangeModules } from "../modules/layout.ts"
import { ModuleLayout } from "../modules/ModuleLayout.tsx"
import { OVERVIEW_MODULES, OVERVIEW_PLACEMENT, type OverviewContext } from "../modules/overview/registry.tsx"

export { ChainStrip, type ChainCell } from "../modules/chain/ChainStrip.tsx"

type T = ReturnType<typeof useI18n>["t"]

/** How often the milestones are read while a step of the guide is open. */
const GUIDE_POLL_MS = 5_000

/** How long the "first file arrived" line stays. */
const FIRST_CONTENT_NOTE_MS = 10_000

/** The Overview header beside the Space: how much of it is indexed, and the one action that status leads to. */
function IndexLine({ status, known, action, onAdd }: {
  readonly status: IndexStatus
  readonly known: boolean
  readonly action: NextAction
  readonly onAdd: (() => void) | undefined
}) {
  const { t } = useI18n()
  if (!known) return <span className="overview-index"><Skeleton width={120} height={16} /></span>
  return (
    <span className="overview-index">
      <StatusLabel tone={indexTone(status)}>{indexText(status, t)}</StatusLabel>
      {nextActionNode(action, t, onAdd)}
    </span>
  )
}

function indexText(status: IndexStatus, t: T): string {
  if (status.total === 0) return t("overview.index.none")
  return t("overview.index", { n: status.indexed.toLocaleString("en-US"), total: status.total.toLocaleString("en-US") })
}

/**
 * The next action as a link (or, for an empty Space, the button that opens the write step). A Member has no write step
 * and no Quickstart (both are an Owner's or Admin's), so for them adding a source is not offered here.
 */
function nextActionNode(action: NextAction, t: T, onAdd: (() => void) | undefined): ReactNode {
  if (action.kind === "link") return <AppLink href={action.href} className="overview-next">{t(action.label)} →</AppLink>
  if (onAdd === undefined) return null
  return <button type="button" className="overview-next" onClick={onAdd}>{t(action.label)} →</button>
}

/** The Space beside the title: a picker when there are several. */
function spaceMeta(board: Board, loading: boolean, t: T): ReactNode {
  if (board.spaces.length > 1) {
    return <SpacePicker spaces={board.spaces} current={board.space} onChange={board.setSpace} keyLabel align="start" />
  }
  if (board.space !== undefined) {
    return <p className="page-meta"><span className="page-meta-key">{t("overview.space")}</span><span className="page-meta-value" title={board.space.name}>{board.space.name}</span></p>
  }
  if (loading) return <p className="page-meta"><span className="page-meta-key">{t("overview.space")}</span><Skeleton width={160} height={16} /></p>
  return <p className="page-meta">{t("overview.subtitle")}</p>
}

/**
 * 概览：页头（所在的 Space、索引状态和下一步）下面是一组模块，按 `modules/overview/registry.tsx` 的位置排：上面一整行是
 * 上手和这个 Space（接入 Agent、导入预览、清单、来源链、记忆图谱），中间是最近的调用，旁边一栏是账号速览（Space、Key、用量），
 * 最下面留给整宽的模块。这里只读数据、算出每个模块要的东西，模块自己画，也自己管加载、空和出错。
 */
export function Overview({ api, session, demo, features }: { readonly api: Api; readonly session: Session; readonly demo: boolean; readonly features?: ReadonlySet<string> | undefined }) {
  const { t } = useI18n()
  const board = useBoard(api)
  // 引导从“建一把 Key”开始，最近调用读的是审计：两样都只认团队的 Owner 和 Admin，普通成员不显示，也不去读里程碑。
  const manages = managesTeam(session)
  // The first-use checklist and its dialog are the edition's: one without accounts has neither, and reads no milestones.
  const Wizard = edition.Onboarding
  // The get-started guide is for whoever sets things up where there are accounts: the server's milestones tick it, and
  // nothing else does. An edition without accounts has no checklist (it has the shared empty states, the host picker and
  // the question box), so a key that exists is never mistaken for an AI tool that connected.
  const guided = manages && Wizard !== undefined
  const onboarding = useOnboarding(api, guided)
  const [wizard, setWizard] = useState<OnboardingStep | undefined>(undefined)
  const [wizardTool, setWizardTool] = useState<ConnectClientId | undefined>(undefined)

  // 处理进度：一进来就问服务端要总数（看板只加载了前 300 个），还在处理时接着轮询。
  // An empty Space of someone who can add content is waiting for its first one: read it slowly (visible tab only) so it
  // shows without a manual refresh.
  const awaitingFirst = manages && !board.loading && board.error === "" && board.space !== undefined
    && board.snapshot.entries.length === 0 && board.snapshot.memories.length === 0
  const processing = useProcessing(api, board, { awaitingFirst })
  // 处理的数变了，记忆多半也变了：记忆的条数跟着重读一次（只读记忆，不重读整个看板）。
  const settled = processing.summary.counts.ready + processing.summary.counts.failed + processing.summary.counts.searchable
  const lastSettled = useRef(settled)
  useEffect(() => {
    if (settled === lastSettled.current) return
    lastSettled.current = settled
    board.refreshMemories()
  }, [settled, board])
  // The first content arrived while this page waited for it: one line, so the extraction that follows is not a surprise.
  const arrivedTotal = total(processing.summary.counts)
  const firstArrived = useFirstContentNote(awaitingFirst, arrivedTotal > 0 && processing.checked, board.space?.id ?? "", FIRST_CONTENT_NOTE_MS)
  const facts = factsOf(processing.summary)
  const { map, pending: mapPending } = useKnowledgeMap(api, board.space?.id, features)
  const [tick, setTick] = useState(0)
  const requests = useContextRequests(api, manages, tick)

  // The six-step list is only for the dialog an edition draws; the get-started guide has three steps of its own.
  // 第 1、2、3、5、6 步看服务端的里程碑（读不到时第一步看 Key 列表）；第 4 步看处理是不是全部做完了。
  const processed = processing.checked && processingComplete(processing.summary)
  const progress = progressOf({ state: onboarding.state, liveKeys: board.liveKeys, processed })
  const storage = browserStorage()
  const holdsContent = board.snapshot.entries.length > 0 || board.snapshot.memories.length > 0
  const guideProgress = guideProgressOf({ state: onboarding.state })
  const guideNext = nextGuideStep(guideProgress)
  const guideDone = GUIDE_STEPS.filter((step) => guideProgress[step]).length
  // 清单显不显示只在读完的时候定；之后看板重读（刷新、轮询）期间沿用上一次的结论，不让清单闪一下消失再出现。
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
  const checklistKnown = guided && (everSettled.current || (onboarding.loaded && !loading))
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
    if (checklistKnown && processing.checked) rememberOnboarded(session.principal_id, upNext === undefined)
  }, [checklistKnown, processing.checked, upNext, session.principal_id])
  const refresh = () => {
    board.reload()
    onboarding.reload()
    setTick((n) => n + 1)
  }

  // 空的 Space 和有数据的 Space 首页不同：空的以“添加来源”为主、图的位置先画出导入后会看到什么；
  // 有数据时图在正中，清单收成一行进度。读完之前两样都不显示，免得闪一下。
  const status = indexStatusOf(processing.summary.counts)
  // One reveal: the blocks under the title
  // depend on what the Space holds, how far processing is and how far the checklist is. Each used to appear when its own
  // read came back, each pushing the next one down, and an empty Space showed the four number cells before they gave
  // way to the import preview. Now one placeholder holds the place until all three are known and the blocks are drawn
  // together; a Space opened before in this tab draws at once from what was kept. Once shown for a Space they stay
  // through a refresh; opening another Space that was never read shows the placeholder again.
  const bodyReady = !loading && (failed || noSpace || board.denied || processing.checked) && (!guided || failed || noSpace || checklistKnown || onboarded)
  const revealed = useRef(new Set<string>())
  if (bodyReady) revealed.current.add(board.space?.id ?? "")
  const shown = bodyReady || revealed.current.has(board.space?.id ?? "")
  // The checklist and the connect panel belong to the account, not the Space:
  // once drawn they stay while another Space loads, and only the Space's own blocks wait behind the placeholder below.
  const accountShown = shown || revealed.current.size > 0
  const empty = !loading && !failed && !noSpace && !board.denied && processing.checked
    && board.snapshot.entries.length === 0 && board.snapshot.memories.length === 0 && status.total === 0
  const hasData = !loading && !failed && !noSpace && (board.snapshot.entries.length > 0 || board.snapshot.memories.length > 0)
  const action = nextActionOf(status, pendingStateOf(board.snapshot.entries), edition.fileWrites)
  // 能上传的版本（本地 `mirabase web`）空 Space 链到文件页去上传；Cloud 的会话写不了文件（见引擎的 `session-gate.ts`），
  // “添加来源”打开用 Key 写第一个文件的那一步。普通成员没有引导。
  const addSource = guided && Wizard !== undefined ? () => { setWizard("write") } : undefined
  // A step of the guide: bring the block that does it into view (the host picker, the lines to say to the AI tool, the
  // question box). Adding content from an empty page (`/?start=add`) opens the dialog's write step instead: this
  // edition's console cannot upload, and that step is the way to put the first file in with a key. Where the edition
  // supplies its own onboarding dialog, connecting a tool happens there: its connect step opens, on the tool if one was named.
  const openGuideStep = (step: GuideStep, fromEmptyPage = false, tool?: ConnectClientId) => {
    if (step === "add" && fromEmptyPage && addSource !== undefined) { addSource(); return }
    if (step === "connect" && guided) {
      setWizardTool(tool)
      setWizard("agent")
      return
    }
    const target = document.querySelector<HTMLElement>(guideTargetOf(step, { connected: guideProgress.connect, holdsContent }))
    target?.scrollIntoView({ block: "center" })
    if (target?.matches("input") === true) target.focus()
  }
  // `/?start`, `/?start=<step>` and `/?start=<tile>` (from an empty page or the sign-up) open what they name, once. The
  // address is cleaned for everyone, including a Member, who has no guide. Without a guide, a tile named there is a
  // connect intent: the host picker shows on that tool even in a Space with content and a tool connected already.
  const [connectInitial, setConnectInitial] = useState<ConnectClientId | undefined>(undefined)
  useEffect(() => {
    if (!shown) return
    const wanted = new URLSearchParams(location.search).get("start")
    if (wanted === null) return
    history.replaceState(history.state, "", location.pathname)
    if (!manages) return
    const tool = parseConnectClient(wanted)
    setConnectInitial(tool)
    if (guided) openGuideStep(startStepOf(wanted, guideNext), true, tool)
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
  const feed = useMemo(
    () => activityFeed(board.events, board.snapshot.entries, board.snapshot.memories, ACTIVITY_ROWS),
    [board.events, board.snapshot.entries, board.snapshot.memories],
  )

  const context: OverviewContext = {
    api, session, demo, board, manages, loading, failed, noSpace, empty, hasData, shown, accountShown, guided, connectInitial,
    guide: {
      progress: guideProgress, upNext: guideNext, doneCount: guideDone, hidden,
      onHide: hideGuide,
      onAsked: onboarding.reload,
    },
    cells: chainCells({ t, loading, facts, map, mapPending, board, requests }),
    feed, addSource, openStep: openGuideStep, tick,
  }
  const arrangement = arrangeModules(OVERVIEW_PLACEMENT, OVERVIEW_MODULES, context)

  return (
    <div className="dash">
      <header className="page-header page-header-compact">
        <div className="page-heading">
          <h1>{t("overview.title")}</h1>
          <p className="lead overview-lead">{t("product.sentence")}</p>
          <div className="overview-meta">
            {spaceMeta(board, loading, t)}
            {!failed && !noSpace && board.space !== undefined && (
              <IndexLine status={status} known={shown && processing.checked && !loading} action={action} onAdd={addSource} />
            )}
          </div>
        </div>
        <div className="page-tools">
          <IconButton label={t("overview.refresh")} busy={loading} onClick={refresh}><RefreshMark /></IconButton>
        </div>
      </header>
      {loading && <p className="visually-hidden" role="status">{t("overview.loading")}</p>}
      {demo && <p className="note note-warning" role="status">{t("overview.demo")}</p>}
      {firstArrived && <p className="note" role="status">{t("overview.firstContent")}</p>}
      {failed
        ? (
          <StateBlock
            tone="error" title={t("overview.error.title")}
            action={<button type="button" className="button button-primary" onClick={refresh}>{t("common.retry")}</button>}
          >
            {board.error} {t("overview.error.body")}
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
          step={wizard} onStep={setWizard} initialTool={wizardTool}
          onClose={() => { setWizard(undefined); setWizardTool(undefined); onboarding.reload() }}
        />
      )}
    </div>
  )
}
