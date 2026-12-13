import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, test } from "vitest"

import { createHashEmbedder } from "../adapters/embedding.js"
import { createNoopAnswerProvider, type InsightProvider } from "../adapters/llm.js"
import type { ParserAdapters } from "@mirabase/document-parsing"
import { createNoopReranker } from "../adapters/rerank.js"
import { createEntry } from "../entries/entry-create.js"
import { createEngine, type Engine } from "../engine.js"
import { KNOWLEDGE_APPEND_AUTHORIZATION } from "../authority/tier-policy.js"
import { startWorkerPool } from "./worker-pool.js"

// Retest report 2026-12-12,: on a tester's stack most entries of a bulk import stayed in the fresh-text buffer
// ("not indexed yet") for minutes while model calls were stuck. Whether a hung model can delay parse, index and publish
// of other entries: it cannot. Model stages are the enrich class; fast lanes claim only the fast class and lend at most
// half of their number to enrich work when idle (`worker-pool.ts`), so content keeps lanes of its own. This pins it
// with a model that never answers.

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function parsers(): ParserAdapters {
  return {
    parseText: async (text) => ({ content: text, format: "text" as const }),
    parseUrl: async (url) => ({ content: url, format: "markdown" as const }),
    parseImage: async () => ({ content: "image", format: "text" as const }),
    parsePdf: async () => ({ content: "PDF", format: "text" as const }),
    parseAudio: () => Promise.reject(new Error("audio unavailable")),
    parseRecord: async () => ({ content: "record", format: "text" as const }),
    parseEvent: async (name) => ({ title: name, content: name, format: "text" as const }),
  }
}

/** A model that does not answer until the test lets it (or the job is aborted). */
function hungModel(): InsightProvider & { readonly started: () => number; readonly release: () => void } {
  let started = 0
  const waiting: (() => void)[] = []
  return {
    started: () => started,
    release: () => { for (const done of waiting.splice(0)) done() },
    generateInsight(_prompt, signal) {
      started += 1
      return new Promise((resolve) => {
        const fail = (): void => resolve({ kind: "failed", reason: "released" })
        waiting.push(fail)
        signal?.addEventListener("abort", fail, { once: true })
      })
    },
  }
}

async function publishedCount(engine: Engine): Promise<number> {
  const result = await engine.db.query<{ readonly count: number }>("SELECT count(*)::int AS count FROM versions WHERE status = 'published'")
  return result.rows[0]?.count ?? 0
}

async function seed(engine: Engine, from: number, count: number): Promise<void> {
  for (let index = from; index < from + count; index += 1) {
    await createEntry(engine, {
      input: { kind: "content", content: `Conversation ${String(index)}\n\n${"user: when is the launch?\nassistant: the launch is on Friday.\n".repeat(30)}` },
      source: { source_type: "note" },
    }, KNOWLEDGE_APPEND_AUTHORIZATION)
  }
}

async function waitFor(check: () => Promise<boolean>, what: string, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

test("model jobs that never finish do not delay parse, index and publish of a bulk import", async () => {
  const l0Dir = mkdtempSync(join(tmpdir(), "mirabase-test-lanes-"))
  dirs.push(l0Dir)
  const model = hungModel()
  const engine = await createEngine({ l0Dir, env: { MIRABASE_AUTO_SUMMARIZE_DELAY_SECONDS: "0" } }, {
    parsers: parsers(), embedder: createHashEmbedder(), reranker: createNoopReranker(), answerer: createNoopAnswerProvider(), summarizer: model,
    snapshotter: { fetchPageHtml: () => Promise.resolve("<html><body>x</body></html>"), downloadImage: () => Promise.resolve(undefined) },
  })
  // The compose quickstart's lane counts: two fast lanes, the default media and enrich lanes.
  const pool = startWorkerPool(engine, { count: 2, pollMs: 5 })
  try {
    await seed(engine, 0, 10)
    // Every enrich lane, and the fast lane that may be lent, is now stuck in a model call that never returns.
    await waitFor(async () => model.started() >= 3, "the model calls to hang")
    await seed(engine, 10, 40)
    await waitFor(async () => (await publishedCount(engine)) === 50, "all 50 entries to publish")
    // The model calls are still hanging: publishing did not wait for them.
    const stuck = await engine.db.query<{ readonly count: number }>("SELECT count(*)::int AS count FROM jobs WHERE stage = 'summarize' AND status = 'running'")
    expect(stuck.rows[0]?.count ?? 0).toBeGreaterThanOrEqual(3)
  } finally {
    model.release()
    await pool.stop()
    await engine.db.close()
  }
}, 60_000)
