import { afterEach, beforeEach, describe, expect, test } from "vitest"

import { MEMORY_PROPOSAL_AUTHORIZATION } from "../authority/tier-policy.js"
import { withEngineTenant } from "../engine.js"
import { createEntry } from "../entries/entry-create.js"
import { retryFailedStage } from "../entries/entry-retry.js"
import { processUntilIdle } from "../ingest.js"
import { processOneJob } from "../ingest/worker.js"
import { cancelVersionProcessing } from "../processing/cancel-processing.js"
import { TREE_SPACE, TREE_TENANT } from "./tree-test-support.js"
import {
  apply, ASYNC, count, job, mkdirs, nodes, openWorld, queued, refused, run, send, SPACE, type JobBody, type World,
} from "./tree-jobs-test-support.js"

// `POST /v2/jobs/{job_id}/cancel` (`cloud-api/job-cancel.ts`): processing and tree jobs, idempotent, permission-checked.

let world: World

beforeEach(async () => { world = await openWorld() })

afterEach(async () => { await world.fixture.close() })

async function cancel(jobId: string, token = world.admin.token): Promise<Response> {
  return send(world, "POST", `/v2/jobs/${jobId}/cancel`, undefined, token)
}

async function cancelled(jobId: string, token = world.admin.token): Promise<JobBody> {
  const response = await cancel(jobId, token)
  expect(response.status, await response.clone().text()).toBe(200)
  return await response.json() as JobBody
}

/** 3 files and 250 empty directories under `/big`: 254 nodes, over the synchronous limit of 200. */
async function bigTree(): Promise<void> {
  for (const name of ["a", "b", "c"]) await world.files.write(`/big/${name}.md`, `body ${name}\n`)
  await mkdirs(world, "/big", 250)
}

async function ingestText(text: string): Promise<string> {
  const response = await send(world, "POST", `${SPACE}/ingest`, { kind: "text", text })
  expect(response.status, await response.clone().text()).toBe(202)
  return (await response.json() as { job_id: string }).job_id
}

/** An unconfirmed memory proposal: parse hands it straight to publish, with no index stage. */
async function proposeMemory(text: string): Promise<string> {
  const receipt = await createEntry(withEngineTenant(world.fixture.engine, TREE_TENANT), {
    input: { kind: "content", content: text },
    source: { source_type: "note", tier: "memory", collection_id: TREE_SPACE },
  }, MEMORY_PROPOSAL_AUTHORIZATION)
  return receipt.version_id
}

const PUBLISHED = { status: "published", current: true, documents: 1, failed_jobs: 0 }

async function publication(versionId: string): Promise<typeof PUBLISHED> {
  const result = await world.fixture.admin.query<typeof PUBLISHED>(
    `SELECT v.status, e.current_version_id IS NOT DISTINCT FROM v.id AS current,
            (SELECT count(*)::int FROM documents d WHERE d.version_id = v.id) AS documents,
            (SELECT count(*)::int FROM jobs j WHERE j.version_id = v.id AND j.status = 'failed') AS failed_jobs
       FROM versions v JOIN entries e ON e.id = v.entry_id
      WHERE v.id = $1`,
    [versionId],
  )
  return result.rows[0]!
}

