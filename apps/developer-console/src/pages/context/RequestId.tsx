/** The id of a request, as a button that copies it. */
import { useI18n, useStrings } from "../../i18n.ts"
import { notify } from "../../shell/notice-store.ts"
import { copyText } from "../../x/copy.ts"
import { CONTEXT_STRINGS } from "./strings.ts"

export function RequestId({ id }: { readonly id: string }) {
  const { language } = useI18n()
  const s = useStrings(CONTEXT_STRINGS)
  return (
    <button type="button" className="x-ctx-id" aria-label={s("requestId", { id })} title={id} onClick={() => { void copyText(id, "request", { notify, language }) }}>
      <span>{id}</span><i className="x-icon" data-icon="copy" data-size="12" aria-hidden="true" />
    </button>
  )
}
