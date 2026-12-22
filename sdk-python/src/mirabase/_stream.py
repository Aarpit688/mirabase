from __future__ import annotations

import http.client
import json
import re
from collections import deque
from typing import Any, Callable, Iterator, Mapping

from ._errors import MirabaseConfigError, MirabaseConnectionError, MirabaseError
from ._generated import types
from ._http import RawResponse, error_from_body

_LINE_END = re.compile(rb"[\r\n]")
# The largest single event the parser holds, in bytes as they arrive: its data, and any other line of it not ended
# yet. A final answer with its citations is far smaller.
SSE_MAX_EVENT_BYTES = 16 * 1024 * 1024


class SSEParser:
    """Server-sent events from bytes that arrive in any pieces. ``feed`` returns the events its bytes
    completed, each ``(name, data)``. Comment lines (``:``) and the ``id`` and ``retry`` fields are dropped.

    Once an event passes the size limit, ``failure`` is set. The events completed before it in the same chunk are
    still returned and the next call raises it; with none to return, the call raises it at once."""

    def __init__(self, operation: str | None = None, request_id: str | None = None) -> None:
        self._operation = operation
        self._request_id = request_id
        self._buffer = bytearray()
        self._name: str | None = None
        self._data: list[str] = []
        self._data_bytes = 0
        # A flag, not the error: a stored error would keep its traceback, and with it this parser, alive in a cycle.
        self._failed = False

    @property
    def failure(self) -> MirabaseError | None:
        """The error for an event over the size limit once one passed it, else None."""
        return self._error() if self._failed else None

    def raise_failure(self) -> None:
        """Raise ``failure`` if an event passed the size limit. Raised here, not from a caller's local variable,
        so that the traceback does not keep the caller's frame alive in a cycle."""
        if self._failed:
            raise self._error()

    def feed(self, chunk: bytes) -> list[tuple[str, str]]:
        if self._failed:
            raise self._error()
        events: list[tuple[str, str]] = []
        try:
            self._parse(chunk, events)
        except MirabaseError:
            if not self._failed or not events:
                raise
        return events

    def _parse(self, chunk: bytes, events: list[tuple[str, str]]) -> None:
        buffer = self._buffer
        # The previous chunk has already been scanned except for a possible trailing CR.
        scan = len(buffer) - 1 if buffer.endswith(b"\r") else len(buffer)
        buffer.extend(chunk)
        start = 0
        while True:
            found = _LINE_END.search(buffer, scan)
            end = -1 if found is None else found.start()
            # A lone trailing \r may be the first half of \r\n; wait for the next chunk before splitting.
            if end < 0 or (buffer[end] == 0x0D and end == len(buffer) - 1):
                break
            # Decode only complete lines: the bytes of one character can arrive in two chunks.
            line = buffer[start:end].decode("utf-8", "replace")
            line_bytes = end - start
            scan = start = end + (2 if buffer.startswith(b"\r\n", end) else 1)
            if line == "":
                if self._name is not None or self._data:
                    events.append((self._name or "message", "\n".join(self._data)))
                self._name, self._data = None, []
                self._data_bytes = 0
                continue
            if line.startswith(":"):
                continue
            field, colon, value = line.partition(":")
            spaced = value.startswith(" ")
            value = value.removeprefix(" ")
            if field == "event":
                self._name = value
            elif field == "data":
                # Count the size of the joined data, so the "\n" between lines too: empty lines are not free.
                # Checked here, so an event that ends in the same chunk is held to the limit as well.
                value_bytes = line_bytes - len("data") - len(colon) - spaced if colon else 0
                self._data_bytes += value_bytes + (1 if self._data else 0)
                if self._data_bytes > SSE_MAX_EVENT_BYTES:
                    raise self._too_large()
                self._data.append(value)
        del buffer[:start]
        # A line or an event that never ends is not an answer: stop before it takes the process's memory.
        if self._data_bytes + self._held_line_bytes() > SSE_MAX_EVENT_BYTES:
            raise self._too_large()

    def _held_line_bytes(self) -> int:
        """What the line that has not been processed adds: for a ``data`` line the data it will add (not ``data: ``
        or a held ``\\r``, which ends the line whether or not ``\\n`` follows), for a line a held ``\\r`` ended or
        what may still become a ``data`` line nothing more, and for any other line the bytes held."""
        held = self._buffer
        cr = 1 if held.endswith(b"\r") else 0
        separator = 1 if self._data else 0
        if held.startswith(b"data:"):
            value = len(held) - len(b"data:") - (1 if held[5:6] == b" " else 0) - cr
            return max(0, value) + separator
        if cr:
            # An ended line of another field adds nothing; the field "data" with no colon adds an empty line.
            return separator if held == b"data\r" else 0
        if b"data:".startswith(held):
            return 0
        return len(held)

    def _too_large(self) -> MirabaseError:
        self._failed = True
        # The parser is done: let go of what it held, so a failed stream that is kept around does not keep 16 MiB.
        self._buffer.clear()
        self._name, self._data, self._data_bytes = None, [], 0
        return self._error()

    def _error(self) -> MirabaseError:
        # Not a dropped connection: the service sent far more than any answer needs, so it is not retryable.
        return MirabaseError(
            status=0,
            code="stream_event_too_large",
            message="server-sent event exceeds the size limit",
            retryable=False,
            operation=self._operation,
            request_id=self._request_id,
        )

    def flush(self) -> list[tuple[str, str]]:
        """Call once when the stream ends: a held trailing ``\\r`` is then a line ending, not part of ``\\r\\n``."""
        if self._failed:
            raise self._error()
        if not self._buffer.endswith(b"\r"):
            return []
        return self.feed(b"\n")


