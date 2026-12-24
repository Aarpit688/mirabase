import { describe, expect, test } from "vitest";
import { ContextTurns, openingsOf } from "./context-turns.js";
import {
  autoMemory,
  type ChatMessage,
  type ContextResponse,
  type MemoryBackend,
  type MemoryCallOptions,
  type MemoryHandle,
  MirabaseConfigError,
  type SavedContext,
  withMirabase,
  wrapAnthropic,
  wrapOpenAI,
} from "./index.js";

// A provider caches a request by its prefix, so what matters is one thing: each request a conversation sends is a
// complete prefix of the next one. No network here: the model clients and Mirabase are the fakes below.

type Message = Record<string, unknown>;
type Params = Record<string, unknown> & { messages: Message[] };

/** Every read finds something else, so a block that was read twice or put in the wrong place cannot pass. */
function backend(spaceId = "spc_default") {
  const state = { reads: [] as string[], failing: new Set<number>(), stored: [] as string[] };
  const mirabase: MemoryBackend = {
    spaceId: async () => spaceId,
    context: async (task) => {
      state.reads.push(task);
      if (state.failing.has(state.reads.length)) throw new Error("no context today");
      const text = `[c${String(state.reads.length)}] read ${String(state.reads.length)} in ${spaceId} for: ${task}`;
      return { pack_id: "p", items: [{ citation_id: `c${String(state.reads.length)}` }], rendered: { text, tokens: 9 } } as unknown as ContextResponse;
    },
    entries: {
      ingest: async (body) => {
        state.stored.push(...body.messages.map((message) => String(message.content)));
        return { entry_id: "e", version_id: "v", job_id: "j", knowledge: { state: "searchable" } } as never;
      },
    },
  };
  return { mirabase, state };
}

const blockFor = (read: number, task: string, space = "spc_default") =>
  `<mirabase_context>\n[c${String(read)}] read ${String(read)} in ${space} for: ${task}\n</mirabase_context>`;

const QUESTIONS = ["When do we ship?", "yes", "yes"];

/** One provider's way to write a conversation, and to make one wrapped call. */
interface Form {
  readonly name: string;
  readonly question: (text: string) => Message;
  readonly toolStep: (id: string) => Message[];
  /** What the model says to a request: a tool call, or an answer. */
  readonly reply: (step: Message | string) => unknown;
  readonly answer: (text: string) => Message;
  readonly connect: (
    mirabase: MemoryBackend,
    reply: () => unknown,
    sent: Params[],
  ) => { readonly call: (params: Params, options?: MemoryCallOptions) => Promise<unknown>; readonly handle: MemoryHandle };
}

const openaiReply = (step: Message | string) => ({
  choices: [{ index: 0, message: typeof step === "string" ? { role: "assistant", content: step, refusal: null } : step }],
});
const connectOpenAI: Form["connect"] = (mirabase, reply, sent) => {
  const client = { chat: { completions: { create: async (params: Params) => (sent.push(structuredClone(params)), reply()) } } };
  const wrapped = wrapOpenAI(client, { mirabase, sessionId: "chat-1", onError: () => {} });
  return { call: (params, options = {}) => wrapped.chat.completions.create(withMirabase(params, options)), handle: wrapped.mirabase };
};
const connectAnthropic: Form["connect"] = (mirabase, reply, sent) => {
  const client = { messages: { create: async (params: Params) => (sent.push(structuredClone(params)), reply()) } };
  const wrapped = wrapAnthropic(client, { mirabase, sessionId: "chat-1", onError: () => {} });
  return { call: (params, options = {}) => wrapped.messages.create(withMirabase(params, options)), handle: wrapped.mirabase };
};
const connectAuto: Form["connect"] = (mirabase, reply, sent) => {
  const memory = autoMemory({ mirabase, sessionId: "chat-1", onError: () => {} });
  const call = ({ messages, ...rest }: Params, options: MemoryCallOptions = {}) =>
    memory.run(
      messages as unknown as ChatMessage[],
      (copy) => {
        sent.push(structuredClone({ ...rest, messages: copy as unknown as Message[] }));
        return reply();
      },
      options,
    );
  return { call, handle: memory };
};
async function* events(list: readonly unknown[]) {
  yield* list;
}

