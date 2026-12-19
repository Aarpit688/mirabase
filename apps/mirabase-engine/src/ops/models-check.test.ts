import { describe, expect, test } from "vitest"

import { createHashEmbedder, type Embedder } from "../adapters/embedding.js"
import type { ChatOnceResult } from "../adapters/llm.js"
import type { ChatMessage, LlmEndpoint } from "../adapters/llm-protocol.js"
import { promptEvent } from "../ingest/distill-test-support.js"
import { SINGLE_PASS_CHAR_LIMIT } from "../ingest/stage-summarize.js"
import { DEVELOPER_FACT_EXTRACTION_SYSTEM_PROMPT, DOCUMENT_DATE_ANCHORS, FACT_EXTRACTION_SYSTEM_PROMPT } from "../prompts/fact-extraction.js"
import { checkModels, formatModelRows, parseModelsCheckArgs, type ModelRow, type ModelsCheckChat } from "./models-check.js"
import { OCR_TEST_TEXT, ocrTestImage } from "./models-check-ocr.js"
import { DEEP_CHECK_SAMPLE } from "./models-check-sample.js"

const vectors = (dimensions: number): Embedder => ({
  model: "local:test-embed",
  embed: async (texts) => texts.map(() => new Array<number>(dimensions).fill(0.1)),
})

type Sent = { readonly endpoint: LlmEndpoint; readonly messages: readonly ChatMessage[]; readonly jsonMode: boolean }

/** A chat double that records every call and answers with `reply(call)`. */
function recordingChat(reply: (call: Sent) => ChatOnceResult = () => ({ ok: true, text: "{\"ok\": true}", finishReason: "stop" })): {
  readonly chat: ModelsCheckChat
  readonly sent: Sent[]
} {
  const sent: Sent[] = []
  return {
    sent,
    chat: async (endpoint, messages, options) => {
      const call = { endpoint, messages, jsonMode: options.jsonMode }
      sent.push(call)
      return reply(call)
    },
  }
}

const llmRows = (rows: readonly ModelRow[]) => rows.filter((row) => row.slot === "llm" || row.slot === "llm-fallback")
const base = { MIRABASE_RERANK: "none" }
const main = { LLM_BASE_URL: "https://llm.example/v1", LLM_MODEL: "some-model", LLM_API_KEY: "secret-value" }

describe("parseModelsCheckArgs", () => {
  test("defaults to a shallow table and accepts each option independently or together", () => {
    expect(parseModelsCheckArgs([])).toEqual({ deep: false, json: false, help: false })
    expect(parseModelsCheckArgs(["--deep"])).toEqual({ deep: true, json: false, help: false })
    expect(parseModelsCheckArgs(["--json"])).toEqual({ deep: false, json: true, help: false })
    expect(parseModelsCheckArgs(["--", "--deep", "--json"])).toEqual({ deep: true, json: true, help: false })
  })

  test.each(["--help", "-h"])("recognizes %s", (flag) => {
    expect(parseModelsCheckArgs([flag])).toEqual({ deep: false, json: false, help: true })
  })

  test("rejects unknown arguments even with help and allows -- only at the start", () => {
    expect(() => parseModelsCheckArgs(["--jsno"])).toThrow(/--deep.*--json.*--help.*-h.*--jsno/)
    expect(() => parseModelsCheckArgs(["--help", "extra"])).toThrow(/extra/)
    expect(() => parseModelsCheckArgs(["--deep", "--"])).toThrow(/accepts only/)
  })
})

