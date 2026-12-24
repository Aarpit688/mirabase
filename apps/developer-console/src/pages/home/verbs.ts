/**
 * What Home does that the registry (`VERBS`) does not name: Ignore a failed file, and where the failed requests of an
 * agent are listed. Confirm, Reject, Correct and Reprocess are the verbs of the Memory and Files pages, read through
 * the registry.
 */
import type { RequestLog } from "../../observe/types.ts"
import { placeHref } from "../../routes.ts"
import type { FailCause } from "./needs-model.ts"

/** The most failed files one Space keeps set aside (`shell/store.ts` keeps lists short). */
export const IGNORED_MAX = 500

/** Sets a failed file aside in this browser: the newest last, each file once. */
export function withIgnored(ignored: readonly string[], entryId: string): readonly string[] {
  return [...ignored.filter((id) => id !== entryId), entryId].slice(-IGNORED_MAX)
}

/** Takes a file back out of the ones set aside (Undo). */
export function withoutIgnored(ignored: readonly string[], entryId: string): readonly string[] {
  return ignored.filter((id) => id !== entryId)
}

/**
 * The failed requests behind a row, on the request log. The log keeps server errors (5xx) and refusals (4xx: a rate
 * limit, a missing permission) apart, and lists only requests made with a key unless told otherwise: the link asks for
 * the kind the row speaks of, so that it never opens an empty list. An agent a person signed in to has no key to
 * filter by.
 */
export function failedRequestsHref(cause: FailCause | undefined, sample?: Pick<RequestLog, "key_id" | "auth">): string {
  return placeHref("activity", {
    agent: sample?.key_id,
    status: cause === undefined ? undefined : cause === "server" ? "failed" : "4xx",
    source: sample === undefined ? "all" : sample.key_id === undefined ? sample.auth : undefined,
  })
}
