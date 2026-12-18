import { z } from "zod"

import type { Transaction } from "@mirabase/database"

import { guardTenantLifecycleWrite } from "../db/tenant-lifecycle-fence.js"
import { assertRecentSignInForKeyReveal, keyRevealSeam, requireHostedPorts } from "../hosted-seam/ports.js"
import type { DeveloperApiLimits } from "../developer-api/config.js"
import type { Engine } from "../engine.js"
import { EngineError } from "../engine-error.js"
import {
  AGENT_ROLE,
  API_KEY_TOKEN_PREFIX,
  CapabilitySchema,
  lockLiveApiKey,
  type AuthContext,
  type Capability,
  type LiveApiKey,
} from "../access/auth/index.js"
import { unauthorized } from "../access/auth/errors.js"
import { auditGovernanceAttempt, recordGovernanceEvent } from "../access/access-events.js"
import { assertNotSpaceBoundKey } from "./delegation-bounds.js"
import {
  assertCredentialMayShowKeys,
  assertSealedCopyUsable,
  keyNotRevealable,
  keyRevealUnavailable,
  openSealedToken,
  REVEAL_UNAVAILABLE_REASONS,
  revealUnavailableReason,
  takeKeyReveal,
} from "./api-key-reveal.js"
import type { ApiKeySealRing } from "../security/api-key-seal.js"
import { metadataScopeView, StoredMetadataScopeSchema, type MetadataScopeGroups } from "../entries/entry-metadata.js"
import { beginOptionalIdempotentCommand, completeOptionalIdempotentCommand } from "../requests/idempotency.js"
import { scopeEngine, selectVisibleSpaceIds, selectSpaceIdsVisibleToPrincipal } from "../access/tenant-scope.js"
import { assertTenantResourceRoom } from "./usage-counters.js"
import { assertPrincipalAuthority, TENANT_ADMIN_ROLE, type DirectoryFacts } from "../governance/policy.js"
import {
  API_KEY_VIEW_COLUMNS,
  continueGovernance,
  heldLocks,
  insertKey,
  keyRotationRebindsWork,
  reissueKey,
  revokeKey,
  revokeKeyRow,
  type ApiKeyRow,
} from "../governance/index.js"

export { assertPrincipalAuthority, TENANT_ADMIN_ROLE, type DirectoryFacts, type PrincipalAction } from "../governance/policy.js"


export type IssueApiKeyInput = {
  readonly principalId: string
  readonly name: string
  readonly capabilities: readonly Capability[]
  readonly allowedSpaceIds?: readonly string[]
  /**
   * Metadata scope in stored form (`metadataScopeGroups` in `entry-metadata.ts`). Absent means the key is not narrowed
   * by metadata.
   */
  readonly metadataScope?: MetadataScopeGroups
  /** Passed to PostgreSQL as is; never parsed as a JS Date. */
  readonly expiresAt?: string
  /**
   * Whether the key can be shown again (`POST /v2/api-keys/{id}/reveal`). Absent: yes when the deployment keeps sealed
   * copies (`MIRABASE_API_KEY_SEAL_KEYS`), no otherwise. `true` on a deployment that keeps none is a 503
   * `key_reveal_unavailable`; `false` is recorded and kept by rotation.
   */
  readonly revealable?: boolean
}

/** Contains no secret, so it is safe in responses and in the idempotency ledger. */
export const ApiKeyViewSchema = z.object({
  id: z.string(),
  principal_id: z.string(),
  name: z.string(),
  prefix: z.string(),
  capabilities: z.array(CapabilitySchema),
  allowed_space_ids: z.array(z.string()).optional(),
  /** Metadata scope in the shape given at issue time (migration 0115). Absent when the key has none. */
  metadata_scope: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
  expires_at: z.string().optional(),
  revoked_at: z.string().optional(),
  /** Time of the last API call made with the key, to the minute. Absent until first use. */
  last_used_at: z.string().optional(),
  created_by: z.string(),
  /** The key that issued or rotated this key. Absent for keys issued by an OIDC session or the bootstrap command. */
  issued_by_key_id: z.string().optional(),
  created_at: z.string(),
  /**
   * Whether `POST /v2/api-keys/{id}/reveal` can show the key again. Optional only for records written to the idempotency
   * ledger before it existed; every view built now has it.
   */
  revealable: z.boolean().optional(),
  /** Why the key cannot be shown again (`api-key-reveal.ts`). Absent when it can. */
  reveal_unavailable: z.enum(REVEAL_UNAVAILABLE_REASONS).optional(),
}).strict()

export type ApiKeyView = Readonly<z.infer<typeof ApiKeyViewSchema>>

/**
 * The plaintext token appears only here: in the response that issues or rotates a key, and in the response of a reveal.
 * The database stores a hash, and with `MIRABASE_API_KEY_SEAL_KEYS` a sealed copy. Callers must not log it.
 */
export type IssuedApiKey = ApiKeyView & { readonly token: string }

