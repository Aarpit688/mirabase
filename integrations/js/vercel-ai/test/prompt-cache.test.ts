import { generateText, jsonSchema, type ModelMessage, simulateReadableStream, stepCountIs, streamText, tool, wrapLanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { contextPack, type FakeDeveloperServer, hit, json, receipt, startFake } from "../../../testing/fake.js";
import { type MirabaseMemoryMiddleware, mirabaseMemory } from "../src/index.js";

// A provider caches a request by its prefix, so each request a conversation sends must be a complete prefix of the next.

const CONTEXT = "/v2/retrieval/context";
const INGEST = "/v2/spaces/spc_default/ingest";
const QUESTIONS = ["When do we ship?", "yes", "yes"];
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };

let server: FakeDeveloperServer;
let client: Awaited<ReturnType<typeof startFake>>["client"];

beforeEach(async () => {
  ({ server, client } = await startFake());
  server.route("POST", INGEST, { json: receipt });
});
afterEach(async () => {
  await server.stop();
});

/** Read number n finds "Fact n", so a block that was read twice or put in the wrong place cannot pass. */
function reads(...failing: number[]): void {
  for (let read = 1; read <= 12; read += 1) {
    const error = { status: 500, json: { error: { code: "internal", status: 500, message: "x", retryable: false } } };
    server.queue("POST", CONTEXT, failing.includes(read) ? error : { json: contextPack([hit(read, `Fact ${read}.`)]) });
  }
}

type Prompt = { role: string; content: unknown }[];
const facts = (prompt: unknown) => [...JSON.stringify(prompt).matchAll(/Fact (\d+)\./gu)].map((match) => Number(match[1]));
const breaks = (prompts: readonly Prompt[]) =>
  prompts.slice(1).flatMap((prompt, index) => {
    const before = prompts[index] as Prompt;
    return JSON.stringify(prompt.slice(0, before.length)) === JSON.stringify(before) ? [] : [index];
  });
const each = (values: number[][]) => values.flatMap((value) => [value, value, value]);

/** Two tool calls, then an answer, for every question. */
function working(prompts: Prompt[]) {
  let step = 0;
  const next = (prompt: unknown) => {
    prompts.push(structuredClone(prompt) as Prompt);
    step += 1;
    return step % 3 === 0
      ? { part: { type: "text" as const, text: `Answer ${step} [c1].` }, finishReason: { unified: "stop" as const, raw: "stop" } }
      : { part: { type: "tool-call" as const, toolCallId: `call_${step}`, toolName: "clock", input: "{}" }, finishReason: { unified: "tool-calls" as const, raw: "tool_calls" } };
  };
  return new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      const { part, finishReason } = next(prompt);
      return { content: [part], finishReason, usage, warnings: [] };
    },
    doStream: async ({ prompt }) => {
      const { part, finishReason } = next(prompt);
      const said = part.type === "text"
        ? [{ type: "text-start" as const, id: "t" }, ...part.text.split(/(?= )/u).map((delta) => ({ type: "text-delta" as const, id: "t", delta })), { type: "text-end" as const, id: "t" }]
        : [part];
      return { stream: simulateReadableStream({ chunks: [{ type: "stream-start" as const, warnings: [] }, ...said, { type: "finish" as const, finishReason, usage }] }) };
    },
  });
}

const clock = tool({ inputSchema: jsonSchema({ type: "object", properties: {} }), execute: async () => "noon" });

/** Asks one question more and returns the history with the answer. */
async function ask(memory: MirabaseMemoryMiddleware, model: ReturnType<typeof working>, history: ModelMessage[], content: string, stream: boolean): Promise<ModelMessage[]> {
  const messages: ModelMessage[] = [...history, { role: "user", content }];
  const settings = { model: wrapLanguageModel({ model, middleware: memory }), system: "Be brief.", tools: { clock }, stopWhen: stepCountIs(3), messages };
  const said = await (stream ? streamText(settings) : await generateText(settings)).responseMessages;
  return [...messages, ...said];
}

async function converse(memory: MirabaseMemoryMiddleware, stream: boolean): Promise<Prompt[]> {
  const prompts: Prompt[] = [];
  const model = working(prompts);
  let history: ModelMessage[] = [];
  for (const question of QUESTIONS) history = await ask(memory, model, history, question, stream);
  await memory.flush();
  // The caller's messages do not get the context.
  expect(JSON.stringify(history)).not.toContain("mirabase_context");
  return prompts;
}

