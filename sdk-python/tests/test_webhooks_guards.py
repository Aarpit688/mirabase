from __future__ import annotations

import base64
import hashlib
import hmac
import json
import math
import unittest
from decimal import Decimal
from fractions import Fraction

from mirabase import (
    parse_billing_alert,
    parse_webhook,
    verify_standard_webhook,
    verify_webhook_signature,
)

BODY = '{"type":"space.changes"}'
SECRET = "whsec_test"
TIMESTAMP = 1_700_000_000
VALID_SIG = "c61dd2e85730e87bcc01da4f3def4257fa40c61c6e792a34051971ee140f7579"
VALID_HEADER = f"t={TIMESTAMP},v1={VALID_SIG}"


def _sign_mirabase(secret: str, timestamp: int, body: str) -> str:
    digest = hmac.new(secret.encode("utf-8"), f"{timestamp}.{body}".encode("utf-8"), hashlib.sha256).hexdigest()
    return f"t={timestamp},v1={digest}"


def _standard_fixture(
    *,
    message_id: str = "bal_1",
    timestamp: int = TIMESTAMP,
) -> tuple[str, dict[str, str], str, str]:
    key = bytes([3]) * 32
    secret = "whsec_" + base64.b64encode(key).decode("ascii")
    body = json.dumps({"type": "billing.alert", "alert": {"id": "bal_1", "kind": "debt"}})
    sig = base64.b64encode(
        hmac.new(key, f"{message_id}.{timestamp}.{body}".encode("utf-8"), hashlib.sha256).digest()
    ).decode("ascii")
    headers = {
        "webhook-id": message_id,
        "webhook-timestamp": str(timestamp),
        "webhook-signature": f"v1,{sig}",
    }
    return secret, headers, body, sig