/**
 * An idempotent replay has no `token`: the plaintext is not stored, in the ledger either, so a lost token can only be
 * rotated.
 */
export type ApiKeyReceipt = ApiKeyView & { readonly token?: string }

function apiKeyView(row: ApiKeyRow, ring: ApiKeySealRing | undefined): ApiKeyView {
  const unavailable = revealUnavailableReason({
    managed: isManagedKey(row),
    live: row.revoked_text === null && row.expired !== true,
    sealKid: row.token_seal_kid ?? null,
    optedOut: row.reveal_opt_out === true,
  }, ring)
  return {
    id: row.id,
    principal_id: row.principal_id,
    name: row.name,
    prefix: row.prefix,
    capabilities: [...row.capabilities],
    ...(row.allowed_space_ids === null ? {} : { allowed_space_ids: [...row.allowed_space_ids] }),
    ...(row.metadata_scope === null ? {} : { metadata_scope: metadataScopeView(StoredMetadataScopeSchema.parse(row.metadata_scope)) }),
    ...(row.expires_text === null ? {} : { expires_at: row.expires_text }),
    ...(row.revoked_text === null ? {} : { revoked_at: row.revoked_text }),
    ...(row.last_used_text === null ? {} : { last_used_at: row.last_used_text }),
    created_by: row.created_by,
    ...(row.issued_by_key_id === null ? {} : { issued_by_key_id: row.issued_by_key_id }),
    created_at: row.created_text,
    revealable: unavailable === undefined,
    ...(unavailable === undefined ? {} : { reveal_unavailable: unavailable }),
  }
}

function forbiddenIssue(message: string): EngineError {
  return new EngineError("forbidden", 403, message)
}

export type TenantAdminFacts = {
  /** Capabilities the issuer may grant: its directory row intersected with the key it is using. */
  readonly grantable: readonly string[]
  readonly issuingKey: LiveApiKey | undefined
  /**
   * Whether the key is narrower than its principal (Spaces or capabilities). A narrowed credential cannot act as
   * another principal; see `assertActsForItself`.
   */
  readonly keyNarrowed: boolean
  readonly target: DirectoryFacts | undefined
}

type LockedAdmin = { readonly issuing: DirectoryFacts; readonly target: DirectoryFacts | undefined }

/**
 * Locks the issuer of a governance action, which must currently be a `tenant_admin` in the directory and not an agent.
 *
 * The check reads the directory rows under FOR SHARE in the transaction; `auth` only identifies the caller and is not
 * trusted for permissions. Both principals are locked in one statement in id order, so two opposite governance actions
 * cannot deadlock.
 */
async function lockAdminPrincipals(
  tx: Transaction,
  issuer: AuthContext,
  action: string,
  targetPrincipalId: string | undefined,
  lock: "FOR SHARE" | "FOR NO KEY UPDATE",
): Promise<LockedAdmin> {
  const ids = targetPrincipalId === undefined ? [issuer.principal_id] : [issuer.principal_id, targetPrincipalId]
  const principals = await tx.query<DirectoryFacts>(
    `SELECT id, roles, capabilities, created_by FROM principals
      WHERE tenant = $1 AND id = ANY($2::text[]) ORDER BY id ${lock}`,
    [issuer.tenant_id, [...new Set(ids)].sort()],
  )
  const issuing = principals.rows.find((row) => row.id === issuer.principal_id)
  if (issuing === undefined || !issuing.roles.includes(TENANT_ADMIN_ROLE) || issuing.roles.includes(AGENT_ROLE)) {
    throw forbiddenIssue(`Only an account Owner or Admin (on a self-hosted server, an admin key) can ${action}`)
  }
  return { issuing, target: principals.rows.find((row) => row.id === targetPrincipalId) }
}

function adminFacts({ issuing, target }: LockedAdmin, issuingKey: LiveApiKey | undefined): TenantAdminFacts {
  const grantable = issuing.capabilities.filter((capability) =>
    issuingKey === undefined || issuingKey.capabilities.includes(capability))
  return {
    grantable,
    issuingKey,
    keyNarrowed: issuingKey !== undefined
      && (issuingKey.allowed_space_ids !== null || issuingKey.metadata_scope !== null || grantable.length < issuing.capabilities.length),
    target,
  }
}

export async function lockTenantAdmin(
  tx: Transaction,
  issuer: AuthContext,
  action: string,
  targetPrincipalId?: string,
  lock: "FOR SHARE" | "FOR NO KEY UPDATE" = "FOR SHARE",
): Promise<TenantAdminFacts> {
  const locked = await lockAdminPrincipals(tx, issuer, action, targetPrincipalId, lock)
  const issuingKey = issuer.api_key === undefined ? undefined
    : await lockLiveApiKey(tx, issuer.tenant_id, issuer.principal_id, issuer.api_key.key_id)
  return adminFacts(locked, issuingKey)
}

