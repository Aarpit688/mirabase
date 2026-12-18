import { timingSafeEqual } from "node:crypto"

import type { Transaction } from "@mirabase/database"

import { hashApiKeyToken, type AuthContext } from "../access/auth/index.js"
import { acquireAdvisoryXactLock } from "../db/advisory-lock.js"
import { EngineError } from "../engine-error.js"
import { keyRevealSeam } from "../hosted-seam/ports.js"
import { log } from "../observability/logger.js"
import type { ApiKeySealRing } from "../security/api-key-seal.js"
import { declaresCloudOidc } from "./runtime-config.js"

/**
 * Showing an API key again (`POST /v2/api-keys/{id}/reveal`): the errors, the hourly limits and the opening of the
 * sealed token. The authority checks are those of rotation and live in `api-key-service.ts` (`revealApiKey`), which
 * calls these in its transaction.
 */

/**
 * Whether a request made with an API key may show keys at all. A key is a bearer credential that agents, scripts and CI
 * jobs hold, and a key of a person with all capabilities and no Space restriction (what the console issues when it
 * connects an agent) has the authority of rotation over every key of the account. Rotation is visible (the old key
 * stops working) and issuing leaves `issued_by_key_id`; a reveal leaves only an audit row, and the tokens it read
 * outlive the key that read them. So showing a key needs a person: a console session or an OIDC sign-in.
 *
 * One exception keeps a deployment without sign-in usable: there the console runs behind `mirabase web`, which sends
 * the key the operator configured, normally the root key that the bootstrap command (or the starter) printed. On a
 * deployment that has neither console sessions (the hosted build) nor OIDC, every key issued through the API records
 * the key that issued it, so a key with no `issued_by_key_id` was issued by the operator's command (bootstrap or
 * recovery, with the owner database connection). Such a key may show keys; keys issued from it, such as the agents'
 * keys the console creates, may not.
 *
 * Runs in the reveal transaction after the calling key's row is locked. Throws 403 `forbidden`.
 */
export async function assertCredentialMayShowKeys(
  tx: Transaction,
  env: Readonly<Record<string, string | undefined>>,
  issuer: AuthContext,
): Promise<void> {
  const keyId = issuer.api_key?.key_id
  if (keyId === undefined) return
  if (keyRevealSeam().hosted || declaresCloudOidc(env)) {
    throw new EngineError("forbidden", 403, "A request made with an API key cannot show API keys: sign in to the console to show one")
  }
  const row = (await tx.query<{ readonly issued_by_key_id: string | null }>(
    "SELECT issued_by_key_id FROM api_keys WHERE tenant = $1 AND id = $2", [issuer.tenant_id, keyId],
  )).rows[0]
  if (row === undefined || row.issued_by_key_id !== null) {
    throw new EngineError(
      "forbidden", 403,
      "Only the root key issued by the operator can show API keys: a key issued through the API, such as an agent's key, cannot",
    )
  }
}

/** Successful reveals one principal may make in an hour, across its keys and sessions. */
export const KEY_REVEALS_PER_PRINCIPAL_PER_HOUR = 10
/** Successful reveals one tenant may make in an hour, whoever makes them. */
export const KEY_REVEALS_PER_TENANT_PER_HOUR = 30

/**
 * Why a key cannot be shown again, as `reveal_unavailable` in the key's view. Absent when it can.
 *
 * - `managed`: the key of an MCP connection; it has no token anyone could copy.
 * - `not_live`: revoked or expired. Revocation also deletes the sealed copy.
 * - `not_configured`: this deployment keeps no sealed copies (`MIRABASE_API_KEY_SEAL_KEYS` is unset).
 * - `opted_out`: issued with `revealable: false`; its rotations keep that.
 * - `not_sealed`: issued without a sealed copy, before the deployment kept them. Rotating it gives a key that can be
 *   shown again.
 * - `seal_key_retired`: the ring key that sealed it was removed from `MIRABASE_API_KEY_SEAL_KEYS`. Rotate it.
 */
export const REVEAL_UNAVAILABLE_REASONS = ["managed", "not_live", "not_configured", "opted_out", "not_sealed", "seal_key_retired"] as const
export type RevealUnavailableReason = (typeof REVEAL_UNAVAILABLE_REASONS)[number]

export type RevealFacts = {
  readonly managed: boolean
  readonly live: boolean
  readonly sealKid: string | null
  readonly optedOut: boolean
}

/** The reason a key cannot be shown again, or `undefined` when it can. The order is the order of the list above. */
export function revealUnavailableReason(key: RevealFacts, ring: ApiKeySealRing | undefined): RevealUnavailableReason | undefined {
  if (key.managed) return "managed"
  if (!key.live) return "not_live"
  if (ring === undefined) return "not_configured"
  if (key.optedOut) return "opted_out"
  if (key.sealKid === null) return "not_sealed"
  if (!ring.opens(key.sealKid)) return "seal_key_retired"
  return undefined
}

/** 503 `key_reveal_unavailable`: the deployment keeps no sealed copies, so no key can be shown again. */
export function keyRevealUnavailable(): EngineError {
  return new EngineError(
    "key_reveal_unavailable", 503,
    "This deployment does not keep API keys for showing again", undefined, false,
  )
}

const NOT_REVEALABLE_MESSAGES: Readonly<Record<Exclude<RevealUnavailableReason, "managed" | "not_live" | "not_configured">, string>> = {
  opted_out: "This API key was issued with revealable: false and cannot be shown again",
  not_sealed: "This API key was issued before keys could be shown again: rotate it to get one that can",
  seal_key_retired: "The key that sealed this API key is no longer configured: rotate it to get one that can be shown again",
}

