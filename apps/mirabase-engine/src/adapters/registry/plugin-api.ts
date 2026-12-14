/**
 * The interface for plugins, in one module: what a plugin exports, what `register` receives, the eight model port
 * interfaces an implementation must satisfy, the file parser and processing hook contracts, and the conformance kit
 * that checks each. Plugin authors who write
 * TypeScript can type their module against these declarations; `docs/providers.md` describes the contract and
 * `adapters/fixtures/example-embedding-plugin.mjs`, `example-ics-parser-plugin.mjs` and
 * `example-pii-redaction-plugin.mjs` are complete plugins that the tests load the way a deployment does.
 *
 * This file only re-exports. It is not yet a published package: the names here follow the engine's version, and a
 * separately versioned plugin package is on the roadmap.
 */

export type { MirabaseProviderPlugin, PortRegistration, ProviderRegistrationApi } from "./plugins.js"
export { PROVIDER_PLUGINS_ENV, registerProviderPlugin } from "./plugins.js"

export type { ProviderContext, ProviderFactory, ProviderPort } from "./registry.js"
export { BUILT_IN_PROVIDER_IDS, PROVIDER_ID_PATTERN, PROVIDER_PORTS, ProviderRegistrationError } from "./registry.js"

export type {
  AnswerModelProvider,
  AsrProvider,
  ClassifyProvider,
  DistillProvider,
  EmbeddingProvider,
  OcrProvider,
  RerankProvider,
  WebSearchPortProvider,
} from "./ports.js"
export type { EmbedKind } from "../embedding.js"
export type { RerankCandidate, RerankResult } from "../rerank.js"
export type { WebSearchResult } from "../../processing-contracts/websearch.js"

export type { FileParser, FileParserOutput } from "./file-parsers.js"
export type { FilePayload } from "@mirabase/document-parsing"
export type {
  AfterRetrieveDecision,
  AfterRetrieveInput,
  BeforeIngestDecision,
  BeforeIngestInput,
  HookContext,
  HookPoint,
  ProcessingHooks,
  RetrievedResult,
} from "./hooks.js"
export { HOOK_POINTS, HOOK_TIMEOUT_MS, HookFailedError, IngestRejectedError } from "./hooks.js"

export type {
  AfterRetrieveConformanceOptions,
  BeforeIngestConformanceOptions,
  ConformanceCheck,
  ConformancePort,
  ConformanceReport,
  FileParserConformanceOptions,
  EmbeddingConformanceOptions,
  RecognitionConformanceOptions,
  RerankConformanceOptions,
} from "./conformance.js"
export {
  checkAfterRetrieveHook,
  checkAnswerProvider,
  checkAsrProvider,
  checkBeforeIngestHook,
  checkEmbeddingProvider,
  checkFileParser,
  checkJsonChatProvider,
  checkOcrProvider,
  checkRerankProvider,
  checkWebSearchProvider,
} from "./conformance.js"

// MCP tools a plugin adds (`api.mcpTool.register`). The types are those of the published package `@mirabase/plugin-api`
// (`packages/plugin-api`), which also carries the port interfaces and the conformance kit for use outside a checkout;
// `plugin-api-parity.test.ts` keeps the package and this module in step.
export type { McpToolRegistration } from "./plugins.js"
export type { McpToolContext, McpToolForwardRequest, McpToolForwardResult, McpToolPlugin, McpToolResult } from "@mirabase/plugin-api"
