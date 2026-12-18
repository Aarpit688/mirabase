import { randomBytes } from "node:crypto"

import type { Transaction } from "@mirabase/database"

import { API_KEY_ISSUER, API_KEY_TOKEN_PREFIX, generateApiKeyToken, hashApiKeyToken, type Capability } from "../../access/auth/index.js"
import { managedKeySql, mcpConnectionRevokeSql } from "../../developer-api/account-state.js"
import { EngineError } from "../../engine-error.js"
import type { MetadataScopeGroups } from "../../entries/entry-metadata.js"
import { requireHostedPorts } from "../../hosted-seam/ports.js"
import type { ApiKeySealRing } from "../../security/api-key-seal.js"
import { newId } from "../../ids.js"
import { utcTimestampText } from "../../lifecycle/llm-usage-events.js"
import { rebindTreeJobsToKey } from "../../tree-jobs/store.js"
import { rebindWebhooksToKey } from "../../webhooks/store.js"
import { auditGovernance, type GovernanceTx, type LockedKeys, type LockedPrincipals } from "./tx.js"

/**
 * API key rows. Every key row has its identity row (`principal_identities`, issuer `API_KEY_ISSUER`, subject = key id):
 * the directory resolves a key's principal through it, so the two are written together, only here.
 */

/** Length of the key fragment shown in listings: `mb_live_` plus 8 base64url characters. */
const API_KEY_PREFIX_LENGTH = API_KEY_TOKEN_PREFIX.length + 8

/**
 * The columns of a key's view, with timestamps as UTC text (`cloud-api/api-key-service.ts` `apiKeyView`). The sealed
 * token itself is never among them: only the id of the ring key that sealed it, which says whether the key can be shown
 * again.
 */
export const API_KEY_VIEW_COLUMNS = `id, principal_id, name, prefix, capabilities, allowed_space_ids, metadata_scope,
  ${utcTimestampText("expires_at")} AS expires_text, ${utcTimestampText("revoked_at")} AS revoked_text,
  ${utcTimestampText("last_used_at")} AS last_used_text,
  created_by, issued_by_key_id, ${utcTimestampText("created_at")} AS created_text,
  token_seal_kid, reveal_opt_out, (expires_at IS NOT NULL AND expires_at <= clock_timestamp()) AS expired`

export type ApiKeyRow = {
  readonly id: string
  readonly principal_id: string
  readonly name: string
  readonly prefix: string
  readonly capabilities: readonly Capability[]
  readonly allowed_space_ids: readonly string[] | null
  readonly metadata_scope: unknown
  readonly expires_text: string | null
  readonly revoked_text: string | null
  readonly last_used_text: string | null
  readonly created_by: string
  readonly issued_by_key_id: string | null
  readonly created_text: string
  /** The ring key that sealed the token (`security/api-key-seal.ts`); null when no copy is kept. */
  readonly token_seal_kid?: string | null
  /** True when the key was issued with `revealable: false`; null or false otherwise. */
  readonly reveal_opt_out?: boolean | null
  /** Past its expiry. */
  readonly expired?: boolean
}

export type NewKey = {
  readonly tenantId: string
  readonly principalId: string
  readonly name: string
  readonly capabilities: readonly Capability[]
  readonly allowedSpaceIds?: readonly string[] | null | undefined
  /** Stored form (`metadataScopeGroups` in `entries/entry-metadata.ts`). Absent: not narrowed by metadata. */
  readonly metadataScope?: MetadataScopeGroups | undefined
  /** Passed to PostgreSQL as is; never parsed as a JS Date. */
  readonly expiresAt?: string | undefined
  readonly createdBy: string
  readonly issuedByKeyId?: string | undefined
  /**
   * Keeps a sealed copy of the token so the key can be shown again. Absent: no copy, as for every key issued before
   * migration `api-key-reveal`. Ignored for a key without a token.
   */
  readonly seal?: ApiKeySealRing | undefined
  /** Records that the key was issued with `revealable: false`; rotation keeps it. */
  readonly revealOptOut?: boolean | undefined
  /**
   * `token` (default): a `mb_live_` key whose plaintext is returned once. `none`: a key with no usable plaintext (the
   * secret is the hash of a random value nobody sees), for credentials that authenticate another way, such as an MCP
   * connection's access tokens; `prefix` names its kind in listings and must not start with `mb_live_`.
   *
   * `mark` is required with `none`: it runs right after the two inserts, in the same transaction, and must make the
   * row a managed key. Without
   * it the row would be a `static` key nobody holds the plaintext of. `insertKey` checks afterwards that the row is
   * managed (`managedKeySql()`) and throws otherwise, which rolls the transaction back.
   */
  readonly credential?:
    | { readonly kind: "token" }
    | {
      readonly kind: "none"
      readonly prefix: string
      readonly mark: (tx: Transaction, keyId: string) => Promise<void>
    }
    | undefined
}

