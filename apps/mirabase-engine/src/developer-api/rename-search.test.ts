import { afterEach, beforeEach, expect, test } from "vitest"

import { runInTenantScope } from "@mirabase/database"
import { chunkIndexText } from "@mirabase/lexical"
import { hookRegistry } from "../adapters/registry/hooks.js"
import { processOneJob, processUntilIdle } from "../ingest.js"
import { reembedStaleEmbeddings } from "../ingest/reembed.js"
import { classifyProjectionDrift } from "../search-projection/reconciliation.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { FILE_ENV, fileClient, type FileClient, type Json } from "./file-test-support.js"
import { TREE_SPACE, TREE_TENANT } from "./tree-test-support.js"

// The name of a file is indexed with its text. After a rename, search must find the file by the name it has now, and no
// longer by the name it had: in the text just written, in the word index and in the vector index.

const ENV = { ...FILE_ENV, MIRABASE_AUTO_SUMMARIZE: "off", MIRABASE_AUTO_CLASSIFY: "off" }
const TEXT = "The committee meets on Tuesday in the small room.\n"

let fixture: ApiKeyFixture
let admin: SeededApiKey
let files: FileClient
let searchIndex: FakeSearchIndex
let centroids: FakeEntryCentroidIndex

beforeEach(async () => {
  searchIndex = new FakeSearchIndex()
  centroids = new FakeEntryCentroidIndex()
  fixture = await createApiKeyFixture({ engineEnv: ENV, searchIndex, entryCentroidIndex: centroids })
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  admin = await fixture.seedKey({ principalId: "principal-alice" })
  files = fileClient(fixture.appWithEnv(ENV), () => admin.token)
})

afterEach(async () => { await fixture.close() })