type GovernedKey = ApiKeyRow & { readonly live: boolean }

/**
 * Entry point for revoke and rotate: locks the issuing key and the target key FOR UPDATE in one statement, in id order.
 *
 * Do not use `lockTenantAdmin` here: it takes FOR SHARE on the issuing key first, and a key acting on itself, or two
 * keys acting on each other, would deadlock on the upgrade. Requests from one key are serialized as a result. This lock
 * is taken before the idempotency advisory lock; the reverse order would create a lock cycle.
 *
 * After waiting, READ COMMITTED re-evaluates the row, so `live` reflects a committed revoke. An issuing key that is no
 * longer live is a 401; a target key that is no longer live is left to the caller.
 */
async function lockKeyGovernance(
  tx: Transaction,
  issuer: AuthContext,
  action: string,
  keyId: string,
): Promise<TenantAdminFacts & { readonly current: GovernedKey | undefined }> {
  // Reads the principal id without a lock so that both principals can be locked together in id order. The key row is
  // read again under the lock.
  const owner = (await tx.query<{ readonly principal_id: string }>(
    "SELECT principal_id FROM api_keys WHERE tenant = $1 AND id = $2", [issuer.tenant_id, keyId],
  )).rows[0]
  const locked = await lockAdminPrincipals(tx, issuer, action, owner?.principal_id, "FOR SHARE")
  const issuingKeyId = issuer.api_key?.key_id
  const rows = (await tx.query<GovernedKey>(
    `SELECT ${API_KEY_VIEW_COLUMNS},
            revoked_at IS NULL AND (expires_at IS NULL OR expires_at > clock_timestamp()) AS live
       FROM api_keys WHERE tenant = $1 AND id = ANY($2::text[]) ORDER BY id FOR UPDATE`,
    [issuer.tenant_id, issuingKeyId === undefined ? [keyId] : [issuingKeyId, keyId]],
  )).rows
  const issuing = rows.find((row) => row.id === issuingKeyId)
  if (issuingKeyId !== undefined
    && (issuing === undefined || !issuing.live || issuing.principal_id !== issuer.principal_id)) throw unauthorized()
  const issuingKey = issuing === undefined ? undefined : {
    capabilities: issuing.capabilities,
    allowed_space_ids: issuing.allowed_space_ids,
    metadata_scope: issuing.metadata_scope,
    expires_text: issuing.expires_text,
  }
  return { ...adminFacts(locked, issuingKey), current: rows.find((row) => row.id === keyId) }
}

/** Capabilities the key can actually use: those its principal still has. */
function effectiveCapabilities(key: GovernedKey, owner: DirectoryFacts): readonly Capability[] {
  return key.capabilities.filter((capability) => owner.capabilities.includes(capability))
}

/** An issuer that cannot grant every capability of the key can neither obtain its plaintext nor revoke it. */
function assertKeyWithinReach(capabilities: readonly string[], grantable: readonly string[]): void {
  if (capabilities.some((capability) => !grantable.includes(capability))) {
    throw forbiddenIssue("An API key cannot exceed the issuer's capabilities")
  }
}

/**
 * Issuing or transferring a key for another principal means acting as that principal. Only tenant-root authority allows
 * it. A narrowed credential cannot: switching principals would bypass the Space role check and expose an agent's
 * private memories.
 */
function assertActsForItself(keyNarrowed: boolean, issuer: AuthContext, principalId: string): void {
  if (keyNarrowed && principalId !== issuer.principal_id) {
    throw forbiddenIssue("A restricted API key can only act for its own principal")
  }
}

/**
 * What the caller wants to do to the target principal: `act_as` obtains a credential that acts as it (issue or rotate a
 * key), `govern` changes its capabilities, `revoke` revokes its keys.
 */
/**
 * Inserts a key row and its identity row. Performs no permission check; that is the caller's job. `developer-bootstrap`
 * uses it too.
 */
export async function insertApiKey(
  tx: Transaction,
  input: IssueApiKeyInput & {
    readonly tenantId: string
    readonly createdBy: string
    readonly issuedByKeyId?: string | undefined
    /** Keeps a sealed copy of the token (`NewKey.seal`) unless `revealable` is false. */
    readonly seal?: ApiKeySealRing | undefined
  },
): Promise<IssuedApiKey> {
  const { revealable, seal, ...rest } = input
  const { row, token } = await insertKey(tx, { ...rest, seal, revealOptOut: revealable === false })
  if (token === undefined) throw new EngineError("internal_error", 500, "a static API key has a token")
  return { ...apiKeyView(row, seal), token }
}

/** SQLSTATE codes for timestamps that pass zod but PostgreSQL rejects, such as an out-of-range offset or year. */
const INVALID_TIMESTAMP_CODES: ReadonlySet<unknown> = new Set(["22007", "22008", "22009"])

