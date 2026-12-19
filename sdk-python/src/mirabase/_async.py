from __future__ import annotations

import asyncio
from typing import Any, Callable, Literal, Sequence

from ._client import Mirabase
from ._generated import types
from ._http import RequestOptions
from ._processing import AsyncProcessing
from ._resource import Resource
from ._simple import Recalled, Remembered
from ._stream import AnswerStream

_END = object()


class _AsyncIterator:
    """``async for`` over a sync iterator; each step runs on a worker thread."""

    def __init__(self, target: Any) -> None:
        self._target = target
        self._iterator: Any = None

    def __aiter__(self) -> "_AsyncIterator":
        return self

    async def __anext__(self) -> Any:
        if self._iterator is None:
            self._iterator = iter(self._target)
        item = await asyncio.to_thread(next, self._iterator, _END)
        if item is _END:
            raise StopAsyncIteration
        return item

    def __getattr__(self, name: str) -> Any:
        value = getattr(self._target, name)
        if not callable(value):
            return value

        async def call(*args: Any, **kwargs: Any) -> Any:
            return await asyncio.to_thread(value, *args, **kwargs)

        return call


class AsyncAnswerStream:
    """``AnswerStream`` for ``asyncio``: ``async with`` and ``async for``; each read runs on a worker thread."""

    def __init__(self, target: AnswerStream) -> None:
        self._target = target

    @property
    def text(self) -> str:
        """The answer text so far. A ``replace`` event empties it and the final event sets it."""
        return self._target.text

    async def final_answer(self) -> Any:
        """Read the rest of the stream and return the answer."""
        return await asyncio.to_thread(self._target.final_answer)

    async def aclose(self) -> None:
        """Stop reading and close the connection."""
        # Not on a worker thread: the reading step may be holding one while it waits for data, and only closing the
        # connection brings it back.
        self._target.close()

    close = aclose

    async def __aenter__(self) -> "AsyncAnswerStream":
        await asyncio.to_thread(self._target.__enter__)
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.aclose()

    def __aiter__(self) -> "AsyncAnswerStream":
        return self

    async def __anext__(self) -> Any:
        try:
            event = await asyncio.to_thread(next, self._target, _END)
        except asyncio.CancelledError:
            self._target.close()
            raise
        if event is _END:
            raise StopAsyncIteration
        return event


def _lazy_result(value: Any) -> Any:
    return AsyncAnswerStream(value) if isinstance(value, AnswerStream) else _AsyncIterator(value)


def _wrap_callable(function: Callable[..., Any]) -> Callable[..., Any]:
    if getattr(function, "__mirabase_lazy__", False):
        return lambda *args, **kwargs: _lazy_result(function(*args, **kwargs))

    async def call(*args: Any, **kwargs: Any) -> Any:
        return await asyncio.to_thread(function, *args, **kwargs)

    return call


class _AsyncResource:
    def __init__(self, target: Resource) -> None:
        self._target = target

    def __getattr__(self, name: str) -> Any:
        value = getattr(self._target, name)
        if isinstance(value, Resource):
            return _AsyncResource(value)
        return _wrap_callable(value) if callable(value) else value

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        return _wrap_callable(type(self._target).__call__.__get__(self._target))(*args, **kwargs)


class AsyncMirabase:
    """``Mirabase`` for ``asyncio``, with the same resources and arguments.

    Every method is awaited, except lists, ``changes.watch`` and ``answer.stream``, which are read with
    ``async for``.
    Requests run on worker threads, so cancelling a task stops waiting but not the request in flight.
    """

    def __init__(self, *, _client: Mirabase | None = None, **options: Any) -> None:
        self._client = _client if _client is not None else Mirabase(**options)

    def __getattr__(self, name: str) -> Any:
        value = getattr(self._client, name)
        return _AsyncResource(value) if isinstance(value, Resource) else value

    @property
    def processing(self) -> AsyncProcessing:
        """``processing`` with waits that sleep on the event loop, so cancelling the task stops the wait."""
        return AsyncProcessing(self._client.processing)

    def space(self, space_id: str) -> "AsyncMirabase":
        return AsyncMirabase(_client=self._client.space(space_id))

    async def space_id(self, override: str | None = None) -> str:
        """The Space a call that names none is made in: ``override``, else the client's pin, else the
        account's default Space (looked up once)."""
        return await asyncio.to_thread(self._client.space_id, override)

    async def space_for(
        self, external_id: str, *, name: str | None = None, description: str | None = None
    ) -> "AsyncMirabase":
        client = await asyncio.to_thread(self._client.space_for, external_id, name=name, description=description)
        return AsyncMirabase(_client=client)

    async def aclose(self) -> None:
        """Close the idle connections the client keeps open between calls."""
        self._client.close()

    async def __aenter__(self) -> "AsyncMirabase":
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.aclose()

    async def remember(
        self,
        content: "str | Sequence[types.ConversationMessage]",
        *,
        session_id: str | None = None,
        space: str | None = None,
        space_id: str | None = None,
        kind: str | None = None,
        scope: Literal["project", "agent", "account"] = "project",
        pinned: bool | None = None,
        redact_secrets: bool = True,
        wait_for_memories: int | None = None,
        wait_seconds: float | None = None,
        idempotency_key: str | None = None,
        options: RequestOptions | None = None,
    ) -> Remembered:
        return await asyncio.to_thread(
            self._client.remember,
            content,
            session_id=session_id,
            space=space,
            space_id=space_id,
            kind=kind,
            scope=scope,
            pinned=pinned,
            redact_secrets=redact_secrets,
            wait_for_memories=wait_for_memories,
            wait_seconds=wait_seconds,
            idempotency_key=idempotency_key,
            options=options,
        )

    async def recall(
        self,
        query: str,
        *,
        space: str | None = None,
        space_id: str | None = None,
        spaces: "Sequence[str] | Literal['all'] | None" = None,
        budget_tokens: int | None = None,
        options: RequestOptions | None = None,
    ) -> Recalled:
        return await asyncio.to_thread(
            self._client.recall,
            query,
            space=space,
            space_id=space_id,
            spaces=spaces,
            budget_tokens=budget_tokens,
            options=options,
        )

    async def forget(self, memory_id: str, *, options: RequestOptions | None = None) -> types.MemoryForgetReceipt:
        return await asyncio.to_thread(self._client.forget, memory_id, options=options)

    async def whoami(self, *, options: RequestOptions | None = None) -> types.Whoami:
        return await asyncio.to_thread(self._client.whoami, options=options)
