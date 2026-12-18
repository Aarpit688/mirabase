import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react"

import { CAPABILITIES, type Api, type ApiKey, type Capability, type IssuedKey, type NewKey, type Space } from "../api.ts"
import { lookup, useI18n } from "../i18n.ts"
import { draftIsValid, type MetadataScope } from "../metadata-scope.ts"
import { QUICKSTART_KEY_DAYS } from "../onboarding.ts"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { CodeBlock, ErrorNote, formatTimestamp, RevealPanel, useErrorText } from "../ui.tsx"
import { emptyScopeRow, NAME_MARK, Named, scopeDraft, ScopeFields, scopeOfRows, ScopeSummary, type ScopeRow } from "./KeyScope.tsx"

/**
 * What the New API key form ticks: everything except Manage Spaces, which deletes Spaces and changes their members. A
 * key pasted into an app or an agent should not do that unless someone ticks it.
 */
export const FORM_CAPABILITIES: readonly Capability[] = CAPABILITIES.filter((capability) => capability !== "knowledge:manage")

/**
 * The setup dialog's key (an edition that has one): what the New API key form ticks, never Manage Spaces. Quickstart's
 * key is narrower still (`quickstartKey` in `onboarding.ts`: read, answer and write).
 */
export const DEFAULT_CAPABILITIES: readonly Capability[] = FORM_CAPABILITIES

/**
 * The key a setup dialog creates: `DEFAULT_CAPABILITIES`, and it expires after the Quickstart key's 90 days, so each
 * pass through setup does not leave a key that works forever.
 */
export function setupKey(actorId: string, name: string, now: Date = new Date()): NewKey {
  return {
    actor_id: actorId,
    name,
    grant_capabilities: DEFAULT_CAPABILITIES,
    expires_at: new Date(now.getTime() + QUICKSTART_KEY_DAYS * 86_400_000).toISOString(),
  }
}

