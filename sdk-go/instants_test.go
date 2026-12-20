package mirabase

import (
	"context"
	"encoding/json"
	"os"
	"regexp"
	"testing"
	"time"
)

func TestFullInstant(t *testing.T) {
	cases := map[string]string{
		"2026-11-22T10:00Z":      "2026-11-22T10:00:00Z",
		"2026-11-22t10:00z":      "2026-11-22T10:00:00Z",
		"2026-11-22T10:00-05:00": "2026-11-22T10:00:00-05:00",
		"2026-11-01T00:00+0800":  "2026-11-01T00:00:00+08:00",
		"2026-11-22T10:00:07.5Z": "2026-11-22T10:00:07.5Z",
		"next tuesday":           "next tuesday",
	}
	for in, want := range cases {
		if got := fullInstant(in); got != want {
			t.Fatalf("%q -> %q, want %q", in, got, want)
		}
	}
}

func TestDateTimesGoOutWithSeconds(t *testing.T) {
	f := newFakeServer(t)
	f.route("POST", "/v2/retrieval/search", jsonReply(200, `{"data":[],"trace_id":"t","partial":false}`))
	c, _ := newTestClient(t, f)
	whole := time.Date(2026, 11, 22, 10, 0, 0, 0, time.FixedZone("CST", 8*3600))
	filter := json.RawMessage(`{"occurred_from":"2026-11-01T00:00Z","occurred_to":"2026-11-22T10:00:30Z","metadata":{"since":"2026-11-22T10:00Z","n":12345678901234567890}}`)
	if _, err := c.Search(context.Background(), "q", &SearchParams{RetrievalParams: RetrievalParams{ReferenceTime: &whole, Filter: filter}}); err != nil {
		t.Fatal(err)
	}
	var body struct {
		ReferenceTime string `json:"reference_time"`
		Filter        struct {
			OccurredFrom string          `json:"occurred_from"`
			OccurredTo   string          `json:"occurred_to"`
			Metadata     json.RawMessage `json:"metadata"`
		} `json:"filter"`
	}
	if err := json.Unmarshal(f.to("POST", "/v2/retrieval/search")[0].Body, &body); err != nil {
		t.Fatal(err)
	}
	if body.ReferenceTime != "2026-11-22T02:00:00Z" || body.Filter.OccurredFrom != "2026-11-01T00:00:00Z" || body.Filter.OccurredTo != "2026-11-22T10:00:30Z" {
		t.Fatalf("body %+v", body)
	}
	if string(body.Filter.Metadata) != `{"n":12345678901234567890,"since":"2026-11-22T10:00Z"}` {
		t.Fatalf("metadata changed: %s", body.Filter.Metadata)
	}
}

func TestWithFullInstantsRewritesAsOfStartedAtAndEndedAt(t *testing.T) {
	in := json.RawMessage(`{"as_of":"2026-11-22T10:00Z","started_at":"2026-11-01T08:30+0800","ended_at":"2026-11-02T17:45-05:00","metadata":{"as_of":"2026-11-22T10:00Z"}}`)
	got := withFullInstants(in)
	var out struct {
		AsOf      string            `json:"as_of"`
		StartedAt string            `json:"started_at"`
		EndedAt   string            `json:"ended_at"`
		Metadata  map[string]string `json:"metadata"`
	}
	if err := json.Unmarshal(got, &out); err != nil {
		t.Fatal(err)
	}
	if out.AsOf != "2026-11-22T10:00:00Z" || out.StartedAt != "2026-11-01T08:30:00+08:00" || out.EndedAt != "2026-11-02T17:45:00-05:00" {
		t.Fatalf("normalized = %+v", out)
	}
	if out.Metadata["as_of"] != "2026-11-22T10:00Z" {
		t.Fatalf("metadata changed: %+v", out.Metadata)
	}
}

// TestInstantFieldsMatchTypeScriptSDK keeps instantFields in sync with sdk/src/developer/instants.ts,
// whose INSTANT_FIELDS set is verified directly against schema/tsp-output/developer/openapi.public.yaml.
func TestInstantFieldsMatchTypeScriptSDK(t *testing.T) {
	src, err := os.ReadFile("../sdk/src/developer/instants.ts")
	if err != nil {
		t.Skip("TypeScript SDK is not next to this module:", err)
	}
	blockRe := regexp.MustCompile(`(?s)INSTANT_FIELDS[^=]*=\s*new Set\(\[(.*?)\]\)`)
	block := blockRe.FindSubmatch(src)
	if block == nil {
		t.Fatal("could not locate INSTANT_FIELDS in ../sdk/src/developer/instants.ts")
	}
	nameRe := regexp.MustCompile(`"([a-z_]+)"`)
	tsFields := map[string]bool{}
	for _, m := range nameRe.FindAllSubmatch(block[1], -1) {
		tsFields[string(m[1])] = true
	}
	if len(tsFields) == 0 {
		t.Fatal("parsed zero INSTANT_FIELDS from ../sdk/src/developer/instants.ts")
	}
	for k := range tsFields {
		if !instantFields[k] {
			t.Errorf("instantFields is missing %q (declared in TypeScript SDK)", k)
		}
	}
	for k := range instantFields {
		if !tsFields[k] {
			t.Errorf("instantFields has extra field %q not in TypeScript SDK", k)
		}
	}
}
