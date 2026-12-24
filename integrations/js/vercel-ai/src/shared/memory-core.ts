/**
 * Recall before a model call, retain after it: the framework-neutral half of a Mirabase memory integration.
 *
 * It follows the rules of the SDK's own `wrapOpenAI` (`@mirabase/sdk/developer`, `llm.ts`): the context pack is
 * rendered as text and put inside `<mirabase_context>` tags with every `<` escaped, so stored content cannot close
 * the block; the block goes at the end of the user message it was read for and stays there in every later request, so
 * each request is a complete prefix of the next one (`context-turns.ts`); a failed or slow read never fails the model
 * call; three failed reads in a row pause reading for 30 seconds; a stored turn has the citation marks of the packs in
 * the request removed; storing is not awaited, `flush()` waits for it.
 *
 * Copied from `integrations/js/_shared/` by `node integrations/scripts/sync-shared.mjs`; edit it there. It lives in
 * each package until the SDK exports this layer itself (integrations/README.md, "SDK changes").
 */
import { type ContextResponse, type Mirabase, MirabaseConfigError } from "@mirabase/sdk/developer";

import { type ConversationIdentity, ContextTurns, openingsOf, type SavedContext, type SentTurn, withBlocks } from "./context-turns.js";
import { fit, REQUEST_LIMITS } from "./limits.js";

/** Which half failed. */
export type MemoryStage = "recall" | "retain";

export interface MemoryOptions {
  /** The Mirabase client. Pin it to a Space (`mb.space(id)`, `await mb.spaceFor("user-42")`) to keep users apart. */
  readonly client: Mirabase;
  /** The conversation turns are stored under. Defaults to an id made once for this memory. */
  readonly sessionId?: string | undefined;
  /** Read context from these Spaces instead of the client's own; `"all"` reads every Space the key can read. */
  readonly recallSpaces?: string[] | "all" | undefined;
  /** False: never read context. */
  readonly recall?: boolean | undefined;
  /** False: never store turns. */
  readonly retain?: boolean | undefined;
  /** Size of the context pack, 500 to 16000 tokens. Defaults to the service's. */
  readonly budgetTokens?: number | undefined;
  /** How long a call waits for context before going out without it. Default 3000 ms. */
  readonly recallTimeoutMs?: number | undefined;
  /** Ask Mirabase to replace what looks like a credential before a turn is stored. Default true. */
  readonly redactSecrets?: boolean | undefined;
  /** Guidance for what to remember from these conversations, up to 2000 characters. */
  readonly memoryInstructions?: string | undefined;
  /** Every failure of the memory layer. Without it, the first failure of each stage goes to `console.warn`. */
  readonly onError?: ((error: unknown, stage: MemoryStage) => void) | undefined;
}

/** What a read found: the block to give the model, and the citation ids it carries. */
export interface Recalled {
  readonly block: string;
  readonly citationIds: readonly string[];
  readonly packId: string | undefined;
}

const NOTHING: Recalled = { block: "", citationIds: [], packId: undefined };

/** One request with its context, and what `retain` needs to store the turn. */
export interface Placed<M> {
  /** A copy of the messages with the context of this turn and of the turns before it. */
  readonly messages: M[];
  /** The text of the user message that opened the turn; "" when it has none. */
  readonly user: string;
  /** The ids of every citation in the request. */
  readonly citationIds: readonly string[];
  readonly sent: SentTurn | undefined;
}

/** What the model said in one step, put together from its stream: enough to recognise the message in the next request. */
export class ReplyParts {
  private readonly texts = new Map<string, { readonly type: "text"; text: string }>();
  private readonly content: unknown[] = [];

  text(id: string, delta: string): void {
    const part = this.texts.get(id);
    if (part !== undefined) {
      part.text += delta;
      return;
    }
    const started = { type: "text" as const, text: delta };
    this.texts.set(id, started);
    this.content.push(started);
  }

  tool(type: "tool-call" | "tool-result", toolCallId: string): void {
    this.content.push({ type, toolCallId });
  }

  message(): unknown {
    return { role: "assistant", content: this.content };
  }
}

/** The key of the one conversation a memory serves. */
const CONVERSATION = "";

const ANGLE = /[<＜﹤]/gu;

/** The `<mirabase_context>` block for a pack, or nothing when the pack is empty. */
export function contextBlock(pack: ContextResponse): Recalled {
  const empty = pack.items.length === 0 && (pack.memory_view?.sections ?? []).length === 0
    && (pack.memory_for_task?.sections ?? []).length === 0;
  const text = pack.rendered?.text.trim() ?? "";
  if (empty || text === "") return NOTHING;
  return {
    block: `<mirabase_context>\n${text.replace(ANGLE, "&lt;")}\n</mirabase_context>`,
    citationIds: pack.items.map((item) => item.citation_id),
    packId: pack.pack_id,
  };
}

/** Removes the marks of these citations (`[c1]`, `[c1, c2]`) and the space before them; other text is untouched. */
export function withoutCitationMarks(text: string, citationIds: readonly string[]): string {
  if (citationIds.length === 0) return text;
  const known = new Set(citationIds);
  return text.replace(/(?<![ \t])[ \t]*(?<![\p{L}\p{N}_\]])((?:\[\s*c\d+(?:\s*[,;]\s*c\d+)*\s*\])+)/gu, (whole, marks: string) =>
    (marks.match(/c\d+/gu) ?? []).every((id) => known.has(id)) ? "" : whole,
  );
}

function randomId(): string {
  return `session-${globalThis.crypto.randomUUID()}`;
}

