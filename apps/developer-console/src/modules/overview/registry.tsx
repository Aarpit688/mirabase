import type { ReactNode } from "react"

import { edition } from "#edition"
import type { Api, Session } from "../../api.ts"
import type { Board } from "../../board.tsx"
import { connectModeOf, type ConnectClientId } from "../../connect-clients.ts"
import type { GuideProgress, GuideStep } from "../../onboarding.ts"
import type { FeedItem } from "../../overview-model.ts"
import { Skeleton } from "../../ui.tsx"
import { AskBox } from "../ask/AskBox.tsx"
import { AccessModule } from "../access/AccessModule.tsx"
import { ActivityModule } from "../activity/ActivityModule.tsx"
import { ChainModule } from "../chain/ChainStrip.tsx"
import type { ChainCell } from "../chain/ChainStrip.tsx"
import { ChecklistModule } from "../checklist/Checklist.tsx"
import { ConnectClients } from "../connect/ConnectClients.tsx"
import { EmptySpaceModule } from "../empty-space/EmptySpace.tsx"
import { GraphModule } from "../graph/GraphModule.tsx"
import { KeysModule } from "../keys/KeysModule.tsx"
import type { ModuleDef, Placement } from "../layout.ts"
import { SpacesModule } from "../spaces/SpacesModule.tsx"
import { UsageModule } from "../usage/UsageModule.tsx"

/** What the Overview knows when it draws its modules. Read-only: a module asks the Overview to act through the callbacks. */
export type OverviewContext = {
  readonly api: Api
  readonly session: Session
  readonly demo: boolean
  readonly board: Board
  /** A team Owner or Admin: keys, setup steps, request logs and recent activity are theirs. */
  readonly manages: boolean
  readonly loading: boolean
  /** The board could not be read: the Overview shows one error and no modules that depend on it. */
  readonly failed: boolean
  readonly noSpace: boolean
  /** The Space has nothing in it yet (read to the end). */
  readonly empty: boolean
  readonly hasData: boolean
  /**
   * The Space's own modules can be drawn: what it holds, how far processing is and how far the checklist is are all
   * known (or were, for this Space, earlier in this tab). Until then one placeholder holds their place, so they arrive
   * together instead of one by one.
   */
  readonly shown: boolean
  /**
   * Some Space has been shown in this tab: the modules that belong to the account, not the Space (connect an agent, the
   * checklist, the rail), stay while another Space loads.
   */
  readonly accountShown: boolean
  /** The edition has a get-started guide for this person: an Owner or Admin where there are accounts. */
  readonly guided: boolean
  /** A tile of the host picker that `?start=<tile>` named (an Owner's or Admin's connect intent). */
  readonly connectInitial: ConnectClientId | undefined
  /** The get-started guide: a team Owner or Admin has it (a Member has no setup steps). */
  readonly guide: {
    readonly progress: GuideProgress
    /** `undefined`: nothing left to do. */
    readonly upNext: GuideStep | undefined
    readonly doneCount: number
    /** This person hid the checklist (or finished it on an earlier visit). */
    readonly hidden: boolean
    /** The processing line under "Write a file", once the Space holds files. */
    readonly addStatus: ReactNode
    readonly onHide: () => void
    /** An answer was asked for here: the server's milestones are read again. */
    readonly onAsked: () => void
  }
  readonly cells: readonly ChainCell[]
  readonly feed: readonly FeedItem[]
  /** Key names by key id, for recent activity. */
  readonly keyNames: ReadonlyMap<string, string>
  /** An API key exists, so a file can be written with it. */
  readonly keyReady: boolean
  /** Opens the setup step that writes the first file; `undefined` for a Member and in an edition without a setup dialog. */
  readonly addSource: (() => void) | undefined
  readonly openStep: (step: GuideStep) => void
  /** Goes up by one on Refresh: modules that read on their own read again. */
  readonly tick: number
}

/**
 * Where each module of the Overview goes. Top: setting up and the Space itself, the whole width. Main: what happened.
 * Rail: the account at a glance. Bottom: room for a module that needs the whole width below everything else.
 *
 * `connections-graph` is reserved: the graph of which Agents, keys and connected apps reach which Space, and whether
 * they read or also write. It has its place here and no module yet; registering one under this id in
 * `OVERVIEW_MODULES` puts it on the page without touching any other module.
 */
export const OVERVIEW_PLACEMENT = {
  agent: { region: "top", order: 10 },
  "empty-space": { region: "top", order: 20 },
  checklist: { region: "top", order: 30 },
  connect: { region: "top", order: 31 },
  ask: { region: "top", order: 32 },
  pending: { region: "top", order: 35 },
  chain: { region: "top", order: 40 },
  graph: { region: "top", order: 50 },
  activity: { region: "main", order: 10 },
  access: { region: "main", order: 20 },
  spaces: { region: "rail", order: 10 },
  keys: { region: "rail", order: 20 },
  usage: { region: "rail", order: 30 },
  "connections-graph": { region: "bottom", order: 10 },
} as const satisfies Readonly<Record<string, Placement>>

export type OverviewModuleId = keyof typeof OVERVIEW_PLACEMENT

/** The board was read and has a Space: the modules that show what is in it can draw. */
const hasSpace = (context: OverviewContext): boolean => !context.failed && !context.noSpace

