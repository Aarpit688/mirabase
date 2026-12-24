package main

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/api"
)

// stdout runs f and returns what it printed.
func stdout(t *testing.T, f func()) string {
	t.Helper()
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	old := os.Stdout
	os.Stdout = w
	out := make(chan string)
	go func() { b, _ := io.ReadAll(r); out <- string(b) }()
	f()
	os.Stdout = old
	w.Close()
	return <-out
}

func syncOnce(t *testing.T, dir string, args ...string) (int, string) {
	t.Helper()
	var code int
	out := stdout(t, func() {
		var err error
		if code, err = cmdSync(context.Background(), append([]string{dir, "--space", "s", "--once"}, args...)); err != nil {
			t.Fatal(err)
		}
	})
	return code, out
}

// shortState puts the state where the path of the control socket is not too long for macOS.
func shortState(t *testing.T) {
	t.Helper()
	d, err := os.MkdirTemp("/tmp", "mbs")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(d) })
	t.Setenv("MIRABASE_STATE_DIR", d)
}

func put(t *testing.T, p, body string) {
	t.Helper()
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

// sync --once names every path it could not sync, with the reason, and exits with 1; so does a later drain, in a new
// process. The next run ends with 0 once nothing is left.
func TestSyncNamesWhatItCouldNotSync(t *testing.T) {
	fakeSpace(t)
	shortState(t)
	dir := t.TempDir()
	put(t, filepath.Join(dir, "big.bin"), "\x00big")
	put(t, filepath.Join(dir, "plan(1).md"), "half")
	put(t, filepath.Join(dir, "plan（1）.md"), "full")
	put(t, filepath.Join(dir, "bad\\name.md"), "x")
	fault := func(body string) {
		resp, err := http.Post(os.Getenv("MIRABASE_API_URL")+"/__fake/fault", "application/json", bytes.NewReader([]byte(body)))
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
	}
	fault(`{"status":413,"code":"payload_too_large","match":"PUT /v2/spaces/s/files","count":-1}`)
	want := []string{
		"  failed put /big.bin: 413 payload_too_large",
		"  not synced /plan（1）.md: the server treats this name and /plan(1).md as the same; rename one of them",
		`  not synced /bad\name.md: the server does not accept this name`,
	}
	for range 2 {
		code, out := syncOnce(t, dir)
		if code != exitFailed || !strings.Contains(out, "2 not synced (see above), ") || !strings.Contains(out, " failed\n") {
			t.Fatalf("exit %d:\n%s", code, out)
		}
		for _, l := range want {
			if !strings.Contains(out, l) {
				t.Fatalf("missing %q in\n%s", l, out)
			}
		}
	}
	var code int
	out := stdout(t, func() { code, _ = cmdDrain(context.Background(), []string{dir}) })
	if code != exitFailed || !strings.Contains(out, want[0]) || !strings.Contains(out, want[1]) {
		t.Fatalf("drain exit %d:\n%s", code, out)
	}
	fault(`{"count":0}`)
	os.Rename(filepath.Join(dir, "plan（1）.md"), filepath.Join(dir, "plan 1.md"))
	os.Remove(filepath.Join(dir, "bad\\name.md"))
	if code, out := syncOnce(t, dir); code != exitOK || !strings.Contains(out, "everything uploaded") {
		t.Fatalf("exit %d:\n%s", code, out)
	}
}

// Moving a directory to a new branch after the old one was abandoned keeps the text only the old branch had.
func TestSyncToANewBranchAfterTheOldOneIsGone(t *testing.T) {
	c := fakeSpace(t)
	shortState(t)
	dir := t.TempDir()
	ctx := context.Background()
	branch := func(name string) string {
		b, err := c.CreateBranch(ctx, "s", api.CreateBranchRequest{Name: name}, "")
		if err != nil {
			t.Fatal(err)
		}
		return b.ID
	}
	first := branch("one")
	syncOnce(t, dir, "--branch", first)
	put(t, filepath.Join(dir, "readme.md"), "edited on branch one")
	put(t, filepath.Join(dir, "added.md"), "added on branch one")
	if code, out := syncOnce(t, dir, "--branch", first); code != exitOK {
		t.Fatalf("exit %d:\n%s", code, out)
	}
	if err := c.AbandonBranch(ctx, "s", first); err != nil {
		t.Fatal(err)
	}
	if code, out := syncOnce(t, dir, "--branch", branch("two")); code != exitOverwritten {
		t.Fatalf("exit %d:\n%s", code, out)
	}
	texts := map[string]bool{}
	ents, _ := os.ReadDir(dir)
	for _, e := range ents {
		b, _ := os.ReadFile(filepath.Join(dir, e.Name()))
		texts[string(b)] = true
	}
	for _, want := range []string{"top", "edited on branch one", "added on branch one"} {
		if !texts[want] {
			t.Errorf("%q is gone; the directory holds %v", want, texts)
		}
	}
}

// Switching a directory to another branch shows that branch's files. What was uploaded to the first one, also in its
// last run, is not taken for a local change and does not go up to the second.
func TestSyncToAnotherBranchTakesItsFiles(t *testing.T) {
	c := fakeSpace(t)
	shortState(t)
	dir := t.TempDir()
	ctx := context.Background()
	var ids []string
	for _, name := range []string{"one", "two"} {
		b, err := c.CreateBranch(ctx, "s", api.CreateBranchRequest{Name: name}, "")
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, b.ID)
	}
	syncOnce(t, dir, "--branch", ids[0])
	put(t, filepath.Join(dir, "readme.md"), "edited on branch one")
	put(t, filepath.Join(dir, "added.md"), "added on branch one")
	for i, want := range []string{"edited on branch one", "top", "edited on branch one"} {
		code, out := syncOnce(t, dir, "--branch", ids[i%2])
		if code != exitOK {
			t.Fatalf("run %d: exit %d:\n%s", i, code, out)
		}
		if b, err := os.ReadFile(filepath.Join(dir, "readme.md")); string(b) != want {
			t.Fatalf("run %d: readme.md = %q, %v; want %q\n%s", i, b, err, want, out)
		}
		if _, err := os.Stat(filepath.Join(dir, "added.md")); (err == nil) != (i != 1) {
			t.Fatalf("run %d: added.md: %v", i, err)
		}
	}
	if _, err := c.StatTree(ctx, "s", ids[1], "/added.md"); api.StatusOf(err) != http.StatusNotFound {
		t.Fatalf("added.md on branch two: %v", err)
	}
}

// Starting sync for a directory that is no longer there, as with a disk that is not mounted, downloads the branch again
// and deletes nothing on it.
func TestSyncIntoADirectoryThatIsGone(t *testing.T) {
	c := fakeSpace(t)
	shortState(t)
	dir := filepath.Join(t.TempDir(), "notes")
	b, err := c.CreateBranch(context.Background(), "s", api.CreateBranchRequest{Name: "one"}, "")
	if err != nil {
		t.Fatal(err)
	}
	syncOnce(t, dir, "--branch", b.ID)
	if err := os.RemoveAll(dir); err != nil {
		t.Fatal(err)
	}
	code, out := syncOnce(t, dir, "--branch", b.ID)
	if code != exitOK || !strings.Contains(out, " 0 deleted, 4 downloaded") {
		t.Fatalf("exit %d:\n%s", code, out)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "readme.md")); string(got) != "top" {
		t.Fatalf("readme.md = %q, %v", got, err)
	}
	if _, err := c.StatTree(context.Background(), "s", b.ID, "/readme.md"); err != nil {
		t.Fatalf("readme.md on the branch: %v", err)
	}
}
