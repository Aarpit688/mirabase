/**
 * "New API key": the form, then the key once with its first call. Also replaces a key (`replace`), or starts from one
 * that stays as it is (`from`): the form then begins with that key's settings, and the new key acts for the same
 * person or agent. The panel is a form in the inspector; closing it with something typed asks first.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react"

import { createAccessApi, type AccessKey } from "../../access-api.ts"
import { CAPABILITIES, isAwaitingApproval, KEY_REVEAL_FEATURE, managesTeam, type IssuedKey, type Space } from "../../api.ts"
import { filterSpaces, MAX_KEY_SPACES, SPACE_SEARCH_FROM } from "../../connect-agent.ts"
import { htmlLang, lookup, useI18n, useStrings } from "../../i18n.ts"
import { draftIsValid } from "../../metadata-scope.ts"
import { loadSpaces, useSpaces } from "../../space-store.ts"
import { formatDate, formatTimestamp } from "../../time.ts"
import { Skeleton } from "../../ui.tsx"
import { isComposing } from "../../x/composing.ts"
import { reasonOfError } from "../../x/errors.ts"
import { Inspector, useMayLeave } from "../../x/Inspector.tsx"
import { RadioGroup } from "../../x/RadioGroup.tsx"
import { phoneNow } from "../../x/use-phone.ts"
import { newKeyInput } from "../KeyPanels.tsx"
import { emptyScopeRow, scopeDraft, ScopeFields, scopeOfRows, ScopeSummary, type ScopeRow } from "../KeyScope.tsx"
import { accessText, CopiedContext, CreatedMeta, KeyWarning, OpenDocs, Secret, useKeyShownOnce } from "./connect-parts.tsx"
import { CONNECT_STRINGS } from "./connect.strings.ts"
import type { NewKeyProps } from "./contract.ts"
import { FirstCall } from "./FirstCall.tsx"
import { capabilitiesOf, changed, dayOf, draftOf, toggled, type KeyAccess, type KeyDraft } from "./key-form.ts"

/** The key the form starts from, as far as it could be read. */
type Base =
  | { readonly state: "none" | "reading" }
  | { readonly state: "found"; readonly key: AccessKey }
  /** `cut`: the list was longer than what was read, so the key may exist. */
  | { readonly state: "missing"; readonly cut: boolean }
  | { readonly state: "failed"; readonly error: unknown }

export function NewKey(props: NewKeyProps) {
  const { api, session, features, spaceId, replace, from, onClose, onIssued } = props
  const s = useStrings(CONNECT_STRINGS)
  const { t, language } = useI18n()
  const allowed = managesTeam(session)
  const baseId = replace ?? from
  const [base, setBase] = useState<Base>({ state: baseId === undefined || !allowed ? "none" : "reading" })
  const [issued, setIssued] = useState<IssuedKey | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const formId = useId()

  useEffect(() => {
    if (baseId === undefined || !allowed) return
    let live = true
    setBase({ state: "reading" })
    createAccessApi(api).keys().then(({ items, truncated }) => {
      if (!live) return
      const key = items.find((item) => item.id === baseId)
      setBase(key === undefined ? { state: "missing", cut: truncated } : { state: "found", key })
    }, (error: unknown) => { if (live) setBase({ state: "failed", error }) })
    return () => { live = false }
  }, [api, baseId, allowed, attempt])

  const box = (children: ReactNode) => (
    <section className="x-con-panel" aria-label={s("newKey.title")} data-replace={replace} data-from={from}>{children}</section>
  )

  if (!allowed) return <Inspector icon="key" title={s("newKey.title")}>{box(<p className="x-con-text">{s("keysDenied")}</p>)}</Inspector>

  if (issued !== undefined) return (
    <Created {...props} issued={issued} box={box} />
  )

  const key = base.state === "found" ? base.key : undefined
  return (
    <Inspector
      icon="key" title={s("newKey.title")}
      foot={(
        <div className="x-con-foot">
          <button type="submit" form={formId} className="x-button" aria-disabled={busy || base.state === "reading" ? true : undefined}>{s(busy ? "creating" : "form.create")}</button>
          <button type="button" className="x-button" onClick={onClose}>{t("common.cancel")}</button>
        </div>
      )}
    >
      {box(base.state === "reading"
        ? <div aria-busy="true"><Skeleton height={28} /><Skeleton height={120} /></div>
        : (
          <>
            {key !== undefined && <p className="x-con-text">{s(replace !== undefined ? "form.replace" : "form.from", { name: key.name })}</p>}
            {base.state === "missing" && <p className="x-con-text" role="status">{s(base.cut ? "form.notListed" : "form.notFound")}</p>}
            {base.state === "failed" && (
              <p className="x-con-error" role="alert">
                {s("form.keyFailed", { why: reasonOfError(base.error, t, language) })}{" "}
                <button type="button" className="x-link" onClick={() => { setAttempt((n) => n + 1) }}>{t("common.retry")}</button>
              </p>
            )}
            <Form
              // The form begins again when another key to start from was read.
              key={key?.id ?? "new"} {...{ api, session, spaceId, formId, busy }} onBusy={setBusy} base={key}
              revealOffered={features?.has(KEY_REVEAL_FEATURE) === true || key?.revealable === true || key?.reveal_unavailable === "opted_out" || key?.reveal_unavailable === "not_sealed"}
              onCreated={(made) => { setIssued(made); onIssued() }}
            />
          </>
        ))}
    </Inspector>
  )
}

