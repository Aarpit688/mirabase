"""Memory for a model client you already have: wrap it once, and every chat call reads from Mirabase
before it runs and writes the turn back after.

    mb = Mirabase()
    openai = wrap_openai(OpenAI(), mb, session_id="chat-42")
    reply = openai.chat.completions.create(model=model, messages=messages)

What a wrapped ``create`` does:

- **Before the call** it takes the last user message as the task, asks ``context`` for a pack rendered as
  text, and adds that text at the end of that user message, inside ``<mirabase_context>`` tags. The objects
  you passed are never modified. Nothing is added when there is no user text or the pack is empty.
- **In every later call** of the conversation the earlier user messages get the same text again, so each request
  starts with all of the one before and the provider's prompt cache keeps working. You go on passing your own
  messages, without that text. It is kept in this process, by ``session_id``, Space and budget: give every
  conversation its own ``session_id``. After a restart, on another server or with a new wrapper, the earlier messages
  go out without it, unless ``client.mirabase.save_context()`` and ``restore_context()`` carry it over: the model no
  longer sees it and the cache is missed. If you replay Anthropic ``thinking`` blocks, that request and all later
  ones can be refused with a 400, until you remove those blocks or set ``prefix_mismatch_behavior: "drop_block"``.
- **Where it reads and writes.** One Space: ``space`` when you give it, otherwise the Mirabase client's Space
  (the one it is pinned to, else your default Space). Turns are stored there and context is read from there,
  so what one end user said is never put in front of another as long as each has a Space. ``recall_spaces``
  reads from other Spaces instead, or from every Space the key can read.
- **After the call** it stores the turn as a conversation batch (``entries.ingest``, ``kind: "conversation"``):
  the user message and the text of the reply. Tool calls, tool results, images and thinking are not stored.
  A reply without text (a tool call only) stores nothing yet; the user message goes in with the first reply
  of that turn that has text. Further calls of the same turn (a tool loop) reuse the turn's context and do not
  store the user message twice.
- **Citation marks.** The context tells the model to cite sources as ``[c1]``, so replies can carry such marks.
  You get the reply as the model wrote it. The stored copy has the marks of the packs in that request removed:
  they mean nothing outside the pack they came from.
- **Streaming** (``stream=True``): context is added the same way. You get the provider's own stream object;
  the reply text is put together as its events pass and stored when the stream ends. Stop early (``break``,
  ``close()``) and nothing is stored.
- **The memory layer never fails your call.** If reading context fails or takes longer than ``recall_timeout``
  the request goes out without it, and after three failures in a row reading is skipped for 30 seconds. If
  storing fails the error goes to ``on_error``. Without ``on_error``, the first failure of each kind is a
  ``RuntimeWarning``. Turns are stored on worker threads, so ``create`` does not wait for Mirabase; the
  interpreter waits for them when it exits, and ``client.mirabase.flush()`` waits earlier. With
  ``background=False`` the turn is stored before ``create`` returns (one attempt, at most ``retain_timeout``).
- **Credentials.** ``redact_secrets`` (on by default) asks Mirabase to replace what looks like a credential
  before the turn is stored: private keys, JWTs, bearer tokens, well-known API key formats, ``password=…``.
  It is a safety net, not a guarantee, and it happens on the service: the text leaves your process as it is.

One call can change the Space, the session, the budget, or turn either half off, with a ``mirabase``
argument that is read by the wrapper and never sent to the provider:

    openai.chat.completions.create(model=model, messages=messages, mirabase={"session_id": "chat-43"})

Async clients (``AsyncOpenAI``, ``AsyncAnthropic``) are wrapped the same way; Mirabase requests then run on
threads of their own, so the event loop is never blocked and its shared thread pool is left alone.

Only ``chat.completions.create`` (OpenAI) and ``messages.create`` (Anthropic) have memory, on the client you
get back and on the clients its ``with_options()`` and ``copy()`` return. Other ways to run a chat call do not
go through them and run **without memory**: OpenAI's ``responses.*``, ``chat.completions.parse()`` and
``.stream()``; Anthropic's ``messages.stream()``, ``messages.parse()``, ``beta.messages.*``; and
``with_raw_response`` / ``with_streaming_response`` on either. The first use of each on a wrapped client
reports a ``memory_not_applied`` error with stage ``"unsupported"``, and the call itself runs as usual.

The clients are matched by shape. This module does not import ``openai`` or ``anthropic``.
"""

from __future__ import annotations

import inspect
import threading
import time
import uuid
import warnings
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import wait as wait_for_futures
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, Literal, Mapping, NamedTuple, Sequence, TypedDict, TypeVar, Union, cast

from ._async import AsyncMirabase
from ._client import Mirabase
from ._errors import MirabaseConfigError, MirabaseError
from ._generated import types
from ._http import RequestOptions
from ._llm_context import ConversationKey, Conversations, Kept, Placed, SavedContext, check, check_same, context_of, save
from ._llm_providers import NO_TURN, AnthropicMessages, OpenAIChat, Provider, Turn, without_citation_marks
from ._llm_proxy import Facade, is_async_callable, observe_async_stream, observe_stream
from ._llm_threads import on_thread, within
from ._resource import one_space, require_space_id

T = TypeVar("T")

#: Which part of the memory layer an error came from. ``"unsupported"``: a call ran without memory.
Stage = Literal["recall", "retain", "unsupported"]
OnError = Callable[[BaseException, Stage], None]
#: Space ids to read context from, or ``"all"`` for every Space the key can read.
RecallSpaces = Union[Sequence[str], Literal["all"]]

# `task` is limited to 1000 code points by the service.
_TASK_MAX = 1000
# Turns and sessions the wrapper keeps track of, so a long-lived wrapper does not grow without bound.
_REMEMBERED = 256
# Saves waiting or in flight at once. Past this, Mirabase is not keeping up and a new turn is dropped, not queued.
_MAX_PENDING_SAVES = 256
# This many failed context reads in a row, and reading is skipped for a while.
_RECALL_FAILURES_BEFORE_PAUSE = 3
_RECALL_PAUSE = 30.0
# Distinct failures turned into warnings when there is no `on_error`.
_MAX_WARNINGS = 16
_STAGE_LABEL = {"recall": "reading context failed", "retain": "storing a turn failed", "unsupported": "memory not applied"}