/**
 * Every statement that revokes a key drops its sealed token in the same statement: a revoked key is never shown again,
 * and its plaintext should not outlive it at rest. The view keeps `token_seal_kid` cleared as well.
 */
const CLEAR_SEALED_TOKEN = "token_sealed = NULL, token_seal_kid = NULL"

/**
 * Inserts a key row and its identity row. Performs no permission check and writes no audit row: issuing is audited by
 * the caller, which knows the action (`api_key.issue`, an MCP connection, the bootstrap command). A caller that skips
 * the audit leaves a key nobody recorded; see the "Audit" list in `governance/README.md`.
 */
export async function insertKey(tx: Transaction, input: NewKey): Promise<{ readonly row: ApiKeyRow; readonly token?: string }> {
  const id = newId("key")
  const credential = input.credential ?? { kind: "token" }
  if (credential.kind === "none" && credential.prefix.startsWith(API_KEY_TOKEN_PREFIX)) {
    throw new Error("governance: a key without a token cannot carry the mb_live_ prefix")
  }
  const token = credential.kind === "token" ? generateApiKeyToken() : undefined
  const prefix = token === undefined ? credential.kind === "none" ? credential.prefix : "" : token.slice(0, API_KEY_PREFIX_LENGTH)
  const secret = hashApiKeyToken(token ?? randomBytes(32).toString("base64url"))
  const sealed = token === undefined || input.seal === undefined || input.revealOptOut === true
    ? undefined
    : input.seal.seal(token, { tenantId: input.tenantId, keyId: id })
  const row = (await tx.query<ApiKeyRow>(
    `INSERT INTO api_keys (tenant, id, principal_id, name, prefix, secret_hash, capabilities,
                           allowed_space_ids, expires_at, created_by, issued_by_key_id, metadata_scope,
                           token_sealed, token_seal_kid, reveal_opt_out)
     VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8::text[], $9::timestamptz, $10, $11, $12::jsonb, $13, $14, $15)
     RETURNING ${API_KEY_VIEW_COLUMNS}`,
    [input.tenantId, id, input.principalId, input.name, prefix, secret,
      input.capabilities, input.allowedSpaceIds ?? null, input.expiresAt ?? null, input.createdBy,
      input.issuedByKeyId ?? null,
      input.metadataScope === undefined ? null : JSON.stringify(input.metadataScope),
      sealed?.sealed ?? null, sealed?.kid ?? null, input.revealOptOut === true ? true : null],
  )).rows[0]
  if (row === undefined) throw new EngineError("internal_error", 500, "API key insert returned no row")
  await tx.query(
    "INSERT INTO principal_identities (issuer, subject, principal_id) VALUES ($1, $2, $3)",
    [API_KEY_ISSUER, id, input.principalId],
  )
  if (credential.kind === "none") {
    await credential.mark(tx, id)
    const managed = (await tx.query<{ readonly managed: boolean }>(
      `SELECT ${managedKeySql()} AS managed FROM api_keys WHERE tenant = $1 AND id = $2`, [input.tenantId, id],
    )).rows[0]?.managed
    if (managed !== true) throw new EngineError("internal_error", 500, "a key without a token must be marked as managed")
  }
  return token === undefined ? { row } : { row, token }
}

/**
 * Every unrevoked key of these principals (expired ones included), revoked; a key of an MCP connection (`managed`, as
 * the hosted schema marks it) takes its connection with it (`mcpConnectionRevokeSql`, a no-op without the hosted
 * schema). Each is audited `api_key.revoke`, in id order.
 */
