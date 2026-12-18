/**
 * Access to one Space: who is a member, with which role, how an agent's writes land (directly, or as proposals that
 * wait in Reviews) and which folders the member reads and writes. Opened from the Spaces page in both editions.
 *
 * Reading the list takes `knowledge:read`; changing it takes `knowledge:manage` and being the Space's owner, and the
 * panel says which of the two is missing instead of offering buttons that would be refused. The owner's own row is
 * fixed. A write folder outside the read folder is refused here before anything is sent (the engine refuses it too).
 *
 * Members are named, never shown by id: a team member by email, an agent by its newest key (`use-people.ts`); the id is
 * in the row's tooltip. A new member is picked from the people and agents the console knows.
 *
 * "Writes need review" is offered only where the edition has Reviews (`edition.hasRoute("/reviews")`): Mirabase Cloud
 * does not yet admit the proposal routes to a console session, so proposals made there could not be decided in the
 * console. A membership that already says so keeps the option, so it can be changed back.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"

import { edition } from "#edition"
import {
  ASSIGNABLE_ROLES, createAccessApi, rootValue, WRITE_MODES, writeRootInsideReadRoot,
  type MemberSettings, type SpaceMember, type WriteMode,
} from "../access-api.ts"
import type { Api, Capability, Space } from "../api.ts"
import { useI18n, type MessageKey } from "../i18n.ts"
import type { Directory, Owner } from "../key-owners.ts"
import { Picker } from "../picker.tsx"
import { ActionsHeader, ConfirmButton, CopyButton, ErrorNote, PagePending, useErrorText } from "../ui.tsx"
import { useDirectory } from "../use-people.ts"
import { NAME_MARK, Named } from "./KeyScope.tsx"

/** Why this caller cannot change the Space's members, or `undefined` when it can. Unknown capabilities: the engine decides. */
export function accessEditBlock(capabilities: readonly Capability[] | undefined, space: Pick<Space, "access_role">): MessageKey | undefined {
  if (capabilities !== undefined && !capabilities.includes("knowledge:manage")) return "access.needManage"
  return space.access_role === "owner" ? undefined : "access.notOwner"
}

/** The write modes this edition offers; `current` stays offered so an existing membership can be shown and changed. */
export function offeredWriteModes(reviews: boolean, current?: WriteMode): readonly WriteMode[] {
  return reviews || current === "proposal" ? WRITE_MODES : ["direct"]
}

type Draft = { readonly principalId: string; readonly role: MemberSettings["role"]; readonly writeMode: WriteMode; readonly readRoot: string; readonly writeRoot: string }

function draftOf(member: SpaceMember | undefined, reviews: boolean): Draft {
  return {
    principalId: member?.principal_id ?? "",
    role: member?.role === "editor" ? "editor" : "viewer",
    writeMode: member?.write_mode ?? (reviews ? "proposal" : "direct"),
    readRoot: member?.read_root ?? "",
    writeRoot: member?.write_root ?? "",
  }
}

/** A member's visible name: the person's email, the agent's name, or "Unknown member". */
function ownerName(owner: Owner | undefined, t: (key: MessageKey) => string): string {
  return owner?.name ?? (owner?.kind === "person" ? t("access.kind.person") : owner?.kind === "agent" ? t("access.kind.agent") : t("access.unknown"))
}

