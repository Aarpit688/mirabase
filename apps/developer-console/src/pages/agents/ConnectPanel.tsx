/**
 * "Connect agent": the prompt to hand to an agent, the clients, the access, and the steps of the chosen one, ending in
 * the line that waits for the first request. Shared by both editions; each says what it offers (`ConnectPanelOptions`).
 *
 * With sign-in nothing is created here: the prompt and the steps carry the address alone, and the person chooses the
 * Spaces and the access on the sign-in page. With a key the panel makes one for this agent, with the Space and the
 * access chosen here, shows it once with the client's setup, and starts over for the next agent.
 */
import { useCallback, useEffect, useId, useState, type ReactNode } from "react"

import { edition } from "#edition"
import { agentPrompt } from "../../agent-prompt.ts"
import { isAwaitingApproval, type Capability, type Space } from "../../api.ts"
import {
  agentAddress, AgentKeysUnavailable, issueAgentKey, keyNames, methodsFor, ROLE_CAPABILITIES, suggestKeyName, type AgentRole, type ConnectMethod,
} from "../../connect-agent.ts"
import { AGENT_CLIENT_IDS, connectClient, connectGuide, localText, mcpAddress, type ConnectClient, type ConnectMode, type LocalText } from "../../connect-clients.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import { browserStorage, MCP_TOOL_TOKENS_K, mcpToolChoices, mcpUrl, readMcpToolChoice, rememberMcpToolChoice, type McpToolChoice } from "../../mcp-toolsets.ts"
import { keyStamp, QUICKSTART_CAPABILITIES, QUICKSTART_KEY_DAYS } from "../../onboarding.ts"
import { notify } from "../../shell/notices.tsx"
import { agentSetup } from "../../snippets.ts"
import { loadSpaces, useSpaces } from "../../space-store.ts"
import { formatDate } from "../../time.ts"
import { Skeleton } from "../../ui.tsx"
import { copyText } from "../../x/copy.ts"
import { reasonOfError } from "../../x/errors.ts"
import { Inspector } from "../../x/Inspector.tsx"
import { useAddress } from "../../x/open.ts"
import { RadioGroup } from "../../x/RadioGroup.tsx"
import { connectPatch, type ConnectStart } from "./address.ts"
import { accessText, CopiedContext, CreatedMeta, KeyWarning, NamedCode, OpenDocs, Secret, Step, useKeyShownOnce, WaitForKey, WaitForSignIn } from "./connect-parts.tsx"
import { CONNECT_STRINGS } from "./connect.strings.ts"
import type { ConnectPanelOptions, ConnectPanelProps } from "./contract.ts"
import { FirstCall } from "./FirstCall.tsx"
import { ACCESS_CAPABILITIES } from "./key-form.ts"

/** The clients that can set themselves up from one text. */
const PROMPT_CLIENTS: ReadonlySet<string> = new Set(["claude-code", "codex", "cursor", "vscode", "windsurf", "other"])
const TILES: readonly Exclude<ConnectStart, "1">[] = [...AGENT_CLIENT_IDS.filter((id) => id !== "api") as Exclude<ConnectStart, "1" | "code">[], "code"]
const WRITING_ROLES = ["editor", "editor_review", "editor_confirm"] as const
type WritingRole = (typeof WRITING_ROLES)[number]

/** The key while the panel shows it. `start` is what it was made for: another client in the address is another panel. */
type Made = {
  readonly start: ConnectStart; readonly name: string; readonly token: string | undefined; readonly keyId: string
  readonly capabilities: readonly Capability[]; readonly spaceId: string; readonly expiresAt?: string | undefined
  /** It acts as the signed-in person, not as an agent of its own. */
  readonly personal: boolean
  /** An Owner or Admin can show it again. Only `createKey` says so; without a word it is shown once. */
  readonly revealable: boolean
}

/** A step that spells out the entry of the code box is left out where the box is drawn. */
const SPELLS_ENTRY = '{"mcpServers"'

