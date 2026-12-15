import { expect, test } from "vitest"

import { processUntilIdle } from "../ingest.js"
import { processOneJob } from "../ingest/worker.js"
import { backendPidOf, openSharedSchema, trackSettled, waitUntil } from "../testing/concurrency.js"
import { createApiKeyFixture, keyHeaders } from "./api-key-test-support.js"
import { FILE_ENV } from "./file-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// Hold the worker inside its fenced commit, then make two independent requests wait for its job row.
// Only after PostgreSQL confirms the waits can the worker finish that job and enqueue its successor.
test.each([
  { stage: "parse", successor: "index" },
  { stage: "index", successor: "publish" },
  { stage: "publish", successor: "relate" },
])("cancellation racing with $stage also stops $successor, even on a concurrent retry", async ({ stage, successor }) => {
  const schema = await openSharedSchema()
  const options = { dataDir: schema.dataDir, engineEnv: FILE_ENV }
  const worker = await createApiKeyFixture(options)
  const first = await createApiKeyFixture({ ...options, provision: false })
  const retry = await createApiKeyFixture({ ...options, provision: false })
  const holder = await schema.openUnscoped()
  const poller = await schema.open()
  const pending: Promise<unknown>[] = []
  try {
    const key = await worker.seedKey({ principalId: "principal-alice" })
    const headers = keyHeaders(key.token)
    const accepted = await first.appWithEnv(FILE_ENV).request(`/v2/spaces/${TREE_SPACE}/ingest`, {
      method: "POST", headers, body: JSON.stringify({ kind: "text", text: "The evening ferry departs from pier three." }),
    })
    expect(accepted.status, await accepted.clone().text()).toBe(202)
    const receipt = await accepted.json() as { job_id: string; entry_id: string; version_id: string }
    if (stage !== "parse") expect(await processOneJob(worker.engine)).toBe(true)
    if (stage === "publish") expect(await processOneJob(worker.engine)).toBe(true)

    const workerPid = await backendPidOf(worker.engine.db)
    const holderPid = await backendPidOf(holder)
    const clients = await Promise.all([first, retry].map(async (client) => ({
      app: client.appWithEnv(FILE_ENV), pid: await backendPidOf(client.engine.db),
    })))
    const blockedBy = async (pid: number, blocker: number): Promise<boolean> => {
      const result = await poller.query<{ blocked: boolean }>(
        "SELECT $2::int = ANY(pg_blocking_pids($1::int)) AS blocked", [pid, blocker],
      )
      return result.rows[0]?.blocked === true
    }

    const responses: Promise<Response>[] = []
    await holder.exec("BEGIN; SET LOCAL mirabase.tenant = '*'")
    try {
      await holder.query("SELECT id FROM entries WHERE id = $1 FOR NO KEY UPDATE", [receipt.entry_id])
      const step = trackSettled(processOneJob(worker.engine))
      pending.push(step.promise)
      await waitUntil("worker waits for entry", async () => step.settled() || await blockedBy(workerPid, holderPid))
      expect(step.settled()).toBe(false)

      let previous = workerPid
      for (const { app, pid } of clients) {
        const cancel = trackSettled(Promise.resolve(app.request(`/v2/jobs/${receipt.job_id}/cancel`, { method: "POST", headers })))
        responses.push(cancel.promise)
        pending.push(cancel.promise)
        await waitUntil("cancel waits for job", async () => cancel.settled() || await blockedBy(pid, previous))
        expect(cancel.settled()).toBe(false)
        previous = pid
      }
    } finally {
      await holder.exec("ROLLBACK")
      await Promise.allSettled(pending)
    }
    for (const response of await Promise.all(responses)) {
      expect(response.status, await response.clone().text()).toBe(200)
      expect(await response.json()).toMatchObject(stage === "publish" ? { status: "succeeded" } : { status: "failed", error: { code: "cancelled" } })
    }
    await processUntilIdle(worker.engine)
    const outcome = await worker.admin.query(
      `SELECT v.status, v.published_at IS NOT NULL AS published, j.status AS successor
         FROM versions v JOIN jobs j ON j.version_id = v.id WHERE v.id = $1 AND j.stage = $2`,
      [receipt.version_id, successor],
    )
    expect(outcome.rows).toEqual([{ status: stage === "publish" ? "published" : "failed", published: stage === "publish", successor: "cancelled" }])
    const audit = await worker.admin.query("SELECT 1 FROM access_events WHERE action = 'job.cancel' AND resource_id = $1", [receipt.job_id])
    expect(audit.rows).toHaveLength(1)
  } finally {
    await Promise.allSettled([worker.close(), first.close(), retry.close()])
    await schema.dispose()
  }
}, 45_000)
