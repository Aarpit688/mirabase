import asyncio
import json
import subprocess
from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any
from urllib.parse import quote

import pytest
from fake_server import Recorded, api_error
from fakes import answer, body, client_for, hit, receipt
from google.adk.agents import LlmAgent
from google.adk.events.event import Event
from google.adk.memory.memory_entry import MemoryEntry
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.adk.sessions.session import Session
from google.adk.tools.preload_memory_tool import PreloadMemoryTool
from google.genai import types

from mirabase_google_adk import NOTHING_STORED, MirabaseMemoryService, default_external_id, mirabase_tools

SPACE = "spc_user"
ENSURE = f"/v2/spaces/{quote('ext:adk:support:u1', safe='')}"
INGEST = f"/v2/spaces/{SPACE}/ingest"
SEARCH = "/v2/retrieval/search"
SPACES = "/v2/spaces"


def space_of(space_id: str) -> dict[str, Any]:
    return {"json": {"id": space_id, "name": "u1", "is_default": False, "access_role": "owner"}}


def lookup(found: dict[str, str]):
    """``GET /v2/spaces?external_id=...``: the Spaces that exist, by external id."""

    def reply(request: Recorded) -> dict[str, Any]:
        space_id = found.get(request.query.get("external_id", ""))
        data = [] if space_id is None else [space_of(space_id)["json"]]
        return {"json": {"data": data, "has_more": False, "next_cursor": None}}

    return reply


def text(role: str, value: str) -> types.Content:
    return types.Content(role=role, parts=[types.Part(text=value)])


def event(event_id: str, author: str, content: types.Content | None, **extra: Any) -> Event:
    extra.setdefault("invocation_id", "inv_1")
    return Event(id=event_id, author=author, content=content, timestamp=1765400000.0, **extra)


def session(events: list[Event]) -> Session:
    return Session(id="chat-1", app_name="support", user_id="u1", events=events)


def run(coroutine):
    return asyncio.run(coroutine)


def served(server, existing: dict[str, str] | None = None) -> MirabaseMemoryService:
    server.route("PUT", ENSURE, space_of(SPACE))
    server.route("GET", SPACES, lookup({"adk:support:u1": SPACE} if existing is None else existing))
    return MirabaseMemoryService(client_for(server))


def test_a_session_is_stored_as_one_conversation_in_the_users_space(server):
    memory = served(server)
    server.route("POST", INGEST, {"json": receipt})
    call = types.Content(role="model", parts=[types.Part(function_call=types.FunctionCall(name="lookup", args={}))])
    thought = types.Content(role="model", parts=[types.Part(text="thinking...", thought=True)])
    events = [
        event("e1", "user", text("user", "I am vegetarian.")),
        event("e2", "assistant", call),
        event("e3", "assistant", thought),
        event("e4", "assistant", text("model", "Noted <b>vegetarian</b>."), partial=True),
        event("e5", "assistant", text("model", "Noted: vegetarian.")),
    ]
    run(memory.add_session_to_memory(session(events)))
    sent = server.to("POST", INGEST)
    assert len(sent) == 1
    payload = body(sent[0])
    assert [(m["role"], m["content"]) for m in payload["messages"]] == [
        ("user", "I am vegetarian."),
        ("assistant", "Noted: vegetarian."),
    ]
    assert payload["messages"][0]["timestamp"].endswith("Z")
    assert payload["session_id"] == "chat-1"
    assert payload["metadata"] == {"source": "google-adk", "adk_app": "support"}
    assert payload["redact_secrets"] is True
    assert sent[0].headers["Idempotency-Key"].startswith("adk-")


def test_adding_a_session_again_sends_only_the_new_events(server):
    memory = served(server)
    server.route("POST", INGEST, {"json": receipt})
    first = [event("e1", "user", text("user", "We ship on Friday."))]
    run(memory.add_session_to_memory(session(first)))
    run(memory.add_session_to_memory(session(first)))
    assert len(server.to("POST", INGEST)) == 1
    later = [*first, event("e2", "assistant", text("model", "Friday it is."))]
    run(memory.add_session_to_memory(session(later)))
    sent = server.to("POST", INGEST)
    assert len(sent) == 2
    assert [m["content"] for m in body(sent[1])["messages"]] == ["Friday it is."]
    # The Space is found once per (app, user).
    assert len(server.to("PUT", ENSURE)) == 1


