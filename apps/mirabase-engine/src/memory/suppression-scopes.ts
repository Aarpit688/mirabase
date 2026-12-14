import type { Transaction } from "@mirabase/database"

export type SuppressionEntry = {
  readonly id: string
  readonly collection_id: string | null
  readonly memory_scope: string | null
}

export type SuppressionScopes = { readonly shared: string; readonly entry: string }

export function entrySuppressionScope(entryId: string): string {
  return `entry:${entryId}`
}

export function isPrivateMemoryScope(memoryScope: string | null): boolean {
  return memoryScope !== null && memoryScope !== "project"
}

export function suppressionScopes(entry: SuppressionEntry): SuppressionScopes {
  const space = `space:${entry.collection_id ?? ""}`
  return {
    shared: isPrivateMemoryScope(entry.memory_scope) ? `${space}:${entry.memory_scope ?? ""}` : space,
    entry: entrySuppressionScope(entry.id),
  }
}

/**
 * Purge of an entry: only the scope that follows the entry is removed. The Space scope holds digests without text and
 * must stay to block the same sentence distilled elsewhere.
 */
export async function eraseEntrySuppressions(tx: Transaction, tenant: string, entryId: string): Promise<void> {
  await tx.query("DELETE FROM fact_suppressions WHERE tenant = $1 AND scope = $2", [tenant, entrySuppressionScope(entryId)])
}
