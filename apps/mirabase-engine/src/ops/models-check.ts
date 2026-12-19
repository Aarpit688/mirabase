import { createContextPlannerFromEnv, plannerEndpoint } from "../adapters/context-planner.js"
import { createEmbedderFromEnv, isEmbedderConfigured, type Embedder } from "../adapters/embedding.js"
import { probeEmbedderDimension } from "../adapters/embedding-probe.js"
import { chatOnce, roleImplementation, type ChatOnceResult } from "../adapters/llm.js"
import {
  answerStageLlmEnv,
  endpointsFromEnv,
  maxTokensFieldOf,
  plannerEndpointFromEnv,
  requestOutputCap,
  sideStageLlmEnv,
  STAND_IN_MODEL,
  type LlmEndpoint,
} from "../adapters/llm-protocol.js"
import { createParserAdaptersFromEnv } from "../adapters/parsers.js"
import { createRerankerFromEnv } from "../adapters/rerank.js"
import { developerApiEnabled } from "../developer-api/config.js"
import { safeErrorText } from "../observability/redaction.js"
import { deepDistillation, deepSummary, type DeepOutcome, type ModelsCheckChat } from "./models-check-deep.js"
import { checkOcr, type OcrReader } from "./models-check-ocr.js"

/**
 * What each model slot of this engine is configured with, checked from inside the engine's own environment and
 * network: one embedding call, and one short chat call to every distinct generation endpoint. `scripts/setup-models.sh`,
 * `scripts/self-host.sh doctor` and the starter run it in the engine container (`ops/models-check-cli.ts`), because
 * `/ready` does not call model providers: a wrong key leaves it green and shows only when the first file fails to
 * index.
 *
 * The generation endpoints come from the transforms the engine itself applies, so each is called with the settings its
 * stage sends: answers through `answerStageLlmEnv` (on the developer API an inherited answer gets its own output cap),
 * distillation and summaries through `sideStageLlmEnv` (`MIRABASE_SIDE_LLM_*`), planning through `plannerEndpoint`. A
 * row per distinct endpoint says what it is used for; fallbacks get their own row. `deep` adds a summary and a
 * distillation of a fixed sample (`ops/models-check-deep.ts`), and one call of the configured text recognition on a
 * generated image with known text (`ops/models-check-ocr.ts`).
 *
 * The reranker and transcription are reported as configured or not, without a call: they need a document or a
 * recording to say anything. So is OCR without `deep`.
 */

type EnvMap = Readonly<Record<string, string | undefined>>

export type ModelsCheckArgs = {
  readonly deep: boolean
  readonly json: boolean
  readonly help: boolean
}

export function parseModelsCheckArgs(argv: readonly string[]): ModelsCheckArgs {
  let deep = false
  let json = false
  let help = false
  for (const [index, arg] of argv.entries()) {
    if (index === 0 && arg === "--") continue
    if (arg === "--deep") { deep = true; continue }
    if (arg === "--json") { json = true; continue }
    if (arg === "--help" || arg === "-h") { help = true; continue }
    throw new Error(`models-check accepts only --deep, --json, --help and -h, not ${arg}`)
  }
  return { deep, json, help }
}

export type ModelSlot =
  | "embeddings" | "llm" | "llm-fallback" | "deep-summary" | "deep-distill" | "reranker" | "ocr" | "transcription"
/**
 * `ok`, `warn` and `failed` come from a live call (`warn` works, but see the detail); `on` is configured but not
 * called; `standin` and `offline` work without a provider. Only `failed` fails the check.
 */
export type ModelStatus = "ok" | "warn" | "failed" | "on" | "standin" | "offline" | "off"
/** The stages that call a generation model, as an `llm` row names them. */
export type LlmUse = "answers" | "distillation" | "summaries" | "planning"
export type ModelRow = {
  readonly slot: ModelSlot
  readonly status: ModelStatus
  readonly detail: string
  readonly usedFor?: readonly LlmUse[]
}

export type { ModelsCheckChat } from "./models-check-deep.js"

export type ModelsCheckDeps = {
  readonly embedder?: (env: EnvMap) => Embedder
  readonly chat?: ModelsCheckChat
  /** Per call of the plain check. */
  readonly timeoutMs?: number
  /** Per `deep` call: a reasoning model writing a long reply can take minutes on a slow provider. */
  readonly deepTimeoutMs?: number
  /** Reads an image as the ingest pipeline does; `createParserAdaptersFromEnv(env).parseImage` by default. */
  readonly ocr?: (env: EnvMap) => OcrReader
}

