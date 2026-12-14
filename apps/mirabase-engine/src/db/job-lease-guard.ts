import type { Transaction } from "@mirabase/database"
import { z } from "zod"

import { JobCancellationError, JobLeaseLostError, type JobLeaseIdentity } from "../processing-contracts/job-lease.js"
import { guardTenantLifecycleWrite, isTenantLifecycleWriteRejected } from "./tenant-lifecycle-fence.js"

const FenceStateSchema = z
  .object({
    status: z.string(),
    owns_lease: z.boolean(),
    lease_active: z.boolean(),
    cancel_requested: z.boolean(),
  })
  .strict()

export async function assertActiveLease(db: Transaction, lease: JobLeaseIdentity): Promise<void> {
  try {
    // Lifecycle deletion owns the tenant fence before it removes jobs. Acquire its shared side
    // before FOR UPDATE so a late worker cannot hold the job row while waiting for that fence.
    await guardTenantLifecycleWrite(db, lease.tenant)
  } catch (error) {
    if (isTenantLifecycleWriteRejected(error)) throw new JobLeaseLostError(lease.id)
    throw error
  }
  const result = await db.query<Record<string, unknown>>(
    `SELECT status,
            COALESCE(lease_token = $2, FALSE) AS owns_lease,
            COALESCE(lease_expires_at > clock_timestamp(), FALSE) AS lease_active,
            cancel_requested_at IS NOT NULL AS cancel_requested
       FROM jobs
      WHERE id = $1
      FOR UPDATE`,
    [lease.id, lease.leaseToken],
  )
  const value = result.rows[0]
  if (value === undefined) throw new JobLeaseLostError(lease.id)
  const state = FenceStateSchema.parse(value)
  if (state.status !== "running" || !state.owns_lease || !state.lease_active) {
    throw new JobLeaseLostError(lease.id)
  }
  if (state.cancel_requested) throw new JobCancellationError(lease.id)
}
