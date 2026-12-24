/**
 * `Run as key`: paste a key, or create one for a test. The key stays in the memory of the tab
 * (`playground-api.ts`), never in an address or in storage. The test key created before is revoked when another one is
 * made; its id (not the key) is kept for the tab.
 */
import { useId, useState, type FormEvent } from "react"

import { managesTeam, type Api, type Session } from "../../api.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import { holdPlaygroundKey } from "../../observe/playground-api.ts"
import { notify } from "../../shell/notice-store.ts"
import { onSpaceAccountChange, spaceStoreOwner } from "../../space-store.ts"
import { formatDate } from "../../time.ts"
import { reasonOfError } from "../../x/errors.ts"
import { CONTEXT_STRINGS } from "./strings.ts"

const TEST_KEY_DAYS = 7
// Another account never runs as the key of the one before it.
onSpaceAccountChange(() => { holdPlaygroundKey(undefined) })
const slotOf = () => `mirabase-console-context-test-key:${spaceStoreOwner()}`

function tabStore(): Storage | undefined {
  try { return typeof sessionStorage === "undefined" ? undefined : sessionStorage } catch { return undefined }
}

export function RunAsKey({ api, session, onKey, onCancel }: {
  readonly api: Api
  readonly session: Session
  /** The page holds a key now. */
  readonly onKey: () => void
  readonly onCancel: () => void
}) {
  const { t, language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  const id = useId()
  const [value, setValue] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(undefined)
  const manages = managesTeam(session)
  const use = (key: string) => { holdPlaygroundKey(key); onKey() }
  const create = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const name = s("key.name", { date: formatDate(new Date(), language) })
      const issued = await api.createKey({
        actor_id: session.principal_id, name, grant_capabilities: ["knowledge:read", "knowledge:answer"],
        expires_at: new Date(Date.now() + TEST_KEY_DAYS * 86_400_000).toISOString(),
      })
      const store = tabStore()
      let previous: string | null = null
      // Without storage the next test key cannot revoke this one; it still expires.
      try { previous = store?.getItem(slotOf()) ?? null; store?.setItem(slotOf(), issued.id) } catch { /* see above */ }
      if (previous !== null && previous !== issued.id) api.revokeKey(previous).catch(() => undefined)
      if (issued.token !== undefined) {
        notify({ text: s("key.created", { name }) })
        use(issued.token)
      }
    } catch (caught) {
      setError(caught)
    } finally {
      setBusy(false)
    }
  }
  const submit = (event: FormEvent) => { event.preventDefault(); if (value.trim() !== "") use(value) }
  return (
    <form className="x-ctx-edit" onSubmit={submit} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onCancel() } }}>
      <label htmlFor={id}>{s("key.field")}</label>
      <input
        id={id} type="password" className="x-ctx-input x-mono" value={value} placeholder="mb_live_…" autoComplete="off" spellCheck={false} autoFocus
        aria-describedby={`${id}-note`} onChange={(event) => { setValue(event.target.value) }}
      />
      <button type="submit" className="x-button" disabled={value.trim() === "" || busy}>{s("key.use")}</button>
      {manages && <button type="button" className="x-button" disabled={busy} onClick={() => { void create() }}>{s("key.create")}</button>}
      <button type="button" className="x-link" onClick={onCancel}>{t("common.cancel")}</button>
      <p id={`${id}-note`} className="x-ctx-note">{s("key.note")} {manages ? s("key.create.note") : s("key.create.admin")}</p>
      {error !== undefined && <p className="x-ctx-note" role="alert" data-tone="bad">{reasonOfError(error, t, language)}</p>}
    </form>
  )
}