describe("tree jobs", () => {
  test("a queued job ends failed with cancelled at once, runs no chunk, and a second cancel returns it unchanged", async () => {
    await bigTree()
    const before = await nodes(world)
    const jobId = await queued(await apply(world, [{ op: "delete", path: "/big", recursive: true }], ASYNC))
    const body = await cancelled(jobId)
    expect(body).toMatchObject({ id: jobId, kind: "tree", status: "failed", stage: "tree.delete", progress: { done: 0 }, error: { code: "cancelled" } })
    expect(await run(world)).toBe(0)
    expect(await nodes(world)).toBe(before)
    expect(await cancelled(jobId)).toEqual(body)
    expect(await job(world, jobId)).toEqual(body)
    // The request, which holds paths, is cleared as on any finish.
    expect((await world.fixture.admin.query<{ request: unknown }>("SELECT request FROM tree_jobs WHERE id = $1", [jobId])).rows[0]?.request).toBeNull()
    // Audited once: the repeat changed nothing.
    expect(await count(world, "SELECT 1 FROM access_events WHERE action = 'tree_job.cancel' AND resource_id = $1", [jobId])).toBe(1)
  })

  test("a running job stops before its next chunk: the response still says running, done chunks stay, and the job ends failed with cancelled", async () => {
    await bigTree()
    const before = await nodes(world)
    const jobId = await queued(await apply(world, [{ op: "delete", path: "/big", recursive: true }], ASYNC))
    let during: JobBody | undefined
    expect(await run(world, {
      afterChunk: async ({ chunk }) => {
        if (chunk === 1) during = await cancelled(jobId)
      },
    })).toBe(1)
    expect(during).toMatchObject({ status: "running", progress: { done: 200 } })
    expect(await job(world, jobId)).toMatchObject({ status: "failed", progress: { done: 200, total: 254 }, error: { code: "cancelled" } })
    expect(await nodes(world)).toBe(before - 200)
    // What was deleted can be restored with the batch the job reported.
    const batch = (await job(world, jobId)).result?.["delete_batch_id"]
    expect(batch).toEqual(expect.stringMatching(/^dlb_/u))
    expect(await run(world)).toBe(0)
  })

  test("a job requeued after the request (backoff, shutdown) is finished by the next claim before any chunk", async () => {
    await bigTree()
    const before = await nodes(world)
    const jobId = await queued(await apply(world, [{ op: "delete", path: "/big", recursive: true }], ASYNC))
    await world.fixture.admin.query("UPDATE tree_jobs SET cancel_requested_at = now() WHERE id = $1", [jobId])
    expect(await run(world)).toBe(1)
    expect(await job(world, jobId)).toMatchObject({ status: "failed", progress: { done: 0 }, error: { code: "cancelled" } })
    expect(await nodes(world)).toBe(before)
  })

  test("only whoever started it and the Space owner may cancel; anyone else gets 404, as for reading it", async () => {
    await bigTree()
    const jobId = await queued(await apply(world, [{ op: "delete", path: "/big", recursive: true }], ASYNC))
    await refused(await cancel(jobId, world.carol.token), 404, "not_found", "job_id")
    expect(await job(world, jobId)).toMatchObject({ status: "queued" })
    await refused(await cancel("tjb_0000000000000000"), 404, "not_found", "job_id")
  })

  test("a finished job is returned unchanged", async () => {
    await world.files.write("/small/x.md", "x")
    await bigTree()
    const jobId = await queued(await apply(world, [{ op: "delete", path: "/big", recursive: true }], ASYNC))
    expect(await run(world)).toBe(1)
    const done = await job(world, jobId)
    expect(done.status).toBe("succeeded")
    expect(await cancelled(jobId)).toEqual(done)
    expect(await count(world, "SELECT 1 FROM access_events WHERE action = 'tree_job.cancel'")).toBe(0)
  })
})

