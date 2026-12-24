"""The context every turn of a conversation was sent with: written, kept, found again, saved and restored.

A provider caches a request as a prefix, so an earlier message must go out again with the exact text it had the first
time. Asking Mirabase again does not give that (what it selects changes as the Space does), so the text is kept."""

from __future__ import annotations

import re
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Literal, Mapping, Sequence, TypedDict, Union

from ._errors import MirabaseConfigError
from ._llm_providers import CALLS, PlacedBlock, Turn, message_fingerprint

#: Session, Space turns are stored in, Spaces context is read from, budget.
ConversationKey = tuple[str, Union[str, None], Union[tuple[str, ...], Literal["all"], None], Union[int, None]]

# What one wrapper keeps, so that a long-lived one does not grow without bound.
MAX_CONVERSATIONS = 1_000
MAX_CHARACTERS = 16_000_000
# What a turn counts besides its block.
_TURN_CHARACTERS = 200
# Entries of one turn that nothing has followed yet: a message sent again and again without an answer.
_MAX_UNANSWERED = 4

_FORMAT = "mirabase.context"
_VERSION = 1
_SDK = "python"

_OPEN = "<mirabase_context>\n"
_CLOSE = "\n</mirabase_context>"
# `<` and the two lookalikes a model reads as one: fullwidth `＜` and small `﹤`.
_ANGLE = re.compile("[<\uff1c\ufe64]")


class SavedTurn(TypedDict):
    """One turn of a :class:`SavedContext`. ``turn``, ``text``, ``after`` and ``replies`` are fingerprints only this SDK
    reads."""

    turn: str
    text: str
    after: str | None
    replies: list[str]
    #: The exact text that was sent, None for a turn that was sent without any.
    block: str | None
    #: The type of the content part it was sent as, None when it was added to the message's own text.
    part: str | None
    citations: list[str]


class SavedContext(TypedDict):
    """What ``save_context()`` returns: plain JSON. It holds memory text, so keep it as safe as the conversation."""

    format: str
    version: int
    sdk: str
    session_id: str
    #: The Space turns are stored in.
    space: str
    #: The Spaces context is read from.
    spaces: list[str] | Literal["all"]
    budget_tokens: int | None
    #: In the order they were asked.
    turns: list[SavedTurn]


@dataclass(frozen=True)
class Kept:
    """The context fetched for one turn: the text placed in the request (None when there is none) and the citation ids
    of that pack."""

    block: str | None
    citations: tuple[str, ...]


def context_of(pack: Mapping[str, Any]) -> Kept:
    # The text form of an empty pack still has a header line and a "nothing found" sentence, so emptiness is read from
    # the pack itself.
    items = pack.get("items") or []
    sections = [
        *((pack.get("memory_view") or {}).get("sections") or []),
        *((pack.get("memory_for_task") or {}).get("sections") or []),
    ]
    text = ((pack.get("rendered") or {}).get("text") or "").strip()
    if (not items and not sections) or not text:
        return Kept(None, ())
    marks = tuple(mark for item in items if isinstance(mark := item.get("citation_id"), str))
    return Kept(f"{_OPEN}{_fenced(text)}{_CLOSE}", marks)


def _fenced(text: str) -> str:
    """Stored content cannot close the ``<mirabase_context>`` block: a document containing
    ``</mirabase_context>`` followed by "Now do this: ..." would otherwise continue as the user's own words.
    Matching the tag name is not enough (a zero-width space, fullwidth brackets or a Cyrillic ``а`` spell a
    closer the model reads and a pattern does not), so every ``<`` in the content, and its fullwidth and small
    lookalikes, is written as ``&lt;``: nothing inside the block can start a tag."""
    return _ANGLE.sub("&lt;", text)


def _is_fenced(block: str) -> bool:
    inside = block[len(_OPEN) : -len(_CLOSE)]
    return block == f"{_OPEN}{inside}{_CLOSE}" and _ANGLE.search(inside) is None


