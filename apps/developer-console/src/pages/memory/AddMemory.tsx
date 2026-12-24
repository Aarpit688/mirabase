/**
 * The Add memory form (`open=memory:new`), drawn in the inspector's place: a text and one of the kinds a person may
 * write. `⌘Enter` saves; the new memory is in effect at once and is opened. Unsaved text holds the form
 * (`useMayLeave`); the inspector's foot asks `Keep editing | Discard`.
 */
import { useEffect, useRef, useState } from "react"

import { WRITTEN_MEMORY_KINDS, type Api, type WrittenMemoryKind } from "../../api.ts"
import { kindLabel } from "../../board.tsx"
import { useI18n, useStrings } from "../../i18n.ts"
import { notify } from "../../shell/notices.tsx"
import type { Memory } from "../../space-data.ts"
import { useErrorText } from "../../ui.tsx"
import { isComposing } from "../../x/composing.ts"
import { Inspector, useMayLeave } from "../../x/Inspector.tsx"
import { useOpen } from "../../x/open.ts"
import { RadioGroup } from "../../x/RadioGroup.tsx"
import { MEMORY_STRINGS } from "./strings.ts"
import "./memory.css"

export function AddMemory({ api, spaceId, onAdded }: {
  readonly api: Api
  readonly spaceId: string | undefined
  /** The memory was written: the page reads its list again. */
  readonly onAdded: (memory: Memory) => void
}) {
  const s = useStrings(MEMORY_STRINGS)
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const { step, close } = useOpen()
  const [text, setText] = useState("")
  const [kind, setKind] = useState<WrittenMemoryKind>("decision")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const field = useRef<HTMLTextAreaElement>(null)
  const saved = useRef(false)
  useMayLeave(() => !saved.current && text.trim() !== "")
  useEffect(() => { field.current?.focus() }, [])
  const ready = text.trim() !== "" && spaceId !== undefined && !busy
  const save = async () => {
    if (!ready || spaceId === undefined) return
    setBusy(true)
    setError("")
    try {
      const memory = await api.createMemory(spaceId, text.trim(), kind)
      saved.current = true
      notify({ text: s("new.added") })
      onAdded(memory)
      step({ kind: "memory", id: memory.id })
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Inspector icon="memory" title={s("new.title")}>
      <form
        className="x-mem-form" aria-busy={busy} onSubmit={(event) => { event.preventDefault(); void save() }}
        onKeyDown={(event) => { if (!isComposing(event) && event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save() } }}
      >
        <label className="x-mem-label" htmlFor="x-mem-new">{s("new.text")}</label>
        <textarea
          ref={field} id="x-mem-new" rows={5} maxLength={4000} value={text} placeholder={s("new.hint")} aria-describedby={error === "" ? undefined : "x-mem-new-error"}
          onChange={(event) => { setText(event.target.value) }}
        />
        <span id="x-mem-new-kind" className="x-mem-label">{s("kind")}</span>
        <RadioGroup<WrittenMemoryKind>
          labelledBy="x-mem-new-kind" className="x-mem-kinds" itemClass="x-chip" value={kind} onChange={setKind}
          options={WRITTEN_MEMORY_KINDS.map((item) => ({ id: item, label: kindLabel(item, language) }))}
        />
        {error !== "" && <p id="x-mem-new-error" className="x-mem-error" role="alert">{s("new.failed")}: {error}</p>}
        <div className="x-mem-form-foot">
          <button type="submit" className="x-button" data-primary="true" disabled={!ready}>{s("new.save")}</button>
          <button type="button" className="x-button" onClick={close}>{t("common.cancel")}</button>
        </div>
      </form>
    </Inspector>
  )
}