async function assertFutureExpiry(tx: Transaction, expiresAt: string | undefined): Promise<void> {
  if (expiresAt === undefined) return
  const invalid = () => new EngineError("validation_error", 422, "expires_at must be in the future", "expires_at")
  try {
    const row = (await tx.query<{ readonly future: boolean }>(
      "SELECT $1::timestamptz > clock_timestamp() AS future", [expiresAt],
    )).rows[0]
    if (row?.future !== true) throw invalid()
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && INVALID_TIMESTAMP_CODES.has(error.code)) {
      throw invalid()
    }
    throw error
  }
}

/** A key that expires cannot issue a key that outlives it. Compared in SQL; never parsed as a JS Date. */
async function assertExpiresWithinIssuer(
  tx: Transaction,
  issuingKey: LiveApiKey | undefined,
  expiresAt: string | undefined,
): Promise<void> {
  const limit = issuingKey?.expires_text ?? undefined
  if (limit === undefined) return
  const exceeds = () => forbiddenIssue("An API key cannot outlive the key that issues it")
  if (expiresAt === undefined) throw exceeds()
  const row = (await tx.query<{ readonly within: boolean }>(
    "SELECT $1::timestamptz <= $2::timestamptz AS within", [expiresAt, limit],
  )).rows[0]
  if (row?.within !== true) throw exceeds()
}

async function issueInTransaction(
  tx: Transaction,
  scoped: Engine,
  issuer: AuthContext,
  input: IssueApiKeyInput,
  idempotencyKey: string | undefined,
  limits: DeveloperApiLimits | undefined,
): Promise<ApiKeyReceipt> {
  assertNotManagedIssuer(issuer)
  await guardTenantLifecycleWrite(tx, issuer.tenant_id)
  const { grantable, issuingKey, keyNarrowed, target } = await lockTenantAdmin(tx, issuer, "issue API keys", input.principalId)
  const capabilities = [...new Set(input.capabilities)]
  const allowedSpaceIds = input.allowedSpaceIds === undefined ? undefined : [...new Set(input.allowedSpaceIds)]
  const decision = await beginOptionalIdempotentCommand(tx, {
    auth: issuer,
    key: idempotencyKey,
    operation: "v2:api-key:create",
    input: { principal_id: input.principalId, name: input.name, capabilities: capabilities.toSorted(),
      allowed_space_ids: allowedSpaceIds?.toSorted() ?? null, expires_at: input.expiresAt ?? null,
      // Omitted when there is no scope: existing idempotency records were hashed without it.
      ...(input.metadataScope === undefined ? {} : { metadata_scope: input.metadataScope }),
      // The same for `revealable`.
      ...(input.revealable === undefined ? {} : { revealable: input.revealable }) },
    responseSchema: ApiKeyViewSchema,
  })
  if (decision?.kind === "replay") return decision.body
  if (input.revealable === true && scoped.apiKeySeal === undefined) throw keyRevealUnavailable()
  // Prepaid tokens: a key with a token limit cannot issue keys, or it could issue itself one without a limit.
  if (limits?.prepaidBilling === true && issuer.api_key !== undefined) await requireHostedPorts("prepaid tokens (MIRABASE_DEVELOPER_BILLING)").billing.assertKeyMayIssueKeys(tx, issuer.tenant_id, issuer.api_key.key_id)
  // A key with a metadata scope cannot issue keys: there is no simple containment test to prove the new scope is not
  // wider.
  // The route allowlist already blocks this; this is the second check.
  if (issuingKey !== undefined && issuingKey.metadata_scope !== null) {
    throw forbiddenIssue("An API key with a metadata scope cannot issue API keys")
  }
  // Checked before the 404 so a narrowed key cannot probe whether a principal exists.
  assertActsForItself(keyNarrowed, issuer, input.principalId)
  if (target === undefined) throw new EngineError("not_found", 404, "Principal not found", "principal_id")
  await assertPrincipalAuthority(tx, issuer, target, "act_as")

  assertKeyWithinReach(capabilities, grantable)
  if (capabilities.some((capability) => !target.capabilities.includes(capability))) {
    throw forbiddenIssue("An API key cannot exceed its principal's capabilities")
  }
  if (allowedSpaceIds?.length === 0) {
    throw new EngineError("validation_error", 422, "allowed_space_ids must not be empty", "allowed_space_ids")
  }
  const issuerBound = issuingKey?.allowed_space_ids ?? undefined
  if (issuerBound !== undefined
    && (allowedSpaceIds === undefined || allowedSpaceIds.some((id) => !issuerBound.includes(id)))) {
    throw forbiddenIssue("An API key cannot exceed the issuer's Spaces")
  }
  if (allowedSpaceIds !== undefined) {
    // Spaces visible to the issuer or to the key's principal. With the issuer alone, an admin could not narrow an end
    // user's key to that user's own Spaces, because the admin is not a member of them. This reveals nothing new: the
    // admin can already issue an unnarrowed key for the principal. If the issuer's own key is narrowed, the scope is
    // already limited to its Spaces above.
    const visible = [
      ...await selectVisibleSpaceIds(tx, issuer, allowedSpaceIds),
      ...(input.principalId === issuer.principal_id ? []
        : await selectSpaceIdsVisibleToPrincipal(tx, issuer.tenant_id, input.principalId, allowedSpaceIds)),
    ]
    // The index refers to the caller's array; deduplication does not shift it. Individual GETs give the same answer, so
    // nothing extra is revealed.
    const missing = (input.allowedSpaceIds ?? []).findIndex((id) => !visible.includes(id))
    if (missing !== -1) throw new EngineError("not_found", 404, "Space not found", `allowed_space_ids[${String(missing)}]`)
  }
  await assertFutureExpiry(tx, input.expiresAt)
  await assertExpiresWithinIssuer(tx, issuingKey, input.expiresAt)

  // Rotation (one for one) and `developer-bootstrap` (a new tenant) skip this check.
  if (limits !== undefined) await assertTenantResourceRoom(tx, limits, issuer.tenant_id, limits.mcpOAuth === true ? "static_api_keys" : "api_keys")
  const issued = await insertApiKey(tx, {
    ...input, tenantId: issuer.tenant_id, createdBy: issuer.principal_id, capabilities,
    issuedByKeyId: issuer.api_key?.key_id,
    ...(allowedSpaceIds === undefined ? {} : { allowedSpaceIds }),
    seal: scoped.apiKeySeal,
  })
  await recordGovernanceEvent(tx, scoped, issuer, { action: "api_key.issue", resourceKind: "api_key", resourceId: issued.id })
  const { token, ...view } = issued
  await completeOptionalIdempotentCommand({ tx, decision, status: 201, body: view })
  return { ...view, token }
}

