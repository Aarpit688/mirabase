import type { Queryable, Transaction } from "@mirabase/database"

import { EngineError } from "../engine-error.js"
import { cloudInputString } from "../requests/cloud-input-string.js"

/**
 * The id a caller assigns to a Space (`external_id` on `/v2`, migration 0114), so developers can find the Space of a
 * user by their own user id.
 *
 * Only `/v2` reads and writes this column, always with the separate statements here: `/v1` and `/v2` share the create,
 * update and list SQL in `space-statements.ts`, whose `RETURNING` rows are spread into `/v1` responses, so adding the
 * column there would leak it. Uniqueness holds among the live Spaces of one tenant through the partial unique index
 * `collections_external_id_uq`: of two concurrent uses of the same id, the later commit hits the index and gets 409.
 */
export const SpaceExternalIdSchema = cloudInputString(256, "trim", "nonempty")

/**
 * Extra check for an `external_id` written to a Space (create, update). It appears in paths
 * (`/v2/spaces/ext:<id>/...`), and `/`, `\`, `%` (encoded dots, slashes, NUL) and control characters in the request
 * line are rejected by the path guard (`security/raw-path-guard.ts`), so such a Space would be unusable. The same holds
 * for an id that is exactly `.` or `..`. Lookups by id (`?external_id=`, `ext:` references) use the schema above, so
 * existing values can still be found.
 */
export const SPACE_EXTERNAL_ID_FORBIDDEN = /[/\\%\u0000-\u001f\u007f]/u

export const WritableSpaceExternalIdSchema = SpaceExternalIdSchema.refine(
  (value) => !SPACE_EXTERNAL_ID_FORBIDDEN.test(value) && value !== "." && value !== "..",
  { message: "external_id cannot contain '/', '\\', '%' or control characters, and cannot be '.' or '..': it is used in URL paths" },
)

const UNIQUE_INDEX = "collections_external_id_uq"

function takenByAnotherSpace(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505"
    && "constraint" in error && error.constraint === UNIQUE_INDEX
}

/**
 * Writes to a Space the caller has locked or just created; `null` clears it. A collision with another live Space is 409
 * `space_external_id_taken`.
 */
export async function setSpaceExternalId(tx: Transaction, tenant: string, spaceId: string, externalId: string | null): Promise<void> {
  try {
    await tx.query("UPDATE collections SET external_id = $3 WHERE tenant = $1 AND id = $2", [tenant, spaceId, externalId])
  } catch (error) {
    if (!takenByAnotherSpace(error)) throw error
    throw new EngineError(
      "space_external_id_taken", 409,
      "Another Space in this account already has this external_id; look it up with GET /v2/spaces?external_id=, or choose another",
      "external_id",
    )
  }
}

/**
 * What only `/v2` shows of a Space: its `external_id`, its extraction settings as stored (`extraction_settings`, core
 * migration `extraction-settings`; `space-extraction.ts` turns them into the response shape) and whether agents must
 * send `If-Match` to overwrite a file (`require_if_match_for_agents`, core migration `agent-coordination`;
 * `governance/policy.ts`).
 */
export type SpaceExtras = { readonly externalId?: string; readonly extraction?: unknown; readonly requireIfMatchForAgents?: boolean }

/**
 * Returns the `/v2`-only columns of each of these Spaces in one statement. Spaces that have none of them are absent from
 * the map.
 */
export async function readSpaceExtras(db: Queryable, tenant: string, spaceIds: readonly string[]): Promise<ReadonlyMap<string, SpaceExtras>> {
  if (spaceIds.length === 0) return new Map()
  const rows = (await db.query<{
    readonly id: string; readonly external_id: string | null; readonly extraction_settings: unknown; readonly require_if_match_for_agents: boolean | null
  }>(
    `SELECT id, external_id, extraction_settings, require_if_match_for_agents FROM collections
      WHERE tenant = $1 AND id = ANY($2::text[])
        AND (external_id IS NOT NULL OR extraction_settings IS NOT NULL OR require_if_match_for_agents IS NOT NULL)`,
    [tenant, [...spaceIds]],
  )).rows
  return new Map(rows.map((row) => [row.id, {
    ...(row.external_id === null ? {} : { externalId: row.external_id }),
    ...(row.extraction_settings === null ? {} : { extraction: row.extraction_settings }),
    ...(row.require_if_match_for_agents === null ? {} : { requireIfMatchForAgents: row.require_if_match_for_agents }),
  }]))
}

/** Writes the setting on a Space the caller has locked. `false` is stored as `false`, not NULL: both read as off. */
export async function setRequireIfMatchForAgents(tx: Transaction, tenant: string, spaceId: string, required: boolean): Promise<void> {
  await tx.query("UPDATE collections SET require_if_match_for_agents = $3 WHERE tenant = $1 AND id = $2", [tenant, spaceId, required])
}

/**
 * Returns the live Space with this `external_id` (at most one). Visibility is checked by the caller; this matches the
 * id only.
 */
export async function findSpaceByExternalId(db: Queryable, tenant: string, externalId: string): Promise<string | undefined> {
  const row = (await db.query<{ readonly id: string }>(
    `SELECT id FROM collections
      WHERE tenant = $1 AND external_id = $2 AND external_id IS NOT NULL AND state = 'active' AND deleted = FALSE`,
    [tenant, externalId],
  )).rows[0]
  return row?.id
}
