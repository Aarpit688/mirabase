package mirabase

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

const (
	testWebhookSecret  = "whsec_test"
	testWebhookBody    = `{"type":"space.changes"}`
	testWebhookHeader  = "t=1700000000,v1=c61dd2e85730e87bcc01da4f3def4257fa40c61c6e792a34051971ee140f7579"
	testWebhookNowUnix = 1700000100
)

func testWebhookParams(now int64) *WebhookVerifyParams {
	return &WebhookVerifyParams{
		Tolerance: 5 * time.Minute,
		Now:       func() time.Time { return time.Unix(now, 0) },
	}
}

// atNow sets only Now, so the default (or a zero) Tolerance is what is tested.
func atNow(now int64) *WebhookVerifyParams {
	return &WebhookVerifyParams{Now: func() time.Time { return time.Unix(now, 0) }}
}

func verify(t *testing.T, secret, header, body string, params *WebhookVerifyParams) bool {
	t.Helper()
	return VerifyWebhookSignature(secret, header, []byte(body), params)
}

func TestWebhookSignatureVerifiesAgainstTheRawBody(t *testing.T) {
	if !verify(t, testWebhookSecret, testWebhookHeader, testWebhookBody, testWebhookParams(testWebhookNowUnix)) {
		t.Fatal("the shared vector should verify")
	}
}

func TestWebhookSignatureToleranceBoundaries(t *testing.T) {
	tests := []struct {
		name   string
		params *WebhookVerifyParams
		now    int64
		want   bool
	}{
		// The default tolerance (300 s) when Tolerance is zero, boundary inclusive.
		{"default at the boundary", atNow(1700000300), 1700000300, true},
		{"default one second past", atNow(1700000301), 1700000301, false},
		{"default one second before", atNow(1700000000 - 300), 1700000000 - 300, true},
		// A smaller custom tolerance.
		{"custom at the boundary", &WebhookVerifyParams{Tolerance: time.Minute, Now: func() time.Time { return time.Unix(1700000060, 0) }}, 1700000060, true},
		{"custom one second past", &WebhookVerifyParams{Tolerance: time.Minute, Now: func() time.Time { return time.Unix(1700000061, 0) }}, 1700000061, false},
		// A negative tolerance rejects everything, as documented.
		{"negative tolerance", &WebhookVerifyParams{Tolerance: -time.Second, Now: func() time.Time { return time.Unix(1700000000, 0) }}, 1700000000, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := verify(t, testWebhookSecret, testWebhookHeader, testWebhookBody, tt.params); got != tt.want {
				t.Fatalf("verify at now=%d = %v, want %v", tt.now, got, tt.want)
			}
		})
	}
}

func TestWebhookSignatureRejections(t *testing.T) {
	// A real 13-digit timestamp with its own valid signature and a matching
	// Now: only the 12-digit limit can reject it.
	thirteen := int64(1700000000000) // 13 digits, e.g. milliseconds
	thirteenHeader := "t=" + strconv.FormatInt(thirteen, 10) + ",v1=" + signForTest(testWebhookSecret, thirteen, testWebhookBody)

	tests := []struct {
		name   string
		secret string
		header string
		body   string
		now    int64
	}{
		{"changed body", testWebhookSecret, testWebhookHeader, `{"type":"space.deleted"}`, testWebhookNowUnix},
		{"another secret", "whsec_other", testWebhookHeader, testWebhookBody, testWebhookNowUnix},
		{"empty secret", "", testWebhookHeader, testWebhookBody, testWebhookNowUnix},
		{"empty secret signed with an empty key", "", "t=1700000000,v1=" + signForTest("", 1700000000, testWebhookBody), testWebhookBody, testWebhookNowUnix},
		{"too old", testWebhookSecret, testWebhookHeader, testWebhookBody, 1700000301},
		{"too far in the future", testWebhookSecret, testWebhookHeader, testWebhookBody, 1700000000 - 301},
		{"empty header", testWebhookSecret, "", testWebhookBody, testWebhookNowUnix},
		{"no v1", testWebhookSecret, "t=1700000000", testWebhookBody, testWebhookNowUnix},
		{"no t", testWebhookSecret, "v1=c61dd2e85730e87bcc01da4f3def4257fa40c61c6e792a34051971ee140f7579", testWebhookBody, testWebhookNowUnix},
		{"two t values", testWebhookSecret, "t=1700000000,t=1700000000,v1=c61dd2e85730e87bcc01da4f3def4257fa40c61c6e792a34051971ee140f7579", testWebhookBody, testWebhookNowUnix},
		{"uppercase hex is ignored", testWebhookSecret, "t=1700000000,v1=C61DD2E85730E87BCC01DA4F3DEF4257FA40C61C6E792A34051971EE140F7579", testWebhookBody, testWebhookNowUnix},
		{"13-digit timestamp inside the tolerance", testWebhookSecret, thirteenHeader, testWebhookBody, thirteen},
		{"non-digit timestamp inside the tolerance", testWebhookSecret, "t=17000000x0,v1=c61dd2e85730e87bcc01da4f3def4257fa40c61c6e792a34051971ee140f7579", testWebhookBody, 1700000000},
		{"non-ASCII digits", testWebhookSecret, "t=١٧٠٠٠٠٠٠٠٠,v1=c61dd2e85730e87bcc01da4f3def4257fa40c61c6e792a34051971ee140f7579", testWebhookBody, testWebhookNowUnix},
		{"one hex character changed", testWebhookSecret, "t=1700000000,v1=c61dd2e85730e87bcc01da4f3def4257fa40c61c6e792a34051971ee140f7578", testWebhookBody, testWebhookNowUnix},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if verify(t, tt.secret, tt.header, tt.body, testWebhookParams(tt.now)) {
				t.Fatal("expected the signature to be rejected")
			}
		})
	}
}

