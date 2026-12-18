import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"

import { edition } from "#edition"
import { createAccessApi, isRefused } from "../access-api.ts"
import { AgentsGraph, AgentsLegend, type AgentLink } from "../agents-graph.tsx"
import {
  addSpaceStep, allowWritesPlan, buildAgents, canAllowWrites, disconnectPlan, keysLimitSpaces, needsWriteKey, newKeyBase,
  readAgents, readOnlyPlan, removeSpaceStep, reviewPlan, runSteps, type Agent, type AgentSpace, type AgentStep,
  type AgentsRead, type StepFailure,
} from "../agents-model.ts"
import type { Api, Capability, IssuedKey, Session, Space } from "../api.ts"
import { lookup, useI18n, type Language, type Translate } from "../i18n.ts"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { capabilityNames, ConfirmButton, CopyButton, ErrorNote, errorText, Skeleton, StateBlock, Time } from "../ui.tsx"
import { Picker } from "../picker.tsx"
import { Disclosure } from "../layers/Disclosure.tsx"
import { KeyForm, ShownKey, TokenReveal } from "./KeyPanels.tsx"

/**
 * Connected agents that use API keys, in both editions: the same diagram as the MCP sign-in connections, read from
 * routes every engine serves (`access-api.ts`, joined in `agents-model.ts`). Selecting an agent shows its Spaces with
 * role and write mode, its keys, the client it last used, and the actions: make read-only, allow writes, require
 * review, add or remove a Space, disconnect. Every action asks for confirmation and reports each request that failed.
 *
 * `manages`: whether the session may list every key of the account. The key list (`GET /v2/api-keys`) needs a tenant
 * admin, so a Mirabase Cloud team Member is refused and the section is not drawn for it.
 * Where principals cannot be read (a Mirabase Cloud console session) each key is one agent and can only be revoked;
 * keys of people (the session's own principal and every team member's) are left out, since they are not agents,
 * except the keys "Copy prompt with key" issued for an agent (`isAgentKeyName` in `agents-model.ts`).
 *
 * The section frame, heading and line are drawn at once; the diagram's place is held by a placeholder until the read
 * settles, so nothing below moves.
 */
