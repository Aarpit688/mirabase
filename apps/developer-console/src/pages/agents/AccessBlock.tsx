/**
 * What an agent or a key may do and where, with the changes the signed-in person can make.
 *
 * - A sign-in: read, or read and write. Its Spaces were chosen when it signed in and cannot be changed here. For
 *   another person's connection the engine applies the switch to every connection of that person, so it asks first.
 * - An agent of its own (`principal`): the same switch, whether its changes to files of others wait for review, and per
 *   Space its role and folders. Each is a plan of calls (`agents-model.ts`); a call that failed is named.
 * - A key: text only. A key keeps the access it was created with.
 */
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react"

import { edition } from "#edition"
import { ASSIGNABLE_ROLES, createAccessApi, rootValue, writeRootInsideReadRoot } from "../../access-api.ts"
import {
  addSpaceStep, allowWritesPlan, canAllowWrites, keysLimitSpaces, needsWriteKey, readOnlyPlan, removeSpaceStep, reviewPlan, runSteps,
  type Agent, type AgentSpace, type AgentStep,
} from "../../agents-model.ts"
import { clientOfName } from "../../connect-clients.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import { notify } from "../../shell/notices.tsx"
import { ConfirmFoot } from "../../x/ConfirmFoot.tsx"
import { couldNot, reasonOfError } from "../../x/errors.ts"
import { useMayLeave } from "../../x/Inspector.tsx"
import { onLinkClick, withFilters } from "../../x/open.ts"
import { RadioGroup } from "../../x/RadioGroup.tsx"
import type { ConfirmText, PageProps } from "../../x/types.ts"
import { useCaps } from "../../x/use-caps.ts"
import { connectHref, connectStartOf, newKeyHref } from "./address.ts"
import { grantableOf, labelsOf, liveKeys, type AgentItem } from "./agents-view.ts"
import type { AgentSourcesRead } from "./contract.ts"
import { rowName } from "./sources.ts"
import { AGENTS_STRINGS } from "./strings.ts"
import { failureText } from "./verbs.ts"

export type AccessBlockProps = Pick<PageProps, "api" | "session" | "space"> & {
  readonly row: AgentItem
  readonly read: AgentSourcesRead
  /** Reads the list again; what it returns settles when that is done. */
  readonly onChanged: () => unknown
}

type Question = { readonly text: ConfirmText; readonly danger: boolean; readonly go: () => Promise<void> }

