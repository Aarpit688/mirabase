package mirabase

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func feedJSON(cursor string, hasMore bool, seqs ...string) string {
	changes := make([]string, len(seqs))
	for i, seq := range seqs {
		changes[i] = `{"seq":` + seq + `,"op":"update","entry_id":"ent_` + seq + `","path":"/n` + seq + `.md","created_at":"2026-12-22T10:00:00Z"}`
	}
	more := "false"
	if hasMore {
		more = "true"
	}
	return `{"data":[` + strings.Join(changes, ",") + `],"cursor":"` + cursor + `","has_more":` + more + `}`
}

func TestChangesListSendsCursorAndFilters(t *testing.T) {
	f := newFakeServer(t)
	f.route("GET", "/v2/spaces/spc_1/changes", jsonReply(200, `{"data":[{"seq":7,"op":"create","entry_id":"ent_1","path":"/plan.md","version_id":"ver_1","actor_principal_id":"prn_1","actor_display_name":"Planner","written_by":{"writer_name":"ci key","connection_id":"con_1"},"created_at":"2026-12-22T10:00:00Z"}],"cursor":"cur_8","has_more":true}`))
	c, _ := newTestClient(t, f, WithSpace("spc_1"))
	feed, err := c.Changes.List(context.Background(), &ChangesListParams{
		Cursor: "cur_7", WaitSeconds: 5, Limit: 10, ActorID: "prn_1", ExcludeActor: "me", SessionID: "chat-1", ConnectionID: "con_1",
	})
	if err != nil {
		t.Fatal(err)
	}
	if feed.Cursor != "cur_8" || !feed.HasMore || len(feed.Data) != 1 {
		t.Fatalf("%+v", feed)
	}
	ch := feed.Data[0]
	if ch.Seq != 7 || ch.Op != "create" || ch.Path != "/plan.md" || ch.ActorDisplayName == nil || *ch.ActorDisplayName != "Planner" ||
		ch.WrittenBy == nil || ch.WrittenBy.ConnectionID != "con_1" || !ch.CreatedAt.Equal(time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)) {
		t.Fatalf("%+v", ch)
	}
	q := f.requests[0].Query
	want := map[string]string{"cursor": "cur_7", "wait": "5", "limit": "10", "actor_id": "prn_1", "exclude_actor": "me", "session_id": "chat-1", "connection_id": "con_1"}
	for k, v := range want {
		if strings.Join(q[k], ",") != v {
			t.Fatalf("%s = %v in %v", k, q[k], q)
		}
	}
	if len(q) != len(want) {
		t.Fatalf("query %v", q)
	}
	if _, err := c.Changes.List(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	if q := f.requests[1].Query; len(q) != 0 {
		t.Fatalf("nil params sent %v", q)
	}
}

func TestChangesWatchFollowsReconnectsAndSkipsRepeats(t *testing.T) {
	f := newFakeServer(t)
	path := "/v2/spaces/spc_1/changes"
	f.queue("GET", path, apiError(503, "unavailable", ""))
	f.queue("GET", path, jsonReply(200, feedJSON("cur_2", true, "1", "2")))
	f.queue("GET", path, apiError(503, "unavailable", ""))
	f.queue("GET", path, apiError(503, "unavailable", ""))
	f.queue("GET", path, apiError(503, "unavailable", ""))
	f.queue("GET", path, apiError(429, CodeRateLimited, "", "Retry-After", "2"))
	f.queue("GET", path, jsonReply(200, feedJSON("cur_3", false, "2", "3")))
	f.queue("GET", path, apiError(410, "cursor_expired", ""))
	// The client's own retries must not run under the loop: they would restart the backoff and lose the count.
	c, sleeps := newTestClient(t, f, WithSpace("spc_1"), WithMaxRetries(1))
	stream := c.Changes.Watch(&ChangesListParams{ExcludeActor: "me"})
	var seqs []int64
	var last error
	for change, err := range stream.All(context.Background()) {
		if err != nil {
			last = err
			break
		}
		seqs = append(seqs, change.Seq)
	}
	if len(seqs) != 3 || seqs[0] != 1 || seqs[1] != 2 || seqs[2] != 3 {
		t.Fatalf("seqs %v", seqs)
	}
	var apiErr *Error
	if !errors.As(last, &apiErr) || apiErr.Status != 410 || apiErr.Code != "cursor_expired" {
		t.Fatalf("last %v", last)
	}
	if stream.Cursor() != "cur_3" {
		t.Fatalf("cursor %q", stream.Cursor())
	}
	if len(f.requests) != 8 {
		t.Fatalf("%d requests", len(f.requests))
	}
	for i, cursor := range []string{"", "", "cur_2", "cur_2", "cur_2", "cur_2", "cur_2", "cur_3"} {
		q := f.requests[i].Query
		if strings.Join(q["cursor"], ",") != cursor || strings.Join(q["wait"], ",") != "30" || strings.Join(q["exclude_actor"], ",") != "me" {
			t.Fatalf("request %d query %v", i, q)
		}
	}
	// A backoff that grows with each failure in a row and starts again after a page, then the 429's Retry-After.
	want := []time.Duration{500 * time.Millisecond, 500 * time.Millisecond, time.Second, 2 * time.Second, 2 * time.Second}
	if len(*sleeps) != len(want) {
		t.Fatalf("sleeps %v", *sleeps)
	}
	for i := range want {
		if (*sleeps)[i] != want[i] {
			t.Fatalf("sleeps %v", *sleeps)
		}
	}
}

func TestChangesWatchStopsWhenTheLoopBreaksOrCtxEnds(t *testing.T) {
	f := newFakeServer(t)
	f.route("GET", "/v2/spaces/spc_1/changes", jsonReply(200, feedJSON("cur_2", true, "1", "2")))
	c, _ := newTestClient(t, f, WithSpace("spc_1"))
	stream := c.Changes.Watch(&ChangesListParams{Cursor: "cur_0", WaitSeconds: 5})
	for range stream.All(context.Background()) {
		break
	}
	// The page was not finished, so the cursor stays where a resume repeats it.
	if len(f.requests) != 1 || stream.Cursor() != "cur_0" || strings.Join(f.requests[0].Query["wait"], ",") != "5" {
		t.Fatalf("%d requests, cursor %q, query %v", len(f.requests), stream.Cursor(), f.requests[0].Query)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	n := 0
	for _, err := range stream.All(ctx) {
		if err != nil {
			t.Fatal(err)
		}
		if n++; n == 2 {
			cancel()
		}
	}
	if n != 2 || len(f.requests) != 2 || stream.Cursor() != "cur_2" {
		t.Fatalf("%d changes, %d requests, cursor %q", n, len(f.requests), stream.Cursor())
	}
}
