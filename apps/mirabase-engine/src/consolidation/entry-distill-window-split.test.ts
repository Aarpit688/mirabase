import { describe, expect, test } from "vitest"

import type { ExtractionResult, FactExtractor } from "../adapters/llm.js"
import { renderConversation } from "../conversations/transcript.js"
import type { Engine } from "../engine.js"
import { distillTruncatedMessage } from "../ingest/stage-distill.js"
import { errorCodeOf } from "../processing-contracts/error-code.js"
import {
  DISTILL_WINDOW_MIN_SPLIT_CHARS,
  DISTILL_WINDOW_TIMEZONE,
  distillEntryWindows,
  distillWindowRuns,
  distillWindowSplitPoint,
  splitDistillWindowRun,
  type DistillWindowRun,
} from "./entry-distill-windows.js"
import type { EntryDistillationInput } from "./entry-distillation.js"

// A window whose reply stops at the output cap is split in two and each half distilled in its place, down to
// `DISTILL_WINDOW_MIN_SPLIT_CHARS`; the pieces keep their place in the content.

const START = Date.parse("2023-06-01T10:00:00.000Z")
const MINUTE_MS = 60_000
const ENTRY = "ent_split"

const input = (capturedAt = new Date(START).toISOString()): EntryDistillationInput => ({
  event: { id: ENTRY, capturedAt, content: { kind: "text", text: "" } },
  attribution: undefined,
  memoryConfirmed: true,
  timezone: DISTILL_WINDOW_TIMEZONE,
})

/** Paragraphs of about `length` characters, each with one numbered needle sentence the stub model turns into a fact. */
function paragraphs(count: number, length = 500): string {
  return Array.from({ length: count }, (_, index) => `Needle-${String(index)} is here. ${"filler words ".repeat(length / 13)}`.slice(0, length).trim())
    .join("\n\n")
}

function conversation(lengths: readonly number[]): string {
  return renderConversation({
    messages: lengths.map((length, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: `Needle-${String(index)} is here. ${"word ".repeat(Math.ceil(length / 5))}`.slice(0, length),
      timestamp: START + index * MINUTE_MS,
    })),
  }).content
}

/** The meta table the saved window replies live in, in memory; every entry is alive. */
function memoryEngine(): { readonly engine: Engine; readonly meta: Map<string, string> } {
  const meta = new Map<string, string>()
  const query = async (sql: string, params: readonly unknown[] = []): Promise<{ rows: readonly Record<string, unknown>[] }> => {
    const key = String(params[0])
    if (sql.startsWith("SELECT value FROM meta")) {
      const value = meta.get(key)
      return { rows: value === undefined ? [] : [{ value }] }
    }
    if (sql.startsWith("SELECT 1 FROM entries")) return { rows: [{ alive: 1 }] }
    if (sql.startsWith("INSERT INTO meta")) {
      meta.set(key, String(params[1]))
      return { rows: [] }
    }
    throw new Error(`unexpected statement: ${sql}`)
  }
  const db = { query, transaction: async <T>(work: (tx: { query: typeof query }) => Promise<T>): Promise<T> => work({ query }) }
  return { engine: { tenant: "tenant_split", env: {}, db } as unknown as Engine, meta }
}

/** The event text a distillation prompt carries. */
function promptText(prompt: string): string {
  const line = prompt.split("\n").find((candidate) => candidate.startsWith("{\"id\":"))
  const decoded: unknown = JSON.parse(line ?? "{}")
  const text = typeof decoded === "object" && decoded !== null && "text" in decoded ? decoded.text : undefined
  return typeof text === "string" ? text : ""
}

const TRUNCATED_REPLY = '{"memoryFacts":[{"id":"f1","kind":"profile","statement":"cut"},{"id":"f2","kind":"pro'

/**
 * A stand-in model: a reply with one fact per needle sentence, or a reply cut off at the output cap when the text is
 * longer than `truncateAbove`. Records the length of every text it was sent.
 */