async function call(method: string, path: string, body?: unknown): Promise<Json> {
  const response = await fixture.appWithEnv(ENV).request(path, {
    method, headers: keyHeaders(admin.token), ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  expect(response.ok, text).toBe(true)
  return JSON.parse(text) as Json
}

const operate = (...operations: readonly Json[]) => call("POST", `/v2/spaces/${TREE_SPACE}/tree/operations`, { operations })
const move = (from: string, to: string): Json => ({ op: "move", from, to })

async function process(): Promise<void> {
  while (await processUntilIdle(fixture.engine) > 0) { /* Follow-up jobs are queued with a delay of zero. */ }
}

/** Path and title of every result, best first. */
async function search(query: string): Promise<readonly (readonly [unknown, unknown])[]> {
  const page = await call("POST", "/v2/retrieval/search", { query })
  return (page["data"] as readonly Json[]).map((hit) => [hit["path"], hit["title"]] as const)
}

async function points(entryId: string) {
  return (await searchIndex.listStoredPoints(TREE_TENANT)).filter((point) => point.entryId === entryId)
}

async function embedded(text: string): Promise<readonly number[]> {
  const [vector] = await fixture.engine.embedder.embed([text], "document")
  return (vector ?? []).map((value) => expect.closeTo(value, 4) as number)
}

/** The stored points carry the words and the vector of the text under this name, and the index agrees with the database. */
async function expectIndexedAs(entryId: string, name: string): Promise<void> {
  const stored = await points(entryId)
  expect(stored.length).toBeGreaterThan(0)
  const reference = await files.write(`/reference-${String(Date.now())}/${name}`, stored.map((point) => point.text).join("\n"))
  await process()
  const expected = await points(reference.entry.id)
  expect(stored.map((point) => point.sparseVector)).toEqual(expected.map((point) => point.sparseVector))
  for (const point of stored) expect(point.vector).toEqual(await embedded(chunkIndexText(name, point.text)))
  const centroid = (await fixture.admin.query<{ readonly vector: number[] }>(
    "SELECT to_json(vec_f32) AS vector FROM doc_embeddings WHERE entry_id = $1", [entryId],
  )).rows[0]?.vector
  if (stored.length === 1) expect(centroid).toEqual(await embedded(chunkIndexText(name, stored[0]?.text ?? "")))
  expect(await classifyProjectionDrift(fixture.admin, searchIndex, TREE_TENANT)).toMatchObject({ missing: 0, stale: 0, orphan: 0 })
}

test("a renamed file is found by its new name and no longer by its old one", async () => {
  const { entry } = await files.write("/notes/zebra.md", TEXT)
  await process()
  expect(await search("zebra")).toEqual([["/notes/zebra.md", "zebra.md"]])

  await operate(move("/notes/zebra.md", "/notes/giraffe.md"))
  // At once: the words of the name are part of the rename, not of a later job.
  expect(await search("giraffe")).toEqual([["/notes/giraffe.md", "giraffe.md"]])
  expect(await search("zebra")).toEqual([])
  expect(await search("committee")).toEqual([["/notes/giraffe.md", "giraffe.md"]])

  await process()
  await expectIndexedAs(entry.id, "giraffe.md")
})

test("a file moved to another folder under another name is found by the new name", async () => {
  const { entry } = await files.write("/inbox/zebra.md", TEXT)
  await process()
  await operate(move("/inbox/zebra.md", "/archive/2024/giraffe.md"))
  await process()
  expect(await search("giraffe")).toEqual([["/archive/2024/giraffe.md", "giraffe.md"]])
  expect(await search("zebra")).toEqual([])
  await expectIndexedAs(entry.id, "giraffe.md")
})

test("files under a renamed or moved folder keep their own names and are found by them, with no new embedding", async () => {
  await files.write("/team/zebra.md", TEXT)
  await files.write("/team/deep/lion.md", "The budget is closed.\n")
  await process()
  const embeddedTexts: string[] = []
  const embed = fixture.engine.embedder.embed.bind(fixture.engine.embedder)
  fixture.engine.embedder.embed = (texts, kind, signal) => {
    if (kind === "document") embeddedTexts.push(...texts)
    return embed(texts, kind, signal)
  }
  await operate(move("/team", "/crew"))
  await process()
  expect(await search("zebra")).toEqual([["/crew/zebra.md", "zebra.md"]])
  await operate(move("/crew", "/old/crew"))
  await process()
  expect(await search("lion")).toEqual([["/old/crew/deep/lion.md", "lion.md"]])
  expect(embeddedTexts).toEqual([])
})

test("two files that swap their names are found by the names they have now", async () => {
  const alpha = await files.write("/s/alpha.md", "The plan is green.\n")
  const beta = await files.write("/s/beta.md", "The room is blue.\n")
  await process()
  await operate(move("/s/alpha.md", "/s/tmp.md"), move("/s/beta.md", "/s/alpha.md"), move("/s/tmp.md", "/s/beta.md"))
  await process()
  const page = await call("POST", "/v2/retrieval/search", { query: "alpha" })
  expect((page["data"] as readonly Json[]).map((hit) => [hit["path"], hit["entry_id"]])).toEqual([["/s/alpha.md", beta.entry.id]])
  await expectIndexedAs(alpha.entry.id, "beta.md")
  await expectIndexedAs(beta.entry.id, "alpha.md")
})

test("text that is not processed yet is found by the new name, and stays so when it is processed", async () => {
  const { entry } = await files.write("/notes/zebra.md", TEXT)
  await operate(move("/notes/zebra.md", "/notes/giraffe.md"))
  expect(await search("giraffe")).toEqual([["/notes/giraffe.md", "giraffe.md"]])
  expect(await search("zebra")).toEqual([])
  await process()
  expect(await search("giraffe")).toEqual([["/notes/giraffe.md", "giraffe.md"]])
  expect(await search("zebra")).toEqual([])
  await expectIndexedAs(entry.id, "giraffe.md")
})

test.each([1, 2, 3])("a rename after %i processing steps is not undone by the next ones", async (steps) => {
  const { entry } = await files.write("/notes/zebra.md", TEXT)
  for (let step = 0; step < steps; step += 1) expect(await processOneJob(fixture.engine)).toBe(true)
  await operate(move("/notes/zebra.md", "/notes/giraffe.md"))
  await process()
  expect(await search("giraffe")).toEqual([["/notes/giraffe.md", "giraffe.md"]])
  expect(await search("zebra")).toEqual([])
  await expectIndexedAs(entry.id, "giraffe.md")
})

test("a rename while the text is being embedded is not undone when the index is stored", async () => {
  const { entry } = await files.write("/notes/zebra.md", TEXT)
  const embed = fixture.engine.embedder.embed.bind(fixture.engine.embedder)
  let renamed = false
  fixture.engine.embedder.embed = async (texts, kind, signal) => {
    const vectors = await embed(texts, kind, signal)
    if (!renamed && kind === "document") {
      renamed = true
      await operate(move("/notes/zebra.md", "/notes/giraffe.md"))
    }
    return vectors
  }
  await process()
  expect(renamed).toBe(true)
  expect(await search("giraffe")).toEqual([["/notes/giraffe.md", "giraffe.md"]])
  expect(await search("zebra")).toEqual([])
  await expectIndexedAs(entry.id, "giraffe.md")
})

test("a renamed file keeps its new name in search after it is deleted, cleaned up and restored", async () => {
  await files.write("/notes/zebra.md", TEXT)
  await process()
  await operate(move("/notes/zebra.md", "/notes/giraffe.md"))
  await process()
  const deleted = await operate({ op: "delete", path: "/notes/giraffe.md" })
  await process()
  await operate({ op: "restore", delete_batch_id: deleted["delete_batch_id"] })
  await process()
  expect(await search("giraffe")).toEqual([["/notes/giraffe.md", "giraffe.md"]])
  expect(await search("zebra")).toEqual([])
})

test("an edit right after a rename does not reuse the vectors of the old name", async () => {
  const { entry } = await files.write("/notes/zebra.md", TEXT)
  await process()
  await operate(move("/notes/zebra.md", "/notes/giraffe.md"))
  await files.write("/notes/giraffe.md", TEXT, { "idempotency-key": "same-text-again" })
  await process()
  await expectIndexedAs(entry.id, "giraffe.md")
})

test("the vectors follow when the embedding service comes back, and the words do not wait for it", async () => {
  const { entry } = await files.write("/notes/zebra.md", TEXT)
  await process()
  const embed = fixture.engine.embedder.embed.bind(fixture.engine.embedder)
  fixture.engine.embedder.embed = () => Promise.reject(new Error("embedding service is down"))
  await operate(move("/notes/zebra.md", "/notes/giraffe.md"))
  await processOneJob(fixture.engine)
  const [point] = await points(entry.id)
  expect(point?.vector).toEqual(await (async () => {
    const [vector] = await embed([chunkIndexText("zebra.md", point?.text ?? "")], "document")
    return (vector ?? []).map((value) => expect.closeTo(value, 4) as number)
  })())
  fixture.engine.embedder.embed = embed
  await fixture.admin.query("UPDATE jobs SET run_after = now() WHERE status = 'queued'")
  await process()
  await expectIndexedAs(entry.id, "giraffe.md")
})

test("a new embedding model between a rename and its new vectors does not leave the vectors of another name", async () => {
  const { entry } = await files.write("/notes/zebra.md", TEXT)
  await process()
  await operate(move("/notes/zebra.md", "/notes/giraffe.md"))
  const { embedder } = fixture.engine
  Object.assign(fixture.engine, { embedder: {
    ...embedder, model: "next-model",
    embed: (texts: readonly string[], kind: "document" | "query") => embedder.embed(texts.map((text) => `next ${text}`), kind),
  } })
  expect(await reembedStaleEmbeddings(fixture.engine)).toBe(1)
  await operate(move("/notes/giraffe.md", "/notes/zebra.md"))
  await process()
  await expectIndexedAs(entry.id, "zebra.md")

  await operate(move("/notes/zebra.md", "/notes/lion.md"))
  await process()
  await expectIndexedAs(entry.id, "lion.md")
})

test("dense search ranks the files by the names they have now", async () => {
  const env = {
    ...ENV, MIRABASE_EMBEDDING: "hash", MIRABASE_RERANK: "none", MIRABASE_SEARCH_PROJECTION_STORE: "pg", MIRABASE_PG_DENSE_SEARCH: "on",
  }
  await fixture.close()
  fixture = await createApiKeyFixture({ engineEnv: env })
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  admin = await fixture.seedKey({ principalId: "principal-alice" })
  files = fileClient(fixture.appWithEnv(env), () => admin.token)
  const alpha = await files.write("/s/alpha.md", "The plan is green.\n")
  const beta = await files.write("/s/beta.md", "The room is blue.\n")
  await process()
  await operate(move("/s/alpha.md", "/s/tmp.md"), move("/s/beta.md", "/s/alpha.md"), move("/s/tmp.md", "/s/beta.md"))
  await process()
  const [vector] = await fixture.engine.embedder.embed(["alpha"], "query")
  const candidates = await runInTenantScope(TREE_TENANT, async () => fixture.engine.candidateIndex?.searchDense({
    vector: vector ?? [], modelId: fixture.engine.embedder.model, limit: 2, filter: { tenant: TREE_TENANT, tiers: ["knowledge"] },
  }))
  expect(candidates?.map((candidate) => candidate.entryId)).toEqual([beta.entry.id, alpha.entry.id])
  expect((await search("alpha"))[0]).toEqual(["/s/alpha.md", "alpha.md"])
})

test("a title that is not the file's name stays: one given by an ingest hook", async () => {
  hookRegistry.register("titles", { beforeIngest: ({ text }) => ({ action: "replace", text, title: "Minutes" }) }, "test")
  try {
    await files.write("/notes/zebra.md", TEXT)
    await process()
    await operate(move("/notes/zebra.md", "/notes/giraffe.md"))
    await process()
    expect(await search("minutes")).toEqual([["/notes/giraffe.md", "Minutes"]])
  } finally {
    hookRegistry.clear()
  }
})

// A name that is a web address is not used as the title (`resolveDocumentTitle`): the first line of the text is.
const ADDRESS = "/notes/https:::example.org:pdf:2602.md"

test("a file whose name was a web address is found by the name it is given", async () => {
  const { entry } = await files.write(ADDRESS, TEXT)
  await process()
  await operate(move(ADDRESS, "/notes/giraffe.md"))
  expect(await search("giraffe")).toEqual([["/notes/giraffe.md", "giraffe.md"]])
  await process()
  await call("POST", `/v2/entries/${entry.id}/reprocess`, {})
  await process()
  expect(await search("giraffe")).toEqual([["/notes/giraffe.md", "giraffe.md"]])
  await expectIndexedAs(entry.id, "giraffe.md")
})

test("a file whose name was a web address is found by the name it is given before it is processed", async () => {
  await files.write(ADDRESS, TEXT)
  await operate(move(ADDRESS, "/notes/giraffe.md"))
  await process()
  expect(await search("giraffe")).toEqual([["/notes/giraffe.md", "giraffe.md"]])
})

test("a file renamed before its name was kept up to date is repaired by a reprocess", async () => {
  const { entry } = await files.write("/notes/zebra.md", TEXT)
  await process()
  await fixture.admin.query("UPDATE path_nodes SET name = 'giraffe.md', name_key = 'giraffe.md' WHERE name = 'zebra.md'")
  await call("POST", `/v2/entries/${entry.id}/reprocess`, {})
  await process()
  expect(await search("giraffe")).toEqual([["/notes/giraffe.md", "giraffe.md"]])
  expect(await search("zebra")).toEqual([])
})

test("the list of entries shows and filters by the name a file has now", async () => {
  await files.write("/notes/zebra.md", TEXT)
  await process()
  await operate(move("/notes/zebra.md", "/notes/giraffe.md"))
  const list = async (q: string) => ((await call("GET", `/v2/entries?q=${q}`))["data"] as readonly Json[]).map((row) => row["title"])
  expect(await list("giraffe")).toEqual(["giraffe.md"])
  expect(await list("zebra")).toEqual([])
  await operate({ op: "delete", path: "/notes/giraffe.md" })
  expect(((await call("GET", "/v2/entries?trashed=true"))["data"] as readonly Json[]).map((row) => row["title"])).toEqual(["giraffe.md"])
})
