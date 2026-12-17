# CrewAI

`mirabase-crewai` gives a crew the five Mirabase tools, a `Knowledge` source searched in Mirabase (no local vector store or embedder), and `MirabaseMemory`, CrewAI's unified `Memory` with Mirabase doing the extraction, deduplication and recall.

## Install

```sh
pip install mirabase-crewai
```

On Debian, Ubuntu or Homebrew Python, `pip install` outside a virtual environment is refused (PEP 668): run `python3 -m venv .venv && . .venv/bin/activate` first.

The package takes the SDK of its own minor version. To build it from this repository instead, see [integrations/README.md](../../integrations/README.md#develop).

Set `MIRABASE_API_KEY`; for your own engine also set `MIRABASE_API_URL` (the starter is `http://127.0.0.1:4010`).

## Example

```python
from crewai import Agent, Crew, Task
from mirabase import Mirabase
from mirabase_crewai import MirabaseMemory, mirabase_knowledge, mirabase_tools

mb = Mirabase().space_for("crew-launch")  # one Space per crew or end user
agent = Agent(
    role="Planner",
    goal="Answer from the team's notes",
    backstory="Knows the release plan.",
    tools=mirabase_tools(mb, read_only=True),
    knowledge=mirabase_knowledge(mb, path="/notes"),
)
task = Task(description="When do we ship, and who owns it?", expected_output="A day and a name", agent=agent)
memory = MirabaseMemory(mb, session_id="launch")
print(Crew(agents=[agent], tasks=[task], memory=memory).kickoff())
memory.close()  # waits for the background save
```

## What you get

| Name | What it does |
|---|---|
| `mirabase_tools(client, ...)` | The five tools as `BaseTool`s. `branch`, `read_only`, `include`, `spaces`. |
| `mirabase_knowledge(client, ...)` | A `Knowledge` for `Agent(knowledge=...)` or `Crew(knowledge=...)`; results cite `path` and `version_id`. |
| `MirabaseMemory(client, ...)` | `remember` stores a conversation batch from which Mirabase distills memories; `recall` is a Mirabase search with memories included. |

## Notes

- **No LLM call for memory in your process.** `extract_memories` returns the text unchanged; Mirabase extracts the facts.
- **Scopes and categories are refused**, not ignored: for a separate memory, pin another client to its own Space.
- **Forget and correct memories** with `mb.memories` or the console; `forget`, `update` and `reset` raise `NotImplementedError`.

Tool results that hand over stored text start with a notice that it is reference material, not instructions. Give the agent a key limited to what it needs; see the [Security model](../security-model.md).

The package README has every option: [integrations/python/crewai](../../integrations/python/crewai/README.md).
