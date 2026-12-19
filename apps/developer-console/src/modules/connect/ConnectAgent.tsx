import { useEffect, useId, useState, type FormEvent } from "react"

import { edition } from "#edition"
import { agentPrompt } from "../../agent-prompt.ts"
import type { Space } from "../../api.ts"
import {
  AGENT_ROLES, agentAddress, AgentKeysUnavailable, filterSpaces, MAX_KEY_SPACES, methodsFor, SPACE_SEARCH_FROM, suggestKeyName,
  type AgentKeyRequest, type AgentRole, type ConnectMethod, type IssuedForAgent,
} from "../../connect-agent.ts"
import { AGENT_CLIENT_IDS, connectClient, connectGuide, localText, type ConnectClient, type ConnectClientId, type ConnectMode } from "../../connect-clients.ts"
import { useI18n } from "../../i18n.ts"
import { agentSetup } from "../../snippets.ts"
import { CodeBlock, CopyButton, ErrorNote, PagePending, RevealPanel, useErrorText } from "../../ui.tsx"

export type ConnectAgentProps = {
  /** The API origin, without a trailing slash. */
  readonly apiUrl: string
  readonly mode: ConnectMode
  /** Whether the engine's `/mcp` has OAuth sign-in. */
  readonly signIn: boolean
  /** Whether this session may issue keys. */
  readonly allowKey: boolean
  /** The Spaces a key can be limited to; `undefined` while they are read. */
  readonly spaces: readonly Space[] | undefined
  /** The Space ticked before the person ticks any. */
  readonly currentSpaceId?: string | undefined
  /** Issues the key. "All Spaces" sends every Space that exists now in `space_ids`. */
  readonly issue: (request: AgentKeyRequest) => Promise<IssuedForAgent>
  /**
   * Reads the names of the keys that exist (`keyNames`), so the name offered for a new key is not one in use. Read once,
   * when the key form is first chosen; the form is drawn after it. Absent: only the names this flow made are checked.
   */
  readonly loadKeyNames?: (() => Promise<readonly string[]>) | undefined
  /** Called after a key was issued, so a list of keys beside the flow can be read again. */
  readonly onIssued?: (() => void) | undefined
  /** The client a connect intent named (`/?start=<tool>`). */
  readonly initialClient?: ConnectClientId | undefined
  /** The account waits for approval: the key exists but is refused until then. */
  readonly awaitingApproval?: boolean | undefined
  /** `false`: the flow sits under a heading that already says "Connect an agent" (Quickstart's step 4). */
  readonly heading?: boolean | undefined
  /**
   * Whether the console has a page where a person accepts or rejects an agent's proposals. Without one, "Writes need
   * review" is not offered: the agent's writes would wait for an approval nobody can give here. Default: whether the
   * edition has `/reviews`, as on Space access and Agent keys.
   */
  readonly reviews?: boolean | undefined
}

const PROMPT_CLIENTS: ReadonlySet<ConnectClientId> = new Set(["claude-code", "codex", "cursor", "vscode", "windsurf", "other"])

/**
 * "Connect an agent", in both editions: the client, then how it signs in, then the steps. With OAuth the client needs
 * the address alone and the person approves Spaces and permissions on the consent page. With an API key the flow makes
 * a key for this agent (named, limited to the chosen Spaces, with the chosen access), shows it with the client's setup
 * and a prompt that carries it, and then starts over for the next agent. Every agent has its own connection, so one can
 * be revoked without touching the others.
 *
 * Drawn whole by the page's reveal: nothing in it waits on a request of its own. The only filled button of a view is
 * its next step (copy the prompt, create the key, done); the chosen client and method are outlined.
 */
