import { MirabaseConfigError, MirabaseConnectionError, MirabaseError } from "./errors.js";
import type { Answer, AnswerStreamStart } from "./generated/operations.js";
import { errorFromBody, type OperationDescriptor, type RawResponse } from "./http.js";

/**
 * One event of a streamed answer, told apart by `type`:
 *
 * - `start`: once, when retrieval is done and before any text, with the `request_id`, the `pack_id` and how much
 *   evidence the model was given.
 * - `delta`: the next piece of the answer, to append.
 * - `replace`: the text streamed so far is void; the `final` event has the answer.
 * - `final`: `answer` is the same object `mb.answer` returns. It is the last event.
 *
 * A failure is thrown as `MirabaseError`, not yielded.
 */
export type AnswerEvent =
  | ({ readonly type: "start" } & AnswerStreamStart)
  | { readonly type: "delta"; readonly text: string }
  | { readonly type: "replace" }
  | { readonly type: "final"; readonly answer: Answer };

/**
 * A streamed answer. Read it with `for await`; leaving the loop early closes the connection, which cancels the
 * answer on the service. The request is sent by the first step of the loop, or by `finalAnswer()`. Aborting the
 * `signal` option rejects with the signal's reason, as `fetch` does; `close()` just ends the loop.
 *
 * @example
 * const stream = mb.answer.stream("When do we ship?");
 * for await (const event of stream) {
 *   if (event.type === "delta") process.stdout.write(event.text);
 * }
 * const answer = await stream.finalAnswer(); // the same object mb.answer returns
 */
export interface AnswerStream extends AsyncIterable<AnswerEvent> {
  /** The answer text so far. A `replace` event empties it and the `final` event sets it to the answer. */
  readonly text: string;
  /** Reads the rest of the stream and returns the answer. */
  finalAnswer(): Promise<Answer>;
  /** Stops reading and closes the connection. Safe to call more than once. */
  close(): void;
}

/**
 * Server-sent events from text that arrives in any pieces. `feed` returns the events its text completed, each
 * `[name, data]`. Comment lines (`:`) and the `id` and `retry` fields are dropped.
 *
 * Once an event passes the size limit, `failure` is set. The events completed before it in the same piece are still
 * returned and the next call throws `failure`; with none to return, the call throws it at once.
 */
export class SseParser {
  /**
   * The text of a line that has not ended yet, in the pieces it arrived in. A long line used to be joined to the next
   * piece and rescanned from its start on every feed: quadratic across pieces, 1.7 s for one 15 MiB line.
   * Now a piece with no line break is only kept, and the pieces are joined once, when the line ends.
   */
  private held: string[] = [];
  private heldChars = 0;
  private name: string | undefined;
  private data: string[] = [];
  private dataChars = 0;
  private failed: MirabaseError | undefined;

  /** `operation` and `requestId` go into the error thrown for an event over the size limit. */
  constructor(
    private readonly operation?: string,
    private readonly requestId?: string,
  ) {}

  /** The error for an event over the size limit, once one passed it. */
  get failure(): MirabaseError | undefined {
    return this.failed;
  }

  feed(chunk: string): [string, string][] {
    if (this.failed !== undefined) throw this.failed;
    const events: [string, string][] = [];
    try {
      return this.parse(chunk, events);
    } catch (error) {
      if (error !== this.failed || events.length === 0) throw error;
      return events;
    }
  }