/** The file a client keeps its servers in, as its own steps name it. */
function configFile(client: ConnectClient, url: string): string | undefined {
  const texts: readonly LocalText[] = [...client.keySteps?.(url) ?? [], ...client.requirements]
  for (const text of texts) {
    const file = /~\/[\w./-]+\.json/u.exec(text.en)?.[0]
    if (file !== undefined) return file
  }
  return undefined
}

export function ConnectPanel(props: ConnectPanelProps & ConnectPanelOptions) {
  const { api, session, features, start, signIn, allowKey, issue, onClose, onIssued, onOpenAgent } = props
  const s = useStrings(CONNECT_STRINGS)
  const { t, language } = useI18n()
  const { set } = useAddress()
  const { spaces, error: spacesError, more } = useSpaces(api)
  const id = useId()
  const apiUrl = api.baseUrl
  const mode: ConnectMode = signIn ? "cloud" : "self-hosted"
  const [method, setMethod] = useState<{ readonly start: ConnectStart; readonly method: ConnectMethod } | undefined>(undefined)
  const [pickedSpace, setPickedSpace] = useState<string | undefined>(undefined)
  const [level, setLevel] = useState<"read" | "write" | undefined>(undefined)
  const [writes, setWrites] = useState<WritingRole>("editor")
  const [noReview, setNoReview] = useState(false)
  const [taken, setTaken] = useState<readonly string[]>([])
  const [made, setMade] = useState<Made | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<{ readonly start: ConnectStart; readonly text: string } | undefined>(undefined)

  const client = start === "1" || start === "code" ? undefined : connectClient(start)
  const methods = client === undefined ? undefined : methodsFor(client, { mode, signIn, allowKey })
  const asked = method?.start === start ? method.method : undefined
  const chosen: ConnectMethod | undefined = methods === undefined ? (start === "code" || !signIn ? (allowKey ? "key" : undefined) : undefined)
    : asked !== undefined && methods[asked] ? asked : methods.preferred
  const withKey = chosen === "key"
  const shown = made?.start === start ? made : undefined
  const awaiting = isAwaitingApproval(session)
  const kept = useKeyShownOnce({ token: shown?.token, again: shown?.revealable, making: busy })

  // The names in use, so the new key gets a free one: read when a key is first in question, by a person who may.
  useEffect(() => {
    if (!withKey || !allowKey) return
    let live = true
    void keyNames(api).then((names) => { if (live) setTaken((now) => [...names, ...now]) })
    return () => { live = false }
  }, [api, withKey, allowKey])

  const space = spaces?.find((item) => item.id === (pickedSpace ?? props.spaceId)) ?? spaces?.find((item) => item.is_default) ?? spaces?.[0]
  // My own code writes one file first; an agent only reads until the person says otherwise.
  const access = level ?? (start === "code" ? "write" : "read")
  const reviews = edition.hasRoute("/reviews") && !noReview
  const role: AgentRole = access === "read" ? "viewer" : writes === "editor_review" && !reviews ? "editor" : writes
  const name = start === "code" ? s("code.keyName", { time: keyStamp(new Date()) }) : suggestKeyName(client?.id, new Date(), taken)

  /** Makes the key, then puts on the clipboard what the button said. */
  const create = async (copy: (key: Made) => string | undefined) => {
    if (busy || space === undefined) return
    setBusy(true)
    setFailed(undefined)
    const now = new Date()
    const until = new Date(now.getTime() + QUICKSTART_KEY_DAYS * 86_400_000).toISOString()
    try {
      let key: Made
      if (start === "code") {
        const capabilities = access === "read" ? ACCESS_CAPABILITIES.read : QUICKSTART_CAPABILITIES
        const issued = await api.createKey({ actor_id: session.principal_id, name, grant_capabilities: capabilities, allowed_space_ids: [space.id], expires_at: until })
        key = { start, name: issued.name, token: issued.token, keyId: issued.id, capabilities, spaceId: space.id, expiresAt: issued.expires_at ?? until, personal: true, revealable: issued.revealable === true }
      } else {
        const request = { name, space_ids: [space.id], role }
        const issued = await (issue?.(request) ?? issueAgentKey(api, { principalId: session.principal_id, request, expiresInDays: QUICKSTART_KEY_DAYS, now }))
        // Only a key of the person carries the 90 days; an agent's own key is made without a date.
        key = { start, name: issued.name, token: issued.token, keyId: issued.keyId, capabilities: ROLE_CAPABILITIES[role], spaceId: space.id, personal: issued.personal, revealable: false, ...(issue === undefined && issued.personal ? { expiresAt: until } : {}) }
        setTaken((all) => [...all, issued.name])
      }
      setMade(key)
      onIssued()
      const text = copy(key)
      if (text !== undefined && await copyText(text, "text", { notify, language })) kept.release(key.token)
    } catch (caught) {
      if (caught instanceof AgentKeysUnavailable) {
        setNoReview(true)
        setWrites("editor")
      }
      setFailed({ start, text: caught instanceof AgentKeysUnavailable ? t("connectAgent.reviewUnavailable") : reasonOfError(caught, t, language) })
    } finally {
      setBusy(false)
    }
  }
  const promptWith = (key: Made): string | undefined => (key.token === undefined ? undefined : agentPrompt("key", { apiUrl, language, token: key.token }))
  const [tools, setTools] = useTools(session.principal_id, features)
  const keyUrl = (item: ConnectClient): string => (item.id === "claude" ? agentAddress(apiUrl, item, "key") : mcpUrl(apiUrl, tools))

  const panel = (children: ReactNode) => <section className="x-con-panel" aria-label={s("title")} data-start={start} data-method={chosen}>{children}</section>
  const again = () => { kept.release(shown?.token); setMade(undefined); setLevel(undefined); setMethod(undefined); set(connectPatch("1"), { replace: true }) }

  if (shown !== undefined) {
    // A request made with the key was seen: it is in use.
    const openAgent: typeof onOpenAgent = (what) => { kept.release(shown.token); onOpenAgent(what) }
    const setup = client === undefined || shown.token === undefined ? undefined : agentSetup(client.id, { url: keyUrl(client), token: shown.token, name: shown.name })
    const prompt = client === undefined || PROMPT_CLIENTS.has(client.id) ? promptWith(shown) : undefined
    return (
      <CopiedContext value={kept.copied}>
        <Inspector
          icon="agent" title={s("title")}
          meta={<CreatedMeta access={accessText(s, shown.capabilities, [shown.spaceId], spaces)} expires={shown.expiresAt === undefined ? undefined : s("expires", { date: formatDate(shown.expiresAt, language) })} />}
          foot={(
            <div className="x-con-foot">
              <button type="button" className="x-button" onClick={() => { kept.release(shown.token); onClose() }}>{t("common.done")}</button>
              <button type="button" className="x-button" onClick={again}>{s("another")}</button>
            </div>
          )}
        >
          {panel(
            <>
              <KeyWarning />
              <Secret token={shown.token} again={shown.revealable} />
              <p className="x-con-text">{s("keyName", { name: shown.name })}{shown.personal && start !== "code" && ` ${t("connectAgent.personal")}`}</p>
              {awaiting && <p className="x-con-note">{t("approval.pending")}</p>}
              {shown.token !== undefined && start === "code" && (
                <FirstCall
                  api={api} apiUrl={apiUrl} spaceId={shown.spaceId} keyId={shown.keyId} token={shown.token} onOpenAgent={openAgent}
                  canWrite={shown.capabilities.includes("knowledge:write")}
                />
              )}
              {shown.token !== undefined && start !== "code" && (
                <>
                  {client !== undefined && (
                    <Step n={1} title={setup?.kind === "command" ? s("step.run") : s("step.setup", { name: localText(client.name, language) })}>
                      <Steps steps={client.keySteps?.(keyUrl(client)) ?? []} />
                      {setup === undefined
                        ? <NamedCode label={s("address")} code={keyUrl(client)} />
                        : <Setup client={client} url={keyUrl(client)} setup={setup} />}
                      {client.id !== "claude" && <Tools value={tools} choices={mcpToolChoices(features)} onChange={setTools} />}
                      <Requirements client={client} />
                    </Step>
                  )}
                  {prompt !== undefined && (
                    <PromptBox lead={s(client === undefined ? "prompt.lead" : "prompt.withKey")}>
                      <button type="button" className="x-button" onClick={() => { void copyText(prompt, "text", { notify, language }).then((done) => { if (done) kept.copied(prompt) }) }}>{s("prompt.copy")}</button>
                    </PromptBox>
                  )}
                  <Step n={client === undefined ? 1 : 2} title={s("step.first")}><WaitForKey api={api} keyId={shown.keyId} onOpenAgent={openAgent} /></Step>
                </>
              )}
            </>,
          )}
        </Inspector>
      </CopiedContext>
    )
  }

  const failure = failed?.start === start && <p className="x-con-error" role="alert">{failed.text}</p>
  const accessStep = (
    <Step n={1} title={s("step.access")}>
      {spaces === undefined
        ? spacesError === undefined
          ? <div aria-busy="true"><Skeleton height={34} /></div>
          : (
            <p className="x-con-error" role="alert">
              {s("spaces.failed", { why: reasonOfError(spacesError, t, language) })}{" "}
              <button type="button" className="x-link" onClick={() => { loadSpaces(api, { force: true }).catch(() => undefined) }}>{t("common.retry")}</button>
            </p>
          )
        : space === undefined
          ? <p className="x-con-text">{t("connectAgent.noSpace")}</p>
          : (
            <>
              <div className="x-con-row">
                <label htmlFor={`${id}-space`}>{s("space")}</label>
                <SpaceSelect id={`${id}-space`} spaces={spaces} value={space.id} disabled={busy} onChange={setPickedSpace} />
              </div>
              <div className="x-con-row">
                <span id={`${id}-may`}>{s("may")}</span>
                <RadioGroup<"read" | "write"> labelledBy={`${id}-may`} value={access} disabled={busy} onChange={setLevel} options={[{ id: "read", label: s("read") }, { id: "write", label: s("write") }]} />
              </div>
              {access === "write" && start !== "code" && (
                <div className="x-con-row">
                  <label htmlFor={`${id}-writes`}>{s("writes")}</label>
                  <select id={`${id}-writes`} className="x-con-select" value={role} disabled={busy} onChange={(event) => { setWrites(event.target.value as WritingRole) }}>
                    {WRITING_ROLES.filter((item) => item !== "editor_review" || reviews).map((item) => <option key={item} value={item}>{s(`writes.${item}`)}</option>)}
                  </select>
                </div>
              )}
              {start !== "code" && <p className="x-con-hint">{t(`local.agent.${role}.hint`)}</p>}
              {more === true && <p className="x-con-hint">{s("spaces.more", { n: spaces.length })}</p>}
            </>
          )}
    </Step>
  )
  const createButton = (label: string, copy: (key: Made) => string | undefined) => (
    <button type="button" className="x-button" aria-disabled={busy || space === undefined ? true : undefined} onClick={() => { void create(copy) }}>{busy ? s("creating") : label}</button>
  )
  const copyOfClient = (item: ConnectClient) => (key: Made): string | undefined =>
    (key.token === undefined ? undefined : agentSetup(item.id, { url: keyUrl(item), token: key.token, name: key.name })?.code ?? key.token)
  const copyInstall = () => {
    // The text asks how to sign in unless that is settled: a client was chosen, or no key can be made.
    const settled = !withKey && (!allowKey || client !== undefined)
    const prompt = agentPrompt("install", { apiUrl, language, ...(client === undefined ? {} : { client: client.id }), ...(settled ? { method: "oauth" as const } : {}) })
    void copyText(prompt, "text", { notify, language })
  }
  const setMethodTo = (next: ConnectMethod) => { setMethod({ start, method: next }); setFailed(undefined) }

  return (
    <Inspector icon="agent" title={s("title")} foot={<div className="x-con-foot"><OpenDocs path={start === "code" ? "/quickstart" : "/agents"} /></div>}>
      {panel(
        <>
          {!signIn && !allowKey
            ? <p className="x-con-note">{s("agentsDenied")}</p>
            : start === "code"
              ? allowKey ? <PromptBox lead={s("prompt.code")} /> : <p className="x-con-note">{s("keysDenied")}</p>
              : client !== undefined && !PROMPT_CLIENTS.has(client.id)
                // Without a way to connect there are no steps either: the reason below is all there is to say.
                ? chosen !== undefined && <PromptBox lead={s("prompt.cannot", { name: localText(client.name, language) })} />
                : signIn
                  ? <PromptBox lead={s("prompt.lead")}><button type="button" className="x-button" onClick={copyInstall}>{s("prompt.copy")}</button></PromptBox>
                  : <PromptBox lead={s("prompt.leadKey")}>{createButton(s("prompt.create"), promptWith)}</PromptBox>}
          {start === "1" && failure}

          <h3 className="x-lab x-con-lab" id={`${id}-clients`}>{s("clients")}</h3>
          <RadioGroup<ConnectStart>
            labelledBy={`${id}-clients`} className="x-con-tiles" itemClass="x-con-tile" value={start} disabled={busy}
            onChange={(next) => { set(connectPatch(next), { replace: true }) }}
            options={TILES.map((item) => ({ id: item, label: item === "code" ? s("client.code") : localText(connectClient(item).name, language) }))}
          />

          {start === "1" && !signIn && allowKey && accessStep}

          {start === "code" && allowKey && (
            <>
              {accessStep}
              <Step n={2} title={s("step.key")}>
                <p className="x-con-text">{s("keyName", { name })} {s("keyDays", { n: QUICKSTART_KEY_DAYS })}</p>
                {createButton(s("createCopy"), (key) => key.token)}
                {failure}
              </Step>
            </>
          )}

          {client !== undefined && methods !== undefined && chosen === undefined && (signIn || allowKey) && (
            <p className="x-con-note">{t("connectAgent.unsupported", { name: localText(client.name, language) })}</p>
          )}

          {client !== undefined && methods !== undefined && chosen === "oauth" && (
            <>
              <Step n={1} title={s("step.access")}><p className="x-con-text">{s("signIn.access")}</p></Step>
              <SignInStep client={client} apiUrl={apiUrl} other={methods.key ? <button type="button" className="x-link" onClick={() => { setMethodTo("key") }}>{s("useKey")}</button> : undefined} />
            </>
          )}

          {client !== undefined && methods !== undefined && withKey && (
            <>
              {accessStep}
              <Step n={2} title={s("step.key")}>
                <p className="x-con-text">{s("keyName", { name })}</p>
                {createButton(s("createCopy"), copyOfClient(client))}
                {failure}
                <Requirements client={client} />
                {methods.oauth && <p><button type="button" className="x-link" onClick={() => { setMethodTo("oauth") }}>{s("useSignIn")}</button></p>}
              </Step>
            </>
          )}

          {signIn && !withKey && start !== "code" && (
            <Step n={client === undefined ? 1 : 3} title={s("step.first")}>
              <WaitForSignIn key={start} api={api} principalId={session.principal_id} onConnected={onIssued} onOpenAgent={onOpenAgent} />
            </Step>
          )}
        </>,
      )}
    </Inspector>
  )
}