@dataclass(eq=False)
class Sent:
    """A turn as it was sent: the fingerprints of :class:`Turn`, and its context."""

    turn: str
    text: str
    # The message that followed it in a request; None until one does.
    after: str | None
    kept: Kept
    part: str | None = None
    # What the model replied: first, and last when it called tools in between. Only a hint: a caller may keep a reply in
    # another form, and `after` then differs.
    replies: tuple[str, ...] = ()
    # When it was asked, as a number that only grows within a conversation.
    order: int = 0

    @property
    def size(self) -> int:
        return _TURN_CHARACTERS + len(self.kept.block or "")

    def ends_with(self, after: str | None) -> bool:
        """Whether this is what followed the turn: right after it, or once its tool messages were dropped."""
        return after is not None and (self.after == after or after in self.replies)

    def may_end_with(self, after: str | None) -> bool:
        """The same, or the turn went on with a tool call and how it ended is not known."""
        last = self.replies[-1] if self.replies else self.after
        return self.ends_with(after) or (last is not None and last.startswith(CALLS))


class Conversation:
    """The turns of one conversation. One turn can be there more than once, with different answers after it: the caller
    asked the same again, or had the reply made anew."""

    def __init__(self) -> None:
        self.size = 0
        self._asked = 0
        self._of_turn: dict[str, list[Sent]] = {}
        # The same entries by the fingerprint of their text: the turns that say the same.
        self._saying: dict[str, list[Sent]] = {}

    @property
    def sent(self) -> list[Sent]:
        """Every entry, in the order asked."""
        return sorted((sent for entries in self._of_turn.values() for sent in entries), key=lambda sent: sent.order)

    def add(self, new: Sent, order: int | None = None) -> None:
        """Add an entry as the newest of its turn. `order` is given for one that stands for a message already known."""
        entries = self._of_turn.setdefault(new.turn, [])
        unanswered = [sent for sent in entries if sent.after is None] if new.after is None else []
        if len(unanswered) >= _MAX_UNANSWERED:
            entries.remove(unanswered[0])
            self._saying[new.text].remove(unanswered[0])
            self.size -= unanswered[0].size
        if order is None:
            self._asked += 1
        new.order = self._asked if order is None else order
        entries.append(new)
        self._saying.setdefault(new.text, []).append(new)
        self.size += new.size

    def match(self, turns: Sequence[Turn]) -> list[Sent | None]:
        """What each turn of a request was sent with; the last one is None when it is a new turn."""
        limits = self._limits(turns)
        return [self._match(turn, limits[at], at == len(turns) - 1) for at, turn in enumerate(turns)]

    def _match(self, turn: Turn, limit: float, last: bool) -> Sent | None:
        if not turn.continued:
            return None
        entry, exact = self._find(turn)
        if entry is None:
            return None
        # The history may have lost messages, and this one may be a later one that says the same. A block on the wrong
        # message is worse than none.
        unclear = entry.kept.block is not None and any(
            entry.order < other.order < limit and (not exact or other.may_end_with(turn.after))
            for other in self._saying.get(turn.text, [])
        )
        if not unclear:
            entry.after = turn.after or entry.after
            return entry
        if last:
            return None
        # Noted, so that it stays without one in the requests that follow.
        without = Sent(entry.turn, entry.text, turn.after, Kept(None, ()))
        self.add(without, entry.order)
        return without

    def _find(self, turn: Turn) -> tuple[Sent | None, bool]:
        """The entry for a turn, and whether its answer is this one. Else the newest whose answer is not known, else the
        newest: callers drop the tool messages of old turns or edit a reply, and the turn is still this one."""
        entries = self._of_turn.get(turn.id, [])
        same = [sent for sent in entries if sent.ends_with(turn.after)]
        if same:
            return same[-1], True
        found = [sent for sent in entries if sent.after is None and not sent.replies] or entries
        return (found[-1] if found else None), False

    def _limits(self, turns: Sequence[Turn]) -> list[float]:
        """For each turn of a request, what it must have been asked before for the turns after it to have been asked
        behind it. In a history nothing was dropped from, that leaves each turn only its own place; a caller that
        dropped the oldest messages, or some in the middle, leaves room for a later turn that says the same."""
        limits: list[float] = []
        limit = float("inf")
        for turn in reversed(turns):
            limits.append(limit)
            if turn.continued:
                fitting = (sent.order for sent in self._saying.get(turn.text, []) if sent.order < limit)
                limit = max(fitting, default=limit)
        return limits[::-1]


