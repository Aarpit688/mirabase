/**
 * Sign-out, in the order that loses nothing: unsaved text and files on their way are asked about, the held decision is
 * sent with the session that made it, and then nothing of the account stays in this tab.
 */
import { leaveBlocked, mayLeave } from "../unsaved.ts"
import { flushHeld, resetHeld } from "./held.ts"
import { resetNeeds } from "./needs-store.ts"
import { clearStore } from "./store.ts"
import { resetUploads, uploadCounts, uploadQueue } from "./upload-store.ts"

/** Sign-out waits this long for a held decision to arrive: a server that does not answer must not keep the person. */
export const SIGN_OUT_WAIT_MS = 4000

/** What the frame's stores hold for the account: decisions, uploads and counts. For sign-out and a change of account. */
export function forgetWork(): void {
  resetHeld()
  resetUploads()
  resetNeeds()
}

/** `stopUploads` asks about files that are still uploading (their number); `out` ends the session. */
export async function signOutWith(out: () => void, stopUploads: (files: number) => boolean): Promise<void> {
  if (leaveBlocked() || !mayLeave(() => { void signOutWith(out, stopUploads) })) return
  const { active } = uploadCounts(uploadQueue().items)
  if (active > 0 && !stopUploads(active)) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([flushHeld(), new Promise<void>((resolve) => { timer = setTimeout(resolve, SIGN_OUT_WAIT_MS) })])
  clearTimeout(timer)
  forgetWork()
  clearStore()
  out()
}
