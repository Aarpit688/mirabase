/**
 * The seam between the two builds of this console. The self-hosted console is the Cloud console's code, not a second
 * interface: every change to a shared page reaches both.
 *
 * - `hosted` (`edition/hosted.tsx`): Mirabase Cloud. Accounts, sign-in, terms, invitations, team, billing and connected
 *   apps, on top of the shared pages.
 * - `local` (`edition/local.tsx`): the console `mirabase web` serves on this machine. No account: the CLI holds one API
 *   key and forwards every request with it, so the page never sees a key or a cookie.
 *
 * Shared code imports `#edition` and never an edition file by name. `package.json` → `imports` resolves it: the
 * `mirabase-local` condition (set by `vite --mode selfhost`, `tsconfig.local.json` and `node --conditions`) picks the local
 * one, anything else the hosted one. A file only the hosted edition reaches is not in the local bundle, and not in the
 * open-source tree (`scripts/local-files.mjs` lists what the local edition reaches).
 */
import type { ComponentType } from "react"

import type { Api, Session } from "../api.ts"
import type { Board, OnboardingData } from "../board.tsx"
import type { AgentKeyRequest, IssuedForAgent } from "../connect-agent.ts"
import type { ConnectClientId } from "../connect-clients.ts"
import type { MessageKey } from "../i18n.ts"
import type { OnboardingStep, Progress } from "../onboarding.ts"
import type { ProcessingState } from "../progress.tsx"
import type { RoutePath } from "../routes.ts"

export type ShellProps = {
  readonly session: Session
  readonly onSignOut: () => void
  /** The account closed: start again, the session is gone. */
  readonly onClosed: () => void
  readonly onSession: (session: Session) => void
}

export type ConsoleProps = {
  readonly api: Api
  /** The signed-in application: sidebar and pages. The edition draws it once it has a session. */
  readonly Shell: ComponentType<ShellProps>
  /** Registers what to do when the API says the session is gone; returns the function that unregisters it. */
  readonly onSessionLost: (handler: () => void) => () => void
}

export type EditionPageProps = ShellProps & {
  readonly api: Api
  readonly route: RoutePath
  /** The optional features of the deployment; `undefined` until read. */
  readonly features: ReadonlySet<string> | undefined
  readonly navigate: (path: string) => void
}

export type OnboardingProps = {
  readonly api: Api
  readonly session: Session
  readonly board: Board
  readonly onboarding: OnboardingData
  readonly progress: Progress
  readonly processing: ProcessingState
  /** Which of the four layers (Files, Knowledge, Memory, Context) hold something, for the dialog's layer picture. */
  readonly lit: readonly boolean[]
  readonly step: OnboardingStep
  readonly onStep: (step: OnboardingStep) => void
  readonly onClose: () => void
  /** The AI tool a connect intent named (`/?start=<tool>`): the dialog's connect step opens on it. */
  readonly initialTool?: ConnectClientId | undefined
}

export type AgentConnectProps = {
  readonly api: Api
  readonly session: Session
  readonly allowKey: boolean
  /** Called after a key was issued, so a list of keys beside the form can be read again. */
  readonly onIssued?: () => void
  /** `false`: the panel sits under a heading that already says "Connect an agent" (Quickstart's step 4). */
  readonly heading?: boolean
  /** The client a connect intent named (`/?start=<tool>`): the flow opens on it. */
  readonly initialClient?: ConnectClientId | undefined
}

export type HomeSetupProps = {
  readonly api: Api
  readonly session: Session
  /** The Space in view; `undefined` when the account has none yet. */
  readonly spaceId: string | undefined
  /** The step the address asks for (`/?start=add|ask|connect`). */
  readonly start?: "add" | "ask" | "connect" | undefined
  /** Told how many of the three steps are done, on mount and on every change: Home's bar says `{n} of 3 done`. */
  readonly onProgress: (done: 0 | 1 | 2 | 3) => void
  /** Called once all three are done: Home changes to its returning layout. */
  readonly onDone: () => void
}

/**
 * Whether a session sees one of the edition's pages. `listed`: in the sidebar. `open`: when its address is typed,
 * which can be allowed a moment earlier than the sidebar knows (a page whose switch is still being read).
 */
export type PageFilter = (path: string, how: "listed" | "open") => boolean

