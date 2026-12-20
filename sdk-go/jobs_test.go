package mirabase

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"
)

func TestJobsWaitPollsUntilSettled(t *testing.T) {
	f := newFakeServer(t)
	calls := 0
	f.route("GET", "/v2/jobs/job_1", func(w http.ResponseWriter, _ *recorded) {
		calls++
		status := "running"
		if calls == 3 {
			status = "succeeded"
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"job_1","kind":"processing","status":"` + status + `","stage":"index","created_at":"a","updated_at":"b"}`))
	})
	c, sleeps := newTestClient(t, f)
	job, err := c.Jobs.Wait(context.Background(), "job_1", nil)
	if err != nil || job.Status != "succeeded" || !job.Settled() || calls != 3 {
		t.Fatalf("job %+v err %v calls %d", job, err, calls)
	}
	if len(*sleeps) != 2 || (*sleeps)[0] != time.Second || (*sleeps)[1] != 1500*time.Millisecond {
		t.Fatalf("sleeps %v", *sleeps)
	}
}

func TestJobsWaitTimesOutWithAnError(t *testing.T) {
	f := newFakeServer(t)
	f.route("GET", "/v2/jobs/job_1", jsonReply(200, `{"id":"job_1","kind":"processing","status":"queued","stage":"parse","created_at":"a","updated_at":"b"}`))
	c, _ := newTestClient(t, f)
	_, err := c.Jobs.Wait(context.Background(), "job_1", &JobWaitParams{Timeout: time.Nanosecond})
	var apiErr *Error
	if !errors.As(err, &apiErr) || apiErr.Code != CodeWaitTimeout || apiErr.JobID != "job_1" {
		t.Fatalf("err %v", err)
	}
}

const cancelledJobJSON = `{"id":"job_1","kind":"processing","status":"cancelled","stage":"index","created_at":"a","updated_at":"b"}`

func TestJobsCancel(t *testing.T) {
	f := newFakeServer(t)
	f.route("POST", "/v2/jobs/job_1/cancel", jsonReply(200, cancelledJobJSON, "X-Request-Id", "req_cancel"))
	c, _ := newTestClient(t, f)
	job, err := c.Jobs.Cancel(context.Background(), "job_1")
	if err != nil || job.ID != "job_1" || job.Status != "cancelled" || !job.Settled() || job.Meta.RequestID != "req_cancel" {
		t.Fatalf("job %+v err %v", job, err)
	}
	requests := f.to("POST", "/v2/jobs/job_1/cancel")
	if len(requests) != 1 {
		t.Fatalf("requests %d, want 1", len(requests))
	}
	if key := requests[0].Header.Get("Idempotency-Key"); key != "" {
		t.Fatalf("sent an Idempotency-Key: %q", key)
	}
}

func TestJobsCancelRetriesAServerError(t *testing.T) {
	f := newFakeServer(t)
	f.queue("POST", "/v2/jobs/job_1/cancel", apiError(503, "unavailable", "")).
		route("POST", "/v2/jobs/job_1/cancel", jsonReply(200, cancelledJobJSON))
	c, sleeps := newTestClient(t, f)
	job, err := c.Jobs.Cancel(context.Background(), "job_1")
	if err != nil || job.Status != "cancelled" {
		t.Fatalf("job %+v err %v", job, err)
	}
	if requests := f.to("POST", "/v2/jobs/job_1/cancel"); len(requests) != 2 || len(*sleeps) != 1 {
		t.Fatalf("requests %d sleeps %v, want 2 and one retry", len(requests), *sleeps)
	}
}

func TestJobsCancelErrors(t *testing.T) {
	tests := []struct {
		name   string
		status int
		code   string
		check  func(error) bool
	}{
		{"not found", 404, "not_found", func(err error) bool {
			var apiErr *Error
			return errors.Is(err, ErrNotFound) && errors.As(err, &apiErr) && apiErr.Code == "not_found"
		}},
		{"conflict", 409, "conflict", func(err error) bool {
			var apiErr *Error
			return errors.Is(err, ErrConflict) && errors.As(err, &apiErr) && apiErr.Code == "conflict"
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := newFakeServer(t)
			f.route("POST", "/v2/jobs/job_1/cancel", apiError(tt.status, tt.code, ""))
			c, _ := newTestClient(t, f)
			_, err := c.Jobs.Cancel(context.Background(), "job_1")
			if err == nil || !tt.check(err) {
				t.Fatalf("err %v", err)
			}
		})
	}
}
