import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, describe, expect, test } from "vitest"

import { createHashEmbedder } from "../adapters/embedding.js"
import type { ExtractionResult, FactExtractor } from "../adapters/llm.js"
import { createNoopAnswerProvider } from "../adapters/llm.js"
import { createNoopReranker } from "../adapters/rerank.js"
import { authorizeMemoryConfirmation, KNOWLEDGE_APPEND_AUTHORIZATION } from "../authority/tier-policy.js"
import { distillWindowRepliesKey } from "../consolidation/entry-distillation.js"
import { renderConversation } from "../conversations/transcript.js"
import { createEntry } from "../entries/entries.js"
import { AGENT_CONVERSATION_SOURCE_TYPE } from "../entries/source-types.js"
import type { Engine } from "../engine.js"
import { createEngine } from "../engine.js"
import { processUntilIdle } from "../ingest.js"
import { distillationReply, promptEvent, scriptedClassifier, textParsers } from "./distill-test-support.js"
import { DEFAULT_DISTILL_JOB_TIMEOUT_SECONDS, distillJobTimeoutSeconds, MAX_DISTILL_JOB_TIMEOUT_SECONDS } from "./stage-distill.js"

// The time limit of one distillation run (`MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS`). Field retest of 0.11.4: with a model
// writing a token every few seconds, one distillation ran for 1.5 hours with its heartbeat going while eight others
// waited, and a file written meanwhile never got its memories. The stand-in model here is slow in the same way: it
// answers only when its call is aborted, as the real client does when the job's signal fires.

let root: string | undefined
let engine: Engine | undefined

afterEach(async () => {
  await engine?.db.close()
  if (root !== undefined) rmSync(root, { recursive: true, force: true })
  engine = undefined
  root = undefined
})

/**
 * A model that hangs on prompts `slow` picks (until the call is aborted, then fails with the abort's reason, as
 * `streamChatOnce` does) and answers the others at once.
 */
function slowModel(slow: (prompt: string) => boolean) {
  const prompts: string[] = []
  const aborted: string[] = []
  // Sends and aborts in the order they happened.
  const events: string[] = []
  const distiller: FactExtractor = {
    configured: true,
    extractFacts: (prompt: string, signal?: AbortSignal): Promise<ExtractionResult> => {
      prompts.push(prompt)
      events.push(`sent:${prompt}`)
      if (!slow(prompt)) return Promise.resolve({ kind: "generated", json: distillationReply(prompt) })
      return new Promise<ExtractionResult>((resolve, reject) => {
        // A backstop so a broken limit fails the test instead of hanging it.
        const backstop = setTimeout(() => resolve({ kind: "failed", reason: "stand-in backstop: never aborted" }), 20_000)
        signal?.addEventListener("abort", () => {
          clearTimeout(backstop)
          aborted.push(prompt)
          events.push(`aborted:${prompt}`)
          reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"))
        }, { once: true })
      })
    },
  }
  return { distiller, prompts, aborted, events }
}

async function start(distiller: FactExtractor, env: Readonly<Record<string, string>>): Promise<void> {
  root = mkdtempSync(join(tmpdir(), "mirabase-distill-deadline-"))
  engine = await createEngine(
    {
      l0Dir: join(root, "l0"),
      env: {
        MIRABASE_AUTO_SUMMARIZE: "off",
        MIRABASE_AUTO_CLASSIFY_DELAY_SECONDS: "0",
        MIRABASE_AUTO_DISTILL_DELAY_SECONDS: "0",
        // Jobs are spaced by the tenant's hourly rate at enqueue; a high rate makes the second one due at once.
        MIRABASE_DISTILL_TENANT_RATE_PER_HOUR: "3600000",
        MIRABASE_DISTILL_CONCURRENCY: "1",
        ...env,
      },
    },
    {
      parsers: textParsers(),
      embedder: createHashEmbedder(),
      reranker: createNoopReranker(),
      answerer: createNoopAnswerProvider(),
      classifier: scriptedClassifier(),
      distiller,
      snapshotter: {
        fetchPageHtml: () => Promise.resolve("<html></html>"),
        downloadImage: () => Promise.resolve(undefined),
      },
    },
  )
}

