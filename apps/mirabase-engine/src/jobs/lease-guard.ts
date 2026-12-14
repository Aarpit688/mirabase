import type { Transaction } from "@mirabase/database"

import { type JobLease, JobLeaseLostError } from "./types.js"

export { assertActiveLease } from "../db/job-lease-guard.js"

export async function finishLeaseRun(
  tx: Transaction,
  lease: JobLease,
  outcome:
    | { readonly status: "succeeded" }
    | {
        readonly status: "failed" | "cancelled" | "abandoned" | "not_configured"
        readonly errorCode: string
      },
): Promise<void> {
  const errorCode = outcome.status === "succeeded" ? null : outcome.errorCode
  const result = await tx.query<{ readonly id: string }>(
    `UPDATE job_runs
        SET status = $2, error_code = $3, finished_at = now()
      WHERE lease_token = $1 AND status = 'running'
      RETURNING id`,
    [lease.leaseToken, outcome.status, errorCode],
  )
  if (result.rows[0] === undefined) throw new JobLeaseLostError(lease.id)
}