export type Edition = {
  readonly name: "hosted" | "local"
  /** The API origin shown in snippets and prompts, without a trailing slash. */
  readonly apiUrl: string
  /** Sample data instead of an API (hosted preview builds only). */
  readonly demo: boolean
  readonly createApi: (onSessionLost: () => void) => Api
  /** Runs before the first render; `false` when the page is leaving for another address and must not render. */
  readonly start: () => boolean
  /** Whether this edition has the page at all. A link to a page it does not have is drawn as plain text. */
  readonly hasRoute: (path: string) => boolean
  /** Reads the session (or its stand-in) and draws `Shell`, or whatever comes before it. */
  readonly Console: ComponentType<ConsoleProps>
  /**
   * Sidebar labels this edition words differently: the local edition's `/team` is Members (principals of the engine),
   * where Mirabase Cloud has Team (accounts).
   */
  readonly navLabels?: Partial<Record<RoutePath, MessageKey>>
  /** Purpose lines this edition words differently (the local Members and Connected agents), see `routes.ts`. */
  readonly purposes?: Partial<Record<RoutePath, MessageKey>>
  /**
   * What a page this session may not open says, when the reason is not a team role: the local edition's pages need an
   * administrator key. Unset: "available to team Owners and Admins".
   */
  readonly limited?: { readonly title: MessageKey; readonly body: MessageKey }
  /** Which of the edition's pages this session sees; called by the shell on every render (a hook). */
  readonly usePageFilter: (api: Api, session: Session) => PageFilter
  /** The pages only this edition has (`App.tsx` draws the shared ones). Draws nothing for a route that is a shared page. */
  readonly Page: ComponentType<EditionPageProps>
  /** The first-use checklist and its dialog; an edition without accounts has none. */
  readonly Onboarding: ComponentType<OnboardingProps> | undefined
  /**
   * "Connect an agent" (`modules/connect/ConnectAgent.tsx`): the client, how it signs in (OAuth or a key for this agent
   * alone), and the steps. Drawn on Home, Quickstart, API keys and Connected agents.
   */
  readonly AgentConnect: ComponentType<AgentConnectProps>
  /**
   * Issues a key for one agent with the edition's own recipe (the first-run block's one-click setup prompt). Unset: the
   * API's (`issueAgentKey` in `connect-agent.ts`).
   */
  readonly issueAgentKey?: (request: AgentKeyRequest) => Promise<IssuedForAgent>
  /** The prepaid-token section of the Usage page; an edition without billing has none. Calls `onReady` once read. */
  readonly UsageBilling: ComponentType<{ readonly api: Api; readonly onReady: () => void }> | undefined
  /**
   * Whether the console reads and writes file contents: upload, new folder, new file, edit. The local edition forwards
   * every request with the key `mirabase web` holds, so it can. A Cloud console session cannot: the session gate lets it
   * list, delete and restore files, never write them or read their bytes (`session-gate.ts` in the engine), so the Files
   * page draws those actions disabled with the reason instead of offering requests that would return 403.
   */
  readonly fileWrites: boolean
  /**
   * Whether the console may add content where it may not change what is there: a new file where no file is, a new
   * memory. No replacing, editing or folders, which stay with `fileWrites`. Unset: the same as `fileWrites`. Shared
   * pages read it through `addsContent`.
   */
  readonly fileAdds?: boolean
  /**
   * Whether the console reads file contents: the preview of a file, its versions and the difference between two. The
   * local edition forwards with the key `mirabase web` holds, so it can; a Cloud console session cannot read bytes,
   * versions or differences, so there the Files page offers no preview.
   */
  readonly fileReads: boolean
  /**
   * Whether the console offers a file's bytes for download: by address locally, as a capped read of `view=raw` on
   * Mirabase Cloud. Unset: the same as `fileReads`. Shared pages read it through `downloadsFiles`.
   */
  readonly fileDownload?: boolean
  /**
   * Whether the console restores an older version of a file as the current one. A write of an existing file, so
   * unset is the same as `fileWrites`. Shared pages read it through `restoresFiles`.
   */
  readonly fileRestore?: boolean
  /**
   * Whether the console draws a PDF in a frame and an Office file with its viewer. Unset: yes. An edition whose
   * Content-Security-Policy forbids framed documents sets false: those files are shown as their extracted text, the
   * bytes are not fetched and the viewer is not loaded. Shared pages read it through `embedsFiles`.
   */
  readonly fileEmbeds?: boolean
  /**
   * Whether the console may open what has no path: a conversation and its attachments, a pasted note, a saved web
   * page. Unset: the same as `fileReads`. Shared pages read it through `Capabilities.pathlessReads` and `opensEntry`.
   */
  readonly pathlessReads?: boolean
  /**
   * Home's Get started block for a new account or an empty Space: three steps (add content, ask a question, connect
   * an agent). Unset: Home draws the shared three steps from what the Space holds. An edition with accounts ticks
   * the steps from the account's milestones. `onDone` is called when the third step is done.
   */
  readonly HomeSetup?: ComponentType<HomeSetupProps>
  /** Whether the sidebar offers to sign out. */
  readonly signOut: boolean
  /** A line for the sidebar's account block when there is no account to name: the engine the console is connected to. */
  readonly accountLabel?: string
  /** A quiet line under the account block: the versions of what serves this console. */
  readonly VersionNote?: ComponentType
}

/** Whether the console can add content itself: a new file or a memory (`fileAdds`, which defaults to `fileWrites`). */
export function addsContent(edition: Pick<Edition, "fileWrites" | "fileAdds">): boolean {
  return edition.fileAdds ?? edition.fileWrites
}

/** Whether the console offers a file for download (`fileDownload`, which defaults to `fileReads`). */
export function downloadsFiles(edition: Pick<Edition, "fileReads" | "fileDownload">): boolean {
  return edition.fileDownload ?? edition.fileReads
}

/** Whether the console restores an older version of a file (`fileRestore`, which defaults to `fileWrites`). */
export function restoresFiles(edition: Pick<Edition, "fileWrites" | "fileRestore">): boolean {
  return edition.fileRestore ?? edition.fileWrites
}

/** Whether the console frames a PDF and loads the Office viewer (`fileEmbeds`, which defaults to yes). */
export function embedsFiles(edition: Pick<Edition, "fileEmbeds">): boolean {
  return edition.fileEmbeds !== false
}
