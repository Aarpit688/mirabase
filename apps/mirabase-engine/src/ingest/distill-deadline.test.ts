import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { Queryable } from "@mirabase/database"
import { afterEach, describe, expect, test, vi } from "vitest"

import { createHashEmbedder } from "../adapters/embedding.js"
import type { ExtractionResult, FactExtractor } from "../adapters/llm.js"
import { createNoopAnswerProvider } from "../adapters/llm.js"
import { createNoopReranker } from "../adapters/rerank.js"
import { KNOWLEDGE_APPEND_AUTHORIZATION } from "../authority/tier-policy.js"
import { distillWindowRepliesKey } from "../consolidation/entry-distillation.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture } from "../developer-api/api-key-test-support.js"
import { TREE_ENV, TREE_SPACE } from "../developer-api/tree-test-support.js"
import { createEntry } from "../entries/entries.js"
import type { Engine } from "../engine.js"
import { createEngine } from "../engine.js"
import { processOneJob, processUntilIdle } from "../ingest.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { distillationReply, promptEvent, scriptedClassifier, textParsers } from "./distill-test-support.js"
import { DEFAULT_DISTILL_JOB_TIMEOUT_SECONDS, distillJobTimeoutSeconds, MAX_DISTILL_JOB_TIMEOUT_SECONDS } from "./stage-distill.js"

// The time limit of one distillation run (`MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS`). Field retest of 0.11.4: with a model
// writing a token every few seconds, one distillation ran for 1.5 hours with its heartbeat going while eight others
// waited, and a file written meanwhile never got its memories. The stand-in model here is slow in the same way: it
// answers only when its call is aborted, as the real client does when the job's signal fires.

let root: string | undefined
let engine: Engine | undefined
/** The `/v2` app of the windowed cases (`startDeveloper`); it owns `engine` and closes it. */
let developer: { readonly fixture: ApiKeyFixture; readonly env: Readonly<Record<string, string>> } | undefined

afterEach(async () => {
  vi.restoreAllMocks()
  if (developer !== undefined) await developer.fixture.close()
  else await engine?.db.close()
  if (root !== undefined) rmSync(root, { recursive: true, force: true })
  developer = undefined
  engine = undefined
  root = undefined
})

/** Statements across tenants: the `/v2` cases write under the fixture's tenant. */
function db(): Queryable {
  return developer?.fixture.admin ?? engine!.db
}

/**
 * A model that hangs on prompts `slow` picks (until the call is aborted, then fails with the abort's reason, as
 * `streamChatOnce` does) and answers the others at once. A call sent on an already-aborted signal is refused without
 * being sent, as `fetch` does. `onSend` runs once a call is under way (the hanging one already listens for the abort).
 */
function slowModel(slow: (prompt: string) => boolean, onSend: (call: number) => void = () => undefined) {
  const prompts: string[] = []
  const aborted: string[] = []
  // Sends and aborts in the order they happened.
  const events: string[] = []
  const distiller: FactExtractor = {
    configured: true,
    extractFacts: (prompt: string, signal?: AbortSignal): Promise<ExtractionResult> => {
      if (signal?.aborted === true) {
        events.push(`refused:${prompt}`)
        return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"))
      }
      prompts.push(prompt)
      events.push(`sent:${prompt}`)
      const call = prompts.length
      if (!slow(prompt)) {
        onSend(call)
        return Promise.resolve({ kind: "generated", json: distillationReply(prompt) })
      }
      return new Promise<ExtractionResult>((resolve, reject) => {
        // A backstop so a broken limit fails the test instead of hanging it.
        const backstop = setTimeout(() => resolve({ kind: "failed", reason: "stand-in backstop: never aborted" }), 20_000)
        signal?.addEventListener("abort", () => {
          clearTimeout(backstop)
          aborted.push(prompt)
          events.push(`aborted:${prompt}`)
          reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"))
        }, { once: true })
        onSend(call)
      })
    },
  }
  return { distiller, prompts, aborted, events }
}