export class MemoryCore {
  readonly sessionId: string;
  // Private, so that logging or serialising the memory (or what holds it) never reaches the client.
  readonly #options: MemoryOptions;
  // Private too: it holds memory text.
  readonly #sent = new ContextTurns();
  private readonly pending = new Set<Promise<void>>();
  private readonly warned = new Set<MemoryStage>();
  private failures = 0;
  private pausedUntil = 0;

  constructor(options: MemoryOptions) {
    this.#options = options;
    this.sessionId = options.sessionId ?? randomId();
  }

  /**
   * The messages of one request with their context. A request that opens a turn reads; one that continues it (a step
   * after a tool call) gets what the first step got, also when that was nothing because the read failed: context that
   * appears in the middle of a tool loop would change the start of the prompt. Asking again is a new turn and reads
   * again. The messages given are not touched. Never throws.
   */
  async place<M>(messages: readonly M[], signal?: AbortSignal): Promise<Placed<M>> {
    const openings = openingsOf(messages);
    const turn = openings[openings.length - 1];
    if (turn === undefined) return { messages: [...messages], user: "", citationIds: [], sent: undefined };
    const user = turn.userText ?? "";
    const read = this.#sent.current(CONVERSATION, openings) === undefined ? await this.recall(user, signal) : NOTHING;
    const { sent, blocks, citations } = this.#sent.place(CONVERSATION, openings, {
      block: read.block === "" ? undefined : read.block,
      citations: read.citationIds,
    });
    return { messages: withBlocks(messages, blocks) as M[], user, citationIds: citations, sent };
  }

  /** The model answered this step: its turn is recognised by the reply from here on. */
  answered(placed: Placed<unknown>, reply: unknown): void {
    if (placed.sent !== undefined) this.#sent.answered(placed.sent, reply);
  }

  /** The context sent so far, to keep next to the messages. */
  async saveContext(): Promise<SavedContext> {
    return this.#sent.save(CONVERSATION, await this.identity());
  }

  /** Takes back what `saveContext` returned. Throws a `MirabaseConfigError` when it is not this conversation's. */
  async restoreContext(saved: unknown): Promise<void> {
    const refuse = (code: string, message: string) => new MirabaseConfigError(code, message, "fix_request");
    this.#sent.restore(CONVERSATION, await this.identity(), saved, refuse);
  }

  private async identity(): Promise<ConversationIdentity> {
    const { client, recallSpaces, budgetTokens } = this.#options;
    const space = await client.spaceId();
    // A client that is not pinned to a Space reads every Space the key can read. The SDK has no public property for it;
    // without this one, a pinned client's state would only be refused, not mixed up.
    const pinned = (client as unknown as { readonly pinnedSpace?: unknown }).pinnedSpace !== undefined;
    return { session_id: this.sessionId, space, spaces: recallSpaces ?? (pinned ? [space] : "all"), budget_tokens: budgetTokens ?? null };
  }

  /**
   * The context for this task, or nothing: also when the read failed or timed out, or reading is paused after three
   * failures. Never throws.
   *
   * A task longer than the service takes is cut to its end: the whole user message is the task, and a long one made
   * every read a 422, which paused reading for everybody after three.
   */
  async recall(task: string, signal?: AbortSignal): Promise<Recalled> {
    const asked = fit(task, REQUEST_LIMITS.contextTaskChars);
    if (this.#options.recall === false || asked === "") return NOTHING;
    if (Date.now() < this.pausedUntil) return NOTHING;
    const timeout = AbortSignal.timeout(this.#options.recallTimeoutMs ?? 3000);
    try {
      const pack = await this.#options.client.context(asked, {
        render: "text",
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
        maxRetries: 0,
        ...(this.#options.budgetTokens === undefined ? {} : { budget_tokens: this.#options.budgetTokens }),
        ...(this.#options.recallSpaces === undefined ? {} : { spaces: this.#options.recallSpaces }),
      });
      this.failures = 0;
      return contextBlock(pack);
    } catch (error) {
      this.failures += 1;
      if (this.failures >= 3) {
        this.pausedUntil = Date.now() + 30_000;
        this.failures = 0;
      }
      this.report(error, "recall");
      return NOTHING;
    }
  }

  /** Stores one turn in the background. A turn without a user message or a reply is not stored. */
  retain(userText: string, replyText: string, citationIds: readonly string[]): void {
    if (this.#options.retain === false) return;
    const user = userText.trim();
    const reply = withoutCitationMarks(replyText, citationIds).trim();
    if (user === "" || reply === "") return;
    const now = new Date().toISOString();
    const task = this.#options.client.conversations
      .add(
        [
          { role: "user", content: user, timestamp: now },
          { role: "assistant", content: reply, timestamp: now },
        ],
        {
          sessionId: this.sessionId,
          redactSecrets: this.#options.redactSecrets ?? true,
          ...(this.#options.memoryInstructions === undefined ? {} : { memoryInstructions: this.#options.memoryInstructions }),
        },
      )
      .then(
        () => undefined,
        (error: unknown) => this.report(error, "retain"),
      );
    this.pending.add(task);
    void task.finally(() => this.pending.delete(task));
  }

  /** Resolves when every turn handed over so far is stored or has failed: true, or false after `timeoutMs`. */
  async flush(timeoutMs = 30_000): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const done = Promise.all([...this.pending]).then(() => true);
    try {
      return await Promise.race([done, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  private report(error: unknown, stage: MemoryStage): void {
    if (this.#options.onError !== undefined) {
      try {
        this.#options.onError(error, stage);
      } catch {
        // A throwing error handler must not reach the model call either.
      }
      return;
    }
    if (this.warned.has(stage)) return;
    this.warned.add(stage);
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[mirabase] ${stage === "recall" ? "reading context" : "storing a turn"} failed: ${message}`);
  }
}
