import { sourceQuoteMatches } from "@mirabase/evidence"

import type { ChatOnceResult } from "../adapters/llm.js"
import { isTruncatedFinishReason, type ChatMessage, type LlmEndpoint } from "../adapters/llm-protocol.js"
import { parseFacts } from "../consolidation/consolidation-facts.js"
import { eventText } from "../consolidation/content-attribution.js"
import { DISTILL_WINDOW_MAX_CHARS, distillWindowRuns } from "../consolidation/entry-distill-windows.js"
import { entryDistillationPrompt, type EntryDistillationInput } from "../consolidation/entry-distillation.js"
import { distillSystemPrompt, documentMemoryInput } from "../ingest/stage-distill.js"
import { singlePassPrompt } from "../ingest/stage-summarize.js"
import { safeErrorText } from "../observability/redaction.js"
import { FACT_EXTRACTION_SYSTEM_PROMPT } from "../prompts/fact-extraction.js"
import { DEEP_CHECK_SAMPLE } from "./models-check-sample.js"

/**
 * The models check's `--deep` calls (`ops/models-check.ts`): one summary and one distillation of a fixed sample
 * (`DEEP_CHECK_SAMPLE`), sent with the prompts, the JSON mode and the endpoint settings the summarize and distill
 * stages use. The plain check's one-line ping passes for a model that then fails on real input: one whose reasoning
 * uses up the output cap on a long reply, one whose context window cuts off the system prompt (Ollama's default), or
 * one that does not keep to the JSON contract. Each call fails on what fails the stage: an error, an empty reply, a
 * reply cut at the output cap (`finish_reason=length`), or, for distillation, a reply that does not parse.
 */

/** One model call of the check: the messages, whether the stage asks for JSON mode, and the deadline. */
export type ModelsCheckChat = (
  endpoint: LlmEndpoint,
  messages: readonly ChatMessage[],
  options: { readonly jsonMode: boolean },
  signal: AbortSignal,
) => Promise<ChatOnceResult>

export type DeepOutcome = { readonly status: "ok" | "warn" | "failed"; readonly detail: string }

type DeepCall = {
  readonly endpoint: LlmEndpoint
  /** How the row names the endpoint (`<model> at <host> (<protocol>)`). */
  readonly where: string
  readonly chat: ModelsCheckChat
  readonly timeoutMs: number
}

const SAMPLE_TEXT = `${DEEP_CHECK_SAMPLE.length.toLocaleString("en-US")}-character sample`

/** Finish reason, reply length, reasoning and duration of a call that returned text. */
function callFacts(result: Extract<ChatOnceResult, { readonly ok: true }>, millis: number): string {
  const reasoning = result.reasoningTokens !== undefined
    ? `, ${result.reasoningTokens.toLocaleString("en-US")} reasoning tokens`
    : (result.reasoningChars ?? 0) > 0 ? `, ${(result.reasoningChars ?? 0).toLocaleString("en-US")} reasoning characters` : ""
  return `finish ${result.finishReason ?? "not reported"}, ${result.text.length.toLocaleString("en-US")} characters${reasoning}, ${(millis / 1000).toFixed(1)} s`
}

/**
 * Sends one call and returns the text, or the outcome that fails the row. `finish_reason=length` fails even with
 * text: the stage would store a summary cut mid-sentence, or a JSON reply missing its end.
 */
async function send(
  call: DeepCall,
  what: string,
  messages: readonly ChatMessage[],
  jsonMode: boolean,
): Promise<{ readonly result: Extract<ChatOnceResult, { readonly ok: true }>; readonly millis: number } | DeepOutcome> {
  const started = performance.now()
  let result: ChatOnceResult
  try {
    result = await call.chat(call.endpoint, messages, { jsonMode }, AbortSignal.timeout(call.timeoutMs))
  } catch (error) {
    return { status: "failed", detail: `${call.where}: ${what}: ${safeErrorText(error)}` }
  }
  const millis = performance.now() - started
  if (!result.ok) return { status: "failed", detail: `${call.where}: ${what}: ${result.reason}` }
  if (isTruncatedFinishReason(result.finishReason)) {
    return {
      status: "failed",
      detail: `${call.where}: ${what}: the reply reached the output cap (${callFacts(result, millis)}): turn reasoning down or raise the cap, see docs/configuration.md#reasoning-models`,
    }
  }
  return { result, millis }
}

