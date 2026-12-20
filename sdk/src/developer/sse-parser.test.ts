import { describe, expect, test } from "vitest";

import { createAnswerStream, SseParser } from "./answer-stream.js";

// One long line fed in many pieces was rescanned from its start on every piece (1.7 s for 15 MiB).
// The parser before the fix is kept here as the reference: same events for any split of the same text.
class PreviousSseParser {
  private buffer = "";
  private name: string | undefined;
  private data: string[] = [];
  private dataChars = 0;

  feed(chunk: string): [string, string][] {
    const events: [string, string][] = [];
    const buffer = this.buffer + chunk;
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
        this.data.push(value);
        this.dataChars += value.length;
      }
    }
    this.buffer = buffer.slice(start);
    // A line or an event that never ends is not an answer: stop before it takes the process's memory.
    if (this.buffer.length + this.dataChars > Infinity) throw new Error("server-sent event exceeds the size limit");
    return events;
  }
}


function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe("SseParser", () => {
  const operation = { id: "Retrieval_answer", method: "POST", path: "/v2/retrieval/answer", stage: "live" } as never;
  function streamFrom(wire: string) {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(wire));
        controller.close();
      },
    });
    const response = {
      status: 200,
      headers: new Headers({ "content-type": "text/event-stream" }),
      body,
      bytes: async () => new Uint8Array(),
    };
    return createAnswerStream(async () => response as never, operation, undefined, 100);
  }

  test("a final event ended by a lone CR at end of stream is delivered", async () => {
    const parser = new SseParser();
    const wire = "event: final\rdata: {}\r\r";
    const parsed = [...parser.feed(wire), ...parser.flush()];
    expect(parsed).toEqual([["final", "{}"]]);

    const events: unknown[] = [];
    for await (const event of streamFrom(wire)) events.push(event);
    expect(events).toEqual([{ type: "final", answer: {} }]);
  });

  test("an unterminated event ending in a lone CR is dropped at end of stream", async () => {
    const parser = new SseParser();
    expect([...parser.feed("event: final\rdata: {}\r"), ...parser.flush()]).toEqual([]);

    const stream = streamFrom("event: final\rdata: {}\r");
    const events: unknown[] = [];
    await expect((async () => {
      for await (const event of stream) events.push(event);
    })()).rejects.toThrow("ended before its final event");
    expect(events).toEqual([]);
  });

  test("an unterminated event ending in LF or CRLF is dropped by flush", async () => {
    for (const wire of ["event: final\ndata: {}\n", "event: final\r\ndata: {}\r\n"]) {
      const parser = new SseParser();
      expect([...parser.feed(wire), ...parser.flush()]).toEqual([]);

      const stream = streamFrom(wire);
      const events: unknown[] = [];
      await expect((async () => {
        for await (const event of stream) events.push(event);
      })()).rejects.toThrow("ended before its final event");
      expect(events).toEqual([]);
    }
  });

  test("the same events as before for any split, with \\n, \\r\\n and lone \\r", () => {
    const pieces = ["data: a", "data:b", "event: delta", ": ping", "id: 3", "\n", "\r\n", "\r", "\n\n", "x", "中", "😀", ""];
    let events = 0;
    for (let seed = 1; seed <= 3_000; seed += 1) {
      const next = random(seed);
      let text = "";
      for (let index = 0; index < 30; index += 1) text += pieces[Math.floor(next() * pieces.length)] ?? "";
      const current = new SseParser();
      const previous = new PreviousSseParser();
      const got: [string, string][] = [];
      const want: [string, string][] = [];
      for (let at = 0; at < text.length;) {
        const size = 1 + Math.floor(next() * 7);
        got.push(...current.feed(text.slice(at, at + size)));
        want.push(...previous.feed(text.slice(at, at + size)));
        at += size;
      }
      events += want.length;
      expect(got, JSON.stringify(text)).toEqual(want);
    }
    expect(events).toBeGreaterThan(1_000);
  });

  test("one 15 MiB line in 16 KiB pieces is read once", () => {
    const parser = new SseParser();
    const piece = "中".repeat(16 * 1024);
    const started = performance.now();
    parser.feed("data: ");
    for (let index = 0; index < 960; index += 1) parser.feed(piece);
    expect(parser.feed("\n\n")).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(400);
  });

  test("a line that never ends still stops at the size limit", () => {
    const parser = new SseParser();
    const piece = "x".repeat(1024 * 1024);
    expect(() => { for (let index = 0; index < 17; index += 1) parser.feed(piece); }).toThrow(/size limit/u);
  });
});
