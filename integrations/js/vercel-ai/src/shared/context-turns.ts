// Which context was sent with which user message, so that every later request can carry the same bytes again.
//
// A model provider caches a request by its prefix: it is read back from the start up to the first difference. Context
// that changes with every question therefore has to stand behind everything that stays, and has to stay itself: each
// block belongs to the user message of its own turn, goes at the end of that message, and is put back there in every
// later request. Then each request is a complete prefix of the next one.
//
// This file has no imports: `integrations/scripts/sync-shared.mjs` copies it into the framework integrations. Edit it
// in `sdk/src/developer/`.

type Fields = Record<PropertyKey, unknown>;

function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null;
}

/**
 * Short fingerprint of a text (cyrb53), so that long pasted text is not kept a second time. It is not a cryptographic
 * hash and need not be: the texts compared are those of one conversation.
 */
function fingerprint(text: string): string {
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    high = Math.imul(high ^ unit, 2654435761);
    low = Math.imul(low ^ unit, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return `${String(text.length)}.${(low >>> 0).toString(36)}${(high >>> 0).toString(36)}`;
}

const TEXT_PARTS: ReadonlySet<unknown> = new Set(["text", "input_text", "output_text"]);

function lastOf<T>(list: readonly T[]): T | undefined {
  return list[list.length - 1];
}

function textsOf(content: unknown): string[] {
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];
  return content.flatMap((part: unknown) =>
    isObject(part) && TEXT_PARTS.has(part.type) && typeof part.text === "string" ? [part.text] : [],
  );
}

/**
 * What a message says: its role, its text and the ids of its tool calls. Not the whole object: between two requests
 * callers move `cache_control`, join the text blocks of a reply, drop thinking blocks, sources and empty fields, and the
 * message is still the same one. White space does not count, because joining adds or removes it.
 */
function messageFingerprint(message: unknown): string {
  if (!isObject(message)) return "";
  const ids: unknown[] = [message.call_id, message.tool_call_id];
  if (Array.isArray(message.tool_calls)) for (const call of message.tool_calls as unknown[]) if (isObject(call)) ids.push(call.id);
  if (Array.isArray(message.content)) {
    for (const part of message.content as unknown[]) {
      if (isObject(part)) ids.push(part.type === "tool_use" ? part.id : undefined, part.tool_use_id, part.toolCallId);
    }
  }
  const known = ids.filter((id) => typeof id === "string");
  const said = fingerprint(JSON.stringify([message.role ?? message.type ?? null, textsOf(message.content).join("").replace(/\s+/gu, ""), known]));
  return known.length > 0 ? `${CALLS}${said}` : said;
}

/** Starts the fingerprint of a message with tool calls: the turn went on after it. */
const CALLS = "calls.";

/**
 * The message that tells what followed the one at `index`. Reasoning items of the Responses API are passed over: they
 * say nothing that can be compared, and callers leave them out later.
 */
function following(messages: readonly unknown[], index: number): string | undefined {
  const next = messages.slice(index + 1).find((message) => !isObject(message) || message.type !== "reasoning");
  return next === undefined ? undefined : messageFingerprint(next);
}

/** The message that opens a user's turn. */
export interface Opening {
  /** Where it stands in the messages. */
  readonly index: number;
  /** Undefined when it has no text (an image only). */
  readonly userText: string | undefined;
  /** True when messages follow it (tool calls and results, the reply). */
  readonly continued: boolean;
  /**
   * Tells this turn from the others of its conversation: what it says and what the openings before it said. Its text
   * alone would not separate two turns that both say "ok", and its position would change when a caller drops old tool
   * messages.
   */
  readonly id: string;
  /** Fingerprint of its text alone. */
  readonly text: string;
  /** Fingerprint of the message that follows it. */
  readonly after: string | undefined;
  /** How its context is added: as a part of this type, or, when undefined, to the end of its text. */
  readonly part: PartType | undefined;
}

type PartType = "text" | "input_text";

/** Parts only the Responses API has. Not `input_audio`: Chat Completions has it too, next to `text` parts. */
const RESPONSES_PARTS: ReadonlySet<unknown> = new Set(["input_text", "input_image", "input_file"]);

function partFor(content: unknown, asParts: boolean): PartType | undefined {
  if (!Array.isArray(content)) return asParts ? "text" : undefined;
  return content.some((part: unknown) => isObject(part) && RESPONSES_PARTS.has(part.type)) ? "input_text" : "text";
}