function stubModel(truncateAbove: number, reply?: (text: string) => ExtractionResult): FactExtractor & { readonly sent: number[] } {
  const sent: number[] = []
  return {
    sent,
    extractFacts: async (prompt) => {
      const text = promptText(prompt)
      sent.push(text.length)
      if (reply !== undefined) return reply(text)
      if (text.length > truncateAbove) return { kind: "generated", json: TRUNCATED_REPLY, finishReason: "length" }
      const needles = [...text.matchAll(/Needle-(\d+) is here\./gu)]
      return {
        kind: "generated",
        finishReason: "stop",
        json: JSON.stringify({
          memoryFacts: needles.map((match, index) => ({
            id: `f${String(index)}`, kind: "profile", statement: `Needle number ${match[1] ?? ""} is here.`,
            sources: [{ rawEventId: ENTRY, quote: match[0] }],
          })),
          episodeRelations: [],
        }),
      }
    },
  }
}

describe("distillWindowSplitPoint", () => {
  test("a text shorter than two minimum pieces is not split", () => {
    expect(distillWindowSplitPoint("a ".repeat(DISTILL_WINDOW_MIN_SPLIT_CHARS - 1))).toBeUndefined()
    expect(distillWindowSplitPoint("a".repeat(DISTILL_WINDOW_MIN_SPLIT_CHARS * 2))).toBe(DISTILL_WINDOW_MIN_SPLIT_CHARS)
  })

  test("a message header near the middle wins over a closer paragraph break", () => {
    const content = conversation([1_400, 1_400, 1_400, 1_400])
    const cut = distillWindowSplitPoint(content)
    expect(cut).toBeDefined()
    expect(content.slice(cut)).toMatch(/^\[2023-06-01 \(Thu\) 10:02\] user: Needle-2/u)
  })

  test("without headers it cuts after the blank line nearest the middle, then a sentence, then whitespace", () => {
    const text = paragraphs(8)
    const cut = distillWindowSplitPoint(text) ?? 0
    expect(text.slice(cut - 2, cut)).toBe("\n\n")
    expect(Math.abs(cut - text.length / 2)).toBeLessThan(500)
    const sentences = "One sentence ends here. ".repeat(200).trim()
    const sentenceCut = distillWindowSplitPoint(sentences) ?? 0
    expect(sentences.slice(sentenceCut - 1, sentenceCut)).toBe(".")
    const words = "word ".repeat(600)
    expect(words.charAt((distillWindowSplitPoint(words) ?? 1) - 1)).toBe(" ")
  })

  test("text without any boundary is cut at the middle, never inside a surrogate pair", () => {
    const text = `x${"🌊".repeat(1_500)}`
    const cut = distillWindowSplitPoint(text) ?? 0
    const code = text.charCodeAt(cut - 1)
    expect(code >= 0xd800 && code <= 0xdbff).toBe(false)
    expect(Math.abs(cut - text.length / 2)).toBeLessThanOrEqual(2)
  })
})

describe("splitDistillWindowRun", () => {
  test("halves are verbatim substrings whose spans point into the content; the second is timed by its own message", () => {
    const merged = `${"Preamble line. ".repeat(10)}\n\n${conversation([1_400, 1_400, 1_400, 1_400])}`
    const [run] = distillWindowRuns(input(), merged)
    const halves = splitDistillWindowRun(run as DistillWindowRun)
    expect(halves).toBeDefined()
    const [left, right] = halves ?? []
    for (const half of [left, right]) {
      const text = half?.input.event.content["text"]
      expect(typeof text).toBe("string")
      expect(merged.slice(half?.span?.start, half?.span?.end)).toBe(text)
      expect(half?.prompt).toContain(JSON.stringify(text).slice(1, 40))
    }
    expect(left?.input.windowPart).toBe("0")
    expect(right?.input.windowPart).toBe("1")
    expect(left?.input.event.capturedAt).toBe(run?.input.event.capturedAt)
    expect(right?.input.event.capturedAt).toBe(new Date(START + 2 * MINUTE_MS).toISOString())
    expect(left?.fingerprint).not.toBe(run?.fingerprint)
    // Halves of a half are numbered under it.
    const grand = splitDistillWindowRun(right as DistillWindowRun)
    expect(grand === undefined || grand[0].input.windowPart === "1.0").toBe(true)
  })
})