describe("checkModels", () => {
  test("reports one endpoint for every stage that uses it, and the slots that are off", async () => {
    const { chat } = recordingChat()
    const rows = await checkModels({ ...base, ...main }, { embedder: () => vectors(1024), chat })

    expect(rows.map((row) => [row.slot, row.status])).toEqual([
      ["embeddings", "ok"], ["llm", "ok"], ["reranker", "off"], ["ocr", "off"], ["transcription", "off"],
    ])
    const text = formatModelRows(rows)
    expect(text).toContain("some-model at llm.example (openai); for answers, distillation, summaries; max_tokens 8192, finish stop")
    expect(text).not.toContain("also distils")
    expect(text).not.toContain("secret-value")
  })

  test("fails when the embedder returns another vector size than the configured one", async () => {
    const rows = await checkModels(base, { embedder: () => vectors(768) })

    expect(rows[0]).toMatchObject({ slot: "embeddings", status: "failed" })
    expect(rows[0]?.detail).toContain("768")
  })

  test("fails the endpoint with the provider's reason when the call is refused", async () => {
    const { chat } = recordingChat(() => ({ ok: false, reason: "llm status 401" }))
    const rows = await checkModels({ ...base, ...main }, { embedder: () => vectors(1024), chat })

    expect(llmRows(rows)).toEqual([{
      slot: "llm", status: "failed", usedFor: ["answers", "distillation", "summaries"],
      detail: "some-model at llm.example (openai); for answers, distillation, summaries; max_tokens 8192: llm status 401",
    }])
  })

  test("names the offline embedder, the stand-in model and configured recognition commands without calling them", async () => {
    const rows = await checkModels({
      LLM_BASE_URL: "http://stub-model:4414/v1", LLM_MODEL: "stub-answer", MIRABASE_RERANK: "none", MIRABASE_DEVELOPER_API: "on",
      MIRABASE_OCR_CMD: "node /app/dist/recognition/openai-cli.js ocr {input}", MIRABASE_ASR: "none",
    }, {
      embedder: () => createHashEmbedder(),
      chat: async () => { throw new Error("the stand-in model must not be called") },
    })

    // One row although the developer API gives answers their own output cap: the stand-in is one thing to the user.
    expect(rows.map((row) => row.status)).toEqual(["offline", "standin", "off", "on", "off"])
    expect(rows[1]?.usedFor).toEqual(["answers", "distillation", "summaries"])
    expect(rows[3]?.detail).toBe("MIRABASE_OCR_CMD is set (not called; --deep reads a test image)")
  })

  test("says what to set when no LLM is configured", async () => {
    const rows = await checkModels(base, { embedder: () => vectors(1024) })

    expect(llmRows(rows)).toHaveLength(1)
    expect(rows[1]?.status).toBe("off")
    expect(rows[1]?.detail).toContain("LLM_BASE_URL")
  })

  test("with only LLM_ANSWER_* set, distillation and summaries are off", async () => {
    const { chat, sent } = recordingChat()
    const rows = await checkModels({
      ...base, LLM_ANSWER_BASE_URL: "https://answers.example/v1", LLM_ANSWER_MODEL: "answer-model",
    }, { embedder: () => vectors(1024), chat })

    expect(llmRows(rows).map((row) => [row.status, row.usedFor])).toEqual([
      ["ok", ["answers"]], ["off", ["distillation", "summaries"]],
    ])
    expect(llmRows(rows)[1]?.detail).toContain("no memories are made; no summaries are written")
    expect(sent.map((call) => call.endpoint.model)).toEqual(["answer-model"])
  })

  test("LLM_DISTILL_* gets its own row and the JSON mode distillation asks for", async () => {
    const { chat, sent } = recordingChat()
    const rows = await checkModels({
      ...base, ...main,
      LLM_DISTILL_BASE_URL: "https://distill.example/v1", LLM_DISTILL_MODEL: "distill-model", LLM_DISTILL_JSON_RESPONSE_FORMAT: "json_object",
    }, { embedder: () => vectors(1024), chat })

    expect(llmRows(rows).map((row) => [row.detail.split(";")[0], row.usedFor])).toEqual([
      ["some-model at llm.example (openai)", ["answers", "summaries"]],
      ["distill-model at distill.example (openai)", ["distillation"]],
    ])
    expect(sent.map((call) => [call.endpoint.model, call.jsonMode])).toEqual([["some-model", false], ["distill-model", true]])
  })

  test("pings each fallback in its own row", async () => {
    const { chat, sent } = recordingChat((call) =>
      call.endpoint.model === "backup-model" ? { ok: false, reason: "llm status 404 code=model_not_found" } : { ok: true, text: "{}", finishReason: "stop" })
    const rows = await checkModels({
      ...base, ...main, LLM_FALLBACK_BASE_URL: "https://backup.example/v1", LLM_FALLBACK_MODEL: "backup-model",
    }, { embedder: () => vectors(1024), chat })

    expect(llmRows(rows).map((row) => [row.slot, row.status])).toEqual([["llm", "ok"], ["llm-fallback", "failed"]])
    expect(llmRows(rows)[1]?.detail).toBe("backup-model at backup.example (openai); for answers, distillation, summaries; max_tokens 8192: llm status 404 code=model_not_found")
    expect(sent).toHaveLength(2)
  })

  test("shows the cap and the field each stage sends: the developer API's answer cap, the side-stage cap", async () => {
    const { chat, sent } = recordingChat()
    const rows = await checkModels({
      ...base, MIRABASE_DEVELOPER_API: "on", MIRABASE_SIDE_LLM_MAX_TOKENS: "16384",
      LLM_BASE_URL: "https://api.openai.com/v1", LLM_MODEL: "gpt-5-mini", LLM_API_KEY: "sk-test",
    }, { embedder: () => vectors(1024), chat })

    expect(llmRows(rows).map((row) => [row.usedFor, row.detail.split("; ")[2]])).toEqual([
      [["answers"], "max_completion_tokens 2048, finish stop"],
      [["distillation", "summaries"], "max_completion_tokens 16384, finish stop"],
    ])
    expect(sent.map((call) => call.endpoint.maxTokens)).toEqual([2048, 16384])
  })

  test("warns about a model that reasons before a one-line reply, without failing", async () => {
    const { chat } = recordingChat(() => ({ ok: true, text: "{\"ok\": true}", finishReason: "stop", reasoningTokens: 900 }))
    const rows = await checkModels({ ...base, ...main }, { embedder: () => vectors(1024), chat })

    expect(llmRows(rows)[0]?.status).toBe("warn")
    expect(llmRows(rows)[0]?.detail).toContain("900 reasoning tokens")
    expect(llmRows(rows)[0]?.detail).toContain("docs/configuration.md#reasoning-models")
  })

  test("reports MIRABASE_LLM_DISTILL=none and a plugin instead of pinging endpoints the engine does not use", async () => {
    const { chat, sent } = recordingChat()
    const rows = await checkModels({ ...base, ...main, MIRABASE_LLM_DISTILL: "none", MIRABASE_LLM_ANSWER: "my-plugin" }, { embedder: () => vectors(1024), chat })

    expect(llmRows(rows).map((row) => [row.status, row.usedFor])).toEqual([
      ["ok", ["summaries"]], ["on", ["answers"]], ["off", ["distillation"]],
    ])
    expect(llmRows(rows)[1]?.detail).toBe("for answers: plugin my-plugin (MIRABASE_LLM_ANSWER; not called by this check)")
    expect(llmRows(rows)[2]?.detail).toBe("MIRABASE_LLM_DISTILL=none: no memories are made")
    expect(sent).toHaveLength(1)
  })

  test("an invalid setting fails the stages that read it", async () => {
    const rows = await checkModels({ ...base, ...main, MIRABASE_SIDE_LLM_MAX_TOKENS: "99999" }, { embedder: () => vectors(1024), chat: recordingChat().chat })

    expect(llmRows(rows).filter((row) => row.status === "failed").map((row) => row.usedFor)).toEqual([["distillation"], ["summaries"]])
    expect(llmRows(rows).find((row) => row.status === "failed")?.detail).toContain("99999")
  })

  test("checks the planner with its own cap when the developer API plans", async () => {
    const { chat, sent } = recordingChat()
    const rows = await checkModels({ ...base, ...main, MIRABASE_DEVELOPER_API: "on", MIRABASE_CONTEXT_PLANNER: "on" }, { embedder: () => vectors(1024), chat })

    expect(llmRows(rows).find((row) => row.usedFor?.includes("planning"))?.detail).toContain("max_tokens 400")
    expect(sent.find((call) => call.endpoint.maxTokens === 400)?.jsonMode).toBe(true)
  })
})

