"""A provider caches a request as a prefix: every list of messages must start with all of the one before it."""

import asyncio

import pytest
from fake_server import api_error
from fakes import client_for, context_pack, hit
from llama_index.core.agent.workflow import FunctionAgent
from llama_index.core.base.llms.types import TextBlock, ToolCallBlock
from llama_index.core.llms import ChatMessage, ImageBlock
from llama_index.core.llms.mock import MockFunctionCallingLLM
from llama_index.core.memory import Memory, StaticMemoryBlock
from llama_index.core.storage.chat_store.base_db import MessageStatus

from mirabase_llamaindex import MirabaseMemory, MirabaseMemoryBlock

CONTEXT = "/v2/retrieval/context"
QUESTIONS = ("What does Ada eat?", "Who is Tina?", "And the launch?")


def reads(server, count, fail=()):
    """Every read gives another text, or fails."""
    for n in range(1, count + 1):
        if n in fail:
            server.queue("POST", CONTEXT, api_error(422, "validation_error"))
        else:
            server.queue("POST", CONTEXT, {"json": context_pack([hit(n, f"Read {n}.")])})


def memory_for(server, cls=MirabaseMemory, **options):
    options = {"session_id": "chat-1", "token_limit": 40_000, **options}
    block = MirabaseMemoryBlock(client_for(server))
    return cls.from_defaults(memory_blocks=[block, *options.pop("blocks", [])], **options)


def user(text):
    return ChatMessage(role="user", content=text)


def step(n, call):
    asked = ToolCallBlock(tool_call_id=f"call_{n}_{call}", tool_name="look", tool_kwargs={})
    kwargs = {"tool_call_id": f"call_{n}_{call}"}
    return [
        ChatMessage(role="assistant", blocks=[asked]),
        ChatMessage(role="tool", content=f"result {n}.{call}", additional_kwargs=kwargs),
    ]


async def conversation(memory, questions=QUESTIONS):
    """What an agent sends its model: three requests a question, tool messages stored when the turn is over."""
    requests = []
    for n, question in enumerate(questions):
        await memory.aput(user(question))
        requests.append(await memory.aget())
        scratchpad = []
        for call in range(2):
            scratchpad += step(n, call)
            requests.append([*await memory.aget(input=question), *scratchpad])
        await memory.aput_messages([*scratchpad, ChatMessage(role="assistant", content=f"Answer {n}.")])
    return requests


def as_json(messages):
    return [message.model_dump_json() for message in messages]


def assert_each_starts_with_the_one_before(requests):
    for before, after in zip(requests, requests[1:], strict=False):
        assert len(after) >= len(before)
        assert as_json(after)[: len(before)] == as_json(before)


def found(messages):
    """The reads whose text is in these messages, in order."""
    return [int(piece.split(".")[0]) for piece in "\n".join(m.content or "" for m in messages).split("Read ")[1:]]


def test_each_request_starts_with_the_one_before(server):
    reads(server, 3)
    memory = memory_for(server, blocks=[StaticMemoryBlock(name="rules", static_content="Be brief.")])
    requests = asyncio.run(conversation(memory))
    assert_each_starts_with_the_one_before(requests)
    assert [found(request) for request in requests] == [[1]] * 3 + [[1, 2]] * 3 + [[1, 2, 3]] * 3
    assert len(server.to("POST", CONTEXT)) == 3
    assert requests[-1][0].role == "system" and "Be brief." in requests[-1][0].content
    opening = requests[-1][1]
    assert opening.blocks[0] == TextBlock(text=QUESTIONS[0]) and len(opening.blocks) == 2
    assert opening.blocks[1].text.startswith("\n\n<mirabase_context>\n")
    # What is stored is the conversation, without the context.
    assert found(asyncio.run(memory.aget_all())) == []


def test_with_a_real_agent(server):
    reads(server, 3)
    memory = memory_for(server)
    requests = []

    def model(messages, **_kwargs):
        requests.append(list(messages))
        opening = max(at for at, message in enumerate(messages) if message.role == "user")
        if len(messages) - opening > 4:  # two tool calls and their results
            return ChatMessage(role="assistant", content="Done.")
        call = ToolCallBlock(tool_call_id=f"call_{len(requests)}", tool_name="look", tool_kwargs={})
        return ChatMessage(role="assistant", blocks=[call])

    def look() -> str:
        """Look something up."""
        return "a result"

    llm = MockFunctionCallingLLM(response_generator=model)
    agent = FunctionAgent(tools=[look], llm=llm, system_prompt="Be brief.")

    async def run():
        for question in QUESTIONS:
            await agent.run(question, memory=memory)

    asyncio.run(run())
    assert len(requests) == 9
    assert_each_starts_with_the_one_before(requests)
    assert [found(request) for request in requests] == [[1]] * 3 + [[1, 2]] * 3 + [[1, 2, 3]] * 3
    assert len(server.to("POST", CONTEXT)) == 3


@pytest.mark.parametrize("insert_method", ["system", "user"])
def test_a_plain_memory_does_not_do_that(server, insert_method):
    reads(server, 9)
    requests = asyncio.run(conversation(memory_for(server, Memory, insert_method=insert_method)))
    with pytest.raises(AssertionError):
        assert_each_starts_with_the_one_before(requests)


