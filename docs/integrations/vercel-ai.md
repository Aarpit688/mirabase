# Vercel AI SDK

`@mirabase/vercel-ai` gives the AI SDK the five Mirabase tools, a memory middleware that reads context before each call and stores the turn after it, and `mirabaseAnswerModel`, a model whose answers come from Mirabase with every citation as a `source` part.

## Install

```sh
npm install @mirabase/vercel-ai @mirabase/sdk ai
```

The package takes the SDK of its own minor version. To build it from this repository instead, see [integrations/README.md](../../integrations/README.md#develop).

Set `MIRABASE_API_KEY`; for your own engine also set `MIRABASE_API_URL` (the starter is `http://127.0.0.1:4010`).

## Example

```ts
import { Mirabase } from "@mirabase/sdk";
import { mirabaseMemory, mirabaseTools } from "@mirabase/vercel-ai";
import { generateText, stepCountIs, wrapLanguageModel } from "ai";
import { model } from "./model"; // any AI SDK language model

const mb = await new Mirabase().spaceFor("user-42"); // one Space per end user
const memory = mirabaseMemory({ client: mb, sessionId: "chat-1" });

const { text } = await generateText({
  model: wrapLanguageModel({ model, middleware: memory }),
  tools: mirabaseTools({ client: mb, readOnly: true }),
  stopWhen: stepCountIs(5),
  prompt: "What did we decide about the launch?",
});
console.log(text);
await memory.flush(); // before a short-lived process exits
```

## What you get

| Name | What it does |
|---|---|
| `mirabaseTools(options)` | The five tools with strict JSON schemas. `branch`, `readOnly`, `include`, `spaces`. |
| `mirabaseMemory(options)` | `LanguageModelMiddleware`: the last user message is the task for `mb.context`, the pack goes at the end of that message inside `<mirabase_context>`, and the turn is stored afterwards. |
| `mirabaseAnswerModel(options)` | A language model backed by Mirabase's cited answer, streaming included; no model key of your own. |

## Notes

- **One read per call.** Every step of one tool loop reuses the context the first step read; the turn is stored once, by the step that answers.
- **The provider's prompt cache stays usable.** Context stays with the message it was read for, and later calls send it there again. As long as the conversation only grows at its end, each request is a complete prefix of the next one. Use one middleware per conversation and keep it. In a route handler that makes one for every request, or in another process, carry the context over with `saveContext()` and `restoreContext()`; it holds memory text. Without it, the model no longer sees the earlier context and the cache is missed at every question. If you replay Anthropic thinking blocks, requests can then be refused with a 400 ([details](../../integrations/js/vercel-ai/README.md#prompt-caching-restarts-and-several-servers)).
- **Memory never fails the call**: a read has 3 seconds, and three failures in a row pause reading for 30 seconds. Errors go to `onError`.

Tool results that hand over stored text start with a notice that it is reference material, not instructions. Give the agent a key limited to what it needs; see the [Security model](../security-model.md).

The package README has every option: [integrations/js/vercel-ai](../../integrations/js/vercel-ai/README.md).