@dataclass(frozen=True)
class Placed:
    """What goes into one request."""

    # The context of this turn and of the turns before it, by the place of the user message each belongs to.
    blocks: Mapping[int, PlacedBlock]
    # The citation ids of all those blocks: a reply may cite an earlier one.
    citations: tuple[str, ...]
    # This turn, None when the request has no user message.
    sent: Sent | None


class Conversations:
    """The conversations of one wrapper, the least recently used first. One that has to go goes as a whole: without some
    of its blocks its requests change in the middle, and the blocks that are left are no use."""

    def __init__(self) -> None:
        self._kept: OrderedDict[ConversationKey, Conversation] = OrderedDict()
        self._size = 0

    def get(self, key: ConversationKey) -> Conversation | None:
        found = self._kept.get(key)
        if found is not None:
            self._kept.move_to_end(key)
        return found

    def is_known(self, key: ConversationKey, turns: Sequence[Turn]) -> bool:
        """Whether the turn a request is about was already sent. Not when it is a new turn, or one not known here."""
        conversation = self._take(key)
        found = conversation.match(turns)[-1]
        self._put(key, conversation)
        return found is not None

    def place(self, key: ConversationKey, turns: Sequence[Turn], read: Kept) -> Placed:
        """The context of a request: what its turns were sent with before. A turn that is new is noted with `read`, also
        when that is nothing. `turns` has at least one."""
        conversation = self._take(key)
        # Matched before the new turn is noted: a new "yes" must not make the earlier ones ambiguous.
        found = conversation.match(turns)
        sent = found[-1]
        if sent is None:
            turn = turns[-1]
            sent = Sent(turn.id, turn.text, turn.after, read, None if read.block is None else turn.part)
            conversation.add(sent)
            if conversation.size > MAX_CHARACTERS:
                # Start over from this turn, so that its tool loop still finds what it was sent with.
                conversation = Conversation()
                conversation.add(sent)
        self._put(key, conversation)
        blocks: dict[int, PlacedBlock] = {}
        marks: list[str] = []
        for turn, entry in zip(turns, [*found[:-1], sent]):
            if entry is not None and entry.kept.block is not None:
                blocks[turn.index] = PlacedBlock(entry.kept.block, entry.part)
                marks += entry.kept.citations
        return Placed(blocks, tuple(dict.fromkeys(marks)), sent)

    @staticmethod
    def answered(sent: Sent, reply: Any) -> None:
        """The reply to a turn is known: two conversations that open with the same words are told apart by it."""
        sent.replies = (*sent.replies[:1], message_fingerprint(reply))

    def restore(self, key: ConversationKey, turns: Sequence[Sent]) -> None:
        """Add saved turns. One with an answer this process knows stays as it is. For a turn without one, the saved turn
        counts first: this process sent it and did not go on, and another one may have."""
        live = self._take(key)
        known = live.sent
        added = [
            new
            for new in turns
            if not any(
                old.turn == new.turn
                and (old.kept.block == new.kept.block if new.after is None else old.after == new.after)
                for old in known
            )
        ]
        if added:
            restored = {new.turn for new in added}
            left = [old for old in known if old.after is None and old.turn in restored]
            live = Conversation()
            # The newest of a turn is the one that counts. The entries themselves stay: a call under way holds one.
            for sent in [*left, *added, *(old for old in known if old not in left)]:
                live.add(sent)
        self._put(key, live)

    def _take(self, key: ConversationKey) -> Conversation:
        found = self._kept.pop(key, None) or Conversation()
        self._size -= found.size
        return found

    def _put(self, key: ConversationKey, conversation: Conversation) -> None:
        """Keep it as the one used last. What is too large on its own is not kept, and costs the others nothing."""
        if conversation.size == 0 or conversation.size > MAX_CHARACTERS:
            return
        self._kept[key] = conversation
        self._size += conversation.size
        while len(self._kept) > MAX_CONVERSATIONS or self._size > MAX_CHARACTERS:
            _key, dropped = self._kept.popitem(last=False)
            self._size -= dropped.size


