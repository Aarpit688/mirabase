package syncer_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/api"
	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/syncer"
	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/workspace"
	"github.com/mirabase/mirabase/clients/mirabase-cli/test/fakeserver"
)

// writes matches every request that changes a file or the tree.
const writes = "PUT /v2/spaces/s/files|POST /v2/spaces/s/files/batch|POST /v2/spaces/s/tree/operations"

// refuse makes the server answer the matching requests with status and code; count 0 ends it, -1 is every request.
func (r *rig) refuse(t *testing.T, status int, code, match string, count int) {
	t.Helper()
	b, _ := json.Marshal(map[string]any{"status": status, "code": code, "match": match, "count": count})
	resp, err := http.Post(r.url+"/__fake/fault", "application/json", bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
}

// once is one `mirabase sync --once`: a new process over the state the last one left.
func (r *rig) once(t *testing.T) (workspace.DrainResult, syncer.Stats) {
	t.Helper()
	w, s := r.start(t)
	defer w.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	res := w.Drain(ctx, false)
	if res.Pending > 0 {
		t.Fatalf("drain: %+v", res)
	}
	return res, s.Stats()
}

func (r *rig) deleteRemote(t *testing.T, p string) {
	t.Helper()
	if err := r.c.TreeOps(context.Background(), "s", r.branch, []api.TreeOp{{Op: "delete", Path: p}}, ""); err != nil {
		t.Fatal(err)
	}
}

func failedPaths(res workspace.DrainResult) string {
	var out []string
	for _, f := range res.Failed {
		out = append(out, f.Op.Path)
	}
	return strings.Join(out, ",")
}

func notSynced(res workspace.DrainResult) string {
	var out []string
	for _, n := range res.NotSynced {
		out = append(out, n.Path)
	}
	return strings.Join(out, ",")
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(15 * time.Second); time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatalf("timed out waiting: %s", what)
}

// A write the server refuses stays on this computer: the next runs neither put the old text back over the edited file
// nor delete the new one, name both each time, and upload them once the server accepts them.
func TestRefusedUploadKeepsLocalFiles(t *testing.T) {
	for _, c := range []struct {
		status int
		code   string
	}{{429, "quota_exceeded"}, {402, "payment_required"}, {403, "forbidden"}, {413, "payload_too_large"}} {
		t.Run(fmt.Sprint(c.status), func(t *testing.T) {
			r := newRig(t)
			edited, added := filepath.Join(r.dir, "edited.md"), filepath.Join(r.dir, "new", "added.md")
			write(t, edited, "old\n")
			r.once(t)

			write(t, edited, "my edit\n")
			write(t, added, "my new file\n")
			r.refuse(t, c.status, c.code, writes, -1)
			for i := range 3 {
				res, _ := r.once(t)
				if got := failedPaths(res); !strings.Contains(got, "/edited.md") || !strings.Contains(got, "/new/added.md") ||
					strings.Count(got, "/edited.md") != 1 {
					t.Fatalf("run %d names %q as failed", i, got)
				}
				if got := read(t, edited); got != "my edit\n" {
					t.Fatalf("run %d: edited.md = %q, the edit is lost", i, got)
				}
				if got := read(t, added); got != "my new file\n" {
					t.Fatalf("run %d: added.md = %q", i, got)
				}
			}
			r.refuse(t, 0, "", "", 0)
			res, _ := r.once(t)
			if len(res.Failed) != 0 || len(res.Conflicts) != 0 {
				t.Fatalf("after the server accepts writes again: %+v", res)
			}
			if got, _ := r.remote(t, "/edited.md"); got != "my edit\n" {
				t.Fatalf("server edited.md = %q", got)
			}
			if got, _ := r.remote(t, "/new/added.md"); got != "my new file\n" {
				t.Fatalf("server added.md = %q", got)
			}
		})
	}
}

// The same in one long-running process, where the tree is read again after the refusal.
func TestRefusedUploadKeepsLocalFilesWhileWatching(t *testing.T) {
	r := newRig(t)
	edited, added := filepath.Join(r.dir, "edited.md"), filepath.Join(r.dir, "added.md")
	write(t, edited, "old\n")
	w, s := r.start(t)
	defer w.Close()
	r.drain(t, w)
	r.refuse(t, 429, "quota_exceeded", writes, -1)
	write(t, edited, "my edit\n")
	write(t, added, "my new file\n")
	ctx := context.Background()
	for range 3 {
		if err := s.Cycle(ctx); err != nil {
			t.Fatal(err)
		}
		if got := failedPaths(w.Drain(ctx, false)); !strings.Contains(got, "/edited.md") || !strings.Contains(got, "/added.md") {
			t.Fatalf("failed = %q", got)
		}
		if err := w.RefreshTree(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if got := read(t, edited); got != "my edit\n" {
		t.Fatalf("edited.md = %q, the edit is lost", got)
	}
	if got := read(t, added); got != "my new file\n" {
		t.Fatalf("added.md = %q", got)
	}
}

// A refused file is not sent again on every scan of the watching mode, but drain tries it again, and an edit does.
func TestRefusedFileIsTriedAgainOnDrainAndEdit(t *testing.T) {
	r := newRig(t)
	a := filepath.Join(r.dir, "a.md")
	w, s := r.start(t)
	defer w.Close()
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); s.Run(ctx) }()
	defer func() { stop(); <-done }()
	r.refuse(t, 413, "payload_too_large", writes, -1)
	write(t, a, "one\n")
	eventually(t, "the refusal", func() bool { return r.puts(t) > 0 })
	first := r.puts(t)
	time.Sleep(5 * time.Second)
	if got := r.puts(t); got > first {
		t.Fatalf("%d more attempts in 5 seconds of watching", got-first)
	}
	if got := failedPaths(w.Drain(ctx, false)); got != "/a.md" {
		t.Fatalf("failed = %q", got)
	}
	if r.puts(t) <= first {
		t.Fatal("drain did not try the refused file again")
	}
	r.refuse(t, 0, "", "", 0)
	if res := w.Drain(ctx, false); len(res.Failed) != 0 {
		t.Fatalf("failed after the server accepts it: %+v", res.Failed)
	}
	if got, _ := r.remote(t, "/a.md"); got != "one\n" {
		t.Fatalf("server a.md = %q", got)
	}
}

func (r *rig) puts(t *testing.T) int {
	n := r.requests(t)
	return n["PUT /v2/spaces/s/files"] + n["POST /v2/spaces/s/files/batch"]
}

// A file whose edit was refused and that was then deleted, or changed again, on the server keeps the local edit.
func TestRefusedEditThenServerChange(t *testing.T) {
	r := newRig(t)
	gone, both := filepath.Join(r.dir, "gone.md"), filepath.Join(r.dir, "both.md")
	write(t, gone, "old\n")
	write(t, both, "old\n")
	r.once(t)
	write(t, gone, "edit of gone\n")
	write(t, both, "edit of both\n")
	r.refuse(t, 429, "quota_exceeded", writes, -1)
	r.once(t)
	r.refuse(t, 0, "", "", 0)
	r.deleteRemote(t, "/gone.md")
	r.putRemote(t, "/both.md", "their edit\n")
	r.once(t)
	if got := read(t, gone); got != "edit of gone\n" {
		t.Fatalf("gone.md = %q", got)
	}
	if got, _ := r.remote(t, "/gone.md"); got != "edit of gone\n" {
		t.Fatalf("server gone.md = %q", got)
	}
	if got := read(t, both); got != "their edit\n" {
		t.Fatalf("both.md = %q", got)
	}
	copies := conflictCopies(t, r.dir)
	if len(copies) != 1 || read(t, filepath.Join(r.dir, copies[0])) != "edit of both\n" {
		t.Fatalf("conflict copies = %v", copies)
	}
}

// A refused link is not removed from the directory either.
func TestRefusedSymlinkStays(t *testing.T) {
	r := newRig(t)
	link := filepath.Join(r.dir, "link")
	r.once(t)
	if err := os.Symlink("target.md", link); err != nil {
		t.Fatal(err)
	}
	r.refuse(t, 403, "forbidden", writes, -1)
	r.once(t)
	if res, _ := r.once(t); failedPaths(res) != "/link" {
		t.Fatalf("failed = %+v", res.Failed)
	}
	if got, err := os.Readlink(link); err != nil || got != "target.md" {
		t.Fatalf("link = %q, %v", got, err)
	}
}

// The connection breaks half way: what was sent counts as synced, the rest goes up on the next run.
func TestServerGoneHalfWay(t *testing.T) {
	r := newRig(t)
	for i := range 6 {
		write(t, filepath.Join(r.dir, fmt.Sprintf("b%d.bin", i)), fmt.Sprintf("\x00%d", i))
	}
	w, _ := r.start(t)
	eventually(t, "a first upload", func() bool { return r.puts(t) > 0 })
	r.refuse(t, 503, "unavailable", writes, -1)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	w.Drain(ctx, false)
	cancel()
	w.Close()
	r.refuse(t, 0, "", "", 0)
	res, _ := r.once(t)
	if len(res.Failed)+len(res.Conflicts) != 0 {
		t.Fatalf("%+v", res)
	}
	for i := range 6 {
		p := fmt.Sprintf("b%d.bin", i)
		if got, _ := r.remote(t, "/"+p); got != fmt.Sprintf("\x00%d", i) || read(t, filepath.Join(r.dir, p)) != got {
			t.Fatalf("server %s = %q", p, got)
		}
	}
}

// oldManifest rewrites the state as older versions left it after a refusal: the queued content is recorded as if
// it had been synced, without an ETag.
func (r *rig) oldManifest(t *testing.T, edit func(m map[string]map[string]any)) {
	t.Helper()
	p := filepath.Join(r.state, "sync-manifest.json")
	m := map[string]map[string]any{}
	if err := json.Unmarshal([]byte(read(t, p)), &m); err != nil {
		t.Fatal(err)
	}
	edit(m)
	b, _ := json.Marshal(m)
	if err := os.WriteFile(p, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

func shaOf(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }

func oldEntry(t *testing.T, p, sha string) map[string]any {
	t.Helper()
	fi, err := os.Lstat(p)
	if err != nil {
		t.Fatal(err)
	}
	return map[string]any{"kind": "file", "size": fi.Size(), "mtime_ns": fi.ModTime().UnixNano(), "sha256": sha, "mode": 0o644}
}

// The state an older version left behind after a refusal must not cost the files either.
func TestStateOfOlderVersionAfterRefusal(t *testing.T) {
	r := newRig(t)
	edited, added := filepath.Join(r.dir, "edited.md"), filepath.Join(r.dir, "added.md")
	write(t, edited, "old\n")
	r.once(t)
	write(t, edited, "my edit\n")
	write(t, added, "my new file\n")
	r.oldManifest(t, func(m map[string]map[string]any) {
		m["/edited.md"] = oldEntry(t, edited, shaOf("my edit\n"))
		m["/added.md"] = oldEntry(t, added, shaOf("my new file\n"))
	})
	r.once(t)
	if got := read(t, edited); got != "my edit\n" {
		t.Fatalf("edited.md = %q, the edit is lost", got)
	}
	if got := read(t, added); got != "my new file\n" {
		t.Fatalf("added.md = %q", got)
	}
	if got, _ := r.remote(t, "/edited.md"); got != "my edit\n" {
		t.Fatalf("server edited.md = %q", got)
	}
}

// Two local names that are one name on the server: neither content may end up under the other's name or disappear.
func TestTwoNamesTheServerTreatsAsOne(t *testing.T) {
	r := newRig(t)
	half, full := filepath.Join(r.dir, "plan(1).md"), filepath.Join(r.dir, "plan（1）.md")
	write(t, half, "half width\n")
	write(t, full, "full width\n")
	for i := range 3 {
		if res, _ := r.once(t); notSynced(res) != "/plan（1）.md" || !strings.Contains(res.NotSynced[0].Reason, "/plan(1).md") {
			t.Fatalf("run %d: not synced = %+v", i, res.NotSynced)
		}
		if a, b := read(t, half), read(t, full); a != "half width\n" || b != "full width\n" {
			t.Fatalf("run %d: %q and %q", i, a, b)
		}
		if got, ok := r.remote(t, "/plan(1).md"); !ok || got != "half width\n" {
			t.Fatalf("run %d: server plan(1).md = %q, %v", i, got, ok)
		}
	}
	// Once the first is out of the way the second takes the name.
	if err := os.Rename(half, filepath.Join(r.dir, "other.md")); err != nil {
		t.Fatal(err)
	}
	r.once(t)
	if got, _ := r.remote(t, "/plan(1).md"); got != "full width\n" {
		t.Fatalf("server plan(1).md = %q", got)
	}
	if got, _ := r.remote(t, "/other.md"); got != "half width\n" {
		t.Fatalf("server other.md = %q", got)
	}
	if a, b := read(t, full), read(t, filepath.Join(r.dir, "other.md")); a != "full width\n" || b != "half width\n" {
		t.Fatalf("%q and %q", a, b)
	}
}

// Renaming a file or folder to a name the server treats as the same one must not delete it.
func TestRenameToTheSameServerName(t *testing.T) {
	r := newRig(t)
	write(t, filepath.Join(r.dir, "a（1）.md"), "text\n")
	write(t, filepath.Join(r.dir, "dir（1）", "b.md"), "inner\n")
	r.once(t)
	os.Rename(filepath.Join(r.dir, "a（1）.md"), filepath.Join(r.dir, "a(1).md"))
	os.Rename(filepath.Join(r.dir, "dir（1）"), filepath.Join(r.dir, "dir(1)"))
	for i := range 3 {
		r.once(t)
		if got, err := os.ReadFile(filepath.Join(r.dir, "a(1).md")); err != nil || string(got) != "text\n" {
			t.Fatalf("run %d: a(1).md = %q, %v", i, got, err)
		}
		if got, err := os.ReadFile(filepath.Join(r.dir, "dir(1)", "b.md")); err != nil || string(got) != "inner\n" {
			t.Fatalf("run %d: b.md = %q, %v", i, got, err)
		}
		if got, ok := r.remote(t, "/a(1).md"); !ok || got != "text\n" {
			t.Fatalf("run %d: server a(1).md = %q, %v", i, got, ok)
		}
		if got, ok := r.remote(t, "/dir(1)/b.md"); !ok || got != "inner\n" {
			t.Fatalf("run %d: server b.md = %q, %v", i, got, ok)
		}
	}
	// Edits travel both ways under the new local name.
	write(t, filepath.Join(r.dir, "a(1).md"), "edited here\n")
	r.once(t)
	if got, _ := r.remote(t, "/a(1).md"); got != "edited here\n" {
		t.Fatalf("server a(1).md = %q", got)
	}
	r.putRemote(t, "/a(1).md", "edited there\n")
	r.once(t)
	if got := read(t, filepath.Join(r.dir, "a(1).md")); got != "edited there\n" {
		t.Fatalf("a(1).md = %q", got)
	}
	ents, _ := os.ReadDir(r.dir)
	if len(ents) != 2 {
		t.Fatalf("directory holds %v", ents)
	}
}

// The first sync of a directory that holds an older copy keeps the server's text and the local one.
func TestFirstSyncIntoAnOldCopyKeepsBoth(t *testing.T) {
	r := newRig(t)
	r.putRemote(t, "/plan.md", "newer on the server\n")
	r.putRemote(t, "/same.md", "same\n")
	write(t, filepath.Join(r.dir, "plan.md"), "old copy\n")
	write(t, filepath.Join(r.dir, "same.md"), "same\n")
	res, _ := r.once(t)
	if got, _ := r.remote(t, "/plan.md"); got != "newer on the server\n" {
		t.Fatalf("server plan.md = %q, the newer text was replaced", got)
	}
	if got := read(t, filepath.Join(r.dir, "plan.md")); got != "newer on the server\n" {
		t.Fatalf("plan.md = %q", got)
	}
	copies := conflictCopies(t, r.dir)
	if len(copies) != 1 || read(t, filepath.Join(r.dir, copies[0])) != "old copy\n" {
		t.Fatalf("conflict copies = %v", copies)
	}
	if len(res.Conflicts) != 1 || res.Conflicts[0].Path != "/plan.md" {
		t.Fatalf("conflicts = %+v", res.Conflicts)
	}
}

// A local folder where the server has a file is left alone with everything in it that is only here, and is named.
func TestLocalFolderWhereTheServerHasAFile(t *testing.T) {
	r := newRig(t)
	x := filepath.Join(r.dir, "x")
	write(t, filepath.Join(x, "synced.md"), "synced\n")
	write(t, filepath.Join(x, ".env"), "TOKEN=1\n")
	write(t, filepath.Join(r.dir, "y", "synced.md"), "synced\n")
	r.once(t)
	if err := r.c.TreeOps(context.Background(), "s", r.branch, []api.TreeOp{
		{Op: "delete", Path: "/x", Recursive: true}, {Op: "delete", Path: "/y", Recursive: true}}, ""); err != nil {
		t.Fatal(err)
	}
	r.putRemote(t, "/x", "a file\n")
	r.putRemote(t, "/y", "a file too\n")
	write(t, filepath.Join(r.dir, "other.md"), "other\n")
	res, _ := r.once(t)
	if got := read(t, filepath.Join(x, ".env")); got != "TOKEN=1\n" {
		t.Fatalf(".env = %q", got)
	}
	if got := read(t, filepath.Join(r.dir, "y")); got != "a file too\n" {
		t.Fatalf("y = %q", got)
	}
	if got, _ := r.remote(t, "/x"); got != "a file\n" {
		t.Fatalf("server x = %q", got)
	}
	if got, _ := r.remote(t, "/other.md"); got != "other\n" {
		t.Fatalf("server other.md = %q", got)
	}
	if got := notSynced(res); got != "/x" {
		t.Fatalf("not synced = %q", got)
	}
}

// A folder replaced by a file here, and a file replaced by a folder, arrive on the server in one run.
func TestFolderAndFileSwapHere(t *testing.T) {
	r := newRig(t)
	write(t, filepath.Join(r.dir, "x", "in.md"), "in\n")
	write(t, filepath.Join(r.dir, "y"), "y\n")
	r.once(t)
	os.RemoveAll(filepath.Join(r.dir, "x"))
	os.Remove(filepath.Join(r.dir, "y"))
	write(t, filepath.Join(r.dir, "x"), "x is a file\n")
	write(t, filepath.Join(r.dir, "y", "in.md"), "in y\n")
	res, _ := r.once(t)
	if len(res.Failed)+len(res.NotSynced) != 0 {
		t.Fatalf("%+v", res)
	}
	if got, _ := r.remote(t, "/x"); got != "x is a file\n" {
		t.Fatalf("server x = %q", got)
	}
	if got, _ := r.remote(t, "/y/in.md"); got != "in y\n" {
		t.Fatalf("server y/in.md = %q", got)
	}
	r.once(t)
	if got := read(t, filepath.Join(r.dir, "x")); got != "x is a file\n" {
		t.Fatalf("x = %q", got)
	}
}

// A local file where the server has a folder keeps its content in a conflict copy.
func TestLocalFileWhereTheServerHasAFolder(t *testing.T) {
	r := newRig(t)
	write(t, filepath.Join(r.dir, "x"), "mine\n")
	r.putRemote(t, "/x/in.md", "in\n")
	r.once(t)
	if got := read(t, filepath.Join(r.dir, "x", "in.md")); got != "in\n" {
		t.Fatalf("x/in.md = %q", got)
	}
	copies := conflictCopies(t, r.dir)
	if len(copies) != 1 || read(t, filepath.Join(r.dir, copies[0])) != "mine\n" {
		t.Fatalf("conflict copies = %v", copies)
	}
}

// A missing directory, as with a disk that is not mounted, deletes nothing on the server.
func TestMissingDirectoryDeletesNothing(t *testing.T) {
	r := newRig(t)
	write(t, filepath.Join(r.dir, "a.md"), "a\n")
	w, s := r.start(t)
	defer w.Close()
	r.drain(t, w)
	if err := os.Rename(r.dir, r.dir+".away"); err != nil {
		t.Fatal(err)
	}
	if err := s.Cycle(context.Background()); err == nil {
		t.Fatal("no error for a missing directory")
	}
	if res := r.drain(t, w); notSynced(res) != "/" {
		t.Fatalf("not synced = %+v", res.NotSynced)
	}
	if _, ok := r.remote(t, "/a.md"); !ok {
		t.Fatal("a.md was deleted on the server")
	}
}

// The executable bit set here is uploaded, and one set on the server arrives.
func TestExecutableBit(t *testing.T) {
	r := newRig(t)
	a, b := filepath.Join(r.dir, "a.sh"), filepath.Join(r.dir, "b.sh")
	write(t, a, "a\n")
	write(t, b, "b\n")
	r.once(t)
	os.Chmod(a, 0o755)
	if err := r.c.TreeOps(context.Background(), "s", r.branch, []api.TreeOp{{Op: "chmod", Path: "/b.sh", Mode: "755"}}, ""); err != nil {
		t.Fatal(err)
	}
	r.once(t)
	r.once(t)
	for _, p := range []string{a, b} {
		if fi, err := os.Stat(p); err != nil || fi.Mode()&0o111 == 0 {
			t.Fatalf("%s: %v, %v", p, fi.Mode(), err)
		}
	}
	if n, err := r.c.StatTree(context.Background(), "s", r.branch, "/a.sh"); err != nil || n.Mode != "755" {
		t.Fatalf("server a.sh: %+v, %v", n, err)
	}
}

// One folder or file that cannot be read does not stop the rest, and nothing in it is taken for deleted.
func TestUnreadablePathsDoNotStopTheRest(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads everything")
	}
	r := newRig(t)
	locked, secret := filepath.Join(r.dir, "locked"), filepath.Join(r.dir, "secret.md")
	write(t, filepath.Join(locked, "in.md"), "inside\n")
	write(t, secret, "one\n")
	r.once(t)
	write(t, secret, "two\n")
	write(t, filepath.Join(r.dir, "z.md"), "zed\n")
	os.Chmod(locked, 0)
	os.Chmod(secret, 0)
	t.Cleanup(func() { os.Chmod(locked, 0o755); os.Chmod(secret, 0o644) })
	if res, _ := r.once(t); notSynced(res) != "/locked,/secret.md" {
		t.Fatalf("not synced = %+v", res.NotSynced)
	}
	if got, _ := r.remote(t, "/z.md"); got != "zed\n" {
		t.Fatalf("server z.md = %q", got)
	}
	if got, ok := r.remote(t, "/locked/in.md"); !ok || got != "inside\n" {
		t.Fatalf("server in.md = %q, %v", got, ok)
	}
	os.Chmod(locked, 0o755)
	os.Chmod(secret, 0o644)
	if res, _ := r.once(t); len(res.NotSynced) != 0 {
		t.Fatalf("still not synced: %+v", res.NotSynced)
	}
	if got, _ := r.remote(t, "/secret.md"); got != "two\n" {
		t.Fatalf("server secret.md = %q", got)
	}
	if got := read(t, filepath.Join(locked, "in.md")); got != "inside\n" {
		t.Fatalf("in.md = %q", got)
	}
}

// A file that was put on the ignore list and then deleted on the server stays here.
func TestIgnoredFileStaysWhenDeletedOnTheServer(t *testing.T) {
	r := newRig(t)
	write(t, filepath.Join(r.dir, "private.md"), "mine\n")
	r.once(t)
	write(t, filepath.Join(r.dir, ".mirabaseignore"), "private.md\n")
	r.once(t)
	r.deleteRemote(t, "/private.md")
	r.once(t)
	if got := read(t, filepath.Join(r.dir, "private.md")); got != "mine\n" {
		t.Fatalf("private.md = %q", got)
	}
}

// A folder moved elsewhere with a link left in its place becomes a link on the server, although each of its old paths
// can still be opened through the link.
func TestFolderReplacedByALinkToIt(t *testing.T) {
	r := newRig(t)
	notes, moved := filepath.Join(r.dir, "notes"), filepath.Join(t.TempDir(), "notes")
	write(t, filepath.Join(notes, "sub", "a.md"), "a\n")
	r.once(t)
	if err := os.Rename(notes, moved); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(moved, notes); err != nil {
		t.Fatal(err)
	}
	for i := range 2 {
		if res, _ := r.once(t); len(res.Failed)+len(res.NotSynced) != 0 {
			t.Fatalf("run %d: %+v", i, res)
		}
	}
	if n, err := r.c.StatTree(context.Background(), "s", r.branch, "/notes"); err != nil || n.Kind != "symlink" || n.LinkTarget != moved {
		t.Fatalf("server notes: %+v, %v", n, err)
	}
	if got := read(t, filepath.Join(moved, "sub", "a.md")); got != "a\n" {
		t.Fatalf("a.md = %q", got)
	}
}

// A refusal makes sync read the tree again. A change another machine makes meanwhile still arrives.
func TestChangeElsewhereWhileTheTreeIsReadAgain(t *testing.T) {
	var r *rig
	var armed atomic.Bool
	fake := fakeserver.New(fakeserver.Options{Key: "k"})
	r = newRigOn(t, http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if !strings.HasSuffix(req.URL.Path, "/tree") || !req.URL.Query().Has("recursive") || !armed.CompareAndSwap(true, false) {
			fake.ServeHTTP(w, req)
			return
		}
		rec := httptest.NewRecorder()
		fake.ServeHTTP(rec, req)
		r.putRemote(t, "/b.md", "newer\n")
		time.Sleep(500 * time.Millisecond) // the change feed delivers it before the listing arrives
		w.Write(rec.Body.Bytes())
	}))
	r.putRemote(t, "/b.md", "old\n")
	w, s := r.start(t)
	defer w.Close()
	r.drain(t, w)
	r.refuse(t, 429, "quota_exceeded", writes, 1)
	write(t, filepath.Join(r.dir, "a.md"), "mine\n")
	ctx := context.Background()
	w.Drain(ctx, false)
	armed.Store(true)
	eventually(t, "the newer b.md", func() bool {
		if err := s.Cycle(ctx); err != nil {
			t.Fatal(err)
		}
		return read(t, filepath.Join(r.dir, "b.md")) == "newer\n"
	})
	if armed.Load() {
		t.Fatal("the tree was not read again")
	}
}

