import { afterEach, beforeEach, expect, test } from "vitest"

import type { ExtractionResult, FactExtractor } from "../adapters/llm.js"
import { processOneJob, processUntilIdle } from "../ingest.js"
import { promptEvent, scriptedClassifier, textParsers } from "../ingest/distill-test-support.js"
import { claimNextJob, createWorkerId, releaseLeasedJob } from "../jobs/fencing.js"
import { openSharedSchema, type SharedSchema } from "../testing/concurrency.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { randomOf, seeded } from "../testing/seeded-random.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { FILE_ENV, type Json } from "./file-test-support.js"
import { TREE_SPACE } from "./tree-test-support.js"

// Files keep changing while workers extract memories from them. Whatever the interleaving, once the queue is empty:
// every memory in use states what its file says now, and nothing that was overwritten or deleted is found any more.
// `file-memory-sync.test.ts` covers the same rules one step at a time; here writes and workers run at the same time, on
// connections of their own. The distiller is a stand-in that extracts "<subject> is <value>" and takes a few
// milliseconds, so that writes land before, during and after an extraction.

const ENV = {
  ...FILE_ENV,
  MIRABASE_AUTO_SUMMARIZE: "off",
  MIRABASE_AUTO_CLASSIFY_DELAY_SECONDS: "0",
  MIRABASE_AUTO_DISTILL_DELAY_SECONDS: "0",
  MIRABASE_MEMORY_EVIDENCE: "on",
}
const WORKERS = 3
/** The writes are the same in every run; how they interleave with the workers is not. */
const SEED = 20_261_222
/** CI repeats a failed test. A race that shows once in a while has to count, so these run once. */
const once = (seconds: number) => ({ retry: 0, timeout: seconds * 1_000 })

let schema: SharedSchema
let api: ApiKeyFixture
let workers: readonly ApiKeyFixture[]
let admin: SeededApiKey
/** Chooses the writes. The distiller has a generator of its own, or its calls would change them. */
let random: () => number
let distillerRandom: () => number

const distiller: FactExtractor = {
  configured: true,
  extractFacts: async (prompt: string): Promise<ExtractionResult> => {
    const event = promptEvent(prompt)
    await new Promise((resolve) => setTimeout(resolve, Math.floor(distillerRandom() * 12)))
    const facts = event.text.split("\n").flatMap((raw) => {
      const line = raw.trim()
      const subject = /^(The \w+ limit) is \d+\.$/u.exec(line)?.[1]
      return subject === undefined ? [] : [{
        id: `fact_${subject.toLowerCase().replaceAll(" ", "_")}`, kind: "decision", statement: line,
        sources: [{ rawEventId: event.id, quote: line }],
      }]
    })
    return { kind: "generated", json: JSON.stringify({ memoryFacts: facts, episodeRelations: [] }) }
  },
}

beforeEach(async () => {
  random = seeded(SEED)
  distillerRandom = seeded(SEED + 1)
  schema = await openSharedSchema()
  const open = (provision: boolean) => createApiKeyFixture({
    engineEnv: ENV, dataDir: schema.dataDir, provision, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex(),
    parsers: textParsers(), classifier: scriptedClassifier("external"), engineOverrides: { distiller },
  })
  api = await open(true)
  workers = await Promise.all(Array.from({ length: WORKERS }, () => open(false)))
  await api.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  admin = await api.seedKey({ principalId: "principal-alice" })
}, 120_000)

afterEach(async () => {
  await Promise.allSettled([api.close(), ...workers.map((worker) => worker.close())])
  await schema.dispose()
})

/** One request, sent again while a worker holds the Space or the row (`retryable`), as the SDKs do. */
async function call(method: string, path: string, body?: unknown): Promise<Json> {
  for (let attempt = 1; ; attempt += 1) {
    const response = await api.appWithEnv(ENV).request(path, {
      method, headers: keyHeaders(admin.token, { "content-type": typeof body === "string" ? "text/markdown" : "application/json" }),
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    })
    const text = await response.text()
    if (response.status === 409 && attempt < 100 && text.includes('"retryable":true')) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      continue
    }
    expect(response.status, `${method} ${path}: ${text.slice(0, 300)}`).toBeLessThan(300)
    return (text === "" ? {} : JSON.parse(text)) as Json
  }
}

const filePath = (path: string) => `/v2/spaces/${TREE_SPACE}/files?path=${encodeURIComponent(path)}`
const statement = (name: string, value: number) => `The ${name} limit is ${String(value)}.`
const write = async (name: string, value: number): Promise<string> =>
  ((await call("PUT", filePath(`/limits/${name}.md`), `# ${name}\n\n${statement(name, value)}\n`))["entry"] as Json)["id"] as string
const remove = (name: string) => call("DELETE", filePath(`/limits/${name}.md`))

