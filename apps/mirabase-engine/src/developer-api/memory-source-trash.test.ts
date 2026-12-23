import { afterEach, beforeEach, expect, test } from "vitest"

import type { ExtractionResult, FactExtractor } from "../adapters/llm.js"
import { processOneJob, processUntilIdle } from "../ingest.js"
import { distillationReply, scriptedClassifier, textParsers } from "../ingest/distill-test-support.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { FILE_ENV, type Json } from "./file-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// Memories distilled from a file when the file is trashed, restored and purged. The console's delete confirmation text
// depends on this behavior.

const FIRST = "周六上午我把旧机房的备份磁带搬去了北郊仓库"
const SECOND = "下周一要核对恢复手册的第三步"
const NOTE = `${FIRST}。\n${SECOND}。`
const ENV = {
  ...FILE_ENV,
  MIRABASE_AUTO_SUMMARIZE: "off",
  MIRABASE_AUTO_CLASSIFY_DELAY_SECONDS: "0",
  MIRABASE_AUTO_DISTILL_DELAY_SECONDS: "0",
}

let fixture: ApiKeyFixture
let app: ApiKeyFixture["app"]
let admin: SeededApiKey

const distiller: FactExtractor = {
  configured: true,
  // The first line of a file-shaped event text is the file name. The scripted model emits one fact per sentence, so it
  // must start from the second line.
  extractFacts: (prompt: string): Promise<ExtractionResult> =>
    Promise.resolve({ kind: "generated", json: distillationReply(prompt.replace(/"text":"[^"\\]*\\n/u, "\"text\":\"")) }),
}

beforeEach(async () => {
  fixture = await createApiKeyFixture({
    engineEnv: ENV, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex(),
    parsers: textParsers(), classifier: scriptedClassifier(), engineOverrides: { distiller },
  })
  admin = await fixture.seedKey({ principalId: "principal-alice" })
  app = fixture.appWithEnv(ENV)
})

afterEach(async () => {
  await fixture.close()
})

function send(method: string, path: string, body?: unknown, headers: Readonly<Record<string, string>> = { "content-type": "application/json" }): Promise<Response> {
  return Promise.resolve(app.request(path, {
    method, headers: keyHeaders(admin.token, headers), ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  }))
}

async function putFile(path: string, text: string = NOTE): Promise<string> {
  const written = await send("PUT", `/v2/spaces/${TREE_SPACE}/files?path=${encodeURIComponent(path)}`, text, { "content-type": "text/plain" })
  expect(written.status, await written.clone().text()).toBeLessThan(300)
  await processUntilIdle(fixture.engine)
  return (((await written.json()) as Json)["entry"] as Json)["id"] as string
}

/** Lists the memories from this file; the `entry_id` of a distilled fact is its source Entry. */
async function listedFrom(entryId: string): Promise<readonly string[]> {
  const listed = await send("GET", `/v2/memories?space_id=${TREE_SPACE}&limit=100`)
  expect(listed.status).toBe(200)
  return ((await listed.json()) as { data: Json[] }).data
    .filter((memory) => memory["entry_id"] === entryId).map((memory) => memory["text"] as string).sort()
}

async function factRows(entryId: string): Promise<readonly { readonly status: string }[]> {
  return (await fixture.admin.query<{ status: string }>("SELECT status FROM facts WHERE strpos(id, $1) = 1", [`distill:${entryId}:`])).rows
}

test("trash: its memory disappears from the list at once; restore distills again and it returns", async () => {
  const entryId = await putFile("/notes/backup.md")
  const before = await listedFrom(entryId)
  expect(before.length).toBeGreaterThan(0)

  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  // Unreadable from the moment of deletion, before the cleanup job runs.
  expect(await listedFrom(entryId)).toEqual([])
  await processUntilIdle(fixture.engine)
  // The cleanup job retires them without deleting rows; restore distills them again.
  expect((await factRows(entryId)).every((fact) => fact.status !== "active")).toBe(true)

  const restored = await send("POST", `/v2/entries/${entryId}/restore`)
  expect(restored.status, await restored.clone().text()).toBe(200)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual(before)
})

