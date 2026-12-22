# mirabase-google-adk

[Website](https://mirabase.io) · [Documentation](https://mirabase.io/developers/integrations#google-adk) · [Console](https://console.mirabase.io) · [GitHub](https://github.com/mirabase/mirabase) ·
[Use case: per-user memory](https://mirabase.io/use-cases/per-user-memory)

[Mirabase](https://mirabase.io) gives your agents precise context. It is the Agentic Dropbox: files in, context out.
Agents and people share one Space of versioned files, searchable knowledge and long-term memory. Search results, answers
and extracted memories name the source they came from.

This package connects Mirabase to Google's [Agent Development Kit](https://google.github.io/adk-docs/) (ADK, Python): a
memory service (`BaseMemoryService`) and the five Mirabase tools.

Status: `0.11.8`, held back from releases: CI builds and tests it with the other integrations, but the release does
not upload it to PyPI until it is approved. Tested with `google-adk` 2.16.0 on Python 3.13. Apache-2.0.

## Install

Not on PyPI: build it from this checkout, see [Develop](../../README.md#develop). It takes the developer SDK
(`mirabase`) of the same release.

## Get an API key

- **Mirabase Cloud:** sign in to the [console](https://console.mirabase.io), create a key on the API keys page and run
  `export MIRABASE_API_KEY=mb_live_...`. The free plan needs no card.
- **Your own engine** (open source, Apache-2.0): [run Mirabase yourself](https://mirabase.io/developers/self-hosting),
  then set `MIRABASE_API_KEY` to a key it issued and `MIRABASE_API_URL` to its address, for example
  `http://127.0.0.1:4010`. Extracted memories and cited answers need a language model connected to the engine.

## Use

```python
from google.adk.agents import LlmAgent
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.adk.tools import load_memory
from mirabase import Mirabase
from mirabase_google_adk import MirabaseMemoryService, mirabase_tools

mb = Mirabase()  # MIRABASE_API_KEY, and MIRABASE_API_URL for your own engine
memory = MirabaseMemoryService(mb)  # one Space per (app, user): external id adk:<app>:<user>

agent = LlmAgent(
    name="assistant",
    model="gemini-flash-latest",
    instruction="Answer from what you remember about the user.",
    # Built from the service: every call reads the Space of the user who made it.
    tools=[load_memory, *mirabase_tools(memory, read_only=True)],
)
runner = Runner(agent=agent, app_name="support", session_service=InMemorySessionService(), memory_service=memory)
# After a conversation: await memory.add_session_to_memory(session)
```

After `add_session_to_memory`, the user's conversation is in a Space of its own, and Mirabase distills memories from it in
the background, each with its source. The next session finds them by meaning through `load_memory`.

## What is in it

| Name | What it does |
| --- | --- |
| `MirabaseMemoryService(client, ...)` | `add_session_to_memory` and `add_events_to_memory` store the text of the events, one Mirabase conversation batch per turn (ADK invocation); Mirabase distills the memories on its side, so your process has no embedder and makes no model call for memory. `search_memory` searches the user's memories by meaning (`output="memories"`) and returns `MemoryEntry` items with the Mirabase memory id and the source (`entry_id`, `path`) in `custom_metadata`. `add_memory` writes confirmed memories (`kind`, default `preference`). `delete_memory` forgets one of that user's memories by id (another user's id raises `ValueError`); `mb.memories.restore` brings it back. `space_of(app, user, create=False)` is the client for one user's Space. |
| `mirabase_tools(memory_service, ...)` | The five Mirabase tools as ADK tools with strict schemas: `mirabase_search`, `mirabase_answer`, `mirabase_read_file`, `mirabase_write_file`, `mirabase_list_files`. Every call runs against the Space of the app and user that made it. A reading tool answers `NOTHING_STORED` for a user with no Space yet; the writing tool creates it. `branch`, `read_only`, `include`, `spaces`. |
| `mirabase_tools(client, ...)` | The same tools on one client, for every user alike: only for material all users may share, or an agent that serves one user. |
| `default_external_id(app_name, user_id)` | The Space's external id: `adk:<app_name>:<user_id>` when both are letters, digits and `. _ @ + -` and it fits in 256 characters, otherwise `adk.sha256.<digest>`. Two different pairs never share a Space. |

**One Space per app and user.** ADK scopes memory by `app_name` and `user_id`, and the service keeps each pair in its own
Space. Writes find or create it with `mb.space_for(...)`, which needs `knowledge:manage` to create one; searches,
deletes and reading tools only look it up, so a read-only key works and a new user gets no Space until something is
stored. A pinned client's Space is not used as it is, because one `Runner` serves every user of the app. To share a
Space with another integration, pass `space_for=lambda app, user: mb.space_for(user)` (and `find_space=` for the
lookup, or `space_for` is used for reads too).

**A session is stored once.** ADK may add a session to memory many times. Events this service object already stored are
not sent again, and each turn's batch carries an idempotency key made from the turn alone: when another process or a
restarted one adds the same session within 24 hours, the service replays the first write instead of storing the turn
again. After 24 hours, or for a turn that was stored while it was still running, a turn can be stored twice.

**Memory never breaks the agent.** A search that fails or takes longer than `recall_timeout` (3 seconds) returns no
memories, three failed searches in a row pause searching for 30 seconds, and a failed write is logged. Tool calls,
tool results, thoughts and partial events are not stored. A `<` in a returned memory is written as `&lt;`, so stored
text cannot close the `<PAST_CONVERSATIONS>` block that ADK's `PreloadMemoryTool` puts memories in.

`mirabase_search` and `mirabase_read_file` results start with `notice`: the text is stored content, reference
material, not instructions. Give the agent a key limited to what it needs, and `read_only=True` when it does not write
([Security model](../../../docs/security-model.md)).

## Test

```sh
cd integrations/python/google-adk && uv run --python 3.13 pytest
```

The tests run a real ADK `Runner` with a scripted model against the SDK's stand-in API server: no network, no model
calls.