/** The key, shown once, and its first call. */
function Created({ api, session, spaceId, onClose, onOpenAgent, issued, box }: NewKeyProps & {
  readonly issued: IssuedKey; readonly box: (children: ReactNode) => ReactNode
}) {
  const s = useStrings(CONNECT_STRINGS)
  const { t, language } = useI18n()
  const { spaces } = useSpaces(api)
  const reached = issued.allowed_space_ids
  const first = reached === undefined ? spaceId ?? spaces?.find((space) => space.is_default)?.id ?? spaces?.[0]?.id
    : spaceId !== undefined && reached.includes(spaceId) ? spaceId : reached[0]
  const key = useKeyShownOnce({ token: issued.token, again: issued.revealable, making: false })
  return (
    <CopiedContext value={key.copied}>
      <Inspector
        icon="key" title={s("newKey.title")} crumb={issued.name}
        meta={<CreatedMeta access={accessText(s, issued.capabilities, reached, spaces)} expires={issued.expires_at === undefined ? s("expires.never") : s("expires", { date: formatDate(issued.expires_at, language) })} />}
        foot={<div className="x-con-foot"><button type="button" className="x-button" onClick={() => { key.release(issued.token); onClose() }}>{t("common.done")}</button><OpenDocs path="/quickstart" /></div>}
      >
        {box(
          <>
            <KeyWarning />
            <Secret token={issued.token} again={issued.revealable === true} />
            {isAwaitingApproval(session) && <p className="x-con-note">{t("approval.pending")}</p>}
            {issued.token !== undefined && (
              <FirstCall
                api={api} apiUrl={api.baseUrl} spaceId={first} keyId={issued.id} token={issued.token} onOpenAgent={(what) => { key.release(issued.token); onOpenAgent(what) }}
                canRead={issued.capabilities.includes("knowledge:read")}
                // A key with a labels scope may write only what carries its labels, which the first file does not.
                canWrite={issued.capabilities.includes("knowledge:write") && issued.metadata_scope === undefined}
              />
            )}
          </>,
        )}
      </Inspector>
    </CopiedContext>
  )
}

const NO_SPACES: readonly Space[] = []

function Form(props: Pick<NewKeyProps, "api" | "session" | "spaceId"> & {
  /** The buttons stand in the panel's foot: they reach the form by its id and show that it is being sent. */
  readonly formId: string; readonly busy: boolean; readonly onBusy: (busy: boolean) => void
  readonly base: AccessKey | undefined; readonly revealOffered: boolean; readonly onCreated: (issued: IssuedKey) => void
}) {
  const { spaces, error } = useSpaces(props.api)
  // Drawn once the Spaces are known, so nothing in it changes after it appears. Without them the form still works for
  // a key that is not limited to Spaces.
  if (spaces === undefined && error === undefined) return <div aria-busy="true"><Skeleton height={28} /><Skeleton height={120} /></div>
  return <Fields {...props} spaces={spaces} spacesError={spaces === undefined ? error : undefined} />
}

