# LangGraph

`MirabaseStore` is a LangGraph long-term memory store (`BaseStore`) on Mirabase. Each item `(namespace, key)` is one versioned JSON file under `/langgraph`, and `search` with a `query` finds items by meaning without an embedder of your own. LangGraph.js has the same store with the same file layout (`@mirabase/langgraph`), so a Python and a TypeScript graph can share a Space.

## Install

```sh
pip install mirabase-langgraph
```

On Debian, Ubuntu or Homebrew Python, `pip install` outside a virtual environment is refused (PEP 668): run `python3 -m venv .venv && . .venv/bin/activate` first.

The package takes the SDK of its own minor version. To build it from this repository instead, see [integrations/README.md](../../integrations/README.md#develop).

Set `MIRABASE_API_KEY`; for your own engine also set `MIRABASE_API_URL` (the starter is `http://127.0.0.1:4010`).

## Example

```python
from langgraph.graph import MessagesState, StateGraph
from langgraph.runtime import Runtime
from mirabase import Mirabase
from mirabase_langgraph import MirabaseStore

store = MirabaseStore(Mirabase().space_for("user-42"))  # one Space per end user


def remember(state: MessagesState, runtime: Runtime) -> dict:
    last = state["messages"][-1]
    runtime.store.put(("user-42", "memories"), last.id, {"text": last.content})
    found = runtime.store.search(("user-42", "memories"), query=last.content, limit=3)
    return {"messages": [("assistant", f"I recall {len(found)} related notes.")]}


builder = StateGraph(MessagesState)
builder.add_node("remember", remember)
builder.set_entry_point("remember")
graph = builder.compile(store=store)
graph.invoke({"messages": [("user", "Ada is vegetarian.")]})
```

## What you get

| Name | What it does |
|---|---|
| `put`, `get`, `delete` | Write, read and delete the item's file. Every `put` is a new version: `mb.files.versions(path)` lists them. |
| `search(prefix, query=...)` | Search by meaning inside the namespace's directory, one item per file; `filter` is applied to the values. |
| `list_namespaces` | Lists the namespaces with `prefix`, `suffix`, `max_depth`, `limit` and `offset`. |
| `a*` methods | The same calls on a worker thread. |

## Notes

- **No checkpointer.** A checkpointer writes every step of every thread: that is short-term state, better kept in LangGraph's own checkpoint savers. Mirabase is the long-term store next to it.
- **Memory distillation is off for these files**, since they are the graph's own memory; pass `distill_memories=True` to turn it on.
- **Names are encoded**, because Mirabase compares file names without case and LangGraph does not: `Ada` is stored as `%41da`.
- **No TTL**: `ttl=` raises `NotImplementedError`.

Tool results that hand over stored text start with a notice that it is reference material, not instructions. Give the agent a key limited to what it needs; see the [Security model](../security-model.md).

The package README has every option: [integrations/python/langgraph](../../integrations/python/langgraph/README.md).