export type ModelsCheckOptions = { readonly deep?: boolean }

export { STAND_IN_MODEL }
const DEFAULT_TIMEOUT_MS = 60_000
const DEFAULT_DEEP_TIMEOUT_MS = 300_000
// A one-line reply needs no reasoning. A model that spends this much on it reasons before every reply, and on a
// 6,000-character distillation that can take the whole output cap: worth a warning, not a failure.
const REASONING_WARN_TOKENS = 256
// Reasoning text that a provider streams but does not count in tokens; about 4 characters per token in English.
const REASONING_WARN_CHARS = 1_000
const PING_PROMPT = "Reply with the JSON object {\"ok\": true} and nothing else."

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return "an invalid URL"
  }
}

async function embeddingsRow(env: EnvMap, deps: ModelsCheckDeps): Promise<ModelRow> {
  let embedder: Embedder
  try {
    embedder = (deps.embedder ?? createEmbedderFromEnv)(env)
  } catch (error) {
    return { slot: "embeddings", status: "failed", detail: safeErrorText(error) }
  }
  if (!isEmbedderConfigured(embedder)) {
    return { slot: "embeddings", status: "off", detail: "not configured: writes are refused. Set MIRABASE_EMBEDDING (docs/configuration.md, Models)" }
  }
  if (embedder.model.startsWith("hash-v1")) {
    return { slot: "embeddings", status: "offline", detail: "MIRABASE_EMBEDDING=hash: search ranks by shared words, not by meaning" }
  }
  const started = performance.now()
  const readiness = await probeEmbedderDimension(embedder, deps.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  if (readiness.status === "ok") {
    return { slot: "embeddings", status: "ok", detail: `${readiness.model}, ${String(readiness.dim)} dimensions, ${String(Math.round(performance.now() - started))} ms` }
  }
  if (readiness.status === "dimension_mismatch") {
    return {
      slot: "embeddings", status: "failed",
      detail: `${readiness.model} returns ${String(readiness.actual)} dimensions, MIRABASE_EMBED_DIM expects ${String(readiness.expected)}`,
    }
  }
  return { slot: "embeddings", status: "failed", detail: `${embedder.model}: ${readiness.status === "unreachable" ? readiness.reason : "no answer"}` }
}

// ---- generation endpoints -------------------------------------------------------------------------------------------

/** What one stage resolves to: its endpoint chain, an implementation choice without endpoints, or a configuration error. */
type StageTarget =
  | { readonly use: LlmUse; readonly kind: "endpoints"; readonly endpoints: readonly LlmEndpoint[]; readonly jsonMode: boolean }
  | { readonly use: LlmUse; readonly kind: "choice"; readonly variable: string; readonly choice: string }
  | { readonly use: LlmUse; readonly kind: "error"; readonly reason: string }

function stage(use: LlmUse, jsonMode: boolean, resolve: () => readonly LlmEndpoint[]): StageTarget {
  try {
    return { use, kind: "endpoints", endpoints: resolve(), jsonMode }
  } catch (error) {
    return { use, kind: "error", reason: safeErrorText(error) }
  }
}

/** A stage whose `MIRABASE_LLM_<ROLE>` selects `none` or a plugin, which the engine builds instead of the endpoints. */
function chosen(use: LlmUse, role: "answer" | "distill", env: EnvMap): StageTarget | undefined {
  const choice = roleImplementation(role, env)
  return choice === "endpoint" ? undefined : { use, kind: "choice", variable: `MIRABASE_LLM_${role.toUpperCase()}`, choice }
}

/** The stages of this deployment, each resolved the way `createEngine` resolves it (`engine.ts`). */
function stageTargets(env: EnvMap): readonly StageTarget[] {
  const developer = developerApiEnabled(env)
  const targets: StageTarget[] = [
    chosen("answers", "answer", env)
      ?? stage("answers", false, () => endpointsFromEnv(answerStageLlmEnv(env, { developer }), "answer")),
    // The two JSON callers (distillation, planning) are the only ones that send the endpoint's JSON mode.
    chosen("distillation", "distill", env)
      ?? stage("distillation", true, () => endpointsFromEnv(sideStageLlmEnv(env), "distill")),
    stage("summaries", false, () => endpointsFromEnv(sideStageLlmEnv(env))),
  ]
  // Planning runs only on the developer API with `MIRABASE_CONTEXT_PLANNER` on; off, it is no stage of this deployment.
  if (developer) {
    const planning = stage("planning", true, () => {
      if (createContextPlannerFromEnv(env, {}).configured !== true) return []
      const found = plannerEndpointFromEnv(env)
      return found === undefined ? [] : [plannerEndpoint(found)]
    })
    if (planning.kind !== "endpoints" || planning.endpoints.length > 0) targets.push(planning)
  }
  return targets
}

/** One distinct endpoint, in the position it holds in its chains, with every stage that sends to it. */
type EndpointGroup = {
  readonly endpoint: LlmEndpoint
  readonly fallback: boolean
  readonly usedFor: readonly LlmUse[]
  /** Whether a stage sending to it asks for JSON mode; the ping then asks for it too. */
  readonly jsonMode: boolean
}

/**
 * Same key, same request: every field that goes into the request, in a fixed order. The key never leaves this module;
 * it holds the API key so that two keys for one model are two rows.
 */
function endpointKey(endpoint: LlmEndpoint, fallback: boolean): string {
  const fields = Object.entries(endpoint).filter(([, value]) => value !== undefined).sort(([left], [right]) => left.localeCompare(right))
  return JSON.stringify([fallback, fields])
}

function groupEndpoints(targets: readonly StageTarget[]): readonly EndpointGroup[] {
  const sends = targets.flatMap((target) => target.kind !== "endpoints" ? [] : target.endpoints.map((endpoint, index) => ({
    key: endpointKey(endpoint, index > 0), endpoint, fallback: index > 0, use: target.use, jsonMode: target.jsonMode,
  })))
  return [...new Set(sends.map((send) => send.key))].flatMap((key) => {
    const same = sends.filter((send) => send.key === key)
    const first = same[0]
    return first === undefined ? [] : [{
      endpoint: first.endpoint, fallback: first.fallback, usedFor: same.map((send) => send.use), jsonMode: same.some((send) => send.jsonMode),
    }]
  })
}

function where(endpoint: LlmEndpoint): string {
  return `${endpoint.model} at ${hostOf(endpoint.baseUrl)} (${endpoint.protocol})`
}

/** The output cap the request carries, under the field name it is sent as. */
function capOf(endpoint: LlmEndpoint): string {
  const field = endpoint.protocol === "openai" ? maxTokensFieldOf(endpoint) : endpoint.protocol === "gemini" ? "maxOutputTokens" : "max_tokens"
  return `${field} ${String(requestOutputCap(endpoint))}`
}

function reasoningOf(result: ChatOnceResult): { readonly text: string; readonly heavy: boolean } {
  if (result.reasoningTokens !== undefined && result.reasoningTokens > 0) {
    return { text: `${String(result.reasoningTokens)} reasoning tokens`, heavy: result.reasoningTokens >= REASONING_WARN_TOKENS }
  }
  const chars = result.reasoningChars ?? 0
  return chars > 0 ? { text: `${String(chars)} reasoning characters`, heavy: chars >= REASONING_WARN_CHARS } : { text: "", heavy: false }
}

const defaultChat: ModelsCheckChat = (endpoint, messages, options, signal) =>
  chatOnce(endpoint, messages, signal, undefined, "other", options)

async function pingRow(group: EndpointGroup, deps: ModelsCheckDeps): Promise<ModelRow> {
  const { endpoint } = group
  const slot = group.fallback ? "llm-fallback" : "llm"
  const usedFor = group.usedFor
  const head = `${where(endpoint)}; for ${usedFor.join(", ")}`
  const chat = deps.chat ?? defaultChat
  const messages = [{ role: "system", content: PING_PROMPT }, { role: "user", content: "ping" }]
  let result: ChatOnceResult
  try {
    result = await chat(endpoint, messages, { jsonMode: group.jsonMode }, AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS))
  } catch (error) {
    return { slot, status: "failed", usedFor, detail: `${head}; ${capOf(endpoint)}: ${safeErrorText(error)}` }
  }
  if (!result.ok) return { slot, status: "failed", usedFor, detail: `${head}; ${capOf(endpoint)}: ${result.reason}` }
  const reasoning = reasoningOf(result)
  const facts = [capOf(endpoint), `finish ${result.finishReason ?? "not reported"}`, ...(reasoning.text === "" ? [] : [reasoning.text])].join(", ")
  if (reasoning.heavy) {
    return {
      slot, status: "warn", usedFor,
      detail: `${head}; ${facts}: it reasons before answering, even for a one-line reply; long replies can come back empty, see docs/configuration.md#reasoning-models`,
    }
  }
  return { slot, status: "ok", usedFor, detail: `${head}; ${facts}` }
}

