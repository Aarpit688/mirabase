package gitws

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/api"
	"github.com/mirabase/mirabase/clients/mirabase-cli/test/fakeserver"
)

func TestPutObjectWaitsOutRetryAfterPlusARandomPart(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		fake := &fakeserver.Refusals{RetryAfter: "5"}
		defer fake.Start()()
		c := &Client{API: api.New("http://127.0.0.1", "k"), Space: "s", Branch: "b"}
		if err := c.putObject(context.Background(), "sha", []byte("x")); api.StatusOf(err) != 429 {
			t.Fatalf("%v, want the refusal", err)
		}
		waits := fake.Waits()
		if len(waits) != 3 {
			t.Fatalf("waits %v, want 3", waits)
		}
		exact := 0
		for _, wait := range waits {
			if wait < 5*time.Second || wait > 7500*time.Millisecond {
				t.Errorf("waited %v, want 5s to 7.5s", wait)
			}
			if wait == 5*time.Second {
				exact++
			}
		}
		if exact == len(waits) {
			t.Error("no wait has a random part")
		}
	})
}

func TestPutObjectStopsWaiting(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		fake := &fakeserver.Refusals{RetryAfter: "5"}
		defer fake.Start()()
		c := &Client{API: api.New("http://127.0.0.1", "k"), Space: "s", Branch: "b"}
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		start := time.Now()
		err := c.putObject(ctx, "sha", []byte("x"))
		if took := time.Since(start); !errors.Is(err, context.DeadlineExceeded) || took != time.Second {
			t.Errorf("%v after %v, want the end of the context after 1s", err, took)
		}
		fake.RetryAfter = "61"
		start = time.Now()
		err = c.putObject(context.Background(), "sha", []byte("x"))
		if took := time.Since(start); api.StatusOf(err) != 429 || took != 0 {
			t.Errorf("%v after %v, want the refusal at once: the server asked for more than a minute", err, took)
		}
	})
}