/** Runs `writes` while every worker keeps processing, then lets the workers finish what is left. */
async function whileProcessing(writes: () => Promise<void>): Promise<void> {
  let writing = true
  const processing = workers.map(async (worker) => {
    while (writing) {
      await processUntilIdle(worker.engine)
      await new Promise((resolve) => setTimeout(resolve, 2))
    }
  })
  try {
    await writes()
  } finally {
    writing = false
    await Promise.all(processing)
  }
  for (let round = 0; round < 10; round += 1) {
    await Promise.all(workers.map((worker) => processUntilIdle(worker.engine)))
    const left = (await api.admin.query(
      `SELECT job.stage, job.status, job.attempts, job.error, version.status AS version, entry.deleted, entry.deletion_status,
              job.version_id = entry.latest_version_id AS latest, job.version_id = entry.current_version_id AS current
         FROM jobs job LEFT JOIN entries entry ON entry.id = job.entry_id LEFT JOIN versions version ON version.id = job.version_id
        WHERE job.status IN ('queued', 'running', 'failed')`)).rows
    if (left.length === 0) return
    if (round === 9) throw new Error(`the queue did not empty: ${JSON.stringify(left)}`)
    // An extraction that met a deleted file before its cleanup looks again a minute later (`deferWhileSoftDeleted`).
    await api.admin.query("UPDATE jobs SET run_after = now() WHERE status = 'queued'")
  }
}

/** What Mirabase holds must be exactly `expected` (file name to its current value; an absent name is a deleted file). */
async function expectCurrent(names: readonly string[], expected: ReadonlyMap<string, number>): Promise<void> {
  const inUse = ((await call("GET", `/v2/memories?space_id=${TREE_SPACE}&status=confirmed&limit=100`))["data"] as readonly { readonly text: string }[])
    .map((memory) => memory.text).sort()
  expect(inUse, "memories in use").toEqual([...expected].map(([name, value]) => statement(name, value)).sort())

  const stale = await api.admin.query(
    `SELECT provenance.entry_id, provenance.version_id FROM memory_provenance provenance JOIN entries entry ON entry.id = provenance.entry_id
      WHERE provenance.state = 'live' AND (entry.deleted OR provenance.version_id <> entry.current_version_id)`)
  expect(stale.rows, "sources that name a version that is no longer current, or a deleted file").toEqual([])

  const leftovers = await api.admin.query(
    `SELECT 'chunks' AS kind, chunk.entry_id FROM chunks chunk JOIN entries entry ON entry.id = chunk.entry_id WHERE entry.deleted
      UNION SELECT 'text', version.entry_id FROM documents document JOIN versions version ON version.id = document.version_id
        JOIN entries entry ON entry.id = version.entry_id WHERE entry.deleted`)
  expect(leftovers.rows, "text of deleted files that cleanup left behind").toEqual([])

  for (const name of names) {
    const found = ((await call("POST", "/v2/retrieval/search", { query: `${name} limit`, space_ids: [TREE_SPACE] }))["data"] as readonly { readonly text?: string }[])
      .flatMap((hit) => [...(hit.text ?? "").matchAll(new RegExp(`The ${name} limit is (\\d+)\\.`, "gu"))].map((match) => Number(match[1])))
    const value = expected.get(name)
    expect([...new Set(found)], `what search finds for ${name}`).toEqual(value === undefined ? [] : [value])
  }
}

test("files overwritten 50 times each while workers extract: only the last text is in use", once(180), async () => {
  const names = ["alpha", "bravo"]
  for (let last = 10; last <= 50; last += 10) {
    await whileProcessing(async () => {
      for (let revision = last - 9; revision <= last; revision += 1) {
        for (const name of names) await write(name, revision)
        if (revision % 7 === 0) await new Promise((resolve) => setTimeout(resolve, 20))
      }
    })
    await expectCurrent(names, new Map(names.map((name) => [name, last])))
  }
})

test("files written, deleted and written again at random while workers extract: deleted text is gone, current text is in use", once(180), async () => {
  const names = ["delta", "echo", "foxtrot", "golf"]
  const expected = new Map<string, number>()
  for (let round = 0; round < 4; round += 1) {
    await whileProcessing(async () => {
      for (let step = round * 25 + 1; step <= (round + 1) * 25; step += 1) {
        const name = randomOf(random, names)
        if (expected.has(name) && random() < 0.35) {
          await remove(name)
          expected.delete(name)
        } else {
          await write(name, step)
          expected.set(name, step)
        }
        if (random() < 0.15) await new Promise((resolve) => setTimeout(resolve, Math.floor(random() * 30)))
      }
    })
    await expectCurrent(names, expected)
  }
})

test("a file deleted and cleaned up while its index job runs leaves nothing failed or waiting", once(60), async () => {
  const [first, second] = workers
  if (first === undefined || second === undefined) throw new Error("two workers are needed")
  await write("india", 1)
  await processOneJob(first.engine)
  // The first worker holds the index job while the file is deleted and the second worker clears its text.
  const lease = await claimNextJob(first.engine.db, createWorkerId())
  expect(lease?.stage).toBe("index")
  await remove("india")
  await processUntilIdle(second.engine)
  if (lease !== undefined) await releaseLeasedJob(first.engine.db, lease)
  await processUntilIdle(first.engine)

  const jobs = await api.admin.query("SELECT stage, status, error FROM jobs WHERE status <> 'done' ORDER BY stage")
  expect(jobs.rows).toEqual([])
  await expectCurrent(["india"], new Map())
})

test("a file that still exists but lost its text fails as before", once(60), async () => {
  const [worker] = workers
  if (worker === undefined) throw new Error("a worker is needed")
  await write("juliet", 1)
  await processOneJob(worker.engine)
  await api.admin.query("DELETE FROM documents")
  await processUntilIdle(worker.engine)
  const jobs = await api.admin.query("SELECT stage, status, attempts, error FROM jobs WHERE status <> 'done'")
  expect(jobs.rows).toEqual([{ stage: "index", status: "queued", attempts: 1, error: expect.stringContaining("document missing for version") as string }])
})