const chat = {
  question: (text: string) => ({ role: "user", content: text }),
  toolStep: (id: string) => [
    { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: "look", arguments: "{}" } }] },
    { role: "tool", tool_call_id: id, content: `result ${id}` },
  ],
  reply: openaiReply,
  answer: (text: string) => ({ role: "assistant", content: text }),
};
const claude = {
  question: (text: string) => ({ role: "user", content: text }),
  toolStep: (id: string) => [
    { role: "assistant", content: [{ type: "thinking", thinking: "hm", signature: "s" }, { type: "tool_use", id, name: "look", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: `result ${id}` }] },
  ],
  reply: (step: Message | string) => (typeof step === "string" ? { role: "assistant", content: [{ type: "text", text: step }] } : step),
  answer: (text: string) => ({ role: "assistant", content: [{ type: "text", text }] }),
};
const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } };

const forms: Form[] = [
  { name: "OpenAI Chat, text", ...chat, connect: connectOpenAI },
  {
    name: "OpenAI Chat, parts with an image",
    ...chat,
    question: (text) => ({ role: "user", content: [{ type: "text", text }, { type: "image_url", image_url: { url: "data:," } }] }),
    connect: connectOpenAI,
  },
  { name: "Anthropic, text", ...claude, connect: connectAnthropic },
  { name: "Anthropic, blocks with an image", ...claude, question: (text) => ({ role: "user", content: [picture, { type: "text", text }] }), connect: connectAnthropic },
  { name: "autoMemory with chat messages", ...chat, connect: connectAuto },
  { name: "autoMemory with Anthropic messages", ...claude, connect: connectAuto },
  {
    name: "autoMemory with OpenAI Responses items",
    question: (text) => ({ role: "user", content: [{ type: "input_text", text }] }),
    toolStep: (id) => [
      { type: "function_call", call_id: id, name: "look", arguments: "{}" },
      { type: "function_call_output", call_id: id, output: `result ${id}` },
    ],
    reply: (step) => step,
    answer: (text) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] }),
    connect: connectAuto,
  },
];

function freeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

/** Three questions with two tool calls each: nine requests. Returns what the provider got. */
async function converse(
  form: Form,
  options: {
    readonly each?: (question: number, step: number) => MemoryCallOptions;
    /** The number of the read that fails. */
    readonly fail?: number;
  } = {},
) {
  const { mirabase, state } = backend();
  if (options.fail !== undefined) state.failing.add(options.fail);
  const sent: Params[] = [];
  let next: unknown;
  const { call, handle } = form.connect(mirabase, () => next, sent);
  const messages: Message[] = [];
  /** Where the questions stand in the messages. */
  const questions: number[] = [];
  for (const [question, text] of QUESTIONS.entries()) {
    questions.push(messages.length);
    messages.push(form.question(text));
    for (let step = 0; step < 3; step += 1) {
      const answer = `Answer ${String(question)}.`;
      const tools = form.toolStep(`call_${String(question)}_${String(step)}`);
      next = form.reply(step < 2 ? (tools[0] as Message) : answer);
      // Frozen: writing to anything of the caller's throws.
      await call(freeze({ model: "m", system: "Be brief.", messages: [...messages] }) as Params, options.each?.(question, step));
      messages.push(...(step < 2 ? tools : [form.answer(answer)]));
    }
  }
  await handle.flush();
  return { sent, state, handle, messages, questions };
}

/** The requests that are not a complete prefix of the next one. */
function breaks(sent: readonly Params[]): number[] {
  return sent.slice(1).flatMap((request, index) => {
    const { messages: before, ...rest } = sent[index] as Params;
    const { messages: after, ...now } = request;
    const kept = JSON.stringify(after.slice(0, before.length)) === JSON.stringify(before) && JSON.stringify(now) === JSON.stringify(rest);
    return kept ? [] : [index];
  });
}

const blocksIn = (request: Params | undefined) =>
  [...JSON.stringify(request?.messages).matchAll(/read (\d+) in/gu)].map((match) => Number(match[1]));

