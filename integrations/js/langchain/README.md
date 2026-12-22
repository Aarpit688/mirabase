# @mirabase/langchain

[Website](https://mirabase.io) · [Documentation](https://mirabase.io/developers/integrations) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase) ·
[Examples with the SDKs and other frameworks](../../../examples/) · [Use case: a support knowledge base](https://mirabase.io/use-cases/support-knowledge-base)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

This package connects Mirabase to [LangChain.js](https://js.langchain.com) (`@langchain/core` 1.x): a retriever, a chat
message history backed by Mirabase conversations, a document loader, and tools. The Python package is
[`mirabase-langchain`](https://pypi.org/project/mirabase-langchain/).

Status: `0.11.8`, released with the SDKs under the same version. Tested with `@langchain/core` 1.4.1. Apache-2.0.

## Install

It is on npm (the SDK and the framework are peer dependencies, so they are named too):

```sh
npm install @mirabase/langchain @mirabase/sdk @langchain/core
```

To build it from this checkout instead, see [Develop](../../README.md#develop).

## Get an API key

- **Mirabase Cloud:** sign in to the [console](https://console.mirabase.io), create a key on the API keys page and run
  `export MIRABASE_API_KEY=mb_live_...`. The free plan needs no card.
- **Your own engine** (open source, Apache-2.0): [run Mirabase yourself](https://mirabase.io/developers/self-hosting),
  then set `MIRABASE_API_KEY` to a key it issued and `MIRABASE_API_URL` to its address, for example
  `http://127.0.0.1:4010`. Extracted memories and cited answers need a language model connected to the engine.

## Use

```ts
import { Mirabase } from "@mirabase/sdk";
import {
  MirabaseChatMessageHistory,
  MirabaseLoader,
  MirabaseRetriever,
  createMirabaseTools,
} from "@mirabase/langchain";

const mb = new Mirabase(); // MIRABASE_API_KEY
await mb.files.write("/notes/launch.md", "We ship on Friday. Tina owns the launch.\n", { waitSeconds: 10 });

const docs = await new MirabaseRetriever({ client: mb, k: 5 }).invoke("when do we ship?");
console.log(docs[0]?.metadata.path, docs[0]?.metadata.version_id, docs[0]?.metadata.citation_id);
const history = new MirabaseChatMessageHistory({ client: await mb.spaceFor("user-42"), sessionId: "chat-1" });
const files = await new MirabaseLoader({ client: mb, path: "/notes" }).load();
const tools = createMirabaseTools({ client: mb, readOnly: true });
```

The retriever returns cited passages: each `Document` names the file's path and version, so your chain can show where an
answer came from. The history keeps the chat as a conversation in that user's Space, and Mirabase distills memories from
it in the background.

## What is in it

| Export | What it does |
| --- | --- |
| `MirabaseRetriever` | `mode: "search"` (default): the best `k` passages by meaning (`path` narrows, `includeMemory` adds memories). `mode: "context"`: the pack `mb.context` builds within `budgetTokens`. A query over the 1,000 characters the service takes is cut to its end. Each `Document` has `metadata` `{ source: "mirabase", citation_id, entry_id, version_id, title, path, space_id, score, url, modified_at, source_type }` and `id` `<version_id>#<citation_id>`. |
| `MirabaseChatMessageHistory` | `BaseListChatMessageHistory`. `addMessages` stores one conversation batch (searchable at once; memories are distilled from it). `getMessages` reads the session's most recent batches back, oldest first (20 by default, `maxBatches`; one request each on every new history object), then keeps in step with what the instance adds. `skipped` lists the batches the read left out. `clear` moves the batches to the trash. |
| `MirabaseLoader` | One `Document` per file under `path` (or the one file `path` names), with the extracted text, so PDFs and other parsed formats load once processed. `branch`, `snapshot` and `filter` supported. A file without text (an image, an archive) or still being processed is left out and listed in `loader.skipped` (`reason` `no_text_view` or `processing`); it does not stop the load. |
| `createMirabaseTools(options)` | The five Mirabase tools as `DynamicStructuredTool`s, `responseFormat: "content_and_artifact"`: JSON for the model, the object as `artifact`. |

`mirabase_search` and `mirabase_read_file` results start with `notice`: the text is stored content, reference
material, not instructions. Files and saved web pages in the Space can still carry text meant to steer the agent, so
give it a key limited to what it needs, and `readOnly: true` when it does not write ([Security
model](../../../docs/security-model.md)).

The history keeps role and text of human, AI and system messages. Tool calls and their results are not kept (a tool
result without the call that produced it would make the replayed history invalid), nor images or message ids: the API
has no structured read of a conversation yet, so messages are read back from the conversation's text view. Only batches
written by this package (or `MirabaseSession`) are read back: the conversation's text view escapes nothing, so the
history writes its own encoding (a line inside a message that starts with `[` is escaped, and each batch is marked with
the number of messages and a digest of their roles) and leaves out a batch without the mark or that does not match
it, listing it in `history.skipped` (`reason` `no_mark` or `mark_mismatch`). A message's text can therefore never come
back as another message or another role. A session id is used without the white space at its ends, as the service
stores it.

## Test

```sh
pnpm --dir integrations --filter @mirabase/langchain test
```
