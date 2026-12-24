import { Agent } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";

import { contextPack, type FakeDeveloperServer, hit, json, receipt, startFake } from "../../../testing/fake.js";
import { type MirabaseMemoryProcessor, mirabaseMemory } from "../src/index.js";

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
    // Without the notes Mastra keeps for itself (`providerOptions.mastra`, a time): no provider reads or sends them.
    prompts.push(JSON.parse(JSON.stringify(prompt, (key, value: unknown) => (key === "providerOptions" ? undefined : value))) as Prompt);
    step += 1;
    return step % 3 === 0
      ? { part: { type: "text" as const, text: `Answer ${step} [c1].` }, finishReason: { unified: "stop" as const, raw: "stop" } }
      : { part: { type: "tool-call" as const, toolCallId: `call_${step}`, toolName: "clock", input: "{}" }, finishReason: { unified: "tool-calls" as const, raw: "tool_calls" } };
  };
  return new MockLanguageModelV3({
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

const clock = createTool({ id: "clock", description: "The time.", inputSchema: z.object({}), execute: async () => ({ time: "noon" }) });

type History = Parameters<Agent["generate"]>[0] & unknown[];

/** Asks one question more and returns the history with the answer. */
async function ask(memory: MirabaseMemoryProcessor, model: ReturnType<typeof working>, history: unknown[], content: string, stream: boolean): Promise<unknown[]> {
  const agent = new Agent({ id: "a", name: "A", instructions: "Be brief.", model: model as never, tools: { clock }, inputProcessors: [memory], outputProcessors: [memory] });
  const messages = [...history, { role: "user", content }] as History;
  const result = stream ? await (await agent.stream(messages, { maxSteps: 3 })).getFullOutput() : await agent.generate(messages, { maxSteps: 3 });
  return [...messages, ...(result.response.messages ?? [])];
}

async function converse(memory: MirabaseMemoryProcessor, stream: boolean): Promise<Prompt[]> {
  const prompts: Prompt[] = [];
  const model = working(prompts);
  let history: unknown[] = [];
  for (const question of QUESTIONS) history = await ask(memory, model, history, question, stream);
  await memory.flush();
  // Neither the caller's messages nor Mastra's own get the context.
  expect(JSON.stringify(history)).not.toContain("mirabase_context");
  return prompts;
}

describe.each([["generate", false], ["stream", true]] as const)("each request is a complete prefix of the next one: %s", (_name, stream) => {
  test("three questions with two tool calls each", async () => {
    reads();
    const prompts = await converse(mirabaseMemory({ client, sessionId: "chat-1" }), stream);
    expect(breaks(prompts)).toEqual([]);
    expect(prompts.map(facts)).toEqual(each([[1], [1, 2], [1, 2, 3]]));
    expect(server.to("POST", CONTEXT)).toHaveLength(3);
    expect(server.to("POST", INGEST).map((request) => (json(request).messages as { content: string }[])[0]?.content)).toEqual(QUESTIONS);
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

test("a model of AI SDK 4 still gets the context, as a system message", async () => {
  reads();
  const prompts: Prompt[] = [];
  const model = {
    specificationVersion: "v1",
    provider: "p",
    modelId: "m",
    doGenerate: async ({ prompt }: { prompt: Prompt }) => {
      prompts.push(prompt);
      return { text: "ok", finishReason: "stop", usage: { promptTokens: 1, completionTokens: 1 }, rawCall: { rawPrompt: null, rawSettings: {} } };
    },
  };
  const agent = new Agent({ id: "a", name: "A", instructions: "Be brief.", model: model as never, inputProcessors: [mirabaseMemory({ client })] });
  expect((await agent.generateLegacy("When?")).text).toBe("ok");
  expect(prompts[0]?.map((message) => message.role)).toEqual(["system", "system", "user"]);
  expect(facts(prompts[0]?.[1])).toEqual([1]);
});