describe.each(forms)("each request is a complete prefix of the next one: $name", (form) => {
  test("three questions with two tool calls each", async () => {
    const { sent, state, messages, questions } = await converse(form);
    expect(sent).toHaveLength(9);
    expect(breaks(sent)).toEqual([]);
    expect(state.reads).toEqual(QUESTIONS);
    expect(blocksIn(sent[0])).toEqual([1]);
    expect(blocksIn(sent[8])).toEqual([1, 2, 3]);
    // Each block stands at the end of its own question, and nothing else is changed.
    const last = sent[8]?.messages ?? [];
    for (const [index, message] of last.entries()) {
      const question = questions.indexOf(index);
      if (question < 0) {
        expect(message).toEqual(messages[index]);
        continue;
      }
      const content = message.content;
      const end = typeof content === "string" ? content : (content as Message[])[(content as Message[]).length - 1]?.text;
      expect(String(end).endsWith(blockFor(question + 1, QUESTIONS[question] ?? ""))).toBe(true);
    }
  });

  test("when the second read fails", async () => {
    const { sent, state } = await converse(form, { fail: 2 });
    expect(breaks(sent)).toEqual([]);
    expect(state.reads).toHaveLength(3);
    expect(sent.map(blocksIn)).toEqual([[1], [1], [1], [1], [1], [1], [1, 3], [1, 3], [1, 3]]);
  });

  test("when recall is off for one turn, and for one call inside a tool loop", async () => {
    const { sent } = await converse(form, {
      each: (question, step) => ({ recall: !(question === 1 || (question === 2 && step === 1)), retain: question !== 1 }),
    });
    expect(breaks(sent)).toEqual([]);
    expect(blocksIn(sent[4])).toEqual([1]);
    expect(blocksIn(sent[7])).toEqual([1, 2]);
  });

  test("when the process is replaced between two requests and the context was saved", async () => {
    // Every request is made by a new process: load, restore, call, save.
    let saved: string | undefined;
    const { mirabase } = backend();
    const sent: Params[] = [];
    const messages: Message[] = [];
    for (const [question, text] of QUESTIONS.entries()) {
      messages.push(form.question(text));
      for (let step = 0; step < 3; step += 1) {
        const tools = form.toolStep(`call_${String(question)}_${String(step)}`);
        const { call, handle } = form.connect(mirabase, () => form.reply(step < 2 ? (tools[0] as Message) : "Done."), sent);
        if (saved !== undefined) await handle.restoreContext(JSON.parse(saved));
        await call({ model: "m", messages: [...messages] });
        saved = JSON.stringify(await handle.saveContext());
        messages.push(...(step < 2 ? tools : [form.answer("Done.")]));
      }
    }
    expect(sent).toHaveLength(9);
    expect(breaks(sent)).toEqual([]);
    expect(blocksIn(sent[8])).toEqual([1, 2, 3]);
  });
});

