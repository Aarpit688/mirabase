import { hashBytes } from "./hashing.js"

// The stages that write these meta keys and the purge paths must agree on their exact stored names.

/**
 * Key prefix of summary fingerprints in the `meta` table. Exported for deletion: cleanup, purge and tenant deletion
 * remove it per entry.
 */
export const SUMMARY_META_PREFIX = "summarize:fp:"

export function summaryFingerprintKey(entryId: string): string {
  return `${SUMMARY_META_PREFIX}${entryId}`
}

/**
 * Model replies of successful windows when distilling by window (`consolidation/entry-distill-windows.ts`). They are
 * text derived from user content and must be cleared when the ledger settles, on retirement and on purge
 * (`lifecycle/purge-relational.ts`).
 */
export const DISTILL_WINDOW_REPLIES_PREFIX = "distill:windows:"

export function distillWindowRepliesKey(entryId: string): string {
  return `${DISTILL_WINDOW_REPLIES_PREFIX}${entryId}`
}

/**
 * The part of a `meta` cache key that names the tenant: `@` and a digest of the tenant id, always followed by `:`. A
 * digest rather than the id, so the keys do not spell out tenant ids (the briefing keys never did).
 */
export function consolidationCacheTenantMarker(tenant: string): string {
  return `@${hashBytes(`meta-cache-tenant\0${tenant}`).slice(0, 16)}`
}