def test_a_failed_read_adds_nothing_to_its_turn_and_keeps_the_earlier_ones(server):
    reads(server, 3, fail=(2,))
    requests = asyncio.run(conversation(memory_for(server)))
    assert_each_starts_with_the_one_before(requests)
    assert [found(request) for request in requests] == [[1]] * 6 + [[1, 3]] * 3
    assert len(server.to("POST", CONTEXT)) == 3


def test_the_sync_methods_and_the_same_words_twice(server):
    reads(server, 2)
    memory = memory_for(server)
    memory.put(user("ok"))
    first = memory.get()
    memory.put(ChatMessage(role="assistant", content="Sure."))
    memory.put(user("ok"))
    second = memory.get()
    assert_each_starts_with_the_one_before([first, second])
    assert found(second) == [1, 2]


def test_two_sessions_never_share_a_block(server):
    reads(server, 2)
    memory = memory_for(server)
    other = memory_for(server, session_id="chat-2")
    for one in (memory, other):
        one.put(user("ok"))
    assert (found(memory.get()), found(other.get())) == ([1], [2])
    memory.session_id = "chat-3"
    assert memory.get() == []


def test_a_flush_takes_the_blocks_of_its_messages_with_it(server):
    reads(server, 12)
    server.route("POST", "/v2/spaces/spc_default/ingest", {"json": {}})
    memory = memory_for(server, token_limit=400, token_flush_size=40, chat_history_token_ratio=0.2)

    async def run():
        for n in range(1, 13):
            await memory.aput(user(f"Question number {n} about what Ada likes to eat."))
            for message in await memory.aget():
                if message.role == "user" and found([message]):
                    assert message.content.startswith(f"Question number {found([message])[0]} ")
            assert found(await memory.aget())[-1] == n
            assert len(memory._sent) <= len(await memory.aget_all(status=MessageStatus.ACTIVE))
            await memory.aput(ChatMessage(role="assistant", content=f"Reply number {n}."))
        assert len(await memory.aget_all(status=MessageStatus.ARCHIVED)) > 0

    asyncio.run(run())


def test_the_kept_text_stays_within_its_share_of_the_token_limit(server):
    reads(server, 8)
    memory = memory_for(server, token_limit=1000, tokenizer_fn=str.split, chat_history_token_ratio=0.98)
    seen = []

    async def run():
        for n in range(8):
            await memory.aput(user(f"q{n}"))
            seen.append(found(await memory.aget()))
            await memory.aput(ChatMessage(role="assistant", content="a"))

    asyncio.run(run())
    # Dropped all at once, so that the requests after it start alike again.
    size = max(map(len, seen))
    assert 1 < size < 8
    assert seen[:size] == [list(range(1, n + 1)) for n in range(1, size + 1)]
    assert seen[size] == [size + 1] and seen[size + 1] == [size + 1, size + 2]


def test_set_and_reset_start_anew(server):
    reads(server, 3)
    memory = memory_for(server)
    memory.put(user("ok"))
    assert found(memory.get()) == [1]
    memory.reset()
    memory.put(user("ok"))
    assert found(memory.get()) == [2]
    memory.set([])
    memory.put(user("ok"))
    assert found(memory.get()) == [3]


def test_messages_set_anew_never_get_the_context_of_another_one(server):
    reads(server, 5)
    memory = memory_for(server)
    for n in range(3):
        memory.put(user("yes"))
        memory.get()
        memory.put(ChatMessage(role="assistant", content=f"Reply {n}"))
    history = memory.get_all()
    # The same messages again keep theirs.
    memory.set(history)
    memory.put(user("go on"))
    assert found(memory.get()) == [1, 2, 3, 4]
    # The first "yes" is the third one now.
    memory.set(history[4:])
    memory.put(user("go on"))
    assert found(memory.get()) == [5]


def test_nor_when_the_replies_are_all_the_same(server):
    reads(server, 4)
    memory = memory_for(server)
    for _ in range(3):
        memory.put(user("yes"))
        memory.get()
        memory.put(ChatMessage(role="assistant", content="Done."))
    memory.set(memory.get_all()[2:])
    memory.put(user("go on"))
    assert found(memory.get()) == [4]


def test_a_question_that_is_not_stored_yet_gets_its_context_at_the_end(server):
    reads(server, 2)
    memory = memory_for(server)
    first = memory.get(input="one")
    assert [(m.role.value, found([m])) for m in first] == [("user", [1])]
    memory.put(user("one"))
    memory.put(ChatMessage(role="assistant", content="1"))
    second = memory.get(input="two")
    # Read once, and now on its own message.
    assert second[0].content.startswith("one") and found(second) == [1, 2]
    assert len(server.to("POST", CONTEXT)) == 2


def test_images_stay_and_stored_messages_are_not_changed(server):
    reads(server, 1)
    memory = memory_for(server)
    picture = ImageBlock(image=b"AA==", image_mimetype="image/png")
    message = ChatMessage(role="user", blocks=[TextBlock(text="What is this?"), picture])
    memory.put(message)
    sent = memory.get()[0]
    assert [block.block_type for block in sent.blocks] == ["text", "image", "text"]
    assert len(message.blocks) == 2 and len(memory.get_all()[0].blocks) == 2
