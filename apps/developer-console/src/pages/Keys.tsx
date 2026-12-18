import { Fragment, useCallback, useEffect, useMemo, useState } from "react"

import { edition } from "#edition"
import { isAwaitingApproval, KEY_REVEAL_FEATURE, managesTeam, type Api, type ApiKey, type IssuedKey, type Session, type Space } from "../api.ts"
import { useI18n } from "../i18n.ts"
import { keyActions, type Directory, type KeyActions } from "../key-owners.ts"
import { scopeLines, scopeText } from "../metadata-scope.ts"
import { NextLink } from "../modules/kit/AppLink.tsx"
import {
  ActionsHeader, capabilityNames, ConfirmButton, DocsLink, ErrorNote, formatAge, formatDate, formatTimestamp, ListFooter, PageHeader,
  PagePending, Rich, StateBlock, useErrorText, usePagedList,
} from "../ui.tsx"
import { Disclosure } from "../layers/Disclosure.tsx"
import { useDirectory } from "../use-people.ts"
import { KeyForm, ShownKey, TokenReveal } from "./KeyPanels.tsx"
import { KeyDetail, NAME_MARK, Named, statusOf } from "./KeyScope.tsx"

type Editing = { readonly kind: "closed" } | { readonly kind: "new" } | { readonly kind: "narrow"; readonly key: ApiKey }
type Revealed = { readonly issued: IssuedKey; readonly replaces?: ApiKey; readonly rotated?: ApiKey; readonly revokedOld?: boolean }
/** The row action waiting for its confirmation: a note under the row says what it does. */
type Armed = { readonly id: string; readonly action: "rotate" | "revoke" }

/** A key without a copy to show again that rotation would give one: rotating it is offered as "Reissue". */
export function needsReissue(key: ApiKey): boolean {
  return key.reveal_unavailable === "not_sealed" || key.reveal_unavailable === "seal_key_retired"
}

/**
 * The deployment keeps copies of keys to show again: its discovery document says so (`key_reveal`), or, for an engine
 * from before that entry, some listed key has a copy or could get one by rotation.
 */
export function revealOffered(keys: readonly ApiKey[], advertised = false): boolean {
  return advertised || keys.some((key) => key.revealable === true || key.reveal_unavailable === "opted_out" || needsReissue(key))
}

async function allSpaces(api: Api): Promise<readonly Space[]> {
  const spaces: Space[] = []
  let cursor: string | undefined
  do {
    const page = await api.listSpaces(cursor)
    spaces.push(...page.data)
    cursor = page.next_cursor
  } while (cursor !== undefined)
  return spaces
}

/** Active keys first, then the newest first. */
export function sortKeys(keys: readonly ApiKey[]): readonly ApiKey[] {
  return [...keys].sort((a, b) => Number(statusOf(a) !== "active") - Number(statusOf(b) !== "active") || b.created_at.localeCompare(a.created_at))
}

/** Who a key belongs to: "You", a team member's email, or "Agent" (with the agent's name when it differs from the key's). */
function BelongsTo({ apiKey, owners }: { readonly apiKey: ApiKey; readonly owners: Directory | undefined }) {
  const { t } = useI18n()
  const owner = owners?.get(apiKey.principal_id)
  if (owner === undefined) return <span className="muted">–</span>
  if (owner.self) return <span className="badge">{t("keys.owner.you")}</span>
  if (owner.kind === "person") {
    return <span className="email" title={owner.name}>{owner.name ?? t("keys.owner.person")}</span>
  }
  if (owner.kind === "agent") {
    return (
      <span>
        {t("keys.owner.agent")}
        {owner.name !== undefined && owner.name !== apiKey.name && <span className="muted"> · <span title={owner.name}>{owner.name}</span></span>}
      </span>
    )
  }
  return <span className="muted">{t("keys.owner.unknown")}</span>
}

/**
 * The API key table. It only displays: data and actions come from outside, so tests can render it directly.
 * `armed`: the row action waiting for confirmation; a note under that row says what it does. `locked`: a new key's
 * secret is still on the page, so the actions that would make another secret (issue a restricted key, rotate) are
 * disabled and the secret shown only once is not replaced.
 * `actionsOf`: which actions the caller may take on a key (`keyActions`); every action when not given.
 */
