"""Receiving webhooks.

Mirabase signs every request with ``Mirabase-Signature: t=<unix seconds>,v1=<hex>``, where ``v1`` is HMAC-SHA256 of
``t + "." + raw body`` keyed by the whole secret string (``whsec_…``). Verify against the raw bytes you received,
before parsing JSON, and dedupe on ``Mirabase-Delivery-Id``: a retry resends the same batch.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import math
import re
import time
from decimal import Decimal
from numbers import Rational

from ._generated import types

# ASCII only: ``\d`` also matches other scripts' digits, which ``int()`` accepts but ``.encode("ascii")`` rejects.
_TIMESTAMP = re.compile(r"(?:0|[1-9][0-9]{0,11})")
_SIGNATURE = re.compile(r"[0-9a-f]{64}")
_MAX_HEADER_LENGTH = 1024


def verify_webhook_signature(
    *,
    secret: str,
    header: str | None,
    body: str | bytes,
    tolerance_seconds: int | float = 300,
    now_seconds: int | float | None = None,
) -> bool:
    """True when ``header`` is a valid, fresh signature of ``body``. Several ``v1`` values (a future rotation) are fine.
    An empty secret never verifies."""
    # An unset secret (``os.getenv`` returning "") must not turn into an empty HMAC key that anyone can sign with.
    if header is None or not secret or len(header) > _MAX_HEADER_LENGTH:
        return False
    timestamp, signatures = _parse_signature_header(header)
    if timestamp is None or not signatures:
        return False
    if not _is_within_tolerance(timestamp, tolerance_seconds=tolerance_seconds, now_seconds=now_seconds):
        return False
    raw = body.encode("utf-8") if isinstance(body, str) else body
    expected = hmac.new(secret.encode("utf-8"), timestamp.encode("ascii") + b"." + raw, hashlib.sha256).hexdigest()
    matched = False
    for signature in signatures:
        if hmac.compare_digest(signature, expected):
            matched = True
    return matched


def parse_webhook(
    *,
    secret: str,
    header: str | None,
    body: str | bytes,
    tolerance_seconds: int | float = 300,
    now_seconds: int | float | None = None,
) -> types.WebhookPayload:
    """Verify, then parse the body. Raises ``ValueError`` when the signature does not hold."""
    if not verify_webhook_signature(
        secret=secret, header=header, body=body, tolerance_seconds=tolerance_seconds, now_seconds=now_seconds
    ):
        raise ValueError("Mirabase webhook signature is invalid or too old")
    payload: types.WebhookPayload = json.loads(body)
    return payload


def verify_standard_webhook(
    *,
    secret: str,
    headers: "dict[str, str] | object",
    body: str | bytes,
    tolerance_seconds: int | float = 300,
    now_seconds: int | float | None = None,
) -> bool:
    """Billing alerts are signed with Standard Webhooks: ``webhook-id``, ``webhook-timestamp`` and ``webhook-signature``
    (``v1,<base64>`` entries separated by spaces), HMAC-SHA256 of ``id.timestamp.body`` keyed by the base64 bytes after
    ``whsec_``. Any Standard Webhooks library verifies them too. ``headers`` is any mapping with ``.get`` or ``.items``."""

    def header(name: str) -> str | None:
        items = getattr(headers, "items", None)
        if items is None:
            return None
        for key, value in items():
            if isinstance(key, str) and key.lower() == name:
                return str(value)
        return None

    message_id, timestamp, signatures = header("webhook-id"), header("webhook-timestamp"), header("webhook-signature")
    if not message_id or timestamp is None or signatures is None or _TIMESTAMP.fullmatch(timestamp) is None:
        return False
    if not _is_within_tolerance(timestamp, tolerance_seconds=tolerance_seconds, now_seconds=now_seconds):
        return False
    try:
        key = base64.b64decode(secret[len("whsec_"):] if secret.startswith("whsec_") else secret, validate=True)
    except (ValueError, binascii.Error):
        return False
    # "" or a bare "whsec_" decodes to no key at all: an empty HMAC key is one anyone can sign with.
    if not key:
        return False
    raw = body.encode("utf-8") if isinstance(body, str) else body
    expected = base64.b64encode(hmac.new(key, f"{message_id}.{timestamp}.".encode("utf-8") + raw, hashlib.sha256).digest()).decode("ascii")
    matched = False
    for entry in signatures.split(" "):
        version, sep, value = entry.partition(",")
        if sep and version == "v1" and value.isascii() and hmac.compare_digest(value, expected):
            matched = True
    return matched


def parse_billing_alert(
    *,
    secret: str,
    headers: "dict[str, str] | object",
    body: str | bytes,
    tolerance_seconds: int | float = 300,
    now_seconds: int | float | None = None,
) -> dict[str, object]:
    """Verify a billing alert delivery, then parse it. Raises ``ValueError`` when the signature does not hold."""
    if not verify_standard_webhook(secret=secret, headers=headers, body=body, tolerance_seconds=tolerance_seconds, now_seconds=now_seconds):
        raise ValueError("Mirabase billing alert signature is invalid or too old")
    payload: dict[str, object] = json.loads(body)
    return payload


def _parse_signature_header(header: str) -> tuple[str | None, list[str]]:
    """Extracts the single timestamp and well-formed v1 signatures from a header."""
    timestamps: list[str] = []
    signatures: list[str] = []
    for raw_part in header.split(","):
        name, sep, value = raw_part.strip(" \t").partition("=")
        if not sep:
            if name == "t":
                timestamps.append("")
            continue
        if name == "t":
            timestamps.append(value)
        # The header is attacker-controlled and ``compare_digest`` raises on non-ASCII strings: keep well-formed values only.
        elif name == "v1" and _SIGNATURE.fullmatch(value):
            signatures.append(value)
    if len(timestamps) != 1 or _TIMESTAMP.fullmatch(timestamps[0]) is None:
        return None, []
    return timestamps[0], signatures


def _is_finite_number(value: int | float) -> bool:
    """Reports whether value is a finite real number excluding booleans."""
    if isinstance(value, bool):
        return False
    if isinstance(value, Rational):
        return True
    if isinstance(value, Decimal):
        return value.is_finite()
    return math.isfinite(value)


def _is_within_tolerance(
    timestamp: str,
    *,
    tolerance_seconds: int | float,
    now_seconds: int | float | None,
) -> bool:
    """Reports whether the timestamp falls within a finite, non-negative tolerance of now."""
    if not _is_finite_number(tolerance_seconds) or tolerance_seconds < 0:
        return False
    now = int(time.time()) if now_seconds is None else now_seconds
    if not _is_finite_number(now):
        return False
    return abs(now - int(timestamp)) <= tolerance_seconds