describe.each([["generateText", false], ["streamText", true]] as const)("each request is a complete prefix of the next one: %s", (_name, stream) => {
  test("three questions with two tool calls each", async () => {
    reads();
    const prompts = await converse(mirabaseMemory({ client, sessionId: "chat-1" }), stream);
    expect(breaks(prompts)).toEqual([]);
    expect(prompts.map(facts)).toEqual(each([[1], [1, 2], [1, 2, 3]]));
    expect(server.to("POST", CONTEXT)).toHaveLength(3);
    expect(server.to("POST", INGEST).map((request) => (json(request).messages as { content: string }[])[1]?.content)).toEqual(["Answer 3.", "Answer 6.", "Answer 9."]);
  });

  test("when the second read fails", async () => {
    reads(2);
    const prompts = await converse(mirabaseMemory({ client, onError: () => {} }), stream);
    expect(breaks(prompts)).toEqual([]);
    expect(prompts.map(facts)).toEqual(each([[1], [1], [1, 3]]));
  });

  test("when a new process takes over with the saved context, and what happens without it", async () => {
    reads();
    const prompts: Prompt[] = [];
    const model = working(prompts);
    const first = mirabaseMemory({ client, sessionId: "chat-1" });
    const history = await ask(first, model, [], "When?", stream);
    const saved: unknown = JSON.parse(JSON.stringify(await first.saveContext()));
    const second = mirabaseMemory({ client, sessionId: "chat-1" });
    await second.restoreContext(saved);
    await ask(second, model, history, "Sure?", stream);
    expect(breaks(prompts)).toEqual([]);
    expect(prompts.map(facts)).toEqual(each([[1], [1, 2]]));

    await ask(mirabaseMemory({ client, sessionId: "chat-1" }), model, history, "Sure?", stream);
    expect(prompts.slice(6).map(facts)).toEqual(each([[3]]));
    await expect(mirabaseMemory({ client, sessionId: "chat-2" }).restoreContext(saved)).rejects.toMatchObject({ code: "saved_context_mismatch" });
  });
});

test("two conversations at once keep their own blocks, also when they ask the same", async () => {
  reads();
  const both = await Promise.all(["a", "b"].map((sessionId) => converse(mirabaseMemory({ client, sessionId }), false)));
  expect(both.map(breaks)).toEqual([[], []]);
  const [a, b] = both.map((prompts) => facts(prompts[8]));
  expect([...(a ?? []), ...(b ?? [])].sort()).toEqual([1, 2, 3, 4, 5, 6]);
});

test("a memory that does not recall leaves the prompt as it is, and an image stays where it was", async () => {
  reads();
  const prompts: Prompt[] = [];
  const model = working(prompts);
  await ask(mirabaseMemory({ client, recall: false }), model, [], "When?", false);
  expect(facts(prompts)).toEqual([]);
  const messages: ModelMessage[] = [{ role: "user", content: [{ type: "text", text: "What is it?" }, { type: "file", data: new Uint8Array([1]), mediaType: "image/png" }] }];
  await generateText({ model: wrapLanguageModel({ model, middleware: mirabaseMemory({ client }) }), messages });
  expect((prompts[3]?.[0]?.content as { type: string }[]).map((part) => part.type)).toEqual(["text", "file", "text"]);
});

test("a reply with sources, which the caller's messages do not keep, is still recognised", async () => {
  reads();
  const prompts: Prompt[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      const id = String(prompts.push(structuredClone(prompt) as Prompt));
      return {
        content: [{ type: "text", text: `Answer ${id}.` }, { type: "source", sourceType: "url", id: `source_${id}`, url: "https://example.com/" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      };
    },
  });
  const memory = mirabaseMemory({ client });
  // The first "yes" is asked twice, and the caller goes on with the first answer.
  const first = await ask(memory, model, [], "yes", false);
  await ask(memory, model, [], "yes", false);
  await ask(memory, model, first, "yes", false);
  expect(prompts.map(facts)).toEqual([[1], [2], [1, 3]]);
});