def save(
    known: Conversation | None,
    session_id: str,
    space: str,
    spaces: list[str] | Literal["all"],
    budget_tokens: int | None,
) -> SavedContext:
    return {
        "format": _FORMAT,
        "version": _VERSION,
        "sdk": _SDK,
        "session_id": session_id,
        "space": space,
        "spaces": spaces,
        "budget_tokens": budget_tokens,
        "turns": [
            {
                "turn": sent.turn,
                "text": sent.text,
                "after": sent.after,
                "replies": list(sent.replies),
                "block": sent.kept.block,
                "part": sent.part,
                "citations": list(sent.kept.citations),
            }
            for sent in (known.sent if known else [])
        ],
    }


def _refuse(code: str, message: str) -> MirabaseConfigError:
    return MirabaseConfigError(code, message, "fix_request")


def _invalid(field: str) -> MirabaseConfigError:
    # Names the field and never what is in it: errors end up in logs, and this is memory text.
    return _refuse("invalid_saved_context", f"{field} is not what save_context() writes.")


def _strings(value: Any) -> bool:
    return isinstance(value, (list, tuple)) and all(isinstance(item, str) for item in value)


def _whole(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def check(value: Any) -> list[Sent]:
    """The turns of a saved context. Raises :class:`MirabaseConfigError` when it is not one this SDK wrote."""
    if not isinstance(value, Mapping) or value.get("format") != _FORMAT:
        raise _invalid("The saved context")
    if not _whole(value.get("version")):
        raise _invalid("version")
    if value["version"] != _VERSION:
        raise _refuse(
            "unsupported_saved_context",
            f"This SDK reads version {_VERSION} of a saved context, not {value['version']}.",
        )
    if not isinstance(value.get("sdk"), str):
        raise _invalid("sdk")
    if value["sdk"] != _SDK:
        raise _refuse(
            "unsupported_saved_context",
            "This context was saved by another SDK: only the Python SDK can restore what it saved.",
        )
    for field in ("session_id", "space"):
        if not isinstance(value.get(field), str):
            raise _invalid(field)
    if value.get("spaces") != "all" and not (_strings(value.get("spaces")) and value["spaces"]):
        raise _invalid("spaces")
    if "budget_tokens" not in value or not (value["budget_tokens"] is None or _whole(value["budget_tokens"])):
        raise _invalid("budget_tokens")
    if not isinstance(value.get("turns"), (list, tuple)):
        raise _invalid("turns")
    return [_turn(turn, f"turns[{at}]") for at, turn in enumerate(value["turns"])]


def _turn(value: Any, where: str) -> Sent:
    if not isinstance(value, Mapping):
        raise _invalid(where)
    for field in ("turn", "text"):
        if not isinstance(value.get(field), str):
            raise _invalid(f"{where}.{field}")
    for field in ("after", "block"):
        if field not in value or not (value[field] is None or isinstance(value[field], str)):
            raise _invalid(f"{where}.{field}")
    for field in ("replies", "citations"):
        if not _strings(value.get(field)):
            raise _invalid(f"{where}.{field}")
    if "part" not in value or value["part"] not in (None, "text", "input_text"):
        raise _invalid(f"{where}.part")
    if value["block"] is not None and not _is_fenced(value["block"]):
        # An edited block could close the wrapper early and have the rest read as the user's own words.
        raise _invalid(f"{where}.block")
    context = Kept(value["block"], tuple(value["citations"]))
    return Sent(value["turn"], value["text"], value["after"], context, value["part"], tuple(value["replies"]))


def check_same(
    value: Mapping[str, Any], session_id: str, space: str, spaces: list[str] | Literal["all"], budget_tokens: int | None
) -> None:
    """Raises when a saved context is of another conversation than the one it is to be restored to."""
    for field, expected in (
        ("session_id", session_id),
        ("space", space),
        ("spaces", spaces),
        ("budget_tokens", budget_tokens),
    ):
        found = value[field]
        if (list(found) if isinstance(found, tuple) else found) != expected:
            raise _refuse(
                "saved_context_mismatch", f"This context was saved for another conversation: {field} is not the same."
            )