/** What a stage without a model means for the user, in the words of an `off` row. */
const WITHOUT: Record<LlmUse, string> = {
  answers: "answers return 503 answer_not_configured",
  distillation: "no memories are made",
  summaries: "no summaries are written",
  planning: "context requests are routed by fixed rules",
}

function offRows(targets: readonly StageTarget[]): readonly ModelRow[] {
  const off = targets.flatMap((target) => target.kind === "endpoints" && target.endpoints.length === 0 ? [target.use] : [])
  if (off.length === 0) return []
  if (off.length === targets.length) {
    return [{
      slot: "llm", status: "off", usedFor: off,
      detail: "no model: answers return 503 answer_not_configured and no memories or summaries are made. Choose one with ./scripts/setup-models.sh, or set LLM_BASE_URL, LLM_MODEL and LLM_API_KEY",
    }]
  }
  return [{
    slot: "llm", status: "off", usedFor: off,
    detail: `no endpoint for ${off.join(", ")}: ${off.map((use) => WITHOUT[use]).join("; ")}. Set LLM_BASE_URL, LLM_MODEL and LLM_API_KEY (docs/configuration.md, Models)`,
  }]
}

// A plugin id is checked against the plugin table at startup, not here: only a plain name is printed.
const PLAIN_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/u

function choiceRow(target: Extract<StageTarget, { readonly kind: "choice" }>): ModelRow {
  if (target.choice === "none") {
    return { slot: "llm", status: "off", usedFor: [target.use], detail: `${target.variable}=none: ${WITHOUT[target.use]}` }
  }
  const name = PLAIN_NAME.test(target.choice) ? `plugin ${target.choice}` : "a plugin"
  return { slot: "llm", status: "on", usedFor: [target.use], detail: `for ${target.use}: ${name} (${target.variable}; not called by this check)` }
}

