/**
 * The local edition: the console `mirabase web` serves on this machine, for a self-hosted engine (or Mirabase Cloud,
 * with a Cloud key). See `edition/types.ts` and `edition/local-transport.ts`.
 *
 * There is no account here. The serving process holds one API key; the "session" the shared pages expect is that key's
 * own identity (`GET /v2/whoami`). An administrator's key that is not narrowed (the root key of a self-hosted engine)
 * has the rights of an Owner; an agent's key, or one limited to some Spaces or metadata, those of a Member
 * (`localRole`). Every page Mirabase Cloud has that a self-hosted engine can serve is here; the pages of the account
 * system (sign-in, billing, connected apps) are not in this build. Who may use this engine is on Members (`/team`,
 * `pages/Members.tsx`), which reads the engine's principals.
 */
import { lazy, Suspense, useCallback, useEffect, useState } from "react"

import { ApiError, createApi, type Api, type Session } from "../api.ts"
import { sentenceGap, useI18n } from "../i18n.ts"
import type { AgentSourcesInput, AgentSourcesRead, ConnectPanelProps } from "../pages/agents/contract.ts"
import { AuthFrame, BootShell, errorText, Skeleton, StateBlock, usePageTitle } from "../ui.tsx"
import { issueLocalAgentKey, localFetch, localPage, localRequest, localRole, type LocalAgentHost, type LocalStatus } from "./local-transport.ts"
import type { ConsoleProps, Edition, EditionPageProps, PageFilter } from "./types.ts"

// The edition's page and its connect panel are read when first drawn, like the shared pages (`App.tsx`).
const Members = lazy(() => import("../pages/Members.tsx").then((module) => ({ default: module.Members })))
const LazyConnectPanel = lazy(() => import("../pages/agents/LocalConnectPanel.tsx").then((module) => ({ default: module.LocalConnectPanel })))

/** The panel "Connect agent" of the Agents page: read when it is first opened. */
function LocalConnectPanel(props: ConnectPanelProps) {
  return <Suspense fallback={<Skeleton height={160} />}><LazyConnectPanel {...props} /></Suspense>
}

/** The rows of Agents here: principals and keys, and the agents found on this computer. No `/v2/oauth` request is made. */
async function localAgentSources(input: AgentSourcesInput): Promise<AgentSourcesRead> {
  const { readAgentSources } = await import("../pages/agents/sources.ts")
  return readAgentSources(input, {
    signIn: false,
    found: async () => (await localRequest<{ readonly data: readonly LocalAgentHost[] }>(localPage, "/api/agents")).data
      .map(({ host, name, status }) => ({ host, name, status })),
  })
}

/** The pages of this edition: every shared page (`App.tsx`) and the members. Billing needs the account system and is not here. */
const LOCAL_ROUTES: ReadonlySet<string> = new Set(["/", "/files", "/knowledge", "/memory", "/context", "/agents", "/activity", "/reviews", "/spaces", "/team", "/usage"])

/**
 * Pages a key that does not administer the engine cannot use: Agents and Members issue keys and change principals and
 * memberships, and the request log and the queue of Activity are read by administrators only.
 */
const ADMIN_ONLY: ReadonlySet<string> = new Set(["/agents", "/activity", "/team"])

type Problem = "noKey" | "badKey" | "unreachable" | "other"
type Boot =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly problem: Problem; readonly error?: unknown }
  | { readonly state: "ready"; readonly session: Session }

