package workspace

import (
	"context"
	"os"
	"testing"
	"testing/synctest"
	"time"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/api"
	"github.com/mirabase/mirabase/clients/mirabase-cli/test/fakeserver"
)

func TestQueueWaitCapsRetryAfter(t *testing.T) {
	for retryAfter, want := range map[time.Duration]time.Duration{
		0:                time.Second,
		60 * time.Second: 60 * time.Second,
		61 * time.Second: 60 * time.Second,
	} {
		if got := queueWait(time.Second, &api.Error{RetryAfter: retryAfter}); got != want {
			t.Errorf("Retry-After %v: wait %v, want %v", retryAfter, got, want)
		}
	}
}

// Refused again and again with Retry-After: 5, each loop waits that long or its own backoff if that is longer, and a
// random part of up to half of it on top.
func TestLoopsWaitOutRetryAfterPlusARandomPart(t *testing.T) {
	for name, loop := range map[string]struct {
		// requests is how often one turn of the loop asks: a read tries three times on its own.
		requests int
		start    func(*testing.T, *Workspace)
	}{
		"change feed": {3, func(_ *testing.T, w *Workspace) {
			w.wg.Add(1)
			go w.feedLoop()
		}},
		"upload queue": {1, func(t *testing.T, w *Workspace) {
			f, err := w.Create(context.Background(), "/a.txt", 0o644, os.O_CREATE|os.O_WRONLY)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := f.WriteAt(context.Background(), []byte("a"), 0); err != nil {
				t.Fatal(err)
			}
			if err := f.Close(); err != nil {
				t.Fatal(err)
			}
			// The new file has announced itself, which would end the first wait early.
			<-w.kick
			w.StartHeadless()
		}},
	} {
		t.Run(name, func(t *testing.T) {
			state := t.TempDir()
			synctest.Test(t, func(t *testing.T) {
				fake := &fakeserver.Refusals{RetryAfter: "5"}
				defer fake.Start()()
				w, err := Open(Config{
					API: api.New("http://127.0.0.1", "k"), StateDir: state, LocalIgnored: true,
					Meta: &Meta{ID: "id", Instance: NewInstance(), Dir: "/x", Space: "s", Branch: "b", Mode: "mount"},
				})
				if err != nil {
					t.Fatal(err)
				}
				defer w.Close()
				loop.start(t, w)
				time.Sleep(5 * time.Minute)
				var waits []time.Duration
				for i, wait := range fake.Waits() {
					if (i+1)%loop.requests == 0 {
						waits = append(waits, wait)
					}
				}
				if len(waits) < 6 {
					t.Fatalf("waits %v, want 6 at least", waits)
				}
				exact := 0
				for i, wait := range waits {
					least := max(5*time.Second, min(time.Second<<i, 30*time.Second))
					if wait < least || wait > least+least/2 {
						t.Errorf("wait %d is %v, want %v to %v", i+1, wait, least, least+least/2)
					}
					if wait == least {
						exact++
					}
				}
				if exact == len(waits) {
					t.Error("no wait has a random part")
				}
			})
		})
	}
}