// The listing of a branch has no ETag for a file unchanged since main. A refused write must not make sync download all
// of those again.
func TestRefusalDownloadsNothingAgain(t *testing.T) {
	r := newRigOn(t, fakeserver.New(fakeserver.Options{Key: "k", MinimalMain: true}))
	main := *r
	main.branch = ""
	for i := range 5 {
		main.putRemote(t, fmt.Sprintf("/main%d.md", i), fmt.Sprintf("main %d\n", i))
	}
	w, s := r.start(t)
	defer w.Close()
	r.drain(t, w)
	downloads := func() int { return r.requests(t)["GET /v2/spaces/s/files"] }
	before := downloads()
	r.refuse(t, 429, "quota_exceeded", writes, -1)
	write(t, filepath.Join(r.dir, "new.md"), "mine\n")
	if got := failedPaths(w.Drain(context.Background(), false)); got != "/new.md" {
		t.Fatalf("failed = %q", got)
	}
	if err := s.Cycle(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := downloads(); got != before {
		t.Fatalf("%d downloads after a refused write", got-before)
	}
}

// The listing of a branch has no ETag for a file unchanged since main. When sync ends right after its first cycle, the
// files it downloaded are still known as downloaded, and a newer version replaces them without a conflict copy.
func TestNewerVersionAfterAnInterruptedSync(t *testing.T) {
	r := newRigOn(t, fakeserver.New(fakeserver.Options{Key: "k", MinimalMain: true}))
	main := *r
	main.branch = ""
	main.putRemote(t, "/a.md", "old\n")
	main.putRemote(t, "/b.md", "old\n")
	for _, p := range []string{"a.md", "b.md"} {
		w, _ := r.start(t)
		w.Close()
		r.putRemote(t, "/"+p, "newer\n")
		if res, _ := r.once(t); len(res.Conflicts) != 0 {
			t.Fatalf("%s: conflicts %+v", p, res.Conflicts)
		}
		if got := read(t, filepath.Join(r.dir, p)); got != "newer\n" {
			t.Fatalf("%s = %q", p, got)
		}
	}
}

// The server's version of a name could not be brought here. Another local name that the server treats as the same one
// must not replace it.
func TestSecondNameWhileTheServersVersionIsNotHere(t *testing.T) {
	t.Run("a folder is in the way", func(t *testing.T) {
		r := newRig(t)
		r.putRemote(t, "/d(1)", "a file\n")
		write(t, filepath.Join(r.dir, "d(1)", "a.md"), "a\n")
		write(t, filepath.Join(r.dir, "d（1）", "b.md"), "b\n")
		for i := range 2 {
			res, _ := r.once(t)
			if got := notSynced(res); got != "/d(1),/d（1）" {
				t.Fatalf("run %d: not synced = %q", i, got)
			}
			if got, _ := r.remote(t, "/d(1)"); got != "a file\n" {
				t.Fatalf("run %d: server d(1) = %q", i, got)
			}
		}
		if a, b := read(t, filepath.Join(r.dir, "d(1)", "a.md")), read(t, filepath.Join(r.dir, "d（1）", "b.md")); a != "a\n" || b != "b\n" {
			t.Fatalf("%q and %q", a, b)
		}
	})
	t.Run("the download fails", func(t *testing.T) {
		r := newRig(t)
		r.putRemote(t, "/plan(1).md", "server\n")
		write(t, filepath.Join(r.dir, "plan（1）.md"), "here\n")
		r.refuse(t, 403, "forbidden", "GET /v2/spaces/s/files", -1)
		res, _ := r.once(t)
		r.refuse(t, 0, "", "", 0)
		if got := notSynced(res); got != "/plan(1).md,/plan（1）.md" {
			t.Fatalf("not synced = %q", got)
		}
		if got, _ := r.remote(t, "/plan(1).md"); got != "server\n" {
			t.Fatalf("server plan(1).md = %q", got)
		}
		r.once(t)
		if a, b := read(t, filepath.Join(r.dir, "plan(1).md")), read(t, filepath.Join(r.dir, "plan（1）.md")); a != "server\n" || b != "here\n" {
			t.Fatalf("%q and %q", a, b)
		}
	})
}

// A folder replaced by a file here is not deleted on the server while it holds a newer version that could not be brought
// here.
func TestFolderReplacedHereHoldsANewerVersion(t *testing.T) {
	r := newRig(t)
	x := filepath.Join(r.dir, "x")
	write(t, filepath.Join(x, "y", "z.md"), "old\n")
	r.once(t)
	r.putRemote(t, "/x/y/z.md", "newer\n")
	if err := os.RemoveAll(x); err != nil {
		t.Fatal(err)
	}
	write(t, x, "a file\n")
	for i := range 2 {
		res, _ := r.once(t)
		if got := notSynced(res); got != "/x,/x/y/z.md" {
			t.Fatalf("run %d: not synced = %q", i, got)
		}
		if got, _ := r.remote(t, "/x/y/z.md"); got != "newer\n" {
			t.Fatalf("run %d: server z.md = %q", i, got)
		}
	}
	// Once the file is out of the way, the newer version arrives.
	if err := os.Rename(x, filepath.Join(r.dir, "x.md")); err != nil {
		t.Fatal(err)
	}
	if res, _ := r.once(t); len(res.NotSynced) != 0 {
		t.Fatalf("%+v", res.NotSynced)
	}
	if got := read(t, filepath.Join(x, "y", "z.md")); got != "newer\n" {
		t.Fatalf("z.md = %q", got)
	}
}
