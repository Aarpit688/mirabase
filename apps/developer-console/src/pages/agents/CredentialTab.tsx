/**
 * What an agent proves itself with: its sign-in, or its keys. Showing a key and rotating one ask first and put the
 * secret here, in this component's state only: it is gone when the tab, the record or the page is left, and leaving
 * asks while it is on screen. An address (`do=show`, `do=rotate`) opens the question, never the secret.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react"

import { createAccessApi, type AccessKey } from "../../access-api.ts"
import { isAwaitingApproval, managesTeam, type IssuedKey } from "../../api.ts"
import { lookup, useI18n, useStrings } from "../../i18n.ts"
import { isLive } from "../../key-owners.ts"
import { notify } from "../../shell/notices.tsx"
import { ageText, formatDate, formatDateTime } from "../../time.ts"
import { capabilityNames, Rich } from "../../ui.tsx"
import { useUnsavedWork } from "../../unsaved.ts"
import { ConfirmFoot } from "../../x/ConfirmFoot.tsx"
import { copyText } from "../../x/copy.ts"
import { couldNot, reasonOfError } from "../../x/errors.ts"
import { useMayLeave } from "../../x/Inspector.tsx"
import { onLinkClick, useOpen, withFilters } from "../../x/open.ts"
import { RadioGroup } from "../../x/RadioGroup.tsx"
import { ShownKey, TokenReveal } from "../KeyPanels.tsx"
import { ScopeSummary } from "../KeyScope.tsx"
import type { AccessBlockProps } from "./AccessBlock.tsx"
import { newKeyHref } from "./address.ts"
import { KeyWarning } from "./connect-parts.tsx"
import { AGENTS_STRINGS } from "./strings.ts"

type Doing = { readonly what: "show" | "rotate"; readonly keyId: string }
type Secret = { readonly kind: "show" | "rotate"; readonly issued: IssuedKey }

export function CredentialTab(p: AccessBlockProps) {
  return p.row.kind === "signin" ? <SignIn {...p} /> : <Keys {...p} />
}

function Facts({ rows }: { readonly rows: readonly (readonly [string, ReactNode] | undefined)[] }) {
  return <dl className="x-kv">{rows.map((row) => row !== undefined && <div className="x-agt-fact" key={row[0]}><dt>{row[0]}</dt><dd>{row[1]}</dd></div>)}</dl>
}

function SignIn({ api, session, row, read, onChanged }: AccessBlockProps) {
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const [ask, setAsk] = useState<boolean | undefined>(undefined)
  const { connection } = row
  if (connection === undefined) return null
  const { client } = connection
  const writes = read.settings?.mcp_writes_enabled
  const turn = async (on: boolean) => {
    setAsk(undefined)
    try {
      await api.updateMcpSettings({ mcp_writes_enabled: on })
      notify({ text: s("saved") })
      onChanged()
    } catch (error) { notify({ tone: "bad", text: couldNot(t(on ? "connections.writes.turnOn" : "connections.writes.turnOff"), error, t, language) }) }
  }
  return (
    <>
      <div className="x-sec"><h3 className="x-lab">{s("sec.signin")}</h3></div>
      <Facts rows={[
        [t("connections.clientId"), <span className="x-agt-copy" key="id"><span className="x-mono">{client.client_id}</span> <button type="button" className="x-link" aria-label={t("connections.copyClientId")} onClick={() => { void copyText(client.client_id, "id", { notify, language }) }}>{t("common.copy")}</button></span>],
        [t("agents.publisher"), t(client.verified ? "agents.publisher.confirmed" : "agents.publisher.unconfirmed")],
        [t("connections.connected"), formatDateTime(connection.created_at, language)],
        [t("connections.toolset"), <span className="x-mono" key="tools">{connection.toolset}</span>],
        [t("connections.granted"), <span className="x-mono" key="scopes">{connection.scopes.join(", ")}</span>],
      ]} />
      {client.resembles !== undefined && <p className="x-agt-bad">{client.resembles === "Mirabase" ? t("connections.notMirabase") : t("connections.resembles", { name: client.resembles })}</p>}
      <p className="x-agt-note">{s("signin.noExpiry")}</p>
      {managesTeam(session) && writes !== undefined && (
        <>
          <div className="x-sec"><h3 className="x-lab">{s("sec.account")}</h3></div>
          <div className="x-agt-may">
            <span>{t("connections.writes.label")}</span>
            <RadioGroup<"on" | "off"> label={t("connections.writes.label")} value={writes ? "on" : "off"} onChange={(to) => { setAsk(to === "on") }} options={[{ id: "off", label: t("connections.writes.off") }, { id: "on", label: t("connections.writes.on") }]} />
          </div>
          <p className="x-agt-note">{t("connections.writes.hint")}</p>
          {ask !== undefined && (
            <div className="x-box x-agt-ask">
              <ConfirmFoot
                text={{ title: t(ask ? "connections.writes.turnOnConsequence" : "connections.writes.turnOffConsequence"), confirm: t(ask ? "connections.writes.turnOn" : "connections.writes.turnOff") }}
                danger={false} onConfirm={() => turn(ask)} onCancel={() => { setAsk(undefined) }}
              />
            </div>
          )}
        </>
      )}
    </>
  )
}

function Keys(p: AccessBlockProps) {
  const { api, session, row, onChanged } = p
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const { ref, step } = useOpen()
  const [local, setLocal] = useState<Doing | undefined>(undefined)
  const [secret, setSecret] = useState<Secret | undefined>(undefined)
  const [failed, setFailed] = useState<{ readonly keyId: string; readonly text: string } | undefined>(undefined)
  const live = row.keys.filter((key) => isLive(key))
  const ended = row.keys.filter((key) => !isLive(key))
  const asked: Doing | undefined = local ?? (row.kind === "key" && (ref?.do === "show" || ref?.do === "rotate") ? { what: ref.do, keyId: row.id } : undefined)
  const doing = secret === undefined && row.may.reissue ? asked : undefined
  // From the moment a key is rotated the old one is on its way out, and the answer is the only time the new one is shown.
  const rotating = useRef(false)
  const [waiting, setWaiting] = useState(false)
  const rotate = (on: boolean) => { rotating.current = on; setWaiting(on) }
  useMayLeave(() => rotating.current || secret !== undefined)
  useUnsavedWork(waiting || secret !== undefined)

  // The list is read again only once the new secret was put away: the rotated key's row may be gone by then, and this
  // component with it. Leaving in another way reads it too.
  const stale = useRef(false)
  const here = useRef(false)
  const changed = useRef(onChanged)
  changed.current = onChanged
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
      if (stale.current) { stale.current = false; void changed.current() }
    }
  }, [])

  const answered = () => {
    setLocal(undefined)
    if (ref?.do !== undefined) { const { do: _do, ...kept } = ref; step(kept) }
  }
  const go = async ({ what, keyId }: Doing) => {
    setFailed(undefined)
    if (what === "rotate") rotate(true)
    try {
      const issued = await (what === "show" ? api.revealKey(keyId) : api.rotateKey(keyId))
      // Left all the same: nobody sees the new key, but the list must not go on with the old one.
      if (!here.current) { if (what === "rotate") void changed.current(); return }
      // Before `answered`: its own step is not a way out.
      rotate(false)
      setSecret({ kind: what, issued })
      answered()
      if (what === "rotate") stale.current = true
    } catch (error) {
      if (!here.current) return
      rotate(false)
      setFailed({ keyId, text: couldNot(t(what === "show" ? "verb.showKey" : "verb.rotateKey"), error, t, language) })
      answered()
    }
  }
  const hide = () => {
    const was = secret
    setSecret(undefined)
    if (was?.kind !== "rotate") return
    stale.current = false
    // A rotated key has a new id: its row is the one to stay on, once it is read. An agent keeps its own row.
    void Promise.resolve(onChanged()).then(() => {
      if (here.current && row.kind === "key") step({ kind: "key", id: was.issued.id, tab: "credential" })
    })
  }
  const start = (what: Doing["what"], key: AccessKey) => { setFailed(undefined); setLocal({ what, keyId: key.id }) }
  return (
    <>
      {(waiting || secret !== undefined) && <KeyWarning />}
      {secret?.kind === "show" && <div className="x-agt-secret"><ShownKey shown={secret.issued} onHide={hide} /></div>}
      {secret?.kind === "rotate" && (
        <div className="x-agt-secret">
          <TokenReveal issued={secret.issued} awaitingApproval={isAwaitingApproval(session)} title={t("keys.rotatedTitle", { name: secret.issued.name })}>
            <div className="row"><button type="button" className="button button-primary" onClick={hide}>{t("common.done")}</button></div>
          </TokenReveal>
        </div>
      )}
      {row.kind === "principal" && row.status === "active" && row.may.reissue && <NameForm {...p} />}
      {live.length === 0 && ended.length === 0 && <p className="x-agt-note">{s("key.none")}</p>}
      {live.map((key) => (
        <section key={key.id} aria-label={key.name}>
          <div className="x-sec"><h3 className="x-lab x-agt-plain">{key.name}</h3></div>
          <KeyFacts apiKey={key} read={p.read} />
          {doing?.keyId === key.id && (doing.what === "rotate" || key.revealable === true) ? (
            <div className="x-box x-agt-ask">
              <ConfirmFoot
                text={doing.what === "show" ? { title: s("show.title", { name: key.name }), body: s("show.body"), confirm: t("verb.showKey") } : { title: s("rotate.title"), body: s("rotate.body", { name: key.name }), confirm: t("verb.rotateKey") }}
                danger={doing.what === "rotate"} onConfirm={() => go(doing)} onCancel={answered}
              />
            </div>
          ) : row.may.reissue && (
            <div className="x-agt-buttons">
              {key.revealable === true && <button type="button" className="x-button" data-size="small" disabled={secret !== undefined} onClick={() => { start("show", key) }}>{t("verb.showKey")}</button>}
              <button type="button" className="x-button" data-size="small" disabled={secret !== undefined} onClick={() => { start("rotate", key) }}>{t("verb.rotateKey")}</button>
              <a className="x-link" href={withFilters(newKeyHref({ replace: key.id }), location)} onClick={onLinkClick}>{t("verb.replaceKey")}</a>
            </div>
          )}
          {failed?.keyId === key.id && <p className="x-agt-bad" role="alert">{failed.text}</p>}
          {key.revealable === false && key.reveal_unavailable !== undefined && <p className="x-agt-note"><Rich text={lookup(language, `keys.reveal.${key.reveal_unavailable}`, "")} /></p>}
          {!row.may.reissue && <p className="x-agt-note">{s("key.member")}</p>}
        </section>
      ))}
      {ended.length > 0 && (
        <section aria-label={s("sec.ended")}>
          <div className="x-sec"><h3 className="x-lab">{s("sec.ended")}</h3></div>
          <ul className="x-agt-lines">
            {ended.map((key) => (
              <li className="x-line" key={key.id}>
                <span className="x-line-main">{key.name} <span className="x-mono x-muted">{key.prefix}</span></span>
                <span className="x-line-side">{t(key.revoked_at === undefined ? "keys.expired" : "keys.revoked")} {formatDate(key.revoked_at ?? key.expires_at ?? key.created_at, language)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

function KeyFacts({ apiKey: key, read }: { readonly apiKey: AccessKey; readonly read: AccessBlockProps["read"] }) {
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const names = new Map(read.spaces.map((space) => [space.id, space.name]))
  return (
    <Facts rows={[
      [s("key.prefix"), <span className="x-mono" key="prefix">{key.prefix}</span>],
      [s("key.created"), formatDate(key.created_at, language)],
      [s("key.seen"), key.last_used_at === undefined ? t("agentKeys.notUsed") : ageText(key.last_used_at, language)],
      // Text: the API has no call that changes the end of a key.
      [t("keys.expiresOn"), key.expires_at === undefined ? s("never") : formatDate(key.expires_at, language)],
      [t("keys.capabilities"), capabilityNames(key.capabilities, language, t)],
      [s("key.spaces"), key.allowed_space_ids === undefined ? t("agentKeys.keyAllSpaces") : key.allowed_space_ids.map((id) => names.get(id) ?? id).join(", ")],
      key.metadata_scope === undefined ? undefined : [t("keys.metadataScope"), <ScopeSummary key="scope" scope={key.metadata_scope} />],
    ]} />
  )
}

/** The agent's own name; without one it is called after its newest key. */
function NameForm({ api, row, read, onChanged }: AccessBlockProps) {
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const given = read.read?.principals?.find((principal) => principal.id === row.id)?.display_name ?? ""
  const [name, setName] = useState(given)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const id = useId()
  const wanted = name.trim()
  useMayLeave(() => !busy && wanted !== given)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || wanted === given) return
    setBusy(true)
    setError("")
    try {
      await createAccessApi(api).setPrincipalName(row.id, wanted === "" ? null : wanted)
      notify({ text: s("name.saved") })
      onChanged()
    } catch (failure) { setError(reasonOfError(failure, t, language)) } finally { setBusy(false) }
  }
  return (
    <form className="x-agt-form" onSubmit={(event) => { void submit(event) }}>
      <label htmlFor={id}>{s("sec.name")}</label>
      <div className="x-agt-inline">
        <input id={id} value={name} autoComplete="off" aria-describedby={`${id}-h`} onChange={(event) => { setName(event.target.value) }} />
        <button type="submit" className="x-button" data-size="small" disabled={busy || wanted === given}>{s("name.save")}</button>
      </div>
      <p id={`${id}-h`} className="x-agt-note">{s("name.hint")}</p>
      {error !== "" && <p className="x-agt-bad" role="alert">{error}</p>}
    </form>
  )
}
