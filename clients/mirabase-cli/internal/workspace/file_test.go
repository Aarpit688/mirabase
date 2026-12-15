package workspace

import (
	"context"
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/journal"
)

func TestSyncRetriesFailedJournalWrite(t *testing.T) {
	t.Run("append", func(t *testing.T) { testSyncRetry(t, false) })
	t.Run("replace queued put", func(t *testing.T) { testSyncRetry(t, true) })
}

func testSyncRetry(t *testing.T, priorWrite bool) {
	ctx := context.Background()
	cfg := Config{Meta: &Meta{Space: "s", Branch: "b", Mode: "mount"}, StateDir: t.TempDir()}
	w, err := Open(cfg)
	if err != nil {
		t.Fatal(err)
	}
	f, err := w.Create(ctx, "/notes.md", 0o644, os.O_WRONLY|os.O_CREATE)
	if err != nil {
		t.Fatal(err)
	}
	if priorWrite {
		if _, err := f.WriteAt(ctx, []byte("first"), 0); err != nil {
			t.Fatal(err)
		}
		if err := f.Sync(); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := f.WriteAt(ctx, []byte("draft"), 0); err != nil {
		t.Fatal(err)
	}
	// Fail the cancellation or append after the cache has accepted the bytes.
	if err := w.j.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Sync(); err == nil {
		t.Fatal("fsync succeeded with a closed journal")
	}
	w.j, _, err = journal.Open(w.journalDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Sync(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}

	recovered, err := Open(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer recovered.Close()
	if len(recovered.queue) != 1 {
		t.Fatalf("recovered %d writes, want one", len(recovered.queue))
	}
	op := recovered.queue[0]
	if op.Kind != journal.OpPut || op.Path != "/notes.md" || op.Size != 5 {
		t.Fatalf("recovered unexpected write: %+v", op.Op)
	}
	b, err := os.ReadFile(recovered.store.ObjectPath(op.SHA256))
	if err != nil || string(b) != "draft" {
		t.Fatalf("recovered content %q, %v", b, err)
	}
}

// An editor saves by writing a temporary file and renaming it over the target. If the journal has room for a small
// cancel record but not for a write record, the rename fails and the temporary file's write must stay in the journal.
func TestRenameKeepsQueuedPutWhenJournalIsFull(t *testing.T) {
	ctx := context.Background()
	cfg := Config{Meta: &Meta{Space: "s", Branch: "b", Mode: "mount"}, StateDir: t.TempDir()}
	w, err := Open(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	f, err := w.Create(ctx, "/a.tmp", 0o644, os.O_WRONLY|os.O_CREATE)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteAt(ctx, []byte("saved"), 0); err != nil {
		t.Fatal(err)
	}
	if err := f.Sync(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	pending := func(wantPath string) {
		t.Helper()
		ops, err := journal.ReadPending(w.journalDir())
		if err != nil {
			t.Fatal(err)
		}
		if len(ops) != 1 || ops[0].Kind != journal.OpPut || ops[0].Path != wantPath {
			t.Fatalf("journal holds %d writes, want one put of %s: %+v", len(ops), wantPath, ops)
		}
		b, err := os.ReadFile(w.store.ObjectPath(ops[0].SHA256))
		if err != nil || string(b) != "saved" {
			t.Fatalf("journalled content %q, %v", b, err)
		}
		if len(w.queue) != 1 || w.queue[0].Seq != ops[0].Seq {
			t.Fatalf("queue does not match the journal: %d writes", len(w.queue))
		}
	}
	pending("/a.tmp")

	st, err := os.Stat(filepath.Join(w.journalDir(), "wal.log"))
	if err != nil {
		t.Fatal(err)
	}
	// A cancel record is about 30 bytes, a write record over 100.
	restore := limitFileSize(t, uint64(st.Size())+64)
	err = w.Rename(ctx, "/a.tmp", "/a.txt", false)
	restore()
	if err == nil {
		t.Fatal("rename succeeded with a full journal")
	}
	pending("/a.tmp")

	if err := w.Rename(ctx, "/a.tmp", "/a.txt", false); err != nil {
		t.Fatal(err)
	}
	pending("/a.txt")
}

// limitFileSize makes writes past size fail with EFBIG, as a full disk fails them with ENOSPC.
func limitFileSize(t *testing.T, size uint64) func() {
	t.Helper()
	var old syscall.Rlimit
	if err := syscall.Getrlimit(syscall.RLIMIT_FSIZE, &old); err != nil {
		t.Fatal(err)
	}
	lim := old
	lim.Cur = size
	if err := syscall.Setrlimit(syscall.RLIMIT_FSIZE, &lim); err != nil {
		t.Fatal(err)
	}
	restore := func() {
		if err := syscall.Setrlimit(syscall.RLIMIT_FSIZE, &old); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(restore)
	return restore
}
