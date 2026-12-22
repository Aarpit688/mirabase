import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { Db, Transaction } from "@mirabase/database"
import { afterEach, beforeEach, expect, test } from "vitest"

import { createHashEmbedder } from "../adapters/embedding.js"
import { createNoopAnswerProvider } from "../adapters/llm.js"
import { createNoopReranker } from "../adapters/rerank.js"
import { KNOWLEDGE_APPEND_AUTHORIZATION } from "../authority/tier-policy.js"
import { CreateEntryRequestSchema } from "../contract.js"
import { createEngine, type Engine } from "../engine.js"
import { createEntry, deleteEntry, restoreEntry } from "../entries/entries.js"
import { processOneJob, processUntilIdle } from "../ingest.js"
import { backendPidOf, lockWaitingPids, openSharedSchema, trackSettled, waitUntil, type SharedSchema } from "../testing/concurrency.js"
import { scriptedClassifier, scriptedDistiller, textParsers } from "./distill-test-support.js"

// A file is deleted, cleaned up and restored while one of its jobs still runs. The job finds the file deleted and ends
// without doing its work. The restore queues new jobs for the same version, and only one job per version and step can be
// active (`jobs_active_stage_uq`): a new one that meets the old one, still running, is dropped. If that happened after
// the old job had looked at the file, no job was left and the file never came back to search, or came back without its
// memories.

/** Extraction waits an hour after a publish, so that the tests decide when it runs (`extractNow`). */
const ENV = {
  MIRABASE_AUTO_SUMMARIZE: "off", MIRABASE_AUTO_CLASSIFY_DELAY_SECONDS: "0", MIRABASE_AUTO_DISTILL_DELAY_SECONDS: "3600", MIRABASE_MEMORY_EVIDENCE: "on",
}
/** CI repeats a failed test; a race has to count the first time. */
const ONCE = { retry: 0, timeout: 60_000 }

let schema: SharedSchema
let l0Dir: string
let worker: Engine
let other: Engine
let poller: Db

beforeEach(async () => {
  schema = await openSharedSchema()
  l0Dir = mkdtempSync(join(tmpdir(), "mirabase-restore-race-"))
  const open = async (): Promise<Engine> => {
    const engine = await createEngine({ dataDir: schema.dataDir, l0Dir, env: ENV }, {
      parsers: textParsers(), embedder: createHashEmbedder(), reranker: createNoopReranker(), answerer: createNoopAnswerProvider(),
    })
    schema.track(engine.db)
    return engine
  }
  worker = await open()
  other = await open()
  poller = await schema.open()
}, 60_000)

afterEach(async () => {
  await schema.dispose()
  rmSync(l0Dir, { recursive: true, force: true })
})

type Step = { readonly before: string; readonly run: () => Promise<void> }

/** The same connection, but each step runs once, right before the first statement that contains its text. */
function withSteps(db: Db, steps: readonly Step[]): Db {
  const left = [...steps]
  const reach = async (sql: string): Promise<void> => {
    if (left[0] !== undefined && sql.includes(left[0].before)) await left.shift()?.run()
  }
  const hooked = <Q extends Transaction>(queryable: Q): Pick<Transaction, "query" | "exec"> => ({
    query: async (sql, params) => {
      await reach(sql)
      return queryable.query(sql, params)
    },
    exec: (sql) => queryable.exec(sql),
  })
  return { ...hooked(db), transaction: (work) => db.transaction((tx) => work(hooked(tx))), close: () => db.close() }
}

/** A restore on the other connection, and everything it queues, started right before a job is marked done. */
function restoreBefore(statement: string, engine: Engine, entryId: string): { readonly step: Step; readonly done: () => Promise<void> } {
  let restored: { readonly settled: () => boolean; readonly promise: Promise<unknown> } | undefined
  return {
    step: { before: statement, run: async () => {
      const pid = await backendPidOf(engine.db)
      restored = trackSettled(restoreEntry(engine, entryId).then(() => processUntilIdle(engine)))
      const { settled } = restored
      await waitUntil("the restore ends or waits for this commit", async () => settled() || (await lockWaitingPids(poller, [pid])).length > 0)
    } },
    done: async () => {
      expect(restored, "the job reached its end").toBeDefined()
      await restored?.promise
      await processUntilIdle(engine)
    },
  }
}

const write = (engine: Engine) => createEntry(engine, CreateEntryRequestSchema.parse({
  input: { kind: "content", content: "Releases go out on Thursdays.\nThe support desk closes at six on Fridays." }, source: { source_type: "note" },
}), KNOWLEDGE_APPEND_AUTHORIZATION)

const remove = async (engine: Engine, entryId: string): Promise<void> => {
  await deleteEntry(engine, entryId, "delete")
  await processUntilIdle(engine)
}

async function activeStages(entryId: string): Promise<readonly string[]> {
  return (await poller.query<{ readonly stage: string }>(
    "SELECT stage FROM jobs WHERE entry_id = $1 AND status IN ('queued', 'running') ORDER BY stage", [entryId])).rows.map((job) => job.stage)
}

// An index job that finds the text gone also locks the version (`clearHandoffOfRetired`), and the restore waits for that,
// so its case passed before the entry was locked as well. Parse and publish did not.
test.each(["parse", "index", "publish"] as const)("a file restored while its %s job ends is processed again", ONCE, async (stage) => {
  const { entry_id: entryId, version_id: versionId } = await write(other)
  while (!(await activeStages(entryId)).includes(stage)) expect(await processOneJob(other)).toBe(true)

  const restore = restoreBefore("SET status = 'done'", other, entryId)
  await processOneJob({ ...worker, db: withSteps(worker.db, [
    { before: "processing_runs", run: () => remove(other, entryId) }, restore.step,
  ]) })
  await restore.done()

  const state = await poller.query(
    `SELECT version.status, entry.deleted, (SELECT count(*)::int FROM chunks WHERE version_id = version.id) AS chunks
       FROM versions version JOIN entries entry ON entry.id = version.entry_id WHERE version.id = $1`, [versionId])
  expect(state.rows).toEqual([{ status: "published", deleted: false, chunks: 1 }])
})

test("a file restored while its memories are being extracted gets them after all", ONCE, async () => {
  const adapters = { classifier: scriptedClassifier(), distiller: scriptedDistiller(["ok"]) }
  const restorer: Engine = { ...other, ...adapters }
  const { entry_id: entryId } = await write(restorer)
  await processUntilIdle(restorer)
  const extractNow = () => poller.query("UPDATE jobs SET run_after = now() WHERE entry_id = $1 AND stage = 'distill' AND status = 'queued'", [entryId])
  await extractNow()

  // The file is deleted and cleaned up during the model call. The restore comes when the job is about to end.
  const restore = restoreBefore("THEN 'queued' ELSE 'done' END", restorer, entryId)
  await processOneJob({
    ...worker, ...adapters, distiller: scriptedDistiller(["ok"], () => remove(restorer, entryId)), db: withSteps(worker.db, [restore.step]),
  })
  await restore.done()

  expect(await activeStages(entryId)).toEqual(["distill"])
  await extractNow()
  await processUntilIdle(restorer)
  const live = await poller.query("SELECT DISTINCT state FROM memory_provenance WHERE entry_id = $1", [entryId])
  expect(live.rows).toEqual([{ state: "live" }])
})
