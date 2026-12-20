package mirabase

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"
	"time"
)

// sentBody decodes the body of the one request the fake server got on path.
func sentBody(t *testing.T, f *fakeServer, path string) map[string]any {
	t.Helper()
	reqs := f.to("POST", path)
	if len(reqs) != 1 {
		t.Fatalf("POST %s sent %d times, want 1", path, len(reqs))
	}
	var body map[string]any
	if err := json.Unmarshal(reqs[0].Body, &body); err != nil {
		t.Fatalf("body %s: %v", reqs[0].Body, err)
	}
	return body
}

func TestSearchOutputMemories(t *testing.T) {
	f := newFakeServer(t)
	f.route("POST", "/v2/retrieval/search", jsonReply(200, `{"data":[],"memories":[
		{"id":"ent_1:3","kind":"preference","text":"Tina owns the checklist.","entry_id":"ent_1",
		 "path":"/notes/launch.md","url":"https://example.com/launch",
		 "occurred_at":"2026-11-30T09:00:00Z","modified_at":"2026-12-01T10:00:00Z",
		 "valid_from":"2026-11-01T00:00:00Z","valid_to":"2026-12-15T00:00:00Z",
		 "replaced_by":{"id":"ent_9:1","text":"Sam owns the checklist."},
		 "custom_type":"owner","attributes":{"team":"launch","priority":2}}
	],"trace_id":"t","partial":false}`))
	c, _ := newTestClient(t, f)
	res, err := c.Search(context.Background(), "who owns the checklist", &SearchParams{Output: "memories"})
	if err != nil {
		t.Fatal(err)
	}
	if got := sentBody(t, f, "/v2/retrieval/search")["output"]; got != "memories" {
		t.Fatalf("output = %v, want memories", got)
	}
	if len(res.Data) != 0 || len(res.Memories) != 1 {
		t.Fatalf("data %d, memories %d; want 0 and 1", len(res.Data), len(res.Memories))
	}
	m := res.Memories[0]
	for name, got := range map[string][2]string{
		"id":          {m.ID, "ent_1:3"},
		"kind":        {m.Kind, "preference"},
		"text":        {m.Text, "Tina owns the checklist."},
		"entry_id":    {m.EntryID, "ent_1"},
		"path":        {m.Path, "/notes/launch.md"},
		"url":         {m.URL, "https://example.com/launch"},
		"custom_type": {m.CustomType, "owner"},
	} {
		if got[0] != got[1] {
			t.Errorf("%s = %q, want %q", name, got[0], got[1])
		}
	}
	for name, got := range map[string]struct {
		at   *time.Time
		want string
	}{
		"occurred_at": {m.OccurredAt, "2026-11-30T09:00:00Z"},
		"modified_at": {m.ModifiedAt, "2026-12-01T10:00:00Z"},
		"valid_from":  {m.ValidFrom, "2026-11-01T00:00:00Z"},
		"valid_to":    {m.ValidTo, "2026-12-15T00:00:00Z"},
	} {
		want, _ := time.Parse(time.RFC3339, got.want)
		if got.at == nil || !got.at.Equal(want) {
			t.Errorf("%s = %v, want %s", name, got.at, got.want)
		}
	}
	var replacedBy struct{ ID, Text string }
	if err := json.Unmarshal(m.ReplacedBy, &replacedBy); err != nil || replacedBy.ID != "ent_9:1" || replacedBy.Text != "Sam owns the checklist." {
		t.Errorf("replaced_by = %s (%v)", m.ReplacedBy, err)
	}
	var attributes map[string]any
	if err := json.Unmarshal(m.Attributes, &attributes); err != nil ||
		!reflect.DeepEqual(attributes, map[string]any{"team": "launch", "priority": 2.0}) {
		t.Errorf("attributes = %s (%v)", m.Attributes, err)
	}
}