describe("processing jobs", () => {
  test("a queued job: the version ends failed with cancelled, nothing runs, a repeat is unchanged and reprocess starts over", async () => {
    const jobId = await ingestText("A note about the harbour schedule.")
    const body = await cancelled(jobId)
    expect(body).toMatchObject({ id: jobId, kind: "processing", status: "failed", error: { code: "cancelled" } })
    await processUntilIdle(world.fixture.engine)
    expect(await job(world, jobId)).toMatchObject({ status: "failed", error: { code: "cancelled" } })
    expect(await cancelled(jobId)).toMatchObject({ status: "failed", error: { code: "cancelled" } })
    expect(await count(world, "SELECT 1 FROM access_events WHERE action = 'job.cancel' AND resource_id = $1", [jobId])).toBe(1)

    const entryId = (body as JobBody & { entry_id: string }).entry_id
    const again = await send(world, "POST", `/v2/entries/${entryId}/reprocess`)
    expect(again.status, await again.clone().text()).toBe(202)
    const retry = (await again.json() as { job_id: string }).job_id
    await processUntilIdle(world.fixture.engine)
    expect(await job(world, retry)).toMatchObject({ status: "succeeded" })
  })

  test("a stale publish left queued by an older worker cannot publish a cancelled version", async () => {
    const jobId = await ingestText("This version should not be searchable.")
    for (let step = 0; step < 2; step += 1) expect(await processOneJob(world.fixture.engine)).toBe(true)
    expect(await cancelled(jobId)).toMatchObject({ status: "failed", error: { code: "cancelled" } })
    const stale = await world.fixture.admin.query(
      `UPDATE jobs SET status = 'queued', cancel_requested_at = NULL
        WHERE version_id = (SELECT version_id FROM jobs WHERE id = $1) AND stage = 'publish' RETURNING id`, [jobId],
    )
    expect(stale.rows).toHaveLength(1)
    await processUntilIdle(world.fixture.engine)
    expect(await job(world, jobId)).toMatchObject({ status: "failed", error: { code: "cancelled" } })
    const runs = await world.fixture.admin.query(
      `SELECT status FROM processing_runs
        WHERE version_id = (SELECT version_id FROM jobs WHERE id = $1) AND operation = 'publish'`, [jobId],
    )
    expect(runs.rows).toEqual([{ status: "cancelled" }])
  })

  test("an unconfirmed memory, which skips the index stage, is published", async () => {
    const versionId = await proposeMemory("The team prefers short release notes.")
    await processUntilIdle(world.fixture.engine)
    expect(await publication(versionId)).toEqual(PUBLISHED)
  })

  test("a footprint stored as an entry, which skips the index stage, is published", async () => {
    const versionId = await proposeMemory("The session looked at the harbour schedule.")
    // Footprints written today go to their own store. A footprint row in `entries` (from an earlier release) still
    // runs through parse and publish when its version is processed; tier identity is immutable, so the row is
    // rewritten with the trigger off.
    await world.fixture.admin.exec("ALTER TABLE entries DISABLE TRIGGER entries_tier_identity_immutable")
    let footprint: { readonly rows: readonly unknown[] }
    try {
      footprint = await world.fixture.admin.query(
        `UPDATE entries SET tier = 'footprint', write_intent = 'session', memory_confirmed = FALSE
          WHERE id = (SELECT entry_id FROM versions WHERE id = $1) RETURNING id`, [versionId],
      )
    } finally {
      // Re-enabled even if the update fails, so the rest of the suite schema keeps the trigger.
      await world.fixture.admin.exec("ALTER TABLE entries ENABLE TRIGGER entries_tier_identity_immutable")
    }
    expect(footprint.rows).toHaveLength(1)
    await processUntilIdle(world.fixture.engine)
    expect(await publication(versionId)).toEqual(PUBLISHED)
  })

  test("a stale publish cannot publish a cancelled version that skips the index stage either", async () => {
    const versionId = await proposeMemory("This proposal should not be published.")
    expect(await processOneJob(world.fixture.engine)).toBe(true)
    // The job routes do not show an unconfirmed memory to its writer, so the version is cancelled the way they do it.
    const entryId = (await world.fixture.admin.query<{ entry_id: string }>(
      "SELECT entry_id FROM versions WHERE id = $1", [versionId],
    )).rows[0]!.entry_id
    const cancellation = await withEngineTenant(world.fixture.engine, TREE_TENANT).db.transaction((tx) =>
      cancelVersionProcessing(tx, { tenant: TREE_TENANT, entryId, versionId }))
    expect(cancellation).toEqual({ outcome: "cancelled", versionStatus: "failed" })
    const stale = await world.fixture.admin.query(
      `UPDATE jobs SET status = 'queued', cancel_requested_at = NULL
        WHERE version_id = $1 AND stage = 'publish' RETURNING id`, [versionId],
    )
    expect(stale.rows).toHaveLength(1)
    await processUntilIdle(world.fixture.engine)
    expect((await publication(versionId)).status).toBe("failed")
    const runs = await world.fixture.admin.query(
      "SELECT status, error_code FROM processing_runs WHERE version_id = $1 AND operation = 'publish'", [versionId],
    )
    expect(runs.rows).toEqual([{ status: "cancelled", error_code: "VERSION_NOT_PUBLISHABLE" }])
  })

  test("a stale publish cannot publish a knowledge version that was never indexed", async () => {
    const jobId = await ingestText("This version has not been indexed yet.")
    expect(await processOneJob(world.fixture.engine)).toBe(true)
    const versionId = (await world.fixture.admin.query<{ version_id: string }>(
      "SELECT version_id FROM jobs WHERE id = $1", [jobId],
    )).rows[0]!.version_id
    // Parse is done and the index is queued; a publish reaches the worker first.
    const early = await world.fixture.admin.query(
      `UPDATE jobs SET stage = 'publish' WHERE version_id = $1 AND stage = 'index' AND status = 'queued' RETURNING id`,
      [versionId],
    )
    expect(early.rows).toHaveLength(1)
    await processUntilIdle(world.fixture.engine)
    expect(await publication(versionId)).toMatchObject({ status: "processing", current: false })
    const entry = await world.fixture.admin.query(
      "SELECT current_version_id FROM entries WHERE id = (SELECT entry_id FROM versions WHERE id = $1)", [versionId],
    )
    expect(entry.rows).toEqual([{ current_version_id: null }])
    const runs = await world.fixture.admin.query(
      "SELECT status, error_code FROM processing_runs WHERE version_id = $1 AND operation = 'publish'", [versionId],
    )
    expect(runs.rows).toEqual([{ status: "cancelled", error_code: "VERSION_NOT_PUBLISHABLE" }])
  })

  test("retry_failed publishes an unconfirmed memory whose publish failed", async () => {
    const versionId = await proposeMemory("The team ships on Thursdays.")
    expect(await processOneJob(world.fixture.engine)).toBe(true)
    const entryId = (await world.fixture.admin.query<{ entry_id: string }>(
      "SELECT entry_id FROM versions WHERE id = $1", [versionId],
    )).rows[0]!.entry_id
    const failed = await world.fixture.admin.query(
      "UPDATE jobs SET status = 'failed' WHERE version_id = $1 AND stage = 'publish' AND status = 'queued' RETURNING id",
      [versionId],
    )
    expect(failed.rows).toHaveLength(1)
    await world.fixture.admin.query("UPDATE versions SET status = 'failed' WHERE id = $1", [versionId])
    // retry_failed resumes at the failed stage, with the version status the main chain has before that stage.
    await withEngineTenant(world.fixture.engine, TREE_TENANT).db.transaction((tx) =>
      retryFailedStage(tx, TREE_TENANT, entryId, versionId))
    await processUntilIdle(world.fixture.engine)
    expect(await publication(versionId)).toEqual(PUBLISHED)
  })

  test("a job that already finished is returned unchanged and its version is left alone", async () => {
    const jobId = await ingestText("Finished before anyone asked.")
    await processUntilIdle(world.fixture.engine)
    const done = await job(world, jobId)
    expect(done.status).toBe("succeeded")
    expect(await cancelled(jobId)).toEqual(done)
    expect(await count(world, "SELECT 1 FROM access_events WHERE action = 'job.cancel'")).toBe(0)
  })

  test("a finished version keeps its state, but its side stages still queued or running stop: the model work after publish is not paid for", async () => {
    const jobId = await ingestText("A note about the harbour schedule. ".repeat(30))
    for (let step = 0; step < 3; step += 1) await processOneJob(world.fixture.engine)
    const version = (await world.fixture.admin.query<{ version_id: string }>("SELECT version_id FROM jobs WHERE id = $1", [jobId])).rows[0]!.version_id
    const sideJobs = async () => (await world.fixture.admin.query<{ id: string; stage: string; status: string; requested: boolean }>(
      "SELECT id, stage, status, cancel_requested_at IS NOT NULL AS requested FROM jobs WHERE version_id = $1 AND stage NOT IN ('parse', 'index', 'publish') ORDER BY id",
      [version],
    )).rows
    const queuedSide = await sideJobs()
    expect(queuedSide.length).toBeGreaterThan(0)
    expect(queuedSide.every((row) => row.status === "queued")).toBe(true)
    // One of them is claimed by a worker: it is asked to stop at its next check, not flipped under the worker.
    const running = queuedSide[0]!.id
    await world.fixture.admin.query("UPDATE jobs SET status = 'running' WHERE id = $1", [running])
    const extra = await world.fixture.admin.query<{ id: string }>(
      `INSERT INTO jobs (id, tenant, entry_id, version_id, stage, status)
       SELECT 'job_cancel_side_parked', tenant, entry_id, version_id, 'summarize', 'not_configured' FROM jobs WHERE id = $1 RETURNING id`,
      [jobId],
    )
    expect(extra.rows).toHaveLength(1)

    const body = await cancelled(jobId)
    expect(body).toMatchObject({ id: jobId, kind: "processing", status: "succeeded" })
    const after = new Map((await sideJobs()).map((row) => [row.id, row]))
    expect(after.get(running)).toMatchObject({ status: "running", requested: true })
    for (const row of queuedSide.slice(1)) expect(after.get(row.id)).toMatchObject({ status: "cancelled", requested: true })
    // A parked step costs nothing and stays parked.
    expect(after.get("job_cancel_side_parked")).toMatchObject({ status: "not_configured", requested: false })
    expect((await world.fixture.admin.query<{ status: string }>("SELECT status FROM versions WHERE id = $1", [version])).rows[0]?.status).toBe("published")
    expect(await count(world, "SELECT 1 FROM access_events WHERE action = 'job.cancel' AND resource_id = $1", [jobId])).toBe(1)

    // The side-stage job itself reads cancelled once the worker gives it up; a second cancel changes nothing.
    await world.fixture.admin.query("UPDATE jobs SET status = 'cancelled' WHERE id = $1", [running])
    expect(await job(world, running)).toMatchObject({ id: running, status: "cancelled" })
    expect(await cancelled(jobId)).toEqual(await job(world, jobId))
    expect(await count(world, "SELECT 1 FROM access_events WHERE action = 'job.cancel' AND resource_id = $1", [jobId])).toBe(1)
  })

  test("a maintenance job (purge) is 409 conflict", async () => {
    const jobId = await ingestText("To be purged.")
    await processUntilIdle(world.fixture.engine)
    const entryId = (await job(world, jobId) as JobBody & { entry_id: string }).entry_id
    const purge = await send(world, "POST", `/v2/entries/${entryId}/purge`)
    expect(purge.status, await purge.clone().text()).toBe(202)
    const purgeJob = (await purge.json() as { job_id: string }).job_id
    await refused(await cancel(purgeJob), 409, "conflict", "job_id")
  })

  test("permissions: a viewer gets 403, a key without knowledge:write 403, a member outside its write root 403, an unknown id 404", async () => {
    const jobId = await ingestText("Some text in the shared Space.")
    await world.fixture.admin.query(
      "UPDATE space_acl SET role = 'viewer' WHERE tenant = $1 AND space_id = $2 AND principal_id = 'principal-carol'",
      [TREE_TENANT, TREE_SPACE],
    )
    await refused(await cancel(jobId, world.carol.token), 403, "forbidden", "job_id")
    const reader = await world.fixture.seedKey({ principalId: "principal-alice", capabilities: ["knowledge:read"] })
    await refused(await cancel(jobId, reader.token), 403, "forbidden")
    // Carol may write only under /team: the text has no path, so it is outside her root.
    await world.files.write("/team/keep.md", "keep")
    const member = await send(world, "PUT", `${SPACE}/members/principal-carol`, { role: "editor", write_root: "/team" })
    expect(member.status, await member.clone().text()).toBe(200)
    await refused(await cancel(jobId, world.carol.token), 403, "outside_write_root", "job_id")
    expect(await job(world, jobId)).toMatchObject({ status: "queued" })
    await refused(await cancel("job_missing"), 404, "not_found", "job_id")
    // A key narrowed to another Space does not see the job at all.
    const narrowed = await world.fixture.seedKey({ principalId: "principal-alice", allowedSpaceIds: ["spc_elsewhere"] })
    await refused(await cancel(jobId, narrowed.token), 404, "not_found", "job_id")
  })
})