class MemoryCall(TypedDict, total=False):
    """What one call may change: ``create(..., mirabase={...})``."""

    space: str
    recall_spaces: RecallSpaces
    session_id: str
    recall: bool
    retain: bool
    budget_tokens: int


_CALL_KEYS = frozenset(MemoryCall.__annotations__)


_NOTHING = Kept(None, ())
_NO_CONTEXT = Placed({}, (), None)

# The budget sent with ``render="compact"`` when none is set: the service's default for that layout.
_COMPACT_BUDGET_TOKENS = 2500


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _remember(kept: dict[str, Any], key: str, value: Any) -> None:
    """Keep only the most recent entries: the oldest by insertion order is evicted."""
    kept.pop(key, None)
    kept[key] = value
    if len(kept) > _REMEMBERED:
        del kept[next(iter(kept))]


def _spaces(value: Any) -> tuple[str, ...] | Literal["all"] | None:
    """Normalise the three spellings of `recall_spaces`. A single id passed as a string is accepted: iterating its
    characters is never what the caller wants."""
    if value is None or value == "all":
        return cast(Any, value)
    return (value,) if isinstance(value, str) else tuple(value)


class _SaveJob(NamedTuple):
    """One reply's save: ``run`` stores it; ``forget`` undoes "the opening line was stored" when it never ran."""

    run: Callable[[], None]
    forget: Callable[[], None]


@dataclass(frozen=True)
class _Settings:
    space: str | None
    recall_spaces: tuple[str, ...] | Literal["all"] | None
    session_id: str
    recall: bool
    retain: bool
    budget_tokens: int | None