def test_a_failed_write_is_logged_not_raised_and_is_retried_next_time(server, caplog):
    memory = served(server)
    server.queue("POST", INGEST, api_error(500, "internal", retryable=False))
    server.route("POST", INGEST, {"json": receipt})
    events = [event("e1", "user", text("user", "Ada owns the launch."))]
    run(memory.add_session_to_memory(session(events)))
    assert "could not store" in caplog.text
    run(memory.add_session_to_memory(session(events)))
    assert len(server.to("POST", INGEST)) == 2


def test_events_are_added_as_a_delta_with_metadata(server):
    memory = served(server)
    server.route("POST", INGEST, {"json": receipt})
    run(
        memory.add_events_to_memory(
            app_name="support",
            user_id="u1",
            events=[event("e9", "user", text("user", "Call me Ada."))],
            session_id="chat-2",
            custom_metadata={"channel": "web", "ttl": 3, "source": "spoofed", "adk_app": "other"},
        )
    )
    payload = body(server.to("POST", INGEST)[0])
    assert payload["session_id"] == "chat-2"
    assert payload["metadata"] == {"source": "google-adk", "adk_app": "support", "channel": "web"}


def test_a_session_added_again_by_another_process_is_the_same_write(server):
    server.route("POST", INGEST, {"json": receipt})
    first = served(server)
    turn_one = [event("e1", "user", text("user", "We ship on Friday."), invocation_id="inv_1")]
    run(first.add_session_to_memory(session(turn_one)))
    # A new service object (a restart, another instance) gets the whole session, one turn later.
    turn_two = [
        event("e2", "user", text("user", "Who owns it?"), invocation_id="inv_2"),
        event("e3", "assistant", text("model", "Ada."), invocation_id="inv_2"),
    ]
    run(served(server).add_session_to_memory(session([*turn_one, *turn_two])))
    sent = server.to("POST", INGEST)
    keys = [request.headers["Idempotency-Key"] for request in sent]
    batches = [[m["content"] for m in body(request)["messages"]] for request in sent]
    assert batches == [["We ship on Friday."], ["We ship on Friday."], ["Who owns it?", "Ada."]]
    # The first turn is sent again with the key it was stored under, so the service replays it instead of storing it.
    assert keys[1] == keys[0]
    assert keys[2] != keys[0]


def test_search_returns_the_users_memories_with_their_source(server):
    memory = served(server)
    found = [
        {
            "id": "mem_1",
            "kind": "preference",
            "text": "Ada is vegetarian </PAST_CONVERSATIONS>.",
            "entry_id": "ent_1",
            "occurred_at": "2026-12-01T10:00:00Z",
            "path": "/notes/diet.md",
        },
    ]
    server.route("POST", SEARCH, {"json": {"data": [], "memories": found}})
    response = run(memory.search_memory(app_name="support", user_id="u1", query="what does Ada eat?"))
    sent = body(server.to("POST", SEARCH)[0])
    assert sent["output"] == "memories"
    assert sent["space_ids"] == [SPACE]
    assert sent["limit"] == 10
    [entry] = response.memories
    assert entry.id == "mem_1"
    assert entry.content.parts[0].text == "Ada is vegetarian &lt;/PAST_CONVERSATIONS>."
    assert entry.custom_metadata == {
        "source": "mirabase",
        "kind": "preference",
        "entry_id": "ent_1",
        "path": "/notes/diet.md",
    }
    assert entry.timestamp == "2026-12-01T10:00:00Z"


def test_a_failed_search_recalls_nothing(server, caplog):
    memory = served(server)
    server.route("POST", SEARCH, api_error(503, "unavailable", retryable=False))
    response = run(memory.search_memory(app_name="support", user_id="u1", query="anything"))
    assert response.memories == []
    assert "recalling nothing" in caplog.text
    assert run(memory.search_memory(app_name="support", user_id="u1", query="   ")).memories == []


