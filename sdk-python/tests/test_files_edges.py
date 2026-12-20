from __future__ import annotations

import unittest
from datetime import datetime, timedelta, tzinfo
from email.message import Message
from unittest.mock import patch

from fake_server import FakeServer
from mirabase import Mirabase, MirabaseError, RequestOptions
from mirabase._files import _stat_of, _with_wait, instant


class _NullOffsetTZ(tzinfo):
    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        return None

    def dst(self, dt: datetime | None) -> timedelta | None:
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        return "NULL"


class FileEdgeGuardsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.server = FakeServer().with_default_space()
        self.client = Mirabase(api_key="mb_live_test", base_url=self.server.url, sleep=lambda _: None)

    def tearDown(self) -> None:
        self.client.close()
        self.server.stop()

    def test_with_wait_preserves_on_response_callback(self) -> None:
        seen: list[str] = []
        base = RequestOptions(timeout=5.0, headers={"X-Trace": "1"}, on_response=lambda meta: seen.append(meta.request_id))
        merged = _with_wait(base, 4)
        assert merged is not None
        self.assertIs(merged.on_response, base.on_response)
        self.assertEqual(merged.headers["Prefer"], "wait=4")
        self.assertEqual(merged.headers["X-Trace"], "1")

        self.server.route(
            "PUT",
            "/v2/spaces/spc_default/files",
            {
                "headers": {"X-Request-Id": "req_wait"},
                "json": {"entry": {"id": "ent_1"}, "version_id": "ver_1", "version_created": True},
            },
        )
        self.server.route(
            "PATCH",
            "/v2/spaces/spc_default/files",
            {
                "headers": {"X-Request-Id": "req_edit"},
                "json": {"entry": {"id": "ent_1"}, "version_id": "ver_2", "version_created": True},
            },
        )
        self.client.files.write("/a.md", "hi", wait_seconds=3, options=base)
        self.client.files.edit("/a.md", {"old_text": "hi", "new_text": "bye"}, wait_seconds=2, options=base)
        self.assertEqual(seen, ["req_wait", "req_edit"])

    def test_stat_of_handles_non_numeric_content_length(self) -> None:
        for raw in ("", "unknown", "-5", "12.5", "\u0661\u0662"):
            headers = Message()
            headers["ETag"] = '"v1"'
            headers["Content-Length"] = raw
            stat = _stat_of(headers)
            self.assertIsNone(stat.size, f"expected None for Content-Length={raw!r}")

        ok = Message()
        ok["Content-Length"] = " 42 "
        self.assertEqual(_stat_of(ok).size, 42)

    def test_instant_rejects_tzinfo_with_none_utcoffset(self) -> None:
        ambiguous = datetime(2026, 11, 22, 10, 0, tzinfo=_NullOffsetTZ())
        with self.assertRaises(ValueError):
            instant(ambiguous)

    def test_upload_rejects_non_positive_part_size_and_aborts(self) -> None:
        for bad_size in (0, -4):
            self.server.requests.clear()
            self.server.queue(
                "POST",
                "/v2/spaces/spc_default/uploads",
                {"status": 201, "json": {"id": "upl_bad", "path": "/big.bin", "part_size": bad_size}},
            )
            self.server.route("POST", "/v2/uploads/upl_bad/abort", {"status": 204})
            with patch("mirabase._files.MAX_PUT_BYTES", 2):
                with self.assertRaises(MirabaseError) as ctx:
                    self.client.files.write("/big.bin", b"abcdef")
            self.assertEqual(ctx.exception.code, "invalid_response")
            self.assertEqual(len(self.server.to("POST", "/v2/uploads/upl_bad/abort")), 1)

    def test_upload_rejects_out_of_range_part_number_and_aborts(self) -> None:
        for bad_part in (0, -1, 5):
            self.server.requests.clear()
            self.server.queue(
                "POST",
                "/v2/spaces/spc_default/uploads",
                {"status": 201, "json": {"id": "upl_range", "path": "/big.bin", "part_size": 4}},
            )
            self.server.queue(
                "POST",
                "/v2/uploads/upl_range/parts",
                {
                    "json": {
                        "data": [{"part_number": bad_part, "url": f"{self.server.url}/store/p"}],
                        "required_headers": {},
                    }
                },
            )
            self.server.route("POST", "/v2/uploads/upl_range/abort", {"status": 204})
            with patch("mirabase._files.MAX_PUT_BYTES", 2):
                with self.assertRaises(MirabaseError) as ctx:
                    self.client.files.write("/big.bin", b"abcdef")
            self.assertEqual(ctx.exception.code, "invalid_response")
            self.assertEqual(len(self.server.to("POST", "/v2/uploads/upl_range/abort")), 1)

    def test_upload_refresh_after_403_uses_refreshed_required_headers(self) -> None:
        self.server.route(
            "POST",
            "/v2/spaces/spc_default/uploads",
            {"status": 201, "json": {"id": "upl_403", "path": "/big.bin", "part_size": 4}},
        )
        self.server.queue(
            "POST",
            "/v2/uploads/upl_403/parts",
            {
                "json": {
                    "data": [{"part_number": 1, "url": f"{self.server.url}/store/old"}],
                    "required_headers": {"x-upload-token": "stale"},
                }
            },
        )
        self.server.queue(
            "POST",
            "/v2/uploads/upl_403/parts",
            {
                "json": {
                    "data": [{"part_number": 1, "url": f"{self.server.url}/store/new"}],
                    "required_headers": {"x-upload-token": "fresh"},
                }
            },
        )
        self.server.route("PUT", "/store/old", {"status": 403, "text": "expired"})
        self.server.route(
            "PUT",
            "/store/new",
            lambda req: {"headers": {"ETag": '"e1"'}}
            if req.headers.get("X-Upload-Token") == "fresh"
            else {"status": 403, "text": "wrong token"},
        )
        self.server.route(
            "POST",
            "/v2/uploads/upl_403/complete",
            {"json": {"entry": {"id": "ent_1"}, "version_id": "ver_1", "version_created": True}},
        )
        self.server.route("POST", "/v2/uploads/upl_403/abort", {"status": 204})

        with patch("mirabase._files.MAX_PUT_BYTES", 2):
            result = self.client.files.write("/big.bin", b"abcd")
        self.assertEqual(result["version_id"], "ver_1")
        puts = self.server.to("PUT", "/store/new")
        self.assertEqual(len(puts), 1)
        self.assertEqual(puts[0].headers.get("X-Upload-Token"), "fresh")


if __name__ == "__main__":
    unittest.main()