/**
 * Holds a run's time limit instead of letting the clock pass it: the deadline timer (`seconds * 1000` ms, a length no
 * other timer in these tests has) is captured, and `expire()` fires it at the moment the test picks. With a small real
 * limit the outcome depended on the runner's speed: on a slow CI runner the run reached the limit before the window
 * that was meant to be in flight was sent, and the test then checked a different run.
 * The real timer is still armed (for `dispose` to clear), at a length the test never reaches.
 */
function heldDeadline(seconds: number): { readonly expire: () => void } {
  const realSetTimeout = globalThis.setTimeout
  const held: (() => void)[] = []
  const capture = (handler: (...args: unknown[]) => void, ms?: number, ...args: unknown[]): NodeJS.Timeout => {
    if (ms === seconds * 1000) {
      held.push(() => handler(...args))
      return realSetTimeout(() => undefined, ms)
    }
    return realSetTimeout(handler, ms, ...args)
  }
  vi.spyOn(globalThis, "setTimeout").mockImplementation(capture as typeof setTimeout)
  return {
    expire: () => {
      for (const fire of held.splice(0)) fire()
    },
  }
}

/**
 * Twenty messages of about 11,000 characters in all: a `/v2` conversation batch with evidence extraction on
 * (`MIRABASE_MEMORY_EVIDENCE`) distills them in several windows. That is the windowed path of every build: the hosted
 * build's evaluation profile (`MIRABASE_AML_RECALL_PROFILE`) also windows, but the open build has no evaluation tuning
 * (`tuning/eval-tuning.ts` answers every decision with the default), and there the same text went out as one prompt.
 */
function windowedMessages(): readonly { readonly role: string; readonly content: string }[] {
  const pad = (text: string): string => `${text} ${"word ".repeat(100).trim()}`
  return Array.from({ length: 20 }, (_, index) => ({
    role: index % 2 === 0 ? "user" : "assistant",
    content: pad(`needle-${index} routine status line for the weekly review.`),
  }))
}

/** Starts the `/v2` app with evidence extraction on; `env` adds to the variables `start` sets. */
async function startDeveloper(distiller: FactExtractor, env: Readonly<Record<string, string>>): Promise<void> {
  const engineEnv = {
    ...TREE_ENV,
    MIRABASE_MEMORY_EVIDENCE: "on",
    MIRABASE_AUTO_SUMMARIZE: "off",
    MIRABASE_AUTO_CLASSIFY_DELAY_SECONDS: "0",
    MIRABASE_AUTO_DISTILL_DELAY_SECONDS: "0",
    MIRABASE_DISTILL_CONCURRENCY: "1",
    ...env,
  }
  const fixture = await createApiKeyFixture({
    engineEnv, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex(),
    parsers: textParsers(), classifier: scriptedClassifier(), engineOverrides: { distiller },
  })
  developer = { fixture, env: engineEnv }
  engine = fixture.engine
}

/** Writes the conversation through `POST /v2/spaces/{s}/ingest` with a key holding `memory:confirm`; does not run jobs. */
async function writeConversation(
  sessionId: string,
  messages: readonly { readonly role: string; readonly content: string }[] = windowedMessages(),
): Promise<string> {
  const { fixture: opened, env } = developer!
  await opened.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  const key = await opened.seedKey({ principalId: "principal-alice" })
  const response = await opened.appWithEnv(env).request(`/v2/spaces/${TREE_SPACE}/ingest`, {
    method: "POST",
    headers: keyHeaders(key.token),
    body: JSON.stringify({ kind: "conversation", session_id: sessionId, messages }),
  })
  expect(response.status, await response.clone().text()).toBe(202)
  return (await response.json() as { entry_id: string }).entry_id
}

async function savedWindowReplies(entryId: string): Promise<number | undefined> {
  return (await db().query<{ count: number }>(
    "SELECT count(*)::int AS count FROM meta WHERE key = $1", [distillWindowRepliesKey(entryId)],
  )).rows[0]?.count
}