class MemoryHandle:
    """``client.mirabase`` on a wrapped client."""

    def __init__(
        self,
        mirabase: Any,
        *,
        space: str | None,
        recall_spaces: RecallSpaces | None,
        session_id: str | None,
        recall: bool,
        retain: bool,
        budget_tokens: int | None,
        recall_timeout: float,
        retain_timeout: float,
        redact_secrets: bool,
        memory_instructions: str | None,
        background: bool,
        on_error: OnError | None,
        render: Literal["compact", "text"] = "compact",
    ) -> None:
        if render not in ("compact", "text"):
            raise ValueError('render must be "compact" or "text"')
        self._render = render
        self._mirabase = mirabase
        #: The conversation turns are stored under when a call names none.
        self.session_id = session_id or f"llm-{uuid.uuid4()}"
        self._defaults = _Settings(space, _spaces(recall_spaces), self.session_id, recall, retain, budget_tokens)
        self._recall_timeout = recall_timeout
        self._retain_timeout = retain_timeout
        self._redact_secrets = redact_secrets
        self._memory_instructions = memory_instructions
        self.background = background
        self._on_error = on_error
        self._lock = threading.Lock()
        # The context every turn was sent with. It is fetched once per turn, reused by the later calls of the tool loop
        # and put back on the same message in every later request: each request then starts with all of the one before,
        # which is what a provider's prompt cache needs. A failed fetch is remembered too (as "none"): otherwise the
        # first call goes without and the second with, the prefix changes mid-loop, and every step waits for another
        # timeout.
        self._conversations = Conversations()
        # The last turn stored per conversation, so that the user's message is not stored again when the assistant
        # speaks again in the same turn. Keyed by Space and conversation: the default conversation is shared, and two
        # Spaces whose users open with the same sentence must not have the second one taken as already stored.
        self._stored_opening: dict[str, str] = {}
        self._recall_failures = 0
        self._recall_paused_until = 0.0
        self._warned: set[str] = set()
        self._flagged: set[str] = set()
        self._executor: ThreadPoolExecutor | None = None
        self._pending: set[Future[None]] = set()
        # The last save submitted per conversation: saves of one conversation reach Mirabase in the order spoken, while
        # different conversations stay parallel.
        self._last_save: dict[str, Future[None]] = {}

    def flush(self, timeout: float | None = None) -> bool:
        """Wait until every turn handed to a worker thread has been stored or has failed. Returns False
        when ``timeout`` seconds pass first. Never raises."""
        deadline = None if timeout is None else time.monotonic() + timeout
        while True:
            with self._lock:
                pending = list(self._pending)
            if not pending:
                return True
            remaining = None if deadline is None else deadline - time.monotonic()
            if remaining is not None and remaining <= 0:
                return False
            wait_for_futures(pending, remaining)

    def _report(self, error: BaseException, stage: Stage) -> None:
        try:
            if self._on_error is not None:
                self._on_error(error, stage)
                return
            # A failure nobody handles must not be silent: warn once per kind, without flooding.
            kind = f"{stage}:{getattr(error, 'code', type(error).__name__)}"
            with self._lock:
                if kind in self._warned or len(self._warned) >= _MAX_WARNINGS:
                    return
                self._warned.add(kind)
            warnings.warn(
                f"[mirabase] {_STAGE_LABEL[stage]}: {error} (Shown once per kind of failure; pass on_error to handle each.)",
                RuntimeWarning,
                stacklevel=2,
            )
        except Exception:  # noqa: BLE001 - a failing callback (or a warning turned into an error) must not reach the caller's model call
            pass

    def _unsupported(self, what: str, instead: str) -> None:
        """This call ran without memory: say so once per kind of call."""
        with self._lock:
            if what in self._flagged:
                return
            self._flagged.add(what)
        self._report(
            MirabaseConfigError(
                "memory_not_applied",
                f"{what} ran without memory: no context was added and the turn was not stored. Only {instead} has memory.",
                "fix_request",
            ),
            "unsupported",
        )

    def _settings(self, call: Any) -> _Settings:
        if call is None:
            return self._defaults
        if not isinstance(call, Mapping):
            self._report(
                MirabaseConfigError("invalid_mirabase_argument", "mirabase= takes a dict such as {'session_id': ...}.", "fix_request"),
                "recall",
            )
            return self._defaults
        unknown = sorted(set(call) - _CALL_KEYS)
        if unknown:
            # A misspelt key that silently does nothing is the hardest to find, so it is reported; it is no reason to
            # fail this model call.
            self._report(
                MirabaseConfigError(
                    "invalid_mirabase_argument",
                    f"mirabase= does not take {', '.join(map(str, unknown))}. It takes {', '.join(sorted(_CALL_KEYS))}.",
                    "fix_request",
                ),
                "recall",
            )
        defaults = self._defaults
        # An empty or whitespace-only Space is refused (raised before anything is read or stored, so this call goes out
        # without memory) rather than replaced by the wrapper's Space: that would store one end user's turn in another's.
        space = call.get("space")
        space = defaults.space if space is None else require_space_id(space)
        budget = call.get("budget_tokens")
        spaces = call.get("recall_spaces")
        return _Settings(
            space=space,
            recall_spaces=defaults.recall_spaces if spaces is None else _spaces(spaces),
            session_id=call.get("session_id") or defaults.session_id,
            recall=defaults.recall if call.get("recall") is None else bool(call["recall"]),
            retain=defaults.retain if call.get("retain") is None else bool(call["retain"]),
            budget_tokens=defaults.budget_tokens if budget is None else budget,
        )

    @staticmethod
    def _conversation(settings: _Settings) -> ConversationKey:
        """What must be the same for a block to be used again. A Space that is not named stays None here: it is this
        client's own, and finding its id may take a request."""
        return settings.session_id, settings.space, settings.recall_spaces, settings.budget_tokens

    def _begin_recall(self, turns: Sequence[Turn], settings: _Settings) -> Placed | None:
        """What this request is sent with, or None when the context of its turn is still to be read."""
        with self._lock:
            # While recall is paused no request is sent and no error is reported per call: one was reported when the
            # pause began. A turn that goes out without context is noted like any other, so that its later calls do too.
            nothing_to_read = (
                not settings.recall or turns[-1].user_text is None or time.monotonic() < self._recall_paused_until
            )
            key = self._conversation(settings)
            if nothing_to_read or self._conversations.is_known(key, turns):
                return self._conversations.place(key, turns, _NOTHING)
        return None

    def _read_context(self, turn: Turn, settings: _Settings) -> Kept:
        body: dict[str, Any] = {"render": self._render}
        if settings.budget_tokens is not None:
            body["budget_tokens"] = settings.budget_tokens
        elif self._render == "compact":
            # Sent explicitly, so the size is the same on a service whose default for compact text is still 4000.
            body["budget_tokens"] = _COMPACT_BUDGET_TOKENS
        # By default only the Space that is written to is read. Without `space_ids` the server searches every Space the
        # key can read: an integration with one Space per end user would hand other users' content to the current one,
        # and beyond 200 Spaces the request is a 422.
        # "all" must be explicit: a client pinned to a Space reads only that Space when ``spaces`` is not given.
        pack = self._mirabase.context(
            (turn.user_text or "")[-_TASK_MAX:],
            spaces=self._spaces_read(settings),
            # One retry still fits within the deadline; further ones are left to the next call.
            options=RequestOptions(timeout=self._recall_timeout, max_retries=1),
            **body,
        )
        return context_of(cast(Mapping[str, Any], pack))

    def _end_recall(
        self, turns: Sequence[Turn], settings: _Settings, read: Kept, error: BaseException | None = None
    ) -> Placed:
        paused = False
        with self._lock:
            placed = self._conversations.place(self._conversation(settings), turns, read)
            if error is None:
                self._recall_failures = 0
            else:
                self._recall_failures += 1
                if self._recall_failures >= _RECALL_FAILURES_BEFORE_PAUSE:
                    self._recall_failures = 0
                    self._recall_paused_until = time.monotonic() + _RECALL_PAUSE
                    paused = True
        if error is not None:
            self._report(error, "recall")
        if paused:
            self._report(
                MirabaseError(
                    status=0,
                    code="recall_paused",
                    message=f"Reading context failed {_RECALL_FAILURES_BEFORE_PAUSE} times in a row; calls go out without it for {_RECALL_PAUSE:g} seconds.",
                    retryable=True,
                ),
                "recall",
            )
        return placed

    def _answered(self, context: Placed, reply: Any) -> None:
        """The reply is known: from here on this turn is recognised by it too."""
        if context.sent is not None and reply is not None:
            with self._lock:
                self._conversations.answered(context.sent, reply)

    def recall(self, turns: Sequence[Turn], settings: _Settings) -> Placed:
        """Never raises: a failure is reported and the call goes out without this turn's context."""
        if not turns:
            return _NO_CONTEXT
        try:
            placed = self._begin_recall(turns, settings)
            if placed is not None:
                return placed
            try:
                read = within(self._recall_timeout, lambda: self._read_context(turns[-1], settings))
            except Exception as error:  # noqa: BLE001
                return self._end_recall(turns, settings, _NOTHING, error)
            return self._end_recall(turns, settings, read)
        except Exception as error:  # noqa: BLE001
            self._report(error, "recall")
            return _NO_CONTEXT

    async def arecall(self, turns: Sequence[Turn], settings: _Settings) -> Placed:
        if not turns:
            return _NO_CONTEXT
        try:
            placed = self._begin_recall(turns, settings)
            if placed is not None:
                return placed
            try:
                read = await on_thread(lambda: self._read_context(turns[-1], settings), self._recall_timeout)
            except Exception as error:  # noqa: BLE001
                return self._end_recall(turns, settings, _NOTHING, error)
            return self._end_recall(turns, settings, read)
        except Exception as error:  # noqa: BLE001
            self._report(error, "recall")
            return _NO_CONTEXT

    def _named(
        self, session_id: str | None, space: str | None, recall_spaces: RecallSpaces | None, budget_tokens: int | None
    ) -> _Settings:
        return self._settings(
            {"session_id": session_id, "space": space, "recall_spaces": recall_spaces, "budget_tokens": budget_tokens}
        )

    def _space(self, settings: _Settings) -> str:
        """The Space turns are stored in, by id. Asks Mirabase once when that is the account's default Space."""
        return settings.space or cast(str, self._mirabase.space_id(None))

    def _spaces_read(self, settings: _Settings) -> list[str] | Literal["all"]:
        if settings.recall_spaces == "all":
            return "all"
        return [self._space(settings)] if settings.recall_spaces is None else list(settings.recall_spaces)

    def save_context(
        self,
        *,
        session_id: str | None = None,
        space: str | None = None,
        recall_spaces: RecallSpaces | None = None,
        budget_tokens: int | None = None,
    ) -> SavedContext:
        """The context this conversation's messages were sent with, as a plain dict to keep as JSON next to its
        messages. Give it to :meth:`restore_context` after a restart, or on another server, so that the earlier
        messages go out exactly as before.

        The arguments name the conversation: give the ones its model calls get in ``mirabase={...}``. A conversation
        nothing is known about has ``"turns": []``.

        **It holds memory text**, in clear, the same the model was sent, so keep it as safe as the conversation. It
        holds no message of the user's, no reply and no credential. Deleting a memory in Mirabase does not delete it
        from a saved context.

        Raises, unlike a model call: when the default Space has to be looked up and that fails."""
        settings = self._named(session_id, space, recall_spaces, budget_tokens)
        space, spaces = self._space(settings), self._spaces_read(settings)
        with self._lock:
            known = self._conversations.get(self._conversation(settings))
            return save(known, settings.session_id, space, spaces, settings.budget_tokens)

    def restore_context(
        self,
        saved: SavedContext,
        *,
        session_id: str | None = None,
        space: str | None = None,
        recall_spaces: RecallSpaces | None = None,
        budget_tokens: int | None = None,
    ) -> None:
        """Take back what :meth:`save_context` returned; the other arguments name the conversation as they do there.

        What this process already knows of the conversation stays, and ``saved`` only adds to it, so restoring before
        every call is safe. ``saved`` is checked first and never changed.

        Raises :class:`MirabaseConfigError`, and then changes nothing: ``invalid_saved_context`` (not such a dict, or
        edited), ``unsupported_saved_context`` (another version, or written by the TypeScript SDK) or
        ``saved_context_mismatch`` (another session, Space or budget). If you go on without it, the model does not see
        the earlier context and the provider's prompt cache is missed; see the module documentation for thinking
        blocks."""
        settings = self._named(session_id, space, recall_spaces, budget_tokens)
        turns = check(saved)
        check_same(saved, settings.session_id, self._space(settings), self._spaces_read(settings), settings.budget_tokens)
        with self._lock:
            self._conversations.restore(self._conversation(settings), turns)

    async def asave_context(
        self,
        *,
        session_id: str | None = None,
        space: str | None = None,
        recall_spaces: RecallSpaces | None = None,
        budget_tokens: int | None = None,
    ) -> SavedContext:
        """:meth:`save_context` for ``asyncio``: looking up the default Space does not block the event loop."""
        return await on_thread(
            lambda: self.save_context(
                session_id=session_id, space=space, recall_spaces=recall_spaces, budget_tokens=budget_tokens
            )
        )

    async def arestore_context(
        self,
        saved: SavedContext,
        *,
        session_id: str | None = None,
        space: str | None = None,
        recall_spaces: RecallSpaces | None = None,
        budget_tokens: int | None = None,
    ) -> None:
        """:meth:`restore_context` for ``asyncio``: looking up the default Space does not block the event loop."""
        await on_thread(
            lambda: self.restore_context(
                saved, session_id=session_id, space=space, recall_spaces=recall_spaces, budget_tokens=budget_tokens
            )
        )

    def _save_job(
        self, turn: Turn, settings: _Settings, reply_text: str, asked_at: str, citations: Sequence[str]
    ) -> _SaveJob | None:
        """The save for this reply, ready to run, or None when there is nothing to store."""
        if not settings.retain:
            return None
        reply = without_citation_marks(reply_text, citations).strip()
        if not reply:
            return None
        session = settings.session_id
        stored_key = f"{settings.space or ''}\x00{session}"
        messages: list[types.ConversationMessage] = []
        opening = False
        if turn.user_text is not None:
            with self._lock:
                opening = not (turn.continued and self._stored_opening.get(stored_key) == turn.id)
                _remember(self._stored_opening, stored_key, turn.id)
            if opening:
                messages.append({"role": "user", "content": turn.user_text, "timestamp": asked_at})
        messages.append({"role": "assistant", "content": reply, "timestamp": _now()})
        body: types.IngestConversation = {
            "kind": "conversation",
            "session_id": session,
            "messages": messages,
            "redact_secrets": self._redact_secrets,
        }
        if self._memory_instructions is not None:
            body["memory_instructions"] = self._memory_instructions
        # A save the caller waits for is tried once, so retries cannot hold the caller up; background saves retry under
        # the SDK's usual rules.
        options = RequestOptions(timeout=self._retain_timeout, max_retries=None if self.background else 0)

        def forget() -> None:
            # The user's message was not stored: later replies of this turn must send it again.
            with self._lock:
                if opening and self._stored_opening.get(stored_key) == turn.id:
                    del self._stored_opening[stored_key]

        def save() -> None:
            try:
                self._mirabase.entries.ingest(body, space=settings.space, options=options)
            except Exception as error:  # noqa: BLE001
                forget()
                self._report(error, "retain")

        return _SaveJob(save, forget)

    def _in_background(self, job: _SaveJob, session: str) -> None:
        save = job.run
        with self._lock:
            full = len(self._pending) >= _MAX_PENDING_SAVES
            if not full:
                if self._executor is None:
                    # Interpreter exit waits for work queued in the pool, so a forgotten flush loses nothing.
                    self._executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="mirabase-memory")
                earlier = self._last_save.get(session)

                def in_order() -> None:
                    # The earlier save was submitted to the pool first, so it never waits for this one: waiting for it
                    # cannot deadlock.
                    if earlier is not None:
                        wait_for_futures([earlier])
                    save()

                future = self._executor.submit(in_order)
                self._pending.add(future)
                _remember(self._last_save, session, future)
        if full:
            # Not queued means not stored: the user's message must not count as stored, or later replies of this turn
            # stop sending it and it is lost for good.
            job.forget()
            self._report(
                MirabaseError(
                    status=0,
                    code="retain_backlog",
                    message=f"{_MAX_PENDING_SAVES} turns are still being stored; this one was dropped.",
                    retryable=True,
                ),
                "retain",
            )
            return
        future.add_done_callback(self._settled)

    def _settled(self, future: Future[None]) -> None:
        with self._lock:
            self._pending.discard(future)

    def retain(self, turn: Turn, settings: _Settings, reply_text: str, asked_at: str, citations: Sequence[str]) -> None:
        """Never raises."""
        try:
            job = self._save_job(turn, settings, reply_text, asked_at, citations)
            if job is None:
                return
            if self.background:
                self._in_background(job, settings.session_id)
            else:
                job.run()
        except Exception as error:  # noqa: BLE001
            self._report(error, "retain")

    async def aretain(self, turn: Turn, settings: _Settings, reply_text: str, asked_at: str, citations: Sequence[str]) -> None:
        try:
            job = self._save_job(turn, settings, reply_text, asked_at, citations)
            if job is None:
                return
            if self.background:
                self._in_background(job, settings.session_id)
            else:
                # The event-loop form of waiting for the save: wait without blocking the loop.
                await on_thread(job.run)
        except Exception as error:  # noqa: BLE001
            self._report(error, "retain")


