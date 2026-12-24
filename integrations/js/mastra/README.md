# @mirabase/mastra

[Website](https://mirabase.io) · [Documentation](https://mirabase.io/developers/integrations) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase) ·
[Examples with the SDKs and other frameworks](../../../examples/) · [Use case: per-user memory](https://mirabase.io/use-cases/per-user-memory)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

This package connects Mirabase to [Mastra](https://mastra.ai) (`@mastra/core` 1.x): tools that search, answer from, read
and write files, and a memory processor that adds context before each model call and stores the turn after it.

Status: `0.11.8`, released with the SDKs under the same version. Tested with `@mastra/core` 1.83.0. Apache-2.0.

## Install

It is on npm (the SDK and the framework are peer dependencies, so they are named too):

```sh
npm install @mirabase/mastra @mirabase/sdk @mastra/core zod
```

To build it from this checkout instead, see [Develop](../../README.md#develop).

## Get an API key

- **Mirabase Cloud:** sign in to the [console](https://console.mirabase.io), create a key in Agents and run
  `export MIRABASE_API_KEY=mb_live_...`. The free plan needs no card.
- **Your own engine** (open source, Apache-2.0): [run Mirabase yourself](https://mirabase.io/developers/self-hosting),
  then set `MIRABASE_API_KEY` to a key it issued and `MIRABASE_API_URL` to its address, for example
  `http://127.0.0.1:4010`. Extracted memories and cited answers need a language model connected to the engine.

## Use

```ts
import { Agent } from "@mastra/core/agent";
import { Mirabase } from "@mirabase/sdk";
import { mirabaseMemory, mirabaseTools } from "@mirabase/mastra";

const mb = await new Mirabase().spaceFor("user-42"); // one Space per end user
await mb.remember("The user is vegetarian.", { waitSeconds: 10 });

const memory = mirabaseMemory({ client: mb, sessionId: "chat-1" }); // one per conversation: keep it
const agent = new Agent({
  id: "assistant",
  name: "Assistant",
  instructions: "Be brief.",
  model, // the language model you use with Mastra
  tools: mirabaseTools({ client: mb }),
  inputProcessors: [memory],
  outputProcessors: [memory],
});
const { text } = await agent.generate("What should I cook tonight?");
```

Before the model call the processor adds what Mirabase knows for this message; the tools cite files by path and version.
After it, Mirabase stores the turn as a conversation in that user's Space and distills memories from it in the
background, each linked to its source, so a later session starts with them. The [console](https://console.mirabase.io)
shows the files and the memories.

The processor remembers what it sent in the conversation. If you make a new one for every request,
[save and restore that](#prompt-caching-restarts-and-several-servers), or the model provider's prompt cache is missed at
every question.

## What is in it

| Export | What it does |
| --- | --- |
| `mirabaseTools(options)` | The five Mirabase tools as `createTool` tools with Zod input schemas. |
| `MirabaseMemoryProcessor` / `mirabaseMemory(options)` | A Mastra `Processor`. `processLLMRequest` adds the Mirabase context pack at the end of the user message it was read for, only in the request to the model; `processOutputResult` stores the user message and the reply as a conversation turn. Same rules as the Vercel AI middleware: never fails the call, `<` escaped in the context block, citation marks removed from the stored reply, `flush()`. |

`mirabase_search` and `mirabase_read_file` results start with `notice`: the text is stored content, reference
material, not instructions. Files and saved web pages in the Space can still carry text meant to steer the agent, so
give it a key limited to what it needs, and `readOnly: true` when it does not write ([Security
model](../../../docs/security-model.md)).

Mastra's own `Memory` (threads, semantic recall, working memory) runs on a storage adapter; this processor is the
documented way to put an external memory in front of a model and does not replace Mastra threads. Use both if you
want Mastra's thread history and Mirabase's long-term memory.

### Prompt caching, restarts and several servers

The context stays with the user message it was read for. Later calls of the conversation send it there again, with the
same text, so each request is a complete prefix of the next one and the model provider's prompt cache stays usable. Your
own messages do not get the context, and neither do the messages Mastra keeps in its threads: the processor remembers what it sent. So use one processor per
conversation, and keep it for as long as the conversation runs. What else to know:

- Each request is a complete prefix of the next one as long as you add to the end of the conversation and change nothing
  before it. When you drop or edit messages, or regenerate a reply, and it is not certain which one a message is, it
  goes out without context.
- Anthropic caches only up to the `cache_control` breakpoints you set yourself.
- Earlier context stays in the request, up to `budgetTokens` (4,000 by default) for each question, so a long conversation
  grows faster. The provider's cache makes the repeated part cheap. Without it, or after a pause longer than the cache
  lives, those tokens cost more than context for one question alone. For conversations with long pauses, look at a cache
  with a longer life, such as Anthropic's one hour. To send less, lower `budgetTokens` or drop old messages.

**A processor made for each request knows nothing of the earlier ones**, and neither does another server. Restore the
context before the call and save it after, next to the messages:

```ts
const memory = mirabaseMemory({ client: mb, sessionId: chatId });
const saved = await db.loadContext(chatId);
if (saved) await memory.restoreContext(saved);
// ... the agent's call, with this processor as input and output processor ...
await db.saveContext(chatId, await memory.saveContext());
```

`saveContext()` returns plain JSON. **It holds memory text**: store it as carefully as the conversation. A saved context
of another session, Space or budget is refused with a `MirabaseConfigError` (`saved_context_mismatch`).

Without it, the earlier user messages go out without their context: the model no longer sees what was found for them, and
the provider's prompt cache is missed from the first of them on, at every question if every request makes a new
processor. If you replay Anthropic thinking blocks, the call can fail: Anthropic documents that its newer models refuse
a request with a 400 when anything before a thinking block has changed, and all later ones too, until you remove those
blocks or set `thinking.block_binding.prefix_mismatch_behavior` to `"drop_block"` (a beta).

Deleting a memory changes what later questions find. The text that was sent before stays in the conversation and in the
states you saved. To stop that, go on under a new `sessionId` and delete the saved state.

`generateLegacy()` and `streamLegacy()` (models of AI SDK 4) have no such step. There the context is a system message, it
changes with every question, and turns are not stored.

## Test

```sh
pnpm --dir integrations --filter @mirabase/mastra test
```

The tests run a real Mastra `Agent` on the AI SDK's `MockLanguageModelV3`: no network, no model calls.