/** A user message made only of tool results answers the model's tool calls; it opens no turn. */
function opensTurn(message: unknown): boolean {
  if (!isObject(message) || message.role !== "user") return false;
  const content = message.content;
  return !(
    Array.isArray(content) && content.length > 0 && content.every((part: unknown) => isObject(part) && part.type === "tool_result")
  );
}

/**
 * Every message that opens a turn, oldest first. The last one is the turn the request is about. `asParts`: context goes
 * into a part of its own also when the message is a text.
 */
export function openingsOf(messages: readonly unknown[], asParts = false): Opening[] {
  const found: Opening[] = [];
  let id = "";
  messages.forEach((message, index) => {
    if (!opensTurn(message)) return;
    const content = (message as Fields).content;
    const said = textsOf(content).join("\n").trim();
    const text = fingerprint(said);
    id = fingerprint(`${id}\n${text}`);
    found.push({
      index,
      userText: said === "" ? undefined : said,
      continued: index < messages.length - 1,
      id,
      text,
      after: following(messages, index),
      part: partFor(content, asParts),
    });
  });
  return found;
}

/** Context as it stands in a request: the text, and the form it was first sent in. */
export interface PlacedBlock {
  readonly block: string;
  readonly part: PartType | undefined;
}

/**
 * A copy of `messages` with each block at the end of its message; the messages given are not touched. A block keeps the
 * form it was first sent in, also when the caller has turned the text of a message into a list with that one text, or
 * back, to move a cache breakpoint: an API reads the two as the same thing, but not a text with the block in it and a
 * text with the block next to it.
 */
export function withBlocks(messages: readonly unknown[], blocks: ReadonlyMap<number, PlacedBlock>): unknown[] {
  return messages.map((message, index) => {
    const placed = blocks.get(index);
    if (placed === undefined || !isObject(message)) return message;
    const { block, part } = placed;
    const content = message.content;
    if (typeof content === "string") {
      if (part === undefined) return { ...message, content: `${content}\n\n${block}` };
      return { ...message, content: [{ type: part, text: content }, { type: part, text: block }] };
    }
    if (!Array.isArray(content)) return message;
    const only: unknown = content.length === 1 ? content[0] : undefined;
    if (part === undefined && isObject(only) && TEXT_PARTS.has(only.type) && typeof only.text === "string") {
      return { ...message, content: [{ ...only, text: `${only.text}\n\n${block}` }] };
    }
    return { ...message, content: [...(content as unknown[]), { type: part ?? partFor(content, true), text: block }] };
  });
}

/** One turn as it was sent. `block` is undefined when it went out without context. */
export interface SentTurn {
  readonly turn: string;
  readonly text: string;
  /** The message that followed it in a request; unknown until one does. */
  after: string | undefined;
  /**
   * What the model replied: first, and last when it called tools in between. Only a hint: a caller may keep a reply in
   * another form, and `after` then differs.
   */
  replies: readonly string[];
  readonly block: string | undefined;
  readonly part: PartType | undefined;
  readonly citations: readonly string[];
}

/** What tells one conversation from another. Two that differ in any of it share nothing. */
export interface ConversationIdentity {
  readonly session_id: string;
  /** The Space turns are stored in. */
  readonly space: string;
  /** The Spaces context is read from. */
  readonly spaces: readonly string[] | "all";
  readonly budget_tokens: number | null;
}

/**
 * The context sent in one conversation, as plain JSON. **It holds memory text** in clear, as the model was sent it: store
 * it as carefully as the conversation. Pass it back to `restoreContext` and treat the rest as opaque.
 */
export interface SavedContext extends ConversationIdentity {
  readonly format: "mirabase.context";
  readonly version: 1;
  /** Only the SDK that wrote the state can read its fingerprints. */
  readonly sdk: "typescript";
  /** In the order they were asked. */
  readonly turns: readonly {
    readonly turn: string;
    readonly text: string;
    readonly after: string | null;
    readonly replies: readonly string[];
    /** The text that was sent, or null for a turn that went out without context. */
    readonly block: string | null;
    readonly part: PartType | null;
    readonly citations: readonly string[];
  }[];
}

export interface ContextTurnsLimits {
  /** Conversations kept. */
  readonly conversations: number;
  /** Characters of context kept, over all conversations. */
  readonly characters: number;
}

const DEFAULT_LIMITS: ContextTurnsLimits = { conversations: 1000, characters: 16_000_000 };
/** What a turn counts besides its block, so that turns without one are bounded too. */
const TURN_COST = 200;
/** Entries of one turn that nothing has followed yet: a message sent again and again without an answer. */
const MAX_UNANSWERED = 4;