// Without Output, nothing new is sent: the request stays as it was.
func TestSearchLeavesOutputOutByDefault(t *testing.T) {
	f := newFakeServer(t)
	f.route("POST", "/v2/retrieval/search", jsonReply(200, `{"data":[],"trace_id":"t","partial":false}`))
	c, _ := newTestClient(t, f)
	if _, err := c.Search(context.Background(), "pricing", nil); err != nil {
		t.Fatal(err)
	}
	if v, ok := sentBody(t, f, "/v2/retrieval/search")["output"]; ok {
		t.Fatalf("output %v was sent although it was not set", v)
	}
}

// Every weight goes under its own key, and a weight of 0, which turns a source off, is still sent.
func TestContextSendsWeights(t *testing.T) {
	f := newFakeServer(t)
	f.route("POST", "/v2/retrieval/context", jsonReply(200, `{"pack_id":"pk_1","items":[],"route":{}}`))
	c, _ := newTestClient(t, f)
	_, err := c.Context(context.Background(), "plan the launch", &ContextParams{Weights: &ContextWeights{
		Memory: Float(0.8), AgentProfile: Float(0.1), Skills: Float(0.2), Files: Float(0.3), Changes: Float(0), Knowledge: Float(1),
	}})
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"memory": 0.8, "agent_profile": 0.1, "skills": 0.2, "files": 0.3, "changes": 0.0, "knowledge": 1.0}
	if got := sentBody(t, f, "/v2/retrieval/context")["weights"]; !reflect.DeepEqual(got, want) {
		t.Fatalf("weights = %v, want %v", got, want)
	}
}

// A weight left nil is not sent, so the service keeps its default for that source.
func TestContextLeavesNilWeightsOut(t *testing.T) {
	f := newFakeServer(t)
	f.route("POST", "/v2/retrieval/context", jsonReply(200, `{"pack_id":"pk_1","items":[],"route":{}}`))
	c, _ := newTestClient(t, f)
	_, err := c.Context(context.Background(), "plan the launch", &ContextParams{Weights: &ContextWeights{Files: Float(0)}})
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"files": 0.0}
	if got := sentBody(t, f, "/v2/retrieval/context")["weights"]; !reflect.DeepEqual(got, want) {
		t.Fatalf("weights = %v, want %v", got, want)
	}
}

func TestContextLeavesWeightsOutByDefault(t *testing.T) {
	f := newFakeServer(t)
	f.route("POST", "/v2/retrieval/context", jsonReply(200, `{"pack_id":"pk_1","items":[],"route":{}}`))
	c, _ := newTestClient(t, f)
	if _, err := c.Context(context.Background(), "plan the launch", nil); err != nil {
		t.Fatal(err)
	}
	if v, ok := sentBody(t, f, "/v2/retrieval/context")["weights"]; ok {
		t.Fatalf("weights %v was sent although it was not set", v)
	}
}

func TestAnswerSendsWeights(t *testing.T) {
	f := newFakeServer(t)
	f.route("POST", "/v2/retrieval/answer", jsonReply(200, `{"status":"answered","answer":"March 21 [c1].","citations":[]}`))
	c, _ := newTestClient(t, f)
	_, err := c.Answer(context.Background(), "When is the launch?",
		&AnswerParams{Weights: &ContextWeights{Skills: Float(0.5), Changes: Float(0.5)}})
	if err != nil {
		t.Fatal(err)
	}
	weights, ok := sentBody(t, f, "/v2/retrieval/answer")["weights"].(map[string]any)
	if !ok || len(weights) != 2 || weights["skills"] != 0.5 || weights["changes"] != 0.5 {
		t.Fatalf("weights = %v, want skills and changes at 0.5", weights)
	}
}

// Without Weights, an answer sends no weights key at all: the service then leaves out the changes and skills
// sources, which a "weights": null would not say.
func TestAnswerLeavesWeightsOutByDefault(t *testing.T) {
	f := newFakeServer(t)
	f.route("POST", "/v2/retrieval/answer", jsonReply(200, `{"status":"answered","answer":"March 21 [c1].","citations":[]}`))
	c, _ := newTestClient(t, f)
	if _, err := c.Answer(context.Background(), "When is the launch?", nil); err != nil {
		t.Fatal(err)
	}
	if v, ok := sentBody(t, f, "/v2/retrieval/answer")["weights"]; ok {
		t.Fatalf("weights %v was sent although it was not set", v)
	}
}