export function ConnectAgent(props: ConnectAgentProps) {
  const { apiUrl, mode, signIn, allowKey, spaces, currentSpaceId, issue, onIssued, initialClient, loadKeyNames, awaitingApproval = false, heading = true } = props
  const reviews = props.reviews ?? edition.hasRoute("/reviews")
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const id = useId()
  const [clientId, setClientId] = useState<ConnectClientId | undefined>(initialClient === "api" ? undefined : initialClient)
  const [chosenMethod, setChosenMethod] = useState<ConnectMethod | undefined>(undefined)
  const [issued, setIssued] = useState<{ readonly key: IssuedForAgent; readonly client: ConnectClient } | undefined>(undefined)
  const [finished, setFinished] = useState<IssuedForAgent | undefined>(undefined)
  const [taken, setTaken] = useState<readonly string[]>([])
  const [existing, setExisting] = useState<readonly string[] | undefined>(loadKeyNames === undefined ? [] : undefined)
  const [error, setError] = useState("")

  // A client named after the flow was drawn (the address is read once the page is shown) opens that client.
  useEffect(() => {
    if (initialClient === undefined || initialClient === "api") return
    setClientId(initialClient)
    setChosenMethod(undefined)
  }, [initialClient])

  const client = clientId === undefined ? undefined : connectClient(clientId)
  const methods = client === undefined ? undefined : methodsFor(client, { mode, signIn, allowKey })
  const method = methods === undefined ? undefined
    : chosenMethod !== undefined && methods[chosenMethod] ? chosenMethod : methods.preferred
  const oauthHere = mode === "cloud" && signIn
  const keyChosen = client !== undefined && method === "key"

  // The names of the keys that exist are read once, when the key form is first chosen; a failure leaves none.
  useEffect(() => {
    if (!keyChosen || loadKeyNames === undefined || existing !== undefined) return
    let live = true
    loadKeyNames().then((names) => { if (live) setExisting(names) }, () => { if (live) setExisting([]) })
    return () => { live = false }
  }, [keyChosen, loadKeyNames, existing])

  const chooseClient = (next: ConnectClientId) => {
    setClientId(next)
    setChosenMethod(undefined)
    setError("")
  }
  const restart = () => {
    setIssued(undefined)
    setFinished(undefined)
    setClientId(undefined)
    setChosenMethod(undefined)
    setError("")
  }

  // Under Quickstart's step heading (`heading` false) the flow has no heading of its own, only a label.
  const labelled = heading ? { "aria-labelledby": `${id}-title` } : { "aria-label": t("connectAgent.title") }
  const copyFirst = oauthHere && client === undefined && issued === undefined
  const head = (
    <>
      {(heading || copyFirst) && (
        <div className="agent-connect-head">
          {heading && <h2 id={`${id}-title`} className="section-title">{t("connectAgent.title")}</h2>}
          {copyFirst && <CopyButton value={agentPrompt("install", { apiUrl, language })} label={t("connectAgent.copyPrompt")} primary />}
        </div>
      )}
      <p className="muted">{t(oauthHere ? "connectAgent.lead" : "connectAgent.leadKey")}</p>
      {copyFirst && <p className="small muted">{t("connectAgent.copyPromptHint")}</p>}
    </>
  )

  if (issued !== undefined) {
    const url = agentAddress(apiUrl, issued.client, "key")
    const setup = agentSetup(issued.client.id, { url, token: issued.key.token, name: issued.key.name })
    return (
      <section className="panel stack agent-connect" {...labelled}>
        {head}
        <RevealPanel title={t("connectAgent.keyTitle", { name: issued.key.name })}>
          <p className="muted">{t("keys.tokenBody")}</p>
          <CodeBlock code={issued.key.token} label={t("code.key")} wrap />
          {issued.key.personal && <p className="note small">{t("connectAgent.personal")}</p>}
          {awaitingApproval && <p className="note note-warning">{t("approval.pending")}</p>}
          <h3 className="connect-sub">{t("connectAgent.setupWithKey")}</h3>
          <ol className="connect-steps">
            {(issued.client.keySteps?.(url) ?? []).map((step) => <li key={step.en}>{localText(step, language)}</li>)}
          </ol>
          {setup !== undefined && <CodeBlock code={setup.code} label={t(setup.kind === "command" ? "connectAgent.command" : "connectAgent.config")} />}
          {PROMPT_CLIENTS.has(issued.client.id) && (
            <>
              <h3 className="connect-sub">{t("connectAgent.promptWithKey")}</h3>
              <p className="small muted">{t("connectAgent.promptWithKey.body")}</p>
              <CodeBlock code={agentPrompt("key", { apiUrl, language, token: issued.key.token })} label={t("connectAgent.promptWithKey")} wrap />
            </>
          )}
          <div className="row">
            <button type="button" className="button button-primary" onClick={() => { setIssued(undefined); setClientId(undefined); setChosenMethod(undefined); setFinished(issued.key) }}>
              {t("common.done")}
            </button>
            <button type="button" className="button button-quiet" onClick={restart}>{t("connectAgent.another")}</button>
          </div>
        </RevealPanel>
      </section>
    )
  }

  return (
    <section className="panel stack agent-connect" {...labelled} data-module="connect" data-client={clientId}>
      {head}
      {finished !== undefined && client === undefined && (
        <p className="note small" role="status">{t(finished.personal ? "connectAgent.connectedPersonal" : "connectAgent.connected", { name: finished.name })}</p>
      )}
      <ol className="connect-flow">
        <li>
          <h3 className="connect-sub">{t("connectAgent.step.client")}</h3>
          <div className="connect-tiles" role="group" aria-label={t("connect.tiles")}>
            {AGENT_CLIENT_IDS.map((item) => {
              const each = connectClient(item)
              return (
                <button key={item} type="button" className="connect-tile" aria-pressed={clientId === item} onClick={() => { chooseClient(item) }}>
                  <span className="connect-tile-name">{localText(each.name, language)}</span>
                  <span className="muted small">{localText(each.hint, language)}</span>
                </button>
              )
            })}
          </div>
        </li>
        {client !== undefined && methods !== undefined && oauthHere && (methods.oauth || methods.key) && (
          <li>
            <h3 className="connect-sub">{t("connectAgent.step.method")}</h3>
            <div className="connect-tiles connect-methods" role="group" aria-label={t("connectAgent.methods")}>
              {(["oauth", "key"] as const).map((item) => (
                <button
                  key={item} type="button" className="connect-tile" aria-pressed={method === item} disabled={!methods[item]}
                  onClick={() => { setChosenMethod(item); setError("") }}
                >
                  <span className="connect-tile-name">{t(`connectAgent.method.${item}`)}</span>
                  <span className="muted small">{t(`connectAgent.method.${item}.hint`)}</span>
                </button>
              ))}
            </div>
            {!methods.oauth && <p className="small muted">{t("connectAgent.method.noOauth", { name: localText(client.name, language) })}</p>}
            {!methods.key && (
              <p className="small muted">{client.keySteps === undefined ? t("connectAgent.method.noKey", { name: localText(client.name, language) }) : t("connectAgent.method.keyNotAllowed")}</p>
            )}
          </li>
        )}
        {client !== undefined && method === undefined && (
          <li><p className="muted">{t("connectAgent.unsupported", { name: localText(client.name, language) })}</p></li>
        )}
        {client !== undefined && method === "oauth" && <OAuthSetup client={client} apiUrl={apiUrl} />}
        {client !== undefined && method === "key" && (
          <li>
            <h3 className="connect-sub">{t("connectAgent.step.key")}</h3>
            {/* Drawn once the Spaces and the names in use are known, so nothing in it changes after it appears. */}
            {spaces === undefined || existing === undefined ? <PagePending rows={2} /> : (
            <KeyForm
              key={client.id} client={client} spaces={spaces} currentSpaceId={currentSpaceId} taken={[...existing, ...taken]} reviews={reviews}
              onIssue={async (request) => {
                setError("")
                try {
                  const key = await issue(request)
                  setTaken((now) => [...now, request.name])
                  setIssued({ key, client })
                  onIssued?.()
                  return true
                } catch (caught) {
                  setError(caught instanceof AgentKeysUnavailable ? t("connectAgent.reviewUnavailable") : errorText(caught))
                  return caught instanceof AgentKeysUnavailable ? "review" : false
                }
              }}
            />
            )}
            <ErrorNote>{error}</ErrorNote>
          </li>
        )}
      </ol>
    </section>
  )
}

