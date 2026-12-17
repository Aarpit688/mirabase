# OpenAI Agents SDK

`mirabase-openai-agents` (and `@mirabase/openai-agents` for TypeScript) gives an agent the five Mirabase tools with strict schemas and a session stored as Mirabase conversations, from which Mirabase distills memories.

## Install

```sh
pip install mirabase-openai-agents
```

On Debian, Ubuntu or Homebrew Python, `pip install` outside a virtual environment is refused (PEP 668): run `python3 -m venv .venv && . .venv/bin/activate` first.

The package takes the SDK of its own minor version. To build it from this repository instead, see [integrations/README.md](../../integrations/README.md#develop).

Set `MIRABASE_API_KEY`; for your own engine also set `MIRABASE_API_URL` (the starter is `http://127.0.0.1:4010`).

## Example

```python
from agents import Agent, Runner
from mirabase import Mirabase
from mirabase_openai_agents import MirabaseSession, mirabase_tools

mb = Mirabase().space_for("user-42")  # one Space per end user
agent = Agent(
    name="Assistant",
    instructions="Answer from the user's files. Cite the path.",
    tools=mirabase_tools(mb, read_only=True),
)
session = MirabaseSession(mb, "chat-1")
result = Runner.run_sync(agent, "What did we decide about the launch?", session=session)
print(result.final_output)
print(session.skipped)  # batches the session read left out, if any
```

## What you get

| Name | What it does |
|---|---|
| `mirabase_tools(client, ...)` | The five tools as `FunctionTool`s with strict schemas. `branch`, `read_only`, `include`, `spaces`. |
| `MirabaseSession` | A `SessionABC`: each turn is one conversation batch; a new session object reads the most recent 20 turns (`max_batches`). |

## Notes

- **The session keeps user, assistant and system text.** Tool calls, tool results and reasoning are not stored, so a replayed history stays valid.
- **TypeScript**: `import { MirabaseSession, mirabaseTools } from "@mirabase/openai-agents"` with the same behaviour.

Tool results that hand over stored text start with a notice that it is reference material, not instructions. Give the agent a key limited to what it needs; see the [Security model](../security-model.md).

The package README has every option: [integrations/python/openai-agents](../../integrations/python/openai-agents/README.md).
