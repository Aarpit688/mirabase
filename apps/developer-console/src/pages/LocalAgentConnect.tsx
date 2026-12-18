import { useId, useState, type FormEvent } from "react"

import { agentPrompt } from "../agent-prompt.ts"
import { agentKeyName } from "../agents-model.ts"
import { AGENT_ROLES, localPage, localRequest, type AgentKeyRequest, type AgentRole, type IssuedAgentKey } from "../edition/local-transport.ts"
import type { AgentConnectProps } from "../edition/types.ts"
import { useI18n } from "../i18n.ts"
import { useSpaces } from "../space-store.ts"
import { CodeBlock, ErrorNote, RevealPanel, useErrorText } from "../ui.tsx"

/** A key lists at most this many Spaces (the engine's limit on `allowed_space_ids`). */
const MAX_KEY_SPACES = 100

/**
 * "Connect an agent" in the local edition: the recipe of the MCP guide as a form. The serving process creates an Agent
 * principal with the chosen capabilities, makes it a member of each chosen Space, and issues it a key limited to those
 * Spaces (`POST /api/agent-keys`); when a step fails it takes back what it made. "All Spaces" means every Space that
 * exists now: an agent reaches a Space only as its member, so a Space created later is added on the Connected agents
 * page. With "Writes need review" the memberships are in write mode `proposal`. The key is shown once, beside the
 * prompt that hands it to the agent. A Cloud account connects agents by sign-in instead (`pages/AgentConnect.tsx`).
 * Nothing is drawn when the key `mirabase web` holds cannot issue keys (`allowKey` false: `localRole`).
 */
export function LocalAgentConnect({ api, allowKey, onIssued, heading = true }: AgentConnectProps) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const id = useId()
  // An unnamed agent is named by the one rule both editions use ("Agent · 2026-12-17"), so Connected agents
  // recognises its key.
  const defaultName = agentKeyName(new Date().toISOString().slice(0, 10))
  const { spaces, current } = useSpaces(api)
  const [name, setName] = useState("")
  const [everySpace, setEverySpace] = useState(false)
  const [picked, setPicked] = useState<readonly string[] | undefined>(undefined)
  const [role, setRole] = useState<AgentRole>("viewer")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [issued, setIssued] = useState<IssuedAgentKey | undefined>(undefined)

  // Until a box is ticked the current Space is the choice, as when the form offered one Space.
  const first = current?.id ?? spaces?.[0]?.id
  const chosen: readonly string[] = everySpace ? (spaces ?? []).map((space) => space.id) : picked ?? (first === undefined ? [] : [first])
  const tooMany = chosen.length > MAX_KEY_SPACES
  const toggle = (id: string) => { setPicked(chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id]) }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (chosen.length === 0 || tooMany || busy) return
    setBusy(true)
    setError("")
    try {
      const keyName = name.trim() === "" ? defaultName : name.trim()
      const body: AgentKeyRequest = { name: keyName, space_ids: chosen, role }
      setIssued(await localRequest<IssuedAgentKey>(localPage, "/api/agent-keys", body))
      onIssued?.()
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy(false)
    }
  }

  if (!allowKey) return null
  if (issued !== undefined) {
    return (
      <RevealPanel title={t("keys.tokenTitle")}>
        <p className="muted">{t("keys.tokenBody")}</p>
        <CodeBlock code={issued.token} label={t("code.key")} wrap />
        <p className="muted">{t("local.agent.promptBody")}</p>
        <CodeBlock code={agentPrompt("key", { apiUrl: localPage.apiUrl, language, token: issued.token })} label={t("local.agent.prompt")} wrap />
        <div className="row">
          <button type="button" className="button button-primary" onClick={() => { setIssued(undefined); setName("") }}>{t("common.done")}</button>
        </div>
      </RevealPanel>
    )
  }
  return (
    // Under Quickstart's step heading (`heading` false) the form has no heading of its own.
    <form
      className="panel stack agent-connect" onSubmit={(event) => { void submit(event) }}
      {...(heading ? { "aria-labelledby": `${id}-title` } : { "aria-label": t("local.agent.title") })}
    >
      {heading && <h2 id={`${id}-title`} className="section-title">{t("local.agent.title")}</h2>}
      <p className="muted">{t("local.agent.body")}</p>
      <label className="field">
        <span>{t("local.agent.name")}</span>
        <input maxLength={256} value={name} placeholder={defaultName} onChange={(event) => { setName(event.target.value) }} />
      </label>
      <fieldset className="field">
        <legend>{t("local.agent.spaces")}</legend>
        <label className="check">
          <input type="checkbox" checked={everySpace} disabled={spaces === undefined || spaces.length === 0} onChange={(event) => { setEverySpace(event.target.checked) }} />
          <span>{t("local.agent.allSpaces")}<span className="muted small"> {t("local.agent.allSpaces.hint")}</span></span>
        </label>
        {!everySpace && (
          <div className="check-grid">
            {(spaces ?? []).map((space) => (
              <label className="check" key={space.id}>
                <input type="checkbox" checked={chosen.includes(space.id)} onChange={() => { toggle(space.id) }} />
                <span>{space.name}</span>
              </label>
            ))}
          </div>
        )}
        {tooMany && <p className="field-error" role="alert">{t("local.agent.tooManySpaces", { max: MAX_KEY_SPACES })}</p>}
      </fieldset>
      <fieldset className="field">
        <legend>{t("local.agent.access")}</legend>
        <div className="check-grid">
          {AGENT_ROLES.map((item) => (
            <label className="check" key={item}>
              <input type="radio" name={`${id}-role`} checked={role === item} onChange={() => { setRole(item) }} />
              <span>{t(`local.agent.${item}`)}<span className="muted small"> {t(`local.agent.${item}.hint`)}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {spaces !== undefined && spaces.length === 0 && <p className="muted">{t("local.agent.noSpace")}</p>}
      <ErrorNote>{error}</ErrorNote>
      <div className="row">
        <button type="submit" className="button button-primary" disabled={busy || chosen.length === 0 || tooMany}>{t("local.agent.issue")}</button>
      </div>
    </form>
  )
}