/** The OAuth steps of one client: the address, the numbered steps, its command or entry, its link and the prompt. */
function OAuthSetup({ client, apiUrl }: { readonly client: ConnectClient; readonly apiUrl: string }) {
  const { t, language } = useI18n()
  const guide = connectGuide(client, { apiUrl, mode: "cloud" })
  const setup = agentSetup(client.id, { url: guide.url })
  const [open, setOpen] = useState(false)
  const id = useId()
  const prompt = agentPrompt("install", { apiUrl, language, client: client.id, method: "oauth" })
  return (
    <li>
      <h3 className="connect-sub">{t("connectAgent.step.setup")}</h3>
      <CodeBlock code={guide.url} label={t("connect.mcpUrl")} wrap />
      <ol className="connect-steps">
        {guide.steps.map((step) => <li key={step.en}>{localText(step, language)}</li>)}
      </ol>
      {setup !== undefined && <CodeBlock code={setup.code} label={t(setup.kind === "command" ? "connectAgent.command" : "connectAgent.config")} />}
      {guide.link !== undefined && <a className="button button-small" href={guide.link.href} target="_blank" rel="noreferrer noopener">{localText(guide.link.label, language)}</a>}
      {client.requirements.length > 0 && (
        <ul className="connect-requirements small muted">
          {client.requirements.map((item) => <li key={item.en}>{localText(item, language)}</li>)}
        </ul>
      )}
      {PROMPT_CLIENTS.has(client.id) && (
        <>
          <p className="small muted">{t("connectAgent.promptBody")}</p>
          <div className="agent-connect-actions">
            <CopyButton value={prompt} label={t("connectAgent.copyPrompt")} primary />
            <button type="button" className="button button-small button-quiet" aria-expanded={open} aria-controls={`${id}-prompt`} onClick={() => { setOpen((now) => !now) }}>
              {t(open ? "agentPrompt.hide" : "agentPrompt.show")}
            </button>
          </div>
          <pre id={`${id}-prompt`} className="agent-prompt" hidden={!open} tabIndex={0} role="region" aria-label={t("connectAgent.prompt")}>{prompt}</pre>
        </>
      )}
      <p className="small muted">{t("connectAgent.oauthNext")}</p>
    </li>
  )
}