/** A Member where the edition has accounts (its own onboarding): no milestones, but the steps they can do themselves. */
const memberGuide = (context: OverviewContext): boolean => !context.manages && edition.Onboarding !== undefined

/** Before the first reveal: one quiet placeholder where the Space's blocks will go, so nothing arrives piece by piece. */
function OverviewPending() {
  return (
    <div className="overview-pending" aria-hidden="true">
      <div className="overview-pending-head"><Skeleton width={120} height={16} /><Skeleton width={96} height={16} /></div>
      <div className="overview-pending-row">
        {Array.from({ length: 4 }, (_unused, index) => <span key={index}><Skeleton width={72} height={12} /><Skeleton width={96} height={40} /></span>)}
      </div>
      <Skeleton height={240} />
    </div>
  )
}

export const OVERVIEW_MODULES: Readonly<Partial<Record<OverviewModuleId, ModuleDef<OverviewContext, ReactNode>>>> = {
  // Where there is no guide (a Member, an edition without accounts) the connect panel is the front door while the Space is
  // empty, and the host picker is drawn where this edition has no flow of its own. Afterwards it lives in Quickstart, and
  // comes back here for a connect intent (`?start=<tool>`), such as adding a second tool. A Member always gets the
  // sign-in prompt (drawn only where MCP sign-in is on).
  agent: {
    shown: (c) => c.accountShown && hasSpace(c) && !c.guided && (!c.manages || c.empty || c.connectInitial !== undefined),
    render: (c) => (
      <>
        {edition.Onboarding === undefined && c.manages && <ConnectClients apiUrl={edition.apiUrl} mode={connectModeOf(edition.apiUrl)} initial={c.connectInitial} />}
        <edition.AgentConnect api={c.api} session={c.session} allowKey={c.manages && !c.demo} />
      </>
    ),
  },
  "empty-space": {
    shown: (c) => c.shown && c.empty,
    render: (c) => (
      <EmptySpaceModule manages={c.manages} keyReady={c.keyReady} onWrite={c.addSource} />
    ),
  },
  // The guide for an Owner or Admin; a Member's checklist (the steps they can do themselves, as named links) wherever
  // the edition has accounts. Once the Space has data it folds to one line.
  checklist: {
    shown: (c) => c.accountShown && (c.guided || memberGuide(c)) && !c.guide.hidden && !c.failed && !c.noSpace,
    render: (c) => c.guided
      ? (
        <ChecklistModule
          guide={c.guide.progress} upNext={c.guide.upNext} doneCount={c.guide.doneCount} empty={c.empty} collapsible={c.hasData}
          addStatus={c.guide.addStatus} onStep={c.openStep} onHide={c.guide.onHide}
        />
      )
      : <ChecklistModule guide={undefined} upNext={undefined} doneCount={0} empty={c.empty} onStep={undefined} onHide={c.guide.onHide} />,
  },
  // Step 1 of the guide, under the checklist: the host picker, and the connect panel as the way for a tool that cannot sign in.
  connect: {
    shown: (c) => c.accountShown && hasSpace(c) && c.guided && (c.empty || !c.guide.progress.connect),
    render: (c) => (
      <>
        <ConnectClients apiUrl={edition.apiUrl} mode="cloud" initial={c.connectInitial} />
        <edition.AgentConnect api={c.api} session={c.session} allowKey={c.manages && !c.demo} />
      </>
    ),
  },
  // Ask the Space: once there is something in it to ask about.
  ask: {
    shown: (c) => c.shown && c.hasData && c.board.space !== undefined && !c.demo,
    render: (c) => c.board.space === undefined ? null : <AskBox api={c.api} spaceId={c.board.space.id} onAsked={c.guide.onAsked} />,
  },
  // The one placeholder for the Space's own modules (chain, graph, the empty Space) until they can be drawn together.
  pending: { shown: (c) => !c.shown && hasSpace(c), render: () => <OverviewPending /> },
  chain: { shown: (c) => c.shown && hasSpace(c) && !c.empty, render: (c) => <ChainModule cells={c.cells} /> },
  graph: { shown: (c) => c.shown && c.hasData, render: (c) => <GraphModule board={c.board} /> },
  // The main column and the rail are drawn with the first reveal and then stay: while another Space loads, activity
  // holds its room in its own loading state, so the rail beside it does not move across the page and back.
  activity: {
    shown: (c) => c.accountShown && c.manages && hasSpace(c),
    render: (c) => <ActivityModule loading={c.loading || !c.shown} feed={c.feed} withAction={c.hasData} keyNames={c.keyNames} />,
  },
  // As before, not while the Space on the page is read again; it does stay while another Space loads (`!c.shown`).
  access: { shown: (c) => c.accountShown && !c.manages && !c.failed && (!c.loading || !c.shown), render: () => <AccessModule /> },
  spaces: { shown: (c) => c.accountShown && hasSpace(c), render: (c) => <SpacesModule board={c.board} /> },
  keys: { shown: (c) => c.accountShown && c.manages && hasSpace(c), render: (c) => <KeysModule keys={c.board.keys} complete={c.board.keysComplete} loading={c.loading} /> },
  usage: { shown: (c) => c.accountShown && !c.failed, render: (c) => <UsageModule api={c.api} tick={c.tick} /> },
}