function Fields({ api, session, spaceId, formId, busy, onBusy, base, revealOffered, onCreated, spaces, spacesError }: Parameters<typeof Form>[0] & {
  readonly spaces: readonly Space[] | undefined; readonly spacesError: unknown
}) {
  const s = useStrings(CONNECT_STRINGS)
  const { t, language } = useI18n()
  const { more } = useSpaces(api)
  const id = useId()
  const list = spaces ?? NO_SPACES
  const [start, setStart] = useState(() => draftOf({ base, spaces: list, spaceId }))
  const [draft, setDraft] = useState(start)
  const [query, setQuery] = useState("")
  const lockedScope = base?.metadata_scope
  const [scoped, setScoped] = useState(false)
  const [rows, setRows] = useState<readonly ScopeRow[]>(() => [emptyScopeRow()])
  const [checked, setChecked] = useState(false)
  const [error, setError] = useState("")
  const form = useRef<HTMLFormElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const sent = useRef(false)
  const put = useCallback((change: Partial<KeyDraft>) => { setDraft((now) => ({ ...now, ...change })) }, [])
  // The Spaces came after a second try: only the choice of Spaces begins again, what was typed stays.
  const unread = useRef(spaces === undefined)
  useEffect(() => {
    if (!unread.current || spaces === undefined) return
    unread.current = false
    const next = draftOf({ base, spaces, spaceId })
    setStart((now) => ({ ...now, everySpace: next.everySpace, spaceIds: next.spaceIds, dropped: next.dropped }))
    put({ everySpace: next.everySpace, spaceIds: next.spaceIds })
  }, [spaces, base, spaceId, put])
  // Once it is sent, a key that arrives after the panel is gone would be seen by nobody.
  useMayLeave(() => !sent.current && (busy || scoped || changed(draft, start)))
  // Opened by a button: the form is next. Opened by its address: the page keeps the focus.
  useEffect(() => {
    if (document.activeElement !== null && document.activeElement !== document.body && !phoneNow()) nameField.current?.focus()
  }, [])

  const today = dayOf(new Date())
  const capabilities = capabilitiesOf(draft)
  const problems = {
    name: draft.name.trim() === "" ? t("keys.nameRequired") : undefined,
    spaces: draft.everySpace ? undefined : draft.spaceIds.length === 0 ? t("keys.spaceRequired")
      : draft.spaceIds.length > MAX_KEY_SPACES ? t("connectAgent.tooMany", { max: MAX_KEY_SPACES }) : undefined,
    access: capabilities.length === 0 ? t("keys.capabilityRequired") : undefined,
    scope: scoped && !draftIsValid(scopeDraft(rows)) ? "invalid" : undefined,
    expiry: draft.expiry !== "" && draft.expiry < today ? s("form.expiry.past") : undefined,
  }
  const shown = (what: "name" | "spaces" | "access" | "expiry") => (checked ? problems[what] : undefined)
  const input = () => newKeyInput({
    principalId: base?.principal_id ?? session.principal_id, name: draft.name, capabilities, expiry: draft.expiry,
    spaceIds: draft.everySpace ? undefined : draft.spaceIds,
    scope: lockedScope ?? (scoped ? scopeOfRows(rows) : undefined),
    onceOnly: revealOffered && draft.onceOnly,
  })
  const expiresAt = draft.expiry === "" || problems.expiry !== undefined ? undefined : input().expires_at

  const submit = async () => {
    if (busy) return
    setChecked(true)
    if (Object.values(problems).some((problem) => problem !== undefined)) {
      // The focus goes to the first thing to change; its message is drawn in the next frame.
      requestAnimationFrame(() => { form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"] :is(input, [tabindex="0"])')?.focus() })
      return
    }
    onBusy(true)
    setError("")
    try {
      const made = await api.createKey(input())
      sent.current = true
      onCreated(made)
    } catch (caught) {
      setError(reasonOfError(caught, t, language))
      onBusy(false)
    }
  }
  const message = (what: "name" | "spaces" | "access" | "expiry") => (shown(what) === undefined ? null : <p className="field-error" id={`${id}-${what}`} role="alert">{shown(what)}</p>)
  const visible = filterSpaces(list, query)
  return (
    <form
      ref={form} id={formId} className="x-con-form" noValidate aria-label={s("newKey.title")} aria-busy={busy}
      onSubmit={(event) => { event.preventDefault(); void submit() }}
      onKeyDown={(event) => { if (!isComposing(event) && event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void submit() } }}
    >
      <div className="x-con-field">
        <label htmlFor={`${id}-n`}>{t("common.name")}</label>
        <input
          ref={nameField} id={`${id}-n`} required maxLength={256} value={draft.name} autoComplete="off"
          aria-invalid={shown("name") !== undefined} aria-describedby={shown("name") === undefined ? undefined : `${id}-name`}
          onChange={(event) => { put({ name: event.target.value }) }}
        />
        {message("name")}
      </div>

      <fieldset className="x-con-field" data-invalid={shown("spaces") !== undefined}>
        <legend>{s("form.spaces")}</legend>
        <label className="check"><input type="radio" name={`${id}-s`} checked={draft.everySpace} onChange={() => { put({ everySpace: true }) }} /><span>{s("form.allSpaces")}</span></label>
        {list.length > 0 && <label className="check"><input type="radio" name={`${id}-s`} checked={!draft.everySpace} onChange={() => { put({ everySpace: false }) }} /><span>{s("form.someSpaces")}</span></label>}
        {!draft.everySpace && (
          <div className="x-con-spaces">
            {list.length >= SPACE_SEARCH_FROM && (
              <input type="search" value={query} placeholder={t("connectAgent.spaceSearch")} aria-label={t("connectAgent.spaceSearch")}
                // Enter here is for the search, not for the form.
                onKeyDown={(event) => { if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) event.preventDefault() }}
                onChange={(event) => { setQuery(event.target.value) }} />
            )}
            <div className="x-con-ticks" data-scroll="">
              {visible.map((space) => (
                <label className="check" key={space.id}>
                  <input type="checkbox" checked={draft.spaceIds.includes(space.id)} onChange={() => { put({ spaceIds: draft.spaceIds.includes(space.id) ? draft.spaceIds.filter((item) => item !== space.id) : [...draft.spaceIds, space.id] }) }} />
                  <span>{space.name}</span>
                </label>
              ))}
              {visible.length === 0 && list.length > 0 && <p className="x-con-text">{t("connectAgent.noMatch")}</p>}
            </div>
            {list.length >= SPACE_SEARCH_FROM && <p className="x-con-hint">{t("connectAgent.spacesSelected", { count: draft.spaceIds.length })}</p>}
          </div>
        )}
        {start.dropped > 0 && spacesError === undefined && <p className="x-con-hint">{s("form.spacesDropped", { n: start.dropped })}</p>}
        {more === true && <p className="x-con-hint">{s("spaces.more", { n: list.length })}</p>}
        {spacesError !== undefined && (
          <p className="x-con-error" role="alert">
            {s("spaces.failed", { why: reasonOfError(spacesError, t, language) })}{" "}
            <button type="button" className="x-link" onClick={() => { loadSpaces(api, { force: true }).catch(() => undefined) }}>{t("common.retry")}</button>
          </p>
        )}
        {message("spaces")}
      </fieldset>

      <div className="x-con-field" data-invalid={shown("access") !== undefined}>
        <span id={`${id}-a`} className="x-con-label">{s("form.access")}</span>
        <RadioGroup<KeyAccess>
          labelledBy={`${id}-a`} value={draft.access} onChange={(access) => { put({ access, capabilities }) }}
          options={[{ id: "read", label: s("read") }, { id: "write", label: s("write") }, { id: "custom", label: s("form.custom") }]}
        />
        {draft.access === "custom"
          ? (
            <div className="x-con-ticks" role="group" aria-labelledby={`${id}-a`}>
              {CAPABILITIES.map((capability) => (
                <label className="check" key={capability} title={capability}>
                  <input type="checkbox" checked={draft.capabilities.includes(capability)} onChange={() => { put({ capabilities: toggled(draft.capabilities, capability) }) }} />
                  <span>{lookup(language, `cap.${capability}`, capability)}<span className="x-con-hint">{lookup(language, `cap.${capability}.hint`, "")}</span></span>
                </label>
              ))}
            </div>
          )
          : <p className="x-con-hint">{capabilities.map((capability) => lookup(language, `cap.${capability}.hint`, capability)).join(language === "zh" ? "" : " ")}</p>}
        {message("access")}
      </div>

      <div className="x-con-field">
        {lockedScope === undefined
          ? <label className="check"><input type="checkbox" checked={scoped} onChange={(event) => { setScoped(event.target.checked) }} /><span>{t("keys.limitMetadata")}</span></label>
          : <><span className="x-con-label">{t("keys.metadataScope")}</span><ScopeSummary scope={lockedScope} /><p className="x-con-hint">{t("keys.scopeLocked")}</p></>}
        {scoped && <div className="x-con-scope"><ScopeFields rows={rows} onChange={setRows} showAll={checked} /></div>}
      </div>

      <div className="x-con-field">
        <label htmlFor={`${id}-e`}>{s("form.expiry")}</label>
        <input
          id={`${id}-e`} className="x-con-date" type="date" lang={htmlLang(language)} min={today} value={draft.expiry}
          aria-invalid={shown("expiry") !== undefined} aria-describedby={`${id}-eh${shown("expiry") === undefined ? "" : ` ${id}-expiry`}`}
          onChange={(event) => { put({ expiry: event.target.value }) }}
        />
        <p className="x-con-hint" id={`${id}-eh`}>{expiresAt === undefined ? s("form.expiry.hint") : `${t("keys.expiresAt", { datetime: formatTimestamp(expiresAt, language) })}${language === "zh" ? "。" : ". "}${s("form.expiry.hint")}`}</p>
        {message("expiry")}
      </div>

      {revealOffered && (
        <label className="check x-con-field">
          <input type="checkbox" checked={draft.onceOnly} onChange={(event) => { put({ onceOnly: event.target.checked }) }} />
          <span>{t("keys.onceOnly")}<span className="x-con-hint">{t("keys.onceOnlyHint")}</span></span>
        </label>
      )}
      {isAwaitingApproval(session) && <p className="x-con-note">{t("approval.pending")}</p>}
      {error !== "" && <p className="x-con-error" role="alert">{error}</p>}
    </form>
  )
}