AnswerEvent = dict[str, Any]
"""One event of a streamed answer, told apart by ``type``: ``{"type": "start", "request_id", "pack_id",
"evidence_count", "partial", ...}``, ``{"type": "delta", "text"}``, ``{"type": "replace"}`` (the text so far
is void) and ``{"type": "final", "answer": {...}}``."""


class AnswerStream:
    """A streamed answer: iterate it for events, inside ``with`` or not.

        with mb.answer.stream("When do we ship?") as stream:
            for event in stream:
                if event["type"] == "delta":
                    print(event["text"], end="")
            print(stream.final_answer()["citations"])

    The request is sent by ``with`` or by the first step of the loop. The connection is closed when the
    stream ends, fails or is closed, so leaving the loop early needs ``with`` or ``close()``.
    """

    def __init__(self, open_response: Callable[[], RawResponse], operation: Mapping[str, Any]) -> None:
        self._open = open_response
        self._operation = operation
        self._response: RawResponse | None = None
        self._parser = SSEParser(self._operation["id"])
        self._pending: deque[tuple[str, str]] = deque()
        self._whole = False
        self._closed = False
        self._final: types.Answer | None = None
        self._text = ""

    @property
    def text(self) -> str:
        """The answer text so far. A ``replace`` event empties it and the final event sets it."""
        return self._text

    def final_answer(self) -> types.Answer:
        """Read the rest of the stream and return the answer, the same object ``mb.answer`` returns."""
        for _ in self:
            pass
        if self._final is None:
            raise MirabaseConfigError(
                "stream_closed", "The answer stream was closed before its final event.", "use_answer_stream"
            )
        return self._final

    def close(self) -> None:
        """Stop reading and close the connection. Safe to call more than once."""
        self._closed = True
        response, self._response = self._response, None
        if response is not None:
            try:
                response.close()
            except (OSError, http.client.HTTPException):
                pass

    def __enter__(self) -> "AnswerStream":
        self._start()
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def __iter__(self) -> Iterator[AnswerEvent]:
        return self

    def __next__(self) -> AnswerEvent:
        if self._closed:
            raise StopIteration
        try:
            return self._next_event()
        except BaseException:
            self.close()
            raise

    def _start(self) -> None:
        if self._response is not None or self._closed:
            return
        response = self._open()
        if self._closed:
            # Closed from another thread while the request was on its way.
            response.close()
            return
        self._response = response
        self._parser = SSEParser(self._operation["id"], response.headers.get("X-Request-Id"))
        content_type = (response.headers.get("Content-Type") or "").lower()
        self._whole = "text/event-stream" not in content_type and "json" in content_type

    def _ended(self, cause: BaseException | None = None) -> MirabaseConnectionError:
        error = MirabaseConnectionError("The answer stream ended before its final event.", self._operation["id"])
        error.__cause__ = cause
        return error

    def _read(self) -> bytes:
        response = self._response
        if response is None:
            raise StopIteration
        try:
            return response.read() if self._whole else response.read1()
        except (OSError, http.client.HTTPException, ValueError, AttributeError) as error:
            if self._closed:
                # close() from another thread pulled the connection from under this read.
                raise StopIteration from None
            raise self._ended(error) from error

    def _json(self, text: str | bytes) -> dict[str, Any]:
        try:
            parsed = json.loads(text)
        except ValueError as error:
            raise self._ended(error) from error
        if not isinstance(parsed, dict):
            raise self._ended()
        return parsed

    def _finish(self, answer: dict[str, Any]) -> AnswerEvent:
        self._final = answer  # type: ignore[assignment]
        if isinstance(answer.get("answer"), str):
            self._text = answer["answer"]
        self.close()
        return {"type": "final", "answer": answer}

    def _next_event(self) -> AnswerEvent:
        self._start()
        if self._whole:
            # The server did not stream (an intermediary that ignores stream, say): the whole response is the single
            # final event.
            return self._finish(self._json(self._read()))
        while True:
            while self._pending:
                name, raw = self._pending.popleft()
                if name not in ("start", "delta", "replace", "final", "error"):
                    continue
                data = self._json(raw or "{}")
                if name == "start":
                    return {**data, "type": "start"}
                if name == "delta":
                    text = data.get("text")
                    text = text if isinstance(text, str) else ""
                    self._text += text
                    return {"type": "delta", "text": text}
                if name == "replace":
                    self._text = ""
                    return {"type": "replace"}
                if name == "final":
                    return self._finish(data)
                envelope = data.get("error")
                status = envelope.get("status") if isinstance(envelope, dict) else None
                headers = self._response.headers if self._response is not None else None
                # An error event without a status counts as a server fault.
                raise error_from_body(status if isinstance(status, int) else 500, data, self._operation, headers)
            # An event over the size limit came after the events just delivered.
            self._parser.raise_failure()
            chunk = self._read()
            if not chunk:
                flushed = self._parser.flush()
                if not flushed:
                    raise self._ended()
                self._pending.extend(flushed)
                continue
            self._pending.extend(self._parser.feed(chunk))