/** The summarize stage's single-pass prompt over the sample, as prose (`createInsightProviderFromEnv` sends no JSON mode). */
export async function deepSummary(call: DeepCall): Promise<DeepOutcome> {
  const what = `summary of a ${SAMPLE_TEXT}`
  const sent = await send(call, what, [{ role: "user", content: singlePassPrompt(DEEP_CHECK_SAMPLE) }], false)
  if (!("result" in sent)) return sent
  return { status: "ok", detail: `${call.where}: ${what}: ${callFacts(sent.result, sent.millis)}` }
}

/** The input a file's distillation builds for one window of text (`ingest/stage-distill.ts`). */
function sampleInput(developer: boolean): EntryDistillationInput {
  return {
    event: {
      id: "models-check-sample",
      capturedAt: "2026-03-06T18:00:00.000Z",
      content: { kind: "file", title: "garden-planning.md", text: DEEP_CHECK_SAMPLE },
    },
    attribution: undefined,
    memoryConfirmed: developer,
    timezone: "UTC",
    textLimit: DISTILL_WINDOW_MAX_CHARS,
    ...distillSystemPrompt(developer, false, false),
    ...(developer ? { dateWeekday: true, documentMemory: documentMemoryInput({ content: DEEP_CHECK_SAMPLE, occurred_at: null }) } : {}),
  }
}

/**
 * The distill stage's call over the sample: its system prompt (the developer API's when it is on), its user prompt,
 * JSON mode, and the same parser. A reply that parses but holds no memory is a warning, not a failure: the stage
 * accepts it, but this text has a dozen facts worth keeping.
 */
export async function deepDistillation(call: DeepCall, developer: boolean): Promise<DeepOutcome> {
  const what = `memories from a ${SAMPLE_TEXT}`
  const input = sampleInput(developer)
  // A /v2 file this long goes through the window planner, which sends the body alone as a text event.
  const window = developer ? distillWindowRuns(input, DEEP_CHECK_SAMPLE)[0] : undefined
  const messages = [
    { role: "system", content: input.systemPrompt ?? FACT_EXTRACTION_SYSTEM_PROMPT },
    { role: "user", content: window?.prompt ?? entryDistillationPrompt(input) },
  ]
  const sent = await send(call, what, messages, true)
  if (!("result" in sent)) return sent
  const facts = callFacts(sent.result, sent.millis)
  const parsed = parseFacts(sent.result.text, { keepTypedDetails: input.typedExtraction ?? input.systemPrompt !== undefined })
  if (parsed.kind === "malformed") {
    return { status: "failed", detail: `${call.where}: ${what}: extraction malformed: ${parsed.failure} (${facts})` }
  }
  if (parsed.facts.length === 0 && parsed.droppedCount > 0) {
    return { status: "failed", detail: `${call.where}: ${what}: no valid memory in the reply (${facts})` }
  }
  if (parsed.facts.length === 0) {
    return { status: "warn", detail: `${call.where}: ${what}: the reply parsed but held no memory (${facts})` }
  }
  // Check whether at least one citation points back into the text sent to the model. This cannot verify the claim.
  const text = eventText(window?.input.event ?? input.event, DISTILL_WINDOW_MAX_CHARS)
  const cited = parsed.facts.some((fact) => fact.sources?.some((source) =>
    source.rawEventId === input.event.id && sourceQuoteMatches(text, source.quote)))
  if (!cited) {
    return { status: "warn", detail: `${call.where}: ${what}: no memory cited the sample event with a verbatim quote (${facts})` }
  }
  const count = parsed.facts.length
  return { status: "ok", detail: `${call.where}: ${what}: ${String(count)} ${count === 1 ? "memory" : "memories"} (${facts}), sample quote found, accuracy untested` }
}