function MemberForm({ member, directory, taken, onSave, onCancel }: {
  /** The membership being edited; `undefined` adds one. */
  readonly member: SpaceMember | undefined
  readonly directory: Directory
  /** Principals that are members already: not offered when adding. */
  readonly taken: ReadonlySet<string>
  readonly onSave: (principalId: string, settings: MemberSettings) => Promise<void>
  readonly onCancel: () => void
}) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const reviews = edition.hasRoute("/reviews")
  const [draft, setDraft] = useState<Draft>(() => draftOf(member, reviews))
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const readRoot = rootValue(draft.readRoot)
  const writes = draft.role === "editor"
  // A Viewer does not write: no write folder is kept for it.
  const writeRoot = writes ? rootValue(draft.writeRoot) : null
  const principalMissing = draft.principalId.trim() === ""
  const outside = !writeRootInsideReadRoot(readRoot, writeRoot)
  const modes = offeredWriteModes(reviews, member?.write_mode)
  const candidates = directory.all.filter((owner) => !taken.has(owner.id))
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    // Editing starts at the form's title (the row's button is further down); adding starts at the picker.
    if (member !== undefined) title.current?.focus({ preventScroll: true })
    title.current?.scrollIntoView?.({ block: "nearest" })
  }, [member])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (principalMissing || outside) return
    setBusy(true)
    setError("")
    try {
      await onSave(draft.principalId.trim(), { role: draft.role, write_mode: draft.writeMode, read_root: readRoot, write_root: writeRoot })
    } catch (caught) {
      setError(errorText(caught))
      setBusy(false)
    }
  }
  return (
    <form className="panel stack" noValidate onSubmit={(event) => { void submit(event) }}>
      <h2 ref={title} tabIndex={-1}>
        {member === undefined
          ? t("access.addTitle")
          : <Named text={t("access.editTitle", { name: NAME_MARK })} name={ownerName(directory.get(member.principal_id), t)} />}
      </h2>
      {member === undefined && (
        <div className="field">
          <span>{t("access.principal")}</span>
          <Picker
            className="access-principal" label={t("access.principal")}
            options={[
              { value: "", label: t("access.choose") },
              ...candidates.map((owner) => ({
                value: owner.id, label: ownerName(owner, t),
                // Never the raw principal id as text: an owner of unknown kind reads "Unknown".
                hint: owner.self ? t("access.you") : owner.kind === "agent" ? t("access.kind.agent") : owner.kind === "person" ? t("access.kind.person") : t("common.unknown"),
              })),
            ]}
            value={draft.principalId} onChange={(value) => { setDraft({ ...draft, principalId: value }) }}
          />
          {candidates.length === 0 && <span className="muted small">{t("access.noCandidates")}</span>}
          {checked && principalMissing && <span className="field-error" role="alert">{t("access.principalRequired")}</span>}
        </div>
      )}
      <div className="field">
        <span>{t("access.role")}</span>
        <Picker
          className="access-role" label={t("access.role")}
          options={ASSIGNABLE_ROLES.map((role) => ({ value: role, label: t(`spaces.role.${role}`) }))}
          value={draft.role} onChange={(value) => { setDraft({ ...draft, role: value }) }}
        />
      </div>
      {writes && modes.length > 1 && (
        <div className="field">
          <span>{t("access.writeMode")}</span>
          <Picker
            className="access-write-mode" label={t("access.writeMode")}
            options={modes.map((mode) => ({ value: mode, label: t(`access.writeMode.${mode}`) }))}
            value={draft.writeMode} onChange={(value) => { setDraft({ ...draft, writeMode: value }) }}
          />
          <span className="muted small wraps">{t("access.writeModeHint")}</span>
        </div>
      )}
      <label className="field">
        <span>{t("access.readRoot")}</span>
        <input name="read_root" spellCheck={false} autoComplete="off" value={draft.readRoot} onChange={(event) => { setDraft({ ...draft, readRoot: event.target.value }) }} />
      </label>
      {writes && (
        <label className="field">
          <span>{t("access.writeRoot")}</span>
          <input
            name="write_root" spellCheck={false} autoComplete="off" value={draft.writeRoot} aria-invalid={checked && outside}
            onChange={(event) => { setDraft({ ...draft, writeRoot: event.target.value }) }}
          />
          {checked && outside && <span className="field-error" role="alert">{t("access.rootOutside")}</span>}
        </label>
      )}
      <ErrorNote>{error}</ErrorNote>
      <div className="row">
        <button type="submit" className="button button-primary" disabled={busy}>{t("access.save")}</button>
        <button type="button" className="button button-quiet" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </form>
  )
}

/** The member cell: the name, whether it is a person or an agent, "You" for the caller; the id in the tooltip. */
function MemberName({ id, owner }: { readonly id: string; readonly owner: Owner | undefined }) {
  const { t } = useI18n()
  return (
    <>
      <strong title={id}>{ownerName(owner, t)}</strong>
      {owner?.self === true && <span className="badge">{t("access.you")}</span>}
      {owner !== undefined && owner.kind !== "unknown" && owner.name !== undefined && (
        <div className="muted small">{t(owner.kind === "agent" ? "access.kind.agent" : "access.kind.person")}</div>
      )}
      {(owner === undefined || owner.kind === "unknown") && <div><CopyButton value={id} label={t("access.copyId")} /></div>}
    </>
  )
}