/** The tool set, kept for this person in this browser. */
function useTools(principalId: string, features: ReadonlySet<string> | undefined): readonly [McpToolChoice, (choice: McpToolChoice) => void] {
  const [choice, setChoice] = useState(() => readMcpToolChoice(browserStorage(), principalId, mcpToolChoices(features)))
  const put = useCallback((next: McpToolChoice) => { setChoice(next); rememberMcpToolChoice(browserStorage(), principalId, next) }, [principalId])
  return [choice, put]
}

/** The first box: what to paste into an agent, or why this choice has no such text. */
function PromptBox({ lead, children }: { readonly lead: string; readonly children?: ReactNode }) {
  return <div className="x-con-prompt"><p>{lead}</p>{children}</div>
}

function SpaceSelect({ id, spaces, value, disabled, onChange }: { readonly id: string; readonly spaces: readonly Space[]; readonly value: string; readonly disabled: boolean; readonly onChange: (id: string) => void }) {
  return (
    <select id={id} className="x-con-select" value={value} disabled={disabled} onChange={(event) => { onChange(event.target.value) }}>
      {spaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}
    </select>
  )
}

/** The client's own steps, as `connect-clients.ts` words them. */
function Steps({ steps }: { readonly steps: readonly LocalText[] }) {
  const { language } = useI18n()
  return <ol className="x-con-steps">{steps.map((step) => <li key={step.en}>{localText(step, language)}</li>)}</ol>
}