/**
 * The stand-in is not called: it is no language model, and on the developer API it serves answers under another
 * output cap than the side stages, which would make two rows of the same sentence.
 */
function standInRow(groups: readonly EndpointGroup[]): readonly ModelRow[] {
  const usedFor = [...new Set(groups.flatMap((group) => group.usedFor))]
  return usedFor.length === 0 ? [] : [{
    slot: "llm", status: "standin", usedFor,
    detail: `the stand-in model, for ${usedFor.join(", ")}: answers quote a matching sentence and memories copy sentences; citations and versions are real, the wording is not`,
  }]
}

type PingedGroup = { readonly group: EndpointGroup; readonly row: ModelRow }

async function llmRows(env: EnvMap, deps: ModelsCheckDeps): Promise<{ readonly rows: readonly ModelRow[]; readonly pinged: readonly PingedGroup[] }> {
  const targets = stageTargets(env)
  const groups = groupEndpoints(targets)
  const live = groups.filter((group) => group.endpoint.model !== STAND_IN_MODEL)
  const pinged = await Promise.all(live.map(async (group): Promise<PingedGroup> => ({ group, row: await pingRow(group, deps) })))
  const errors = targets.flatMap((target): ModelRow[] =>
    target.kind === "error" ? [{ slot: "llm", status: "failed", usedFor: [target.use], detail: `for ${target.use}: ${target.reason}` }] : [])
  const choices = targets.flatMap((target) => target.kind === "choice" ? [choiceRow(target)] : [])
  const standIn = standInRow(groups.filter((group) => group.endpoint.model === STAND_IN_MODEL))
  return { rows: [...standIn, ...pinged.map((ping) => ping.row), ...errors, ...choices, ...offRows(targets)], pinged }
}

/**
 * The deep calls run one after the other: a free tier counts tokens per minute, and several 6,000-character requests
 * at once could be refused for that alone, which says nothing about the model. An endpoint whose ping failed is not
 * called again; the stand-in is not called at all.
 */