describe("checkModels deep", () => {
  const isSummary = (call: Sent) => call.messages.length === 1
  const fact = { id: "f1", kind: "decision", statement: "The plot fee stays at 45 euros", sources: [{ rawEventId: "models-check-sample", quote: "45 euros" }] }
  const deepChat = (distillReply: ChatOnceResult) => recordingChat((call) => {
    if (call.messages.some((message) => message.content === "ping")) return { ok: true, text: "{\"ok\": true}", finishReason: "stop" }
    return isSummary(call) ? { ok: true, text: "The garden opens on 22 March.", finishReason: "stop", reasoningTokens: 120 } : distillReply
  })

  test("the sample is one distillation window and one summary pass", () => {
    expect(DEEP_CHECK_SAMPLE.length).toBeGreaterThan(5_500)
    expect(DEEP_CHECK_SAMPLE.length).toBeLessThanOrEqual(6_000)
    expect(DEEP_CHECK_SAMPLE.length).toBeLessThanOrEqual(SINGLE_PASS_CHAR_LIMIT)
  })

  test("summarizes and distils the sample with the stage prompts and passes on a parsed reply", async () => {
    const { chat, sent } = deepChat({ ok: true, text: JSON.stringify({ memoryFacts: [fact] }), finishReason: "stop" })
    const rows = await checkModels({ ...base, ...main, LLM_JSON_RESPONSE_FORMAT: "json_object" }, { embedder: () => vectors(1024), chat }, { deep: true })

    const deep = rows.filter((row) => row.slot.startsWith("deep-"))
    expect(deep.map((row) => [row.slot, row.status])).toEqual([["deep-summary", "ok"], ["deep-distill", "ok"]])
    expect(deep[0]?.detail).toContain("finish stop")
    expect(deep[0]?.detail).toContain("120 reasoning tokens")
    expect(deep[1]?.detail).toContain(": 1 memory (")
    const summary = sent.find((call) => isSummary(call) && call.messages[0]?.content !== "ping")
    expect(summary?.messages[0]?.content).toContain("Summarize <text>")
    expect(summary?.jsonMode).toBe(false)
    const distill = sent.find((call) => call.messages[1]?.content.includes("Raw events (1):") === true)
    expect(distill?.jsonMode).toBe(true)
    expect(distill?.messages[0]?.content).toBe(FACT_EXTRACTION_SYSTEM_PROMPT)
    const prompt = distill?.messages[1]?.content ?? ""
    expect(promptEvent(prompt)).toMatchObject({ kind: "file", memoryConfirmed: false, text: `garden-planning.md\n${DEEP_CHECK_SAMPLE}` })
    expect(prompt).not.toContain(DOCUMENT_DATE_ANCHORS.stored)
  })

  test("the developer API checks an undated file with the document rules and the complete text window", async () => {
    const { chat, sent } = deepChat({ ok: true, text: JSON.stringify({ memoryFacts: [fact] }), finishReason: "stop" })
    const rows = await checkModels({
      ...base, ...main, MIRABASE_DEVELOPER_API: "on", MIRABASE_MEMORY_EVIDENCE: "on",
    }, { embedder: () => vectors(1024), chat }, { deep: true })

    const row = rows.find((item) => item.slot === "deep-distill")
    expect(row?.status).toBe("ok")
    expect(row?.detail).toContain("sample quote found, accuracy untested")
    const distill = sent.filter((call) => call.messages[1]?.content.includes("Raw events (1):") === true)
    expect(distill).toHaveLength(1)
    expect(distill[0]?.jsonMode).toBe(true)
    expect(distill[0]?.messages[0]?.content).toBe(DEVELOPER_FACT_EXTRACTION_SYSTEM_PROMPT)
    const prompt = distill[0]?.messages[1]?.content ?? ""
    expect(promptEvent(prompt)).toMatchObject({ kind: "text", memoryConfirmed: true, text: DEEP_CHECK_SAMPLE })
    expect(prompt).toContain(DOCUMENT_DATE_ANCHORS.stored)
    expect(prompt).toContain("English (en)")
  })

  test.each([
    ["invented quote", [{ rawEventId: "models-check-sample", quote: "A new oak tree costs 180 euros" }]],
    ["wrong event", [{ rawEventId: "another-event", quote: "45 euros" }]],
    ["blank quote", [{ rawEventId: "models-check-sample", quote: " " }]],
    ["missing sources", []],
  ] as const)("a parsed reply with no usable sample citation warns (%s)", async (_case, sources) => {
    const { chat } = deepChat({ ok: true, text: JSON.stringify({ memoryFacts: [{ ...fact, sources }] }), finishReason: "stop" })
    const rows = await checkModels({ ...base, ...main, MIRABASE_DEVELOPER_API: "on" }, { embedder: () => vectors(1024), chat }, { deep: true })
    const row = rows.find((item) => item.slot === "deep-distill")
    expect(row?.status).toBe("warn")
    expect(row?.detail).toContain("no memory cited the sample event with a verbatim quote")
    expect(row?.detail).not.toContain("oak tree")
  })

  test("fails distillation on a reply cut at the output cap, and names the class of an unparsable one", async () => {
    const cut = await checkModels({ ...base, ...main }, {
      embedder: () => vectors(1024), chat: deepChat({ ok: true, text: "{\"memoryFacts\": [{\"id\": \"f1\"", finishReason: "length" }).chat,
    }, { deep: true })
    const malformed = await checkModels({ ...base, ...main }, {
      embedder: () => vectors(1024), chat: deepChat({ ok: true, text: "Here are the memories you asked for.", finishReason: "stop" }).chat,
    }, { deep: true })

    expect(cut.find((row) => row.slot === "deep-distill")).toMatchObject({ status: "failed" })
    expect(cut.find((row) => row.slot === "deep-distill")?.detail).toContain("the reply reached the output cap")
    expect(malformed.find((row) => row.slot === "deep-distill")?.detail).toContain("extraction malformed: no_json_object")
  })

  test("fails on an empty reply and warns on a reply without memories", async () => {
    const empty = await checkModels({ ...base, ...main }, {
      embedder: () => vectors(1024),
      chat: deepChat({ ok: false, reason: "empty completion (finish_reason=stop, reasoning_chars=5120)", finishReason: "stop", reasoningChars: 5120 }).chat,
    }, { deep: true })
    const none = await checkModels({ ...base, ...main }, {
      embedder: () => vectors(1024), chat: deepChat({ ok: true, text: "{\"memoryFacts\": []}", finishReason: "stop" }).chat,
    }, { deep: true })

    expect(empty.find((row) => row.slot === "deep-distill")?.detail).toContain("empty completion (finish_reason=stop, reasoning_chars=5120)")
    expect(none.find((row) => row.slot === "deep-distill")?.status).toBe("warn")
  })

  test("does not call an endpoint again after its ping failed", async () => {
    const { chat, sent } = recordingChat(() => ({ ok: false, reason: "llm status 401" }))
    const rows = await checkModels({ ...base, ...main }, { embedder: () => vectors(1024), chat }, { deep: true })

    expect(rows.some((row) => row.slot.startsWith("deep-"))).toBe(false)
    expect(sent).toHaveLength(1)
  })
})

