"""Everything that knows the fields of the model APIs: finding the opening message of each turn in a request, placing
context in a request, and reading text from replies and stream events. The memory layer in `_llm.py` knows none of
them."""

from __future__ import annotations

import copy
import hashlib
import json
import re
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Sequence


def get(value: Any, key: str) -> Any:
    """Read `key` from a message or reply, which may be a dict or a provider SDK object (callers put the previous reply
    object straight back into messages)."""
    if isinstance(value, Mapping):
        return value.get(key)
    return getattr(value, key, None)


def sequence(value: Any) -> list[Any]:
    return list(value) if isinstance(value, (list, tuple)) else []


_TEXT_PARTS = ("text", "input_text", "output_text")


def _texts_of(content: Any) -> list[str]:
    if isinstance(content, str):
        return [content]
    return [
        text
        for part in sequence(content)
        if get(part, "type") in _TEXT_PARTS and isinstance(text := get(part, "text"), str)
    ]


def _fingerprint(text: str) -> str:
    """A short fingerprint of a text. Turns are identified by it rather than by the text: a long document pasted by the
    user should not be kept a second time in the wrapper."""
    return f"{len(text)}.{hashlib.blake2b(text.encode('utf-8', 'surrogatepass'), digest_size=8).hexdigest()}"


@dataclass(frozen=True)
class Turn:
    """The opening message of one turn of the user's, and whether other messages (tool results, intermediate assistant
    replies) already follow it."""

    # None when the opening message has no text (an image only) or there is no user message.
    user_text: str | None
    # True when messages follow the opening one: a call whose last turn is continued is a step of a tool loop.
    continued: bool
    # Tells this turn from the others of its conversation: what its opening message says, and what the opening messages
    # before it say. Its own text alone cannot tell apart two consecutive turns that both say "ok": the second turn's
    # tool loop would be taken for a continuation of the first.
    id: str
    # Where the opening message sits in the request.
    index: int = -1
    # A fingerprint of what the opening message says, on its own.
    text: str = ""
    # A fingerprint of the message right after it, None while nothing follows. After a caller dropped the start of the
    # history, a "yes" can stand where another "yes" stood: what was answered to it tells them apart.
    after: str | None = None
    # How its context is added: as a part of this type, or, when None, to the end of its text.
    part: str | None = None


NO_TURN = Turn(None, False, "")


def _opens_a_turn(message: Any) -> bool:
    if get(message, "role") != "user":
        return False
    # Anthropic sends tool results as `user` messages too: one made only of `tool_result` blocks opens no turn.
    blocks = sequence(get(message, "content"))
    return not (blocks and all(get(block, "type") == "tool_result" for block in blocks))


# Starts the fingerprint of a message with tool calls: the turn went on after it.
CALLS = "calls."


def message_fingerprint(message: Any) -> str:
    """What a message says: its role, its text and the ids of its tool calls. Not the whole object: between two requests
    callers move ``cache_control``, join the text blocks of a reply, drop thinking blocks and empty fields, and the
    message is still the same one. White space does not count, because joining adds or removes it."""
    content = get(message, "content")
    ids = [get(message, "call_id"), get(message, "tool_call_id")]
    ids += [get(call, "id") for call in sequence(get(message, "tool_calls"))]
    for part in sequence(content):
        ids += [get(part, "id") if get(part, "type") == "tool_use" else None, get(part, "tool_use_id")]
    known = [one for one in ids if isinstance(one, str)]
    kind = get(message, "role") or get(message, "type")
    said = _fingerprint(json.dumps([str(kind), "".join("".join(_texts_of(content)).split()), known]))
    return f"{CALLS}{said}" if known else said


def _after(messages: Sequence[Any], index: int) -> str | None:
    # Reasoning items of the Responses API are passed over: they say nothing that can be compared, and callers leave
    # them out later.
    following = (message for message in messages[index + 1 :] if get(message, "type") != "reasoning")
    message = next(following, None)
    return None if message is None else message_fingerprint(message)


def _changed(value: Any, field: str, to: Any) -> Any:
    """A copy of a dict or of a provider SDK object with one field changed."""
    if isinstance(value, Mapping):
        return {**value, field: to}
    changed = copy.copy(value)
    setattr(changed, field, to)
    return changed


# Content parts only the Responses form of a message has, where a text part is called `input_text`. `input_audio` is not
# one of them: Chat Completions has it too, next to `text` parts.
_RESPONSES_PARTS = ("input_text", "input_image", "input_file")


def _part_for(content: Any, as_parts: bool) -> str | None:
    if not isinstance(content, (list, tuple)):
        return "text" if as_parts else None
    return "input_text" if any(get(part, "type") in _RESPONSES_PARTS for part in content) else "text"


@dataclass(frozen=True)
class PlacedBlock:
    """Context as it stands in a request: the text, and the form it was first sent in (see ``Turn.part``)."""

    block: str
    part: str | None


