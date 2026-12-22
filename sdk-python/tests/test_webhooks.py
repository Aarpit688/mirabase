from __future__ import annotations

import json
from pathlib import Path
import unittest

from mirabase._webhooks import verify_standard_webhook, verify_webhook_signature

_VECTORS_DIR = Path(__file__).resolve().parents[2] / "sdk" / "test-vectors" / "webhooks"
_MIRABASE_VECTORS = json.loads((_VECTORS_DIR / "mirabase-signature.json").read_text(encoding="utf-8"))
_STANDARD_VECTORS = json.loads((_VECTORS_DIR / "standard-webhooks.json").read_text(encoding="utf-8"))


class WebhookSharedVectorsTest(unittest.TestCase):
    def test_mirabase_signature_shared_vectors(self) -> None:
        defaults = _MIRABASE_VECTORS["defaults"]
        for case in _MIRABASE_VECTORS["cases"]:
            with self.subTest(case=case["name"]):
                ok = verify_webhook_signature(
                    secret=str(case.get("secret", defaults["secret"])),
                    header=str(case["header"]),
                    body=str(case.get("body", defaults["body"])),
                    now_seconds=int(case.get("nowSeconds", defaults["nowSeconds"])),
                    tolerance_seconds=int(case.get("toleranceSeconds", defaults["toleranceSeconds"])),
                )
                self.assertIs(ok, bool(case["expected"]))

    def test_standard_webhook_shared_vectors(self) -> None:
        defaults = _STANDARD_VECTORS["defaults"]
        for case in _STANDARD_VECTORS["cases"]:
            with self.subTest(case=case["name"]):
                headers = dict(defaults["headers"])
                headers["webhook-signature"] = str(case["signature"])
                ok = verify_standard_webhook(
                    secret=str(case["secret"]),
                    headers=headers,
                    body=str(defaults["body"]),
                    now_seconds=int(defaults["nowSeconds"]),
                    tolerance_seconds=int(defaults["toleranceSeconds"]),
                )
                self.assertIs(ok, bool(case["expected"]))


if __name__ == "__main__":
    unittest.main()