describe("OCR with --deep", () => {
  const ocrEnv = { ...base, MIRABASE_OCR_CMD: "node /app/dist/recognition/openai-cli.js ocr {input}" }
  const reading = (content: string | Error) => () => async () => {
    if (content instanceof Error) throw content
    return { content, format: "text" as const, meta: {} }
  }
  const ocrOf = (rows: readonly ModelRow[]) => rows.find((row) => row.slot === "ocr")

  test("the test image is a PNG drawn here, the same bytes every time", () => {
    const image = ocrTestImage()
    expect([...image.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(Buffer.from(image).toString("latin1", 12, 16)).toBe("IHDR")
    expect(ocrTestImage()).toEqual(image)
    expect(() => ocrTestImage("x")).toThrow("no glyph")
  })

  test("reads the test image once and reports what it read", async () => {
    const seen: string[] = []
    const rows = await checkModels(ocrEnv, {
      embedder: () => vectors(1024),
      ocr: () => async (file) => {
        seen.push(`${file.mime} ${file.filename}`)
        return { content: "MIRABASE\n4721\n", format: "text" as const, meta: {} }
      },
    }, { deep: true })
    expect(seen).toEqual(["image/png mirabase-ocr-check.png"])
    expect(ocrOf(rows)).toMatchObject({ status: "ok" })
    expect(ocrOf(rows)?.detail).toMatch(new RegExp(`^MIRABASE_OCR_CMD read the test image \\("${OCR_TEST_TEXT}"\\) in \\d+\\.\\d s$`, "u"))
  })

  test.each([
    ["mirabase 4 7 2 1", "ok", "read the test image"],
    ["MIRA8ASE 4721", "warn", "read only part of a test image"],
    ["", "failed", "read no text"],
    ["a cat on a windowsill", "failed", "read \"a cat on a windowsill\""],
    // The error passes through safeErrorText, as every other row's does.
    [new Error("image text recognition failed: exit code 3"), "failed", "MIRABASE_OCR_CMD: image text recognition failed"],
  ] as const)("%j is %s", async (content, status, detail) => {
    const rows = await checkModels(ocrEnv, { embedder: () => vectors(1024), ocr: reading(content) }, { deep: true })
    expect(ocrOf(rows)?.status).toBe(status)
    expect(ocrOf(rows)?.detail).toContain(detail)
  })

  test("says clearly when OCR is not configured, and calls nothing", async () => {
    const rows = await checkModels(base, {
      embedder: () => vectors(1024),
      ocr: () => async () => { throw new Error("must not be called") },
    }, { deep: true })
    expect(ocrOf(rows)?.status).toBe("off")
    expect(ocrOf(rows)?.detail).toMatch(/^not configured: .*MIRABASE_OCR_CMD/u)
    const none = await checkModels({ ...ocrEnv, MIRABASE_OCR: "none" }, { embedder: () => vectors(1024), ocr: reading(new Error("must not be called")) }, { deep: true })
    expect(ocrOf(none)).toEqual({ slot: "ocr", status: "off", detail: "MIRABASE_OCR=none" })
  })
})
