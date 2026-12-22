package api

import (
	"errors"
	"io"
	"math"
	"net/http"
	"strings"
	"testing"
	"time"
)

func response(status int, body string, header http.Header) *http.Response {
	if header == nil {
		header = http.Header{}
	}
	return &http.Response{StatusCode: status, Header: header, Body: io.NopCloser(strings.NewReader(body))}
}

// A proxy's plain-text error page is not the API envelope: it becomes http_error, and its message has no empty
// "(request )" part because there is no request id.
func TestParseErrorNonJSONBody(t *testing.T) {
	err := parseError(response(http.StatusBadGateway, "<html>Bad Gateway</html>", nil))
	var e *Error
	if !errors.As(err, &e) {
		t.Fatalf("err = %T, want *Error", err)
	}
	if e.Status != http.StatusBadGateway || e.Code != "http_error" || e.Message != "Bad Gateway" {
		t.Fatalf("got %d %q %q", e.Status, e.Code, e.Message)
	}
	if got, want := err.Error(), "502 http_error: Bad Gateway"; got != want {
		t.Fatalf("Error() = %q, want %q", got, want)
	}
}

func TestParseErrorEnvelopeKeepsRequestID(t *testing.T) {
	body := `{"error":{"status":404,"code":"not_found","message":"No such file.","request_id":"req_1"}}`
	err := parseError(response(http.StatusNotFound, body, nil))
	if got, want := err.Error(), "404 not_found: No such file. (request req_1)"; got != want {
		t.Fatalf("Error() = %q, want %q", got, want)
	}
}

func TestParseErrorRetryAfter(t *testing.T) {
	h := http.Header{}
	h.Set("Retry-After", "7")
	err := parseError(response(http.StatusTooManyRequests, "slow down", h))
	var e *Error
	if !errors.As(err, &e) {
		t.Fatalf("err = %T, want *Error", err)
	}
	if e.RetryAfter != 7*time.Second {
		t.Fatalf("RetryAfter = %v, want 7s", e.RetryAfter)
	}
	if e.Code != "http_error" || e.Status != http.StatusTooManyRequests {
		t.Fatalf("got %d %q", e.Status, e.Code)
	}
}

func TestParseErrorRetryAfterEdgeCases(t *testing.T) {
	// Padded integers and fractional decimal seconds should be accepted.
	for _, tc := range []struct {
		raw  string
		want time.Duration
	}{
		{" 12 ", 12 * time.Second},
		{"1.5", 1500 * time.Millisecond},
		{"0.25", 250 * time.Millisecond},
	} {
		h := http.Header{}
		h.Set("Retry-After", tc.raw)
		if got := RetryAfterOf(parseError(response(http.StatusTooManyRequests, "slow", h))); got != tc.want {
			t.Fatalf("Retry-After %q = %v, want %v", tc.raw, got, tc.want)
		}
	}

	// Negative, signed, and malformed values return 0.
	for _, raw := range []string{
		"-5", "+3", ".5", "5.", "1_000", "Inf", "NaN", "0x1p10", "1e5", "abc",
	} {
		h := http.Header{}
		h.Set("Retry-After", raw)
		if got := RetryAfterOf(parseError(response(http.StatusTooManyRequests, "slow", h))); got != 0 {
			t.Fatalf("Retry-After %q = %v, want 0", raw, got)
		}
	}

	// In-range boundary is preserved; overflowing seconds and far-future dates saturate at math.MaxInt64.
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	if got := parseRetryAfter("9223372036", now); got != 9223372036*time.Second {
		t.Fatalf("Retry-After 9223372036 = %v, want %v", got, 9223372036*time.Second)
	}
	for _, raw := range []string{
		"9223372037", "10000000000", "9223372036854775807", "99999999999999999999999999",
		"1" + strings.Repeat("0", 400),
		"Fri, 31 Dec 9999 23:59:59 GMT",
	} {
		if got := parseRetryAfter(raw, now); got != time.Duration(math.MaxInt64) {
			t.Fatalf("Retry-After %q = %v, want %v", raw, got, time.Duration(math.MaxInt64))
		}
	}

	// Future HTTP-date is parsed into a positive duration; past HTTP-date returns 0.
	if got := parseRetryAfter(now.Add(45*time.Second).Format(http.TimeFormat), now); got != 45*time.Second {
		t.Fatalf("future HTTP-date = %v, want 45s", got)
	}
	if got := parseRetryAfter(now.Add(-45*time.Second).Format(http.TimeFormat), now); got != 0 {
		t.Fatalf("past HTTP-date = %v, want 0", got)
	}
	// One wall-clock check covers the parseError -> time.Now() wiring.
	hFuture := http.Header{}
	hFuture.Set("Retry-After", time.Now().UTC().Add(2*time.Minute).Format(http.TimeFormat))
	if got := RetryAfterOf(parseError(response(http.StatusTooManyRequests, "slow", hFuture))); got <= 30*time.Second || got > 2*time.Minute+5*time.Second {
		t.Fatalf("future HTTP-date Retry-After = %v, want ~2m", got)
	}
}

// A key or address pasted with a line break or spaces at its ends works, as it does in the Go SDK.
func TestFromEnvTrimsKeyAndURL(t *testing.T) {
	t.Setenv("MIRABASE_API_KEY", "  mb_test_key\n")
	t.Setenv("MIRABASE_API_URL", " http://127.0.0.1:4010/ \r\n")
	c, err := FromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if c.key != "mb_test_key" {
		t.Fatalf("key = %q, want it trimmed", c.key)
	}
	if c.BaseURL != "http://127.0.0.1:4010" {
		t.Fatalf("BaseURL = %q, want it trimmed", c.BaseURL)
	}
	if c.implicitDefault {
		t.Fatal("an address was set, so the default was not implicit")
	}
}

func TestFromEnvBlankKeyIsMissing(t *testing.T) {
	t.Setenv("MIRABASE_API_KEY", " \n")
	t.Setenv("MIRABASE_API_URL", "")
	if _, err := FromEnv(); err == nil || !strings.Contains(err.Error(), "MIRABASE_API_KEY is not set") {
		t.Fatalf("err = %v, want the missing-key error", err)
	}
}

func TestFromEnvBlankURLUsesDefault(t *testing.T) {
	t.Setenv("MIRABASE_API_KEY", "k")
	t.Setenv("MIRABASE_API_URL", "  ")
	c, err := FromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if c.BaseURL != DefaultBaseURL || !c.implicitDefault {
		t.Fatalf("BaseURL = %q implicit = %v, want the default", c.BaseURL, c.implicitDefault)
	}
}
