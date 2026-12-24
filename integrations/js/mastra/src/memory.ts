import type {
  ProcessInputStepArgs,
  ProcessLLMRequestArgs,
  ProcessLLMRequestResult,
  ProcessLLMResponseArgs,
  ProcessOutputResultArgs,
  Processor,
} from "@mastra/core/processors";

import type { SavedContext } from "./shared/context-turns.js";
import { MemoryCore, type MemoryOptions, type Placed, ReplyParts } from "./shared/memory-core.js";

export type { MemoryOptions, MemoryStage } from "./shared/memory-core.js";

type Message = ProcessLLMRequestArgs["prompt"][number];

const STATE = "mirabase";

/**
 * Mirabase memory for a Mastra agent, as a processor: it adds the relevant Mirabase context at the end of the user
 * message in what is sent to the model, and stores the user message and the reply as a conversation turn, from which
 * Mirabase distills memories. Use the same instance as an input and an output processor.
 *
 * The context stays with the message it was read for: later requests of the conversation carry it there again, with
 * the same text, so each request is a complete prefix of the next one and the provider's prompt cache stays usable.
 * It is only in the request: the messages Mastra keeps in its threads do not get it. What was sent is kept in the
 * memory of the process; `saveContext()` and `restoreContext()` carry it to another one.
 *
 * It never fails the agent's call: context is skipped after `recallTimeoutMs`, and storing happens in the
 * background (`await memory.flush()` before a short-lived process exits).
 *
 * @example
 * const memory = new MirabaseMemoryProcessor({ client: await mb.spaceFor("user-42"), sessionId: "chat-1" });
 * const agent = new Agent({ name: "assistant", instructions, model, inputProcessors: [memory], outputProcessors: [memory] });
 */
export class MirabaseMemoryProcessor implements Processor<"mirabase-memory"> {
  readonly id = "mirabase-memory" as const;
  readonly name = "Mirabase memory";
  private readonly core: MemoryCore;

  constructor(options: MemoryOptions) {
    this.core = new MemoryCore(options);
  }

  /** The conversation turns are stored under. */
  get sessionId(): string {
    return this.core.sessionId;
  }

  /** Waits until every turn handed over so far is stored: true, or false after `timeoutMs`. */
  flush(timeoutMs?: number): Promise<boolean> {
    return this.core.flush(timeoutMs);
  }

  /**
   * The context sent so far in this conversation, as plain JSON to keep next to its messages. **It holds memory text.**
   * Without it, after a restart, on another server or with a new instance, the earlier user messages go out without
   * their context: the model no longer sees it and the provider's prompt cache is missed. If you replay Anthropic
   * thinking blocks, that request and all later ones can be refused with a 400, until you remove those blocks or set
   * `prefix_mismatch_behavior: "drop_block"`.
   */
  saveContext(): Promise<SavedContext> {
    return this.core.saveContext();
  }

  /**
   * Takes back what `saveContext` returned, for a memory with the same `sessionId`, Space and budget. Throws a
   * `MirabaseConfigError` and changes nothing when the state is not this conversation's.
   */
  restoreContext(saved: unknown): Promise<void> {
    return this.core.restoreContext(saved);
  }

  /**
   * `generateLegacy` and `streamLegacy` (models of AI SDK 4) never run `processLLMRequest`. They get the context as a
   * system message, which changes with every question.
   */
  async processInputStep({ model, messages, systemMessages, abortSignal }: ProcessInputStepArgs) {
    if ((model as { readonly specificationVersion?: string }).specificationVersion !== "v1") return undefined;
    const user = [...messages].reverse().find((message) => message.role === "user");
    const text = user?.content.parts.map((part) => (part.type === "text" ? part.text : "")).join("\n") ?? "";
    const { block } = await this.core.recall(text, abortSignal);
    return block === "" ? undefined : { systemMessages: [...systemMessages, { role: "system" as const, content: block }] };
  }

  /** Runs before every step's model call. What it returns is sent and not stored in the message list. */
  async processLLMRequest({ prompt, state, abortSignal }: ProcessLLMRequestArgs): Promise<ProcessLLMRequestResult> {
    const placed = await this.core.place(prompt, abortSignal);
    state[STATE] = placed;
    return { prompt: placed.messages };
  }

  processLLMResponse({ chunks, state }: ProcessLLMResponseArgs): void {
    const placed = state[STATE] as Placed<Message> | undefined;
    if (placed === undefined) return;
    const parts = new ReplyParts();
    for (const { type, payload } of chunks) {
      const { id, text, toolCallId } = (payload ?? {}) as { readonly id?: unknown; readonly text?: unknown; readonly toolCallId?: unknown };
      if (type === "text-delta" && typeof text === "string") parts.text(String(id), text);
      if (type === "tool-call" && typeof toolCallId === "string") parts.tool(type, toolCallId);
    }
    this.core.answered(placed, parts.message());
  }

  async processOutputResult({ messages, state, result }: ProcessOutputResultArgs) {
    const placed = state[STATE] as Placed<Message> | undefined;
    if (placed !== undefined) this.core.retain(placed.user, result.text, placed.citationIds);
    return messages;
  }
}

/** Shorthand for `new MirabaseMemoryProcessor(options)`. */
export function mirabaseMemory(options: MemoryOptions): MirabaseMemoryProcessor {
  return new MirabaseMemoryProcessor(options);
}
