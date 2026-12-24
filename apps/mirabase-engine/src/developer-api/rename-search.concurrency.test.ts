import type { Db } from "@mirabase/database"
import { afterEach, beforeEach, expect, test } from "vitest"

import { processOneJob, processUntilIdle } from "../ingest.js"
import { backendPidOf, lockWaitingPids, openSharedSchema, trackSettled, waitUntil, type SharedSchema } from "../testing/concurrency.js"
import { FakeSearchIndex } from "../testing/fake-search-index.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture } from "./api-key-test-support.js"
import { FILE_ENV, type Json } from "./file-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// A rename changes rows that a processing step of the same file also writes. The holder is another connection.

const ENV = { ...FILE_ENV, MIRABASE_AUTO_SUMMARIZE: "off", MIRABASE_AUTO_CLASSIFY: "off" }

let schema: SharedSchema
let fixture: ApiKeyFixture
let holder: Db
let headers: Record<string, string>
let entryId: string

beforeEach(async () => {
  schema = await openSharedSchema()
  fixture = await createApiKeyFixture({ dataDir: schema.dataDir, engineEnv: ENV, searchIndex: new FakeSearchIndex() })
  holder = await schema.openUnscoped()
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  headers = keyHeaders((await fixture.seedKey({ principalId: "principal-alice" })).token)
  const written = await fixture.appWithEnv(ENV).request(`/v2/spaces/${TREE_SPACE}/files?path=/zebra.md`, {
    method: "PUT", headers: { ...headers, "content-type": "text/markdown" }, body: "The committee meets on Tuesday.\n",
  })
  entryId = ((await written.json()) as { readonly entry: { readonly id: string } }).entry.id
  while (await processUntilIdle(fixture.engine) > 0) { /* Follow-up jobs are queued with a delay of zero. */ }
})

afterEach(async () => {
  await fixture.close()
  await schema.dispose()
})

const rename = () => fixture.appWithEnv(ENV).request(`/v2/spaces/${TREE_SPACE}/tree/operations`, {
  method: "POST", headers, body: JSON.stringify({ operations: [{ op: "move", from: "/zebra.md", to: "/giraffe.md" }] }),
})

async function search(query: string): Promise<readonly unknown[]> {
  const response = await fixture.appWithEnv(ENV).request("/v2/retrieval/search", { method: "POST", headers, body: JSON.stringify({ query }) })
  return ((await response.json()) as { readonly data: readonly Json[] }).data.map((hit) => hit["path"])
}

async function holdFile(): Promise<void> {
  await holder.exec("BEGIN; SET LOCAL mirabase.tenant = '*'")
  await holder.query("SELECT 1 FROM entries WHERE id = $1 FOR NO KEY UPDATE", [entryId])
}

test("a rename waits for a processing step that holds the file, instead of failing", async () => {
  await holdFile()
  const renamed = trackSettled(Promise.resolve(rename()))
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(renamed.settled()).toBe(false)
  await holder.exec("COMMIT")
  expect((await renamed.promise).status).toBe(200)
  expect(await search("giraffe")).toEqual(["/giraffe.md"])
})

test("a rename that cannot get the file changes nothing and can be sent again", async () => {
  await holdFile()
  const refused = await rename()
  expect(refused.status).toBe(409)
  expect(await refused.json()).toMatchObject({ error: { code: "space_busy" } })
  await holder.exec("COMMIT")
  expect(await search("zebra")).toEqual(["/zebra.md"])
  expect((await rename()).status).toBe(200)
  expect(await search("giraffe")).toEqual(["/giraffe.md"])
})

test("storing the vectors of a renamed file does not deadlock with a write of that file", async () => {
  expect((await rename()).status).toBe(200)
  const poller = await schema.open()
  const worker = await backendPidOf(fixture.engine.db)
  await holdFile()
  const job = trackSettled(processOneJob(fixture.engine))
  await waitUntil("the job waits for the file", async () => (await lockWaitingPids(poller, [worker])).length === 1)
  // A write that changes what search reads takes the file first and this row second.
  const second = await holder.query("SELECT 1 FROM search_projection_outbox WHERE entry_id = $1 FOR UPDATE NOWAIT", [entryId])
    .then(() => "free", (error: unknown) => String(error))
  await holder.exec("ROLLBACK")
  await job.promise
  expect(second).toBe("free")
})
