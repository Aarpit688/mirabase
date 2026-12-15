import type { Transaction } from "@mirabase/database"

import { recordChange } from "../change-feed/feed.js"
import { sameLabels } from "./entry-metadata.js"
import type { EntryRow } from "./entry-state.js"

export type EntryAttributes = {
  /** RFC 3339 in UTC; `null` clears it (time filters then use the write time). */
  readonly occurredAt?: string | null
  /** Sorted labels from `metadataLabels`; they replace all of the caller's keys. */
  readonly labels?: readonly string[]
  readonly memoryExclude?: boolean
}

/**
 * Stamps a new entry in the same transaction. The projection is materialized after commit and reads these columns, and
 * distillation sees `memory_exclude` before it is queued, so nothing is distilled and then withdrawn. There are no
 * versions or facts yet, so the cleanup of `applyMemoryExclude` is not needed.
 * The occurrence time is not set here: a new entry gets it with `source.occurred_at` in the same row.
 */
export async function stampNewEntry(
  tx: Transaction,
  input: { readonly tenant: string; readonly entryId: string; readonly labels?: readonly string[] | undefined; readonly memoryExclude?: boolean | undefined },
): Promise<void> {
  if (input.labels !== undefined && input.labels.length > 0) {
    await tx.query("UPDATE entries SET labels = $3::text[] WHERE tenant = $1 AND id = $2", [input.tenant, input.entryId, input.labels])
  }
  if (input.memoryExclude === true) {
    await tx.query("UPDATE entries SET memory_exclude = TRUE WHERE tenant = $1 AND id = $2", [input.tenant, input.entryId])
  }
}

/** A version write emits its own event. Only standalone edits need one here. */
export type AttributeWrite = "with-version" | { readonly sessionId?: string | undefined }

/** The caller holds the entry lock. Record all real differences in this transaction as one observable update. */
export async function storeEntryAttributes(
  tx: Transaction,
  entry: EntryRow,
  attributes: EntryAttributes,
  write: AttributeWrite,
): Promise<{ readonly filtersChanged: boolean; readonly memoryExclude: boolean | undefined }> {
  const memoryExclude = attributes.memoryExclude !== entry.memory_exclude ? attributes.memoryExclude : undefined
  if (memoryExclude !== undefined) {
    await tx.query("UPDATE entries SET memory_exclude = $3, updated_at = now() WHERE tenant = $1 AND id = $2", [entry.tenant, entry.id, memoryExclude])
  }
  const stored = attributes.labels === undefined && attributes.occurredAt === undefined
    ? undefined
    : (await tx.query<{ readonly labels: readonly string[]; readonly occurred_at: Date | null }>(
        "SELECT labels, occurred_at FROM entries WHERE tenant = $1 AND id = $2", [entry.tenant, entry.id],
      )).rows[0]
  const labels = attributes.labels !== undefined && !sameLabels([...(stored?.labels ?? [])].sort(), attributes.labels) ? attributes.labels : undefined
  const storedInstant = stored?.occurred_at?.toISOString() ?? null
  const retimed = attributes.occurredAt !== undefined && attributes.occurredAt !== storedInstant
  if (labels !== undefined) {
    await tx.query("UPDATE entries SET labels = $3::text[], updated_at = now() WHERE tenant = $1 AND id = $2", [entry.tenant, entry.id, labels])
  }
  if (retimed) {
    await tx.query(
      "UPDATE entries SET occurred_at = $3::timestamptz, updated_at = now() WHERE tenant = $1 AND id = $2",
      [entry.tenant, entry.id, attributes.occurredAt ?? null],
    )
  }
  const filtersChanged = labels !== undefined || retimed
  if (write !== "with-version" && (filtersChanged || memoryExclude !== undefined)) {
    recordChange(tx, {
      entryId: entry.id, op: "update", ...(write.sessionId === undefined ? {} : { sessionId: write.sessionId }),
    })
  }
  return { filtersChanged, memoryExclude }
}