test("deleting a directory and undoing the batch: memory disappears and then returns", async () => {
  const entryId = await putFile("/folder/inner/backup.md")
  const before = await listedFrom(entryId)
  expect(before.length).toBeGreaterThan(0)
  const deleted = await send("POST", `/v2/spaces/${TREE_SPACE}/tree/operations`, { operations: [{ op: "delete", path: "/folder", recursive: true }] })
  expect(deleted.status, await deleted.clone().text()).toBe(200)
  const batch = ((await deleted.json()) as Json)["delete_batch_id"] as string
  expect(await listedFrom(entryId)).toEqual([])
  await processUntilIdle(fixture.engine)
  const restored = await send("POST", `/v2/spaces/${TREE_SPACE}/tree/operations`, { operations: [{ op: "restore", delete_batch_id: batch }] })
  expect(restored.status, await restored.clone().text()).toBe(200)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual(before)
})

test("purge: its memory and fact rows are deleted and cannot be read anywhere", async () => {
  const entryId = await putFile("/notes/purged.md")
  expect((await listedFrom(entryId)).length).toBeGreaterThan(0)
  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  expect((await send("POST", `/v2/entries/${entryId}/purge`)).status).toBe(202)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual([])
  expect(await factRows(entryId)).toEqual([])
  const restore = await send("POST", `/v2/entries/${entryId}/restore`)
  expect(restore.status).toBeGreaterThanOrEqual(400)
})

async function restore(entryId: string): Promise<void> {
  const restored = await send("POST", `/v2/entries/${entryId}/restore`)
  expect(restored.status, await restored.clone().text()).toBe(200)
}

test("a file deleted again before the restored file was processed: the next restore brings its memories back", async () => {
  const entryId = await putFile("/notes/backup.md")
  const before = await listedFrom(entryId)
  expect(before.length).toBeGreaterThan(0)

  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await processUntilIdle(fixture.engine)
  await restore(entryId)
  // The jobs of this restore are still queued: the file is published again while it is in the trash.
  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual([])
  await restore(entryId)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual(before)
})

test("a directory deleted and undone twice in a row keeps the memories of its files", async () => {
  const entryIds = [await putFile("/folder/a.md"), await putFile("/folder/inner/b.md")]
  const listed = async () => Promise.all(entryIds.map(listedFrom))
  const before = await listed()
  const operation = async (body: Json): Promise<Json> => {
    const done = await send("POST", `/v2/spaces/${TREE_SPACE}/tree/operations`, { operations: [body] })
    expect(done.status, await done.clone().text()).toBe(200)
    return await done.json() as Json
  }
  const remove = async () => (await operation({ op: "delete", path: "/folder", recursive: true }))["delete_batch_id"]
  const first = await remove()
  await processUntilIdle(fixture.engine)
  await operation({ op: "restore", delete_batch_id: first })
  const second = await remove()
  await processUntilIdle(fixture.engine)
  await operation({ op: "restore", delete_batch_id: second })
  await processUntilIdle(fixture.engine)
  expect(await listed()).toEqual(before)
})

/** Runs jobs until the file is published again; its cleanup, queued behind, has not run. */
async function publishOnly(entryId: string): Promise<void> {
  for (;;) {
    const version = (await fixture.admin.query<{ status: string }>(
      "SELECT v.status FROM entries e JOIN versions v ON v.id = e.latest_version_id WHERE e.id = $1", [entryId])).rows[0]
    if (version?.status === "published") return
    await fixture.admin.query("UPDATE jobs SET run_after = now() + interval '1 hour' WHERE entry_id = $1 AND stage = 'cleanup' AND status = 'queued'", [entryId])
    expect(await processOneJob(fixture.engine)).toBe(true)
  }
}

