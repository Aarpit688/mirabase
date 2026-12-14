import { runInTenantScope } from "@mirabase/database"
import { afterEach, assert, expect, test } from "vitest"

import { keyHeaders, type ApiKeyFixture } from "../developer-api/api-key-test-support.js"
import { FILE_ENV, type FileWriteBody } from "../developer-api/file-test-support.js"
import { openReadWorld } from "../developer-api/read-root-test-support.js"
import { TREE_TENANT } from "../developer-api/tree-test-support.js"
import { enqueueJob, processOneJob, processUntilIdle } from "../ingest.js"
import { claimNextJob, commitFencedJob, createWorkerId } from "../jobs/fencing.js"
import { JobLeaseLostError } from "../jobs/types.js"
import { readEntryKnowledgeRows } from "../ontology/claims-store.js"
import { visibleEntityIds } from "../ontology/identity-store.js"
import { refreshEntryKnowledge } from "./ontology-worker.js"

const ENV = { ...FILE_ENV, MIRABASE_KNOWLEDGE_MAP: "on", MIRABASE_KNOWLEDGE_ONTOLOGY: "shadow" }
const REPORT = "Alice Chen reports to Bob Li."
const PATH = "/org.md"
let opened: ApiKeyFixture | undefined

afterEach(async () => {
  await opened?.close()
  opened = undefined
})

async function open() {
  const { fixture, app, admin: owner, files } = await openReadWorld({ env: ENV })
  opened = fixture
  const { admin, engine } = fixture
  const write = async (content: string) => {
    const receipt = await files.write(PATH, content)
    await processUntilIdle(engine)
    return receipt
  }
  const publishBeforeRelate = async () => {
    const file = await files.write(PATH, REPORT)
    // Publish and project (class 0), leaving relate (class 1) for after the delete.
    while (await processOneJob(engine, createWorkerId(), { classes: [0] })) { /* drain foreground work */ }
    return file
  }
  const rows = (file: FileWriteBody) => readEntryKnowledgeRows(admin, TREE_TENANT, file.entry.id)
  const visible = async (file: FileWriteBody) => visibleEntityIds(
    admin, TREE_TENANT, { sql: () => "TRUE" }, (await rows(file)).entities.map((entity) => entity.id),
  )
  const enqueue = (file: FileWriteBody) => runInTenantScope(TREE_TENANT, () => enqueueJob(engine.db, {
    tenant: TREE_TENANT, entryId: file.entry.id, versionId: file.version_id, stage: "relate",
  }))
  return { admin, engine, app, owner, files, write, publishBeforeRelate, rows, visible, enqueue }
}

test("restore before cleanup exposes the current facts even if relate ran while the file was in trash", async () => {
  const { engine, app, owner, files, publishBeforeRelate, visible } = await open()
  const file = await publishBeforeRelate()
  expect((await files.remove(PATH)).status).toBe(200)
  expect(await processOneJob(engine, createWorkerId(), { classes: [1] })).toBe(true)
  expect(await visible(file)).toEqual([])
  const result = await app.request(`/v2/entries/${file.entry.id}/restore`, { method: "POST", headers: keyHeaders(owner.token) })
  expect(result.status, await result.clone().text()).toBe(200)
  expect(await visible(file)).toHaveLength(2)
})

test("a pending purge never creates typed rows, even when relate runs before erasure", async () => {
  const { engine, app, owner, publishBeforeRelate, enqueue, rows } = await open()
  const file = await publishBeforeRelate()
  const result = await app.request(`/v2/entries/${file.entry.id}/purge`, { method: "POST", headers: keyHeaders(owner.token) })
  expect(result.status, await result.clone().text()).toBe(202)
  // The purge cancels queued work. Replay a late job to check the worker's own gate before the purge job runs.
  await enqueue(file)
  expect(await processOneJob(engine, createWorkerId(), { classes: [1] })).toBe(true)
  expect(await rows(file)).toEqual({ entities: [], claims: [] })
})

test("an identical reprocess while superseded becomes visible when the superseding entry is removed", async () => {
  const { admin, engine, app, owner, files, write, visible } = await open()
  const file = await write(REPORT)
  const newer = await files.write("/replacement.md", "A newer document.")
  await processUntilIdle(engine)
  await admin.query("UPDATE entries SET superseded_by = $2 WHERE id = $1", [file.entry.id, newer.entry.id])
  const result = await app.request(`/v2/entries/${file.entry.id}/reprocess`, { method: "POST", headers: keyHeaders(owner.token) })
  expect(result.status, await result.clone().text()).toBe(202)
  await processUntilIdle(engine)
  const current = await admin.query(
    "SELECT superseded_by FROM entries WHERE id = $1 AND current_version_id <> $2", [file.entry.id, file.version_id],
  )
  expect(current.rows).toEqual([{ superseded_by: newer.entry.id }])
  expect(await visible(file)).toEqual([])
  expect((await files.remove("/replacement.md")).status).toBe(200)
  await processUntilIdle(engine)
  expect(await visible(file)).toHaveLength(2)
})

test("re-inclusion restores knowledge without repeating duplicate detection", async () => {
  const { admin, app, owner, write, visible } = await open()
  const first = await write("Company directory")
  const setExcluded = async (exclude: boolean) => {
    const result = await app.request(`/v2/entries/${first.entry.id}`, {
      method: "PATCH", headers: keyHeaders(owner.token), body: JSON.stringify({ memory_exclude: exclude }),
    })
    expect(result.status, await result.clone().text()).toBe(200)
  }
  await setExcluded(true)
  const file = await write(REPORT)
  expect(await visible(file)).toEqual([])
  await setExcluded(false)
  const jobs = await admin.query("SELECT status FROM jobs WHERE version_id = $1 AND stage = 'relate'", [file.version_id])
  expect(jobs.rows).toEqual([{ status: "done" }])
  expect(await visible(file)).toHaveLength(2)
})