def _wrap_create(layer: MemoryHandle, provider: Provider, original: Callable[..., Any]) -> Callable[..., Any]:
    def prepare(request: dict[str, Any]) -> tuple[_Settings, list[Turn]] | None:
        """None means: the memory layer cannot tell what to do, call the provider as asked. With both halves off the
        call still goes through it: the earlier turns keep the context they were sent with."""
        try:
            settings = layer._settings(request.pop("mirabase", None))
            # `messages` may be a one-shot iterator: materialise it as a list so that finding the opening message and
            # forwarding to the provider use the same data.
            messages = request.get("messages")
            if messages is not None and not isinstance(messages, (list, tuple, str, bytes, Mapping)):
                request["messages"] = list(messages)
            return settings, provider.turns(request)
        except Exception as error:  # noqa: BLE001
            request.pop("mirabase", None)
            layer._report(error, "recall")
            return None

    def with_context(request: dict[str, Any], context: Placed) -> dict[str, Any]:
        try:
            return provider.inject(request, context.blocks)
        except Exception as error:  # noqa: BLE001
            layer._report(error, "recall")
            return request

    def failed(error: BaseException) -> None:
        layer._report(error, "retain")

    def spoken(context: Placed, text: str) -> None:
        # The text alone: a reply with tool calls is then not recognised by it, which does no harm.
        if text:
            layer._answered(context, {"role": "assistant", "content": text})

    def finish(response: Any, settings: _Settings, turn: Turn, streaming: bool, asked_at: str, context: Placed) -> Any:
        def done(text: str) -> None:
            spoken(context, text)
            layer.retain(turn, settings, text, asked_at, context.citations)

        try:
            if streaming:
                # With nothing to store, the stream is handed on as it is.
                return observe_stream(response, provider.deltas(), done, failed) if settings.retain else response
            layer._answered(context, provider.reply_message(response))
            if settings.retain:
                layer.retain(turn, settings, provider.reply_text(response), asked_at, context.citations)
        except Exception as error:  # noqa: BLE001
            failed(error)
        return response

    async def afinish(pending: Any, settings: _Settings, turn: Turn, streaming: bool, asked_at: str, context: Placed) -> Any:
        async def done(text: str) -> None:
            spoken(context, text)
            await layer.aretain(turn, settings, text, asked_at, context.citations)

        response = await pending
        try:
            if streaming:
                return observe_async_stream(response, provider.deltas(), done, failed) if settings.retain else response
            layer._answered(context, provider.reply_message(response))
            if settings.retain:
                await layer.aretain(turn, settings, provider.reply_text(response), asked_at, context.citations)
        except Exception as error:  # noqa: BLE001
            failed(error)
        return response

    def create(*args: Any, **request: Any) -> Any:
        # Both providers' `create` take keyword arguments only. A positional argument means a call we do not recognise:
        # forward it unchanged, minus the overrides.
        if args:
            request.pop("mirabase", None)
            return original(*args, **request)
        prepared = prepare(request)
        if prepared is None:
            return original(**request)
        settings, turns = prepared
        turn = turns[-1] if turns else NO_TURN
        streaming = request.get("stream") is True
        asked_at = _now()
        context = layer.recall(turns, settings)
        response = original(**with_context(request, context))
        if inspect.isawaitable(response):
            # An async client that was not recognised: the context was already fetched (synchronously), and the reply is
            # still stored after the caller awaits it.
            return afinish(response, settings, turn, streaming, asked_at, context)
        return finish(response, settings, turn, streaming, asked_at, context)

    async def acreate(*args: Any, **request: Any) -> Any:
        if args:
            request.pop("mirabase", None)
            return await original(*args, **request)
        prepared = prepare(request)
        if prepared is None:
            return await original(**request)
        settings, turns = prepared
        turn = turns[-1] if turns else NO_TURN
        streaming = request.get("stream") is True
        asked_at = _now()
        context = await layer.arecall(turns, settings)
        return await afinish(original(**with_context(request, context)), settings, turn, streaming, asked_at, context)

    return acreate if is_async_callable(original) else create