/**
 * Issues an API key. Only a `tenant_admin` can issue, an agent cannot issue for itself, and a key is never wider than
 * its issuer.
 *
 * All checks read current rows in one transaction: the issuer's roles and capabilities come from the directory row
 * under FOR SHARE, intersected with the issuing key when there is one. `auth` only identifies the caller and is not
 * trusted for permissions.
 */
export async function issueApiKey(engine: Engine, issuer: AuthContext, input: IssueApiKeyInput): Promise<IssuedApiKey> {
  const receipt = await issueApiKeyCommand(engine, issuer, input, undefined)
  if (receipt.token === undefined) throw new EngineError("internal_error", 500, "API key issue returned no token")
  return { ...receipt, token: receipt.token }
}

/**
 * Issues a key under an idempotency key. A replay returns the same key's metadata without `token`; see `ApiKeyReceipt`.
 */
export async function issueApiKeyCommand(
  engine: Engine,
  issuer: AuthContext,
  input: IssueApiKeyInput,
  idempotencyKey: string | undefined,
  limits?: DeveloperApiLimits,
): Promise<ApiKeyReceipt> {
  const scoped = scopeEngine(engine, issuer)
  return auditGovernanceAttempt(scoped, issuer, { action: "api_key.issue", resourceKind: "api_key" }, () =>
    scoped.db.transaction((tx) => issueInTransaction(tx, scoped, issuer, input, idempotencyKey, limits)))
}

/**
 * Revokes a key. The row lock conflicts with the `FOR SHARE` taken by write transactions: once this transaction
 * commits, a write made with the key has either committed or can never commit (see `lockLiveApiKey`). Revoking a
 * revoked key is idempotent and returns false.
 *
 * Narrowed keys cannot revoke: they are narrowed to some Spaces, while this can touch any key in the tenant. An issuer
 * that cannot grant the target key's capabilities cannot revoke it either, or a read-only key could revoke the root
 * key.
 *
 * An admin's key may revoke itself regardless of both rules: it affects no other key and is the last step of replacing
 * a key, since a key cannot rotate itself (see `rotateInTransaction`). Keys of non-admin principals are still revoked
 * by an admin.
 */
export async function revokeApiKey(engine: Engine, issuer: AuthContext, keyId: string): Promise<boolean> {
  const scoped = scopeEngine(engine, issuer)
  const attempt = { action: "api_key.revoke", resourceKind: "api_key", resourceId: keyId } as const
  return auditGovernanceAttempt(scoped, issuer, attempt, async () => {
    if (keyId !== issuer.api_key?.key_id) assertNotSpaceBoundKey(issuer, "revoke an API key")
    return scoped.db.transaction(async (tx) => {
      await guardTenantLifecycleWrite(tx, issuer.tenant_id)
      const { current, grantable, target } = await lockKeyGovernance(tx, issuer, "revoke API keys", keyId)
      if (current === undefined || target === undefined) throw new EngineError("not_found", 404, "API key not found", "key_id")
      if (current.revoked_text !== null) return false
      if (keyId !== issuer.api_key?.key_id) {
        assertKeyWithinReach(effectiveCapabilities(current, target), grantable)
        // Revoking another principal's key follows ownership too: an Admin cannot revoke keys of the Owner, of other
        // Admins, or of agents created by others.
        await assertPrincipalAuthority(tx, issuer, target, "revoke")
      }
      // Revoking the key of an MCP connection disconnects it: the grant and its issued tokens are revoked in the same
      // transaction, or the grant would stay live and the same client would get a 409 on reconnect. Static keys skip
      // this. The key row is locked by `lockKeyGovernance`.
      await revokeKey(continueGovernance(tx, issuer.tenant_id, { engine: scoped, actor: issuer }), heldLocks.keys([keyId]),
        { id: keyId, managed: isManagedKey(current) }, "after_connection")
      return true
    })
  })
}

