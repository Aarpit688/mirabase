from __future__ import annotations

import unittest

from fake_server import FakeServer
from mirabase import Mirabase, MirabaseError

TREE = "/v2/spaces/spc_default/tree"
USAGE = "/v2/usage"


class RepeatedCursorLoops(unittest.TestCase):
    """#321 (Python): tree.snapshot() and usage() must stop, not loop, when next_cursor repeats."""

    def setUp(self) -> None:
        self.server = FakeServer()
        self.addCleanup(self.server.stop)
        self.server.with_default_space()

    def client(self) -> Mirabase:
        return Mirabase(api_key="mb_live_test", base_url=self.server.url, sleep=lambda _: None)

    def assert_repeated(self, call) -> None:
        with self.assertRaises(MirabaseError) as caught:
            call()
        self.assertEqual(caught.exception.code, "pagination_cursor_repeated")
        self.assertEqual(caught.exception.status, 0)
        self.assertFalse(caught.exception.retryable)

    def test_snapshot_stops_on_immediately_repeated_cursor(self) -> None:
        self.server.queue("GET", TREE, {"json": {"data": [{"path": "/a"}], "next_cursor": "c1", "changes_cursor": "ch"}})
        self.server.queue("GET", TREE, {"json": {"data": [{"path": "/b"}], "next_cursor": "c1", "changes_cursor": "ch"}})
        self.assert_repeated(lambda: self.client().tree.snapshot())
        self.assertEqual(len(self.server.to("GET", TREE)), 2)

    def test_snapshot_stops_on_cursor_cycle_of_two(self) -> None:
        for cursor in ("c1", "c2", "c1"):
            self.server.queue(
                "GET", TREE, {"json": {"data": [{"path": "/a"}], "next_cursor": cursor, "changes_cursor": "ch"}}
            )
        self.assert_repeated(lambda: self.client().tree.snapshot())
        self.assertEqual(len(self.server.to("GET", TREE)), 3)

    def test_usage_stops_on_immediately_repeated_cursor(self) -> None:
        self.server.queue("GET", USAGE, {"json": {"data": [{"space_id": "a"}], "next_cursor": "c1"}})
        self.server.queue("GET", USAGE, {"json": {"data": [{"space_id": "b"}], "next_cursor": "c1"}})
        self.assert_repeated(lambda: self.client().usage())
        self.assertEqual(len(self.server.to("GET", USAGE)), 2)

    def test_usage_stops_on_cursor_cycle_of_two(self) -> None:
        for cursor in ("c1", "c2", "c1"):
            self.server.queue("GET", USAGE, {"json": {"data": [{"space_id": "a"}], "next_cursor": cursor}})
        self.assert_repeated(lambda: self.client().usage())
        self.assertEqual(len(self.server.to("GET", USAGE)), 3)


if __name__ == "__main__":
    unittest.main()