interface Conversation {
  /** By turn, oldest first. A turn has several entries when it was asked again or its reply was regenerated. */
  readonly turns: Map<string, SentTurn[]>;
  /** The same entries by the fingerprint of their text: the turns that say the same. */
  readonly sayings: Map<string, SentTurn[]>;
  /** When each entry was asked, as a number that only grows. */
  readonly order: Map<SentTurn, number>;
  asked: number;
  characters: number;
}

/** Whether this is what followed the turn: right after it, or once its tool messages were dropped. */
const endsWith = (entry: SentTurn, after: string | undefined): boolean =>
  after !== undefined && (entry.after === after || entry.replies.includes(after));

/** The same, or the turn went on with a tool call and how it ended is not known. */
const mayEndWith = (entry: SentTurn, after: string | undefined): boolean =>
  endsWith(entry, after) || (lastOf(entry.replies) ?? entry.after)?.startsWith(CALLS) === true;

/** Every entry, in the order asked. */
const entriesOf = (conversation: Conversation | undefined): SentTurn[] =>
  [...(conversation?.order ?? [])].sort(([, a], [, b]) => a - b).map(([entry]) => entry);

const cost = (entry: SentTurn): number => TURN_COST + (entry.block?.length ?? 0);

/**
 * The context sent, by conversation. It is bounded, and what does not fit is dropped by whole conversation, the one
 * unused for longest first: dropping single turns would change the start of every request of a long conversation.
 */
export class ContextTurns {
  // Private, so that logging or serialising what holds this never shows memory text.
  readonly #conversations = new Map<string, Conversation>();
  readonly #limits: ContextTurnsLimits;
  #characters = 0;

  constructor(limits: ContextTurnsLimits = DEFAULT_LIMITS) {
    this.#limits = limits;
  }

  /** What the turn a request is about was already sent with; undefined when it is a new turn, or not known here. */
  current(key: string, openings: readonly Opening[]): SentTurn | undefined {
    return lastOf(this.#match(key, openings));
  }

  /**
   * The context of a request: what its turns were sent with before, by the index of their messages. A turn that is new
   * is noted with `read`, also when that is nothing. `openings` has at least one.
   */
  place(key: string, openings: readonly Opening[], read: { readonly block: string | undefined; readonly citations: readonly string[] }) {
    // Matched before the new turn is noted: a new "yes" must not make the earlier ones ambiguous.
    const found = this.#match(key, openings);
    const sent = lastOf(found) ?? this.#record(key, lastOf(openings) as Opening, read.block, read.citations);
    const blocks = new Map<number, PlacedBlock>();
    const citations = new Set<string>();
    for (const [at, opening] of openings.entries()) {
      const entry = at === openings.length - 1 ? sent : found[at];
      if (entry?.block === undefined) continue;
      blocks.set(opening.index, { block: entry.block, part: entry.part });
      for (const id of entry.citations) citations.add(id);
    }
    return { sent, blocks, citations: [...citations] };
  }

  /** The reply to a turn is known: two conversations that open with the same words are told apart by it. */
  answered(entry: SentTurn, reply: unknown): void {
    entry.replies = [...entry.replies.slice(0, 1), messageFingerprint(reply)];
  }

  /** What each turn of a request was sent with; the last one is undefined when it opens a new turn. */
  #match(key: string, openings: readonly Opening[]): (SentTurn | undefined)[] {
    if (!this.#conversations.has(key)) return openings.map(() => undefined);
    const conversation = this.#touch(key);
    const limits = this.#limitsOf(conversation, openings);
    return openings.map((opening, at) => {
      if (!opening.continued) return undefined;
      const { entry, exact } = this.#find(conversation, opening);
      if (entry === undefined) return undefined;
      // The history may have lost messages, and this one may be a later one that says the same. A block on the wrong
      // message is worse than none.
      const order = (of: SentTurn) => conversation.order.get(of) as number;
      const unclear = entry.block !== undefined && conversation.sayings.get(opening.text)?.some(
        (other) => order(other) > order(entry) && order(other) < (limits[at] as number) && (!exact || mayEndWith(other, opening.after)),
      );
      if (unclear !== true) {
        entry.after = opening.after ?? entry.after;
        return entry;
      }
      if (at === openings.length - 1) return undefined;
      // Noted, so that it stays without one in the requests that follow.
      const without: SentTurn = { ...entry, after: opening.after, replies: [], block: undefined, part: undefined, citations: [] };
      this.#add(conversation, without, order(entry));
      return without;
    });
  }

  /** The entry for a turn: the one with this answer (`exact`), else the newest whose answer is not known, else the newest. */
  #find(conversation: Conversation, opening: Opening): { readonly entry: SentTurn | undefined; readonly exact: boolean } {
    const entries = conversation.turns.get(opening.id) ?? [];
    const same = lastOf(entries.filter((entry) => endsWith(entry, opening.after)));
    if (same !== undefined) return { entry: same, exact: true };
    // Callers drop the tool messages of old turns or edit a reply, and the turn is still this one.
    const open = entries.filter((entry) => entry.after === undefined && entry.replies.length === 0);
    return { entry: lastOf(open) ?? lastOf(entries), exact: false };
  }

