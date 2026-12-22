# mirabase-openai-agents

[Website](https://mirabase.io) · [Documentation](https://mirabase.io/developers/integrations#openai-agents-sdk) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase) ·
[Example: session memory](examples/session_memory.py) · [Use case: per-user memory](https://mirabase.io/use-cases/per-user-memory)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

This package connects Mirabase to the [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/) (Python):
tools that search, answer from, read and write files, and a session backed by Mirabase conversations. The TypeScript
package is [`@mirabase/openai-agents`](https://www.npmjs.com/package/@mirabase/openai-agents).

Status: `0.11.8`, released with the SDKs under the same version. Tested with `openai-agents` 0.25.0 on Python 3.13. Apache-2.0.

## Install

It is on PyPI:

```sh
pip install mirabase-openai-agents
```

On Debian, Ubuntu or Homebrew Python, `pip install` outside a virtual environment is refused (PEP 668): run `python3 -m venv .venv && . .venv/bin/activate` first.

To build it from this checkout instead, see [Develop](../../README.md#develop).

## Get an API key

- **Mirabase Cloud:** sign in to the [console](https://console.mirabase.io), create a key on the API keys page and run
  `export MIRABASE_API_KEY=mb_live_...`. The free plan needs no card.
- **Your own engine** (open source, Apache-2.0): [run Mirabase yourself](https://mirabase.io/developers/self-hosting),
  then set `MIRABASE_API_KEY` to a key it issued and `MIRABASE_API_URL` to its address, for example
  `http://127.0.0.1:4010`. Extracted memories and cited answers need a language model connected to the engine.

## Use

```python
from agents import Agent, Runner
from mirabase import Mirabase
from mirabase_openai_agents import MirabaseSession, mirabase_tools

mb = Mirabase().space_for("user-42")  # one Space per end user
mb.files.write("/notes/launch.md", "We ship on Friday. Tina owns the launch.\n", wait_seconds=10)

agent = Agent(name="Assistant", instructions="Answer from the user's files.", tools=mirabase_tools(mb))
result = Runner.run_sync(agent, "What did we decide?", session=MirabaseSession(mb, "chat-1"))
print(result.final_output)
```

The agent answers from the files in the user's Space and can name the path and version of each source. Use the same
session id again, in this process or another, and the conversation continues; Mirabase distills memories from it in the
background.

## What is in it

| Name | What it does |
| --- | --- |
| `mirabase_tools(client, ...)` | The five Mirabase tools as `FunctionTool`s with strict schemas; requests run off the event loop. `branch`, `read_only`, `include`, `spaces`. |
| `MirabaseSession` | A `SessionABC`. The runner adds a turn's input and reply in two calls; the session stores them together as one conversation batch (memories are distilled from it). A new session object reads the most recent turns (20 by default, `max_batches`; one request each), and `skipped` lists the turns the read left out. `pop_item` re-stores the rest of the last batch (if storing fails after the batch was moved to the trash, `mb.entries.restore` brings it back); `clear_session` moves the batches to the trash. |

`mirabase_search` and `mirabase_read_file` results start with `notice`: the text is stored content, reference
material, not instructions. Files and saved web pages in the Space can still carry text meant to steer the agent, so
give it a key limited to what it needs, and `read_only=True` when it does not write ([Security
model](../../../docs/security-model.md)).

The session keeps user, assistant and system text; tool calls, tool results and reasoning are not stored, so a replayed
history stays valid. Only batches written by this package (or the LangChain history) are read back: the conversation's
text view escapes nothing, so the session writes its own encoding (a line inside a message that starts with `[` is
escaped, and each batch is marked with the number of messages and a digest of their roles) and leaves out a batch
without the mark or that does not match it, listing it in `session.skipped` (`reason` `no_mark` or `mark_mismatch`). A
message's text can therefore never come back as another message or another role. A session id is used without the
white space at its ends, as the service stores it. A user message whose run fails before a reply is kept in the session
object but not stored.

## Test

```sh
cd integrations/python/openai-agents && uv run --python 3.13 pytest
```

The tests run a real `Agent` with a scripted `Model` and tracing off: no network, no model calls.

## Example

[`examples/session_memory.py`](examples/session_memory.py) stores a few turns
in a `MirabaseSession` and reads them back. It makes no model call, so no
OpenAI key is needed; run it twice and the second run reads the same turns
back from Mirabase:

```sh
pip install mirabase-openai-agents
export MIRABASE_API_KEY=...   # and MIRABASE_API_URL for a local engine
python examples/session_memory.py
```

Set `MIRABASE_SPACE_ID` to use a Space you already have; without it, the example makes one for the demo.