export function SpaceAccess({ api, space, capabilities, self, onClose }: {
  readonly api: Api
  readonly space: Space
  readonly capabilities: readonly Capability[] | undefined
  /** The caller's principal, marked "You". */
  readonly self?: string | undefined
  readonly onClose: () => void
}) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const [members, setMembers] = useState<readonly SpaceMember[] | undefined>(undefined)
  const [error, setError] = useState("")
  const [editing, setEditing] = useState<{ readonly member: SpaceMember | undefined } | undefined>(undefined)
  const round = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const blocked = accessEditBlock(capabilities, space)
  const { directory } = useDirectory(api, self)

  // Opened from a row further down: bring the panel into view and start at its title.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView?.({ block: "nearest" })
  }, [])

  const load = useCallback(async () => {
    const mine = round.current + 1
    round.current = mine
    try {
      const list = await createAccessApi(api).members(space.id)
      if (round.current !== mine) return
      setError("")
      setMembers(list.items)
    } catch (caught) {
      if (round.current === mine) setError(errorText(caught))
    }
  }, [api, errorText, space.id])
  useEffect(() => { void load() }, [load])

  const save = async (principalId: string, settings: MemberSettings) => {
    await createAccessApi(api).setMemberSettings(space.id, principalId, settings)
    setEditing(undefined)
    await load()
  }
  const remove = async (principalId: string) => {
    try {
      await createAccessApi(api).removeMember(space.id, principalId)
    } catch (caught) {
      setError(errorText(caught))
    }
    await load()
  }
  const failed = members === undefined && error !== ""

  return (
    <section className="panel stack" aria-label={t("access.title", { name: space.name })} data-space-access={space.id}>
      <h2 ref={heading} tabIndex={-1}><Named text={t("access.title", { name: NAME_MARK })} name={space.name} /></h2>
      <p className="muted">{t("access.subtitle")}</p>
      {blocked !== undefined && <p className="note" role="status">{t(blocked)}</p>}
      <ErrorNote>{error}</ErrorNote>
      {failed && (
        <div className="row">
          <button type="button" className="button button-quiet" onClick={() => { void load() }}>{t("common.retry")}</button>
        </div>
      )}
      {editing !== undefined && (
        <MemberForm
          key={editing.member?.principal_id ?? "new"} member={editing.member} directory={directory}
          taken={new Set((members ?? []).map((member) => member.principal_id))}
          onSave={save}
          onCancel={() => {
            const back = editing.member === undefined ? "access-add" : `access-edit-${editing.member.principal_id}`
            setEditing(undefined)
            requestAnimationFrame(() => { document.getElementById(back)?.focus() })
          }}
        />
      )}
      {members === undefined && error === "" && <PagePending rows={2} />}
      {members !== undefined && (
        <div className="table-wrap table-cards">
          <table>
            <thead>
              <tr>
                <th>{t("access.col.member")}</th>
                <th>{t("access.col.role")}</th>
                <th>{t("access.col.writeMode")}</th>
                <th>{t("access.col.readRoot")}</th>
                <th>{t("access.col.writeRoot")}</th>
                <ActionsHeader />
              </tr>
            </thead>
            <tbody>
              {members.map((member) => {
                // A Viewer does not write: its write mode and write folder say nothing.
                const writes = member.role !== "viewer"
                const readFolder = member.read_root === undefined ? t("access.wholeSpace") : <code>{member.read_root}</code>
                return (
                  <tr key={member.principal_id} data-member={member.principal_id}>
                    <td className="cell-title"><MemberName id={member.principal_id} owner={directory.get(member.principal_id)} /></td>
                    <td className="cell-badge" data-label={t("access.col.role")}>{t(`spaces.role.${member.role}`)}</td>
                    <td data-label={t("access.col.writeMode")}>{writes ? t(`access.writeMode.${member.write_mode}`) : "–"}</td>
                    <td data-label={t("access.col.readRoot")}>{readFolder}</td>
                    <td data-label={t("access.col.writeRoot")}>{!writes ? "–" : member.write_root === undefined ? readFolder : <code>{member.write_root}</code>}</td>
                    <td className="actions">
                      {member.role !== "owner" && blocked === undefined && (
                        <span className="actions-row">
                          <button
                            type="button" id={`access-edit-${member.principal_id}`} className="button button-small button-quiet"
                            onClick={() => { setEditing({ member }) }}
                          >
                            {t("access.edit")}
                          </button>
                          <ConfirmButton label={t("access.remove")} confirmLabel={t("access.confirmRemove")} consequence={t("access.removeNote")} danger onConfirm={() => remove(member.principal_id)} />
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing === undefined && (
        <div className="row">
          {blocked === undefined && !failed && (
            <button type="button" id="access-add" className="button button-primary" onClick={() => { setEditing({ member: undefined }) }}>{t("access.add")}</button>
          )}
          <button type="button" className="button button-quiet" onClick={onClose}>{t("common.close")}</button>
        </div>
      )}
    </section>
  )
}