test("a file restored between its processing and its cleanup has its memories, now and after the next trash", async () => {
  const entryId = await putFile("/notes/backup.md")
  const before = await listedFrom(entryId)
  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await processUntilIdle(fixture.engine)
  await restore(entryId)
  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await publishOnly(entryId)
  await restore(entryId)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual(before)
  const states = await fixture.admin.query("SELECT DISTINCT state, memory_status FROM memory_provenance WHERE entry_id = $1", [entryId])
  expect(states.rows).toEqual([{ state: "live", memory_status: null }])

  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await processUntilIdle(fixture.engine)
  await restore(entryId)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual(before)
})

test("a file restored twice before it was processed at all has its memories", async () => {
  const entryId = await putFile("/notes/backup.md")
  const before = await listedFrom(entryId)
  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await processUntilIdle(fixture.engine)
  await restore(entryId)
  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await restore(entryId)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual(before)
})

async function forget(entryId: string, sentence: string, mode = ""): Promise<void> {
  const listed = await send("GET", `/v2/memories?space_id=${TREE_SPACE}&limit=100`)
  const memory = ((await listed.json()) as { data: Json[] }).data
    .find((item) => item["entry_id"] === entryId && (item["text"] as string).includes(sentence))
  const forgotten = await send("DELETE", `/v2/memories/${encodeURIComponent(memory?.["id"] as string)}${mode}`)
  expect(forgotten.status, await forgotten.clone().text()).toBeLessThan(300)
}

test("a forgotten memory stays forgotten when its file is deleted and restored twice in a row", async () => {
  const entryId = await putFile("/notes/backup.md")
  await forget(entryId, FIRST)
  const left = await listedFrom(entryId)
  expect(left).toEqual([expect.stringContaining(SECOND)])
  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await processUntilIdle(fixture.engine)
  await restore(entryId)
  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await processUntilIdle(fixture.engine)
  await restore(entryId)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual(left)
})

/** What earlier releases left of a file deleted, restored and deleted again: suspended memories without their status. */
async function loseStatus(entryId: string): Promise<void> {
  const lost = await fixture.admin.query("UPDATE memory_provenance SET memory_status = NULL WHERE entry_id = $1 AND state = 'trashed' AND memory_status IS NOT NULL RETURNING 1", [entryId])
  expect(lost.rows.length).toBeGreaterThan(0)
}

test("memories lost by an earlier release come back when the file is restored", async () => {
  const entryId = await putFile("/notes/backup.md")
  const before = await listedFrom(entryId)
  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await processUntilIdle(fixture.engine)
  await loseStatus(entryId)
  await restore(entryId)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual(before)
})

test("memories lost by an earlier release come back when the live file is reprocessed", async () => {
  const entryId = await putFile("/notes/backup.md")
  const before = await listedFrom(entryId)
  // The file is live again and its ledger settled, with the memories still marked deleted.
  await fixture.admin.query("UPDATE facts SET status = 'deleted' WHERE strpos(id, $1) = 1", [`distill:${entryId}:`])
  expect(await listedFrom(entryId)).toEqual([])
  const again = await send("POST", `/v2/entries/${entryId}/reprocess`, {}, { "content-type": "application/json", "idempotency-key": "reprocess-lost" })
  expect(again.status, await again.clone().text()).toBeLessThan(300)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual(before)
})

test.each(["", "?mode=erase"])("lost memories stay gone when one of their sentences was forgotten in another file since (DELETE%s)", async (mode) => {
  const entryId = await putFile("/notes/backup.md")
  expect((await send("DELETE", `/v2/entries/${entryId}`)).status).toBe(200)
  await processUntilIdle(fixture.engine)
  await loseStatus(entryId)
  const other = await putFile("/notes/other.md", `${FIRST}。\n周五要给仓库管理员打电话。`)
  expect(await listedFrom(other)).toContain(`做过：${FIRST}`)
  await forget(other, FIRST, mode)
  const left = await listedFrom(other)
  expect(left).toHaveLength(1)
  await restore(entryId)
  await processUntilIdle(fixture.engine)
  expect(await listedFrom(entryId)).toEqual([])
  expect(await listedFrom(other)).toEqual(left)
})