function Requirements({ client }: { readonly client: ConnectClient }) {
  const { language } = useI18n()
  return <ul className="x-con-needs">{client.requirements.map((item) => <li key={item.en}>{localText(item, language)}</li>)}</ul>
}

/** The command, or the entry with the file it goes into. The steps say to keep the other servers of the file. */
function Setup({ client, url, setup }: { readonly client: ConnectClient; readonly url: string; readonly setup: { readonly kind: "command" | "config"; readonly code: string } }) {
  const s = useStrings(CONNECT_STRINGS)
  const { t } = useI18n()
  const file = setup.kind === "config" ? configFile(client, url) : undefined
  return (
    <>
      <NamedCode label={setup.kind === "command" ? t("connectAgent.command") : file === undefined ? s("config") : s("addTo", { file })} code={setup.code} />
    </>
  )
}

/** Setting a client up with sign-in: its steps with the address alone, no key and no header. */
function SignInStep({ client, apiUrl, other }: { readonly client: ConnectClient; readonly apiUrl: string; readonly other: ReactNode }) {
  const s = useStrings(CONNECT_STRINGS)
  const { language } = useI18n()
  const guide = connectGuide(client, { apiUrl, mode: "cloud", url: mcpAddress(apiUrl) })
  const setup = agentSetup(client.id, { url: guide.url })
  const steps = setup?.kind === "config" ? guide.steps.filter((step) => !step.en.includes(SPELLS_ENTRY)) : guide.steps
  return (
    <Step n={2} title={setup?.kind === "command" ? s("step.run") : s("step.setup", { name: localText(client.name, language) })}>
      <Steps steps={steps} />
      {guide.link !== undefined && <a className="x-button x-con-link" href={guide.link.href} target="_blank" rel="noreferrer noopener">{localText(guide.link.label, language)}</a>}
      {setup === undefined ? <NamedCode label={s("address")} code={guide.url} /> : <Setup client={client} url={guide.url} setup={setup} />}
      <Requirements client={client} />
      {other !== undefined && <p>{other}</p>}
    </Step>
  )
}

function Tools({ value, choices, onChange }: { readonly value: McpToolChoice; readonly choices: readonly McpToolChoice[]; readonly onChange: (choice: McpToolChoice) => void }) {
  const s = useStrings(CONNECT_STRINGS)
  const id = useId()
  return (
    <>
      <div className="x-con-row">
        <label htmlFor={id}>{s("tools")}</label>
        <select id={id} className="x-con-select" value={value} aria-describedby={`${id}-hint`} onChange={(event) => { onChange(event.target.value as McpToolChoice) }}>
          {choices.map((choice) => <option key={choice} value={choice}>{s(`tools.${choice}`, { n: MCP_TOOL_TOKENS_K[choice] })}</option>)}
        </select>
      </div>
      <p className="x-con-hint" id={`${id}-hint`}>{s("tools.hint")}</p>
    </>
  )
}