async function writeNote(content: string, key: string): Promise<string> {
  const receipt = await createEntry(
    engine!,
    {
      input: { kind: "content", content },
      source: { source_type: "note", tier: "knowledge" },
      options: { dedupe: false },
      idempotency_key: key,
    },
    KNOWLEDGE_APPEND_AUTHORIZATION,
  )
  return receipt.entry_id
}

type DistillJob = { readonly status: string; readonly attempts: number; readonly error: string | null; readonly error_code: string | null }

async function distillJob(entryId: string): Promise<DistillJob | undefined> {
  return (await engine!.db.query<DistillJob>(
    `SELECT status, attempts, error, error_code FROM jobs WHERE entry_id = $1 AND stage = 'distill'
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [entryId],
  )).rows[0]
}

async function liveFacts(entryId: string): Promise<number> {
  return (await engine!.db.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM facts WHERE strpos(id, $1) = 1 AND status <> 'deleted'",
    [`distill:${entryId}:`],
  )).rows[0]?.count ?? 0
}

describe("MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS", () => {
  test("defaults to 1,800 seconds; 0 turns the limit off; an invalid value falls back to the default", () => {
    expect(DEFAULT_DISTILL_JOB_TIMEOUT_SECONDS).toBe(1_800)
    expect(distillJobTimeoutSeconds({})).toBe(1_800)
    expect(distillJobTimeoutSeconds({ MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: "0" })).toBe(0)
    expect(distillJobTimeoutSeconds({ MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: " 90 " })).toBe(90)
    expect(distillJobTimeoutSeconds({ MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: "-5" })).toBe(1_800)
    expect(distillJobTimeoutSeconds({ MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: "soon" })).toBe(1_800)
    // Above what a timer holds (2^31 - 1 ms), setTimeout fires after 1 ms and would stop every run at once: a value
    // meant as "no real limit" is capped instead.
    expect(MAX_DISTILL_JOB_TIMEOUT_SECONDS).toBe(2_147_483)
    expect(MAX_DISTILL_JOB_TIMEOUT_SECONDS * 1000).toBeLessThanOrEqual(2 ** 31 - 1)
    expect(distillJobTimeoutSeconds({ MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: "2147483" })).toBe(2_147_483)
    expect(distillJobTimeoutSeconds({ MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: "99999999" })).toBe(2_147_483)
  })

  test("a run the model cannot finish in time fails with distill_deadline_exceeded, spends one attempt, and the next file's distillation runs", async () => {
    const SLOW = "周六上午我把旧机房的备份磁带搬去了北郊仓库。\n下周一要核对恢复手册的第三步。"
    const FAST = "周日下午我在家里修好了阳台的水管。\n周三要去物业交钥匙。"
    const model = slowModel((prompt) => promptEvent(prompt).text.includes("备份磁带"))
    await start(model.distiller, { MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: "1" })
    const slow = await writeNote(SLOW, "slow")
    const fast = await writeNote(FAST, "fast")
    const startedAt = Date.now()
    await processUntilIdle(engine!)

    // The slow run was stopped at its limit: its call was aborted, and the job waits for its retry with the reason.
    expect(model.aborted).toHaveLength(1)
    expect(Date.now() - startedAt).toBeLessThan(15_000)
    const stopped = await distillJob(slow)
    expect(stopped).toMatchObject({ status: "queued", attempts: 1, error_code: "distill_deadline_exceeded" })
    expect(stopped?.error).toMatch(/^distill_deadline_exceeded: the distillation ran longer than 1 seconds \(MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS\)/u)
    expect(await liveFacts(slow)).toBe(0)
    // The lane it held was given back: the file written after it got its memories.
    expect(await distillJob(fast)).toMatchObject({ status: "done" })
    expect(await liveFacts(fast)).toBe(2)
    // And it waited for that: its prompt went out only after the slow call was aborted (one distillation at a time).
    const abortedAt = model.events.findIndex((event) => event.startsWith("aborted:") && event.includes("备份磁带"))
    const fastSentAt = model.events.findIndex((event) => event.startsWith("sent:") && event.includes("阳台的水管"))
    expect(abortedAt).toBeGreaterThanOrEqual(0)
    expect(fastSentAt).toBeGreaterThan(abortedAt)
  })

  test("a limit above what a timer holds does not stop the run at once", async () => {
    // A model that takes 200 ms and gives up when its call is aborted: an overflowed timer (1 ms) would abort it.
    let aborted = 0
    const distiller: FactExtractor = {
      configured: true,
      extractFacts: (prompt: string, signal?: AbortSignal): Promise<ExtractionResult> => new Promise((resolve, reject) => {
        const stop = (): void => {
          clearTimeout(timer)
          aborted += 1
          reject(signal?.reason instanceof Error ? signal.reason : new Error("aborted"))
        }
        const timer = setTimeout(() => resolve({ kind: "generated", json: distillationReply(prompt) }), 200)
        if (signal?.aborted === true) stop()
        else signal?.addEventListener("abort", stop, { once: true })
      }),
    }
    await start(distiller, { MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: "99999999" })
    const entry = await writeNote("周日下午我在家里修好了阳台的水管。\n周三要去物业交钥匙。", "huge-limit")
    await processUntilIdle(engine!)
    expect(aborted).toBe(0)
    expect(await distillJob(entry)).toMatchObject({ status: "done" })
    expect(await liveFacts(entry)).toBe(2)
  })

  test("with the limit off, a run is not stopped by it", async () => {
    let release: (() => void) | undefined
    const prompts: string[] = []
    const distiller: FactExtractor = {
      configured: true,
      extractFacts: async (prompt: string): Promise<ExtractionResult> => {
        prompts.push(prompt)
        // Longer than a 1-second limit would allow; the test releases it after 1.5 seconds.
        await new Promise<void>((resolve) => { release = resolve })
        return { kind: "generated", json: distillationReply(prompt) }
      },
    }
    await start(distiller, { MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: "0" })
    const entry = await writeNote("周六上午我把旧机房的备份磁带搬去了北郊仓库。\n下周一要核对恢复手册的第三步。", "unbounded")
    const run = processUntilIdle(engine!)
    while (release === undefined) await new Promise((resolve) => setTimeout(resolve, 20))
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    release()
    await run
    expect(prompts).toHaveLength(1)
    expect(await distillJob(entry)).toMatchObject({ status: "done" })
    expect(await liveFacts(entry)).toBe(2)
  })

  test("a windowed run stopped after some windows keeps them, gives its slot back without spending an attempt, and goes on from them", async () => {
    const pad = (text: string): string => `${text} ${"word ".repeat(100).trim()}`
    const messages = Array.from({ length: 20 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: pad(`needle-${index} routine status line for the weekly review.`),
      timestamp: Date.parse("2023-06-01T10:00:00.000Z") + index * 60_000,
    }))
    let hang = true
    let calls = 0
    // The first window answers, the second hangs until the limit; after that the model is fast again.
    const model = slowModel(() => {
      calls += 1
      return hang && calls === 2
    })
    await start(model.distiller, { MIRABASE_AML_RECALL_PROFILE: "evidence-v1", MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: "1" })
    const rendered = renderConversation({ messages })
    const receipt = await createEntry(
      engine!,
      {
        input: { kind: "content", content: rendered.content },
        source: {
          source_type: AGENT_CONVERSATION_SOURCE_TYPE, tier: "memory", external_id: "aml:deadline",
          ...(rendered.occurredAt === undefined ? {} : { occurred_at: rendered.occurredAt }),
        },
        options: { dedupe: false },
        idempotency_key: "deadline-windows",
      },
      authorizeMemoryConfirmation("aml-owner"),
    )
    const entryId = receipt.entry_id
    await processUntilIdle(engine!)
    expect(model.aborted).toHaveLength(1)
    const yielded = await distillJob(entryId)
    expect(yielded).toMatchObject({ status: "queued", attempts: 0 })
    expect(yielded?.error_code ?? null).toBeNull()
    const saved = await engine!.db.query<{ count: number }>("SELECT count(*)::int AS count FROM meta WHERE key = $1", [distillWindowRepliesKey(entryId)])
    expect(saved.rows[0]?.count).toBe(1)

    hang = false
    const firstRound = model.prompts.length
    await engine!.db.query("UPDATE jobs SET run_after = now() WHERE entry_id = $1 AND status = 'queued' AND stage = 'distill'", [entryId])
    await processUntilIdle(engine!)
    expect(await distillJob(entryId)).toMatchObject({ status: "done" })
    // The window answered before the limit is not asked again; the aborted one is.
    const resent = model.prompts.slice(firstRound)
    expect(resent).not.toContain(model.prompts[0])
    expect(resent[0]).toBe(model.prompts[1])
  })
})