  /**
   * For each turn of a request, what it must have been asked before for the turns after it to have been asked behind it.
   * In a history nothing was dropped from, that leaves each turn only its own place; a caller that dropped the oldest
   * messages, or some in the middle, leaves room for a later turn that says the same.
   */
  #limitsOf(conversation: Conversation, openings: readonly Opening[]): number[] {
    const limits: number[] = [];
    let limit = Infinity;
    for (let at = openings.length - 1; at >= 0; at -= 1) {
      const { text, continued } = openings[at] as Opening;
      limits[at] = limit;
      if (!continued) continue;
      let last = -1;
      for (const entry of conversation.sayings.get(text) ?? []) {
        const order = conversation.order.get(entry) as number;
        if (order < limit) last = Math.max(last, order);
      }
      if (last >= 0) limit = last;
    }
    return limits;
  }

  #record(key: string, opening: Opening, block: string | undefined, citations: readonly string[]): SentTurn {
    const part = block === undefined ? undefined : opening.part;
    const { id: turn, text, after } = opening;
    const entry: SentTurn = { turn, text, after, replies: [], block, part, citations };
    this.#add(this.#touch(key), entry);
    this.#bound(key, entry);
    return entry;
  }

  save(key: string, identity: ConversationIdentity): SavedContext {
    const entries = entriesOf(this.#conversations.get(key));
    return {
      format: "mirabase.context",
      version: 1,
      sdk: "typescript",
      session_id: identity.session_id,
      space: identity.space,
      spaces: identity.spaces === "all" ? "all" : [...identity.spaces],
      budget_tokens: identity.budget_tokens,
      turns: entries.map(({ turn, text, after, replies, block, part, citations }) => ({
        turn,
        text,
        after: after ?? null,
        replies: [...replies],
        block: block ?? null,
        part: part ?? null,
        citations: [...citations],
      })),
    };
  }

  /**
   * Adds the turns of a saved state to a conversation. A turn with an answer this process knows stays as it is, so
   * restoring before every request is safe. For a turn without one, the saved state counts first: this process sent it
   * and did not go on, and another one may have. `refuse` makes the error for a state that cannot be used; nothing is
   * changed then.
   */
  restore(key: string, identity: ConversationIdentity, saved: unknown, refuse: (code: string, message: string) => Error): void {
    const restored = readSaved(saved, identity, refuse);
    const live = entriesOf(this.#conversations.get(key));
    const added = restored.filter(
      (entry) =>
        !live.some(
          (known) =>
            known.turn === entry.turn &&
            (entry.after === undefined ? known.block === entry.block : known.after === entry.after),
        ),
    );
    if (added.length === 0) return;
    this.#drop(key);
    const conversation = this.#touch(key);
    const open = live.filter((entry) => entry.after === undefined && added.some((other) => other.turn === entry.turn));
    // The newest of a turn is the one that counts.
    for (const entry of [...open, ...added, ...live.filter((known) => !open.includes(known))]) this.#add(conversation, entry);
    this.#bound(key);
  }

  /** The conversation, as the one used last. */
  #touch(key: string): Conversation {
    const conversation = this.#conversations.get(key) ?? { turns: new Map(), sayings: new Map(), order: new Map(), asked: 0, characters: 0 };
    this.#conversations.delete(key);
    this.#conversations.set(key, conversation);
    return conversation;
  }

  /** `order`: when it was asked, for an entry that stands for a message already known. */
  #add(conversation: Conversation, entry: SentTurn, order = (conversation.asked += 1)): void {
    const entries = conversation.turns.get(entry.turn) ?? [];
    const unanswered = entry.after === undefined ? entries.filter((other) => other.after === undefined) : [];
    if (unanswered.length >= MAX_UNANSWERED) this.#remove(conversation, unanswered[0] as SentTurn);
    conversation.turns.set(entry.turn, [...(conversation.turns.get(entry.turn) ?? []), entry]);
    conversation.sayings.set(entry.text, [...(conversation.sayings.get(entry.text) ?? []), entry]);
    conversation.order.set(entry, order);
    conversation.characters += cost(entry);
    this.#characters += cost(entry);
  }

  #remove(conversation: Conversation, entry: SentTurn): void {
    const without = (entries: readonly SentTurn[] | undefined) => (entries ?? []).filter((other) => other !== entry);
    conversation.turns.set(entry.turn, without(conversation.turns.get(entry.turn)));
    conversation.sayings.set(entry.text, without(conversation.sayings.get(entry.text)));
    conversation.order.delete(entry);
    conversation.characters -= cost(entry);
    this.#characters -= cost(entry);
  }

  #drop(key: string): void {
    this.#characters -= this.#conversations.get(key)?.characters ?? 0;
    this.#conversations.delete(key);
  }

  /** `newest`: what a conversation that is too large on its own starts again with. The others are not dropped for it. */
  #bound(current: string, newest?: SentTurn): void {
    if ((this.#conversations.get(current)?.characters ?? 0) > this.#limits.characters) {
      this.#drop(current);
      if (newest !== undefined) this.#add(this.#touch(current), newest);
    }
    for (const key of this.#conversations.keys()) {
      if (this.#conversations.size <= this.#limits.conversations && this.#characters <= this.#limits.characters) return;
      this.#drop(key);
    }
  }
}

