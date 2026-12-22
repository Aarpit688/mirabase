package mirabase

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"
)

// DefaultWebhookTolerance is how old a webhook timestamp may be when
// WebhookVerifyParams does not set one.
const DefaultWebhookTolerance = 5 * time.Minute

// ErrInvalidWebhookSignature is returned by ParseWebhook when the signature
// does not hold or the timestamp is outside the tolerance.
var ErrInvalidWebhookSignature = errors.New("mirabase: webhook signature is invalid or too old")

// ErrEmptyWebhookSecret is returned by ParseWebhook when the secret is empty,
// which is what an unset environment variable gives: an empty key would let
// anyone sign a payload.
var ErrEmptyWebhookSecret = errors.New("mirabase: webhook secret is empty")

// WebhookVerifyParams adjusts VerifyWebhookSignature and ParseWebhook. A nil
// value means DefaultWebhookTolerance and the current time.
type WebhookVerifyParams struct {
	// Tolerance is the allowed distance between the timestamp in the header
	// and Now, in either direction. Zero means DefaultWebhookTolerance; a
	// negative value rejects every request.
	Tolerance time.Duration
	// Now returns the current time. Tests set it to a fixed instant.
	Now func() time.Time
}

// VerifyWebhookSignature reports whether header is a fresh, valid signature of
// body. Mirabase sends Mirabase-Signature: t=<unix seconds>,v1=<hex>, where v1
// is HMAC-SHA256 of t + "." + body keyed by the whole secret. Several v1 values
// (a key rotation) are accepted; values that are not 64 lowercase hex
// characters are ignored. Verify the raw bytes you received, before parsing.
func VerifyWebhookSignature(secret, header string, body []byte, params *WebhookVerifyParams) bool {
	tolerance := DefaultWebhookTolerance
	now := time.Now
	if params != nil {
		if params.Tolerance != 0 {
			tolerance = params.Tolerance
		}
		if params.Now != nil {
			now = params.Now
		}
	}
	if secret == "" || header == "" || len(header) > 1024 {
		return false
	}

	var timestamp string
	timestamps := 0
	var signatures []string
	for _, part := range strings.Split(header, ",") {
		name, value, ok := strings.Cut(strings.Trim(part, " \t"), "=")
		if !ok {
			if name == "t" {
				timestamps++
			}
			continue
		}
		switch name {
		case "t":
			timestamps++
			timestamp = value
		case "v1":
			if isLowerHex64(value) {
				signatures = append(signatures, value)
			}
		}
	}
	// Exactly one t, as the engine requires.
	if timestamps != 1 || !isDigits(timestamp) || len(signatures) == 0 {
		return false
	}
	seconds, err := strconv.ParseInt(timestamp, 10, 64)
	if err != nil {
		return false
	}
	if now().Sub(time.Unix(seconds, 0)).Abs() > tolerance {
		return false
	}

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(timestamp))
	mac.Write([]byte("."))
	mac.Write(body)
	expected := hex.EncodeToString(mac.Sum(nil))
	matched := false
	for _, signature := range signatures {
		matched = hmac.Equal([]byte(signature), []byte(expected)) || matched
	}
	return matched
}

// ParseWebhook verifies the signature and then decodes body into v. It returns
// ErrInvalidWebhookSignature when the signature does not hold.
func ParseWebhook(secret, header string, body []byte, v any, params *WebhookVerifyParams) error {
	if secret == "" {
		return ErrEmptyWebhookSecret
	}
	if !VerifyWebhookSignature(secret, header, body, params) {
		return ErrInvalidWebhookSignature
	}
	return json.Unmarshal(body, v)
}

// isDigits reports whether s is 1 to 12 ASCII digits, the timestamp shape
// Mirabase sends. \d would also match other scripts' digits.
func isDigits(s string) bool {
	if len(s) == 0 || len(s) > 12 || (len(s) > 1 && s[0] == '0') {
		return false
	}
	for _, c := range s {
		if c < '0' || c > '9' {
			return false
		}
	}
	return true
}

func isLowerHex64(s string) bool {
	if len(s) != 64 {
		return false
	}
	for _, c := range s {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}
