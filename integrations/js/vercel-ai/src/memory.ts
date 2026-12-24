import type { LanguageModelMiddleware } from "ai";

import type { SavedContext } from "./shared/context-turns.js";
import { MemoryCore, type MemoryOptions, type Placed, ReplyParts } from "./shared/memory-core.js";

type Params = Parameters<NonNullable<LanguageModelMiddleware["transformParams"]>>[0]["params"];
type Message = Params["prompt"][number];
type StreamResult = Awaited<ReturnType<NonNullable<LanguageModelMiddleware["wrapStream"]>>>;
type StreamPart = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;

export type { MemoryOptions, MemoryStage } from "./shared/memory-core.js";

/** The middleware plus what you need to manage it. */
export type MirabaseMemoryMiddleware = LanguageModelMiddleware & {
  /** The conversation turns are stored under. */
  readonly sessionId: string;
  /** Waits until every turn handed over so far is stored: true, or false after `timeoutMs`. */
  flush(timeoutMs?: number): Promise<boolean>;
  /**
   * The context sent so far in this conversation, as plain JSON to keep next to its messages. **It holds memory text.**
   * Without it, after a restart, on another server or with a new instance, the earlier user messages go out without
   * their context: the model no longer sees it and the provider's prompt cache is missed. If you replay Anthropic
   * thinking blocks, that request and all later ones can be refused with a 400, until you remove those blocks or set
   * `prefix_mismatch_behavior: "drop_block"`.
   */
  saveContext(): Promise<SavedContext>;
  /**
   * Takes back what `saveContext` returned, for a memory with the same `sessionId`, Space and budget. Throws a
   * `MirabaseConfigError` and changes nothing when the state is not this conversation's.
   */
  restoreContext(saved: unknown): Promise<void>;
};

const PLACED = Symbol("mirabase.placed");

/** A step that ends the turn with an answer, not with tool calls for the next step or a failure. */
function endsTurn(finishReason: { readonly unified: string }): boolean {
  return finishReason.unified === "stop" || finishReason.unified === "length" || finishReason.unified === "other";
}

/**
 * Memory for any AI SDK model: before each call, the relevant Mirabase context is added at the end of the user message;
 * after it, the user message and the reply are stored as a conversation turn, from which Mirabase distills memories.
 *
 * The context stays with the message it was read for: later calls of the conversation carry it there again, with the
 * same text, so each request is a complete prefix of the next one and the provider's prompt cache stays usable. This
 * is kept in the memory of the process; `saveContext()` and `restoreContext()` carry it to another one.
 *
 * With tools, every step of one `generateText` or `streamText` call gets the context its first step read, or none when
 * that read failed, and the turn is stored once, by the step that answers. Every new message is read for again, also
 * when it repeats an earlier one or a call is retried.
 *
 * It never fails your call: context is skipped after `recallTimeoutMs`, and storing happens in the background
 * (`await memory.flush()` before a short-lived process exits). Give each end user their own Space
 * (`client: await mb.spaceFor(userId)`) so that nothing of one reaches another.
 *
 * @example
 * const memory = mirabaseMemory({ client: await mb.spaceFor("user-42"), sessionId: "chat-1" });
 * const model = wrapLanguageModel({ model: openai("gpt-5-mini"), middleware: memory });
 */
export function mirabaseMemory(options: MemoryOptions): MirabaseMemoryMiddleware {
  const core = new MemoryCore(options);
  // What was placed travels on the params object itself: the AI SDK hands the params transformParams returned to
  // wrapGenerate and wrapStream, and providers read only the fields they know.
  const placedOf = (params: Params): Placed<Message> | undefined => (params as Params & { [PLACED]?: Placed<Message> })[PLACED];

  return {
    specificationVersion: "v4",
    sessionId: core.sessionId,
    flush: (timeoutMs) => core.flush(timeoutMs),
    saveContext: () => core.saveContext(),
    restoreContext: (saved) => core.restoreContext(saved),

    async transformParams({ params }) {
      const placed = await core.place(params.prompt, params.abortSignal);
      return Object.assign({ ...params, prompt: placed.messages }, { [PLACED]: placed });
    },

    // The turn is stored once, by the step that answers: a step that ends in tool calls has no answer yet.
    async wrapGenerate({ doGenerate, params }) {
      const result = await doGenerate();
      const placed = placedOf(params);
      if (placed === undefined) return result;
      core.answered(placed, { role: "assistant", content: result.content });
      const called = result.content.some((part) => part.type === "tool-call" && part.providerExecuted !== true);
      if (!called && endsTurn(result.finishReason)) {
        const reply = result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
        core.retain(placed.user, reply, placed.citationIds);
      }
      return result;
    },

    async wrapStream({ doStream, params }) {
      const result = await doStream();
      const placed = placedOf(params);
      if (placed === undefined) return result;
      let reply = "";
      const parts = new ReplyParts();
      let answered = false;
      let called = false;
      const stream = result.stream.pipeThrough(
        new TransformStream<StreamPart, StreamPart>({
          transform(part, controller) {
            if (part.type === "text-delta") {
              reply += part.delta;
              parts.text(part.id, part.delta);
            }
            if (part.type === "tool-call" || part.type === "tool-result") parts.tool(part.type, part.toolCallId);
            if (part.type === "tool-call" && part.providerExecuted !== true) called = true;
            if (part.type === "finish") {
              answered = endsTurn(part.finishReason);
              // Before the part is handed on: the next step starts once the caller has seen it.
              core.answered(placed, parts.message());
            }
            controller.enqueue(part);
          },
          flush() {
            // A step that ends in tool calls has no answer yet, and a stream that was cut off stores nothing.
            if (!called && answered) core.retain(placed.user, reply, placed.citationIds);
          },
        }),
      );
      return { ...result, stream };
    },
  };
}
