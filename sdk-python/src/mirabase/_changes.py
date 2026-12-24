from __future__ import annotations

import threading
from typing import Iterator

from ._errors import MirabaseError
from ._generated import types
from ._http import RequestOptions, retry_delay
from ._resource import Resource, lazy, one_space

LONG_POLL_SECONDS = 30
# The server holds the request for the whole wait, so the client's timeout must be longer.
LONG_POLL_MARGIN = 15.0
MAX_RECONNECT_ATTEMPT = 6


def _should_reconnect(error: MirabaseError) -> bool:
    """A dropped connection, a 5xx or a 429 only delays the stream."""
    if error.retryable is False:
        return False
    return error.status == 0 or error.status == 429 or error.status >= 500


class ChangeStream(Iterator[types.Change | types.BranchChange]):
    """An unbroken stream of changes; ``cursor`` is where to resume in another process.

    ``cursor`` moves when a page ends, so a resume may repeat events from the unfinished page: apply
    them by ``entry_id``, or skip a ``seq`` already seen. On a branch ``seq`` is per ``source``, and
    ``source: branch`` events are compacted, so treat them as paths to re-read.
    """

    def __init__(
        self,
        changes: "Changes",
        space: str | None,
        cursor: str | None,
        wait_seconds: int,
        branch: str | None = None,
        actor_id: str | None = None,
        exclude_actor: str | None = None,
        session_id: str | None = None,
        connection_id: str | None = None,
    ) -> None:
        self._changes = changes
        self._space = space
        self._branch = branch
        self._filters = {
            "actor_id": actor_id,
            "exclude_actor": exclude_actor,
            "session_id": session_id,
            "connection_id": connection_id,
        }
        self.cursor = cursor
        self._wait = wait_seconds
        self._stop = threading.Event()
        self._events = self._follow()

    def __iter__(self) -> "ChangeStream":
        return self

    def __next__(self) -> types.Change | types.BranchChange:
        return next(self._events)

    def close(self) -> None:
        """Ends the stream after the poll in progress."""
        self._stop.set()

    def _follow(self) -> Iterator[types.Change | types.BranchChange]:
        # Branch events number seq per source; a shared watermark would swallow the other source's events.
        last_seq: dict[str, int] = {}
        failures = 0
        space = self._changes._space(self._space)
        while not self._stop.is_set():
            # Without a cursor the service starts at the newest change, again on every retry: a long poll whose reply
            # is lost would skip what changed meanwhile. So the first read does not wait, and the polls continue from
            # its cursor.
            wait = 0 if self.cursor is None else self._wait
            try:
                page = self._changes.list(
                    cursor=self.cursor,
                    wait_seconds=wait,
                    branch=self._branch,
                    space=space,
                    options=RequestOptions(max_retries=0, timeout=wait + LONG_POLL_MARGIN),
                    **self._filters,
                )
                failures = 0
            except MirabaseError as error:
                if not _should_reconnect(error):
                    raise
                delay = retry_delay(min(failures, MAX_RECONNECT_ATTEMPT), error.retry_after_seconds)
                failures += 1
                self._changes._http.sleep(delay)
                continue
            for change in page["data"]:
                source = change.get("source", "main")
                if change["seq"] <= last_seq.get(source, -1):
                    continue
                last_seq[source] = change["seq"]
                yield change
            self.cursor = page["cursor"]


class Changes(Resource):
    def list(
        self,
        *,
        cursor: str | None = None,
        wait_seconds: int | None = None,
        limit: int | None = None,
        branch: str | None = None,
        actor_id: str | None = None,
        exclude_actor: str | None = None,
        session_id: str | None = None,
        connection_id: str | None = None,
        space: str | None = None,
        space_id: str | None = None,
        options: RequestOptions | None = None,
    ) -> types.ChangeFeed | types.BranchChangeFeed:
        """One page of the feed. An expired cursor is 410 ``cursor_expired``: resync from ``mb.tree``.

        ``branch`` takes that branch's own cursors, from ``mb.tree.snapshot`` with the same ``branch``.

        ``actor_id`` keeps only changes by that principal (its id, or ``me``), ``exclude_actor`` leaves
        one out (``exclude_actor="me"`` skips the caller's own writes) and ``session_id`` keeps only
        writes sent with that session: only creates and updates carry a session, so deletes and moves
        are not listed (filter those by actor). ``connection_id`` keeps only changes written through
        that connection, as ``written_by`` shows it. They all filter the main line only: with
        ``branch`` they are 422, and so is ``actor_id`` equal to ``exclude_actor``. ``connection_id``
        is not accepted on ``activity``.
        """
        space = one_space(space, space_id)
        return self._ops.changes_list(
            space_id=self._space(space),
            branch=branch,
            cursor=cursor,
            wait=wait_seconds,
            limit=limit,
            actor_id=actor_id,
            exclude_actor=exclude_actor,
            session_id=session_id,
            connection_id=connection_id,
            options=options,
        )

    def activity(
        self,
        *,
        days: int | None = None,
        actor_id: str | None = None,
        exclude_actor: str | None = None,
        session_id: str | None = None,
        space: str | None = None,
        options: RequestOptions | None = None,
    ) -> types.SpaceActivity:
        """Who changed what lately: the feed of the last ``days`` (7 by default, at most 30), per principal.

        Read it before planning work in a Space others also write to. ``actor_id``, ``exclude_actor`` and
        ``session_id`` filter it as they do ``list``; ``connection_id`` is not accepted here.
        """
        return self._ops.changes_activity(
            space_id=self._space(space),
            days=days,
            actor_id=actor_id,
            exclude_actor=exclude_actor,
            session_id=session_id,
            options=options,
        )

    @lazy
    def watch(
        self,
        *,
        cursor: str | None = None,
        wait_seconds: int = LONG_POLL_SECONDS,
        branch: str | None = None,
        actor_id: str | None = None,
        exclude_actor: str | None = None,
        session_id: str | None = None,
        connection_id: str | None = None,
        space: str | None = None,
        space_id: str | None = None,
    ) -> ChangeStream:
        """Follow the feed, reconnecting from the last cursor after any failure a retry can fix.

        Omit ``cursor`` to start from now, or take one from ``mb.tree.snapshot`` for a full sync. Raises
        on an expired cursor (410) or lost access (401, 403). The filters of ``list`` ride on every poll;
        ``exclude_actor="me"`` is how an agent skips its own writes.

        Without ``cursor``, a first read that does not wait takes the current position, and every long
        poll continues from there. The stream starts when that read succeeds.
        """
        space = one_space(space, space_id)
        return ChangeStream(
            self,
            space,
            cursor,
            wait_seconds,
            branch,
            actor_id=actor_id,
            exclude_actor=exclude_actor,
            session_id=session_id,
            connection_id=connection_id,
        )

