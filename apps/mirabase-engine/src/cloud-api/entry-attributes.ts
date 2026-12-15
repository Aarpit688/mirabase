import type { Transaction } from "@mirabase/database"
import { z } from "zod"

import type { Engine } from "../engine.js"
import { EngineError } from "../engine-error.js"
import { storeEntryAttributes, type AttributeWrite, type EntryAttributes } from "../entries/entry-attributes.js"
import type { EntryRow } from "../entries/entry-state.js"
import { applyMemoryExclude } from "../ingest/stage-distill.js"
import { scheduleProjectionRefresh } from "../search-projection/refresh.js"
import { recordGovernanceEvent } from "../access/access-events.js"
import type { AuthContext } from "../access/auth/index.js"
import { MetadataSchema, metadataLabels, type EntryMetadata } from "../entries/entry-metadata.js"

/**
 * Three entry attributes that do not follow versions: when the source occurred, the caller's metadata, and whether the
 * entry takes part in memory distillation.
 *
 * All three write paths accept them (`ingest`, file writes, `PATCH /v2/entries/{id}`) and store the same columns.
 * `storeEntryAttributes` (`entries/entry-attributes.ts`) compares and writes them, and records one `update` change
 * event for a standalone change (a version write emits its own). Here, `applyEntryAttributes` adds the side effects:
 * metadata and occurrence time are retrieval filters, so a change triggers one reprojection; a change of
 * `memory_exclude` cleans up existing distilled facts.
 * Only what is given changes: overwriting an existing file does not clear its metadata.
 */
export { stampNewEntry, type EntryAttributes } from "../entries/entry-attributes.js"

export const OccurredAtSchema = z.iso.datetime({ offset: true })

/**
 * Request body fields: the names and constraints are the same in all three places (each `files/batch` item, upload
 * completion, `ingest`).
 */
export const EntryAttributeFields = {
  occurred_at: OccurredAtSchema.optional(),
  metadata: MetadataSchema.optional(),
  memory_exclude: z.boolean().optional(),
}

type AttributeInput = {
  readonly occurred_at?: string | null | undefined
  readonly metadata?: EntryMetadata | undefined
  readonly memory_exclude?: boolean | undefined
}

/** Normalizes to UTC so that an instant stores, compares and hashes for idempotency the same in any time zone. */
export function normalizedInstant(value: string): string {
  return new Date(value).toISOString()
}

/** Returns the attributes given in the request, or `undefined` when none is given. */
export function entryAttributesOf(input: AttributeInput): EntryAttributes | undefined {
  const attributes: EntryAttributes = {
    ...(input.occurred_at === undefined ? {} : { occurredAt: input.occurred_at === null ? null : normalizedInstant(input.occurred_at) }),
    ...(input.metadata === undefined ? {} : { labels: metadataLabels(input.metadata) }),
    ...(input.memory_exclude === undefined ? {} : { memoryExclude: input.memory_exclude }),
  }
  return Object.keys(attributes).length === 0 ? undefined : attributes
}

/**
 * The part recorded in the idempotency ledger. Keys are added only when given, so existing ledger keys of requests
 * without them still replay.
 */
export function attributesLedgerInput(attributes: EntryAttributes | undefined): Readonly<Record<string, unknown>> {
  if (attributes === undefined) return {}
  return {
    ...(attributes.occurredAt === undefined ? {} : { occurred_at: attributes.occurredAt }),
    ...(attributes.labels === undefined ? {} : { metadata: attributes.labels }),
    ...(attributes.memoryExclude === undefined ? {} : { memory_exclude: attributes.memoryExclude }),
  }
}

/** Name of the first attribute given, for error messages. */
export function firstAttributeField(attributes: EntryAttributes): "occurred_at" | "metadata" | "memory_exclude" {
  if (attributes.occurredAt !== undefined) return "occurred_at"
  return attributes.labels !== undefined ? "metadata" : "memory_exclude"
}

/**
 * The part of the attributes a branch write keeps. A file on a branch has no entry until it is merged, so metadata and
 * `memory_exclude` (entry state that governs reads and distillation) are refused. The time is kept on the branch node
 * (`branch_nodes.occurred_at`) and the merge lands it on the entry, so `mirabase sync` can carry each file's own time.
 */
export function branchOccurredAt(attributes: EntryAttributes | undefined, prefix = ""): string | undefined {
  if (attributes === undefined) return undefined
  if (attributes.labels !== undefined || attributes.memoryExclude !== undefined) {
    throw new EngineError(
      "validation_error", 422,
      "metadata and memory_exclude are recorded on main only; set them after the branch is merged",
      `${prefix}${attributes.labels !== undefined ? "metadata" : "memory_exclude"}`,
    )
  }
  if (attributes.occurredAt === null) {
    throw new EngineError("validation_error", 422, "a branch write cannot clear occurred_at; leave it out to keep the time", `${prefix}occurred_at`)
  }
  return attributes.occurredAt
}

/**
 * Updates an existing entry; the caller holds its row lock. Unchanged values are not written, and a change of metadata
 * or occurrence time triggers one reprojection.
 * Already distilled memories are not changed: they carry the time at distillation.
 */
export async function applyEntryAttributes(
  tx: Transaction,
  scoped: Engine,
  auth: AuthContext,
  entry: EntryRow,
  attributes: EntryAttributes,
  write: AttributeWrite,
): Promise<void> {
  const { filtersChanged, memoryExclude } = await storeEntryAttributes(tx, entry, attributes, write)
  if (memoryExclude !== undefined) {
    await applyMemoryExclude(tx, scoped, {
      tenant: auth.tenant_id, entryId: entry.id, exclude: memoryExclude, versionId: entry.current_version_id,
    })
    await recordGovernanceEvent(tx, scoped, auth, {
      action: "memory.exclude", resourceKind: "entry", resourceId: entry.id, spaceId: entry.collection_id ?? undefined,
    })
  }
  if (filtersChanged && entry.current_version_id !== null) {
    await scheduleProjectionRefresh(tx, scoped, { tenant: auth.tenant_id, entryId: entry.id, versionId: entry.current_version_id })
  }
}
