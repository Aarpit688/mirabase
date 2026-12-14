import { consolidationCacheTenantMarker } from "../processing-contracts/derived-keys.js"
import { hashBytes } from "../processing-contracts/hashing.js"

export { consolidationCacheTenantMarker } from "../processing-contracts/derived-keys.js"

const DEFAULT_COLLECTION_PARTITION = "default" as const

/** Stable, collision-free cache/prompt partition for an optional collection id. */
export function consolidationPartition(collectionId: string | undefined): string {
  return collectionId === undefined
    ? DEFAULT_COLLECTION_PARTITION
    : `collection:${encodeURIComponent(collectionId)}`
}

/**
 * The partition of the consolidation caches in `meta` (day fingerprint, guard and leaf replies): the tenant and the
 * collection partition. `meta` has no tenant column and no row-level security, and the collection partition alone is
 * `default` for every tenant, so without the tenant one tenant's run overwrote another's fingerprints and cleared its
 * leaf replies, and tenant deletion could not find the rows. The partition is URI-encoded and the marker is hex, so
 * neither contains a raw `@` or `:`: the key stays unambiguous and `consolidationCacheTenantMarker` finds every key of
 * one tenant.
 *
 * Only the cache keys use it: model-generated fact ids keep `consolidationPartition` (`consolidationFactId`), so the
 * facts already written keep their identity.
 */
export function consolidationCacheScope(tenant: string, partition: string): string {
  return `${partition}${consolidationCacheTenantMarker(tenant)}`
}

/** Namespace only model-generated consolidation facts; direct fact-write IDs remain unchanged. */
export function consolidationFactId(partition: string, factId: string): string {
  const namespace = hashBytes(partition).slice(0, 16)
  return `consolidation:${namespace}:${factId}`
}
