from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from collections.abc import Sequence
from typing import Any, Literal

from llama_index.core.base.llms.types import ChatMessage, MessageRole, TextBlock
from llama_index.core.memory.memory import BaseMemoryBlock, Memory
from llama_index.core.storage.chat_store.base_db import MessageStatus
from mirabase import Mirabase, RequestOptions
from pydantic import Field, PrivateAttr

from ._shared import CONTEXT_TASK_MAX_CHARS, fit

_log = logging.getLogger("mirabase_llamaindex")

# `<` and the two lookalikes a model reads as one: fullwidth `＜` and small `﹤`.
_ANGLE = re.compile("[<＜﹤]")
_ROLES = {
    MessageRole.USER: "user",
    MessageRole.ASSISTANT: "assistant",
    MessageRole.CHATBOT: "assistant",
    MessageRole.MODEL: "assistant",
    MessageRole.SYSTEM: "system",
    MessageRole.DEVELOPER: "system",
    MessageRole.TOOL: "tool",
}
_PAUSE_AFTER_FAILURES = 3
_PAUSE_SECONDS = 30.0


def context_block(pack: dict[str, Any]) -> str:
    """The pack as a ``<mirabase_context>`` block, or ``""`` when it found nothing. Every ``<`` inside is written as
    ``&lt;``, so stored content cannot close the block (the SDK's ``wrap_openai`` does the same)."""
    items = pack.get("items") or []
    sections = [
        *((pack.get("memory_view") or {}).get("sections") or []),
        *((pack.get("memory_for_task") or {}).get("sections") or []),
    ]
    text = ((pack.get("rendered") or {}).get("text") or "").strip()
    if (not items and not sections) or not text:
        return ""
    return f"<mirabase_context>\n{_ANGLE.sub('&lt;', text)}\n</mirabase_context>"


def _still_the_same(before: Sequence[ChatMessage], after: Sequence[ChatMessage]) -> list[int]:
    """The places at which a history that was set anew certainly has the message it had."""
    old, new = ([(message.role, message.content or "") for message in history] for history in (before, after))
    if new[: len(old)] == old:
        return list(range(len(old)))
    same = 0
    while same < min(len(old), len(new)) and old[same] == new[same]:
        same += 1
    # Messages were dropped or changed. A "yes" may now stand where another "yes" stood: what follows it tells them
    # apart, unless a later one was followed by the same.
    pairs = list(zip(old, old[1:], strict=False))
    return [at for at in range(same - 1) if pairs[at] not in pairs[at + 1 :]]


class MirabaseMemoryBlock(BaseMemoryBlock[str]):
    """Long-term memory for LlamaIndex's ``Memory`` on Mirabase.

    ``aget`` asks Mirabase for the context of the latest message (files, knowledge and distilled memories, within
    ``budget_tokens``) and returns it as a ``<mirabase_context>`` block. ``aput`` stores the messages ``Memory`` flushes
    out of its short-term buffer as one Mirabase conversation, from which Mirabase distills memories; the session id is
    ``Memory``'s own. A failed or slow read returns no context and a failed write is logged: memory never breaks the
    agent. Three failed reads in a row pause reading for 30 seconds.

    Pin the client to a Space (``mb.space(id)`` or ``mb.space_for(user_id)``) to keep users apart. Give the block to a
    :class:`MirabaseMemory` rather than to a plain ``Memory``, which puts what it returns in the system message: that
    changes with every question, and the model provider's prompt cache then misses the whole conversation.
    """

    name: str = Field(default="mirabase_memory", description="The name of the memory block.")
    description: str | None = Field(default="What Mirabase knows that bears on the conversation.")
    budget_tokens: int | None = Field(default=None, description="Size of the context pack, 500 to 16000 tokens.")
    spaces: Sequence[str] | Literal["all"] | None = Field(
        default=None, description="Read context from these Spaces instead of the client's own."
    )
    recall_timeout: float = Field(
        default=3.0, description="Seconds a read may take before the turn goes on without it."
    )
    recent_messages: int = Field(default=1, description="How many of the latest messages make up the query.")
    redact_secrets: bool = Field(default=True, description="Replace what looks like a credential before storing.")
    memory_instructions: str | None = Field(default=None, description="What to remember from these conversations.")
    session_id: str = Field(default_factory=lambda: f"session-{uuid.uuid4()}")

    # Private, so that printing or serialising the block never shows the client.
    _client: Mirabase = PrivateAttr()
    _failures: int = PrivateAttr(default=0)
    _paused_until: float = PrivateAttr(default=0.0)

    def __init__(self, client: Mirabase, **data: Any) -> None:
        super().__init__(**data)
        self._client = client

    async def _aget(self, messages: list[ChatMessage] | None = None, **block_kwargs: Any) -> str:
        recent = [m for m in (messages or []) if m.role != MessageRole.SYSTEM][-max(1, self.recent_messages) :]
        task = fit("\n".join(m.content or "" for m in recent), CONTEXT_TASK_MAX_CHARS)
        if not task or time.monotonic() < self._paused_until:
            return ""
        request: dict[str, Any] = {
            "render": "text",
            "options": RequestOptions(timeout=self.recall_timeout, max_retries=0),
        }
        if self.budget_tokens is not None:
            request["budget_tokens"] = self.budget_tokens
        if self.spaces is not None:
            request["spaces"] = self.spaces
        try:
            pack = await asyncio.to_thread(self._client.context, task, **request)
        except Exception as error:  # noqa: BLE001 - a failed read means no context, never a failed turn
            self._failures += 1
            if self._failures >= _PAUSE_AFTER_FAILURES:
                self._failures = 0
                self._paused_until = time.monotonic() + _PAUSE_SECONDS
            _log.warning("Mirabase context read failed; going on without it: %s", error)
            return ""
        self._failures = 0
        return context_block(pack)

    async def _aput(self, messages: list[ChatMessage]) -> None:
        batch = [
            {"role": _ROLES[m.role], "content": m.content}
            for m in messages
            if m.role in _ROLES and m.content and m.content.strip()
        ]
        if not any(message["role"] in ("user", "assistant") for message in batch):
            return
        session_id = next(
            (
                m.additional_kwargs["session_id"]
                for m in messages
                if isinstance(m.additional_kwargs.get("session_id"), str)
            ),
            self.session_id,
        )
        try:
            await asyncio.to_thread(
                self._client.conversations.add,
                batch,
                session_id=session_id,
                redact_secrets=self.redact_secrets,
                memory_instructions=self.memory_instructions,
            )
        except Exception as error:  # noqa: BLE001 - a failed write is reported, never raised into the agent
            _log.warning("Mirabase could not store %d messages: %s", len(batch), error)


