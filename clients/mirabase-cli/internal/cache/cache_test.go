package cache

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func openStore(t *testing.T, dir string) *Store {
	t.Helper()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func ingest(t *testing.T, s *Store, content string) string {
	t.Helper()
	sha, n, err := s.Ingest(strings.NewReader(content), false)
	if err != nil {
		t.Fatal(err)
	}
	if n != int64(len(content)) {
		t.Fatalf("Ingest length = %d, want %d", n, len(content))
	}
	return sha
}

func objectCount(t *testing.T, s *Store) int {
	t.Helper()
	ents, err := os.ReadDir(filepath.Join(s.dir, "objects"))
	if err != nil {
		t.Fatal(err)
	}
	return len(ents)
}

// The same bytes ingested twice are stored once, under their sha256.
func TestIngestSameBytesStoredOnce(t *testing.T) {
	s := openStore(t, t.TempDir())
	first := ingest(t, s, "hello, cache")
	second, _, err := s.Ingest(strings.NewReader("hello, cache"), true)
	if err != nil {
		t.Fatal(err)
	}
	if first != second {
		t.Fatalf("sha differs: %s vs %s", first, second)
	}
	sum := sha256.Sum256([]byte("hello, cache"))
	if want := hex.EncodeToString(sum[:]); first != want {
		t.Fatalf("sha = %s, want %s", first, want)
	}
	if got := objectCount(t, s); got != 1 {
		t.Fatalf("objects = %d, want 1", got)
	}
	b, err := os.ReadFile(s.ObjectPath(first))
	if err != nil || string(b) != "hello, cache" {
		t.Fatalf("object = %q, %v", b, err)
	}
	if !s.Has(first) || s.Has("") {
		t.Fatal("Has does not match the stored object")
	}
	tmp, _ := os.ReadDir(filepath.Join(s.dir, "tmp"))
	if len(tmp) != 0 {
		t.Fatalf("tmp holds %d leftover files", len(tmp))
	}
}

// An ETag still maps to its object after the cache is opened again.
func TestETagMappingSurvivesReopen(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir)
	sha := ingest(t, s, "versioned content")
	s.MapETag(`"etag-1"`, sha)

	reopened := openStore(t, dir)
	if got := reopened.ByETag(`"etag-1"`); got != sha {
		t.Fatalf("ByETag after reopen = %q, want %q", got, sha)
	}
	if got := reopened.ByETag(`"unknown"`); got != "" {
		t.Fatalf("ByETag of an unknown ETag = %q, want empty", got)
	}
	// The mapping is only useful while the content is local.
	if err := os.Remove(reopened.ObjectPath(sha)); err != nil {
		t.Fatal(err)
	}
	if got := reopened.ByETag(`"etag-1"`); got != "" {
		t.Fatalf("ByETag without the object = %q, want empty", got)
	}
}

// A partial download opened again after Fill reports the chunks already filled, and reads them back.
func TestPartialReopenReportsFilledChunks(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir)
	size := int64(2*ChunkSize + 10)
	p, err := s.OpenPartial(`"big"`, size)
	if err != nil {
		t.Fatal(err)
	}
	first := bytes.Repeat([]byte{'a'}, ChunkSize)
	last := bytes.Repeat([]byte{'z'}, 10)
	if err := p.Fill(0, first); err != nil {
		t.Fatal(err)
	}
	if err := p.Fill(2, last); err != nil {
		t.Fatal(err)
	}
	if err := p.Close(); err != nil {
		t.Fatal(err)
	}

	p, err = openStore(t, dir).OpenPartial(`"big"`, size)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	if !p.Has(0) || p.Has(1) || !p.Has(2) {
		t.Fatalf("filled chunks after reopen = %v %v %v, want true false true", p.Has(0), p.Has(1), p.Has(2))
	}
	got := make([]byte, 10)
	if _, err := p.ReadAt(got, 2*ChunkSize); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, last) {
		t.Fatalf("last chunk = %q, want %q", got, last)
	}
	if _, err := p.ReadAt(got, 0); err != nil || !bytes.Equal(got, first[:10]) {
		t.Fatalf("first chunk = %q, %v", got, err)
	}
}

// Evict removes the oldest objects first, never a pinned one, and stops once the cache is under the limit.
func TestEvictOldestFirstSkipsPinned(t *testing.T) {
	s := openStore(t, t.TempDir())
	// Four objects of 10 bytes, oldest first.
	names := []string{"aaaaaaaaaa", "bbbbbbbbbb", "cccccccccc", "dddddddddd"}
	shas := make([]string, len(names))
	base := time.Now().Add(-time.Hour)
	for i, n := range names {
		shas[i] = ingest(t, s, n)
		at := base.Add(time.Duration(i) * time.Minute)
		if err := os.Chtimes(s.ObjectPath(shas[i]), at, at); err != nil {
			t.Fatal(err)
		}
	}
	oldest, b, c, newest := shas[0], shas[1], shas[2], shas[3]
	s.Pin(oldest)

	// Under the limit: nothing goes.
	if err := s.Evict(40); err != nil {
		t.Fatal(err)
	}
	if got := objectCount(t, s); got != 4 {
		t.Fatalf("objects after Evict(40) = %d, want 4", got)
	}

	// 40 bytes down to 20: the pinned oldest stays, the next two oldest go, the newest stays.
	if err := s.Evict(20); err != nil {
		t.Fatal(err)
	}
	for sha, want := range map[string]bool{oldest: true, b: false, c: false, newest: true} {
		if s.Has(sha) != want {
			t.Fatalf("Has(%s) = %v after Evict(20), want %v", sha[:8], !want, want)
		}
	}

	// A pinned object is never evicted, even below the limit; once unpinned it is the oldest and goes first.
	if err := s.Evict(0); err != nil {
		t.Fatal(err)
	}
	if !s.Has(oldest) || s.Has(newest) {
		t.Fatalf("after Evict(0): pinned present = %v, newest present = %v", s.Has(oldest), s.Has(newest))
	}
	s.Unpin(oldest)
	if err := s.Evict(0); err != nil {
		t.Fatal(err)
	}
	if got := objectCount(t, s); got != 0 {
		t.Fatalf("objects after unpinning and Evict(0) = %d, want 0", got)
	}
}