class WebhookSignatureGuards(unittest.TestCase):
    def test_verify_webhook_signature_rejects_duplicate_timestamps(self) -> None:
        base = {"secret": SECRET, "body": BODY, "now_seconds": TIMESTAMP + 100}
        for header in (
            f"t={TIMESTAMP},t={TIMESTAMP},v1={VALID_SIG}",
            f"t={TIMESTAMP},t={TIMESTAMP + 1},v1={VALID_SIG}",
            f"t={TIMESTAMP + 1},t={TIMESTAMP},v1={VALID_SIG}",
            f"t={TIMESTAMP},t=bad,v1={VALID_SIG}",
            f"t={TIMESTAMP},t=,v1={VALID_SIG}",
        ):
            with self.subTest(header=header):
                self.assertFalse(verify_webhook_signature(header=header, **base))
                with self.assertRaises(ValueError):
                    parse_webhook(header=header, **base)

    def test_verify_webhook_signature_rejects_whitespace_around_equals(self) -> None:
        base = {"secret": SECRET, "body": BODY, "now_seconds": TIMESTAMP + 100}
        for header in (
            f"t ={TIMESTAMP},v1={VALID_SIG}",
            f"t= {TIMESTAMP},v1={VALID_SIG}",
            f"t={TIMESTAMP},v1 ={VALID_SIG}",
            f"t={TIMESTAMP},v1= {VALID_SIG}",
            f"t={TIMESTAMP}=extra,v1={VALID_SIG}",
            f"t={TIMESTAMP},v1={VALID_SIG}=extra",
        ):
            with self.subTest(header=header):
                self.assertFalse(verify_webhook_signature(header=header, **base))

        for header in (
            f"t={TIMESTAMP}, v1={VALID_SIG}",
            f" t={TIMESTAMP} , v1={VALID_SIG} ",
        ):
            with self.subTest(header=header):
                self.assertTrue(verify_webhook_signature(header=header, **base))

    def test_verify_webhook_signature_rejects_negative_and_non_finite_tolerance(self) -> None:
        expired = {"secret": SECRET, "header": VALID_HEADER, "body": BODY, "now_seconds": TIMESTAMP + 500}
        fresh = {"secret": SECRET, "header": VALID_HEADER, "body": BODY, "now_seconds": TIMESTAMP}
        for tolerance in (
            math.nan,
            math.inf,
            -math.inf,
            Decimal("NaN"),
            Decimal("sNaN"),
            Decimal("Infinity"),
            Decimal("-Infinity"),
            -1,
            -0.1,
            Decimal("-1"),
        ):
            with self.subTest(tolerance=tolerance):
                self.assertFalse(verify_webhook_signature(tolerance_seconds=tolerance, **expired))
                self.assertFalse(verify_webhook_signature(tolerance_seconds=tolerance, **fresh))
                with self.assertRaises(ValueError):
                    parse_webhook(tolerance_seconds=tolerance, **expired)
                with self.assertRaises(ValueError):
                    parse_webhook(tolerance_seconds=tolerance, **fresh)

    def test_verify_webhook_signature_rejects_non_finite_now_seconds(self) -> None:
        base = {"secret": SECRET, "header": VALID_HEADER, "body": BODY}
        for now in (
            math.nan,
            math.inf,
            -math.inf,
            Decimal("NaN"),
            Decimal("sNaN"),
            Decimal("Infinity"),
            Decimal("-Infinity"),
        ):
            with self.subTest(now=now):
                self.assertFalse(verify_webhook_signature(now_seconds=now, **base))
                with self.assertRaises(ValueError):
                    parse_webhook(now_seconds=now, **base)

    def test_verify_webhook_signature_rejects_bool_tolerance_and_clock(self) -> None:
        fresh = {"secret": SECRET, "header": VALID_HEADER, "body": BODY, "now_seconds": TIMESTAMP}
        for tolerance in (True, False):
            with self.subTest(tolerance=tolerance):
                self.assertFalse(verify_webhook_signature(tolerance_seconds=tolerance, **fresh))
                with self.assertRaises(ValueError):
                    parse_webhook(tolerance_seconds=tolerance, **fresh)
        for ts, now in ((0, False), (1, True)):
            header = _sign_mirabase(SECRET, ts, BODY)
            with self.subTest(now=now):
                self.assertFalse(verify_webhook_signature(secret=SECRET, header=header, body=BODY, now_seconds=now))
                with self.assertRaises(ValueError):
                    parse_webhook(secret=SECRET, header=header, body=BODY, now_seconds=now)

    def test_verify_webhook_signature_accepts_finite_float_decimal_fraction_and_huge_int(self) -> None:
        base = {"secret": SECRET, "header": VALID_HEADER, "body": BODY}
        self.assertTrue(verify_webhook_signature(tolerance_seconds=0.5, now_seconds=TIMESTAMP + 0.4, **base))
        self.assertFalse(verify_webhook_signature(tolerance_seconds=0.5, now_seconds=TIMESTAMP + 0.6, **base))
        self.assertEqual(
            parse_webhook(tolerance_seconds=0.5, now_seconds=TIMESTAMP + 0.4, **base)["type"],
            "space.changes",
        )
        self.assertTrue(verify_webhook_signature(now_seconds=TIMESTAMP + 100.5, **base))
        self.assertTrue(verify_webhook_signature(tolerance_seconds=Decimal("300"), now_seconds=TIMESTAMP + 100, **base))
        self.assertTrue(verify_webhook_signature(now_seconds=Decimal(str(TIMESTAMP + 100)), **base))
        self.assertTrue(
            verify_webhook_signature(
                tolerance_seconds=Decimal("300"),
                now_seconds=Decimal(str(TIMESTAMP + 100)),
                **base,
            )
        )
        self.assertTrue(
            verify_webhook_signature(
                tolerance_seconds=Decimal("0.5"),
                now_seconds=Decimal(f"{TIMESTAMP}.4"),
                **base,
            )
        )
        self.assertTrue(
            verify_webhook_signature(
                tolerance_seconds=Fraction(300, 1),
                now_seconds=Fraction(TIMESTAMP + 100, 1),
                **base,
            )
        )
        for tolerance in (10**400, Fraction(10**400), Decimal("1e400")):
            with self.subTest(tolerance=tolerance):
                self.assertTrue(verify_webhook_signature(tolerance_seconds=tolerance, now_seconds=TIMESTAMP + 301, **base))
        self.assertFalse(verify_webhook_signature(now_seconds=10**400, **base))

    def test_verify_webhook_signature_preserves_zero_boundary_and_future_rejection(self) -> None:
        base = {"secret": SECRET, "header": VALID_HEADER, "body": BODY}
        self.assertTrue(verify_webhook_signature(tolerance_seconds=0, now_seconds=TIMESTAMP, **base))
        self.assertFalse(verify_webhook_signature(tolerance_seconds=0, now_seconds=TIMESTAMP + 1, **base))
        self.assertTrue(verify_webhook_signature(tolerance_seconds=300, now_seconds=TIMESTAMP + 300, **base))
        self.assertFalse(verify_webhook_signature(tolerance_seconds=300, now_seconds=TIMESTAMP + 301, **base))
        self.assertTrue(verify_webhook_signature(tolerance_seconds=300, now_seconds=TIMESTAMP - 300, **base))
        self.assertFalse(verify_webhook_signature(tolerance_seconds=300, now_seconds=TIMESTAMP - 301, **base))

    def test_verify_webhook_signature_accepts_key_rotation(self) -> None:
        other = "0" * 64
        base = {"secret": SECRET, "body": BODY, "now_seconds": TIMESTAMP + 100}
        self.assertTrue(verify_webhook_signature(header=f"t={TIMESTAMP},v1={other},v1={VALID_SIG}", **base))
        self.assertTrue(verify_webhook_signature(header=f"t={TIMESTAMP},v1={VALID_SIG},v1={other}", **base))