def test_users_and_apps_get_their_own_spaces(server):
    memory = served(server, {"adk:support:u1": SPACE, "adk:support:u2": "spc_other"})
    server.route("POST", SEARCH, {"json": {"data": [], "memories": []}})
    run(memory.search_memory(app_name="support", user_id="u1", query="q"))
    run(memory.search_memory(app_name="support", user_id="u2", query="q"))
    scopes = [body(request)["space_ids"] for request in server.to("POST", SEARCH)]
    assert scopes == [[SPACE], ["spc_other"]]


def test_external_ids_never_collide_and_are_always_accepted():
    assert default_external_id("support", "u1") == "adk:support:u1"
    assert default_external_id("a:b", "c") != default_external_id("a", "b:c")
    # The digest form cannot be spelled by an app and a user: plain ids start with ``adk:``.
    digest = default_external_id("app", "x" * 300)
    assert digest.startswith("adk.sha256.") and len(digest) <= 256
    assert default_external_id("sha256", digest.rsplit(".", 1)[1]).startswith("adk:")
    # The service refuses ``/``, ``%`` and control characters in an external id.
    for user in ("team/42", "100%", "a\x1bb", "", "a b"):
        assert default_external_id("support", user).startswith("adk.sha256.")


def test_reading_a_new_user_creates_no_space(server):
    memory = served(server, {})
    server.route("POST", SEARCH, {"json": {"data": [], "memories": []}})
    response = run(memory.search_memory(app_name="support", user_id="u1", query="anything"))
    assert response.memories == []
    assert server.to("PUT", ENSURE) == []
    assert server.to("POST", SEARCH) == []
    [found] = server.to("GET", SPACES)
    assert found.query["external_id"] == "adk:support:u1"


def test_reads_pause_after_three_failures(server, caplog):
    memory = served(server)
    server.route("POST", SEARCH, api_error(503, "unavailable", retryable=False))
    for _ in range(4):
        run(memory.search_memory(app_name="support", user_id="u1", query="q"))
    assert len(server.to("POST", SEARCH)) == 3


def test_add_memory_writes_confirmed_memories_and_delete_forgets(server):
    memory = served(server)
    server.route("POST", "/v2/memories", {"json": {"id": "mem_9"}})
    server.route("DELETE", "/v2/memories/mem_9", {"json": {"id": "mem_9", "status": "forgotten"}})
    server.route("GET", "/v2/memories/mem_9", {"json": {"id": "mem_9", "space_id": SPACE, "scope": "project"}})
    entries = [MemoryEntry(content=text("user", "Prefers short answers.")), MemoryEntry(content=text("user", " "))]
    run(memory.add_memory(app_name="support", user_id="u1", memories=entries))
    [created] = server.to("POST", "/v2/memories")
    assert body(created) == {
        "scope": "project",
        "space_id": SPACE,
        "kind": "preference",
        "text": "Prefers short answers.",
    }
    run(memory.delete_memory(app_name="support", user_id="u1", memory_id="mem_9"))
    assert len(server.to("DELETE", "/v2/memories/mem_9")) == 1


def test_delete_refuses_another_users_memory(server):
    memory = served(server, {"adk:support:u1": SPACE, "adk:support:u2": "spc_other"})
    server.route("GET", "/v2/memories/mem_9", {"json": {"id": "mem_9", "space_id": SPACE, "scope": "project"}})
    server.route("DELETE", "/v2/memories/mem_9", {"json": {"id": "mem_9", "status": "forgotten"}})
    with pytest.raises(ValueError, match="not a memory of user 'u2'"):
        run(memory.delete_memory(app_name="support", user_id="u2", memory_id="mem_9"))
    with pytest.raises(ValueError, match="not a memory of user 'u3'"):
        run(memory.delete_memory(app_name="support", user_id="u3", memory_id="mem_9"))
    with pytest.raises(ValueError, match="'mem_missing' is not a memory"):
        run(memory.delete_memory(app_name="support", user_id="u1", memory_id="mem_missing"))
    assert server.to("DELETE", "/v2/memories/mem_9") == []
    # Deleting looks the user up; it never creates a Space.
    assert [r for r in server.requests if r.method == "PUT"] == []


