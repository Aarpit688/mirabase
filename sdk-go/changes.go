package mirabase

import (
	"context"
	"errors"
	"iter"
	"strconv"
	"time"
)

const (
	changesLongPoll = 30 * time.Second
	// The service holds a long poll for the whole wait, so the request's own timeout must run longer.
	changesLongPollMargin = 15 * time.Second
	changesMaxReconnect   = 6
)

// ChangesService reads a Space's change feed: every create, update, move, delete and restore, in commit order, kept
// for 90 days. Reach it as Client.Changes.
type ChangesService struct{ c *Client }

// ChangesListParams pick where to read the feed from and which changes to keep. The filters are applied after the
// service reads a page, so a page can be short, or empty while HasMore is true.
type ChangesListParams struct {
	// Space defaults to the pinned Space, then the default Space.
	Space string
	// Cursor is where to continue: a ChangeFeed.Cursor, or a changes cursor from a tree listing. Empty starts from
	// now.
	Cursor string
	// WaitSeconds holds the request up to this many seconds (at most 30) when no changes are ready.
	WaitSeconds int
	// Limit is how many changes the service reads at most, 1 to 100; 0 leaves it to the service (100).
	Limit int
	// ActorID keeps only changes made by this principal: its id, or "me" for the caller.
	ActorID string
	// ExcludeActor leaves out changes made by this principal: its id, or "me". ExcludeActor "me" is how an agent
	// skips its own writes. The same principal as ActorID is refused with 422.
	ExcludeActor string
	// SessionID keeps only changes written with this session id. Only creates and updates carry one, so deletes and
	// moves are not listed: filter those by actor.
	SessionID string
	// ConnectionID keeps only changes written through this connection, as Change.WrittenBy shows it: a grant for
	// every reader, a key only for an account admin.
	ConnectionID string
}

// Change is one change to a file or other Entry. Events can repeat, so apply them by EntryID.
type Change struct {
	// Seq is the change's position in the Space's feed, in commit order with no gaps.
	Seq int64 `json:"seq"`
	// Op is create, update, move, delete or restore, or a processing or memory event where the deployment enables
	// them.
	Op      string `json:"op"`
	EntryID string `json:"entry_id"`
	// Path is where the Entry was at the time; empty when it has none or after a purge.
	Path             string  `json:"path,omitempty"`
	VersionID        string  `json:"version_id,omitempty"`
	ActorPrincipalID string  `json:"actor_principal_id,omitempty"`
	ActorDisplayName *string `json:"actor_display_name,omitempty"`
	// WrittenBy is the key or connection the change came through; nil when none was recorded.
	WrittenBy *ChangeWrittenBy `json:"written_by,omitempty"`
	CreatedAt time.Time        `json:"created_at"`

	// EventID, State, Degraded, MemoryCount and ErrorCode are set on processing events, and EventID, MemoryID,
	// MemoryRef and MemoryKind on memory events.
	EventID     string `json:"event_id,omitempty"`
	State       string `json:"state,omitempty"`
	Degraded    bool   `json:"degraded,omitempty"`
	MemoryCount int    `json:"memory_count,omitempty"`
	ErrorCode   string `json:"error_code,omitempty"`
	MemoryID    string `json:"memory_id,omitempty"`
	MemoryRef   string `json:"memory_ref,omitempty"`
	MemoryKind  string `json:"memory_kind,omitempty"`
}

// ChangeWrittenBy names the key or connection a change came through.
type ChangeWrittenBy struct {
	// WriterName is the key's name when the change was written; nil for a connection without a key.
	WriterName   *string `json:"writer_name"`
	ConnectionID string  `json:"connection_id,omitempty"`
	// KeyID is shown to account admins only.
	KeyID string `json:"key_id,omitempty"`
}

// ChangeFeed is one page of the change feed.
type ChangeFeed struct {
	Data []Change `json:"data"`
	// Cursor is where to continue from. Unlike other lists, the feed always returns one.
	Cursor string `json:"cursor"`
	// HasMore is true when more changes are ready: call again with Cursor right away.
	HasMore bool `json:"has_more"`

	Meta ResponseMeta `json:"-"`
}

// List reads one page of the feed (GET /v2/spaces/{space_id}/changes). params may be nil, which starts from now. An
// expired cursor is 410 cursor_expired: resync from Tree.List.
func (s *ChangesService) List(ctx context.Context, params *ChangesListParams, opts ...RequestOption) (*ChangeFeed, error) {
	p := ChangesListParams{}
	if params != nil {
		p = *params
	}
	spaceID, err := s.c.spaceID(ctx, p.Space)
	if err != nil {
		return nil, err
	}
	return s.list(ctx, spaceID, p, opts)
}