/**
 * Keys of MCP connections (`kind = 'oauth'`) cannot issue keys or be rotated: they have no usable plaintext, and
 * rotation would mint a static `mb_live_` secret for the connection. They can be listed, limited and revoked. Their
 * `prefix` is `mcp_oauth` (written by `mcp-oauth/store.ts`) while static keys always start with `mb_live_`, so the
 * prefix identifies them.
 */
function isManagedKey(row: { readonly prefix: string }): boolean {
  return !row.prefix.startsWith(API_KEY_TOKEN_PREFIX)
}

function assertNotManagedIssuer(issuer: AuthContext): void {
  if (issuer.api_key?.oauth !== undefined) throw forbiddenIssue("An MCP connection cannot issue or rotate API keys")
}

async function rotateInTransaction(
  tx: Transaction,
  scoped: Engine,
  issuer: AuthContext,
  keyId: string,
  idempotencyKey: string | undefined,
  limits: DeveloperApiLimits | undefined,
): Promise<ApiKeyReceipt> {
  assertNotManagedIssuer(issuer)
  await guardTenantLifecycleWrite(tx, issuer.tenant_id)
  // Conflicts with the FOR SHARE of write transactions, as revoke does. A second rotation waits on this lock and then
  // sees the key revoked.
  const { current, grantable, issuingKey, keyNarrowed, target } =
    await lockKeyGovernance(tx, issuer, "rotate API keys", keyId)
  const decision = await beginOptionalIdempotentCommand(tx, {
    auth: issuer,
    key: idempotencyKey,
    operation: "v2:api-key:rotate",
    input: { key_id: keyId },
    responseSchema: ApiKeyViewSchema,
  })
  if (decision?.kind === "replay") return decision.body
  if (current === undefined || target === undefined) throw new EngineError("not_found", 404, "API key not found", "key_id")
  // Rotation has no overlap period and returns the plaintext once. If a key rotated itself and the response were lost,
  // the old key would be revoked and the new one unknown; for a tenant's only root key that locks the tenant out for
  // good. Issuing first and revoking afterwards has no such window.
  if (keyId === issuer.api_key?.key_id) {
    throw new EngineError("self_rotation_not_allowed", 409, "An API key cannot rotate itself: issue a new key, switch to it, then revoke this one", "key_id")
  }
  if (!current.live) {
    throw new EngineError("api_key_not_live", 409, "A revoked or expired API key cannot be rotated", "key_id")
  }
  if (isManagedKey(current)) {
    throw new EngineError("managed_key", 409, "This key belongs to an MCP connection: it cannot be rotated. Revoke it, or manage the connection in the console", "key_id")
  }
  // Rotation returns the new key's plaintext, so a key with a token limit cannot rotate either.
  const prepaid = limits?.prepaidBilling === true
  if (prepaid && issuer.api_key !== undefined) await requireHostedPorts("prepaid tokens (MIRABASE_DEVELOPER_BILLING)").billing.assertKeyMayIssueKeys(tx, issuer.tenant_id, issuer.api_key.key_id)
  assertActsForItself(keyNarrowed, issuer, current.principal_id)
  // Rotation yields a credential that acts as the principal, as issuing does.
  await assertPrincipalAuthority(tx, issuer, target, "act_as")
  // The principal's capabilities may have been narrowed since; the new key does not carry the excess. Spaces are not
  // rechecked: rotation is no wider than issuing an unnarrowed key, and the list may contain deleted Spaces. Expiry is
  // checked: the new key keeps the old expiry, or a short-lived key could be rotated into a long-lived one.
  const capabilities = effectiveCapabilities(current, target)
  assertKeyWithinReach(capabilities, grantable)
  await assertExpiresWithinIssuer(tx, issuingKey, current.expires_text ?? undefined)
  await revokeKeyRow(tx, issuer.tenant_id, keyId)
  // Prepaid tokens: the new key inherits the old key's limit and usage, so rotation does not reset them. Webhooks and
  // in-flight tree jobs of the old key move to the new one only with MIRABASE_ROTATION_REBINDS_WORK=on (the team
  // settlement always moves them); otherwise a webhook of the old key is disabled at its next delivery.
  const reissued = await reissueKey(continueGovernance(tx, issuer.tenant_id, { engine: scoped, actor: issuer }), {
    id: keyId,
    principalId: current.principal_id,
    name: current.name,
    allowedSpaceIds: current.allowed_space_ids,
    // Do not remove: without it rotation would turn a key with a metadata scope into an unscoped one.
    metadataScope: current.metadata_scope === null ? null : StoredMetadataScopeSchema.parse(current.metadata_scope),
    expiresAt: current.expires_text,
    revealOptOut: current.reveal_opt_out === true,
  }, {
    capabilities,
    seal: scoped.apiKeySeal,
    createdBy: issuer.principal_id,
    issuedByKeyId: issuer.api_key?.key_id,
    carryLimit: prepaid,
    rebindWork: keyRotationRebindsWork(scoped.env),
    auditRevoke: true,
  })
  const issued: IssuedApiKey = { ...apiKeyView(reissued.row, scoped.apiKeySeal), token: reissued.token }
  const { token, ...view } = issued
  await completeOptionalIdempotentCommand({ tx, decision, status: 200, body: view })
  return { ...view, token }
}

