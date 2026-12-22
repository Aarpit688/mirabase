# LlamaIndex

`mirabase-llamaindex` gives LlamaIndex a retriever of cited passages, a query engine on Mirabase's cited answer (it abstains when the files do not say), a reader that loads files as `Document`s, and `MirabaseMemoryBlock`, a long-term memory block for `Memory`.

## Install

```sh
pip install mirabase-llamaindex
```

On Debian, Ubuntu or Homebrew Python, `pip install` outside a virtual environment is refused (PEP 668): run `python3 -m venv .venv && . .venv/bin/activate` first.

The package takes the SDK of its own minor version. To build it from this repository instead, see [integrations/README.md](../../integrations/README.md#develop).

Set `MIRABASE_API_KEY`; for your own engine also set `MIRABASE_API_URL` (the starter is `http://127.0.0.1:4010`).

## Example

```python
import asyncio

from llama_index.core.memory import Memory
from mirabase import Mirabase
from mirabase_llamaindex import MirabaseMemoryBlock, MirabaseQueryEngine, MirabaseRetriever

mb = Mirabase().space_for("user-42")  # one Space per end user

response = MirabaseQueryEngine(client=mb).query("When do we ship?")
print(response, response.metadata["status"], [n.node.metadata["path"] for n in response.source_nodes])

nodes = MirabaseRetriever(mb, similarity_top_k=5).retrieve("launch owner")

block = MirabaseMemoryBlock(mb)
memory = Memory.from_defaults(session_id="chat-1", token_limit=40000, memory_blocks=[block])
print(asyncio.run(memory.aget()))  # the messages, with Mirabase's context in the system message
```

## Tools for agents

Pass the tools to a `FunctionAgent` or `ReActAgent`. Each tool returns JSON text. To let an agent consult files without
changing them, omit the write tool and use a read-only key.

```python
from mirabase_llamaindex import mirabase_tools

tools = mirabase_tools(mb, read_only=True)
```

## What you get

| Name | What it does |
|---|---|
| `mirabase_tools(mb)` | Five LlamaIndex `FunctionTool`s to search, answer with citations, read, write and list files. Pass `read_only=True` to omit writes or `include=["mirabase_search", "mirabase_answer"]` to select tools by name. |
| `MirabaseRetriever` | `BaseRetriever` of cited passages; `metadata` has `path`, `citation_id`, `version_id`. `mode="context"` uses the context pack. |
| `MirabaseQueryEngine` | Cited answers; `metadata["status"]` is `abstained` when the files do not say. |
| `MirabaseReader` | One `Document` per file, from its extracted text. |
| `MirabaseMemoryBlock` | Reads context for the latest message; stores the messages `Memory` flushes as one conversation. |

## Notes

- **Only flushed messages reach Mirabase.** `Memory` hands a block the messages it pushes out of its short-term buffer; at the end of a session, hand over the rest with `block.aput(...)`.

Tool results that hand over stored text start with a notice that it is reference material, not instructions. Give the agent a key limited to what it needs; see the [Security model](../security-model.md).

The package README has every option: [integrations/python/llamaindex](../../integrations/python/llamaindex/README.md).