export function AgentKeys({ api, session, account, accountTitle, manages, aside, legend = true, keyMode: keyModeHint = false }: {
  readonly api: Api
  readonly session: Pick<Session, "principal_id">
  /** The name under the "Account" label of the diagram. */
  readonly account: string
  /** The full account (an email), in the account box's tooltip. */
  readonly accountTitle?: string | undefined
  readonly manages: boolean
  /** Drawn beside the diagram: what the local edition knows about the agents configured on this computer. */
  readonly aside?: ReactNode
  /** Draw the legend above the diagram. A page that draws one legend for several diagrams passes `false`. */
  readonly legend?: boolean
  /**
   * The section lists keys, not principals, before the read says so: Mirabase Cloud's console session never reads
   * principals, so its line and "Manage in API keys" are drawn from the first frame and do not change.
   */
  readonly keyMode?: boolean
}) {
  const { t, language } = useI18n()
  const access = useMemo(() => createAccessApi(api), [api])
  const [read, setRead] = useState<AgentsRead | undefined>(undefined)
  const [grantable, setGrantable] = useState<readonly Capability[]>([])
  const [unavailable, setUnavailable] = useState(false)
  const [error, setError] = useState<unknown>(undefined)
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const [failures, setFailures] = useState<readonly StepFailure[]>([])
  const [adding, setAdding] = useState("")
  /** The agent a new key is being issued for; `writes` when the key is the one that makes "allow writes" take effect. */
  const [keyFor, setKeyFor] = useState<{ readonly id: string; readonly writes: boolean } | undefined>(undefined)
  const [issued, setIssued] = useState<IssuedKey | undefined>(undefined)
  /** A key of the selected agent shown again, to connect the same agent on another machine without a new key. */
  const [shown, setShown] = useState<IssuedKey | undefined>(undefined)
  const show = async (keyId: string) => {
    setError(undefined)
    try {
      setShown(await api.revealKey(keyId))
    } catch (caught) {
      setError(caught)
    }
  }

  const load = useCallback(async () => {
    try {
      const spaces: Space[] = []
      let cursor: string | undefined
      do {
        const page = await api.listSpaces(cursor)
        spaces.push(...page.data)
        cursor = page.next_cursor
      } while (cursor !== undefined && spaces.length < 1000)
      const read = await readAgents(access, spaces, { isRefused, ...(manages ? {} : { issuedBy: session.principal_id }) })
      // Without principals every key looks like an agent: leave out the keys of people, read from the team list.
      setRead(read.principals === undefined ? { ...read, people: await peopleOf(api, session.principal_id) } : read)
      setUnavailable(false)
      setError(undefined)
    } catch (caught) {
      // The key list is refused to a team Member and to a narrowed key: there is nothing to list for them here.
      if (isRefused(caught)) setUnavailable(true)
      else setError(caught)
    }
  }, [access, api, manages, session.principal_id])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    api.whoami().then((who) => { setGrantable(who.effective_capabilities) }, () => { setGrantable([]) })
  }, [api])

  const agents = useMemo(() => (read === undefined ? [] : buildAgents(read)), [read])
  const links = useMemo((): readonly AgentLink[] => agents.map((agent) => ({
    id: agent.id, name: agent.name, spaces: agent.spaces === "all" ? "all" : agent.spaces.filter((space) => space.issue === undefined).map((space) => space.id),
    // Where Space members were read, an "all" key reaches the Spaces its principal is a member of, not every Space.
    ...(agent.spaces === "all" && read !== undefined && read.members.size > 0
      ? { reach: [...read.members].filter(([, members]) => members.some((member) => member.principal_id === agent.principal_id)).map(([id]) => id) }
      : {}),
    writes: agent.writes, review: agent.review, status: agent.status,
    // The client by its name ("MCP client"), not its slug, in the diagram's tooltip too.
    ...(agent.client === undefined ? {} : { client: clientLabel(agent.client.label, language) }),
    ...(agent.last_used_at === undefined ? {} : { last_used: agent.last_used_at }),
  })), [agents, read, language])
  const chosen = agents.find((agent) => agent.id === selected)

  /** Runs the steps and reloads. `true` when every step went through. */
  const run = async (steps: readonly AgentStep[], options: { readonly stopOnFailure?: boolean } = {}): Promise<boolean> => {
    setBusy(true)
    setError(undefined)
    setFailures([])
    try {
      const failed = await runSteps(access, steps, options)
      setFailures(failed)
      await load()
      return failed.length === 0
    } catch (caught) {
      setError(caught)
      return false
    } finally {
      setBusy(false)
    }
  }
  const apply = async (steps: readonly AgentStep[], options: { readonly stopOnFailure?: boolean } = {}): Promise<void> => {
    await run(steps, options)
  }
  /** Allow writes; when no live key of the agent can write, the engine keeps those keys read-only, so a new key follows. */
  const allowWrites = async (agent: Agent) => {
    const keysRead = agent.keys.filter((key) => key.revoked_at === undefined).every((key) => !key.capabilities.includes("knowledge:write"))
    if (await run(allowWritesPlan(agent, grantable)) && keysRead) {
      setIssued(undefined)
      setKeyFor({ id: agent.id, writes: true })
    }
  }

  if (unavailable) return null
  const keyMode = read === undefined ? keyModeHint : read.principals === undefined
  const sectionTitle = t("agentKeys.title")
  /** The key the "View requests" link filters by: the newest live key, else the newest one. */
  const requestKey = (agent: Agent) => agent.keys.find((key) => key.revoked_at === undefined) ?? agent.keys[0]

  return (
    <section className="panel ag-section" aria-labelledby="agent-keys-title" aria-busy={read === undefined && error === undefined}>
      <h2 id="agent-keys-title" className="section-title">{sectionTitle}</h2>
      <p className="small muted">
        {t(keyMode ? "agentKeys.subtitleKeys" : "agentKeys.subtitle")}
        {keyMode && <>{" "}<NextLink href="/keys">{t("agentKeys.manageInKeys")}</NextLink></>}
      </p>
      {legend && <AgentsLegend hint={false} />}
      {read === undefined && error !== undefined && <ErrorNote error={error} />}
      {read === undefined && error === undefined && <Skeleton height={160} />}
      {read !== undefined && (
        <div className={aside === undefined ? undefined : "ak-split"}>
          <div>
            <AgentsGraph
              agents={links} label={sectionTitle} account={account}
              // Where members are read per Space, only the Spaces that were read: the others' agents are not known.
              spaces={read.spaces.filter((space) => read.members.size === 0 || read.members.has(space.id)).map((space) => ({ id: space.id, name: space.name }))}
              accountTitle={accountTitle} selected={chosen?.id}
              onSelect={(id) => { setSelected(id); setFailures([]); setKeyFor(undefined); setIssued(undefined); setShown(undefined) }}
            />
            {agents.length === 0 && (
              <StateBlock
                title={t("agentKeys.empty.title")}
                action={<NextLink href="/keys">{t(keyMode ? "agentKeys.viewKeys" : "agentKeys.createKey")}</NextLink>}
              >
                {t(keyMode ? "agentKeys.empty.bodyKeys" : "agentKeys.empty.body")}
              </StateBlock>
            )}
            {legend && agents.length > 0 && chosen === undefined && <p className="small muted ag-hint">{t("connections.select")}</p>}
          </div>
          {aside}
        </div>
      )}
      {read !== undefined && error !== undefined && <ErrorNote error={error} />}
      {read !== undefined && read.spacesSkipped > 0 && <p className="small muted">{t("agentKeys.spacesSkipped", { count: read.spacesSkipped })}</p>}
      {read !== undefined && read.problems.length > 0 && (
        <div className="ak-problems">
          {read.problems.map((problem) => (
            <p className="small muted" key={problem.part}>
              {problem.part === "members"
                ? (problem.spaces.length === 1
                  ? t("agentKeys.problem.membersOne", { names: problem.spaces.join(", ") })
                  : t("agentKeys.problem.members", { count: problem.spaces.length, names: problem.spaces.join(", ") }))
                : t(problem.part === "principals" ? "agentKeys.problem.principals" : "agentKeys.problem.clients")}
            </p>
          ))}
          <button type="button" className="button button-quiet button-small" onClick={() => { void load() }}>{t("common.retry")}</button>
        </div>
      )}
      {failures.length > 0 && (
        <div className="note note-warning" role="alert">
          <p>{t("agentKeys.partial")}</p>
          <ul className="ak-failures">
            {failures.map((failure, index) => <li key={index}>{stepText(failure.step, t, read?.spaces ?? [], chosen)}: {errorText(failure.error, language)}</li>)}
          </ul>
        </div>
      )}
      {chosen !== undefined && read !== undefined && (
        <div className="ag-detail" aria-live="polite">
          <header>
            <h3>
              {chosen.name}
              {chosen.status !== "active" && <span className="badge badge-revoked">{t("agentKeys.disconnected")}</span>}
            </h3>
            <button type="button" className="button button-quiet button-small" onClick={() => { setSelected(undefined) }}>{t("common.close")}</button>
          </header>
          <dl>
            <dt>{t("agentKeys.client")}</dt>
            <dd>{chosen.client === undefined ? t("agentKeys.notUsed") : `${clientLabel(chosen.client.label, language)}${chosen.client.version === undefined ? "" : ` ${chosen.client.version}`}`}</dd>
            <dt>{t("connections.access")}</dt>
            <dd>{accessText(chosen, t)}</dd>
            {chosen.manageable && (
              <>
                <dt>{t("connections.permissions")}</dt>
                <dd title={chosen.capabilities.join(", ")}>{chosen.capabilities.length === 0 ? "–" : capabilityNames(chosen.capabilities, language, t)}</dd>
              </>
            )}
            <dt>{t("connections.spaces")}</dt>
            <dd>
              {chosen.spaces === "all" ? t("connections.allSpacesNew") : chosen.spaces.length === 0 ? t("agentKeys.noSpaces") : (
                <ul className="ak-spaces">
                  {chosen.spaces.map((space) => (
                    <li key={space.id} data-issue={space.issue}>
                      <span>
                        <strong>{space.name ?? t("common.unknown")}</strong>
                        {space.role !== undefined && <span className="muted"> · {t(`agentKeys.role.${space.role}`)}</span>}
                        {space.role === "editor" && <span className="muted"> · {t(`agentKeys.mode.${space.write_mode ?? "direct"}`)}</span>}
                        {space.issue !== undefined && <span className="badge badge-revoked">{t(`agentKeys.issue.${space.issue}`)}</span>}
                      </span>
                      {chosen.manageable && chosen.status === "active" && (space.role === "editor" || space.role === "viewer") && (
                        <ConfirmButton
                          label={t("agentKeys.removeSpace")} confirmLabel={t("agentKeys.removeSpaceConfirm")} danger disabled={busy}
                          onConfirm={() => apply([removeSpaceStep(chosen, space.id)])}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
            <dt>{t("agentKeys.keys")}</dt>
            <dd>
              <ul className="ak-keys">
                {chosen.keys.map((key) => (
                  <li key={key.id}>
                    {key.name}
                    {key.revoked_at !== undefined && <span className="badge badge-revoked">{t("connections.revoked")}</span>}
                    <span className="muted small">
                      {" · "}{key.allowed_space_ids === undefined ? t("agentKeys.keyAllSpaces") : t("agentKeys.keySpaces", { count: key.allowed_space_ids.length })}
                      {key.metadata_scope === undefined ? "" : ` · ${t("agentKeys.keyScoped", { tags: scopeTags(key.metadata_scope) })}`}
                    </span>
                    {key.revealable === true && (
                      <>
                        {" "}
                        <button
                          type="button" className="button button-quiet button-small" disabled={busy || issued !== undefined}
                          onClick={() => { void show(key.id) }}
                        >
                          {t("keys.show")}
                        </button>
                      </>
                    )}
                  </li>
                ))}
                {chosen.keys.length === 0 && <li className="muted">{t("agentKeys.noKeys")}</li>}
              </ul>
            </dd>
            <dt>{t("connections.lastUsed")}</dt>
            <dd>{chosen.last_used_at === undefined ? t("agentKeys.notUsed") : <Time value={chosen.last_used_at} />}</dd>
          </dl>
          {chosen.manageable && chosen.principal_id !== "" && (
            <Disclosure label={t("common.technical")} className="ag-tech">
              <dl>
                <dt>{t("agentKeys.agentId")}</dt>
                <dd><code>{chosen.principal_id}</code> <CopyButton value={chosen.principal_id} label={t("agentKeys.copyAgentId")} /></dd>
              </dl>
            </Disclosure>
          )}
          {requestKey(chosen) !== undefined && (
            <p className="small"><NextLink href={`/logs?key=${encodeURIComponent(requestKey(chosen)?.id ?? "")}&range=7d`}>{t("connections.viewRequests")}</NextLink></p>
          )}
          {chosen.status === "active" && chosen.manageable && (
            <AddSpace
              agent={chosen} spaces={read.spaces} scanned={read.members} value={adding} busy={busy} onChange={setAdding}
              onAdd={async (spaceId) => { await run([addSpaceStep(chosen, spaceId)]); setAdding("") }}
            />
          )}
          {needsWriteKey(chosen) && keyFor?.id !== chosen.id && issued === undefined && (
            <p className="small">
              {t("agentKeys.needsWriteKey")}{" "}
              <button type="button" className="button button-small" onClick={() => { setKeyFor({ id: chosen.id, writes: true }) }}>{t("agentKeys.issueKey")}</button>
            </p>
          )}
          {!needsWriteKey(chosen) && chosen.status === "active" && chosen.manageable && chosen.spaces !== "all" && chosen.spaces.some((space) => space.issue === "no_key") && keyFor?.id !== chosen.id && issued === undefined && (
            <p className="small">
              {t("agentKeys.needsKey")}{" "}
              <button type="button" className="button button-small" onClick={() => { setKeyFor({ id: chosen.id, writes: false }) }}>{t("agentKeys.issueKey")}</button>
            </p>
          )}
          {keyFor?.id === chosen.id && issued === undefined && (
            <KeyForm
              api={api} principalId={chosen.principal_id} spaces={read.spaces} base={newKeyBase(chosen, keyFor.writes)}
              {...(keyFor.writes ? { heading: { title: t("agentKeys.writeKeyTitle", { name: chosen.name }), hint: t("agentKeys.writeKeyHint") } } : {})}
              onCreated={(key) => { setIssued(key); setKeyFor(undefined); void load() }} onCancel={() => { setKeyFor(undefined) }}
            />
          )}
          {shown !== undefined && <ShownKey shown={shown} onHide={() => { setShown(undefined) }} />}
          {issued !== undefined && (
            <TokenReveal issued={issued} awaitingApproval={false}>
              <div className="row"><button type="button" className="button button-primary" onClick={() => { setIssued(undefined) }}>{t("common.done")}</button></div>
            </TokenReveal>
          )}
          {chosen.status === "active" && (
            <div className="actions-row">
              {chosen.manageable && (chosen.writes
                ? <ConfirmButton label={t("connections.makeReadOnly")} confirmLabel={t("agentKeys.readOnlyConfirm")} disabled={busy} onConfirm={() => apply(readOnlyPlan(chosen), { stopOnFailure: true })} />
                : canAllowWrites(chosen, grantable) && chosen.spaces !== "all" && chosen.spaces.some((space) => space.role === "viewer" || space.role === "editor")
                  && <ConfirmButton label={t("connections.allowWritesOne")} confirmLabel={t("agentKeys.allowWritesConfirm")} disabled={busy} onConfirm={() => allowWrites(chosen)} />)}
              {chosen.manageable && chosen.writes && chosen.spaces !== "all" && (chosen.review
                ? <ConfirmButton label={t("agentKeys.stopReview")} confirmLabel={t("agentKeys.stopReviewConfirm")} disabled={busy} onConfirm={() => apply(reviewPlan(chosen, false))} />
                // "Writes need review" only where the edition has Reviews to decide the proposals (`edition/hosted.tsx`).
                : edition.hasRoute("/reviews") && <ConfirmButton label={t("agentKeys.requireReview")} confirmLabel={t("agentKeys.requireReviewConfirm")} disabled={busy} onConfirm={() => apply(reviewPlan(chosen, true))} />)}
              <ConfirmButton
                label={t("agentKeys.disconnect")} confirmLabel={t("agentKeys.disconnectConfirm")} danger disabled={busy}
                consequence={t("connections.revokeConsequence")} onConfirm={() => apply(disconnectPlan(chosen))}
              />
            </div>
          )}
          {/* One short line; what each action does is behind "?" (agentkeys-hint-length). */}
          {chosen.status === "active" && (chosen.manageable
            ? (
              <div className="row">
                <p className="small muted">{t("agentKeys.actionsLine")}</p>
                <Disclosure help label={t("agentKeys.actionsHelp")} className="help-pop"><p>{t("agentKeys.actionsHint")}</p></Disclosure>
              </div>
            )
            : <p className="small muted">{t("agentKeys.actionsHintKeys")}</p>)}
        </div>
      )}
    </section>
  )
}

/** A client slug from the request logs ("mcp", "sdk-typescript") by its name; a client's own name stays as it is. */
function clientLabel(client: string, language: Language): string {
  return lookup(language, `agentKeys.clientName.${client}`, client)
}

/** A key's metadata scope as "customer: acme, beta · team: ops". */
function scopeTags(scope: Readonly<Record<string, string | readonly string[]>>): string {
  return Object.entries(scope).map(([key, value]) => `${key}: ${typeof value === "string" ? value : value.join(", ")}`).join(" · ")
}

function accessText(agent: Agent, t: Translate): string {
  if (agent.status !== "active") return t("agentKeys.disconnected")
  if (!agent.writes) return t("connections.readOnlyShort")
  return agent.review ? t("agentKeys.reviewLong") : t("connections.readWrite")
}

/** One failed request in words: which change, on which Space or key. */
function stepText(step: AgentStep, t: Translate, spaces: readonly Space[], agent: Agent | undefined): string {
  const spaceName = (id: string) => spaces.find((space) => space.id === id)?.name ?? t("common.unknown")
  if (step.kind === "capabilities") return t("agentKeys.step.capabilities")
  if (step.kind === "member") return t("agentKeys.step.member", { space: spaceName(step.space_id) })
  if (step.kind === "remove_member") return t("agentKeys.step.removeMember", { space: spaceName(step.space_id) })
  return t("agentKeys.step.revokeKey", { key: agent?.keys.find((key) => key.id === step.key_id)?.name ?? t("common.unknown") })
}

/**
 * The principals of people: the session's own and every team member's. Read where principals cannot be (Mirabase
 * Cloud), so that their keys are not listed as agents. A refused or failed team list leaves the session's own.
 */
async function peopleOf(api: Api, self: string): Promise<ReadonlySet<string>> {
  const people = new Set([self])
  try {
    let cursor: string | undefined
    do {
      const page = await api.listMembers(cursor)
      for (const member of page.data) people.add(member.principal_id)
      cursor = page.next_cursor
    } while (cursor !== undefined && people.size < 1000)
  } catch {
    // The team list is optional here: without it, only the session's own keys are left out.
  }
  return people
}

function AddSpace({ agent, spaces, scanned, value, busy, onChange, onAdd }: {
  readonly agent: Agent
  readonly spaces: readonly Space[]
  /** Spaces whose members were read. A Space beyond them is not offered: the agent may already be a member there. */
  readonly scanned: ReadonlyMap<string, unknown>
  readonly value: string
  readonly busy: boolean
  readonly onChange: (value: string) => void
  readonly onAdd: (spaceId: string) => Promise<void>
}) {
  const { t } = useI18n()
  const member = new Set((agent.spaces === "all" ? [] : agent.spaces).filter((space: AgentSpace) => space.role !== undefined).map((space) => space.id))
  const offered = spaces.filter((space) => !member.has(space.id) && scanned.has(space.id))
  if (agent.spaces === "all" || offered.length === 0) return null
  const chosen = offered.some((space) => space.id === value) ? value : ""
  return (
    <div className="ak-add">
      <div className="field field-short">
        <span>{t("agentKeys.addSpace")}</span>
        <Picker
          className="ak-add-space" label={t("agentKeys.addSpace")} disabled={busy}
          options={[{ value: "", label: t("agentKeys.chooseSpace") }, ...offered.map((space) => ({ value: space.id, label: space.name }))]}
          value={chosen} onChange={onChange}
        />
      </div>
      {chosen !== "" && (
        <ConfirmButton label={t("agentKeys.addSpaceAction")} confirmLabel={t("agentKeys.addSpaceConfirm")} disabled={busy} onConfirm={() => onAdd(chosen)} />
      )}
      {chosen !== "" && keysLimitSpaces(agent) && <p className="small muted">{t("agentKeys.addSpaceNeedsKey")}</p>}
    </div>
  )
}
