/**
 * A failure in the person's language. No `.tsx` is read here, so a page's verbs can use it in a test without a DOM.
 */
import { ApiError } from "../api.ts"
import { lookup, type Language, type Translate } from "../i18n.ts"
import { xText } from "./strings.ts"

/** The capability a 403 names: the envelope's `required_capability`, else the one the engine's message names. */
function capabilityOf(error: ApiError): string | undefined {
  return error.requiredCapability ?? /lacks ([a-z]+:[a-z]+)/u.exec(error.message)?.[1]
}

function statusKey(status: number): string | undefined {
  if (status === 400 || status === 422) return "error.status.400"
  if (status === 401 || status === 403 || status === 404 || status === 409 || status === 413) return `error.status.${String(status)}`
  if (status === 429) return "error.rate_limited"
  return status >= 500 ? "error.status.5xx" : undefined
}

/** The engine's own error types: their text comes from the runtime, never from the console. */
const isFault = (error: unknown): boolean => error instanceof TypeError || error instanceof ReferenceError || error instanceof RangeError || error instanceof SyntaxError

/**
 * Why a call failed, as one sentence: the console's sentence for the API's code, the capability a 403 asks for, the
 * sentence for the status; the server's own sentence only where the console has none. An `Error` the console throws
 * on purpose already carries translated text; a fault of the page says to reload.
 */
export function reasonOfError(error: unknown, t: Translate, language: Language): string {
  const unexpected = t("error.unexpected")
  if (error instanceof ApiError) {
    const capability = error.status === 403 ? capabilityOf(error) : undefined
    const own = lookup(language, `error.${error.code}`, "")
    if (own !== "" && !(error.code === "forbidden" && capability !== undefined)) return own
    if (capability !== undefined) return t("error.capability", { capability: lookup(language, `cap.${capability}`, capability) })
    if (error.status === 0 && error.code === "network_error") return t("error.network_error")
    const byStatus = statusKey(error.status)
    if (byStatus !== undefined) return lookup(language, byStatus, unexpected)
    return error.message === "" ? unexpected : error.message
  }
  if (isFault(error)) return unexpected
  return error instanceof Error && error.message !== "" ? error.message : unexpected
}

/** A verb's label inside a sentence: `Move to trash` -> `move to trash`, `Copy ID` -> `copy ID`. */
function inSentence(label: string, language: Language): string {
  return language === "zh" ? label : `${label.slice(0, 1).toLocaleLowerCase(language)}${label.slice(1)}`
}

/** `Could not confirm. Your role does not allow this action.`: what was not done (a verb's label) and why. */
export function couldNot(what: string, error: unknown, t: Translate, language: Language): string {
  return xText(language)("couldNot", { what: inSentence(what, language), why: reasonOfError(error, t, language) })
}
