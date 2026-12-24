import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react"

import { ConfirmPanel, NoticeBar, useCapabilities, type Notice } from "../actions.tsx"
import { managesTeam, type Api, type Session, type Space } from "../api.ts"
import { permissionsFor } from "../deletion.ts"
import { lookup, useI18n } from "../i18n.ts"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { navigateTo } from "../nav.ts"
import { formatBytes } from "../snippets.ts"
import { useSpaceFigures } from "../space-figures.ts"
import { loadSpaces, setCurrentSpace } from "../space-store.ts"
import { tallyText } from "../tally.ts"
import { SpaceAccess } from "./SpaceAccess.tsx"
import { NAME_MARK, Named } from "./KeyScope.tsx"
import { ActionsHeader, CopyButton, ErrorNote, formatDate, formatTimestamp, ListFooter, PageHeader, PagePending, Skeleton, StateBlock, useErrorText, usePagedList } from "../ui.tsx"

/** The default Space first, then by name. */
export function sortSpaces(spaces: readonly Space[]): readonly Space[] {
  return [...spaces].sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name))
}

/** The New Space form, and the same form to rename a Space or change its description (`space`). */
function SpaceForm({ space, onSaved, onCancel, save }: {
  readonly space: Space | undefined
  readonly save: (name: string, description: string) => Promise<Space>
  readonly onSaved: (space: Space) => void
  readonly onCancel: () => void
}) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const [name, setName] = useState(space?.name ?? "")
  const [description, setDescription] = useState(space?.description ?? "")
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const form = useRef<HTMLFormElement>(null)
  const nameMissing = name.trim() === ""
  // Opened from a row further down: bring the form into view (the name field takes focus itself).
  useEffect(() => { form.current?.scrollIntoView?.({ block: "nearest" }) }, [])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    // The button always works; what is missing is said after the first try, as on the Keys form.
    setChecked(true)
    if (nameMissing) {
      form.current?.querySelector<HTMLInputElement>('input[name="name"]')?.focus()
      return
    }
    setBusy(true)
    setError("")
    try {
      onSaved(await save(name.trim(), description.trim()))
    } catch (caught) {
      setError(errorText(caught))
      setBusy(false)
    }
  }
  return (
    <form className="panel stack" ref={form} noValidate onSubmit={(event) => { void submit(event) }}>
      <h2>{space === undefined ? t("spaces.new") : <Named text={t("spaces.editTitle", { name: NAME_MARK })} name={space.name} />}</h2>
      <label className="field">
        <span>{t("common.name")}</span>
        <input
          name="name" required autoFocus maxLength={512} value={name}
          aria-invalid={checked && nameMissing} aria-describedby={checked && nameMissing ? "space-name-error" : undefined}
          onChange={(event) => { setName(event.target.value) }}
        />
        {checked && nameMissing && <span className="field-error" id="space-name-error" role="alert">{t("spaces.nameRequired")}</span>}
      </label>
      <label className="field">
        <span>{t("spaces.description")}</span>
        <input name="description" maxLength={4096} value={description} onChange={(event) => { setDescription(event.target.value) }} />
      </label>
      <ErrorNote>{error}</ErrorNote>
      <div className="row">
        <button type="submit" className="button button-primary" disabled={busy}>{space === undefined ? t("spaces.create") : t("spaces.save")}</button>
        <button type="button" className="button button-quiet" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </form>
  )
}

/** Moves focus to an element once the next frame is drawn (it may only now appear again). */
function focusLater(target: HTMLElement | null | undefined): void {
  requestAnimationFrame(() => { if (target?.isConnected === true) target.focus() })
}