/**
 * Replaces a key with a new one of the same scope and revokes the old one in the same transaction. There is no overlap
 * period, so revocation is as strict as a plain revoke.
 */
export async function rotateApiKey(
  engine: Engine,
  issuer: AuthContext,
  keyId: string,
  idempotencyKey: string | undefined,
  limits?: DeveloperApiLimits,
): Promise<ApiKeyReceipt> {
  const scoped = scopeEngine(engine, issuer)
  const attempt = { action: "api_key.rotate", resourceKind: "api_key", resourceId: keyId } as const
  return auditGovernanceAttempt(scoped, issuer, attempt, async () => {
    assertNotSpaceBoundKey(issuer, "rotate an API key")
    return scoped.db.transaction((tx) => rotateInTransaction(tx, scoped, issuer, keyId, idempotencyKey, limits))
  })
}

export type RevealApiKeyOptions = {
  readonly limits?: DeveloperApiLimits | undefined
  /** The console session the request came in on, for the recent sign-in check. */
  readonly consoleSessionId?: string | undefined
}

/**
 * Shows a live key's token again, from the copy sealed when it was issued or rotated. The authority is rotation's: the
 * same issuer, on the same key, could rotate it and read the new token. On top of that it needs a person
 * (`assertCredentialMayShowKeys`): a console session or an OIDC sign-in, or on a deployment without either the root key
 * the operator was given. A rotation is visible, because the old key stops working, and a reveal is not, so an agent's
 * key, which can often rotate keys, cannot show them.
 *
 * Refused as well: a request made with an MCP connection or a delegated token, a key restricted to Spaces, and (with
 * prepaid tokens) a key with a token limit. The recent sign-in check of the deployment runs next (`hosted-seam/ports.ts`
 * `keyReveal`; none in the open build, required in the hosted build), then the hourly limits (`takeKeyReveal`). Every
 * reveal is audited `api_key.reveal`, and denied attempts too.
 */
export async function revealApiKey(
  engine: Engine,
  issuer: AuthContext,
  keyId: string,
  options: RevealApiKeyOptions = {},
): Promise<IssuedApiKey> {
  const scoped = scopeEngine(engine, issuer)
  // Checked before the audit wrapper: on a deployment without the feature nothing is attempted, and a 503 would be
  // recorded as a failed attempt naming whatever id the caller sent. A hosted build that keeps sealed copies but has no
  // recent sign-in check refuses too, rather than show keys on a long-lived session alone.
  const ring = scoped.apiKeySeal
  const seam = keyRevealSeam()
  if (ring === undefined || (seam.hosted && seam.check === undefined)) throw keyRevealUnavailable()
  const attempt = { action: "api_key.reveal", resourceKind: "api_key", resourceId: keyId } as const
  return auditGovernanceAttempt(scoped, issuer, attempt, async () => {
    if (issuer.api_key?.oauth !== undefined || issuer.delegation !== undefined) {
      throw forbiddenIssue("An MCP connection or a delegated token cannot show API keys")
    }
    assertNotSpaceBoundKey(issuer, "show an API key")
    return scoped.db.transaction(async (tx) => {
      await guardTenantLifecycleWrite(tx, issuer.tenant_id)
      const { current, grantable, keyNarrowed, target } = await lockKeyGovernance(tx, issuer, "show API keys", keyId)
      await assertCredentialMayShowKeys(tx, scoped.env, issuer)
      if (current === undefined || target === undefined) throw new EngineError("not_found", 404, "API key not found", "key_id")
      if (!current.live) {
        throw new EngineError("api_key_not_live", 409, "A revoked or expired API key cannot be shown again", "key_id")
      }
      if (isManagedKey(current)) {
        throw new EngineError("managed_key", 409, "This key belongs to an MCP connection: it has no token to show. Manage the connection in the console", "key_id")
      }
      if (options.limits?.prepaidBilling === true && issuer.api_key !== undefined) {
        await requireHostedPorts("prepaid tokens (MIRABASE_DEVELOPER_BILLING)").billing.assertKeyMayIssueKeys(tx, issuer.tenant_id, issuer.api_key.key_id)
      }
      assertActsForItself(keyNarrowed, issuer, current.principal_id)
      // The token acts as the key's principal, as a rotated key would.
      await assertPrincipalAuthority(tx, issuer, target, "act_as")
      assertKeyWithinReach(effectiveCapabilities(current, target), grantable)
      if (current.reveal_opt_out === true) throw keyNotRevealable("opted_out")
      assertSealedCopyUsable(current, ring)
      await assertRecentSignInForKeyReveal(tx, {
        tenantId: issuer.tenant_id,
        principalId: issuer.principal_id,
        keyId: issuer.api_key?.key_id,
        consoleSessionId: options.consoleSessionId,
      })
      await takeKeyReveal(tx, issuer)
      const token = await openSealedToken(tx, ring, { tenantId: issuer.tenant_id, keyId })
      await recordGovernanceEvent(tx, scoped, issuer, attempt)
      return { ...apiKeyView(current, ring), token }
    })
  })
}