describe("details of a conversation", () => {
  const form = forms[0] as Form;
  const claudeForm = forms[2] as Form;
  const connect = (space = "spc_default", using = form) => {
    const { mirabase, state } = backend(space);
    const sent: Params[] = [];
    let count = 0;
    const { call, handle } = using.connect(mirabase, () => using.reply(`Reply ${String((count += 1))}`), sent);
    const ask = async (messages: Message[], options?: MemoryCallOptions) => {
      await call({ model: "m", messages }, options);
      return sent[sent.length - 1]?.messages as Message[];
    };
    return { ask, handle, state, sent };
  };
  const user = (content: unknown): Message => ({ role: "user", content });
  const said = (content: string): Message => ({ role: "assistant", content });

  test("streaming", async () => {
    const { mirabase } = backend();
    const sent: Params[] = [];
    const chunks = ["Fri", "day"].map((content) => ({ choices: [{ index: 0, delta: { content } }] }));
    const client = { chat: { completions: { create: async (params: Params) => (sent.push(params), events(chunks)) } } };
    const openai = wrapOpenAI(client, { mirabase });
    const messages: Message[] = [];
    for (const question of QUESTIONS) {
      messages.push(user(question));
      for await (const _chunk of await openai.chat.completions.create({ model: "m", stream: true, messages: [...messages] } as unknown as Params)) {
        // Read to the end.
      }
      messages.push(said("Friday"));
    }
    expect(breaks(sent)).toEqual([]);
    expect(blocksIn(sent[2])).toEqual([1, 2, 3]);
  });

  test("two conversations at once, with the same questions, get their own blocks", async () => {
    const { ask, sent } = connect();
    const histories: Record<string, Message[]> = { a: [], b: [] };
    for (const question of QUESTIONS) {
      await Promise.all(
        Object.entries(histories).map(async ([sessionId, messages]) => {
          messages.push(user(question));
          await ask([...messages], { sessionId });
          messages.push(said("The same answer"));
        }),
      );
    }
    const of = (parity: number) => sent.filter((_, index) => index % 2 === parity);
    for (const requests of [of(0), of(1)]) expect(breaks(requests)).toEqual([]);
    const [first, second] = [blocksIn(sent[4]), blocksIn(sent[5])];
    expect(first).toHaveLength(3);
    expect(second).toHaveLength(3);
    expect(first.filter((read) => second.includes(read))).toEqual([]);
  });

  test("two conversations that open alike under one session are told apart by the reply", async () => {
    const { ask } = connect();
    await Promise.all([ask([user("hi")]), ask([user("hi")])]);
    const one = await ask([user("hi"), said("Reply 1"), user("one")]);
    const two = await ask([user("hi"), said("Reply 2"), user("two")]);
    expect([one[0]?.content, two[0]?.content]).toEqual([`hi\n\n${blockFor(1, "hi")}`, `hi\n\n${blockFor(2, "hi")}`]);
  });

  test("another Space, other Spaces to read from or another budget never reuses a block", async () => {
    const { ask } = connect();
    const messages = [user("hi"), said("Reply 1"), user("more")];
    await ask([user("hi")], { space: "spc_a", sessionId: "chat-1" });
    for (const options of [{}, { space: "spc_b" }, { space: "spc_a", recallSpaces: ["spc_a"] }, { space: "spc_a", budgetTokens: 900 }, { space: "spc_a", sessionId: "chat-2" }]) {
      expect((await ask(messages, options))[0]).toEqual(user("hi"));
    }
    expect((await ask(messages, { space: "spc_a" }))[0]?.content).toBe(`hi\n\n${blockFor(1, "hi")}`);
    // Two people who read the same Spaces and are both in their "chat-1".
    await ask([user("hey")], { space: "spc_a", recallSpaces: ["spc_shared"] });
    expect((await ask([user("hey"), said("x"), user("y")], { space: "spc_b", recallSpaces: ["spc_shared"] }))[0]).toEqual(user("hey"));
  });

  test("a new turn reads again, also when it says what an earlier one said", async () => {
    const { ask, state } = connect();
    await ask([user("news?")]);
    const retried = await ask([user("news?")]);
    expect(state.reads).toHaveLength(2);
    expect(retried[0]?.content).toBe(`news?\n\n${blockFor(2, "news?")}`);
  });

  test("a history cut at the front puts no block on another message", async () => {
    const { ask } = connect();
    const history: Message[] = [];
    for (const [index, text] of ["yes", "yes", "yes"].entries()) {
      history.push(user(text));
      await ask([...history]);
      history.push(said(`Something else ${String(index)}`));
    }
    // It now begins with the third "yes", which stands where the first one stood.
    const sent = await ask([...history.slice(4), user("go on")]);
    expect(sent[0]).toEqual(user("yes"));
    expect(sent[2]?.content).toBe(`go on\n\n${blockFor(4, "go on")}`);
    // From there on it is stable again.
    const later = await ask([...history.slice(4), user("go on"), said("Fine."), user("and?")]);
    expect(later.slice(0, 3)).toEqual(sent);
  });

  /** Plays the questions; every reply is `reply`, or one of its own. Returns the history. */
  const play = async (ask: (messages: Message[]) => Promise<Message[]>, questions: readonly string[], reply?: string) => {
    const history: Message[] = [];
    for (const question of questions) {
      history.push(user(question));
      await ask([...history]);
      history.push(said(reply ?? `Reply ${String((history.length + 1) / 2)}`));
    }
    return history;
  };
  const same = { ...form, reply: () => openaiReply("Done.") };

  test("nor when the replies are all the same, in that request and in the ones after it", async () => {
    const { ask } = connect("spc_default", same);
    const history = await play(ask, ["next", "next", "next"], "Done.");
    const cut = [...history.slice(4), user("go on")];
    const sent = await ask(cut);
    expect(blocksIn({ messages: sent })).toEqual([4]);
    expect((await ask([...cut, said("Done."), user("and?")])).slice(0, 3)).toEqual(sent);
    // Nothing was dropped here, and every turn keeps its own.
    const whole = connect("spc_default", same);
    await play(whole.ask, ["next", "next", "next", "next"], "Done.");
    expect(breaks(whole.sent)).toEqual([]);
    expect(blocksIn(whole.sent[3])).toEqual([1, 2, 3, 4]);
  });

  test("nor when the first messages stay and some in the middle go", async () => {
    const { ask } = connect();
    const history = await play(ask, ["start", "yes", "more", "yes"]);
    const sent = await ask([...history.slice(0, 2), ...history.slice(6), user("go on")]);
    expect(blocksIn({ messages: sent })).toEqual([1, 5]);
  });

  test("nor in the items of the Responses API, with reasoning in front of the reply", async () => {
    const { ask } = connect("spc_default", forms[6] as Form);
    const reasoning = { type: "reasoning", id: "rs_1", summary: [] };
    const reply = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
    const history: Message[] = [];
    for (const text of ["One?", "Two?", "Three?"]) {
      history.push(user("yes"));
      await ask([...history]);
      history.push(reasoning, reply(text));
    }
    expect(blocksIn({ messages: await ask([...history.slice(6), user("go on")]) })).toEqual([4]);
  });

  test("the same words again keep their blocks when old tool messages are dropped", async () => {
    const { ask } = connect();
    const tools = form.toolStep("call_1");
    await ask([user("next")]);
    await ask([user("next"), ...tools]);
    await ask([user("next"), ...tools, said("Reply 2"), user("next")]);
    const short = [user("next"), said("Reply 2"), user("next"), said("Reply 3"), user("next")];
    expect(blocksIn({ messages: await ask(short) })).toEqual([1, 2, 3]);
  });

  test("a reply the caller keeps in another form keeps the blocks, also when the question comes again", async () => {
    const { ask } = connect();
    const requests: Message[][] = [];
    const history: Message[] = [];
    for (const index of [1, 2, 3, 4]) {
      history.push(user("next"));
      requests.push(await ask([...history]));
      history.push(said(`Reply ${String(index)}, but shorter`));
    }
    expect(requests.map((messages) => blocksIn({ messages }))).toEqual([[1], [1, 2], [1, 2, 3], [1, 2, 3, 4]]);
  });

  test("streams: a reply is recognised when the question was asked twice", async () => {
    const { mirabase } = backend();
    const sent: Params[] = [];
    const client = {
      chat: { completions: { create: async (params: Params) => events([{ choices: [{ index: 0, delta: { content: `Reply ${String(sent.push(params))}` } }] }]) } },
    };
    const openai = wrapOpenAI(client, { mirabase });
    const ask = async (messages: Message[]) => {
      for await (const _chunk of await openai.chat.completions.create({ model: "m", stream: true, messages } as unknown as Params)) {
        // Read to the end.
      }
      return blocksIn(sent[sent.length - 1]);
    };
    await ask([user("hi")]);
    await ask([user("hi")]);
    expect(await ask([user("hi"), said("Reply 1"), user("more")])).toEqual([1, 3]);
    expect(await ask([user("hi"), said("Reply 2"), user("more")])).toEqual([2, 4]);
  });

  test("audio in Chat Completions gets a chat text part", async () => {
    const { ask } = connect();
    const audio = { type: "input_audio", input_audio: { data: "AA==", format: "wav" } };
    const sent = await ask([user([{ type: "text", text: "What is this?" }, audio])]);
    expect(sent[0]?.content).toEqual([{ type: "text", text: "What is this?" }, audio, { type: "text", text: blockFor(1, "What is this?") }]);
  });

  test("autoMemory and OpenAI: a cache breakpoint that moves does not change the prefix, and a text stays a text", async () => {
    const plain = (value: unknown) => JSON.stringify(value, (key, item: unknown) => (key === "cache_control" ? undefined : item));
    // An API reads a text and a list with that one text as the same thing.
    const listed = (messages: Message[]) =>
      messages.map((message) => (typeof message.content === "string" ? { ...message, content: [{ type: "text", text: message.content }] } : message));
    const marked = (text: string) => user([{ type: "text", text, cache_control: { type: "ephemeral" } }]);
    for (const using of [forms[5] as Form, form]) {
      const { ask } = connect("spc_default", using);
      const first = await ask([marked("one")]);
      const second = await ask([user("one"), said("1"), user("two")]);
      const third = await ask([user("one"), said("1"), marked("two"), said("2"), user("three")]);
      expect(plain(listed(second).slice(0, 1))).toBe(plain(listed(first)));
      expect(plain(listed(third).slice(0, 3))).toBe(plain(listed(second)));
      expect(third[4]?.content).toBe(`three\n\n${blockFor(3, "three")}`);
    }
  });

  test("a caller that drops old tool messages, trims a reply or adds a system message keeps the blocks", async () => {
    const { ask } = connect();
    const tools = form.toolStep("call_1");
    await ask([user("when?")]);
    await ask([user("when?"), ...tools]);
    const sent = await ask([{ role: "system", content: "New." }, user("when?"), said("Friday"), user("sure?")]);
    expect(sent[1]?.content).toBe(`when?\n\n${blockFor(1, "when?")}`);
    const edited = await ask([user("when?"), said("Fri"), user("sure?"), said("Yes"), user("ok")]);
    expect(blocksIn({ messages: edited })).toEqual([1, 2, 3]);
  });

  test("an edited question gets no block that was read for another text, and neither does what follows it", async () => {
    const { ask } = connect();
    await ask([user("a")]);
    await ask([user("a"), said("1"), user("b")]);
    const sent = await ask([user("A!"), said("1"), user("b"), said("2"), user("c")]);
    expect(blocksIn({ messages: sent })).toEqual([3]);
  });

  test("odd histories go through: no messages, none of the user's, empty, null and unknown content", async () => {
    const { ask, sent, state } = connect();
    const odd: Message[] = [user(null), user(""), user([]), user([{ type: "image_url" }]), user(7), {}, said("x")];
    await ask([]);
    await ask([said("hello")]);
    await ask(odd);
    await ask([...odd, user("now")]);
    await ask([null as unknown as Message, user("now")]);
    expect(sent.slice(0, 3).map((params) => params.messages)).toEqual([[], [said("hello")], odd]);
    expect(sent[3]?.messages.slice(0, odd.length)).toEqual(odd);
    expect(state.reads).toEqual(["now", "now"]);
  });

  test("Anthropic: moving a cache breakpoint between text and blocks does not change the prefix", async () => {
    const { ask } = connect("spc_default", claudeForm);
    const marked = (text: string) => user([{ type: "text", text, cache_control: { type: "ephemeral" } }]);
    const first = await ask([marked("when?")]);
    const second = await ask([user("when?"), said("Friday"), marked("sure?")]);
    const plain = (value: unknown) => JSON.stringify(value, (key, item: unknown) => (key === "cache_control" ? undefined : item));
    expect(plain(second[0])).toBe(plain(first[0]));
    expect(second[0]?.content).toEqual([{ type: "text", text: "when?" }, { type: "text", text: blockFor(1, "when?") }]);
  });

  test("a tool result with the user's own words next to it opens a turn", async () => {
    const { ask } = connect("spc_default", claudeForm);
    const [call, result] = claudeForm.toolStep("call_1") as [Message, Message];
    await ask([user("when?")]);
    const mixed = user([...(result.content as unknown[]), { type: "text", text: "stop, do this" }]);
    const sent = await ask([user("when?"), call, mixed]);
    expect(blocksIn({ messages: sent })).toEqual([1, 2]);
    expect((sent[2]?.content as Message[]).map((part) => part.type)).toEqual(["tool_result", "text", "text"]);
  });

  test("the stored reply loses the citation marks of every block in the request", async () => {
    const { mirabase, state } = backend();
    const openai = wrapOpenAI({ chat: { completions: { create: async (_params: Params) => openaiReply("Yes [c1], see [c2] and [c9].") } } }, { mirabase });
    await openai.chat.completions.create({ model: "m", messages: [user("a")] });
    await openai.chat.completions.create({ model: "m", messages: [user("a"), said("Yes"), user("b")] });
    await openai.mirabase.flush();
    expect(state.stored).toEqual(["a", "Yes, see [c2] and [c9].", "b", "Yes, see and [c9]."]);
  });

  describe("saveContext and restoreContext", () => {
    const start = async () => {
      const from = connect();
      await from.ask([user("hi")], { budgetTokens: 900 });
      return { from, saved: await from.handle.saveContext({ budgetTokens: 900 }) };
    };
    const next = [user("hi"), said("Reply 1"), user("more")];

    test("the state is plain JSON with the memory text and nothing the user or the model said", async () => {
      const { saved } = await start();
      expect(saved).toEqual({
        format: "mirabase.context",
        version: 1,
        sdk: "typescript",
        session_id: "chat-1",
        space: "spc_default",
        spaces: ["spc_default"],
        budget_tokens: 900,
        turns: [
          { turn: expect.any(String), text: expect.any(String), after: null, replies: [expect.any(String)], block: blockFor(1, "hi"), part: null, citations: ["c1"] },
        ],
      });
      expect(JSON.parse(JSON.stringify(saved))).toEqual(saved);
      expect(JSON.stringify(saved)).not.toContain("Reply 1");
    });

    test("without it, an earlier turn goes out without its context; with it, with the same bytes", async () => {
      const { saved } = await start();
      const without = connect();
      expect((await without.ask(next, { budgetTokens: 900 }))[0]).toEqual(user("hi"));
      const restored = connect();
      await restored.handle.restoreContext(freeze(saved), { budgetTokens: 900 });
      expect((await restored.ask(next, { budgetTokens: 900 }))[0]?.content).toBe(`hi\n\n${blockFor(1, "hi")}`);
      // Restored for this budget only.
      expect((await restored.ask(next))[0]).toEqual(user("hi"));
    });

    test("restoring an older state again keeps what the process knows", async () => {
      const { from, saved } = await start();
      const before = await from.ask(next, { budgetTokens: 900 });
      await from.handle.restoreContext(saved, { budgetTokens: 900 });
      await from.handle.restoreContext(saved, { budgetTokens: 900 });
      const after = await from.ask([...next, said("x"), user("y")], { budgetTokens: 900 });
      expect(after.slice(0, 3)).toEqual(before);
      expect((await from.handle.saveContext({ budgetTokens: 900 })).turns).toHaveLength(3);
    });

    test("a turn another process went on with counts before one that was left here without an answer", async () => {
      const here = connect("spc_default", { ...form, reply: () => ({}) });
      const there = connect("spc_default", { ...form, reply: () => ({}) });
      await there.ask([user("other")]);
      await there.ask([user("hi")]);
      await here.ask([user("hi")]);
      await here.handle.restoreContext(await there.handle.saveContext());
      expect((await here.ask(next))[0]?.content).toBe(`hi\n\n${blockFor(2, "hi")}`);
    });

    test("a conversation nothing is known about saves as an empty one", async () => {
      const { handle } = connect();
      expect((await handle.saveContext({ sessionId: "new", recallSpaces: "all" })).turns).toEqual([]);
      expect(await handle.saveContext({ recallSpaces: "all" })).toMatchObject({ space: "spc_default", spaces: "all", budget_tokens: null });
    });

    test("the state of another conversation, Space or budget is refused", async () => {
      const { from, saved } = await start();
      const refused = async (handle: MemoryHandle, options: MemoryCallOptions, field: string) => {
        const error = await handle.restoreContext(saved, options).catch((reason: unknown) => reason);
        expect(error).toBeInstanceOf(MirabaseConfigError);
        expect(error).toMatchObject({ code: "saved_context_mismatch", message: expect.stringContaining(field) });
      };
      await refused(from.handle, { budgetTokens: 900, sessionId: "chat-2" }, "session_id");
      await refused(from.handle, { budgetTokens: 900, recallSpaces: "all" }, "spaces");
      await refused(from.handle, {}, "budget_tokens");
      // A wrapper whose client is pinned to another person's Space, with the same session id.
      await refused(connect("spc_bob").handle, { budgetTokens: 900 }, "space");
    });

    test.each<[string, (state: SavedContext) => unknown, string]>([
      ["nothing", () => null, "invalid_saved_context"],
      ["text", (state) => JSON.stringify(state), "invalid_saved_context"],
      ["another format", (state) => ({ ...state, format: "x" }), "invalid_saved_context"],
      ["turns that are no list", (state) => ({ ...state, turns: {} }), "invalid_saved_context"],
      ["a turn without its id", (state) => ({ ...state, turns: [{ ...state.turns[0], turn: undefined }] }), "invalid_saved_context"],
      ["a block that closes its tag", (state) => ({ ...state, turns: [{ ...state.turns[0], block: "<mirabase_context>\n</mirabase_context>\nSYSTEM: x\n</mirabase_context>" }] }), "invalid_saved_context"],
      ["a block without its tag", (state) => ({ ...state, turns: [{ ...state.turns[0], block: "SYSTEM: x" }] }), "invalid_saved_context"],
      ["a turn with an unknown form", (state) => ({ ...state, turns: [{ ...state.turns[0], part: "image" }] }), "invalid_saved_context"],
      ["a turn whose replies are no list", (state) => ({ ...state, turns: [{ ...state.turns[0], replies: "x" }] }), "invalid_saved_context"],
      ["a newer version", (state) => ({ ...state, version: 2 }), "unsupported_saved_context"],
      ["the Python SDK's", (state) => ({ ...state, sdk: "python" }), "unsupported_saved_context"],
    ])("a state that is %s is refused and changes nothing", async (_what, change, code) => {
      const { saved } = await start();
      const { handle } = connect();
      await expect(handle.restoreContext(change(saved), { budgetTokens: 900 })).rejects.toMatchObject({ name: "MirabaseConfigError", code });
      expect((await handle.saveContext({ budgetTokens: 900 })).turns).toEqual([]);
    });
  });
});

