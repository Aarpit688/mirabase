import { z } from "zod"

import type { JobLeaseIdentity } from "../processing-contracts/job-lease.js"

export { JobCancellationError, JobLeaseLostError, LeaseTokenSchema, type LeaseToken } from "../processing-contracts/job-lease.js"
export { JobNotConfiguredError } from "../processing-contracts/not-configured.js"

// `classify`, `summarize`, `distill` and `cue` are side stages after publish. They do not advance the content status,
// and their failure does not affect retrieval of the entry (see `applyTerminalFailure` in jobs/transitions.ts).
// `distill` produces memory facts per entry that only route retrieval; `cue` writes the "applies when" cues of a memory
// whose writer gave none (core migration 3).
export const JOB_STAGES = [
  "parse", "index", "publish", "projection", "relate", "cleanup", "purge", "snapshot", "classify", "summarize", "distill",
  "cue",
] as const
export const JobStageSchema = z.enum(JOB_STAGES)
/**
 * `JOB_STAGES` as an SQL list, for `stage IN (…)`. Whatever takes jobs from the queue takes only these: during a rolling
 * upgrade, and after a rollback, the queue can hold jobs of a later release's stage, which stay for a worker that knows
 * them. A worker that claims one cannot read its own claim, and fails on it again at every round
 * (`claim-known-stages.test.ts`).
 */
export const KNOWN_STAGES_SQL = JOB_STAGES.map((stage) => `'${stage}'`).join(", ")
export type JobStage = z.infer<typeof JobStageSchema>

export const WorkerIdSchema = z.string().uuid().brand<"WorkerId">()
export type WorkerId = z.infer<typeof WorkerIdSchema>

export type JobLease = JobLeaseIdentity & {
  /**
   * W3C trace id and request id of the request that enqueued the job (migration 0023).
   *
   * They must also come from the job row: that request returned long before the claim. They are the only link from a
   * failed job back to its request. They may be absent, for older rows and for jobs enqueued at startup.
   */
  readonly traceId?: string
  readonly requestId?: string
  /**
   * Cost attribution (migration 0119): the key, principal and route template of the enqueueing request. Also read from
   * the job row; may be absent.
   */
  readonly apiKeyId?: string
  readonly principalId?: string
  readonly route?: string
  readonly stage: JobStage
  readonly attempts: number
  readonly claimSequence: number
  readonly workerId: WorkerId
}