export async function revokeKeysOfPrincipals(g: GovernanceTx, principals: LockedPrincipals): Promise<{
  readonly static: number; readonly managed: number; readonly ids: readonly string[]
}> {
  if (principals.length === 0) return { static: 0, managed: 0, ids: [] }
  const keys = (await g.tx.query<{ readonly id: string; readonly managed: boolean }>(
    `UPDATE api_keys SET revoked_at = clock_timestamp(), ${CLEAR_SEALED_TOKEN}
      WHERE tenant = $1 AND principal_id = ANY($2::text[]) AND revoked_at IS NULL
      RETURNING id, ${managedKeySql()} AS managed`,
    [g.tenant, principals],
  )).rows.toSorted((a, b) => a.id.localeCompare(b.id))
  for (const key of keys) {
    if (key.managed) await g.tx.query(mcpConnectionRevokeSql(), [g.tenant, key.id])
    await auditGovernance(g, "api_key.revoke", "api_key", key.id)
  }
  const managed = keys.filter((key) => key.managed).length
  return { static: keys.length - managed, managed, ids: keys.map((key) => key.id) }
}

/**
 * Revokes one locked, unrevoked key: the row, then (an MCP connection's key) its connection, audited `api_key.revoke`.
 * Key → connection → tokens is the lock order of MCP connections. `audit` places the
 * audit row: `after_connection` (a single revocation, `DELETE /v2/api-keys/{id}`), `before_connection` (a settlement of
 * many keys, which audits each key as soon as its row changes) or `none` (a rotation audits the pair later, in
 * `reissueKey`). The statement order is part of the SQL trace the step-0 snapshots pin.
 */
export async function revokeKey(
  g: GovernanceTx,
  keys: LockedKeys,
  key: { readonly id: string; readonly managed: boolean },
  audit: "after_connection" | "before_connection" | "none",
): Promise<void> {
  if (!keys.includes(key.id)) throw new Error(`governance: key ${key.id} is not locked`)
  await revokeKeyRow(g.tx, g.tenant, key.id)
  if (audit === "before_connection") await auditGovernance(g, "api_key.revoke", "api_key", key.id)
  if (key.managed) await g.tx.query(mcpConnectionRevokeSql(), [g.tenant, key.id])
  if (audit === "after_connection") await auditGovernance(g, "api_key.revoke", "api_key", key.id)
}

/** The revocation statement alone (a rotation audits the revoke after the issue; see `reissueKey`). */
export async function revokeKeyRow(tx: Transaction, tenant: string, keyId: string): Promise<void> {
  await tx.query(`UPDATE api_keys SET revoked_at = clock_timestamp(), ${CLEAR_SEALED_TOKEN} WHERE tenant = $1 AND id = $2`, [tenant, keyId])
}

/**
 * Managed keys revoked by id, unaudited, only those still live: the key part of disconnecting an MCP connection, whose
 * own audit is the connection's (`oauth.grant_revoke`). The connection rows are the caller's. A static key is never
 * touched here (`managedKeySql()`, FALSE on the open schema): static keys are revoked with an audit row
 * (`revokeKey`, `revokeKeysOfPrincipals`).
 */
export async function revokeKeysQuietly(tx: Transaction, tenant: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await tx.query(
    `UPDATE api_keys SET revoked_at = clock_timestamp(), ${CLEAR_SEALED_TOKEN}
      WHERE tenant = $1 AND id = ANY($2::text[]) AND revoked_at IS NULL AND ${managedKeySql()}`,
    [tenant, ids],
  )
}

export type ReissuedKey = { readonly row: ApiKeyRow; readonly token: string }

/**
 * The replacement half of a rotation, after the old key was revoked in this transaction: a new key of the same name,
 * principal, Spaces, metadata scope and expiry with the given capabilities and creator; on a prepaid deployment its
 * token limit carries over (`ports.billing.carryKeyLimitOnRotation`, as `rotateApiKey` always did).
 *
 * `rebindWork`: webhooks and queued or running tree jobs of the old key move to the new one. The team settlement of a
 * removal or demotion does that; an open-core rotation does it only with `MIRABASE_ROTATION_REBINDS_WORK=on`
 * (`keyRotationRebindsWork`), otherwise a webhook of the old key is disabled at its next delivery.
 *
 * Audit rows: `api_key.revoke` of the old key first when `auditRevoke` (a rotation audits the pair after the insert),
 * then `api_key.issue` of the new one.
 */