test("reprocessing a document indexed while disabled populates the new version in shadow", async () => {
  const { admin, engine, app, owner, files, rows } = await open()
  const file = await files.write(PATH, REPORT)
  await processUntilIdle({ ...engine, env: { ...ENV, MIRABASE_KNOWLEDGE_ONTOLOGY: "off" } })
  expect(await rows(file)).toEqual({ entities: [], claims: [] })
  const result = await app.request(`/v2/entries/${file.entry.id}/reprocess`, { method: "POST", headers: keyHeaders(owner.token) })
  expect(result.status, await result.clone().text()).toBe(202)
  await processUntilIdle(engine)
  const evidence = await admin.query(
    `SELECT ev.version_id FROM knowledge_claim_evidence ev
       JOIN entries e ON e.id = ev.entry_id AND e.current_version_id = ev.version_id
      WHERE e.id = $1 AND ev.version_id <> $2`, [file.entry.id, file.version_id],
  )
  expect(evidence.rows).toHaveLength(1)
})

test("a late relate cannot replace the new version, and replay preserves the owner's review", async () => {
  const { write, rows, enqueue, engine, admin } = await open()
  const first = await write(REPORT)
  const latest = await write("Alice Chen reports to Carol Wu.")
  const current = await rows(latest)
  const live = current.claims.filter((claim) => claim.recorded_to === null)
  expect(live).toHaveLength(1)
  await enqueue(first)
  await processUntilIdle(engine)
  expect(await rows(first)).toEqual(current)
  const id = live[0]?.id
  await admin.query(`UPDATE knowledge_claims SET review_state = 'rejected',
     extractor = extractor || '{"review":{"decision":"reject"}}'::jsonb WHERE id = $1`, [id])
  await enqueue(latest)
  await processUntilIdle(engine)
  expect(await rows(first)).toEqual(current)
  const reviewed = await admin.query(
    `SELECT c.review_state, c.extractor -> 'review' ->> 'decision' AS decision, ev.version_id
       FROM knowledge_claims c JOIN knowledge_claim_evidence ev ON ev.tenant = c.tenant AND ev.claim_id = c.id
      WHERE c.id = $1`, [id],
  )
  expect(reviewed.rows).toEqual([{ review_state: "rejected", decision: "reject", version_id: latest.version_id }])
})

test("an emptied edit retires prior claims and mentions even though it never publishes a centroid", async () => {
  const { write, rows, admin } = await open()
  const first = await write(REPORT)
  expect((await rows(first)).claims).toHaveLength(1)
  const emptied = await write("   \n")
  const version = await admin.query("SELECT status FROM versions WHERE id = $1", [emptied.version_id])
  expect(version.rows).toEqual([{ status: "no_recallable_content" }])
  const retired = await rows(first)
  expect(retired.claims[0]?.recorded_to).toEqual(expect.any(String))
  expect(retired.entities.map((entity) => entity.status)).toEqual(["retired", "retired"])
  expect((await admin.query("SELECT 1 FROM knowledge_entity_mentions WHERE entry_id = $1", [first.entry.id])).rows).toEqual([])
})

test.each(["manual", "table"])("relate leaves entry-wide %s knowledge alone", async (kind) => {
  const { write, rows, admin } = await open()
  const first = await write(REPORT)
  const before = await rows(first)
  expect(before.claims).toHaveLength(1)
  if (kind === "manual") {
    await admin.query("UPDATE knowledge_entities SET created_by = 'owner' WHERE entry_id = $1", [first.entry.id])
  } else {
    await admin.query(`UPDATE knowledge_claims SET extractor = '{"kind":"table"}'::jsonb WHERE entry_id = $1`, [first.entry.id])
  }
  await write("No reporting lines here.")
  expect(await rows(first)).toEqual(before)
  expect((await admin.query("SELECT 1 FROM knowledge_entity_mentions WHERE entry_id = $1", [first.entry.id])).rows).toHaveLength(2)
})

test("lease expiry after replacement rolls back claims and entities with the job", async () => {
  const { files, rows, admin, enqueue, engine } = await open()
  const file = await files.write(PATH, REPORT)
  await admin.query("UPDATE entries SET memory_exclude = TRUE WHERE id = $1", [file.entry.id])
  await processUntilIdle(engine)
  expect(await rows(file)).toEqual({ entities: [], claims: [] })
  await admin.query("UPDATE entries SET memory_exclude = FALSE WHERE id = $1", [file.entry.id])
  await enqueue(file)
  const lease = await claimNextJob(engine.db, createWorkerId())
  assert.isDefined(lease)
  expect(lease.stage).toBe("relate")
  await expect(runInTenantScope(lease.tenant, () => commitFencedJob(engine.db, lease, async (tx) => {
    await refreshEntryKnowledge(tx, engine, lease)
    expect((await readEntryKnowledgeRows(tx, lease.tenant, lease.entryId)).claims).toHaveLength(1)
    await tx.query("UPDATE jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1", [lease.id])
  }))).rejects.toThrow(JobLeaseLostError)
  expect(await rows(file)).toEqual({ entities: [], claims: [] })
})