def _handle(mirabase: Any, options: dict[str, Any]) -> MemoryHandle:
    if isinstance(mirabase, AsyncMirabase):
        # The wrapper runs Mirabase requests on worker threads itself, so it uses the synchronous client inside.
        mirabase = mirabase._client
    shaped = callable(getattr(mirabase, "context", None)) and hasattr(mirabase, "entries") and callable(getattr(mirabase, "space_id", None))
    if not isinstance(mirabase, Mirabase) and not shaped:
        raise MirabaseConfigError("missing_mirabase", "Pass a Mirabase client: wrap_openai(client, Mirabase()).", "fix_request")
    return MemoryHandle(mirabase, **options)


def _create_of(owner: Any, what: str) -> Callable[..., Any]:
    create = getattr(owner, "create", None)
    if owner is None or not callable(create):
        raise MirabaseConfigError("unsupported_client", f"{what} is not callable on the client you passed.", "fix_request")
    return cast(Callable[..., Any], create)


def _flagged(layer: MemoryHandle, owner: Any, path: str, names: Sequence[str], instead: str) -> dict[str, Any]:
    """Wrap the methods of `owner` that can start a chat request without going through the wrapped `create`: they run as
    usual and say once, on first use, that the call ran without memory.

    Memory is not attached to them: they send requests from inside the SDK (`messages.stream()` never calls `create`),
    so attaching would mean mirroring the SDK's internal objects, and a mismatch would make the helper raise, which is
    far worse than running without memory."""
    replaced: dict[str, Any] = {}
    for name in names:
        member = getattr(owner, name, None)
        if not callable(member):
            continue

        def announced(*args: Any, _member: Any = member, _what: str = f"{path}.{name}()", **kwargs: Any) -> Any:
            layer._unsupported(_what, instead)
            return _member(*args, **kwargs)

        replaced[name] = announced
    return replaced