class Provider:
    # Whether context goes into a part of its own also when a message is a string.
    as_parts = False

    def turns(self, request: dict[str, Any]) -> list[Turn]:
        """Every turn of the conversation in this request, oldest first. The last one is the turn being answered."""
        messages = sequence(request.get("messages"))
        found: list[Turn] = []
        so_far = ""
        for index, message in enumerate(messages):
            if _opens_a_turn(message):
                content = get(message, "content")
                text = "\n".join(_texts_of(content)).strip()
                own = _fingerprint(text)
                so_far = _fingerprint(f"{so_far}\x00{own}")
                after, part = _after(messages, index), _part_for(content, self.as_parts)
                found.append(Turn(text or None, index < len(messages) - 1, so_far, index, own, after, part))
        return found

    @staticmethod
    def _with_block(message: Any, placed: PlacedBlock) -> Any:
        """A copy of a user message with a block at its end. The caller's message, and the list in it, stay as they are.

        A block keeps the form it was first sent in, also when the caller has turned the text of a message into a list
        with that one text, or back, to move a cache breakpoint: an API reads the two as the same thing, but not a text
        with the block in it and a text with the block next to it."""
        content, block, kind = get(message, "content"), placed.block, placed.part
        if isinstance(content, str):
            if kind is None:
                return _changed(message, "content", f"{content}\n\n{block}")
            return _changed(message, "content", [{"type": kind, "text": content}, {"type": kind, "text": block}])
        if not isinstance(content, (list, tuple)):
            return message
        only = content[0] if len(content) == 1 else None
        if kind is None and get(only, "type") in _TEXT_PARTS and isinstance(text := get(only, "text"), str):
            return _changed(message, "content", [_changed(only, "text", f"{text}\n\n{block}")])
        return _changed(message, "content", [*content, {"type": kind or _part_for(content, True), "text": block}])

    def inject(self, request: dict[str, Any], blocks: Mapping[int, PlacedBlock]) -> dict[str, Any]:
        """A request in which the user message at each index ends with its block of context.

        The end of the user's own message, and not the system prompt, because providers cache a request as a prefix:
        text that changes with every question must come after everything that stays the same."""
        messages = request.get("messages")
        if not blocks or not isinstance(messages, (list, tuple)):
            return request
        placed = [self._with_block(message, blocks[at]) if at in blocks else message for at, message in enumerate(messages)]
        return {**request, "messages": placed}

    def reply_text(self, response: Any) -> str:
        raise NotImplementedError

    def reply_message(self, response: Any) -> Any:
        """The assistant message in a reply, as the caller will put it into the next request, or None."""
        raise NotImplementedError

    def deltas(self) -> Callable[[Any], str]:
        """A reader for one pass over a stream: the text an event adds, or ""."""
        raise NotImplementedError


class OpenAIChat(Provider):
    def reply_text(self, response: Any) -> str:
        choices = sequence(get(response, "choices"))
        content = get(get(choices[0], "message"), "content") if choices else None
        return content if isinstance(content, str) else ""

    def reply_message(self, response: Any) -> Any:
        choices = sequence(get(response, "choices"))
        return get(choices[0], "message") if choices else None

    def deltas(self) -> Callable[[Any], str]:
        def read(chunk: Any) -> str:
            # The final chunk that carries usage has empty `choices`; with `n > 1` only the first choice is recorded.
            for choice in sequence(get(chunk, "choices")):
                if get(choice, "index") not in (None, 0):
                    continue
                content = get(get(choice, "delta"), "content")
                return content if isinstance(content, str) else ""
            return ""

        return read


class AnthropicMessages(Provider):
    # The API's own form of a message with two texts.
    as_parts = True

    def reply_text(self, response: Any) -> str:
        text = ""
        apart = False
        for block in sequence(get(response, "content")):
            kind = get(block, "type")
            piece = get(block, "text")
            if kind == "text" and isinstance(piece, str):
                # A reply with citations is split into adjacent blocks, joined directly; only texts separated by a tool
                # call get a newline.
                text += f"\n{piece}" if apart and text else piece
                apart = False
            elif kind not in ("thinking", "redacted_thinking"):
                apart = True
        return text

    def reply_message(self, response: Any) -> Any:
        content = get(response, "content")
        return {"role": "assistant", "content": content} if isinstance(content, (list, tuple)) else None

    def deltas(self) -> Callable[[Any], str]:
        last: list[Any] = []

        def read(event: Any) -> str:
            delta = get(event, "delta")
            if get(event, "type") != "content_block_delta" or get(delta, "type") != "text_delta":
                return ""
            piece = get(delta, "text")
            if not isinstance(piece, str):
                return ""
            index = get(event, "index")
            apart = bool(last) and isinstance(index, int) and isinstance(last[0], int) and index > last[0] + 1
            last[:] = [index]
            return f"\n{piece}" if apart else piece

        return read


# The spaces before a mark are removed with it ("Friday [c1]." becomes "Friday."); nothing else changes.
# The spaces are matched from the start of a whitespace run (``(?<![ \t])``): otherwise a long run with no mark after it
# is rescanned to its end from every position, which is quadratic.
_MARKS = re.compile(r"(?<![ \t])[ \t]*(?<![\w\]])((?:\[\s*c\d+(?:\s*[,;]\s*c\d+)*\s*\])+)")
_MARK_ID = re.compile(r"c\d+")


def without_citation_marks(text: str, citation_ids: Sequence[str]) -> str:
    """Remove the pack's citation marks (``[c1]``, ``[c1, c2]``) from text that is about to be stored.

    The first line of the context asks the model to cite with ``[c1]``, so replies carry these marks. A mark means
    something only within its pack: when the stored text is retrieved later, its ``[c1]`` would collide with the
    ``[c1]`` of the new pack. Only marks that exist in this pack are removed, and one that directly follows a letter or
    digit (``row[c1]``) is left alone."""
    if not citation_ids:
        return text
    known = set(citation_ids)
    return _MARKS.sub(lambda match: "" if all(mark in known for mark in _MARK_ID.findall(match.group(1))) else match.group(0), text)