/**
 * Who may change a key's token limit: exactly who may revoke it, and only while the key is live. An Admin cannot cap (or lift the cap of) the
 * Owner's keys, another Admin's or an Agent someone else created; nobody can reach a key wider than what they may grant.
 * Locks the key row like revoke (the caller then takes the billing lock: key row first, as every write does). Runs in the
 * caller's transaction.
 */
export async function assertKeyLimitAuthority(tx: Transaction, issuer: AuthContext, keyId: string): Promise<void> {
  assertNotSpaceBoundKey(issuer, "change a token limit")
  await guardTenantLifecycleWrite(tx, issuer.tenant_id)
  const { current, grantable, target } = await lockKeyGovernance(tx, issuer, "change token limits", keyId)
  if (current === undefined || target === undefined) throw new EngineError("not_found", 404, "API key not found", "key_id")
  assertKeyWithinReach(effectiveCapabilities(current, target), grantable)
  await assertPrincipalAuthority(tx, issuer, target, "revoke")
  // nobody can change it. A rotated key's limit lives on the key that replaced it.
  if (!current.live) {
    throw new EngineError(
      "token_limit_frozen", 409,
      "A revoked, expired or rotated-away API key keeps its token limit; change the limit on the live key that replaced it",
      "key_id",
    )
  }
}

/** Tenant-level access check, the same as for `GET /v2/audit/events`. */
export function assertTenantAdminReader(auth: AuthContext, action: string): void {
  assertNotSpaceBoundKey(auth, action)
  if (!auth.roles.includes(TENANT_ADMIN_ROLE)) throw forbiddenIssue(`Only an account Owner or Admin (on a self-hosted server, an admin key) can ${action}`)
}

async function selectApiKey(engine: Engine, auth: AuthContext, keyId: string): Promise<ApiKeyView | undefined> {
  const row = (await scopeEngine(engine, auth).db.query<ApiKeyRow>(
    `SELECT ${API_KEY_VIEW_COLUMNS} FROM api_keys WHERE tenant = $1 AND id = $2`,
    [auth.tenant_id, keyId],
  )).rows[0]
  return row === undefined ? undefined : apiKeyView(row, engine.apiKeySeal)
}

export async function readApiKey(engine: Engine, auth: AuthContext, keyId: string): Promise<ApiKeyView> {
  assertTenantAdminReader(auth, "read API keys")
  const view = await selectApiKey(engine, auth, keyId)
  if (view === undefined) throw new EngineError("not_found", 404, "API key not found", "key_id")
  return view
}

export type ApiKeyPageQuery = { readonly limit: number; readonly cursor?: string }

export async function listApiKeys(engine: Engine, auth: AuthContext, query: ApiKeyPageQuery) {
  assertTenantAdminReader(auth, "read API keys")
  const params: unknown[] = [auth.tenant_id]
  const cursor = query.cursor === undefined ? "" : ` AND id > $${params.push(query.cursor)}`
  const rows = (await scopeEngine(engine, auth).db.query<ApiKeyRow>(
    `SELECT ${API_KEY_VIEW_COLUMNS} FROM api_keys
      WHERE tenant = $1${cursor} ORDER BY id LIMIT $${params.push(query.limit + 1)}`,
    params,
  )).rows
  const page = rows.slice(0, query.limit)
  const last = page.at(-1)
  return {
    data: page.map((row) => apiKeyView(row, engine.apiKeySeal)),
    ...(rows.length > query.limit && last !== undefined ? { next_cursor: last.id } : {}),
  }
}

/** For `whoami`: reads the key the caller is using. Requires no capability. */
export function readOwnApiKey(engine: Engine, auth: AuthContext, keyId: string): Promise<ApiKeyView | undefined> {
  return selectApiKey(engine, auth, keyId)
}