def _flagged_at(layer: MemoryHandle, owner: Any, label: str, path: Sequence[str], names: Sequence[str], instead: str) -> Any:
    """A shell over ``owner`` in which ``<path>.<names>`` say that they ran without memory. ``owner`` itself
    when the path does not exist on it."""
    if not path:
        replaced = _flagged(layer, owner, label, names, instead)
        return Facade(owner, replaced) if replaced else owner
    child = getattr(owner, path[0], None)
    if child is None:
        return owner
    inner = _flagged_at(layer, child, f"{label}.{path[0]}", path[1:], names, instead)
    return owner if inner is child else Facade(owner, {path[0]: inner})


_RAW = ("with_raw_response", "with_streaming_response")


def _with_memory(client: Any, layer: MemoryHandle, kind: Literal["openai", "anthropic"]) -> Any:
    replaced: dict[str, Any] = {"mirabase": layer}

    def branch(name: str, path: Sequence[str], names: Sequence[str], instead: str) -> None:
        """`client.<name>.<path>.<names>` run without memory: replace them with versions that say so. A missing member
        is left alone."""
        child = getattr(client, name, None)
        if child is None:
            return
        inner = _flagged_at(layer, child, name, path, names, instead)
        if inner is not child:
            replaced[name] = inner

    if kind == "openai":
        completions = getattr(getattr(client, "chat", None), "completions", None)
        instead = "chat.completions.create()"
        members = _flagged(layer, completions, "chat.completions", ("parse", "stream"), instead)
        for raw in _RAW:
            child = getattr(completions, raw, None)
            if child is not None:
                members[raw] = _flagged_at(layer, child, f"chat.completions.{raw}", (), ("create", "parse"), instead)
        members["create"] = _wrap_create(layer, OpenAIChat(), _create_of(completions, "chat.completions.create"))
        replaced["chat"] = Facade(getattr(client, "chat"), {"completions": Facade(completions, members)})
        branch("responses", (), ("create", "stream", "parse"), instead)
        branch("beta", ("chat", "completions"), ("parse", "stream"), instead)
        for raw in _RAW:
            branch(raw, ("chat", "completions"), ("create", "parse"), instead)
    else:
        messages = getattr(client, "messages", None)
        instead = "messages.create()"
        members = _flagged(layer, messages, "messages", ("stream", "parse"), instead)
        for raw in _RAW:
            child = getattr(messages, raw, None)
            if child is not None:
                members[raw] = _flagged_at(layer, child, f"messages.{raw}", (), ("create", "parse", "stream"), instead)
        members["create"] = _wrap_create(layer, AnthropicMessages(), _create_of(messages, "messages.create"))
        replaced["messages"] = Facade(messages, members)
        branch("beta", ("messages",), ("create", "stream", "parse", "tool_runner"), instead)
        for raw in _RAW:
            branch(raw, ("messages",), ("create", "parse", "stream"), instead)

    # `with_options()` / `copy()` return a new client: wrap it with the same memory layer, or changing a timeout would
    # silently drop memory.
    for name in ("with_options", "copy"):
        derive = getattr(client, name, None)
        if not callable(derive):
            continue

        def derived(*args: Any, _derive: Any = derive, **kwargs: Any) -> Any:
            other = _derive(*args, **kwargs)
            try:
                return _with_memory(other, layer, kind)
            except Exception as error:  # noqa: BLE001
                layer._report(error, "unsupported")
                return other

        replaced[name] = derived
    return Facade(client, replaced)