func (s *ChangesService) list(ctx context.Context, spaceID string, p ChangesListParams, opts []RequestOption) (*ChangeFeed, error) {
	query := urlValues(map[string]string{
		"cursor": p.Cursor, "limit": itoa(p.Limit), "actor_id": p.ActorID, "exclude_actor": p.ExcludeActor,
		"session_id": p.SessionID, "connection_id": p.ConnectionID,
	})
	if p.WaitSeconds > 0 {
		query.Set("wait", strconv.Itoa(p.WaitSeconds))
	}
	out := &ChangeFeed{}
	meta, err := s.c.t.call(ctx, &request{op: opChangesList, pathParams: map[string]string{"space_id": spaceID}, query: query}, nil, out, opts)
	if err != nil {
		return nil, err
	}
	out.Meta = meta
	return out, nil
}

// ChangeStream follows the change feed. Make one with ChangesService.Watch.
type ChangeStream struct {
	s      *ChangesService
	params ChangesListParams
	opts   []RequestOption
	cursor string
}

// Watch follows the feed from params.Cursor with long polls, 30 seconds unless WaitSeconds says otherwise, keeping
// the same filters on every page. With no Cursor it starts from now: its first request does not wait, and pins the
// cursor every later request resumes from. Nothing is sent until you iterate All.
//
//	stream := mb.Changes.Watch(&mirabase.ChangesListParams{ExcludeActor: "me"})
//	for change, err := range stream.All(ctx) {
//		if err != nil {
//			return err // a 410 cursor_expired means resync from Tree.List
//		}
//		apply(change)
//	}
func (s *ChangesService) Watch(params *ChangesListParams, opts ...RequestOption) *ChangeStream {
	p := ChangesListParams{}
	if params != nil {
		p = *params
	}
	return &ChangeStream{s: s, params: p, opts: opts, cursor: p.Cursor}
}

// Cursor is the last position fully delivered, to resume from in another process. It moves when a page ends, so a
// resume may repeat changes of the unfinished page: apply them by EntryID, or skip a Seq already seen.
func (w *ChangeStream) Cursor() string { return w.cursor }

// All yields every change, in commit order, until ctx is done or the loop breaks. A dropped connection, a 5xx or a
// 429 only delays it: it reconnects from Cursor, after the service's Retry-After or a growing backoff. Anything a
// retry cannot fix, such as 410 cursor_expired or lost access (401, 403), is yielded once and ends it. A change
// whose Seq was already yielded is skipped.
func (w *ChangeStream) All(ctx context.Context) iter.Seq2[Change, error] {
	return func(yield func(Change, error) bool) {
		spaceID, err := w.s.c.spaceID(ctx, w.params.Space)
		if err != nil {
			yield(Change{}, err)
			return
		}
		wait := changesLongPoll
		if w.params.WaitSeconds > 0 {
			wait = time.Duration(w.params.WaitSeconds) * time.Second
		}
		p := w.params
		// Retries are this loop's job, so it can resume from the cursor; the request's own timeout covers the wait.
		opts := append(append([]RequestOption{}, w.opts...), WithRequestMaxRetries(0), WithRequestTimeout(wait+changesLongPollMargin))
		lastSeq := int64(-1)
		failures := 0
		for ctx.Err() == nil {
			p.Cursor, p.WaitSeconds = w.cursor, int(wait/time.Second)
			if p.Cursor == "" {
				// "From now" is resolved by the service on each request, so a long poll whose answer was lost would
				// be resumed from a later head, and the changes in between skipped. A read that does not wait pins
				// the starting cursor first; every request after it carries one.
				p.WaitSeconds = 0
			}
			page, err := w.s.list(ctx, spaceID, p, opts)
			if err != nil {
				if ctx.Err() != nil {
					return
				}
				var apiErr *Error
				if !errors.As(err, &apiErr) || !reconnectable(apiErr) {
					yield(Change{}, err)
					return
				}
				delay := w.s.c.t.backoff(min(failures, changesMaxReconnect))
				if apiErr.hasRetryAfter {
					delay = apiErr.RetryAfter
				}
				failures++
				if w.s.c.t.sleep(ctx, delay) != nil {
					return
				}
				continue
			}
			failures = 0
			for _, change := range page.Data {
				if change.Seq <= lastSeq {
					continue
				}
				lastSeq = change.Seq
				if !yield(change, nil) {
					return
				}
			}
			w.cursor = page.Cursor
		}
	}
}

// reconnectable is a dropped connection, a 429 or a 5xx that the service did not call final.
func reconnectable(e *Error) bool {
	if e.Retryable != nil && !*e.Retryable {
		return false
	}
	return (e.Status == 0 && e.lostConnection()) || e.Status == 429 || e.Status >= 500
}