const BLOCK = /^<mirabase_context>\n[^<\uFF1C\uFE64]*\n<\/mirabase_context>$/u;

function readSaved(value: unknown, identity: ConversationIdentity, refuse: (code: string, message: string) => Error): SentTurn[] {
  const invalid = (what: string) => refuse("invalid_saved_context", `This is not a state saveContext() returned: ${what}.`);
  if (!isObject(value) || value.format !== "mirabase.context") throw invalid('format is not "mirabase.context"');
  if (typeof value.version !== "number" || typeof value.sdk !== "string") throw invalid("version or sdk is missing");
  if (value.version !== 1 || value.sdk !== "typescript") {
    throw refuse(
      "unsupported_saved_context",
      `This state was written by version ${String(value.version)} of the ${value.sdk} SDK's format; this SDK reads version 1 of its own.`,
    );
  }
  const { session_id: session, space, spaces, budget_tokens: budget, turns } = value;
  if (typeof session !== "string") throw invalid("session_id is not a string");
  if (typeof space !== "string") throw invalid("space is not a string");
  if (spaces !== "all" && !isStrings(spaces)) throw invalid('spaces is neither a list of ids nor "all"');
  if (budget !== null && typeof budget !== "number") throw invalid("budget_tokens is neither a number nor null");
  if (!Array.isArray(turns)) throw invalid("turns is not a list");
  const read = (turns as unknown[]).map((entry, index): SentTurn => {
    const at = `turns[${String(index)}]`;
    if (!isObject(entry)) throw invalid(`${at} is not an object`);
    const { turn, text, after, replies, block, part, citations } = entry;
    if (typeof turn !== "string" || typeof text !== "string") throw invalid(`${at}.turn or ${at}.text is not a string`);
    if (after !== null && typeof after !== "string") throw invalid(`${at}.after is neither a string nor null`);
    if (!isStrings(replies)) throw invalid(`${at}.replies is not a list of strings`);
    // Checked, not only typed: the block goes into a request, and nothing in it may close its tag.
    if (block !== null && (typeof block !== "string" || !BLOCK.test(block))) throw invalid(`${at}.block is not one <mirabase_context> block`);
    if (part !== null && part !== "text" && part !== "input_text") throw invalid(`${at}.part is not the type of a text part`);
    if (!isStrings(citations)) throw invalid(`${at}.citations is not a list of strings`);
    return {
      turn,
      text,
      after: after ?? undefined,
      replies: [...replies],
      block: block ?? undefined,
      part: part ?? undefined,
      citations: [...citations],
    };
  });
  const differs = (["session_id", "space", "spaces", "budget_tokens"] as const).filter(
    (name) => JSON.stringify(value[name]) !== JSON.stringify(identity[name]),
  );
  if (differs.length > 0) {
    throw refuse(
      "saved_context_mismatch",
      `This state belongs to another conversation: ${differs.join(", ")} differs. Restore it with the options its model calls take.`,
    );
  }
  return read;
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}