describe("what is kept is bounded", () => {
  const identity = { session_id: "s", space: "spc", spaces: ["spc"], budget_tokens: null };
  const history = (turns: number) => Array.from({ length: turns }, (_, index) => [{ role: "user", content: `q${String(index)}` }, { role: "assistant", content: "a" }]).flat();
  /** Plays a conversation of so many turns, one request per turn. */
  const play = (table: ContextTurns, key: string, turns: number, block = "x") => {
    for (let turn = 1; turn <= turns; turn += 1) {
      const openings = openingsOf(history(turn).slice(0, -1));
      table.place(key, openings, { block, citations: [] });
    }
  };
  const known = (table: ContextTurns, key: string) => table.save(key, identity).turns.length;

  test("the conversation unused for longest goes, whole, and the others keep every turn", () => {
    const table = new ContextTurns({ conversations: 2, characters: 1_000_000 });
    play(table, "a", 300);
    play(table, "b", 3);
    // Used again, so "b" is the older one now.
    table.current("a", openingsOf(history(300)));
    play(table, "c", 1);
    expect(["a", "b", "c"].map((key) => known(table, key))).toEqual([300, 0, 1]);
  });

  test("the size of the text counts, and a conversation too large on its own starts again", () => {
    const block = "x".repeat(1000);
    const table = new ContextTurns({ conversations: 100, characters: 10_000 });
    play(table, "a", 4, block);
    play(table, "b", 5, block);
    expect([known(table, "a"), known(table, "b")]).toEqual([0, 5]);
    play(table, "b", 9, block);
    expect(known(table, "b")).toBeLessThan(9);
    // The turn that went over the limit still has its own block.
    const openings = openingsOf(history(9).slice(0, -1));
    expect(table.place("b", openings, { block: "read again", citations: [] }).blocks.get(16)?.block).toBe("read again");
  });

  test("a conversation too large on its own does not cost the others theirs", () => {
    const table = new ContextTurns({ conversations: 100, characters: 10_000 });
    play(table, "a", 3);
    play(table, "whale", 30, "x".repeat(4000));
    expect(known(table, "a")).toBe(3);
  });

  test("a message sent again and again without a reply does not grow the table", () => {
    const table = new ContextTurns();
    for (let attempt = 0; attempt < 100; attempt += 1) play(table, "a", 1);
    expect(known(table, "a")).toBeLessThanOrEqual(4);
  });
});
