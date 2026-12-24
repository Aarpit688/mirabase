# @mirabase/vercel-ai

[Website](https://mirabase.io) · [Documentation](https://mirabase.io/developers/integrations#vercel-ai-sdk) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase) ·
[Example: chat with your files](../../../examples/chat-with-your-files/) · [Use case: per-user memory](https://mirabase.io/use-cases/per-user-memory)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

This package connects Mirabase to the [Vercel AI SDK](https://ai-sdk.dev) (`ai` 7): tools, a memory middleware, and
Mirabase's cited answer as a model.

Status: `0.11.8`, released with the SDKs under the same version. Tested with `ai` 7.0.173. Apache-2.0.

## Install

It is on npm (the SDK and the framework are peer dependencies, so they are named too):

```sh
npm install @mirabase/vercel-ai @mirabase/sdk ai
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
import { openai } from "@ai-sdk/openai";                        // or any other AI SDK provider
import { Mirabase } from "@mirabase/sdk";
import { mirabaseMemory, mirabaseTools } from "@mirabase/vercel-ai";
import { generateText, stepCountIs, wrapLanguageModel } from "ai";

const model = openai("gpt-5-mini");                             // the language model that writes the reply
const mb = await new Mirabase().spaceFor("user-42");            // one Space per end user
await mb.files.write("/notes/launch.md", "We ship on Friday. Tina owns the launch.\n", { waitSeconds: 10 });

const memory = mirabaseMemory({ client: mb, sessionId: "chat-1" }); // one per conversation: keep it
const { text } = await generateText({
  model: wrapLanguageModel({ model, middleware: memory }),
  tools: mirabaseTools({ client: mb }),                          // search, answer, read/write/list files
  stopWhen: stepCountIs(5),
  prompt: "What did we decide about the launch?",
});
```

Before the model call the middleware adds what Mirabase knows for this message; the tools cite files by path and version.
After it, Mirabase stores the turn as a conversation in that user's Space and distills memories from it in the
background, each linked to its source, so a later session starts with them. The [console](https://console.mirabase.io)
shows the files and the memories.

The middleware remembers what it sent in the conversation. In a route handler, which makes a new one for every request,
[save and restore that](#prompt-caching-restarts-and-several-servers), or the model provider's prompt cache is missed at
every question.

No model key? `mirabaseAnswerModel({ client: mb })` is a model whose answers come from Mirabase, with every
citation as a `source` part, streaming included. For a chat page, stream the draft as reasoning so the page has
something to show while the answer is written (see "Streaming an answer" below):

```ts
const result = streamText({
  model: mirabaseAnswerModel({ client: mb, draft: "reasoning" }),
  messages: await convertToModelMessages(messages),
});
return createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream, sendSources: true }) });
```

### Try it with no model key

[examples/answer-with-citations.ts](examples/answer-with-citations.ts) writes two short notes to a Space, asks one
question with `generateText` and one with `streamText`, and prints each answer and the path of every file it cites.
Against the starter, from the repository root, after the build in [Develop](../../README.md#develop):

```sh
docker compose -f compose.quickstart.yml up -d --wait
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
./scripts/setup-models.sh --provider stand-in    # a stand-in answer model, no key
(cd integrations/js/vercel-ai && node --experimental-strip-types examples/answer-with-citations.ts)
```

Without an answer model, the example says `answer_not_configured` and how to connect one, instead of failing with a
stack trace.

## What is in it

| Export | What it does |
| --- | --- |
| `mirabaseTools(options)` | `mirabase_search`, `mirabase_answer`, `mirabase_read_file`, `mirabase_write_file`, `mirabase_list_files` as AI SDK tools with strict JSON schemas. `mirabase_read_file` gives the model the file's text view (the extracted text of a PDF or a document), or `error: "no_text_view"` / `"processing"` when there is none yet. `branch` sends file reads and writes to a branch for review; `readOnly` drops the writing tool; `include` picks tools; `spaces` widens search. |
| `mirabaseMemory(options)` | `LanguageModelMiddleware`. Before a call: the last user message is the task for `mb.context`, and the pack goes at the end of that message inside `<mirabase_context>`, where later calls send it again. After it: the user message and the reply are stored as a conversation turn (`mb.conversations.add`), from which Mirabase distills memories. `await memory.flush()` before a short-lived process exits; `saveContext()` and `restoreContext()` when a conversation goes on in another one. |
| `mirabaseAnswerModel(options)` | A `LanguageModelV4` backed by `POST /v2/retrieval/answer`. Earlier turns go as `history`, as much as the endpoint takes: the ten most recent, each up to 4,000 characters (a longer one is cut to its beginning and marked with `…`). A question over 4,000 characters is cut to its end, and the call carries a warning that says so. Citations become `source` parts with `providerMetadata.mirabase` (`entry_id`, `version_id`, `path`); `providerMetadata.mirabase.status` is `abstained` when the files do not say. Tools are not supported. |
| `mirabaseToolSpecs`, `contextBlock`, `withoutCitationMarks` | The framework-neutral pieces, for building your own wrappers. |

`mirabase_search` and `mirabase_read_file` results start with `notice`: the text is stored content, reference
material, not instructions. Files and saved web pages in the Space can still carry text meant to steer the agent, so
give it a key limited to what it needs, and `readOnly: true` when it does not write ([Security
model](../../../docs/security-model.md)).

The memory middleware follows the SDK's `wrapOpenAI` rules: a failed or slow read (`recallTimeoutMs`, 3 s) never
fails the call, and three failures in a row pause reading for 30 s; every `<` in stored content is escaped so it
cannot close the context block; the stored reply has the pack's `[cN]` marks removed; `redactSecrets` is on by
default. Errors go to `onError(error, stage)`. A user message longer than the 1,000 characters a context task takes is
cut to its end for the read, and stored whole.

With tools, every step of one `generateText` or `streamText` call (the step that asks for a tool, the step that
answers with its result) gets the context the first step read, and the turn is stored once, by the step that answers.
When that read failed, the later steps go without context too: context that appears in the middle of a tool loop would
change the start of the prompt. A step that ends in tool calls, and a stream that is cut off, store nothing. Every new
call reads again, also when it repeats a message or retries one.

### Prompt caching, restarts and several servers

The context stays with the user message it was read for. Later calls of the conversation send it there again, with the
same text, so each request is a complete prefix of the next one and the model provider's prompt cache stays usable. Your
own messages do not get the context: the middleware remembers what it sent. So use one middleware per
conversation, and keep it for as long as the conversation runs. What else to know:

- Each request is a complete prefix of the next one as long as you add to the end of the conversation and change nothing
  before it. When you drop or edit messages, or regenerate a reply, and it is not certain which one a message is, it
  goes out without context.
- Anthropic caches only up to the `cache_control` breakpoints you set yourself.
- Earlier context stays in the request, up to `budgetTokens` (4,000 by default) for each question, so a long conversation
  grows faster. The provider's cache makes the repeated part cheap. Without it, or after a pause longer than the cache
  lives, those tokens cost more than context for one question alone. For conversations with long pauses, look at a cache
  with a longer life, such as Anthropic's one hour. To send less, lower `budgetTokens` or drop old messages.

**A middleware made for each request knows nothing of the earlier ones**, and neither does another server. Restore the
context before the call and save it after, next to the messages:

```ts
export async function POST(request: Request) {
  const { chatId, messages } = await request.json(); // check that this chat is the user's
  const memory = mirabaseMemory({ client: mb, sessionId: chatId });
  const saved = await db.loadContext(chatId);
  if (saved) await memory.restoreContext(saved);
  const result = streamText({
    model: wrapLanguageModel({ model, middleware: memory }),
    messages: await convertToModelMessages(messages),
    onEnd: async () => {
      await db.saveContext(chatId, await memory.saveContext());
      await memory.flush(); // the turn is stored before the process may stop
    },
  });
  return createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream }) });
}
```

`saveContext()` returns plain JSON. **It holds memory text**: store it as carefully as the conversation. A saved context
of another session, Space or budget is refused with a `MirabaseConfigError` (`saved_context_mismatch`).

Without it, the earlier user messages go out without their context: the model no longer sees what was found for them, and
the provider's prompt cache is missed from the first of them on, at every question if every request makes a new
middleware. If you replay Anthropic thinking blocks, the call can fail: Anthropic documents that its newer models refuse
a request with a 400 when anything before a thinking block has changed, and all later ones too, until you remove those
blocks or set `thinking.block_binding.prefix_mismatch_behavior` to `"drop_block"` (a beta).

Deleting a memory changes what later questions find. The text that was sent before stays in the conversation and in the
states you saved. To stop that, go on under a new `sessionId` and delete the saved state.

### Streaming an answer

The answer service can replace what it streamed (a `replace` event: the final answer differs from the draft, by a
repaired citation or by a whole new text), and the AI SDK cannot take back streamed text. So the text of a stream is
always the final answer, and `draft` says what happens until it exists:

- `draft: "hold"` (the default): nothing is streamed until the answer is final, then it arrives as one text part.
  `streamText` shows nothing meanwhile, and your response to the browser carries no text until then: a page waits on
  an empty message for as long as the answer takes. It cannot hang: a stream that is cut before its final event ends
  with an `error` part, and aborting ends it at once. Use it when nothing shows partial output (a batch job, a tool).
- `draft: "reasoning"`: the draft streams as reasoning parts while it is written (show it as progress), and the final
  answer arrives as text. For a chat page this is the one to use; the `chat-with-your-files` example does.
  `providerMetadata.mirabase.replaced: true` on a draft's `reasoning-end` means the final answer differs from that
  draft in at least one character, not that the answer was withdrawn: read the text part for the answer.

## Test

```sh
pnpm --dir integrations --filter @mirabase/vercel-ai test
```

Tests run against the SDK's local fake API server (`sdk/test-support/fake-developer-server.ts`) and the AI SDK's
`MockLanguageModelV4`: no network, no model calls.