class MirabaseMemory(Memory):
    """LlamaIndex's ``Memory``, with Mirabase's context placed so that the model provider's prompt cache keeps working.

    A provider caches a request as a prefix. ``Memory`` puts what its blocks return in the system message, or in front
    of the latest user message, and forgets it: the start of the request changes with every question. The context of a
    :class:`MirabaseMemoryBlock` goes at the end of the user message it was read for, is read once for that message, and
    is put back there in every later call, so each request starts with all of the one before. Other blocks go where
    ``insert_method`` says.

    Together the kept texts get the share of ``token_limit`` that is not reserved for the chat history
    (``1 - chat_history_token_ratio``). When they pass it, all but the newest are dropped at once. Each time the
    cache is missed, as it is when old messages are flushed. With large packs and the default ``token_limit`` that is
    every few questions: raise ``token_limit`` to what the model can take, or lower ``budget_tokens``. They live in this
    object: after a restart, earlier messages go out without them. Anthropic can refuse a request that replays thinking
    after any of these changes.
    """

    # What each user message was sent with, "" for nothing (also when the read failed: adding it halfway through a tool
    # loop would change the start of the request). By session, place in the whole conversation, and text.
    _sent: dict[tuple[str, int, str], str] = PrivateAttr(default_factory=dict)

    @classmethod
    def class_name(cls) -> str:
        return "MirabaseMemory"

    async def aget(self, input: str | ChatMessage | None = None, **block_kwargs: Any) -> list[ChatMessage]:  # noqa: A002
        ours = [block for block in self.memory_blocks if isinstance(block, MirabaseMemoryBlock)]
        others = [block for block in self.memory_blocks if not isinstance(block, MirabaseMemoryBlock)]
        messages = await Memory.aget(self.model_copy(update={"memory_blocks": others}), input=input, **block_kwargs)
        if not ours:
            return messages
        history = await self.aget_all(status=MessageStatus.ACTIVE)
        # The messages flushed so far. Counting them in gives a message the same place after the next flush.
        flushed = await self.sql_store.count_messages(self.session_id, status=MessageStatus.ARCHIVED)
        turns = {
            at: (self.session_id, flushed + at, message.content or "")
            for at, message in enumerate(history)
            if message.role == MessageRole.USER
        }
        question = history
        newest = max(turns, default=None)
        if isinstance(input, str) and (newest is None or turns[newest][2] != input):
            # Agents store the question before they ask for the messages, and most chat engines after.
            newest = len(history)
            turns[newest] = (self.session_id, flushed + newest, input)
            question = [*history, ChatMessage(role=MessageRole.USER, content=input)]
        # Only what this request can use: the messages that were flushed took theirs with them.
        sent = {key: self._sent[key] for key in turns.values() if key in self._sent}
        if newest is not None and turns[newest] not in sent:
            texts = [
                await block.aget(question[: newest + 1], session_id=self.session_id, **block_kwargs) for block in ours
            ]
            sent[turns[newest]] = "\n\n".join(text for text in texts if text)
            room = self.token_limit * (1 - self.chat_history_token_ratio)
            if sum(len(self.tokenizer_fn(text)) for text in sent.values() if text) > room:
                sent = {key: text if key == turns[newest] else "" for key, text in sent.items()}
        self._sent = sent
        before = len(messages) - len(history)
        placed = list(messages)
        for at, key in turns.items():
            text = sent.get(key)
            if not text:
                continue
            if at == len(history):
                # The question is not among the messages yet: the caller adds it after these.
                placed.append(ChatMessage(role=MessageRole.USER, content=text))
            else:
                message = messages[before + at]
                # A copy: a chat store may hand out the very objects it keeps. The empty line is for models whose
                # adapter joins the text blocks of a message into one string.
                blocks = [*message.blocks, TextBlock(text=f"\n\n{text}")]
                placed[before + at] = message.model_copy(update={"blocks": blocks})
        return placed

    async def aset(self, messages: list[ChatMessage]) -> None:
        before = await self.aget_all(status=MessageStatus.ACTIVE)
        await super().aset(messages)
        flushed = await self.sql_store.count_messages(self.session_id, status=MessageStatus.ARCHIVED)
        kept = {flushed + at for at in _still_the_same(before, messages)}
        self._sent = {key: text for key, text in self._sent.items() if key[1] in kept}

    async def areset(self, status: MessageStatus | None = None) -> None:
        await super().areset(status=status)
        self._sent = {}