class StandardWebhookGuards(unittest.TestCase):
    def test_verify_standard_webhook_rejects_negative_and_non_finite_tolerance(self) -> None:
        secret, headers, body, _ = _standard_fixture()
        expired = {"secret": secret, "headers": headers, "body": body, "now_seconds": TIMESTAMP + 500}
        fresh = {"secret": secret, "headers": headers, "body": body, "now_seconds": TIMESTAMP}
        for tolerance in (
            math.nan,
            math.inf,
            -math.inf,
            Decimal("NaN"),
            Decimal("sNaN"),
            Decimal("Infinity"),
            Decimal("-Infinity"),
            -1,
            -0.1,
            Decimal("-1"),
        ):
            with self.subTest(tolerance=tolerance):
                self.assertFalse(verify_standard_webhook(tolerance_seconds=tolerance, **expired))
                self.assertFalse(verify_standard_webhook(tolerance_seconds=tolerance, **fresh))
                with self.assertRaises(ValueError):
                    parse_billing_alert(tolerance_seconds=tolerance, **expired)
                with self.assertRaises(ValueError):
                    parse_billing_alert(tolerance_seconds=tolerance, **fresh)

    def test_verify_standard_webhook_rejects_non_finite_now_seconds(self) -> None:
        secret, headers, body, _ = _standard_fixture()
        base = {"secret": secret, "headers": headers, "body": body}
        for now in (
            math.nan,
            math.inf,
            -math.inf,
            Decimal("NaN"),
            Decimal("sNaN"),
            Decimal("Infinity"),
            Decimal("-Infinity"),
        ):
            with self.subTest(now=now):
                self.assertFalse(verify_standard_webhook(now_seconds=now, **base))
                with self.assertRaises(ValueError):
                    parse_billing_alert(now_seconds=now, **base)

    def test_verify_standard_webhook_rejects_bool_tolerance_and_clock(self) -> None:
        secret, headers, body, _ = _standard_fixture()
        fresh = {"secret": secret, "headers": headers, "body": body, "now_seconds": TIMESTAMP}
        for tolerance in (True, False):
            with self.subTest(tolerance=tolerance):
                self.assertFalse(verify_standard_webhook(tolerance_seconds=tolerance, **fresh))
                with self.assertRaises(ValueError):
                    parse_billing_alert(tolerance_seconds=tolerance, **fresh)
        for ts, now in ((0, False), (1, True)):
            ts_secret, ts_headers, ts_body, _ = _standard_fixture(timestamp=ts)
            with self.subTest(now=now):
                self.assertFalse(
                    verify_standard_webhook(secret=ts_secret, headers=ts_headers, body=ts_body, now_seconds=now)
                )
                with self.assertRaises(ValueError):
                    parse_billing_alert(secret=ts_secret, headers=ts_headers, body=ts_body, now_seconds=now)

    def test_verify_standard_webhook_accepts_finite_float_decimal_fraction_and_huge_int(self) -> None:
        secret, headers, body, _ = _standard_fixture()
        base = {"secret": secret, "headers": headers, "body": body}
        self.assertTrue(verify_standard_webhook(tolerance_seconds=0.5, now_seconds=TIMESTAMP + 0.4, **base))
        self.assertFalse(verify_standard_webhook(tolerance_seconds=0.5, now_seconds=TIMESTAMP + 0.6, **base))
        self.assertEqual(
            parse_billing_alert(tolerance_seconds=0.5, now_seconds=TIMESTAMP + 0.4, **base)["type"],
            "billing.alert",
        )
        self.assertTrue(verify_standard_webhook(now_seconds=TIMESTAMP + 100.5, **base))
        self.assertTrue(verify_standard_webhook(tolerance_seconds=Decimal("300"), now_seconds=TIMESTAMP + 100, **base))
        self.assertTrue(verify_standard_webhook(now_seconds=Decimal(str(TIMESTAMP + 100)), **base))
        self.assertTrue(
            verify_standard_webhook(
                tolerance_seconds=Decimal("300"),
                now_seconds=Decimal(str(TIMESTAMP + 100)),
                **base,
            )
        )
        self.assertTrue(
            verify_standard_webhook(
                tolerance_seconds=Decimal("0.5"),
                now_seconds=Decimal(f"{TIMESTAMP}.4"),
                **base,
            )
        )
        self.assertTrue(
            verify_standard_webhook(
                tolerance_seconds=Fraction(300, 1),
                now_seconds=Fraction(TIMESTAMP + 100, 1),
                **base,
            )
        )
        for tolerance in (10**400, Fraction(10**400), Decimal("1e400")):
            with self.subTest(tolerance=tolerance):
                self.assertTrue(verify_standard_webhook(tolerance_seconds=tolerance, now_seconds=TIMESTAMP + 301, **base))
        self.assertFalse(verify_standard_webhook(now_seconds=10**400, **base))

    def test_verify_standard_webhook_rejects_empty_webhook_id(self) -> None:
        secret, headers, body, _ = _standard_fixture(message_id="")
        self.assertFalse(verify_standard_webhook(secret=secret, headers=headers, body=body, now_seconds=TIMESTAMP))
        with self.assertRaises(ValueError):
            parse_billing_alert(secret=secret, headers=headers, body=body, now_seconds=TIMESTAMP)

    def test_verify_standard_webhook_rejects_trailing_comma_and_preserves_boundaries(self) -> None:
        secret, headers, body, sig = _standard_fixture()
        bad_headers = {**headers, "webhook-signature": f"v1,{sig},extra"}
        self.assertFalse(verify_standard_webhook(secret=secret, headers=bad_headers, body=body, now_seconds=TIMESTAMP))
        self.assertTrue(
            verify_standard_webhook(secret=secret, headers=headers, body=body, tolerance_seconds=0, now_seconds=TIMESTAMP)
        )
        self.assertFalse(
            verify_standard_webhook(
                secret=secret, headers=headers, body=body, tolerance_seconds=0, now_seconds=TIMESTAMP + 1
            )
        )
        self.assertTrue(
            verify_standard_webhook(
                secret=secret, headers=headers, body=body, tolerance_seconds=300, now_seconds=TIMESTAMP - 300
            )
        )
        self.assertFalse(
            verify_standard_webhook(
                secret=secret, headers=headers, body=body, tolerance_seconds=300, now_seconds=TIMESTAMP - 301
            )
        )
        rotated = {**headers, "webhook-signature": f"v1,{sig} v1,AAAA"}
        self.assertTrue(verify_standard_webhook(secret=secret, headers=rotated, body=body, now_seconds=TIMESTAMP))


if __name__ == "__main__":
    unittest.main()
