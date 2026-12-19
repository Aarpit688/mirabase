package api

import (
	"errors"
	"io"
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