def wrap_openai(
    client: T,
    mirabase: Mirabase | AsyncMirabase,
    *,
    space: str | None = None,
    space_id: str | None = None,
    recall_spaces: RecallSpaces | None = None,
    session_id: str | None = None,
    recall: bool = True,
    retain: bool = True,
    budget_tokens: int | None = None,
    render: Literal["compact", "text"] = "compact",
    recall_timeout: float = 3.0,
    retain_timeout: float = 10.0,
    redact_secrets: bool = True,
    memory_instructions: str | None = None,
    background: bool = True,
    on_error: OnError | None = None,
) -> T:
    """Add memory to an OpenAI client's ``chat.completions.create``. Works for ``OpenAI`` and ``AsyncOpenAI``.

        openai = wrap_openai(OpenAI(), Mirabase())
        reply = openai.chat.completions.create(model=model, messages=messages)

    - ``space``: turns are stored in this Space and context is read from it. Without it, both use the Mirabase
      client's Space: the one it is pinned to, else your default Space.
    - ``recall_spaces``: read context from these Spaces (at most 64) instead, or ``"all"`` for every Space the
      key can read. Mind who sees the reply: with ``"all"``, one end user's content can reach another.
    - ``session_id``: the conversation turns are stored under. Defaults to an id made once for this wrapper;
      give it (and ``space``) per call (``mirabase={"session_id": ...}``) when one wrapper serves several
      conversations or end users.
    - ``recall`` / ``retain``: turn either half off.
    - ``budget_tokens``: the size of the context added for one question, 500 to 16000. Defaults to 2500. It stays in
      the later requests of the conversation, so a long conversation grows by up to this much with every question.
    - ``render``: how the context is written. ``"compact"`` (the default) is the shortest layout and
      ``budget_tokens`` measures that text; ``"text"`` is the longer layout
      where ``budget_tokens`` measures the JSON pack (default 4000).
    - ``recall_timeout``: seconds a call waits for context before going out without it.
    - ``retain_timeout``: seconds one attempt at storing a turn may take.
    - ``redact_secrets``: ask Mirabase to replace what looks like a credential before a turn is stored.
    - ``memory_instructions``: guidance for what to remember from these conversations, up to 2000 characters.
    - ``background``: store turns on worker threads, so ``create`` does not wait for Mirabase (the default).
      ``False`` stores the turn before ``create`` returns.
    - ``on_error(error, stage)``: told about every failure of the memory layer (``stage`` is ``"recall"``,
      ``"retain"`` or ``"unsupported"``). Your model call is not affected by them. Without it, the first
      failure of each kind is a ``RuntimeWarning``.

    The result is used like the client you passed, and has ``client.mirabase.session_id``,
    ``client.mirabase.flush()``, ``client.mirabase.save_context()`` and ``client.mirabase.restore_context()``. See the module documentation for what happens around each call, and for the
    calls that run without memory (``responses.*`` among them).
    """
    space = one_space(space, space_id)
    layer = _handle(mirabase, {
        "space": space, "recall_spaces": recall_spaces, "session_id": session_id, "recall": recall, "retain": retain,
        "budget_tokens": budget_tokens, "render": render, "recall_timeout": recall_timeout, "retain_timeout": retain_timeout,
        "redact_secrets": redact_secrets, "memory_instructions": memory_instructions, "background": background,
        "on_error": on_error,
    })
    return cast(T, _with_memory(client, layer, "openai"))


def wrap_anthropic(
    client: T,
    mirabase: Mirabase | AsyncMirabase,
    *,
    space: str | None = None,
    space_id: str | None = None,
    recall_spaces: RecallSpaces | None = None,
    session_id: str | None = None,
    recall: bool = True,
    retain: bool = True,
    budget_tokens: int | None = None,
    render: Literal["compact", "text"] = "compact",
    recall_timeout: float = 3.0,
    retain_timeout: float = 10.0,
    redact_secrets: bool = True,
    memory_instructions: str | None = None,
    background: bool = True,
    on_error: OnError | None = None,
) -> T:
    """Add memory to an Anthropic client's ``messages.create``. Works for ``Anthropic`` and ``AsyncAnthropic``.

        anthropic = wrap_anthropic(Anthropic(), Mirabase())
        reply = anthropic.messages.create(model=model, max_tokens=1024, messages=messages)

    The arguments are those of :func:`wrap_openai`. See the module documentation for what happens around each
    call, and for the calls that run without memory (``messages.stream()`` among them).
    """
    space = one_space(space, space_id)
    layer = _handle(mirabase, {
        "space": space, "recall_spaces": recall_spaces, "session_id": session_id, "recall": recall, "retain": retain,
        "budget_tokens": budget_tokens, "render": render, "recall_timeout": recall_timeout, "retain_timeout": retain_timeout,
        "redact_secrets": redact_secrets, "memory_instructions": memory_instructions, "background": background,
        "on_error": on_error,
    })
    return cast(T, _with_memory(client, layer, "anthropic"))


