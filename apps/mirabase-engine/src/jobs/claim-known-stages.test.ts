import { randomUUID } from "node:crypto"
import { afterEach, beforeEach, expect, test } from "vitest"

import type { Db } from "@mirabase/database"
import { openDb } from "../db/db.js"
import { claimNextJob, createWorkerId, reclaimExpiredJobs, type ClaimOptions } from "./fencing.js"

// During a rolling upgrade the new release queues jobs of a stage that the running one does not know. The running
// release must leave them in the queue for the new workers and go on with its own work: if it claims one, it cannot read
// the claim, the transaction rolls back and the same job is first in line at the next claim.

const TENANT = "tenant_local"
const OTHER_TENANT = "tenant_other"
/** A stage of a later release. `jobs.stage` has no CHECK constraint, so the queue accepts it today. */
const LATER_STAGE = "stage_of_a_later_release"

let db: Db

beforeEach(async () => { db = await openDb() })
afterEach(async () => { await db.close() })

async function seed(id: string, stage: string, input: { readonly tenant?: string; readonly parked?: boolean } = {}): Promise<void> {
  await db.query(
    `INSERT INTO jobs (id, tenant, entry_id, version_id, stage, parked, run_after)
     VALUES ($1, $2, $3, $4, $5, $6, now() - interval '1 second')`,
    [id, input.tenant ?? TENANT, `entry_${id}`, `version_${id}`, stage, input.parked === true],
  )
}

async function lease(id: string, expiresInSeconds: number): Promise<void> {
  await db.query(
    `UPDATE jobs SET status = 'running', claim_sequence = 1, worker_id = $2, lease_token = $3, heartbeat_at = now(),
            lease_expires_at = now() + make_interval(secs => $4)
      WHERE id = $1`,
    [id, randomUUID(), randomUUID(), expiresInSeconds],
  )
}

async function state(id: string): Promise<unknown> {
  return (await db.query("SELECT status, attempts, claim_sequence::int AS claims FROM jobs WHERE id = $1", [id])).rows[0]
}

const claimed = async (options: ClaimOptions = {}): Promise<string | undefined> => (await claimNextJob(db, createWorkerId(), options))?.id

test("a job of a stage this release does not know stays in the queue, and the work behind it is claimed", async () => {
  await seed("job_later", LATER_STAGE)
  await seed("job_parse", "parse")

  expect(await claimed()).toBe("job_parse")
  expect(await claimed()).toBeUndefined()
  expect(await state("job_later")).toEqual({ status: "queued", attempts: 0, claims: 0 })
})

test("the same holds for parked jobs that are due", async () => {
  await seed("job_later", LATER_STAGE, { parked: true })
  await seed("job_parse", "parse", { parked: true })

  expect(await claimed()).toBe("job_parse")
  expect(await claimed()).toBeUndefined()
  expect(await state("job_later")).toEqual({ status: "queued", attempts: 0, claims: 0 })
})

test("the same holds when a tenant at its running limit makes the claim probe the other tenants", async () => {
  await seed("job_running", "parse", { tenant: OTHER_TENANT })
  await lease("job_running", 60)
  await seed("job_other", "parse", { tenant: OTHER_TENANT })
  await seed("job_later", LATER_STAGE)
  await seed("job_later_parked", LATER_STAGE, { parked: true })
  await seed("job_parse", "parse")

  // The tenant below its limit goes first; the one at its limit follows, so no worker idles.
  expect(await claimed({ tenantRunningCap: 1 })).toBe("job_parse")
  expect(await claimed({ tenantRunningCap: 1 })).toBe("job_other")
  expect(await claimed({ tenantRunningCap: 1 })).toBeUndefined()
  expect(await state("job_later")).toEqual({ status: "queued", attempts: 0, claims: 0 })
  expect(await state("job_later_parked")).toEqual({ status: "queued", attempts: 0, claims: 0 })
})

test("a job of an unknown stage whose lease no newer worker took back returns to the queue, and frees its tenant's place", async () => {
  await seed("job_later", LATER_STAGE)
  await lease("job_later", -6 * 60)
  await seed("job_later_cancelled", LATER_STAGE)
  await lease("job_later_cancelled", -6 * 60)
  await db.query("UPDATE jobs SET cancel_requested_at = now() WHERE id = 'job_later_cancelled'")
  await seed("job_later_held", LATER_STAGE)
  await lease("job_later_held", 60)
  await seed("job_parse", "parse")
  await lease("job_parse", -1)

  expect(await reclaimExpiredJobs(db)).toEqual({ abandoned: 3, requeued: 2, failed: 0, cancelled: 1 })
  expect(await state("job_parse")).toEqual({ status: "queued", attempts: 1, claims: 1 })
  expect(await state("job_later")).toEqual({ status: "queued", attempts: 0, claims: 1 })
  expect(await state("job_later_cancelled")).toEqual({ status: "cancelled", attempts: 0, claims: 1 })
  // A newer worker still holds this one.
  expect(await state("job_later_held")).toEqual({ status: "running", attempts: 0, claims: 1 })
  const running = await db.query<{ readonly id: string }>("SELECT id FROM jobs WHERE status = 'running'")
  expect(running.rows.map((row) => row.id)).toEqual(["job_later_held"])

  // Expired a moment ago: left to the newer workers, which count the attempt. Otherwise a job that kills every worker
  // that runs it would never run out of attempts while both releases are up.
  await lease("job_later_held", -60)
  expect(await reclaimExpiredJobs(db)).toEqual({ abandoned: 0, requeued: 0, failed: 0, cancelled: 0 })
  expect(await state("job_later_held")).toEqual({ status: "running", attempts: 0, claims: 1 })
})

test("a waiting job of an unknown stage does not hold back the fair order of the others", async () => {
  await seed("job_later", LATER_STAGE)
  for (const id of ["job_a", "job_b", "job_c"]) await seed(id, "parse")
  const ranks = (await db.query<{ readonly id: string; readonly rank: number }>("SELECT id, fair_rank::int AS rank FROM jobs ORDER BY fair_rank")).rows
  expect(ranks.map((row) => row.id)).toEqual(["job_later", "job_a", "job_b", "job_c"])

  expect(await claimed()).toBe("job_a")
  // The frontier is where a new tenant's jobs start. It follows the first job that can be claimed, not the one left behind.
  const frontier = (await db.query<{ readonly rank: number }>("SELECT fair_rank::int AS rank FROM job_fair_frontier WHERE fair_class = 0")).rows[0]
  expect(frontier?.rank).toBe(ranks.find((row) => row.id === "job_b")?.rank)
})