  private parse(chunk: string, events: [string, string][]): [string, string][] {
    // A held `\r` may be the first half of `\r\n`, so the next piece is looked at even without a break of its own.
    const heldCr = this.held[this.held.length - 1]?.endsWith("\r") === true;
    if (!heldCr && !chunk.includes("\n") && !chunk.includes("\r")) {
      if (chunk !== "") this.hold(chunk);
      return events;
    }
    const buffer = this.held.join("") + chunk;
    this.held = [];
    this.heldChars = 0;
    let start = 0;
    // Where the next `\n` and `\r` are, found once and reused until passed. Searching for `\r` on every line of a
    // stream that has none scans to the end each time: quadratic in the lines per chunk.
    let lf = -2;
    let cr = -2;
    for (;;) {
      if (lf !== -1 && lf < start) lf = buffer.indexOf("\n", start);
      if (cr !== -1 && cr < start) cr = buffer.indexOf("\r", start);
      const end = cr < 0 ? lf : lf < 0 ? cr : Math.min(cr, lf);
      // A lone `\r` at the end may be the first half of `\r\n`: wait for the next piece before ending the line.
      if (end < 0 || (end === cr && end === buffer.length - 1)) break;
      const line = buffer.slice(start, end);
      start = end + (buffer.startsWith("\r\n", end) ? 2 : 1);
      if (line === "") {
        if (this.name !== undefined || this.data.length > 0) events.push([this.name ?? "message", this.data.join("\n")]);
        this.name = undefined;
        this.data = [];
        this.dataChars = 0;
        continue;
      }
      if (line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") this.name = value;
      else if (field === "data") {
        // Count the size of the joined data, so the `\n` between lines too: empty lines are not free. Checked here, so
        // an event that ends in the same piece is held to the limit as well.
        this.dataChars += value.length + (this.data.length > 0 ? 1 : 0);
        if (this.dataChars > SSE_MAX_EVENT_CHARS) throw this.tooLarge();
        this.data.push(value);
      }
    }
    const rest = buffer.slice(start);
    if (rest !== "") this.hold(rest);
    else this.checkSize();
    return events;
  }

  /** Call once when the stream ends: a held trailing `\r` is then a line ending, not the first half of `\r\n`. */
  flush(): [string, string][] {
    if (this.failed !== undefined) throw this.failed;
    const last = this.held[this.held.length - 1];
    if (last === undefined || !last.endsWith("\r")) return [];
    return this.feed("\n");
  }

  private hold(piece: string): void {
    this.held.push(piece);
    this.heldChars += piece.length;
    this.checkSize();
  }

  /** A line or an event that never ends is not an answer: stop before it takes the process's memory. */
  private checkSize(): void {
    if (this.dataChars + this.heldLineChars() > SSE_MAX_EVENT_CHARS) throw this.tooLarge();
  }

  /**
   * What the line that has not been processed adds: for a `data` line the data it will add (not `data: ` or a held
   * `\r`), for a line a held `\r` ended or what may still become a `data` line nothing more, and for any other line the
   * text held.
   */
  private heldLineChars(): number {
    const last = this.held[this.held.length - 1];
    if (last === undefined) return 0;
    let head = "";
    for (const piece of this.held) {
      head += piece.slice(0, 6 - head.length);
      if (head.length === 6) break;
    }
    // A held `\r` ends the line whether or not `\n` follows.
    const cr = last.endsWith("\r") ? 1 : 0;
    const separator = this.data.length > 0 ? 1 : 0;
    if (head.startsWith("data:")) {
      const value = this.heldChars - "data:".length - (head[5] === " " ? 1 : 0) - cr;
      return Math.max(0, value) + separator;
    }
    // An ended line of another field adds nothing; the field `data` with no colon adds an empty line.
    if (cr === 1) return head === "data\r" ? separator : 0;
    if (this.heldChars < "data:".length && "data:".startsWith(head)) return 0;
    return this.heldChars;
  }

  /** Not a dropped connection: the service sent far more than any answer needs, so it is not retryable. */
  private tooLarge(): MirabaseError {
    // The parser is done: let go of what it held, so a failed stream that is kept around does not keep 16 MiB.
    this.held = [];
    this.heldChars = 0;
    this.name = undefined;
    this.data = [];
    this.dataChars = 0;
    this.failed = new MirabaseError({
      status: 0,
      code: "stream_event_too_large",
      message: "server-sent event exceeds the size limit",
      retryable: false,
      operation: this.operation,
      requestId: this.requestId,
    });
    return this.failed;
  }
}

/**
 * The largest single event the parser holds, in characters: its data, and any other line of it not ended yet. A final
 * answer with its citations is far smaller.
 */
export const SSE_MAX_EVENT_CHARS = 16 * 1024 * 1024;

/**
 * How long the stream may stay silent after the response started. The service sends a comment every 15 seconds
 * while it works; three missed heartbeats mean a half-open connection, which would otherwise hang `for await`
 * forever.
 */
export const ANSWER_STREAM_IDLE_MS = 45_000;

const KNOWN_EVENTS = new Set(["start", "delta", "replace", "final", "error"]);

export function createAnswerStream(
  open: (signal: AbortSignal) => Promise<RawResponse>,
  operation: OperationDescriptor,
  callerSignal: AbortSignal | undefined,
  idleMs: number = ANSWER_STREAM_IDLE_MS,
): AnswerStream {
  const abort = new AbortController();
  const signal = callerSignal === undefined ? abort.signal : AbortSignal.any([callerSignal, abort.signal]);
  let text = "";
  let final: Answer | undefined;
  let closed = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

  const close = () => {
    if (closed) return;
    closed = true;
    abort.abort(new Error("closed"));
    void reader?.cancel().catch(() => undefined);
  };

  // The transport may complete a pending read after cancellation. Check before publishing any part of it.
  const stopped = () => {
    if (closed) return true;
    callerSignal?.throwIfAborted();
    return false;
  };

  const ended = (cause?: unknown) =>
    new MirabaseConnectionError("The answer stream ended before its final event.", operation.id, cause);

  const parse = (raw: string): Record<string, unknown> => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw ended(error);
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw ended();
    return parsed as Record<string, unknown>;
  };