describe("distillEntryWindows splits a window whose reply stops at the output cap", () => {
  test("truncated once, then each half succeeds: every fact is kept, in text order, anchored in the content", async () => {
    const content = paragraphs(11)
    expect(content.length).toBeLessThanOrEqual(6_000)
    const runs = distillWindowRuns(input(), content)
    expect(runs).toHaveLength(1)
    const { engine, meta } = memoryEngine()
    const model = stubModel(4_000)

    const attempt = await distillEntryWindows(engine, model, ENTRY, runs, undefined, undefined, undefined, content)

    expect(attempt.kind).toBe("extracted")
    if (attempt.kind !== "extracted") return
    expect(model.sent).toHaveLength(3)
    expect(model.sent[0]).toBe(content.length)
    expect((model.sent[1] ?? 0) + (model.sent[2] ?? 0)).toBeLessThan(content.length)
    expect(attempt.usage?.modelCalls).toBe(3)
    expect(attempt.batch.facts.map((fact) => fact.statement)).toEqual(
      Array.from({ length: 11 }, (_, index) => `Needle number ${String(index)} is here.`),
    )
    const ids = attempt.batch.facts.map((fact) => fact.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((id) => /^distill:ent_split:w0\.[01]:f\d+$/u.test(id))).toBe(true)
    // ASCII content: code points equal UTF-16 offsets. Each quote is anchored in the half it came from.
    expect(attempt.anchors).toHaveLength(11)
    for (const anchor of attempt.anchors ?? []) {
      const piece = content.slice(anchor.start, anchor.end)
      expect(piece).toContain(anchor.quote)
      expect(piece.length).toBeLessThan(content.length)
    }
    // The split and both halves are saved.
    const saved: unknown = JSON.parse([...meta.values()][0] ?? "{}")
    expect(Object.values(saved as Record<string, string>)).toContain("split")
    expect(Object.keys(saved as Record<string, string>)).toHaveLength(3)
  })

  test("a window that was not cut off keeps its fact ids and is sent once", async () => {
    const content = paragraphs(4)
    const { engine } = memoryEngine()
    const model = stubModel(10_000)
    const attempt = await distillEntryWindows(engine, model, ENTRY, distillWindowRuns(input(), content))
    expect(model.sent).toHaveLength(1)
    expect(attempt.kind === "extracted" ? attempt.batch.facts.map((fact) => fact.id) : []).toEqual([
      "distill:ent_split:w0:f0", "distill:ent_split:w0:f1", "distill:ent_split:w0:f2", "distill:ent_split:w0:f3",
    ])
  })

  test("recursion stops at the floor: a piece too small to split that is still cut off fails the entry as truncated", async () => {
    const content = paragraphs(11)
    const { engine } = memoryEngine()
    const model = stubModel(0)
    const attempt = await distillEntryWindows(engine, model, ENTRY, distillWindowRuns(input(), content))
    expect(attempt).toMatchObject({ kind: "failed", truncated: true, usage: { modelCalls: 3 } })
    // 6,000 -> about 3,000 -> about 1,500; a piece under twice the floor is not split again.
    expect(model.sent).toHaveLength(3)
    expect(model.sent.every((length) => length >= DISTILL_WINDOW_MIN_SPLIT_CHARS)).toBe(true)
    expect(model.sent[2]).toBeLessThan(DISTILL_WINDOW_MIN_SPLIT_CHARS * 2)
    expect(attempt.kind === "failed" ? attempt.reason : "").toMatch(
      /^extraction malformed: json_syntax_possibly_truncated \(finish_reason=length\) for \d+ characters of text, too few to split again$/u,
    )
  })

  test.each([
    ["a complete reply of another shape", { kind: "generated", json: '{"facts":[]}', finishReason: "stop" } as const, "extraction malformed: no_memoryFacts_array (finish_reason=stop)"],
    ["broken JSON that ended normally", { kind: "generated", json: '{"memoryFacts":[1,]}', finishReason: "stop" } as const, "extraction malformed: json_syntax_possibly_truncated (finish_reason=stop)"],
    ["a provider error", { kind: "failed", reason: "llm status 500" } as const, "llm status 500"],
  ])("%s fails the window without splitting", async (_case, result, reason) => {
    const { engine } = memoryEngine()
    const model = stubModel(0, () => result)
    const attempt = await distillEntryWindows(engine, model, ENTRY, distillWindowRuns(input(), paragraphs(11)))
    expect(model.sent).toHaveLength(1)
    expect(attempt).toMatchObject({ kind: "failed", reason })
    expect(attempt.kind === "failed" ? attempt.truncated : undefined).toBeUndefined()
  })

  test("a reply cut off without a finish reason is split on its JSON syntax error", async () => {
    const { engine } = memoryEngine()
    const model = stubModel(0, (text) => text.length > 4_000
      ? { kind: "generated", json: TRUNCATED_REPLY }
      : { kind: "generated", json: JSON.stringify({ memoryFacts: [] }) })
    const attempt = await distillEntryWindows(engine, model, ENTRY, distillWindowRuns(input(), paragraphs(11)))
    expect(attempt.kind).toBe("extracted")
    expect(model.sent).toHaveLength(3)
  })

  test("halves count toward maxCalls; the next run goes on from the split without sending the window again", async () => {
    const content = paragraphs(11)
    const runs = distillWindowRuns(input(), content)
    const { engine } = memoryEngine()
    const first = stubModel(4_000)
    expect(await distillEntryWindows(engine, first, ENTRY, runs, undefined, 2)).toMatchObject({ kind: "partial", usage: { modelCalls: 2 } })
    expect(first.sent).toHaveLength(2)
    const second = stubModel(4_000)
    const attempt = await distillEntryWindows(engine, second, ENTRY, runs, undefined, 2)
    expect(second.sent).toHaveLength(1)
    expect((first.sent[1] ?? 0) + (second.sent[0] ?? 0)).toBeLessThan(content.length)
    expect(attempt).toMatchObject({ kind: "extracted", usage: { modelCalls: 1 } })
    expect(attempt.kind === "extracted" ? attempt.batch.facts : []).toHaveLength(11)
    // A third run finds every reply saved and sends nothing.
    const third = stubModel(4_000)
    const again = await distillEntryWindows(engine, third, ENTRY, runs)
    expect(third.sent).toHaveLength(0)
    expect(again.kind === "extracted" && again.usage === undefined).toBe(true)
  })

  test("a run that sends one piece again keeps the saved replies of pieces it has not reached yet", async () => {
    const content = conversation(Array.from({ length: 10 }, () => 1_400))
    const runs = distillWindowRuns(input(), content)
    const { engine, meta } = memoryEngine()
    expect((await distillEntryWindows(engine, stubModel(4_000), ENTRY, runs)).kind).toBe("extracted")
    const [metaKey, raw] = [...meta.entries()][0] ?? ["", "{}"]
    const saved = JSON.parse(raw) as Record<string, string>
    const keys = Object.keys(saved)
    // Saved in the order sent: the first window's split marker, then its first half.
    expect(saved[keys[0] ?? ""]).toBe("split")
    const { [keys[1] ?? ""]: _dropped, ...rest } = saved
    meta.set(metaKey, JSON.stringify(rest))
    const again = stubModel(4_000)
    expect((await distillEntryWindows(engine, again, ENTRY, runs)).kind).toBe("extracted")
    expect(again.sent).toHaveLength(1)
    expect(Object.keys(JSON.parse(meta.get(metaKey) ?? "{}") as Record<string, string>).sort()).toEqual([...keys].sort())
  })

  test("a split window among others: window order and the dedup of overlapping messages are those of unsplit windows", async () => {
    // Messages of 1,400 characters: windows of four messages overlapping by one.
    const content = conversation(Array.from({ length: 10 }, () => 1_400))
    const runs = distillWindowRuns(input(), content)
    expect(runs.length).toBeGreaterThan(2)
    const reference = await distillEntryWindows(memoryEngine().engine, stubModel(100_000), ENTRY, runs)
    const split = await distillEntryWindows(memoryEngine().engine, stubModel(4_000), ENTRY, runs)
    expect(reference.kind).toBe("extracted")
    expect(split.kind).toBe("extracted")
    const statements = (attempt: typeof split): readonly string[] =>
      attempt.kind === "extracted" ? attempt.batch.facts.map((fact) => fact.statement) : []
    expect(statements(split)).toEqual(statements(reference))
    expect(statements(split)).toEqual(Array.from({ length: 10 }, (_, index) => `Needle number ${String(index)} is here.`))
  })
})

test("a truncation that cannot be split further gives the job the code distill_truncated", () => {
  const message = distillTruncatedMessage("extraction malformed: json_syntax_possibly_truncated (finish_reason=length)")
  expect(errorCodeOf({ message }, "job_failed")).toBe("distill_truncated")
  expect(message).not.toMatch(/Needle|memoryFacts/u)
})