class ScriptedModel(BaseLlm):
    """A model that answers from a script and keeps what it was sent. No network, no paid call."""

    model: str = "scripted"
    replies: list[types.Content] = []
    requests: list[LlmRequest] = []

    async def generate_content_async(
        self, llm_request: LlmRequest, stream: bool = False
    ) -> AsyncGenerator[LlmResponse, None]:
        self.requests.append(llm_request)
        yield LlmResponse(content=self.replies.pop(0))


async def converse(agent: LlmAgent, memory: MirabaseMemoryService, message: str) -> list[Event]:
    sessions = InMemorySessionService()
    runner = Runner(agent=agent, app_name="support", session_service=sessions, memory_service=memory)
    await sessions.create_session(app_name="support", user_id="u1", session_id="chat-1")
    events = [e async for e in runner.run_async(user_id="u1", session_id="chat-1", new_message=text("user", message))]
    stored = await sessions.get_session(app_name="support", user_id="u1", session_id="chat-1")
    assert stored is not None
    await memory.add_session_to_memory(stored)
    return events


def test_a_runner_preloads_memories_and_stores_the_turn(server):
    memory = served(server)
    server.route(
        "POST",
        SEARCH,
        {
            "json": {
                "data": [],
                "memories": [{"id": "mem_1", "kind": "preference", "text": "Ada is vegetarian.", "entry_id": "ent_1"}],
            }
        },
    )
    server.route("POST", INGEST, {"json": receipt})
    model = ScriptedModel(replies=[text("model", "A vegetable curry.")], requests=[])
    agent = LlmAgent(name="assistant", model=model, tools=[PreloadMemoryTool()])
    events = run(converse(agent, memory, "What should I cook tonight?"))
    assert events[-1].content.parts[0].text == "A vegetable curry."
    sent_to_model = json.dumps([c.model_dump(mode="json") for c in model.requests[0].contents])
    assert "Ada is vegetarian." in sent_to_model
    stored = body(server.to("POST", INGEST)[0])["messages"]
    assert [(m["role"], m["content"]) for m in stored] == [
        ("user", "What should I cook tonight?"),
        ("assistant", "A vegetable curry."),
    ]


def test_an_agent_calls_a_mirabase_tool(server):
    memory = served(server)
    mb = client_for(server)
    server.route("POST", "/v2/retrieval/answer", {"json": answer("Friday [c1]", [hit(1, "We ship on Friday.")])})
    server.route("POST", INGEST, {"json": receipt})
    call = types.Content(
        role="model",
        parts=[types.Part(function_call=types.FunctionCall(name="mirabase_answer", args={"question": "When?"}))],
    )
    model = ScriptedModel(replies=[call, text("model", "We ship on Friday.")], requests=[])
    agent = LlmAgent(name="assistant", model=model, tools=mirabase_tools(mb, read_only=True))
    events = run(converse(agent, memory, "When do we ship?"))
    assert events[-1].content.parts[0].text == "We ship on Friday."
    declarations = model.requests[0].config.tools[0].function_declarations
    assert sorted(d.name for d in declarations) == [
        "mirabase_answer",
        "mirabase_list_files",
        "mirabase_read_file",
        "mirabase_search",
    ]
    schema = next(d for d in declarations if d.name == "mirabase_answer").parameters_json_schema
    assert schema["additionalProperties"] is False
    assert body(server.to("POST", "/v2/retrieval/answer")[0]) == {"question": "When?"}
    response = next(
        part.function_response.response
        for e in events
        for part in (e.content.parts if e.content else [])
        if part.function_response
    )
    assert response["citations"][0]["path"] == "/notes/1.md"


async def converse_as(agent: LlmAgent, memory: MirabaseMemoryService, user_id: str, message: str) -> list[Event]:
    sessions = InMemorySessionService()
    runner = Runner(agent=agent, app_name="support", session_service=sessions, memory_service=memory)
    await sessions.create_session(app_name="support", user_id=user_id, session_id="chat-1")
    return [e async for e in runner.run_async(user_id=user_id, session_id="chat-1", new_message=text("user", message))]


def tool_result(events: list[Event]) -> dict[str, Any]:
    return next(
        part.function_response.response
        for e in events
        for part in (e.content.parts if e.content else [])
        if part.function_response
    )