/**
 * The key form for one agent: its name (offered from the client and the day), the Spaces (all, or the ones ticked, with
 * a search field when there are many) and the access. `onIssue` answers `true` when the key was made, `"review"` when
 * the engine cannot make writes wait for review (that choice is then taken away), `false` on any other failure.
 * `reviews` false: the console has no Reviews page, so "Writes need review" is not offered at all.
 */
function KeyForm({ client, spaces, currentSpaceId, taken, reviews, onIssue }: {
  readonly client: ConnectClient
  readonly spaces: readonly Space[]
  readonly currentSpaceId: string | undefined
  readonly taken: readonly string[]
  readonly reviews: boolean
  readonly onIssue: (request: AgentKeyRequest) => Promise<boolean | "review">
}) {
  const { t } = useI18n()
  const id = useId()
  const [name, setName] = useState(() => suggestKeyName(client.id, new Date(), taken))
  const [everySpace, setEverySpace] = useState(false)
  const [picked, setPicked] = useState<readonly string[] | undefined>(undefined)
  const [query, setQuery] = useState("")
  const [role, setRole] = useState<AgentRole>("editor")
  const [noReview, setNoReview] = useState(false)
  const [busy, setBusy] = useState(false)

  const all = spaces
  const first = all.find((space) => space.id === currentSpaceId)?.id ?? all.find((space) => space.is_default)?.id ?? all[0]?.id
  const chosen: readonly string[] = everySpace ? all.map((space) => space.id) : picked ?? (first === undefined ? [] : [first])
  const tooMany = chosen.length > MAX_KEY_SPACES
  const shown = filterSpaces(all, query)
  const roles = AGENT_ROLES.filter((item) => item !== "editor_review" || (reviews && !noReview))
  const ready = name.trim() !== "" && chosen.length > 0 && !tooMany && !busy
  const toggle = (spaceId: string) => { setPicked(chosen.includes(spaceId) ? chosen.filter((item) => item !== spaceId) : [...chosen, spaceId]) }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    const outcome = await onIssue({ name: name.trim(), space_ids: chosen, role })
    if (outcome === "review") {
      setNoReview(true)
      setRole("editor")
    }
    setBusy(false)
  }

  return (
    <form className="stack agent-connect-key" aria-label={t("connectAgent.step.key")} onSubmit={(event) => { void submit(event) }}>
      <label className="field">
        <span>{t("connectAgent.name")}</span>
        <input required maxLength={256} value={name} onChange={(event) => { setName(event.target.value) }} aria-describedby={`${id}-name`} />
        <span id={`${id}-name`} className="small muted">{t("connectAgent.name.hint")}</span>
      </label>
      <fieldset className="field">
        <legend>{t("connectAgent.spaces")}</legend>
        <label className="check">
          <input type="radio" name={`${id}-spaces`} checked={everySpace} disabled={all.length === 0} onChange={() => { setEverySpace(true) }} />
          <span>{t("connectAgent.spacesAll")}<span className="muted small"> {t("connectAgent.spacesAll.hint")}</span></span>
        </label>
        <label className="check">
          <input type="radio" name={`${id}-spaces`} checked={!everySpace} onChange={() => { setEverySpace(false) }} />
          <span>{t("connectAgent.spacesSome")}<span className="muted small"> {t("connectAgent.spacesSelected", { count: chosen.length })}</span></span>
        </label>
        {!everySpace && all.length >= SPACE_SEARCH_FROM && (
          <input type="search" className="space-search" value={query} placeholder={t("connectAgent.spaceSearch")} aria-label={t("connectAgent.spaceSearch")} onChange={(event) => { setQuery(event.target.value) }} />
        )}
        {!everySpace && (
          <div className="check-grid space-pick">
            {shown.map((space) => (
              <label className="check" key={space.id}>
                <input type="checkbox" checked={chosen.includes(space.id)} onChange={() => { toggle(space.id) }} />
                <span>{space.name}</span>
              </label>
            ))}
          </div>
        )}
        {!everySpace && all.length > 0 && shown.length === 0 && <p className="small muted">{t("connectAgent.noMatch")}</p>}
        {all.length === 0 && <p className="muted">{t("connectAgent.noSpace")}</p>}
        {tooMany && <p className="field-error" role="alert">{t("connectAgent.tooMany", { max: MAX_KEY_SPACES })}</p>}
      </fieldset>
      <fieldset className="field">
        <legend>{t("connectAgent.access")}</legend>
        <div className="check-grid">
          {roles.map((item) => (
            <label className="check" key={item}>
              <input type="radio" name={`${id}-role`} checked={role === item} onChange={() => { setRole(item) }} />
              <span>{t(`local.agent.${item}`)}<span className="muted small"> {t(`local.agent.${item}.hint`)}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="row">
        <button type="submit" className="button button-primary" disabled={!ready}>{t("connectAgent.create")}</button>
      </div>
    </form>
  )
}
