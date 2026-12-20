package mirabase

import (
	"context"
	"encoding/json"
	"testing"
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
		{"id":"ent_1:3","kind":"preference","text":"Tina owns the checklist.","entry_id":"ent_1","path":"/notes/launch.md","modified_at":"2026-12-01T10:00:00Z"},
		{"id":"mem_2","kind":"decision","text":"The launch is on March 21.","entry_id":"mem_2","custom_type":"milestone"}
	],"trace_id":"t","partial":false}`))
	c, _ := newTestClient(t, f)
	res, err := c.Search(context.Background(), "who owns the checklist", &SearchParams{Output: "memories"})
	if err != nil {
		t.Fatal(err)
	}
	if got := sentBody(t, f, "/v2/retrieval/search")["output"]; got != "memories" {
		t.Fatalf("output = %v, want memories", got)
	}
	if len(res.Data) != 0 || len(res.Memories) != 2 {
		t.Fatalf("data %d, memories %d; want 0 and 2", len(res.Data), len(res.Memories))
	}
	m := res.Memories[0]
	if m.ID != "ent_1:3" || m.Text != "Tina owns the checklist." || m.EntryID != "ent_1" || m.Path != "/notes/launch.md" {
		t.Fatalf("memory %+v", m)
	}
	if m.ModifiedAt == nil || m.ModifiedAt.Year() != 2026 {
		t.Fatalf("modified_at %v", m.ModifiedAt)
	}
	if res.Memories[1].CustomType != "milestone" {
		t.Fatalf("custom_type %q", res.Memories[1].CustomType)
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

// A weight of 0 turns a source off, so it must be sent; a nil weight is left out.
func TestContextSendsWeights(t *testing.T) {
	f := newFakeServer(t)
	f.route("POST", "/v2/retrieval/context", jsonReply(200, `{"pack_id":"pk_1","items":[],"route":{}}`))
	c, _ := newTestClient(t, f)
	_, err := c.Context(context.Background(), "plan the launch",
		&ContextParams{Weights: &ContextWeights{Memory: Float(0.8), Changes: Float(0)}})
	if err != nil {
		t.Fatal(err)
	}
	weights, ok := sentBody(t, f, "/v2/retrieval/context")["weights"].(map[string]any)
	if !ok {
		t.Fatal("no weights object sent")
	}
	if len(weights) != 2 || weights["memory"] != 0.8 || weights["changes"] != 0.0 {
		t.Fatalf("weights = %v, want memory 0.8 and changes 0 only", weights)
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