export function KeyTable({ keys, spaces = [], owners, actionsOf, openId, armed, locked = false, onOpen, onNarrow, onShow, onRotate, onRevoke, onArmed }: {
  readonly keys: readonly ApiKey[]
  readonly spaces?: readonly Space[]
  readonly owners?: Directory | undefined
  readonly actionsOf?: ((key: ApiKey) => KeyActions) | undefined
  readonly openId?: string | undefined
  readonly armed?: Armed | undefined
  readonly locked?: boolean
  readonly onOpen: (id: string | undefined) => void
  readonly onNarrow: (key: ApiKey) => void
  /** Show the key again: offered on keys whose view says `revealable`. */
  readonly onShow?: ((key: ApiKey) => Promise<void>) | undefined
  readonly onRotate: (key: ApiKey) => Promise<void>
  readonly onRevoke: (key: ApiKey) => Promise<void>
  readonly onArmed: (key: ApiKey, action: Armed["action"], armed: boolean) => void
}) {
  const { t, language } = useI18n()
  const columns = 7
  return (
    <div className="table-wrap table-cards key-table">
      <table>
        <thead>
          <tr>
            {/* Fixed column widths (styles.css, "keys: fixed columns"): showing revoked and expired keys adds rows without
                moving the columns. */}
            <th className="col-name">{t("common.name")}</th>
            <th className="col-owner">{t("keys.belongsTo")}</th>
            <th className="col-access">
              <div className="th-help">
                {t("keys.access")}
                <Disclosure help label={t("keys.access.help")} className="help-pop">
                  <p>{t("keys.access.help.capabilities")}</p>
                  <p>{t("keys.access.help.spaces")}</p>
                  <p>{t("keys.access.help.scope")} <DocsLink path="/authentication">{t("common.readDocs")}</DocsLink></p>
                </Disclosure>
              </div>
            </th>
            <th className="col-status">{t("keys.status")}</th>
            <th className="col-used">{t("keys.lastUsed")}</th>
            <th className="col-created">{t("common.created")}</th>
            <ActionsHeader />
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => {
            const status = statusOf(key)
            const open = openId === key.id
            const allowed = actionsOf?.(key) ?? { reissue: true, revoke: true }
            // The armed action's consequence, in a row of its own under this one: in the actions cell it would widen it.
            const note = status !== "active" || armed?.id !== key.id
              ? undefined
              : armed.action === "revoke"
                ? t("keys.revokeNote")
                : key.metadata_scope === undefined ? t("keys.rotateNote") : `${t("keys.rotateNote")} ${t("keys.rotateKeepsScope")}`
            return (
              <Fragment key={key.id}>
                <tr className={[status !== "active" ? "row-faded" : "", note !== undefined || open ? "has-note" : ""].filter(Boolean).join(" ")}>
                  <td className="cell-title">
                    <button
                      type="button" className="key-open" id={`key-open-${key.id}`} aria-label={t("keys.open", { name: key.name })}
                      aria-expanded={open} aria-controls={open ? `key-detail-${key.id}` : undefined}
                      onClick={() => { onOpen(open ? undefined : key.id) }}
                    >
                      {key.name}
                    </button>
                    <code className="capability">{key.prefix}…</code>
                  </td>
                  <td className="cell-owner" data-label={t("keys.belongsTo")}><BelongsTo apiKey={key} owners={owners} /></td>
                  <td className="cell-access" data-label={t("keys.access")}>
                    <div className="wraps">{capabilityNames(key.capabilities, language, t)}</div>
                    <div className="muted small">
                      {key.allowed_space_ids === undefined
                        ? t("keys.allSpaces")
                        : t("keys.spaces", { count: key.allowed_space_ids.length })}
                    </div>
                    {key.metadata_scope !== undefined && (
                      // 范围可以有八个键、每个八个值：这一格最多放三行，放不下的截断，完整的在悬停提示和详情里。
                      <div className="small scope-line" title={scopeLines(key.metadata_scope).join("\n")}>
                        {t("keys.scopeLine", { scope: scopeText(key.metadata_scope) })}
                      </div>
                    )}
                  </td>
                  <td className="cell-badge">
                    <span className={`badge badge-${status}`}>{t(`keys.${status}`)}</span>
                    {status === "active" && key.expires_at !== undefined && (
                      <div className="muted small" title={formatTimestamp(key.expires_at, language)}>{t("keys.expires", { date: formatDate(key.expires_at, language) })}</div>
                    )}
                    {status === "revoked" && key.revoked_at !== undefined && (
                      <div className="muted small" title={formatTimestamp(key.revoked_at, language)}>{t("keys.revokedOn", { date: formatDate(key.revoked_at, language) })}</div>
                    )}
                    {status === "active" && needsReissue(key) && <div className="muted small">{t("keys.reissueHint")}</div>}
                  </td>
                  <td className="nowrap col-used" data-label={t("keys.lastUsed")}>
                    {key.last_used_at === undefined
                      ? <span className="muted">{t("keys.neverUsed")}</span>
                      : <time dateTime={key.last_used_at} title={formatTimestamp(key.last_used_at, language)}>{formatAge(key.last_used_at, language, t)}</time>}
                  </td>
                  <td className="nowrap col-created" data-label={t("common.created")}>
                    <time dateTime={key.created_at} title={formatTimestamp(key.created_at, language)}>{formatDate(key.created_at, language)}</time>
                  </td>
                  <td className="actions">
                    {status === "active" && (allowed.reissue || allowed.revoke) && (
                      <span className="actions-row">
                        {allowed.reissue && onShow !== undefined && key.revealable === true && (
                          <button
                            type="button"
                            className="button button-quiet button-small"
                            disabled={locked}
                            onClick={() => { void onShow(key) }}
                          >
                            {t("keys.show")}
                          </button>
                        )}
                        {allowed.reissue && (
                          <>
                            <button
                              type="button" id={`key-narrow-${key.id}`}
                              className="button button-quiet button-small"
                              disabled={locked}
                              onClick={() => { onNarrow(key) }}
                            >
                              {t("keys.narrow")}
                            </button>
                            {/* Rotate revokes the old key at once: its confirmation is a danger action, as Revoke's is. A key
                                without a copy to show again is offered the same action as "Reissue". */}
                            <ConfirmButton
                              danger
                              label={t(needsReissue(key) ? "keys.reissue" : "keys.rotate")}
                              confirmLabel={t(needsReissue(key) ? "keys.confirmReissue" : "keys.confirmRotate")}
                              disabled={locked}
                              onConfirm={() => onRotate(key)}
                              onArmedChange={(on) => { onArmed(key, "rotate", on) }}
                            />
                          </>
                        )}
                        {allowed.revoke && (
                          <ConfirmButton
                            danger label={t("keys.revoke")} confirmLabel={t("common.confirmRevoke")} onConfirm={() => onRevoke(key)}
                            onArmedChange={(on) => { onArmed(key, "revoke", on) }}
                          />
                        )}
                      </span>
                    )}
                    {/* An active key this role may not change says why its row has no buttons. */}
                    {status === "active" && !allowed.reissue && !allowed.revoke && <span className="muted small">{t("keys.managedByOwner")}</span>}
                  </td>
                </tr>
                {note !== undefined && (
                  <tr className={open ? "row-note has-note" : "row-note"}><td colSpan={columns}><div className="muted small" role="status">{note}</div></td></tr>
                )}
                {open && (
                  <tr className="row-detail">
                    <td colSpan={columns}>
                      <KeyDetail
                        apiKey={key} spaces={spaces}
                        onClose={() => {
                          onOpen(undefined)
                          // 收起后焦点回到打开它的那个名称上。
                          document.getElementById(`key-open-${key.id}`)?.focus()
                        }}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/**
 * API keys. Listing, issuing, rotating and revoking keys is an administrator's: for anyone else (a Member on Mirabase
 * Cloud, where the sidebar does not list this page; locally, a key that is narrowed or belongs to an agent) the page
 * says so and offers none of it, since the engine would refuse each request with 403.
 */
export function Keys({ api, session }: { readonly api: Api; readonly session: Session }) {
  const { t } = useI18n()
  if (!managesTeam(session)) {
    return (
      <>
        <PageHeader route="/keys" />
        <p className="note"><Rich text={t(edition.name === "local" ? "keys.adminOnly.local" : "keys.adminOnly")} /></p>
      </>
    )
  }
  return <ManagedKeys api={api} session={session} />
}

/** Moves focus to an element by id once the next frame is drawn (it may only now appear again). */
function focusLater(id: string): void {
  requestAnimationFrame(() => { document.getElementById(id)?.focus() })
}

function ManagedKeys({ api, session }: { readonly api: Api; readonly session: Session }) {
  const { t } = useI18n()
  const errorText = useErrorText()
  const load = useCallback((cursor?: string) => api.listKeys(cursor), [api])
  const list = usePagedList(load)
  const [spaces, setSpaces] = useState<readonly Space[]>([])
  const [editing, setEditing] = useState<Editing>({ kind: "closed" })
  const [revealed, setRevealed] = useState<Revealed | undefined>(undefined)
  /** A key shown again; like `revealed`, its token lives only in state and leaves with the panel. */
  const [shownKey, setShownKey] = useState<IssuedKey | undefined>(undefined)
  const [error, setError] = useState("")
  const [openId, setOpenId] = useState<string | undefined>(undefined)
  const [armed, setArmed] = useState<Armed | undefined>(undefined)
  const [showInactive, setShowInactive] = useState(false)

  useEffect(() => {
    allSpaces(api).then(setSpaces).catch((caught: unknown) => { setError(errorText(caught)) })
  }, [api, errorText])
  // Whose each key is (`use-people.ts`): named by the keys this page holds.
  const { directory: owners } = useDirectory(api, session.principal_id, list.items)
  const sorted = useMemo(() => sortKeys(list.items), [list.items])
  const inactive = sorted.filter((key) => statusOf(key) !== "active").length
  const shown = showInactive ? sorted : sorted.filter((key) => statusOf(key) === "active")
  /** `key_reveal` in the discovery document: known before the first key exists. */
  const [revealAdvertised, setRevealAdvertised] = useState(false)
  useEffect(() => {
    api.features().then((features) => { setRevealAdvertised(features.has(KEY_REVEAL_FEATURE)) }, () => { setRevealAdvertised(false) })
  }, [api])

  /** 做成了回 `true`；失败时把原因写在页面上，回 `false`。 */
  const act = async (action: () => Promise<void>): Promise<boolean> => {
    setError("")
    try {
      await action()
      list.reload()
      return true
    } catch (caught) {
      setError(errorText(caught))
      return false
    }
  }
  const rotate = async (key: ApiKey) => { await act(async () => { setRevealed({ issued: await api.rotateKey(key.id), rotated: key }) }) }
  const revoke = async (key: ApiKey) => {
    await act(async () => { await api.revokeKey(key.id) })
    // A revoked key no longer works: do not leave it on screen.
    setShownKey((current) => (current?.id === key.id ? undefined : current))
  }
  const show = async (key: ApiKey) => {
    setError("")
    try {
      setShownKey(await api.revealKey(key.id))
    } catch (caught) {
      setError(errorText(caught))
    }
  }
  const created = (issued: IssuedKey) => {
    setRevealed(editing.kind === "narrow" ? { issued, replaces: editing.key } : { issued })
    setEditing({ kind: "closed" })
    list.reload()
  }
  const busyPanel = editing.kind !== "closed" || revealed !== undefined || shownKey !== undefined
  const firstLoad = list.loading && list.items.length === 0 && list.error === ""

  return (
    <>
      <PageHeader
        route="/keys"
        // While a form or a key shown once is open, the header has no action: one primary per area, and a new key
        // would replace the text shown only once.
        action={!busyPanel && (
          <button type="button" id="keys-new" className="button button-primary" onClick={() => { setEditing({ kind: "new" }) }}>{t("keys.new")}</button>
        )}
      />
      {/* The local edition draws the form for it below; Mirabase Cloud connects agents on Quickstart. */}
      {edition.name !== "local" && <p className="page-links"><NextLink href="/quickstart#agent">{t("keys.connectAgent")}</NextLink></p>}
      {/* Without accounts an agent gets a principal and a key of its own, limited to one Space (`edition/local.tsx`). */}
      {edition.name === "local" && <edition.AgentConnect api={api} session={session} allowKey onIssued={list.reload} />}
      {revealed !== undefined && (
        <TokenReveal
          issued={revealed.issued} awaitingApproval={isAwaitingApproval(session)} nextStep
          {...(revealed.rotated === undefined ? {} : { title: <Named text={t("keys.rotatedTitle", { name: NAME_MARK })} name={revealed.rotated.name} /> })}
        >
          <div className="row">
            <button
              type="button" className="button button-primary"
              onClick={() => { setRevealed(undefined); focusLater("keys-new") }}
            >
              {t("common.done")}
            </button>
            {revealed.replaces !== undefined && revealed.revokedOld !== true && (
              <ConfirmButton
                danger
                label={t("keys.revokeOld")} confirmLabel={t("common.confirmRevoke")} consequence={t("keys.revokeNote")}
                onConfirm={async () => {
                  const old = revealed.replaces
                  if (old === undefined) return
                  const revoked = await act(async () => { await api.revokeKey(old.id) })
                  if (revoked) setRevealed({ ...revealed, revokedOld: true })
                }}
              />
            )}
            {revealed.revokedOld === true && <span className="muted small" role="status">{t("keys.revokedOld")}</span>}
          </div>
          <p className="muted small">{t("keys.revealLocked")}</p>
        </TokenReveal>
      )}
      {shownKey !== undefined && <ShownKey shown={shownKey} onHide={() => { setShownKey(undefined) }} />}
      {editing.kind !== "closed" && (
        <KeyForm
          key={editing.kind === "narrow" ? editing.key.id : "new"}
          api={api}
          // A restricted key acts as the same principal as the key it comes from (an agent, a member), not as the caller.
          principalId={editing.kind === "narrow" ? editing.key.principal_id ?? session.principal_id : session.principal_id}
          spaces={spaces}
          base={editing.kind === "narrow" ? editing.key : undefined}
          revealOffered={revealOffered(list.items, revealAdvertised)}
          onCreated={created}
          onCancel={() => {
            const back = editing.kind === "narrow" ? `key-narrow-${editing.key.id}` : "keys-new"
            setEditing({ kind: "closed" })
            focusLater(back)
          }}
        />
      )}
      <ErrorNote>{error}</ErrorNote>
      {firstLoad && <PagePending rows={3} />}
      {list.items.length === 0 && !list.loading && list.error === "" && (
        // The header's "Connect an agent →" is the next step; the empty state does not repeat it.
        <StateBlock title={t("empty.keys.title")}>
          {t("empty.keys.body")}
        </StateBlock>
      )}
      {shown.length > 0 && (
        <KeyTable
          keys={shown}
          spaces={spaces}
          owners={owners}
          actionsOf={(key) => keyActions(key, session, owners)}
          locked={busyPanel}
          openId={openId}
          armed={armed}
          onOpen={setOpenId}
          onNarrow={(key) => { setEditing({ kind: "narrow", key }) }}
          onShow={show}
          onRotate={rotate}
          onRevoke={revoke}
          onArmed={(key, action, on) => { setArmed((current) => (on ? { id: key.id, action } : current?.id === key.id && current.action === action ? undefined : current)) }}
        />
      )}
      {inactive > 0 && (
        <p>
          <button type="button" className="button button-quiet button-small" aria-pressed={showInactive} onClick={() => { setShowInactive(!showInactive) }}>
            {showInactive ? t("keys.hideInactive") : t("keys.showInactive", { n: inactive })}
          </button>
        </p>
      )}
      {!firstLoad && <ListFooter list={list} />}
    </>
  )
}