export function Spaces({ api, session }: {
  readonly api: Api
  /** Whose console this is. Without it (a caller that only lists Spaces) the access action is not offered. */
  readonly session?: (Pick<Session, "role"> & Partial<Pick<Session, "principal_id">>) | undefined
}) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const load = useCallback((cursor?: string) => api.listSpaces(cursor), [api])
  const list = usePagedList(load)
  /** The open form: a new Space, or the details of one. */
  const [form, setForm] = useState<{ readonly space: Space | undefined; readonly trigger: HTMLElement | null } | undefined>(undefined)
  const capabilities = useCapabilities(api)
  const [deleting, setDeleting] = useState<{ readonly space: Space; readonly trigger: HTMLElement | null } | undefined>(undefined)
  const [deleteError, setDeleteError] = useState("")
  const [notice, setNotice] = useState<Notice | undefined>(undefined)
  // Who is in a Space and what they may do there (`SpaceAccess.tsx`): for those who administer the tenant. On
  // Mirabase Cloud that is the team's Owner and Admins; a Member does not see the action.
  const [access, setAccess] = useState<{ readonly space: Space; readonly trigger: HTMLElement | null } | undefined>(undefined)
  const managesAccess = session !== undefined && managesTeam(session)
  // Creating, renaming and deleting a Space need `knowledge:manage`. Until the capabilities are read, the role decides
  // (a Member has no `knowledge:manage` unless it was granted), so the header action does not appear or vanish later.
  const member = session !== undefined && !managesTeam(session)
  const edits = capabilities === undefined ? !member : capabilities.includes("knowledge:manage")
  const closeNotice = useCallback(() => { setNotice(undefined) }, [])
  /** 删成功了：那一行要消失，焦点交给正文，不回到它的按钮。 */
  const removed = useRef(false)
  const spaces = useMemo(() => sortSpaces(list.items), [list.items])
  // What each Space holds: its files and its storage, read once per list (`space-figures.ts`).
  const spaceIds = useMemo(() => spaces.map((space) => space.id), [spaces])
  const figures = useSpaceFigures(api, spaceIds)
  const figure = <T,>(value: T | undefined, format: (value: T) => string) => figures === undefined
    ? <Skeleton width={48} height={14} />
    : value === undefined ? <span className="muted" title={t("spaces.figureUnknown")}>—</span> : format(value)

  /** The other pages' Space picker (`space-store.ts`) keeps a copy: read it again after every change. */
  const refreshStore = () => { loadSpaces(api, { force: true }).catch(() => undefined) }

  /** 删整个 Space：要输入它的名称才能确认，不可撤销。删掉之后焦点回到页面标题，那一行已经没了。 */
  const remove = async (space: Space) => {
    setDeleteError("")
    try {
      const result = await api.deleteSpace(space.id)
      removed.current = true
      setDeleting(undefined)
      list.reload()
      // A deleted current Space falls back to the default one when the store reads the list again.
      refreshStore()
      setNotice({ text: t("spaces.deleted", { name: space.name, n: result.entries }) })
    } catch (caught) {
      setDeleteError(errorText(caught))
    }
  }

  const save = async (name: string, description: string): Promise<Space> => {
    const space = form?.space
    if (space === undefined) return api.createSpace(name, description === "" ? undefined : description)
    const change = {
      ...(name === space.name ? {} : { name }),
      ...(description === (space.description ?? "") ? {} : { description: description === "" ? null : description }),
    }
    // Nothing changed: the engine refuses an empty update (422), so Save just closes the form.
    if (Object.keys(change).length === 0) return space
    return api.updateSpace(space.id, change)
  }
  const saved = (space: Space) => {
    const created = form?.space === undefined
    const trigger = form?.trigger
    setForm(undefined)
    list.reload()
    refreshStore()
    if (created) {
      // The new Space becomes the one every page shows, so "Open files" opens it.
      setCurrentSpace(space.id)
      setNotice({ text: t("spaces.created", { name: space.name }), next: <NextLink href="/files">{t("spaces.openFiles")}</NextLink> })
    } else {
      setNotice({ text: t("spaces.saved", { name: space.name }) })
      focusLater(trigger)
    }
  }
  const openFiles = (space: Space) => (event: MouseEvent<HTMLAnchorElement>) => {
    setCurrentSpace(space.id)
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigateTo("/files")
    scrollTo(0, 0)
  }

  const panelOpen = form !== undefined || access !== undefined
  const firstLoad = list.loading && list.items.length === 0 && list.error === ""

  return (
    <>
      <PageHeader
        route="/spaces"
        // While a form or the access panel is open, the header has no action: one primary per area.
        action={!panelOpen && edits && (
          <button type="button" id="spaces-new" className="button button-primary" onClick={(event) => { setForm({ space: undefined, trigger: event.currentTarget }) }}>{t("spaces.new")}</button>
        )}
      />
      {/* A primary that can never run is not drawn; one line says why. */}
      {!edits && <p className="muted small" id="spaces-need-manage">{t("spaces.needManage")}</p>}
      {form !== undefined && (
        <SpaceForm
          key={form.space?.id ?? "new"} space={form.space} save={save} onSaved={saved}
          onCancel={() => {
            const trigger = form.space === undefined ? undefined : form.trigger
            setForm(undefined)
            focusLater(trigger ?? document.getElementById("spaces-new"))
          }}
        />
      )}
      {deleting !== undefined && (
        <ConfirmPanel
          danger
          key={deleting.space.id}
          title={t("spaces.deleteTitle", { name: deleting.space.name })}
          confirmLabel={t("spaces.delete")}
          returnTo={() => (removed.current ? null : deleting.trigger)}
          typeToConfirm={deleting.space.name}
          typeLabel={t("spaces.typeName")}
          onCancel={() => { setDeleting(undefined) }}
          onConfirm={() => remove(deleting.space)}
        >
          <p>{t("spaces.deleteBody")}</p>
          <p><strong>{t("trash.irreversible")}</strong></p>
          <ErrorNote>{deleteError}</ErrorNote>
        </ConfirmPanel>
      )}
      {access !== undefined && (
        <SpaceAccess
          key={access.space.id} api={api} space={access.space} capabilities={capabilities} self={session?.principal_id}
          onClose={() => {
            const trigger = access.trigger
            setAccess(undefined)
            focusLater(trigger)
          }}
        />
      )}
      {firstLoad && <PagePending rows={3} />}
      {list.items.length === 0 && !list.loading && list.error === "" && !list.hasMore && (
        member
          ? <StateBlock title={t("spaces.empty.memberTitle")}>{t("spaces.empty.memberBody")}</StateBlock>
          : <StateBlock title={t("spaces.empty.title")}>{t("spaces.empty.body")}</StateBlock>
      )}
      {spaces.length > 0 && (
        <div className="table-wrap table-cards space-table">
          <table>
            <thead>
              <tr>
                <th>{t("common.name")}</th>
                <th>{t("spaces.role")}</th>
                <th className="num">{t("spaces.files")}</th>
                <th className="num">{t("spaces.storage")}</th>
                <th>{t("common.created")}</th>
                <ActionsHeader />
              </tr>
            </thead>
            <tbody>
              {spaces.map((space) => {
                const reason = permissionsFor(capabilities, space).deleteSpace
                return (
                  <tr key={space.id}>
                    <td className="cell-title">
                      <a className="space-open" href="/files" title={t("spaces.openName", { name: space.name })} onClick={openFiles(space)}>{space.name}</a>
                      {space.is_default && <span className="badge badge-active">{t("spaces.default")}</span>}
                      {/* 说明是用户写的，多长都有可能：让它折行，不然整张表被最长的那句撑宽，右边的列要横向滚动才看得见。 */}
                      {space.description !== undefined && <div className="muted small prose">{space.description}</div>}
                    </td>
                    <td className="cell-badge">{lookup(language, `spaces.role.${space.access_role}`, space.access_role)}</td>
                    <td className="num nowrap" data-label={t("spaces.files")}>{figure(figures?.get(space.id)?.files, (tally) => tallyText(tally, language))}</td>
                    <td className="num nowrap" data-label={t("spaces.storage")}>{figure(figures?.get(space.id)?.storageBytes, (n) => formatBytes(n, language))}</td>
                    <td className="nowrap" data-label={t("common.created")}>
                      <time dateTime={space.created_at} title={formatTimestamp(space.created_at, language)}>{formatDate(space.created_at, language)}</time>
                    </td>
                    <td className="actions">
                      <span className="actions-row">
                        {edits && (
                          <button
                            type="button" className="button button-small button-quiet"
                            onClick={(event) => { setAccess(undefined); setForm({ space, trigger: event.currentTarget }) }}
                          >
                            {t("spaces.edit")}
                          </button>
                        )}
                        {managesAccess && (
                          <button
                            type="button" className="button button-small button-quiet"
                            onClick={(event) => { setForm(undefined); setAccess({ space, trigger: event.currentTarget }) }}
                          >
                            {t("spaces.access")}
                          </button>
                        )}
                        {/* The id only as a copy button named for it, never as primary text. */}
                        <CopyButton value={space.id} label={t("spaces.copyId")} />
                        {/* Without `knowledge:manage` no Space can be deleted: the line under the header says so once. */}
                        {edits && (
                          <button
                            type="button" className="button button-small button-danger-quiet" disabled={reason !== undefined}
                            aria-describedby={reason === undefined ? undefined : `space-perm-${space.id}`}
                            onClick={(event) => { removed.current = false; setDeleteError(""); setDeleting({ space, trigger: event.currentTarget }) }}
                          >
                            {t("spaces.delete")}
                          </button>
                        )}
                      </span>
                      {edits && reason !== undefined && <div id={`space-perm-${space.id}`} className="muted small">{t(reason)}</div>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {!firstLoad && <ListFooter list={list} />}
      <NoticeBar notice={notice} onClose={closeNotice} />
    </>
  )
}