/** A link of this page that keeps the list's filters. */
function Go({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  return <a className="x-link" href={withFilters(href, location)} onClick={onLinkClick}>{children}</a>
}

export function AccessBlock(p: AccessBlockProps) {
  const s = useStrings(AGENTS_STRINGS)
  return (
    <section className="x-agt-access" aria-label={s("col.access")}>
      <div className="x-sec"><h3 className="x-lab">{s("col.access")}</h3></div>
      {p.row.kind === "signin" ? <SignInAccess {...p} /> : p.row.kind === "principal" && p.row.agent !== undefined ? <AgentAccess {...p} agent={p.row.agent} /> : <KeyAccess {...p} />}
    </section>
  )
}

function MaySwitch({ label, value, disabled, onChange }: { readonly label: string; readonly value: "read" | "write"; readonly disabled: boolean; readonly onChange: (value: "read" | "write") => void }) {
  const s = useStrings(AGENTS_STRINGS)
  const id = useId()
  return (
    <div className="x-agt-may">
      <span id={id}>{label}</span>
      <RadioGroup<"read" | "write"> labelledBy={id} value={value} onChange={onChange} disabled={disabled} options={[{ id: "read", label: s("may.read") }, { id: "write", label: s("may.write") }]} />
    </div>
  )
}

/** The Spaces of a sign-in or a key, one line each, as text. */
function SpaceLines({ row, side, all }: { readonly row: AgentItem; readonly side?: string; readonly all: string }) {
  const { t } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const { spaces, unread } = row.access
  return (
    <ul className="x-agt-lines">
      {spaces === "all" ? <li className="x-line"><span className="x-line-main x-agt-wrap">{all}</span>{side !== undefined && <span className="x-line-side">{side}</span>}</li>
        : spaces.length === 0 ? <li className="x-line"><span className="x-line-main">{t("agentKeys.noSpaces")}</span></li>
          : spaces.map((space) => (
            <li className="x-line" key={space.id}>
              <span className="x-line-main">{space.name ?? <span className="x-mono">{space.id}</span>}</span>
              <span className="x-line-side">{space.writeRoot !== undefined && space.writeRoot !== space.readRoot ? s("folder.write", { folder: space.writeRoot }) : space.readRoot ?? side}</span>
            </li>
          ))}
      {unread === true && <li className="x-line"><span className="x-line-main x-muted">{t("agents.spacesUnread")}</span></li>}
    </ul>
  )
}

const REASONS = { not_granted: "connections.reason.notGranted", self: "connections.reason.self", admin: "connections.reason.admin", account_off: "connections.reason.accountOff" } as const

function SignInAccess({ api, row, onChanged }: AccessBlockProps) {
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const [ask, setAsk] = useState<Question | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const access = row.connectionAccess
  const reconnect = connectHref(connectStartOf(clientOfName(row.connection?.client.name ?? "") ?? "1"))
  const apply = async (readOnly: boolean) => {
    setAsk(undefined)
    setBusy(true)
    try {
      await api.setMcpConnectionReadOnly(row.id, readOnly)
      notify({ text: s("saved") })
      onChanged()
    } catch (error) {
      notify({ tone: "bad", text: couldNot(t(readOnly ? "connections.makeReadOnly" : "connections.allowWritesOne"), error, t, language) })
    } finally { setBusy(false) }
  }
  const change = (to: "read" | "write") => {
    const readOnly = to === "read"
    if (access?.others !== true) { void apply(readOnly); return }
    const title = row.person !== undefined
      ? t(readOnly ? "connections.makeReadOnlyPerson" : "connections.allowWritesPerson", { person: row.person })
      : t(readOnly ? "connections.makeReadOnlyOther" : "connections.allowWritesOther")
    setAsk({ text: { title, body: t("connections.personConsequence"), confirm: t(readOnly ? "connections.makeReadOnly" : "connections.allowWritesOne") }, danger: false, go: () => apply(readOnly) })
  }
  const works = row.status === "active" && access !== undefined
  return (
    <>
      {works && (
        <MaySwitch
          label={s("may.signin")} value={access.state === "read_write" ? "write" : "read"} onChange={change}
          // The switch that is there turns one way: the other option is where it stands already.
          disabled={access.toggle === undefined || busy}
        />
      )}
      {works && access.reason !== undefined && <p className="x-agt-note">{t(REASONS[access.reason])}</p>}
      {works && access.reason === "not_granted" && <p className="x-agt-note">{t("agents.reconnectHint")} <Go href={reconnect}>{t("agents.reconnect")}</Go></p>}
      {ask !== undefined && <div className="x-box x-agt-ask"><ConfirmFoot text={ask.text} danger={ask.danger} onConfirm={ask.go} onCancel={() => { setAsk(undefined) }} /></div>}
      <SpaceLines row={row} side={s("granted")} all={t("agents.allSpacesOfPerson")} />
      {works && <p className="x-agt-note">{s("spaces.fixed")} <Go href={reconnect}>{s("spaces.again")}</Go></p>}
    </>
  )
}

function KeyAccess({ row }: AccessBlockProps) {
  const { t } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const works = row.status === "active"
  const labels = labelsOf(row)
  return (
    <>
      {works && <p className="x-agt-may"><span>{s("may.key")}</span><strong>{s(row.access.level === "review" ? "level.review" : row.access.level === "write" ? "may.write" : "may.read")}</strong></p>}
      {row.agent?.personal === true && <p className="x-agt-note">{t("agentKeys.personalHint")}</p>}
      <SpaceLines row={row} all={t("agentKeys.keyAllSpaces")} />
      {labels !== undefined && <p className="x-agt-note">{t("agentKeys.keyScoped", { tags: labels })}</p>}
      {works && <p className="x-agt-note">{s("spaces.key")} {row.may.reissue && <Go href={newKeyHref({ from: row.id })}>{s("spaces.other")}</Go>}</p>}
      {works && !row.may.reissue && <p className="x-agt-note">{s("key.member")}</p>}
    </>
  )
}

function AgentAccess({ api, session, space, row, read, agent, onChanged }: AccessBlockProps & { readonly agent: Agent }) {
  const { t, language } = useI18n()
  const s = useStrings(AGENTS_STRINGS)
  const caps = useCaps(api, session, space)
  const access = useMemo(() => createAccessApi(api), [api])
  const [ask, setAsk] = useState<Question | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [folders, setFolders] = useState<string | undefined>(undefined)
  const [adding, setAdding] = useState("")
  const works = row.status === "active"
  const may = works && row.may.reissue
  const grantable = grantableOf(caps.granted)
  const live = liveKeys(row)[0]

  const run = async (steps: readonly AgentStep[], stopOnFailure = false) => {
    setAsk(undefined)
    setBusy(true)
    const failures = await runSteps(access, steps, { stopOnFailure })
    setBusy(false)
    notify(failures.length === 0 ? { text: s("saved") } : { tone: "bad", text: failureText(failures, row, t, language) })
    onChanged()
  }
  const members = agent.spaces === "all" ? [] : agent.spaces
  const editors = members.filter((item) => item.role === "editor")
  const modes = new Set(editors.map((item) => item.write_mode))
  // Spaces that differ show neither as chosen.
  const mode = modes.size !== 1 ? "" : modes.has("proposal") ? "review" : "direct"
  const reviewId = useId()

  const change = (to: "read" | "write") => {
    setAsk({
      text: { title: t(to === "read" ? "agentKeys.readOnlyConfirm" : "agentKeys.allowWritesConfirm"), body: t("agentKeys.actionsHint"), confirm: t(to === "read" ? "connections.makeReadOnly" : "connections.allowWritesOne") },
      danger: false, go: () => (to === "read" ? run(readOnlyPlan(agent), true) : run(allowWritesPlan(agent, grantable))),
    })
  }
  const remove = (item: AgentSpace) => {
    const name = item.name ?? item.id
    setAsk({ text: { title: s("remove.title", { name: rowName(row, language), space: name }), confirm: t("agentKeys.removeSpace") }, danger: true, go: () => run([removeSpaceStep(agent, item.id)]) })
  }
  const others = read.spaces.filter((item) => !members.some((member) => member.id === item.id && member.role !== undefined))
  const select = (label: string, value: string, options: readonly { readonly id: string; readonly label: string }[], onChange: (value: string) => void, first?: string) => (
    <select className="x-agt-select" aria-label={label} value={value} disabled={busy} onChange={(event) => { onChange(event.target.value) }}>
      {first !== undefined && <option value="">{first}</option>}
      {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
    </select>
  )
  return (
    <>
      {works && <MaySwitch label={s("may")} value={agent.writes ? "write" : "read"} onChange={change} disabled={!may || busy || (!agent.writes && !canAllowWrites(agent, grantable))} />}
      {works && !may && <p className="x-agt-note">{s("notManaged")}</p>}
      {may && needsWriteKey(agent) && live !== undefined && <p className="x-agt-note">{t("agentKeys.needsWriteKey")} <Go href={newKeyHref({ replace: live.id })}>{t("agentKeys.issueKey")}</Go></p>}
      {works && agent.writes && editors.length > 0 && edition.hasRoute("/reviews") && (
        <>
          <div className="x-agt-may">
            <span id={reviewId}>{s("others.write")}</span>
            <RadioGroup<string> labelledBy={reviewId} value={mode} disabled={!may || busy} onChange={(to) => { void run(reviewPlan(agent, to === "review")) }} options={[{ id: "direct", label: s("others.direct") }, { id: "review", label: s("others.review") }]} />
          </div>
          {mode !== "" && <p className="x-agt-note">{mode === "review" ? t("local.agent.editor_review.hint") : s("others.direct.hint")}</p>}
        </>
      )}
      {ask !== undefined && <div className="x-box x-agt-ask"><ConfirmFoot text={ask.text} danger={ask.danger} onConfirm={ask.go} onCancel={() => { setAsk(undefined) }} /></div>}
      <div className="x-sec"><h3 className="x-lab">{s("sec.spaces")}</h3></div>
      {agent.spaces === "all" ? <SpaceLines row={row} all={t("connections.allSpacesNew")} /> : (
        <ul className="x-agt-lines">
          {members.length === 0 && <li className="x-line"><span className="x-line-main">{t("agentKeys.noSpaces")}</span></li>}
          {members.map((item) => {
            const name = item.name ?? item.id
            const where = row.access.spaces === "all" ? undefined : row.access.spaces.find((one) => one.id === item.id)
            const own = item.role === "editor" || item.role === "viewer"
            const rooted = [where?.readRoot === undefined ? undefined : s("folder.read", { folder: where.readRoot }), where?.writeRoot === undefined ? undefined : s("folder.write", { folder: where.writeRoot })].filter((part) => part !== undefined)
            return (
              <li key={item.id}>
                <div className="x-line x-agt-space">
                  <span className="x-line-main">{name}</span>
                  {own && may ? select(s("role.of", { space: name }), item.role, ASSIGNABLE_ROLES.map((role) => ({ id: role, label: t(`agentKeys.role.${role}`) })), (role) => {
                    void run([{ kind: "member", principal_id: agent.principal_id, space_id: item.id, role: role === "editor" ? "editor" : "viewer", ...(item.write_mode === undefined ? {} : { write_mode: item.write_mode }) }])
                  }) : item.role !== undefined && <span className="x-line-side">{t(`agentKeys.role.${item.role}`)}</span>}
                  {own && may && item.write_mode !== undefined && (
                    <button type="button" className="x-link" aria-label={s("folders.of", { space: name })} aria-expanded={folders === item.id} onClick={() => { setFolders((now) => (now === item.id ? undefined : item.id)) }}>{s("folders")}</button>
                  )}
                  {own && may && <button type="button" className="x-link" aria-label={`${t("agentKeys.removeSpace")}: ${name}`} onClick={() => { remove(item) }}>{t("agentKeys.removeSpace")}</button>}
                </div>
                {(rooted.length > 0 || item.issue !== undefined) && (
                  <p className="x-agt-note">{[...rooted, ...(item.issue === undefined ? [] : [t(`agentKeys.issue.${item.issue}`)])].join(" · ")}</p>
                )}
                {folders === item.id && own && item.write_mode !== undefined && (
                  <FolderForm
                    readRoot={where?.readRoot} writeRoot={where?.writeRoot} onCancel={() => { setFolders(undefined) }}
                    save={async (roots) => {
                      await access.setMemberSettings(item.id, agent.principal_id, { role: item.role === "editor" ? "editor" : "viewer", write_mode: item.write_mode ?? "proposal", ...roots })
                      setFolders(undefined)
                      notify({ text: s("saved") })
                      onChanged()
                    }}
                  />
                )}
              </li>
            )
          })}
          {row.access.unread === true && <li className="x-line"><span className="x-line-main x-muted">{t("agents.spacesUnread")}</span></li>}
        </ul>
      )}
      {may && live !== undefined && members.some((item) => item.issue === "no_key") && <p className="x-agt-note">{t("agentKeys.needsKey")} <Go href={newKeyHref({ replace: live.id })}>{t("agentKeys.issueKey")}</Go></p>}
      {may && agent.spaces !== "all" && others.length > 0 && (
        <div className="x-agt-add">
          {select(t("agentKeys.addSpace"), adding, others.map((item) => ({ id: item.id, label: item.name })), setAdding, t("agentKeys.chooseSpace"))}
          <button type="button" className="x-button" data-size="small" disabled={busy || adding === ""} onClick={() => { const id = adding; setAdding(""); void run([addSpaceStep(agent, id)]) }}>{t("agentKeys.addSpaceAction")}</button>
          {adding !== "" && keysLimitSpaces(agent) && <p className="x-agt-note">{t("agentKeys.addSpaceNeedsKey")}</p>}
        </div>
      )}
    </>
  )
}

/** The folders an agent's reads and writes are held to in one Space. Both are sent: the call replaces the settings. */
function FolderForm({ readRoot, writeRoot, save, onCancel }: {
  readonly readRoot: string | undefined
  readonly writeRoot: string | undefined
  readonly save: (roots: { readonly read_root: string | null; readonly write_root: string | null }) => Promise<void>
  readonly onCancel: () => void
}) {
  const { t, language } = useI18n()
  const [reads, setReads] = useState(readRoot ?? "")
  const [writes, setWrites] = useState(writeRoot ?? "")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useMayLeave(() => reads !== (readRoot ?? "") || writes !== (writeRoot ?? ""))
  const base = useId()
  const outside = !writeRootInsideReadRoot(rootValue(reads), rootValue(writes))
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (outside || busy) return
    setBusy(true)
    setError("")
    try { await save({ read_root: rootValue(reads), write_root: rootValue(writes) }) } catch (failure) {
      setError(reasonOfError(failure, t, language))
      setBusy(false)
    }
  }
  return (
    <form className="x-agt-form" onSubmit={(event) => { void submit(event) }}>
      <label htmlFor={`${base}-r`}>{t("access.readRoot")}</label>
      <input id={`${base}-r`} value={reads} placeholder="/" spellCheck={false} autoComplete="off" onChange={(event) => { setReads(event.target.value) }} />
      <label htmlFor={`${base}-w`}>{t("access.writeRoot")}</label>
      <input id={`${base}-w`} value={writes} placeholder="/" spellCheck={false} autoComplete="off" aria-invalid={outside} aria-describedby={outside ? `${base}-e` : undefined} onChange={(event) => { setWrites(event.target.value) }} />
      {(outside || error !== "") && <p id={`${base}-e`} className="x-agt-bad" role="alert">{outside ? t("access.rootOutside") : error}</p>}
      <div className="x-agt-buttons">
        <button type="submit" className="x-button" data-size="small" disabled={outside || busy}>{t("access.save")}</button>
        <button type="button" className="x-button" data-size="small" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </form>
  )
}