async function deepRows(env: EnvMap, pinged: readonly PingedGroup[], deps: ModelsCheckDeps): Promise<readonly ModelRow[]> {
  const developer = developerApiEnabled(env)
  const rows: ModelRow[] = []
  for (const { group, row: ping } of pinged) {
    if (ping.status !== "ok" && ping.status !== "warn") continue
    const call = { endpoint: group.endpoint, where: where(group.endpoint), chat: deps.chat ?? defaultChat, timeoutMs: deps.deepTimeoutMs ?? DEFAULT_DEEP_TIMEOUT_MS }
    const row = (slot: ModelSlot, use: LlmUse, outcome: DeepOutcome): ModelRow => ({ slot, usedFor: [use], ...outcome })
    if (group.usedFor.includes("summaries")) rows.push(row("deep-summary", "summaries", await deepSummary(call)))
    if (group.usedFor.includes("distillation")) rows.push(row("deep-distill", "distillation", await deepDistillation(call, developer)))
  }
  return rows
}

function rerankerRow(env: EnvMap): ModelRow {
  try {
    const model = createRerankerFromEnv(env).model
    return model === "none"
      ? { slot: "reranker", status: "off", detail: "none: results are ordered by the fused text and vector scores" }
      : { slot: "reranker", status: "on", detail: `${model} (not called by this check)` }
  } catch (error) {
    return { slot: "reranker", status: "failed", detail: safeErrorText(error) }
  }
}

/**
 * What recognition is configured as: off (with the detail), or on, with `configured` saying how ("MIRABASE_OCR_CMD is
 * set", "MIRABASE_OCR=<plugin>") and `name` naming what runs it.
 */
function recognitionChoice(env: EnvMap, choice: string, command: string, off: string):
  { readonly off: string } | { readonly configured: string; readonly name: string } {
  const mode = env[choice]?.trim().toLowerCase() ?? ""
  if (mode === "none") return { off: `${choice}=none` }
  if (mode !== "" && mode !== "command") return { configured: `${choice}=${mode}`, name: `${choice}=${mode}` }
  return (env[command]?.trim() ?? "") === "" ? { off } : { configured: `${command} is set`, name: command }
}

function transcriptionRow(env: EnvMap): ModelRow {
  const choice = recognitionChoice(env, "MIRABASE_ASR", "MIRABASE_WHISPER_CMD", "none: audio and video are stored, their speech is not transcribed")
  return "off" in choice
    ? { slot: "transcription", status: "off", detail: choice.off }
    : { slot: "transcription", status: "on", detail: `${choice.configured} (not called by this check)` }
}

const OCR_OFF = "not configured: images and scanned PDFs are stored, their text is not extracted. "
  + "./scripts/setup-models.sh sets MIRABASE_OCR_CMD when the provider reads images (docs/models.md)"

/** Without `deep`: configured or not. With it: a live call on a test image (`models-check-ocr.ts`). */
async function ocrRow(env: EnvMap, deps: ModelsCheckDeps, deep: boolean): Promise<ModelRow> {
  const choice = recognitionChoice(env, "MIRABASE_OCR", "MIRABASE_OCR_CMD", OCR_OFF)
  if ("off" in choice) return { slot: "ocr", status: "off", detail: choice.off }
  if (!deep) return { slot: "ocr", status: "on", detail: `${choice.configured} (not called; --deep reads a test image)` }
  let read: OcrReader
  try {
    if (deps.ocr !== undefined) {
      read = deps.ocr(env)
    } else {
      const parsers = createParserAdaptersFromEnv(env)
      read = (file) => parsers.parseImage(file)
    }
  } catch (error) {
    return { slot: "ocr", status: "failed", detail: safeErrorText(error) }
  }
  return { slot: "ocr", ...await checkOcr(read, choice.name) }
}

export async function checkModels(env: EnvMap, deps: ModelsCheckDeps = {}, options: ModelsCheckOptions = {}): Promise<readonly ModelRow[]> {
  const [embeddings, llm] = await Promise.all([embeddingsRow(env, deps), llmRows(env, deps)])
  const deep = options.deep === true ? await deepRows(env, llm.pinged, deps) : []
  return [
    embeddings,
    ...llm.rows,
    ...deep,
    rerankerRow(env),
    await ocrRow(env, deps, options.deep === true),
    transcriptionRow(env),
  ]
}

/** One line per row, aligned: slot, status, detail. No value of any secret is in a row. */
export function formatModelRows(rows: readonly ModelRow[]): string {
  return rows.map((row) => `${row.slot.padEnd(14)}${row.status.padEnd(9)}${row.detail}`).join("\n")
}