class AutoMemory:
    """Memory around a model call you make yourself. Made by :func:`auto_memory`."""

    def __init__(self, layer: MemoryHandle) -> None:
        self._layer = layer
        #: The conversation turns are stored under when a call names none.
        self.session_id = layer.session_id
        self._provider = OpenAIChat()
        self._other = AnthropicMessages()

    def flush(self, timeout: float | None = None) -> bool:
        """True when every turn handed to Mirabase so far has been stored or has failed; False on timeout."""
        return self._layer.flush(timeout)

    def save_context(
        self,
        *,
        session_id: str | None = None,
        space: str | None = None,
        recall_spaces: RecallSpaces | None = None,
        budget_tokens: int | None = None,
    ) -> SavedContext:
        """See :meth:`MemoryHandle.save_context`."""
        return self._layer.save_context(
            session_id=session_id, space=space, recall_spaces=recall_spaces, budget_tokens=budget_tokens
        )

    def restore_context(
        self,
        saved: SavedContext,
        *,
        session_id: str | None = None,
        space: str | None = None,
        recall_spaces: RecallSpaces | None = None,
        budget_tokens: int | None = None,
    ) -> None:
        """See :meth:`MemoryHandle.restore_context`."""
        self._layer.restore_context(
            saved, session_id=session_id, space=space, recall_spaces=recall_spaces, budget_tokens=budget_tokens
        )

    async def asave_context(
        self,
        *,
        session_id: str | None = None,
        space: str | None = None,
        recall_spaces: RecallSpaces | None = None,
        budget_tokens: int | None = None,
    ) -> SavedContext:
        """See :meth:`MemoryHandle.asave_context`."""
        return await self._layer.asave_context(
            session_id=session_id, space=space, recall_spaces=recall_spaces, budget_tokens=budget_tokens
        )

    async def arestore_context(
        self,
        saved: SavedContext,
        *,
        session_id: str | None = None,
        space: str | None = None,
        recall_spaces: RecallSpaces | None = None,
        budget_tokens: int | None = None,
    ) -> None:
        """See :meth:`MemoryHandle.arestore_context`."""
        await self._layer.arestore_context(
            saved, session_id=session_id, space=space, recall_spaces=recall_spaces, budget_tokens=budget_tokens
        )

    def _before(self, messages: Sequence[Any], call: Any) -> tuple[_Settings, list[Turn]] | None:
        try:
            settings = self._layer._settings(call)
            return settings, self._provider.turns({"messages": list(messages)})
        except Exception as error:  # noqa: BLE001
            self._layer._report(error, "recall")
            return None

    def _sent(self, messages: Sequence[Any], context: Placed) -> list[Any]:
        try:
            return list(self._provider.inject({"messages": list(messages)}, context.blocks)["messages"])
        except Exception as error:  # noqa: BLE001
            self._layer._report(error, "recall")
            return list(messages)

    def _text(self, reply: Any, reply_text: Callable[[Any], str] | None) -> str:
        if reply_text is not None:
            text = reply_text(reply)
            return text if isinstance(text, str) else ""
        if isinstance(reply, str):
            return reply
        return self._provider.reply_text(reply) or self._other.reply_text(reply)

    def _message(self, reply: Any) -> Any:
        if isinstance(reply, str):
            return {"role": "assistant", "content": reply}
        return self._provider.reply_message(reply) or self._other.reply_message(reply)

    def run(
        self,
        messages: Sequence[Any],
        model: Callable[[list[Any], str | None], T],
        *,
        reply_text: Callable[[T], str] | None = None,
        mirabase: MemoryCall | None = None,
    ) -> T:
        """Run one model call with memory.

        ``model(messages, context)`` gets a copy of ``messages`` in which the last user message ends with the
        context, and earlier ones with the context they were sent with. ``context`` is the last one again (``None``
        when there is none), for a model that does not get ``messages``: do not add it a second time, and not to the
        system prompt, where a text that changes with every question defeats the provider's prompt cache. Keep your
        own ``messages`` as the history, not the copy. What ``model`` returns is returned unchanged; the last user
        message and the reply text are then stored as a conversation batch.

        The reply text is the returned string, or the text of a chat-completions or messages response; give
        ``reply_text`` for any other shape. No text, nothing stored. ``mirabase={"session_id": ...}`` changes this
        one call, as on a wrapped client."""
        prepared = self._before(messages, mirabase)
        context = _NO_CONTEXT if prepared is None else self._layer.recall(prepared[1], prepared[0])
        asked_at = _now()
        reply = model(self._sent(messages, context), context.sent.kept.block if context.sent else None)
        if prepared is not None:
            turn = prepared[1][-1] if prepared[1] else NO_TURN
            try:
                self._layer._answered(context, self._message(reply))
                self._layer.retain(turn, prepared[0], self._text(reply, reply_text), asked_at, context.citations)
            except Exception as error:  # noqa: BLE001
                self._layer._report(error, "retain")
        return reply

    async def arun(
        self,
        messages: Sequence[Any],
        model: Callable[[list[Any], str | None], Any],
        *,
        reply_text: Callable[[Any], str] | None = None,
        mirabase: MemoryCall | None = None,
    ) -> Any:
        """``run`` for ``asyncio``: ``model`` may be a coroutine function, and the event loop is not blocked."""
        prepared = self._before(messages, mirabase)
        context = _NO_CONTEXT if prepared is None else await self._layer.arecall(prepared[1], prepared[0])
        asked_at = _now()
        reply = model(self._sent(messages, context), context.sent.kept.block if context.sent else None)
        if inspect.isawaitable(reply):
            reply = await reply
        if prepared is not None:
            turn = prepared[1][-1] if prepared[1] else NO_TURN
            try:
                self._layer._answered(context, self._message(reply))
                await self._layer.aretain(turn, prepared[0], self._text(reply, reply_text), asked_at, context.citations)
            except Exception as error:  # noqa: BLE001
                self._layer._report(error, "retain")
        return reply


def auto_memory(
    mirabase: Mirabase | AsyncMirabase,
    *,
    space: str | None = None,
    space_id: str | None = None,
    recall_spaces: RecallSpaces | None = None,
    session_id: str | None = None,
    recall: bool = True,
    retain: bool = True,
    budget_tokens: int | None = None,
    render: Literal["compact", "text"] = "compact",
    recall_timeout: float = 3.0,
    retain_timeout: float = 10.0,
    redact_secrets: bool = True,
    memory_instructions: str | None = None,
    background: bool = True,
    on_error: OnError | None = None,
) -> AutoMemory:
    """Memory around a model call you make yourself: ``requests``, a local model, any vendor SDK.

        memory = auto_memory(Mirabase(), session_id="chat-42")
        reply = memory.run(messages, lambda messages, context: call_my_model(messages))
        memory.flush()

    Before the call it reads context for the last user message; after it, it stores the turn. The arguments and
    the rules are those of :func:`wrap_openai` (one Space, 3 s to read context, never fails your call, credentials
    redacted, ``flush()`` before the process exits). No model SDK is imported or needed."""
    space = one_space(space, space_id)
    return AutoMemory(_handle(mirabase, {
        "space": space, "recall_spaces": recall_spaces, "session_id": session_id, "recall": recall, "retain": retain,
        "budget_tokens": budget_tokens, "render": render, "recall_timeout": recall_timeout, "retain_timeout": retain_timeout,
        "redact_secrets": redact_secrets, "memory_instructions": memory_instructions, "background": background,
        "on_error": on_error,
    }))
