import { ApiError, type Api, type BillingBalance } from "./api.ts"

/**
 * Whether this deployment sells tokens, read once and shared by every part of the hosted console that needs it: the
 * Billing item in the sidebar, the plan line on the Usage page and the token section under it (`/v2/billing/usage`).
 *
 * A deployment that does not sell tokens has no `/v2/billing/*` routes at all (404 `route not found`). Every probe of
 * them lands in the account's request log, so the console asks at most once per page load and, after a 404, does not
 * ask this API again for a day (HOSTED report 2026-12-12: the console asked for the balance and the token usage
 * on every visit to a deployment without billing). The handshake document (`/.well-known/mirabase`, `features`) is
 * read first: an engine that lists `billing` there is asked at once, whatever this browser last learned.
 *
 * The Billing page itself still reads the balance when it is opened (typing its address works before the sidebar knows).
 */
export const BILLING_FEATURE = "billing"

/** How long a 404 from the balance read keeps the console from asking again. */
export const ASK_AGAIN_AFTER_MS = 24 * 60 * 60 * 1000

const NO_BILLING_KEY = "mb_console_no_billing"

export type BillingRead =
  /** The deployment does not sell tokens (404), or this browser learned so in the last day. */
  | { readonly state: "absent" }
  /** The deployment sells tokens, but this reader may not see billing (403, a Member). */
  | { readonly state: "denied" }
  /** The read failed for another reason; the next caller asks again. */
  | { readonly state: "failed"; readonly error: unknown }
  | { readonly state: "ok"; readonly balance: BillingBalance }

type BillingApi = Pick<Api, "baseUrl" | "billingBalance" | "features">

const reads = new WeakMap<BillingApi, Promise<BillingRead>>()

/** The one shared read for this `Api`. A failed read is not kept: the next caller asks again. */
export function readBilling(api: BillingApi, now: () => number = Date.now): Promise<BillingRead> {
  const kept = reads.get(api)
  if (kept !== undefined) return kept
  const read: Promise<BillingRead> = probe(api, now).then((result) => {
    // Drop only this read: after `forgetBillingRead` a newer one may already be kept.
    if (result.state === "failed" && reads.get(api) === read) reads.delete(api)
    return result
  })
  reads.set(api, read)
  return read
}

/**
 * Drops the shared read for this `Api`. The `Api` lives as long as the page, so the console calls this whenever the
 * signed-in account or its role may have changed (sign-in, sign-out, a lost session, an accepted invitation, a role
 * change on the Team page): a Member's 403 must not hide Billing from the Owner who signs in next on the same tab.
 * The stored 404 is about the deployment, not the account, and stays.
 */
export function forgetBillingRead(api: BillingApi): void {
  reads.delete(api)
}

/** Whether the token section may ask `/v2/billing/usage`: only where the balance read answered. */
export function tokenUsageAllowed(read: BillingRead): boolean {
  return read.state === "ok" || read.state === "failed"
}

async function probe(api: BillingApi, now: () => number): Promise<BillingRead> {
  const listed = (await api.features().catch(() => new Set<string>())).has(BILLING_FEATURE)
  if (!listed && absentSince(api.baseUrl, now()) !== undefined) return { state: "absent" }
  try {
    const balance = await api.billingBalance()
    forgetAbsent(api.baseUrl)
    return { state: "ok", balance }
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      rememberAbsent(api.baseUrl, now())
      return { state: "absent" }
    }
    if (error instanceof ApiError && error.status === 403) return { state: "denied" }
    return { state: "failed", error }
  }
}

function keyOf(baseUrl: string): string {
  return `${NO_BILLING_KEY}:${baseUrl}`
}

/** When this browser last saw the balance answer 404 for this API, if that was less than a day ago. */
function absentSince(baseUrl: string, at: number): number | undefined {
  try {
    const raw = localStorage.getItem(keyOf(baseUrl))
    if (raw === null) return undefined
    const since = Number(raw)
    return Number.isFinite(since) && since <= at && at - since < ASK_AGAIN_AFTER_MS ? since : undefined
  } catch {
    return undefined
  }
}

function rememberAbsent(baseUrl: string, at: number): void {
  try {
    localStorage.setItem(keyOf(baseUrl), String(at))
  } catch {
    // Storage refused: the next page load asks again.
  }
}

function forgetAbsent(baseUrl: string): void {
  try {
    localStorage.removeItem(keyOf(baseUrl))
  } catch {
    // Storage refused: nothing was kept.
  }
}
