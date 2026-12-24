// The differences between the two model APIs: placing the context in the request, and extracting text from replies and
// stream events. The memory layer in `llm.ts` knows no vendor field; which message gets which context is decided in
// `context-turns.ts`.
import { type PlacedBlock, withBlocks } from "./context-turns.js";

export type Fields = Record<PropertyKey, unknown>;

export function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null;
}

/** Both APIs keep the messages under the same name. */
function inject(params: Fields, blocks: ReadonlyMap<number, PlacedBlock>): Fields {
  if (!Array.isArray(params.messages) || blocks.size === 0) return params;
  return { ...params, messages: withBlocks(params.messages, blocks) };
}

export interface Provider {
  /** A copy of the request with each block at the end of its message, by the index of that message. */
  inject(params: Fields, blocks: ReadonlyMap<number, PlacedBlock>): Fields;
  /** Whether context goes into a part of its own also when a message is a text. */
  readonly asParts: boolean;
  replyText(response: unknown): string;
  /** The assistant message in a reply, as the caller will put it into the next request. */
  replyMessage(response: unknown): unknown;
  /** A reader for one pass over a stream: the text an event adds, or "". */
  deltas(): (event: unknown) => string;
}

/**
 * The last `limit` code points of `text`. Never cuts a surrogate pair in half: a lone half is not valid in the
 * JSON the request is sent as.
 */
export function lastCodePoints(text: string, limit: number): string {
  if (text.length <= limit) return text;
  // A code point is at most two UTF-16 units, so only this tail needs to be examined instead of splitting a long text
  // into an array.
  let tail = text.slice(-2 * limit);
  const first = tail.charCodeAt(0);
  if (first >= 0xdc00 && first <= 0xdfff) tail = tail.slice(1);
  const points = Array.from(tail);
  return points.length <= limit ? tail : points.slice(points.length - limit).join("");
}

export const openai: Provider = {
  inject,
  asParts: false,
  replyText(response) {
    if (!isObject(response) || !Array.isArray(response.choices)) return "";
    const first: unknown = response.choices[0];
    const message = isObject(first) ? first.message : undefined;
    return isObject(message) && typeof message.content === "string" ? message.content : "";
  },
  replyMessage(response) {
    const first: unknown = isObject(response) && Array.isArray(response.choices) ? response.choices[0] : undefined;
    return isObject(first) ? first.message : undefined;
  },
  deltas() {
    return (chunk) => {
      // The final chunk that carries usage has empty `choices`; with `n > 1` only the first candidate is recorded.
      if (!isObject(chunk) || !Array.isArray(chunk.choices)) return "";
      for (const choice of chunk.choices) {
        if (!isObject(choice) || (choice.index !== undefined && choice.index !== 0)) continue;
        return isObject(choice.delta) && typeof choice.delta.content === "string" ? choice.delta.content : "";
      }
      return "";
    };
  },
};

export const anthropic: Provider = {
  inject,
  // The API's own form of a message with two texts.
  asParts: true,
  replyText(response) {
    if (!isObject(response) || !Array.isArray(response.content)) return "";
    let text = "";
    let apart = false;
    for (const block of response.content) {
      if (isObject(block) && block.type === "text" && typeof block.text === "string") {
        // A reply with citations is split into adjacent blocks, which are joined directly; only text separated by a
        // tool call gets a line break.
        text += apart && text !== "" ? `\n${block.text}` : block.text;
        apart = false;
      } else if (!isObject(block) || (block.type !== "thinking" && block.type !== "redacted_thinking")) {
        apart = true;
      }
    }
    return text;
  },
  replyMessage(response) {
    return isObject(response) && Array.isArray(response.content) ? { role: "assistant", content: response.content } : undefined;
  },
  deltas() {
    let lastIndex: unknown;
    let any = false;
    return (event) => {
      if (!isObject(event) || event.type !== "content_block_delta" || !isObject(event.delta)) return "";
      if (event.delta.type !== "text_delta" || typeof event.delta.text !== "string") return "";
      const index = event.index;
      const apart = any && typeof index === "number" && typeof lastIndex === "number" && index > lastIndex + 1;
      lastIndex = index;
      any = true;
      return apart ? `\n${event.delta.text}` : event.delta.text;
    };
  },
};

/**
 * Removes the pack's citation marks (`[c1]`, `[c1, c2]`) from text that is about to be stored.
 *
 * The context tells the model to cite sources as `[c1]`, so replies carry these marks. They mean something only within
 * that pack: when the stored text is retrieved later, its `[c1]` would clash with the `[c1]` of the new pack. Only
 * marks present in this pack are removed, and a mark directly after a letter or digit (`row[c1]`) is left alone.
 */
export function withoutCitationMarks(text: string, citationIds: readonly string[]): string {
  if (citationIds.length === 0) return text;
  const known = new Set(citationIds);
  // Spaces before a mark are removed with it (`Friday [c1].` becomes `Friday.`); nothing else changes. The space run is
  // matched from its start (`(?<![ \t])`): otherwise a long run of whitespace without a mark would be rescanned from
  // every position, which is quadratic.
  return text.replace(/(?<![ \t])[ \t]*(?<![\p{L}\p{N}_\]])((?:\[\s*c\d+(?:\s*[,;]\s*c\d+)*\s*\])+)/gu, (whole, marks: string) =>
    (marks.match(/c\d+/gu) ?? []).every((id) => known.has(id)) ? "" : whole,
  );
}
