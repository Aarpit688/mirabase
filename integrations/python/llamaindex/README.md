# mirabase-llamaindex

[Website](https://mirabase.io) · [Documentation](https://mirabase.io/developers/integrations#llamaindex) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase) ·
[Example: a research assistant](../../../examples/research-assistant/) · [Use case: a support knowledge base](https://mirabase.io/use-cases/support-knowledge-base)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

This package connects Mirabase to [LlamaIndex](https://docs.llamaindex.ai) (`llama-index-core` 0.14): a retriever, a
query engine that answers with citations, a reader, a long-term memory block for `Memory` and five agent tools.

Status: `0.11.8`, released with the SDKs under the same version. Tested with `llama-index-core` 0.14.26 on Python 3.13. Apache-2.0.

## Install

It is on PyPI:

```sh
pip install mirabase-llamaindex
```

On Debian, Ubuntu or Homebrew Python, `pip install` outside a virtual environment is refused (PEP 668): run `python3 -m venv .venv && . .venv/bin/activate` first.

To build it from this checkout instead, see [Develop](../../README.md#develop).

## Get an API key

- **Mirabase Cloud:** sign in to the [console](https://console.mirabase.io), create a key in Agents and run
  `export MIRABASE_API_KEY=mb_live_...`. The free plan needs no card.
- **Your own engine** (open source, Apache-2.0): [run Mirabase yourself](https://mirabase.io/developers/self-hosting),
  then set `MIRABASE_API_KEY` to a key it issued and `MIRABASE_API_URL` to its address, for example
  `http://127.0.0.1:4010`. Extracted memories and cited answers need a language model connected to the engine.

## Use

```python
from mirabase import Mirabase
from mirabase_llamaindex import MirabaseQueryEngine, MirabaseReader, MirabaseRetriever

mb = Mirabase()  # MIRABASE_API_KEY
mb.files.write("/notes/launch.md", "We ship on Friday. Tina owns the launch.\n", wait_seconds=10)

response = MirabaseQueryEngine(client=mb).query("When do we ship?")
print(response, response.metadata["status"], [n.node.metadata["path"] for n in response.source_nodes])
nodes = MirabaseRetriever(mb, similarity_top_k=5).retrieve("launch owner")
documents = MirabaseReader(mb).load_data(path="/notes")
```

The answer cites its passages as `[c1]`, and `source_nodes` name the file path and version behind each one. When your files
do not say, `status` is `abstained` and the engine does not guess.

### Long-term memory for an agent

```python
from llama_index.core.storage.chat_store.base_db import MessageStatus
from mirabase_llamaindex import MirabaseMemory, MirabaseMemoryBlock

block = MirabaseMemoryBlock(mb.space_for("user-42"))  # one Space per end user
memory = MirabaseMemory.from_defaults(session_id="chat-1", token_limit=40000, memory_blocks=[block])
response = await agent.run("What should I cook tonight?", memory=memory)
```

**`MirabaseMemory` is LlamaIndex's `Memory` that keeps the provider's prompt cache working.** A provider caches a
request as a prefix. A plain `Memory` puts the context in the system message, where it changes with every question, so
with every question the provider reads the whole conversation anew. `MirabaseMemory` puts it at the end of the user message it was read
for, and puts the same text back there in every later request. What to know:

- Earlier context stays in the request. All of it together gets `token_limit * (1 - chat_history_token_ratio)` tokens
  (9,000 with LlamaIndex's defaults); when it passes that, all but the newest is dropped, and the cache is missed. A
  context may take 4,000 tokens unless you set `budget_tokens`, so with full ones the defaults have room for two, and
  this happens at every second question. Raise `token_limit` to what your model can take, or lower `budget_tokens`.
- When `Memory` flushes old messages, the request starts at another message, and the cache is missed.
- The context is kept in the `MirabaseMemory` object, and there is no way to save it yet. Use one object per
  conversation and keep it. After a restart, or with a new object for every request, earlier messages go out without it,
  and the cache is missed.
- In all three cases a model call can fail if you replay Anthropic `thinking` blocks: Anthropic documents that its newer
  models refuse a request with a 400 when anything before a thinking block has changed, and all later ones too, until you
  remove those blocks or set `thinking.block_binding.prefix_mismatch_behavior` to `"drop_block"` (a beta).
- Anthropic caches only up to the `cache_control` breakpoints you set yourself.
- Deleting a memory changes what later questions find. The text that was sent before stays in the object until it is
  dropped or you call `memory.reset()`.
- Chat engines that store the question only after the answer (`ContextChatEngine`, `CondensePlusContextChatEngine`) get
  the context as a separate user message before the question. It moves into the question's message in the next request,
  so what is cached then ends just before that question.
- With a plain `Memory`, set `insert_method="user"`: the system message stays the same, but the context of earlier
  questions is not put back, so the cache still ends at the previous question.

**Only messages that `Memory` flushes reach Mirabase.** LlamaIndex hands a memory block the messages it pushes out
of its short-term buffer, which happens when the buffer passes `token_limit * chat_history_token_ratio` tokens. A
short chat may never pass it, and whatever is still in the buffer when the process ends is lost to long-term memory.
Hand it over yourself at the end of a session:

```python
remaining = await memory.aget_all(status=MessageStatus.ACTIVE)  # still in the short-term buffer
await block.aput(remaining, session_id=memory.session_id)
```

Reading needs no flush: the first `memory.get()` / `aget()` after a new user message asks Mirabase for its context (a
plain `Memory` asks at every agent step), so a fresh process with an empty buffer recalls what earlier sessions
stored, once Mirabase has processed it. [examples/memory_chat.py](examples/memory_chat.py) runs both halves:

```sh
uv run --python 3.13 python examples/memory_chat.py session ada                      # chat, flush, hand over
uv run --python 3.13 python examples/memory_chat.py recall ada "What should I cook?"  # fresh process, new session
```

## What is in it

| Name | What it does |
| --- | --- |
| `mirabase_tools(mb)` | Five LlamaIndex `FunctionTool`s to search, answer with citations, read, write and list files. Pass `read_only=True` to omit writes or `include=["mirabase_search", "mirabase_answer"]` to select tools by name. |
| `MirabaseRetriever` | `BaseRetriever`. Nodes are cited passages with `score`; `metadata` has `path`, `title`, `citation_id`, `entry_id`, `version_id`. The LLM sees the path and citation id, not the internal ids; the embedder sees neither. `mode="context"` uses `mb.context`; `path` and `filter` (Mirabase's retrieval filter, such as `{"metadata": {"kind": "paper"}}`) narrow it. Plug it into `RetrieverQueryEngine` to answer with your own LLM. |
| `MirabaseQueryEngine` | `CustomQueryEngine` on Mirabase's answer endpoint: the text cites `[c1]`, `source_nodes` are the cited passages, `metadata["status"]` is `abstained` (with `reason`) when the files do not say. `filter` narrows the evidence. No LLM of your own needed. |
| `MirabaseMemory` | LlamaIndex's `Memory` with the context of its `MirabaseMemoryBlock` at the end of the user message it was read for, in every request (see above). Same arguments and `from_defaults`; other blocks go where `insert_method` says. |
| `MirabaseMemoryBlock` | `BaseMemoryBlock[str]` for `Memory` ([memory docs](https://developers.llamaindex.ai/python/framework/module_guides/deploying/agents/memory/)). Reading: the latest message (`recent_messages`, default 1) is the task for `mb.context`; the pack comes back as a `<mirabase_context>` block (every `<` inside escaped) that `MirabaseMemory` puts at the end of that message. Writing: `Memory` hands a block only the messages it flushes out of its short-term buffer (see above for the end of a session); they are stored as one Mirabase conversation under `Memory`'s session id, and Mirabase distills memories from them (`redact_secrets` on by default, `memory_instructions`). A failed or slow read (`recall_timeout`, 3 s) gives no context and a failed write is logged: memory never breaks the agent. Three failed reads in a row pause reading for 30 s. |
| `MirabaseReader` | `BaseReader`: one `Document` per file (extracted text; `id_` is the version id). `branch`, `snapshot`, `filter`. A file without text (an image, an archive) or still being processed is left out and listed in `reader.skipped` (`reason` `no_text_view` or `processing`); it does not stop the load. |

## Test

```sh
cd integrations/python/llamaindex && uv run --python 3.13 pytest
```
