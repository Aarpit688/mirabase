import { z } from "zod"

export const LeaseTokenSchema = z.string().uuid().brand<"LeaseToken">()
export type LeaseToken = z.infer<typeof LeaseTokenSchema>

/** The immutable target and ownership token shared by job execution and fenced domain writes. */
export type JobLeaseIdentity = {
  readonly id: string
  /**
   * Tenant of the claimed job. It must come from the job row itself: the worker loop runs outside any request, so the
   * process has no current tenant.
   */
  readonly tenant: string
  readonly entryId: string
  readonly versionId: string
  readonly leaseToken: LeaseToken
}

export class JobLeaseLostError extends Error {
  override readonly name = "JobLeaseLostError"

  constructor(readonly jobId: string) {
    super(`job ${jobId} lease is no longer active`)
  }
}

export class JobCancellationError extends Error {
  override readonly name = "JobCancellationError"

  constructor(readonly jobId: string) {
    super(`job ${jobId} cancellation was requested`)
  }
}