/** Runs the yielded job again at once with a fast model; it ends done and resends only the windows not saved. */
async function resumeFrom(entryId: string, model: { readonly prompts: readonly string[] }, firstRound: number): Promise<readonly string[]> {
  await db().query("UPDATE jobs SET run_after = now() WHERE entry_id = $1 AND status = 'queued' AND stage = 'distill'", [entryId])
  await processUntilIdle(engine!)
  expect(await distillJob(entryId)).toMatchObject({ status: "done" })
  // No partial reply can survive settlement. A retry must also send each remaining window only once.
  expect(await savedWindowReplies(entryId)).toBe(0)
  const resumed = model.prompts.slice(firstRound)
  expect(new Set(resumed).size).toBe(resumed.length)
  return resumed
}

/** A limit no run here reaches by the clock: `heldDeadline` fires it. */
const HELD_LIMIT_SECONDS = 777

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
  return (await db().query<DistillJob>(
    `SELECT status, attempts, error, error_code FROM jobs WHERE entry_id = $1 AND stage = 'distill'
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [entryId],
  )).rows[0]
}

async function liveFacts(entryId: string): Promise<number> {
  return (await db().query<{ count: number }>(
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
    const deadline = heldDeadline(HELD_LIMIT_SECONDS)
    let hang = true
    // The first window answers; the second hangs and the limit passes while it is in flight; after that the model is fast.
    const model = slowModel((prompt) => hang && prompt !== model.prompts[0], (call) => {
      if (hang && call === 2) deadline.expire()
    })
    await startDeveloper(model.distiller, { MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: String(HELD_LIMIT_SECONDS) })
    const entryId = await writeConversation("deadline-windows")
    await processUntilIdle(engine!)
    expect(model.prompts).toHaveLength(2)
    expect(model.aborted).toEqual([model.prompts[1]])
    const yielded = await distillJob(entryId)
    expect(yielded).toMatchObject({ status: "queued", attempts: 0 })
    expect(yielded?.error_code ?? null).toBeNull()
    expect(await savedWindowReplies(entryId)).toBe(1)

    hang = false
    const resent = await resumeFrom(entryId, model, model.prompts.length)
    // The window answered before the limit is not asked again; the aborted one is.
    expect(resent).not.toContain(model.prompts[0])
    expect(resent[0]).toBe(model.prompts[1])
  })

  test("a limit that passes between two windows sends no further window, keeps the answered one and goes on from it", async () => {
    // The CI case of 2026-12-13: the first window's reply came back after the limit had passed.
    const deadline = heldDeadline(HELD_LIMIT_SECONDS)
    let late = true
    const model = slowModel(() => false, (call) => {
      if (late && call === 1) deadline.expire()
    })
    await startDeveloper(model.distiller, { MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: String(HELD_LIMIT_SECONDS) })
    const entryId = await writeConversation("deadline-between-windows")
    await processUntilIdle(engine!)
    // Only the window in flight at the limit went out: the next one was not sent on the stopped run.
    expect(model.events.filter((event) => !event.startsWith("sent:"))).toEqual([])
    expect(model.prompts).toHaveLength(1)
    const yielded = await distillJob(entryId)
    expect(yielded).toMatchObject({ status: "queued", attempts: 0 })
    expect(yielded?.error_code ?? null).toBeNull()
    expect(await savedWindowReplies(entryId)).toBe(1)

    late = false
    const resent = await resumeFrom(entryId, model, model.prompts.length)
    expect(resent).not.toContain(model.prompts[0])
    expect(resent.length).toBeGreaterThan(0)
  })

    test("a windowed run stopped by the limit goes behind the files waiting in its Space instead of being claimed again first", async () => {
    const deadline = heldDeadline(HELD_LIMIT_SECONDS)
    let hang = true
    const model = slowModel((prompt) => hang && prompt.includes("needle-") && prompt !== model.prompts[0], (call) => {
      if (hang && call === 2) deadline.expire()
    })
    await startDeveloper(model.distiller, { MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: String(HELD_LIMIT_SECONDS) })
    const longEntry = await writeConversation("deadline-long")
    const smallEntry = await writeConversation("deadline-small", [
      { role: "user", content: "small-file-marker: the plant order arrives on Tuesday." },
      { role: "assistant", content: "Noted, the plant order arrives on Tuesday." },
    ])
    // Everything before the distillations first; the small file's distillation is held back while the long one runs.
    const beforeDistill = "SELECT count(*)::int AS count FROM jobs WHERE status = 'queued' AND stage <> 'distill' AND run_after <= now()"
    while ((await db().query<{ count: number }>(beforeDistill)).rows[0]!.count > 0) await processOneJob(engine!)
    await db().query("UPDATE jobs SET run_after = now() + interval '1 hour' WHERE entry_id = $1 AND stage = 'distill'", [smallEntry])
    await processUntilIdle(engine!)
    expect(await distillJob(longEntry)).toMatchObject({ status: "queued", attempts: 0 })
    const firstRound = model.prompts.length

    // The yielded job and the waiting file are both due: the file that waited goes first. The yielded job used to keep
    // its old place in the claim order, so the same job was claimed again at once.
    hang = false
    await db().query("UPDATE jobs SET run_after = now() WHERE stage = 'distill' AND status = 'queued'")
    await processUntilIdle(engine!)
    expect(promptEvent(model.prompts[firstRound]!).text).toContain("small-file-marker")
    expect(await distillJob(smallEntry)).toMatchObject({ status: "done" })
    expect(await distillJob(longEntry)).toMatchObject({ status: "done" })
  })
})

// The reply of a small local model that is cut off or not JSON at all (field retest of 0.11.4, 2026-12-16): the job
// fails with the reason on the entry after a bounded number of tries, and the files behind it are not held up.
describe("a model reply that is not valid JSON", () => {
  test("is retried a bounded number of times, names the cause on the job, and does not hold up the next file", async () => {
    const BAD = "周六上午我把旧机房的备份磁带搬去了北郊仓库。\n下周一要核对恢复手册的第三步。"
    const GOOD = "周日下午我在家里修好了阳台的水管。\n周三要去物业交钥匙。"
    const prompts: string[] = []
    const distiller: FactExtractor = {
      configured: true,
      extractFacts: (prompt: string): Promise<ExtractionResult> => {
        prompts.push(prompt)
        const json = promptEvent(prompt).text.includes("备份磁带") ? '{"memoryFacts":[{"id":"f1","kind":"fact","statement":"周六' : distillationReply(prompt)
        return Promise.resolve({ kind: "generated", json, finishReason: json.startsWith('{"memoryFacts":[{"id":"f1"') ? "length" : "stop" })
      },
    }
    await start(distiller, { MIRABASE_DISTILL_JOB_TIMEOUT_SECONDS: "0" })
    const bad = await writeNote(BAD, "bad-json")
    const good = await writeNote(GOOD, "good-json")
    await processUntilIdle(engine!)
    // The file behind it got its memories in the same pass; the bad one waits for its retry with the cause.
    expect(await distillJob(good)).toMatchObject({ status: "done" })
    expect(await liveFacts(good)).toBe(2)
    expect(await distillJob(bad)).toMatchObject({ status: "queued", attempts: 1 })
    // The reply stopped at the output cap and the text is too short to split, so the job carries `distill_truncated`.
    expect((await distillJob(bad))?.error).toMatch(/^distill_truncated: the model's reply stopped at its output cap \(extraction malformed: no_json_object \(finish_reason=length\)\)/u)

    for (let round = 0; round < 5; round += 1) {
      await db().query("UPDATE jobs SET run_after = now() WHERE entry_id = $1 AND stage = 'distill' AND status = 'queued'", [bad])
      await processUntilIdle(engine!)
    }
    // Three tries in all (`MAX_JOB_ATTEMPTS`), then the job stays failed with the cause; no memories were written.
    expect(prompts.filter((prompt) => promptEvent(prompt).text.includes("备份磁带"))).toHaveLength(3)
    expect(await distillJob(bad)).toMatchObject({ status: "failed", attempts: 3 })
    expect((await distillJob(bad))?.error).toMatch(/^distill_truncated: .*extraction malformed/u)
    expect(await liveFacts(bad)).toBe(0)
  })
})