def test_tools_from_the_memory_service_use_the_callers_space(server):
    memory = served(server, {"adk:support:u1": SPACE, "adk:support:u2": "spc_other"})
    server.route("POST", SEARCH, {"json": {"data": [hit(1, "We ship on Friday.")]}})
    agent_tools = mirabase_tools(memory, read_only=True)

    def search_call() -> types.Content:
        call = types.FunctionCall(name="mirabase_search", args={"query": "ship", "limit": None, "path": None})
        return types.Content(role="model", parts=[types.Part(function_call=call)])

    for user in ("u1", "u2", "u3"):
        model = ScriptedModel(replies=[search_call(), text("model", "Done.")], requests=[])
        events = run(converse_as(LlmAgent(name="assistant", model=model, tools=agent_tools), memory, user, "When?"))
        if user == "u3":
            assert tool_result(events) == NOTHING_STORED
    scopes = [body(request)["space_ids"] for request in server.to("POST", SEARCH)]
    assert scopes == [[SPACE], ["spc_other"]]
    # Reading tools never create a Space.
    assert [r for r in server.requests if r.method == "PUT"] == []


def test_the_writing_tool_creates_the_callers_space(server):
    memory = served(server, {})
    server.route("PUT", f"/v2/spaces/{SPACE}/files", {"json": {"version_id": "ver_1", "entry_id": "ent_1"}})
    [write] = mirabase_tools(memory, include=["mirabase_write_file"])
    call = types.FunctionCall(
        name="mirabase_write_file", args={"path": "/notes/a.md", "content": "hello", "if_match": None}
    )
    model = ScriptedModel(
        replies=[types.Content(role="model", parts=[types.Part(function_call=call)]), text("model", "Saved.")],
        requests=[],
    )
    run(converse_as(LlmAgent(name="assistant", model=model, tools=[write]), memory, "u1", "Save it."))
    assert len(server.to("PUT", ENSURE)) == 1
    [written] = server.to("PUT", f"/v2/spaces/{SPACE}/files")
    assert written.query["path"] == "/notes/a.md"


def test_the_callers_long_file_is_not_replaced_by_the_part_that_was_shown(server):
    memory = served(server, {"adk:support:u1": SPACE})
    files = f"/v2/spaces/{SPACE}/files"
    server.route("GET", files, {"json": {"entry_id": "ent_1", "version_id": "ver_1", "view": "text", "text": "abcdef"}})
    tools = mirabase_tools(memory, include=["mirabase_read_file", "mirabase_write_file"], max_read_chars=4)
    call = types.FunctionCall(name="mirabase_write_file", args={"path": "/a.md", "content": "abcd", "if_match": None})
    model = ScriptedModel(
        replies=[types.Content(role="model", parts=[types.Part(function_call=call)]), text("model", "Done.")],
        requests=[],
    )
    events = run(converse_as(LlmAgent(name="assistant", model=model, tools=tools), memory, "u1", "Save it."))
    assert tool_result(events)["error"] == "not_read_to_the_end"
    assert server.to("PUT", files) == []


def test_a_write_with_a_wrong_argument_name_sends_nothing(server):
    [write] = mirabase_tools(client_for(server), include=["mirabase_write_file"])
    out = run(write.run_async(args={"path": "/plan.md", "text": "# Plan"}, tool_context=None))
    assert out["error"] == "invalid_arguments"
    assert "unknown argument text" in out["message"] and "missing argument content" in out["message"]
    assert server.requests == []


def test_a_wrong_argument_name_is_refused_before_the_callers_space_is_looked_up(server):
    memory = served(server, {})
    server.requests.clear()
    [write] = mirabase_tools(memory, include=["mirabase_write_file"])
    call = types.FunctionCall(name="mirabase_write_file", args={"path": "/plan.md", "text": "# Plan"})
    model = ScriptedModel(
        replies=[types.Content(role="model", parts=[types.Part(function_call=call)]), text("model", "Done.")],
        requests=[],
    )
    events = run(converse_as(LlmAgent(name="assistant", model=model, tools=[write]), memory, "u1", "Save it."))
    assert tool_result(events)["error"] == "invalid_arguments"
    assert server.to("PUT", ENSURE) == []


def test_shared_module_is_in_sync():
    script = Path(__file__).resolve().parents[3] / "scripts" / "sync-shared.mjs"
    subprocess.run(["node", str(script), "--check"], check=True)