  const finish = (answer: Record<string, unknown>): AnswerEvent => {
    final = answer as unknown as Answer;
    if (typeof answer["answer"] === "string") text = answer["answer"];
    return { type: "final", answer: final };
  };

  async function* events(): AsyncGenerator<AnswerEvent> {
    if (stopped()) return;
    let response: RawResponse;
    try {
      response = await open(signal);
    } catch (error) {
      if (stopped()) return;
      throw error;
    }
    // A close during open() had no reader to cancel.
    if (signal.aborted) void response.body?.cancel().catch(() => undefined);
    if (stopped()) return;
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.includes("text/event-stream") && contentType.includes("json")) {
      // The service answered in one piece (a layer in between did not pass `stream` on): that is the final event.
      let whole: string;
      try {
        whole = new TextDecoder().decode(await response.bytes());
      } catch (error) {
        if (stopped()) return;
        throw ended(error);
      }
      if (stopped()) return;
      yield finish(parse(whole));
      return;
    }
    if (response.body === null) throw ended();
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser(operation.id, response.headers.get("x-request-id") ?? undefined);
    for (;;) {
      if (stopped()) return;
      let chunk: ReadableStreamReadResult<Uint8Array>;
      let idle: ReturnType<typeof setTimeout> | undefined;
      let silent = false;
      try {
        const pending = reader.read();
        chunk = await Promise.race([pending, new Promise<never>((_resolve, reject) => {
          idle = setTimeout(() => {
            silent = true;
            void pending.catch(() => undefined);
            reject(new Error(`no data for ${String(idleMs)} ms`));
          }, idleMs);
        })]);
      } catch (error) {
        if (silent) {
          // Drop the connection the server stopped talking on; the caller sees the stream end early.
          abort.abort(error);
          void reader.cancel().catch(() => undefined);
          throw ended(error);
        }
        if (stopped()) return;
        throw ended(error);
      } finally {
        clearTimeout(idle);
      }
      if (stopped()) return;
      let completed: [string, string][];
      try {
        completed = chunk.done ? parser.flush() : parser.feed(decoder.decode(chunk.value, { stream: true }));
      } catch (error) {
        if (error instanceof MirabaseError) throw error;
        throw ended(error);
      }
      for (const [name, raw] of completed) {
        if (stopped()) return;
        // Ignore event names this version does not know: the service may add more.
        if (!KNOWN_EVENTS.has(name)) continue;
        const data = parse(raw === "" ? "{}" : raw);
        if (name === "start") {
          yield { ...(data as unknown as AnswerStreamStart), type: "start" };
        } else if (name === "delta") {
          const piece = typeof data["text"] === "string" ? data["text"] : "";
          text += piece;
          yield { type: "delta", text: piece };
        } else if (name === "replace") {
          text = "";
          yield { type: "replace" };
        } else if (name === "final") {
          yield finish(data);
          return;
        } else {
          const envelope = data["error"] as { status?: unknown } | undefined;
          // An error event that names no status counts as a failure of the service.
          const status = typeof envelope?.status === "number" ? envelope.status : 500;
          throw errorFromBody(status, data, operation, response.headers);
        }
      }
      // An event over the size limit came after the events just delivered; a close or abort since then comes first.
      if (parser.failure !== undefined) {
        if (stopped()) return;
        throw parser.failure;
      }
      if (chunk.done) throw ended();
    }
  }

  let source: AsyncGenerator<AnswerEvent> | undefined;
  const next = async (): Promise<IteratorResult<AnswerEvent>> => {
    source ??= events();
    try {
      const result = await source.next();
      if (result.done === true) close();
      return result;
    } catch (error) {
      close();
      throw error;
    }
  };

  return {
    get text() {
      return text;
    },
    async finalAnswer() {
      for (let result = await next(); result.done !== true; result = await next()) {
        // Drain.
      }
      if (final === undefined) {
        throw new MirabaseConfigError("stream_closed", "The answer stream was closed before its final event.", "use_answer_stream");
      }
      return final;
    },
    close,
    [Symbol.asyncIterator]() {
      return {
        next,
        // `break` out of `for await` lands here: stop the answer instead of leaving it running.
        return: async () => {
          close();
          return { done: true, value: undefined };
        },
      };
    },
  };
}