/** The day a moment falls on in the browser's time zone, as a date input holds it (`2027-01-31`). */
export function localDay(value: string): string {
  const date = new Date(value)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The last second of a chosen day (`2027-01-31`) in the browser's time zone, as an ISO moment. */
export function endOfLocalDay(day: string): string {
  return new Date(`${day}T23:59:59`).toISOString()
}

/**
 * The secret appears here once and is gone when the component unmounts: it is kept in no state store and no storage.
 * `nextStep`: after the key, the line that puts it to use (an environment variable and the named link to the first
 * call on Quickstart).
 */
export function TokenReveal({ issued, awaitingApproval, title, nextStep = false, children }: {
  readonly issued: IssuedKey
  readonly awaitingApproval: boolean
  /** The panel's title; "Copy this key now" unless the caller names the key (a rotation). */
  readonly title?: ReactNode
  readonly nextStep?: boolean
  readonly children?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <RevealPanel title={title ?? t("keys.tokenTitle")}>
      {issued.token === undefined
        ? <p className="muted">{t("keys.tokenMissing")}</p>
        : <>
          <p className="muted">{t(issued.revealable === true ? "keys.tokenBodyRevealable" : "keys.tokenBody")}</p>
          <CodeBlock code={issued.token} label={t("code.key")} wrap />
          {nextStep && (
            <>
              <p className="muted">{t("keys.nextStep")}</p>
              <CodeBlock code={`export MIRABASE_API_KEY=${issued.token}`} label={t("keys.envLabel")} wrap />
              <p><NextLink href="/quickstart">{t("keys.firstCall")}</NextLink></p>
            </>
          )}
        </>}
      {awaitingApproval && <p className="note note-warning">{t("approval.pending")}</p>}
      {children}
    </RevealPanel>
  )
}

/** How long a key shown again stays on the page. */
export const SHOWN_KEY_MS = 60_000

/**
 * A key shown again (`POST /v2/api-keys/{id}/reveal`). Like a new key's token it lives only in this component, and it
 * hides itself after `hideAfterMs`: a page left open does not keep a key on screen.
 */
export function ShownKey({ shown, onHide, hideAfterMs = SHOWN_KEY_MS }: {
  readonly shown: IssuedKey
  readonly onHide: () => void
  readonly hideAfterMs?: number
}) {
  const { t } = useI18n()
  const hide = useRef(onHide)
  hide.current = onHide
  useEffect(() => {
    const timer = setTimeout(() => { hide.current() }, hideAfterMs)
    return () => { clearTimeout(timer) }
  }, [shown.token, hideAfterMs])
  return (
    <RevealPanel title={t("keys.shownTitle", { name: shown.name })}>
      {shown.token === undefined
        ? <p className="muted">{t("keys.tokenMissing")}</p>
        : <>
          <p className="muted">{t("keys.shownBody")}</p>
          <CodeBlock code={shown.token} label={t("code.key")} wrap />
        </>}
      <div className="row">
        <button type="button" className="button button-primary" onClick={onHide}>{t("keys.hide")}</button>
      </div>
    </RevealPanel>
  )
}

/**
 * The form as a request body. A limit that is not ticked is left out: an absent `allowed_space_ids` or `metadata_scope`
 * means "no limit". The expiry date ends at its last second in the browser's time zone (`endOfLocalDay`). `expiryCap`
 * is the original key's expiry: a restricted key cannot outlive it, so an empty or later date is taken as that date.
 */
export function newKeyInput(form: {
  readonly principalId: string
  readonly name: string
  readonly capabilities: readonly Capability[]
  readonly spaceIds?: readonly string[] | undefined
  readonly scope?: MetadataScope | undefined
  readonly expiry: string
  readonly expiryCap?: string | undefined
  /** Shown only when issued: the key gets no copy to show again. */
  readonly onceOnly?: boolean
}): NewKey {
  const chosen = form.expiry === "" ? undefined : endOfLocalDay(form.expiry)
  const cap = form.expiryCap === undefined ? undefined : new Date(form.expiryCap).toISOString()
  const expiresAt = cap !== undefined && (chosen === undefined || chosen > cap) ? cap : chosen
  return {
    actor_id: form.principalId,
    name: form.name.trim(),
    grant_capabilities: form.capabilities,
    ...(form.spaceIds === undefined ? {} : { allowed_space_ids: form.spaceIds }),
    ...(form.scope === undefined ? {} : { metadata_scope: form.scope }),
    ...(expiresAt === undefined ? {} : { expires_at: expiresAt }),
    ...(form.onceOnly === true ? { revealable: false } : {}),
  }
}

/** Whether a key issued from `base` with these settings has less access than `base`; an unchanged copy does not. */
export function narrowsKey(base: ApiKey, form: {
  readonly capabilities: readonly Capability[]
  readonly spaceIds: readonly string[] | undefined
  readonly addsScope: boolean
  readonly expiresAt: string | undefined
}): boolean {
  if (base.capabilities.some((capability) => !form.capabilities.includes(capability))) return true
  if (form.spaceIds !== undefined && (base.allowed_space_ids === undefined || base.allowed_space_ids.some((id) => !form.spaceIds?.includes(id)))) return true
  if (form.addsScope) return true
  if (form.expiresAt === undefined) return false
  return base.expires_at === undefined || new Date(form.expiresAt).getTime() < new Date(base.expires_at).getTime()
}

export function KeyForm({ api, principalId, spaces, base, heading, grantable, revealOffered = false, onCreated, onCancel }: {
  readonly api: Api
  readonly principalId: string
  readonly spaces: readonly Space[]
  /** 收窄时的起点：能力和 Space 只能在这里面选。 */
  readonly base: ApiKey | undefined
  /** 标题和说明换成调用方的（比如给 Agent 补一把能写的 Key，那不是收窄）。 */
  readonly heading?: { readonly title: string; readonly hint: string }
  /** The capabilities of the principal the key is for, when it is not the caller: only these are offered. */
  readonly grantable?: readonly Capability[] | undefined
  /** The deployment keeps copies of keys to show them again: offer to issue this one without a copy. */
  readonly revealOffered?: boolean
  readonly onCreated: (issued: IssuedKey) => void
  readonly onCancel: () => void
}) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  /** Issuing a restricted key from `base` (the Keys page), not a key whose heading the caller words (Connected agents). */
  const restricting = base !== undefined && heading === undefined
  const offered = base?.capabilities ?? grantable ?? CAPABILITIES
  const offeredSpaces = useMemo(
    () => (base?.allowed_space_ids === undefined ? spaces : spaces.filter((space) => base.allowed_space_ids?.includes(space.id))),
    [base, spaces],
  )
  const [name, setName] = useState(base === undefined ? "" : restricting ? t("keys.narrowName", { name: base.name }) : base.name)
  const [capabilities, setCapabilities] = useState<readonly Capability[]>(base?.capabilities ?? grantable ?? FORM_CAPABILITIES)
  const [limited, setLimited] = useState(base?.allowed_space_ids !== undefined)
  // 只预选列表里看得到的 Space：看不到的（已删除、控制台读不到）既不能显示也取消不了，发出去还会被引擎拒掉；去掉它只会更窄。
  const [chosen, setChosen] = useState<readonly string[]>(
    () => base?.allowed_space_ids?.filter((id) => spaces.some((space) => space.id === id)) ?? [],
  )
  // 原 Key 有元数据范围时新 Key 原样沿用：范围之间没有“谁比谁窄”的判据，改了就不叫收窄；丢了更是把它放宽成不受限。
  const lockedScope = base?.metadata_scope
  const [scoped, setScoped] = useState(lockedScope !== undefined)
  const [scopeRows, setScopeRows] = useState<readonly ScopeRow[]>(() => [emptyScopeRow()])
  const [expiry, setExpiry] = useState(base?.expires_at === undefined ? "" : localDay(base.expires_at))
  // A narrowed key keeps the choice of the key it replaces, as rotation does.
  const [onceOnly, setOnceOnly] = useState(base?.reveal_unavailable === "opted_out")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const title = useRef<HTMLHeadingElement>(null)
  // A restricted key is asked for from a row further down: bring the form into view and start at its title. A new key
  // starts in the name field (`autoFocus`).
  const startsAtTitle = useRef(base !== undefined)
  useEffect(() => {
    if (!startsAtTitle.current) return
    title.current?.focus({ preventScroll: true })
    title.current?.scrollIntoView?.({ block: "nearest" })
  }, [])

  const toggle = <T,>(list: readonly T[], value: T): readonly T[] =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value]

  const editsScope = scoped && lockedScope === undefined
  // 提交过一次之后才提示缺了什么。按钮一直能点：灰掉的按钮不说为什么不能点。
  const [checked, setChecked] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const nameMissing = name.trim() === ""
  const capabilityMissing = capabilities.length === 0
  const spaceMissing = limited && chosen.length === 0
  const scopeInvalid = editsScope && !draftIsValid(scopeDraft(scopeRows))
  const input = (): NewKey => newKeyInput({
    principalId, name, capabilities, expiry, expiryCap: base?.expires_at,
    spaceIds: limited ? chosen : undefined,
    scope: lockedScope ?? (scoped && !scopeInvalid ? scopeOfRows(scopeRows) : undefined),
    onceOnly: revealOffered && onceOnly,
  })
  const expiresAt = expiry === "" ? undefined : input().expires_at
  const unchanged = restricting && base !== undefined && !narrowsKey(base, {
    capabilities, spaceIds: limited ? chosen : undefined, addsScope: editsScope, expiresAt: expiry === "" ? undefined : endOfLocalDay(expiry),
  })

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (nameMissing || capabilityMissing || spaceMissing || scopeInvalid || unchanged) {
      // 焦点落到第一处要改的地方。范围里的提示这时才渲染出来，所以等这一轮画完再找。
      requestAnimationFrame(() => {
        form.current?.querySelector<HTMLElement>('[aria-invalid="true"], fieldset[data-invalid="true"] input')?.focus()
      })
      return
    }
    setBusy(true)
    setError("")
    try {
      onCreated(await api.createKey(input()))
    } catch (caught) {
      setError(errorText(caught))
      setBusy(false)
    }
  }

  return (
    <form className="panel stack" ref={form} noValidate onSubmit={(event) => { void submit(event) }}>
      <h2 ref={title} tabIndex={-1}>
        {heading?.title ?? (base === undefined ? t("keys.formTitle") : <Named text={t("keys.narrowTitle", { name: NAME_MARK })} name={base.name} />)}
      </h2>
      {(heading !== undefined || base !== undefined) && <p className="muted">{heading?.hint ?? t("keys.narrowHint")}</p>}
      <label className="field">
        <span>{t("common.name")}</span>
        <input
          required maxLength={256} value={name} autoFocus={base === undefined}
          aria-invalid={checked && nameMissing} aria-describedby={checked && nameMissing ? "key-name-error" : undefined}
          onChange={(event) => { setName(event.target.value) }}
        />
        {checked && nameMissing && <span className="field-error" id="key-name-error" role="alert">{t("keys.nameRequired")}</span>}
      </label>
      <fieldset className="field" data-invalid={checked && capabilityMissing}>
        <legend>{t("keys.capabilities")}</legend>
        <div className="check-grid">
          {offered.map((capability) => (
            // The API name of the capability is for developers: in the tooltip, not on the page.
            <label className="check" key={capability} title={capability}>
              <input
                type="checkbox"
                checked={capabilities.includes(capability)}
                onChange={() => { setCapabilities(toggle(capabilities, capability)) }}
              />
              <span>
                {lookup(language, `cap.${capability}`, capability)}
                <span className="muted small check-hint">{lookup(language, `cap.${capability}.hint`, "")}</span>
              </span>
            </label>
          ))}
        </div>
        {checked && capabilityMissing && <p className="field-error" role="alert">{t("keys.capabilityRequired")}</p>}
      </fieldset>
      <fieldset className="field" data-invalid={checked && spaceMissing}>
        <legend className="visually-hidden">{t("keys.spaceLimit")}</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={limited}
            disabled={base?.allowed_space_ids !== undefined}
            onChange={(event) => { setLimited(event.target.checked) }}
          />
          <span>{t("keys.limitSpaces")}</span>
        </label>
        {limited && offeredSpaces.length === 0 && base?.allowed_space_ids !== undefined && (
          <p className="muted">{t("keys.noSpacesOffered")}</p>
        )}
        {limited && (
          <div className="check-grid">
            {offeredSpaces.map((space) => (
              <label className="check" key={space.id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(space.id)}
                  onChange={() => { setChosen(toggle(chosen, space.id)) }}
                />
                <span>{space.name}</span>
              </label>
            ))}
          </div>
        )}
        {checked && spaceMissing && <p className="field-error" role="alert">{t("keys.spaceRequired")}</p>}
      </fieldset>
      <fieldset className="field">
        <legend className="visually-hidden">{t("keys.metadataScope")}</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={scoped}
            disabled={lockedScope !== undefined}
            aria-describedby={lockedScope === undefined ? undefined : "scope-locked-reason"}
            onChange={(event) => { setScoped(event.target.checked) }}
          />
          <span>{t("keys.limitMetadata")}</span>
        </label>
        {lockedScope !== undefined && (
          <div className="scope">
            <ScopeSummary scope={lockedScope} />
            <p className="muted small" id="scope-locked-reason">{t("keys.scopeLocked")}</p>
          </div>
        )}
        {editsScope && <ScopeFields rows={scopeRows} onChange={setScopeRows} showAll={checked} />}
      </fieldset>
      <label className="field field-short">
        <span>{t("keys.expiry")}</span>
        <input
          type="date"
          lang={language === "zh" ? "zh-CN" : "en-US"}
          value={expiry}
          max={base?.expires_at === undefined ? undefined : localDay(base.expires_at)}
          aria-describedby={expiresAt === undefined ? undefined : "key-expiry-moment"}
          onChange={(event) => { setExpiry(event.target.value) }}
        />
        {expiresAt !== undefined && (
          <span className="muted small" id="key-expiry-moment">{t("keys.expiresAt", { datetime: formatTimestamp(expiresAt, language) })}</span>
        )}
      </label>
      {checked && unchanged && <p className="field-error" role="alert">{t("keys.narrowUnchanged")}</p>}
      {revealOffered && (
        <label className="check">
          <input
            type="checkbox"
            checked={onceOnly}
            aria-describedby="key-once-only-hint"
            onChange={(event) => { setOnceOnly(event.target.checked) }}
          />
          <span>
            {t("keys.onceOnly")}
            <span className="muted small" id="key-once-only-hint"> {t("keys.onceOnlyHint")}</span>
          </span>
        </label>
      )}
      <ErrorNote>{error}</ErrorNote>
      <div className="row">
        <button type="submit" className="button button-primary" disabled={busy}>{t("keys.create")}</button>
        <button type="button" className="button button-quiet" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </form>
  )
}
