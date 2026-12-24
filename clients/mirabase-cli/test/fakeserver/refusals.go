package fakeserver

import (
	"context"
	"io"
	"net"
	"net/http"
	"sync"
	"time"
)

// Refusals answers every request with 429 and Retry-After, and keeps the time of each. It runs in a synctest bubble,
// where minutes of waiting pass at once: connections are pipes in memory, because the clock of a bubble stands still
// while a socket is in use.
type Refusals struct {
	RetryAfter string

	mu    sync.Mutex
	times []time.Time
	conns chan net.Conn
	done  chan struct{}
}

// Start replaces http.DefaultTransport, which every api.Client copies, until stop is called.
func (r *Refusals) Start() (stop func()) {
	r.conns, r.done = make(chan net.Conn), make(chan struct{})
	before := http.DefaultTransport
	http.DefaultTransport = &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		client, server := net.Pipe()
		select {
		case r.conns <- server:
			return client, nil
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}}
	srv := &http.Server{Handler: r}
	go func() { _ = srv.Serve(r) }()
	return func() {
		http.DefaultTransport = before
		_ = srv.Close()
	}
}

func (r *Refusals) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	// A pipe holds nothing: if the server answered and closed it before the client had sent the whole body, the client
	// would see a write error instead of the answer.
	_, _ = io.Copy(io.Discard, req.Body)
	r.mu.Lock()
	r.times = append(r.times, time.Now())
	r.mu.Unlock()
	w.Header().Set("Retry-After", r.RetryAfter)
	w.WriteHeader(http.StatusTooManyRequests)
}

// Waits returns the time between each request and the next one.
func (r *Refusals) Waits() []time.Duration {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []time.Duration
	for i := 1; i < len(r.times); i++ {
		out = append(out, r.times[i].Sub(r.times[i-1]))
	}
	return out
}

// Accept, Close and Addr make it the listener of its own server.
func (r *Refusals) Accept() (net.Conn, error) {
	select {
	case c := <-r.conns:
		return c, nil
	case <-r.done:
		return nil, net.ErrClosed
	}
}

func (r *Refusals) Close() error {
	close(r.done)
	return nil
}

func (r *Refusals) Addr() net.Addr { return &net.UnixAddr{Name: "pipe", Net: "pipe"} }
