import type { QueryResult, Transaction } from "@mirabase/database"
import { errorColumnsSql } from "../processing-contracts/error-code.js"
import { guardTenantLifecycleWrite } from "../db/tenant-lifecycle-fence.js"

import { recordProcessingEvent } from "../change-feed/feed.js"
import { settleFreshText } from "../fresh-text/buffer.js"
import { fallBackFromUnusableLatest } from "./fallback-latest.js"
import type { JobStage } from "../jobs/types.js"
import { isMainChainStage } from "../jobs/main-chain.js"

/**
 * Stops all in-flight processing of a version (public `POST /v1/jobs/{job_id}/cancel`).
 *
 * The version is stopped, not the single job: the caller's job_id is often the parse job from the write receipt while
 * processing has moved on to index or publish. Every unfinished job of the version is stopped, on the main chain
 * (parse, index, publish) and in the side stages after publish (relate, snapshot, classify, summarize, distill).
 *
 * Same semantics as `requestJobCancellation`: a queued job (including not_configured) becomes cancelled; a job already
 * claimed by a worker only gets `cancel_requested_at`, and the lease fence rejects its commit (`commitFencedJob` /
 * `assertActiveLease` throw JobCancellationError, so nothing from that step is written).
 *
 * A version that has not reached a terminal state becomes failed with the `cancelled:` prefix; otherwise it would stay
 * in accepted or processing forever. The public `error_code` is then `cancelled`, and `reprocess` with `retry_failed`
 * can start over. A version already in a terminal state (published, no_recallable_content, failed) is left alone and
 * reported as `already_finished`.
 *
 * `sideStagesOfFinished` (only `POST /v2/jobs/{job_id}/cancel` sets it): for a version already in a terminal state, its
 * side stages that are queued or running are stopped too, and the outcome is `side_stages_cancelled`. These are the
 * stages that call a model after publish (summary, classification, memory, cues); the caller asked to stop and should not
 * keep paying for them. Parked `not_configured` side stages cost nothing and are left alone. The version itself is not
 * touched. `/v1` keeps the old behaviour: there a finished version's side stages run on.
 *
 * Maintenance jobs (projection, cleanup, purge) are excluded: they keep the index and deletions consistent, and
 * stopping them would leave partial state.
 */

export const CANCELLABLE_JOB_STAGES: readonly JobStage[] = [
  "parse",
  "index",
  "publish",
  "relate",
  "snapshot",
  "classify",
  "summarize",
  "distill",
  "cue",
]

/** Written to `versions.error`. The machine prefix makes the public `error_code` `cancelled`. */
export const CANCELLED_VERSION_ERROR = "cancelled: processing was cancelled"

export type VersionCancellation = {
  readonly outcome: "cancelled" | "already_finished" | "side_stages_cancelled"
  readonly versionStatus: string
}

const IN_FLIGHT_VERSION_STATUSES = new Set(["accepted", "processing", "indexed"])

export async function cancelVersionProcessing(
  tx: Transaction,
  input: { readonly tenant: string; readonly entryId: string; readonly versionId: string; readonly sideStagesOfFinished?: boolean },
): Promise<VersionCancellation> {
  await guardTenantLifecycleWrite(tx, input.tenant)
  const jobs = await lockProcessingJobs(tx, input)
  const version = await tx.query<{ readonly status: string }>(
    "SELECT status FROM versions WHERE id = $1 AND entry_id = $2 FOR UPDATE",
    [input.versionId, input.entryId],
  )
  const status = version.rows[0]?.status ?? "failed"
  // A version already in a terminal state has nothing to stop, and no job is touched: cancelling its queued side stages
  // would silently leave the entry without a summary or classification.
  if (!IN_FLIGHT_VERSION_STATUSES.has(status)) {
    if (input.sideStagesOfFinished !== true) return { outcome: "already_finished", versionStatus: status }
    const side = jobs.rows.filter((job) => !isMainChainStage(job.stage) && job.status !== "not_configured")
    if (side.length === 0) return { outcome: "already_finished", versionStatus: status }
    for (const job of side) await stopJob(tx, job)
    return { outcome: "side_stages_cancelled", versionStatus: status }
  }
  for (const job of jobs.rows) await stopJob(tx, job)
  await tx.query(
    `UPDATE versions SET status = 'failed', error = $2${errorColumnsSql("$2::text", "versions")}, updated_at = now() WHERE id = $1`,
    [input.versionId, CANCELLED_VERSION_ERROR],
  )
  // For a target version created by a reprocess, the cancellation is recorded on the request too, so the fingerprint
  // cache does not treat it as a successful rerun.
  await tx.query(
    `UPDATE reprocess_requests
        SET cancel_requested_at = COALESCE(cancel_requested_at, now()), updated_at = now()
      WHERE tenant = $1 AND target_version_id = $2`,
    [input.tenant, input.versionId],
  )
  await fallBackFromUnusableLatest(tx, input)
  await settleFreshText(tx, input)
  recordProcessingEvent(tx, { entryId: input.entryId, versionId: input.versionId, op: "processing_failed", detail: { state: "failed", error_code: "cancelled" } })
  return { outcome: "cancelled", versionStatus: "failed" }
}

/** A queued (or parked) job is cancelled at once; a running one gets the request and its lease fence stops the commit. */
async function stopJob(tx: Transaction, job: { readonly id: string; readonly status: string }): Promise<void> {
  await tx.query(
    job.status === "running"
      ? "UPDATE jobs SET cancel_requested_at = now(), updated_at = now() WHERE id = $1"
      : "UPDATE jobs SET status = 'cancelled', cancel_requested_at = now(), updated_at = now() WHERE id = $1",
    [job.id],
  )
}

type ProcessingJob = {
  readonly id: string
  readonly status: string
  readonly stage: string
}

/**
 * Lock jobs before the version, in the same order as a fenced worker commit. At READ COMMITTED, a worker we
 * wait for can finish its job and enqueue its successor in one commit. Filtering the locked row by status would
 * then silently drop it, while the successor is invisible to that statement's snapshot. Select candidate ids
 * first, lock them by id alone and start a fresh statement if any job finished or moved while we waited.
 */
async function lockProcessingJobs(
  tx: Transaction, input: { readonly tenant: string; readonly versionId: string },
): Promise<QueryResult<ProcessingJob>> {
  for (;;) {
    const jobs = await tx.query<ProcessingJob & { readonly version_id: string }>(
      `WITH candidates AS MATERIALIZED (
         SELECT id FROM jobs
          WHERE tenant = $1 AND version_id = $2 AND stage = ANY($3::text[])
            AND status IN ('queued', 'running', 'not_configured')
       )
       SELECT j.id, j.version_id, j.status, j.stage
         FROM jobs j JOIN candidates c ON c.id = j.id
        ORDER BY j.id FOR UPDATE OF j`,
      [input.tenant, input.versionId, [...CANCELLABLE_JOB_STAGES]],
    )
    if (jobs.rows.every((job) => job.version_id === input.versionId && ["queued", "running", "not_configured"].includes(job.status))) {
      return jobs
    }
  }
}
