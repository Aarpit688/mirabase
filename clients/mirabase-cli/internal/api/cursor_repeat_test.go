package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

// A server that hands back a next_cursor it already gave must not keep a listing loop going forever.
func TestListingsStopOnARepeatedCursor(t *testing.T) {
	cycles := map[string]map[string]string{
		// Each page's next_cursor, by the cursor the request sent ("" is the first page).
		"immediate": {"": "a", "a": "a"},
		"cycle":     {"": "a", "a": "b", "b": "a"},
	}
	lists := map[string]func(*Client) error{
		"ListTree": func(c *Client) error { _, _, err := c.ListTree(context.Background(), "s", "main"); return err },
		"ListDir":  func(c *Client) error { _, err := c.ListDir(context.Background(), "s", "", true); return err },
		"listAll":  func(c *Client) error { _, err := c.ListBranches(context.Background(), "s"); return err },
	}
	for cname, next := range cycles {
		for lname, list := range lists {
			t.Run(lname+"/"+cname, func(t *testing.T) {
				var calls atomic.Int32
				srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if calls.Add(1) > 20 {
						w.WriteHeader(http.StatusTeapot)
						return
					}
					w.Header().Set("Content-Type", "application/json")
					w.Write([]byte(`{"data":[],"changes_cursor":"c","next_cursor":"` + next[r.URL.Query().Get("cursor")] + `"}`))
				}))
				defer srv.Close()
				done := make(chan error, 1)
				go func() { done <- list(New(srv.URL, "k")) }()
				var err error
				select {
				case err = <-done:
				case <-time.After(5 * time.Second):
					t.Fatal("the listing did not stop")
				}
				if CodeOf(err) != CodeCursorRepeated {
					t.Fatalf("err = %v, want code %s", err, CodeCursorRepeated)
				}
				if want := int32(len(next)); calls.Load() != want {
					t.Fatalf("%d requests, want %d", calls.Load(), want)
				}
			})
		}
	}
}
