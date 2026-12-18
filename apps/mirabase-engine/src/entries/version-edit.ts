import type { Queryable } from "@mirabase/database"
import { z } from "zod"

/**
 * How a version's bytes were written, so the console's file history can tell a partial edit from a full rewrite.
 * Stored at write time in `captures.provenance.edit`; no column and no migration, so a version written by an
 * engine without this module, or before it, has none and reads as unknown.
 *
 * - `create`: the first version of an entry (a new path, an upload, a copy). `bytes_changed` is its size.
 * - `patch`: `PATCH files`: `edits` replacements of `old_text` by `new_text`; `bytes_changed` is the UTF-8 bytes they
 *   removed plus the bytes they added, summed over the edits in order (an edit that rewrites the text of an earlier one
 *   counts again).
 * - `rewrite`: every other new version replaces the whole original: `PUT files`, an upload over a path, a revert, a
 *   branch merge. `bytes_changed` is not measured (it would need the previous bytes read back); `previous_size_bytes`
 *   is the size recorded on the previous version when it has one.
 *
 * - `lines_added` / `lines_removed`: on versions written with their bytes in the request through `cloud-api/file-write.ts`
 *   (`PUT` and `PATCH files`, `files/batch`, `mira_save`, a tree import) and on the version accepting such a proposal,
 *   for a text file (`cloud-api/text-original.ts`) of at most 1 MiB on both sides: the lines a unified diff against the
 *   previous version marks `+` and `-` (`branches/unified-diff.ts`, `lineChanges`); a `create` counts against nothing.
 *   No model is called. Absent for binary files, larger files, a diff over the budget of `lineChanges`, uploads,
 *   reverts, entry and ingest writes, and versions written before the counts were recorded. Stored beside the record,
 *   in `captures.provenance.edit_lines` (`{ added, removed }`), not in it: an engine of the previous release parses
 *   `provenance.edit` strictly (`StoredVersionEditSchema`) and would drop the whole record over keys it does not know.
 *   `editProvenance` writes the two keys and `versionEditOf` reads them back into one record. Known gap, accepted: a
 *   revert run by an engine of the previous release during a rolling upgrade copies `edit_lines` of the version it
 *   restores (that engine does not know the key) beside its own `rewrite` record, so that revert reads with the
 *   restored version's line counts.
 *
 * An accepted proposal carries the record of the proposed version. Import and Space fork copy provenance as stored, so
 * the record travels with the version.
 */
export const VERSION_EDIT_KINDS = ["create", "patch", "rewrite"] as const

export type VersionEditKind = (typeof VERSION_EDIT_KINDS)[number]

/** `provenance.edit` as stored: the shape of the previous release too, which parses it strictly. Never add keys here. */
const StoredVersionEditSchema = z.object({
  kind: z.enum(VERSION_EDIT_KINDS),
  edits: z.number().int().nonnegative().optional(),
  bytes_changed: z.number().int().nonnegative().optional(),
  size_bytes: z.number().int().nonnegative().optional(),
  previous_size_bytes: z.number().int().nonnegative().optional(),
}).strict()

/** `provenance.edit_lines`. */
const StoredEditLinesSchema = z.object({
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
}).strict()

/** The record as the API shows it: the stored record with its line counts. */
export const VersionEditSchema = StoredVersionEditSchema.extend({
  lines_added: z.number().int().nonnegative().optional(),
  lines_removed: z.number().int().nonnegative().optional(),
}).strict()

export type VersionEdit = Readonly<z.infer<typeof VersionEditSchema>>

/**
 * The record of a version from its provenance (`edit`, and `edit_lines` beside it), or undefined for a version written
 * without one (or with a shape this engine does not know). Counts that do not parse are left out; the record stays.
 */
export function versionEditOf(edit: unknown, lines?: unknown): VersionEdit | undefined {
  const parsed = StoredVersionEditSchema.safeParse(edit)
  if (!parsed.success) return undefined
  const counts = StoredEditLinesSchema.safeParse(lines)
  return counts.success ? withLineChanges(parsed.data, counts.data) : parsed.data
}

/** The provenance keys of a record: `edit` in the stored shape, and `edit_lines` when the record has line counts. */
export function editProvenance(edit: VersionEdit): {
  readonly edit: z.infer<typeof StoredVersionEditSchema>
  readonly edit_lines?: z.infer<typeof StoredEditLinesSchema>
} {
  const { lines_added: added, lines_removed: removed, ...stored } = edit
  return added === undefined || removed === undefined ? { edit: stored } : { edit: stored, edit_lines: { added, removed } }
}

/** The original's size recorded on a capture (`meta.size`), when there is one. */
export function capturedSize(meta: Readonly<Record<string, unknown>> | null | undefined): number | undefined {
  const size = meta?.["size"]
  return typeof size === "number" && Number.isSafeInteger(size) && size >= 0 ? size : undefined
}

/** The size recorded on a version's capture. One indexed row (`captures_version_ix`); undefined when not recorded. */
export async function versionSizeBytes(db: Queryable, versionId: string | null | undefined): Promise<number | undefined> {
  if (versionId === null || versionId === undefined) return undefined
  const row = (await db.query<{ readonly meta: Readonly<Record<string, unknown>> | null }>(
    "SELECT meta FROM captures WHERE version_id = $1 LIMIT 1", [versionId],
  )).rows[0]
  return capturedSize(row?.meta)
}

/** A `rewrite` record of a version whose bytes replace those of `previousVersionId`. */
export async function rewriteEdit(db: Queryable, sizeBytes: number | undefined, previousVersionId: string | null | undefined): Promise<VersionEdit> {
  const previous = await versionSizeBytes(db, previousVersionId)
  return {
    kind: "rewrite",
    ...(sizeBytes === undefined ? {} : { size_bytes: sizeBytes }),
    ...(previous === undefined ? {} : { previous_size_bytes: previous }),
  }
}

/** Line counts of a text version (`lines_added`, `lines_removed`), or nothing when they were not measured. */
export type VersionLineChanges = { readonly added: number; readonly removed: number } | undefined

export function withLineChanges(edit: VersionEdit, lines: VersionLineChanges): VersionEdit {
  return lines === undefined ? edit : { ...edit, lines_added: lines.added, lines_removed: lines.removed }
}

/** A `create` record: the whole content is new. */
export function createEdit(sizeBytes: number | undefined): VersionEdit {
  return sizeBytes === undefined ? { kind: "create" } : { kind: "create", size_bytes: sizeBytes, bytes_changed: sizeBytes }
}

/**
 * The stored records of some versions, read by id. The caller has already read these versions through the visibility
 * predicate (`listVisibleVersions`, `readVisibleVersion`); this adds one statement per page and reads no content.
 */
export async function readVersionEdits(db: Queryable, versionIds: readonly string[]): Promise<ReadonlyMap<string, VersionEdit>> {
  if (versionIds.length === 0) return new Map()
  const rows = (await db.query<{ readonly version_id: string; readonly edit: unknown; readonly edit_lines: unknown }>(
    `/* version-edits */ SELECT version_id, provenance -> 'edit' AS edit, provenance -> 'edit_lines' AS edit_lines
       FROM captures WHERE version_id = ANY($1::text[]) AND provenance ? 'edit'`,
    [[...versionIds]],
  )).rows
  return new Map(rows.flatMap((row) => {
    const edit = versionEditOf(row.edit, row.edit_lines)
    return edit === undefined ? [] : [[row.version_id, edit] as const]
  }))
}