export async function reissueKey(
  g: GovernanceTx,
  previous: {
    readonly id: string
    readonly principalId: string
    readonly name: string
    readonly allowedSpaceIds: readonly string[] | null
    readonly metadataScope: MetadataScopeGroups | null
    readonly expiresAt: string | null
    /** The old key was issued with `revealable: false`: the replacement is not revealable either. */
    readonly revealOptOut?: boolean | undefined
  },
  options: {
    readonly capabilities: readonly Capability[]
    readonly createdBy: string
    /** Seals the replacement's token (`NewKey.seal`), unless the old key opted out. */
    readonly seal?: ApiKeySealRing | undefined
    readonly issuedByKeyId?: string | undefined
    readonly carryLimit: boolean
    readonly rebindWork: boolean
    readonly auditRevoke: boolean
  },
): Promise<ReissuedKey> {
  const issued = await insertKey(g.tx, {
    tenantId: g.tenant,
    createdBy: options.createdBy,
    issuedByKeyId: options.issuedByKeyId,
    principalId: previous.principalId,
    name: previous.name,
    capabilities: options.capabilities,
    ...(previous.allowedSpaceIds === null ? {} : { allowedSpaceIds: previous.allowedSpaceIds }),
    // Do not drop: without it a key with a metadata scope would be replaced by an unscoped one.
    ...(previous.metadataScope === null ? {} : { metadataScope: previous.metadataScope }),
    ...(previous.expiresAt === null ? {} : { expiresAt: previous.expiresAt }),
    seal: options.seal,
    revealOptOut: previous.revealOptOut,
  })
  if (issued.token === undefined) throw new EngineError("internal_error", 500, "a reissued key has a token")
  if (options.carryLimit) {
    await requireHostedPorts("prepaid tokens (MIRABASE_DEVELOPER_BILLING)").billing.carryKeyLimitOnRotation(
      g.tx, g.tenant, { fromKeyId: previous.id, toKeyId: issued.row.id, actor: `principal:${g.actor.principal_id}` },
    )
  }
  if (options.rebindWork) await rebindWorkToKey(g, previous.id, issued.row.id)
  if (options.auditRevoke) await auditGovernance(g, "api_key.revoke", "api_key", previous.id)
  await auditGovernance(g, "api_key.issue", "api_key", issued.row.id)
  return { row: issued.row, token: issued.token }
}

/** Webhooks and in-flight tree jobs of `from` now act with `to`. */
export async function rebindWorkToKey(g: GovernanceTx, from: string, to: string): Promise<void> {
  await rebindWebhooksToKey(g.tx, g.tenant, from, to)
  await rebindTreeJobsToKey(g.tx, g.tenant, from, to)
}

/**
 * Narrows or widens a live key's capabilities and Spaces in place: only for keys without a token the holder could have
 * copied (an MCP connection's key, re-consented). Static keys are immutable; they are rotated instead. The condition is
 * `managedKeySql()` (`kind <> 'static'` on the hosted schema), so it would also match another managed kind such as
 * the reserved `connector`; the only caller passes the grant's own key.
 */
export async function setKeyScope(
  g: GovernanceTx, keys: LockedKeys, keyId: string, scope: { readonly capabilities: readonly Capability[]; readonly allowedSpaceIds: readonly string[] | null },
): Promise<void> {
  if (!keys.includes(keyId)) throw new Error(`governance: key ${keyId} is not locked`)
  await g.tx.query(
    `UPDATE api_keys SET capabilities = $3::text[], allowed_space_ids = $4::text[]
      WHERE tenant = $1 AND id = $2 AND ${managedKeySql()} AND revoked_at IS NULL`,
    [g.tenant, keyId, scope.capabilities, scope.allowedSpaceIds],
  )
}

export { keyRotationRebindsWork } from "../../developer-api/key-rotation-config.js"