/** 409 `key_not_revealable`, for a live static key without a usable sealed copy. */
export function keyNotRevealable(reason: keyof typeof NOT_REVEALABLE_MESSAGES): EngineError {
  return new EngineError("key_not_revealable", 409, NOT_REVEALABLE_MESSAGES[reason], "key_id", false)
}

/**
 * 403 `recent_sign_in_required`: showing a key again needs a sign-in younger than the deployment allows. The open build
 * never throws it; an edition with console sign-in throws it from its recent sign-in check (`hosted-seam/ports.ts`
 * `keyReveal`).
 */
export function recentSignInRequired(): EngineError {
  return new EngineError("recent_sign_in_required", 403, "Sign in again to show an API key", undefined, false)
}

/** 429 `key_reveal_limit_reached`; `Retry-After` is the time until the oldest counted reveal is an hour old. */
export class KeyRevealLimitError extends EngineError {
  constructor(readonly retryAfterSeconds: number, perHour: number, who: "principal" | "account") {
    super(
      "key_reveal_limit_reached", 429,
      `API keys can be shown again at most ${String(perHour)} times per hour ${who === "principal" ? "by one principal" : "in one account"}`,
      undefined, true,
    )
  }
}

/**
 * Takes one reveal from the hourly allowances of the caller's principal and tenant, or throws `KeyRevealLimitError`.
 * The count is the allowed `api_key.reveal` audit rows of the last hour (index `access_events_key_reveal_ix`), so it
 * holds across processes; the row of this reveal is written by the caller in the same transaction. A transaction lock
 * per tenant serializes reveals of one tenant, so two at once cannot both take the last one.
 */
export async function takeKeyReveal(tx: Transaction, auth: AuthContext): Promise<void> {
  await acquireAdvisoryXactLock(tx, ["api_key.reveal", auth.tenant_id])
  const row = (await tx.query<{
    readonly principal: number
    readonly tenant: number
    readonly principal_wait: number | null
    readonly tenant_wait: number | null
  }>(
    `SELECT count(*) FILTER (WHERE principal_id = $2)::int AS principal,
            count(*)::int AS tenant,
            ceil(extract(epoch FROM min(created_at) FILTER (WHERE principal_id = $2) + interval '1 hour' - now()))::int AS principal_wait,
            ceil(extract(epoch FROM min(created_at) + interval '1 hour' - now()))::int AS tenant_wait
       FROM access_events
      WHERE tenant = $1 AND action = 'api_key.reveal' AND outcome = 'allowed' AND created_at > now() - interval '1 hour'`,
    [auth.tenant_id, auth.principal_id],
  )).rows[0]
  if (row === undefined) return
  if (row.principal >= KEY_REVEALS_PER_PRINCIPAL_PER_HOUR) {
    throw new KeyRevealLimitError(Math.max(1, row.principal_wait ?? 1), KEY_REVEALS_PER_PRINCIPAL_PER_HOUR, "principal")
  }
  if (row.tenant >= KEY_REVEALS_PER_TENANT_PER_HOUR) {
    throw new KeyRevealLimitError(Math.max(1, row.tenant_wait ?? 1), KEY_REVEALS_PER_TENANT_PER_HOUR, "account")
  }
}

/**
 * Refuses, before anything is counted or decrypted, a live key whose sealed copy is missing or was sealed by a ring key
 * that is no longer configured: a caller at the hourly limit learns what to do (rotate) rather than to wait.
 */
export function assertSealedCopyUsable(key: { readonly token_seal_kid?: string | null | undefined }, ring: ApiKeySealRing): void {
  const kid = key.token_seal_kid ?? null
  if (kid === null) throw keyNotRevealable("not_sealed")
  if (!ring.opens(kid)) throw keyNotRevealable("seal_key_retired")
}

/**
 * Opens the sealed token of a locked, live key and checks it against the stored hash. A value that does not open, or
 * opens to another token, is logged and refused like a key without a copy: it is never returned.
 */
export async function openSealedToken(
  tx: Transaction,
  ring: ApiKeySealRing,
  binding: { readonly tenantId: string; readonly keyId: string },
): Promise<string> {
  const row = (await tx.query<{ readonly token_sealed: Buffer | null; readonly token_seal_kid: string | null; readonly secret_hash: Buffer }>(
    "SELECT token_sealed, token_seal_kid, secret_hash FROM api_keys WHERE tenant = $1 AND id = $2",
    [binding.tenantId, binding.keyId],
  )).rows[0]
  if (row?.token_sealed === null || row?.token_sealed === undefined || row.token_seal_kid === null) throw keyNotRevealable("not_sealed")
  if (!ring.opens(row.token_seal_kid)) throw keyNotRevealable("seal_key_retired")
  let token: string
  try {
    token = ring.open({ sealed: row.token_sealed, kid: row.token_seal_kid }, binding)
  } catch (error) {
    log.error("api_key.reveal.open_failed", { key_id: binding.keyId, kid: row.token_seal_kid },
      error instanceof Error ? error : new TypeError("non-Error seal failure"))
    throw keyNotRevealable("seal_key_retired")
  }
  const hash = hashApiKeyToken(token)
  if (hash.length !== row.secret_hash.length || !timingSafeEqual(hash, row.secret_hash)) {
    log.error("api_key.reveal.hash_mismatch", { key_id: binding.keyId, kid: row.token_seal_kid })
    throw keyNotRevealable("not_sealed")
  }
  return token
}