func TestWebhookSignatureAcceptsAKeyRotation(t *testing.T) {
	valid := "v1=c61dd2e85730e87bcc01da4f3def4257fa40c61c6e792a34051971ee140f7579"
	invalid := "v1=0000000000000000000000000000000000000000000000000000000000000000"
	for _, header := range []string{
		"t=1700000000," + invalid + "," + valid, // valid last
		"t=1700000000," + valid + "," + invalid, // valid first
	} {
		if !verify(t, testWebhookSecret, header, testWebhookBody, testWebhookParams(testWebhookNowUnix)) {
			t.Fatalf("one matching v1 among several should verify: %s", header)
		}
	}
}

func TestWebhookSignatureDefaults(t *testing.T) {
	// nil params: five minutes of tolerance and the current time.
	if verify(t, testWebhookSecret, testWebhookHeader, testWebhookBody, nil) {
		t.Fatal("the shared vector is in the past, so it should fail without a fixed Now")
	}
	now := time.Now()
	header := "t=" + strconv.FormatInt(now.Unix(), 10)
	header += ",v1=" + signForTest(testWebhookSecret, now.Unix(), testWebhookBody)
	if !verify(t, testWebhookSecret, header, testWebhookBody, nil) {
		t.Fatal("a fresh signature should verify with nil params")
	}
}

func TestParseWebhook(t *testing.T) {
	var payload struct {
		Type string `json:"type"`
	}
	err := ParseWebhook(testWebhookSecret, testWebhookHeader, []byte(testWebhookBody), &payload, testWebhookParams(testWebhookNowUnix))
	if err != nil {
		t.Fatalf("ParseWebhook: %v", err)
	}
	if payload.Type != "space.changes" {
		t.Fatalf("Type = %q, want space.changes", payload.Type)
	}

	err = ParseWebhook(testWebhookSecret, testWebhookHeader, []byte(`{"type":"space.deleted"}`), &payload, testWebhookParams(testWebhookNowUnix))
	if !errors.Is(err, ErrInvalidWebhookSignature) {
		t.Fatalf("changed body: err = %v, want ErrInvalidWebhookSignature", err)
	}

	err = ParseWebhook("", testWebhookHeader, []byte(testWebhookBody), &payload, testWebhookParams(testWebhookNowUnix))
	if !errors.Is(err, ErrEmptyWebhookSecret) {
		t.Fatalf("empty secret: err = %v, want ErrEmptyWebhookSecret", err)
	}
}

// signForTest builds a signature with the same primitives as the SDK, so the
// tests do not depend on the SDK's own parsing.
func signForTest(secret string, timestamp int64, body string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(timestamp, 10)))
	mac.Write([]byte("."))
	mac.Write([]byte(body))
	return hex.EncodeToString(mac.Sum(nil))
}

func TestWebhookSharedVectors(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "sdk", "test-vectors", "webhooks", "mirabase-signature.json"))
	if err != nil {
		t.Fatalf("read shared vectors: %v", err)
	}
	var file struct {
		Defaults struct {
			Secret           string `json:"secret"`
			Body             string `json:"body"`
			NowSeconds       int64  `json:"nowSeconds"`
			ToleranceSeconds int64  `json:"toleranceSeconds"`
		} `json:"defaults"`
		Cases []struct {
			Name             string  `json:"name"`
			Header           string  `json:"header"`
			Expected         bool    `json:"expected"`
			ExpectedGo       *bool   `json:"expectedGo"`
			Secret           *string `json:"secret"`
			Body             *string `json:"body"`
			NowSeconds       *int64  `json:"nowSeconds"`
			ToleranceSeconds *int64  `json:"toleranceSeconds"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatalf("unmarshal shared vectors: %v", err)
	}
	for _, tc := range file.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			secret := file.Defaults.Secret
			if tc.Secret != nil {
				secret = *tc.Secret
			}
			body := file.Defaults.Body
			if tc.Body != nil {
				body = *tc.Body
			}
			now := file.Defaults.NowSeconds
			if tc.NowSeconds != nil {
				now = *tc.NowSeconds
			}
			tol := file.Defaults.ToleranceSeconds
			if tc.ToleranceSeconds != nil {
				tol = *tc.ToleranceSeconds
			}
			want := tc.Expected
			if tc.ExpectedGo != nil {
				want = *tc.ExpectedGo
			}
			params := &WebhookVerifyParams{
				Tolerance: time.Duration(tol) * time.Second,
				Now:       func() time.Time { return time.Unix(now, 0) },
			}
			if got := VerifyWebhookSignature(secret, tc.Header, []byte(body), params); got != want {
				t.Fatalf("got %v, want %v", got, want)
			}
		})
	}
}
