"""The short path: ``mb.remember``, ``mb.recall``, ``mb.forget``.

Each is one request to an operation that also has a full method (``memories.create``, ``conversations.add``,
``context``, ``memories.forget``); reach for those when you need an option these leave out.
"""

from __future__ import annotations

import math
import uuid
from dataclasses import replace
from typing import TYPE_CHECKING, Any, Literal, Sequence, TypedDict

from ._errors import MirabaseError
from ._generated import types
from ._http import RequestOptions
from ._resource import one_space

if TYPE_CHECKING:
    from ._client import Mirabase

_RECALL_BUDGET_TOKENS = 2500
# ``task`` is limited to 1000 characters by the service; the end of a long query says what is being asked.
_QUERY_MAX = 1000
# The first poll of a memory's processing after this many seconds; later polls back off (``_poll_processing``).
_REMEMBER_POLL_SECONDS = 0.5
# The longest ``Prefer: wait`` the service accepts on a conversation write without ``for=memories``.
_PREFER_WAIT_MAX_SECONDS = 10


def _prefer_wait_seconds(wait_seconds: float) -> int:
    """``wait_seconds`` as the service's ``Prefer: wait``, which takes whole seconds up to 10 and answers 400 to
    anything else: rounded up, and capped, so the value a sentence accepts does not refuse the write of messages."""
    if not wait_seconds > 0:
        return 0
    return _PREFER_WAIT_MAX_SECONDS if wait_seconds >= _PREFER_WAIT_MAX_SECONDS else math.ceil(wait_seconds)


class Remembered(TypedDict, total=False):
    """What ``remember`` stored. ``kind`` is ``"memory"`` (with ``memory``) or ``"conversation"`` (with
    ``session_id`` and ``receipt``); ``id`` is the memory's id or the conversation Entry's. With ``wait_seconds``,
    a memory also has ``searchable``: whether search finds it yet."""

    kind: Literal["memory", "conversation"]
    id: str
    memory: types.Memory
    searchable: bool
    session_id: str
    receipt: types.IngestReceipt


class RecallCitation(TypedDict, total=False):
    id: str
    title: str
    entry_id: str
    version_id: str
    path: str
    url: str


class Recalled(TypedDict):
    """``text`` is ready for a system prompt: the context inside ``<mirabase_context>`` tags, with every ``<`` of
    the stored content escaped so nothing in it can close the block; empty when nothing was found. ``citations``
    are the sources it cites as ``[c1]``, ``[c2]``; ``tokens`` is what the service measured ``text`` at; ``pack``
    is the whole context pack."""

    text: str
    citations: list[RecallCitation]
    tokens: int
    pack: types.ContextResponse


def remember(
    mb: "Mirabase",
    content: str | Sequence[types.ConversationMessage],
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
    space = one_space(space, space_id)
    if isinstance(content, str):
        body: dict[str, Any] = {"scope": scope, "kind": kind or "decision", "text": content}
        # Account memory is in no Space; the others default to the client's Space inside ``create``.
        if space is not None and scope != "account":
            body["space_id"] = space
        if pinned is not None:
            body["pinned"] = pinned
        if idempotency_key is not None:
            options = replace(options or RequestOptions(), idempotency_key=idempotency_key)
        memory = mb.memories.create(body, options=options)  # type: ignore[arg-type]
        entry_id = memory.get("entry_id")
        if wait_seconds is None or entry_id is None:
            return {"kind": "memory", "id": memory["id"], "memory": memory}
        searchable = _searchable_within(mb, entry_id, wait_seconds, options)
        return {"kind": "memory", "id": memory["id"], "memory": memory, "searchable": searchable}
    session = session_id or f"remember-{uuid.uuid4()}"
    receipt = mb.conversations.add(
        list(content),
        session_id=session,
        space=space,
        redact_secrets=redact_secrets,
        wait=None if wait_seconds is None else _prefer_wait_seconds(wait_seconds),
        wait_for_memories=wait_for_memories,
        idempotency_key=idempotency_key,
        options=options,
    )
    return {"kind": "conversation", "id": receipt["entry_id"], "session_id": session, "receipt": receipt}


def _searchable_within(mb: "Mirabase", entry_id: str, wait_seconds: float, options: RequestOptions | None) -> bool:
    """Polls the memory's Entry until search finds it (``stage`` ``enriching`` or ``ready``) or the time runs out.
    Only running out of time is answered with ``False``; any other failure of the read is raised."""
    # Only what applies to a read: the write's own idempotency key and headers are not sent with the polls.
    read = None if options is None else RequestOptions(
        timeout=options.timeout, max_retries=options.max_retries, on_response=options.on_response
    )
    try:
        status = mb.entries.wait_until(
            entry_id, until="searchable", timeout=wait_seconds if wait_seconds > 0 else 0.0, poll_interval=_REMEMBER_POLL_SECONDS,
            options=read,
        )
    except MirabaseError as error:
        if error.code == "wait_timeout":
            return False
        raise
    return status.get("stage") != "failed"


def recall(
    mb: "Mirabase",
    query: str,
    *,
    space: str | None = None,
    space_id: str | None = None,
    spaces: Sequence[str] | Literal["all"] | None = None,
    budget_tokens: int | None = None,
    options: RequestOptions | None = None,
) -> Recalled:
    space = one_space(space, space_id)
    from ._llm_context import context_of

    pack = mb.context(
        query[-_QUERY_MAX:],
        space=space,
        spaces=spaces,
        render="compact",
        budget_tokens=budget_tokens or _RECALL_BUDGET_TOKENS,
        options=options,
    )
    kept = context_of(pack)
    if kept.block is None:
        return {"text": "", "citations": [], "tokens": 0, "pack": pack}
    citations: list[RecallCitation] = []
    for item in pack.get("items") or []:
        citation: RecallCitation = {
            "id": item["citation_id"],
            "title": item.get("title", ""),
            "entry_id": item["entry_id"],
            "version_id": item.get("version_id", ""),
        }
        if "path" in item:
            citation["path"] = item["path"]
        if "url" in item:
            citation["url"] = item["url"]
        citations.append(citation)
    tokens = (pack.get("rendered") or {}).get("tokens", pack.get("tokens_used", 0))
    return {"text": kept.block, "citations": citations, "tokens": tokens, "pack": pack}


def forget(mb: "Mirabase", memory_id: str, *, options: RequestOptions | None = None) -> types.MemoryForgetReceipt:
    return mb.memories.forget(memory_id, options=options)
