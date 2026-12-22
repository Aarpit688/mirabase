import type { Queryable } from "@mirabase/database"
import { z } from "zod"

/**
 * The proposal a version was written as, so that a version list can tell a proposed change from a version of the file.
 * Such a version is held (`change-proposals.ts`) and never becomes the current one, whatever is decided: an approval
 * writes its content as another version (`cloud-api/proposals.ts`).
 */
export const DEV_PROPOSAL_STATUSES = ["open", "approved", "rejected", "withdrawn"] as const

export type DevProposalStatus = (typeof DEV_PROPOSAL_STATUSES)[number]

/**
 * Stored `accepted` is exposed as `approved`. `superseded` is written only through `/v1` and does not occur here; it is
 * reported as the closed state `rejected`.
 */
export function proposalStatusOf(status: string): DevProposalStatus {
  if (status === "accepted") return "approved"
  if (status === "open" || status === "rejected" || status === "withdrawn") return status
  return "rejected"
}

export const VersionProposalSchema = z.object({
  id: z.string(),
  status: z.enum(DEV_PROPOSAL_STATUSES),
}).strict()

export type VersionProposal = Readonly<z.infer<typeof VersionProposalSchema>>

/**
 * The proposals of some held versions, read by the id of the proposed version. The caller has already read these versions
 * through the visibility predicate (`listVisibleVersions`, `readVisibleVersion`), which shows a held version only to the
 * Space owner and to the agent that wrote it; both may read its proposal. One statement per page, none without a held
 * version.
 */
export async function readVersionProposals(
  db: Queryable, tenantId: string, versionIds: readonly string[],
): Promise<ReadonlyMap<string, VersionProposal>> {
  if (versionIds.length === 0) return new Map()
  const rows = (await db.query<{ readonly proposed_version_id: string; readonly id: string; readonly status: string }>(
    `/* version-proposals */ SELECT proposed_version_id, id, status
       FROM change_proposals WHERE tenant = $1 AND proposed_version_id = ANY($2::text[])`,
    [tenantId, [...versionIds]],
  )).rows
  return new Map(rows.map((row) => [row.proposed_version_id, { id: row.id, status: proposalStatusOf(row.status) }]))
}