function Console({ api, Shell, onSessionLost }: ConsoleProps) {
  const { t, language } = useI18n()
  const [boot, setBoot] = useState<Boot>({ state: "loading" })

  // `start` depends on the API only: switching the language must not boot the console again. The failure is
  // kept as it was caught and put in words when it is drawn.
  const start = useCallback(async () => {
    setBoot({ state: "loading" })
    try {
      const status = await localRequest<LocalStatus>(localPage, "/api/status")
      if (!status.connected) {
        setBoot({ state: "failed", problem: "noKey" })
        return
      }
      const who = await api.whoami()
      setBoot({
        state: "ready",
        session: {
          account_id: who.tenant_id, tenant_id: who.tenant_id, principal_id: who.principal.id, role: localRole(who),
          providers: [], current_terms_version: "", terms_accepted: true, created_at: "",
        },
      })
    } catch (error) {
      const status = error instanceof ApiError ? error.status : -1
      const problem: Problem = status === 401 || status === 403 ? "badKey" : status === 0 || status === 502 ? "unreachable" : "other"
      setBoot({ state: "failed", problem, error })
    }
  }, [api])

  useEffect(() => { void start() }, [start])
  usePageTitle(boot.state === "ready" ? null : boot.state === "failed" ? t(`local.${boot.problem}.title`) : undefined)
  // The engine refused the key mid-session (revoked, or the engine was replaced): read the state again.
  useEffect(() => onSessionLost(() => { void start() }), [onSessionLost, start])

  if (boot.state === "loading") return <BootShell />
  if (boot.state === "failed") {
    return (
      <AuthFrame>
          <StateBlock
            tone="error" title={t(`local.${boot.problem}.title`)}
            action={<button type="button" className="button button-primary" onClick={() => { void start() }}>{t("common.retry")}</button>}
          >
            {/* Never the server's own English text: one translated sentence (`errorText`). */}
            {t(`local.${boot.problem}.body`, { url: localPage.apiUrl })}{boot.problem === "other" && boot.error !== undefined ? `${sentenceGap(language)}${errorText(boot.error, language)}` : ""}
          </StateBlock>
      </AuthFrame>
    )
  }
  const again = () => { void start() }
  return <Shell session={boot.session} onSignOut={again} onSession={again} onClosed={again} />
}

function usePageFilter(_api: Api, session: Session): PageFilter {
  return (path) => session.role !== "member" || !ADMIN_ONLY.has(path)
}

/**
 * `/team` here is Members: the principals of this engine (`GET /v2/principals`), not the accounts of a Cloud team.
 * Nothing on it asks for `/v2/team`. Agents are managed on the Agents page.
 */
function Page({ api, route, session, navigate }: EditionPageProps) {
  if (route === "/team") return <Members api={api} session={session} navigate={navigate} connectionsPath="/agents" />
  return null
}

/**
 * The versions of what serves this console: the engine's, from its `/health` (`service.version`), and the CLI's, from
 * `/api/status`. A read that fails leaves its half out; nothing is drawn when neither answers.
 */
function LocalVersions() {
  const { t } = useI18n()
  const [engine, setEngine] = useState<string | undefined>(undefined)
  const [cli, setCli] = useState<string | undefined>(undefined)
  useEffect(() => {
    let live = true
    localRequest<LocalStatus>(localPage, "/api/status").then((status) => { if (live) setCli(status.cli_version) }, () => undefined)
    localRequest<{ readonly service?: { readonly version?: unknown } }>(localPage, "/api/mirabase/health").then(
      (health) => { if (live && typeof health.service?.version === "string") setEngine(health.service.version) },
      () => undefined,
    )
    return () => { live = false }
  }, [])
  const parts = [
    ...(engine === undefined || engine === "" ? [] : [t("nav.version.engine", { v: engine })]),
    ...(cli === undefined || cli === "" ? [] : [t("nav.version.cli", { v: cli })]),
  ]
  if (parts.length === 0) return null
  const line = parts.join(" · ")
  return <p className="account-email" title={line}>{line}</p>
}

export const edition: Edition = {
  name: "local",
  apiUrl: localPage.apiUrl,
  demo: false,
  createApi: (onSessionLost) => createApi(localPage.apiUrl, localFetch(localPage), onSessionLost),
  start: () => true,
  hasRoute: (path) => LOCAL_ROUTES.has(path),
  Console,
  usePageFilter,
  navLabels: { "/team": "nav.members" },
  purposes: { "/team": "page.members.purpose" },
  limited: { title: "route.limited.keyTitle", body: "route.limited.keyBody" },
  Page,
  issueAgentKey: issueLocalAgentKey,
  agentSources: localAgentSources,
  ConnectPanel: LocalConnectPanel,
  processingQueue: true,
  UsageBilling: undefined,
  // `mirabase web` forwards with its key: uploads, folders and edits go through it (`local-transport.ts`).
  fileWrites: true,
  // The same forwarding reads a file, its versions and their differences.
  fileReads: true,
  // A file is downloaded by its address, and an older version is written back as the current one.
  fileDownload: true,
  fileRestore: true,
  signOut: false,
  accountLabel: localPage.apiUrl.replace(/^https?:\/\//u, ""),
  VersionNote: LocalVersions,
}
