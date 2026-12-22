package gitws_test

import (
	"archive/tar"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/api"
	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/gitws"
	"github.com/mirabase/mirabase/clients/mirabase-cli/test/fakeserver"
)

func TestStripCredentials(t *testing.T) {
	for in, want := range map[string]string{
		"https://user:tok@example.com/r.git":           "https://example.com/r.git",
		"https://x-oauth:ghp_1@example.com/r.git":      "https://example.com/r.git",
		"ssh://git:pw@example.com/r.git":               "ssh://git@example.com/r.git",
		"git@example.com:team/r.git":                   "git@example.com:team/r.git",
		"https://example.com/r.git?token=abc&ref=main": "https://example.com/r.git?ref=main",
		"/srv/git/r.git":                               "/srv/git/r.git",
	} {
		if got := gitws.StripCredentials(in); got != want {
			t.Errorf("%s: got %s", in, got)
		}
	}
}

func run(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=a", "GIT_AUTHOR_EMAIL=a@x", "GIT_COMMITTER_NAME=a",
		"GIT_COMMITTER_EMAIL=a@x", "GIT_CONFIG_GLOBAL=/dev/null")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func write(t *testing.T, dir, rel, body string) {
	t.Helper()
	p := filepath.Join(dir, rel)
	os.MkdirAll(filepath.Dir(p), 0o755)
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

// hash digests the working tree independently of the code under test: path, type, executable bit and content.
func hash(t *testing.T, dir string) string {
	t.Helper()
	var lines []string
	for _, p := range strings.Split(run(t, dir, "ls-files", "-co", "--exclude-standard"), "\n") {
		fi, err := os.Lstat(filepath.Join(dir, p))
		if err != nil {
			continue
		}
		if fi.Mode()&os.ModeSymlink != 0 {
			tg, _ := os.Readlink(filepath.Join(dir, p))
			lines = append(lines, "l "+p+" "+tg)
			continue
		}
		b, _ := os.ReadFile(filepath.Join(dir, p))
		lines = append(lines, fmt.Sprintf("f %s %o %x", p, fi.Mode().Perm()&0o111, sha256.Sum256(b)))
	}
	sort.Strings(lines)
	return strings.Join(lines, "\n")
}

type rig struct {
	g   *gitws.Client
	api *api.Client
	url string
}

func newRig(t *testing.T) *rig {
	t.Helper()
	return newRigWith(t, fakeserver.New(fakeserver.Options{Key: "k"}))
}

func newRigWith(t *testing.T, h http.Handler) *rig {
	t.Helper()
	t.Setenv("GIT_CONFIG_GLOBAL", "/dev/null")
	t.Setenv("GIT_TEMPLATE_DIR", t.TempDir())
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	c := api.New(srv.URL, "k")
	b, err := c.CreateBranch(context.Background(), "s", api.CreateBranchRequest{Name: "git"}, "")
	if err != nil {
		t.Fatal(err)
	}
	return &rig{g: &gitws.Client{API: c, Space: "s", Branch: b.ID}, api: c, url: srv.URL}
}

func repo(t *testing.T) string {
	t.Helper()
	d := t.TempDir()
	run(t, d, "init", "-q", "-b", "main")
	write(t, d, ".gitignore", ".env\n*.log\n")
	write(t, d, "a.txt", "one\n")
	write(t, d, "dir/b.txt", "two\n")
	write(t, d, "gone.txt", "bye\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-qm", "first")
	return d
}

func save(t *testing.T, r *rig, dir, name string, o gitws.SaveOptions) (string, *gitws.State) {
	t.Helper()
	o.Name = name
	cp, st, err := r.g.Save(context.Background(), dir, o)
	if err != nil {
		t.Fatal(err)
	}
	return cp.ID, st
}

func same(t *testing.T, src, dst string) {
	t.Helper()
	if a, b := run(t, src, "rev-parse", "HEAD"), run(t, dst, "rev-parse", "HEAD"); a != b {
		t.Fatalf("HEAD: %s %s", a, b)
	}
	if a, b := run(t, src, "status", "--porcelain"), run(t, dst, "status", "--porcelain"); a != b {
		t.Fatalf("status:\n%s\n--\n%s", a, b)
	}
	if a, b := hash(t, src), hash(t, dst); a != b {
		t.Fatalf("working tree:\n%s\n--\n%s", a, b)
	}
}

func TestRoundTripDirtyMultiBranch(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	run(t, d, "switch", "-qc", "feature")
	write(t, d, "f.txt", "feature\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-qm", "feature")
	run(t, d, "switch", "-q", "main")
	write(t, d, "a.txt", "changed\n")
	os.Remove(filepath.Join(d, "gone.txt"))
	write(t, d, "new/dir/u.txt", "untracked\n")
	os.Chmod(filepath.Join(d, "dir/b.txt"), 0o755)
	os.Symlink("a.txt", filepath.Join(d, "lnk"))
	write(t, d, ".env", "SECRET=1\n")
	write(t, d, "x.log", "log\n")
	id, _ := save(t, r, d, "c1", gitws.SaveOptions{})

	// No branch given: a fresh sandbox knows only the checkpoint id.
	dst := filepath.Join(t.TempDir(), "r")
	g := &gitws.Client{API: r.api, Space: "s"}
	if _, err := g.Restore(context.Background(), id, dst); err != nil {
		t.Fatal(err)
	}
	same(t, d, dst)
	if a := run(t, d, "rev-parse", "feature"); a != run(t, dst, "rev-parse", "feature") {
		t.Fatal("the feature branch was not restored")
	}
	if got := run(t, dst, "symbolic-ref", "HEAD"); got != "refs/heads/main" {
		t.Fatal(got)
	}
	for _, f := range []string{".env", "x.log"} {
		if _, err := os.Stat(filepath.Join(dst, f)); err == nil {
			t.Fatalf("%s must not be saved", f)
		}
	}
}

func TestStagedBecomesUnstaged(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	write(t, d, "staged.txt", "s\n")
	write(t, d, "a.txt", "changed\n")
	run(t, d, "add", ".")
	id, _ := save(t, r, d, "c", gitws.SaveOptions{})
	dst := filepath.Join(t.TempDir(), "r")
	if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
		t.Fatal(err)
	}
	if a, b := hash(t, d), hash(t, dst); a != b {
		t.Fatalf("working tree:\n%s\n--\n%s", a, b)
	}
	if got := run(t, dst, "status", "--porcelain"); got != "M a.txt\n?? staged.txt" {
		t.Fatalf("everything must be unstaged after a restore: %q", got)
	}
}

func TestIncrementalChain(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	_, st := save(t, r, d, "c1", gitws.SaveOptions{})
	if len(st.Bundles) != 1 {
		t.Fatal(len(st.Bundles))
	}
	first := st.Bundles[0].Size

	// No new commits: the chain does not grow.
	_, st = save(t, r, d, "c2", gitws.SaveOptions{})
	if len(st.Bundles) != 1 {
		t.Fatal(len(st.Bundles))
	}

	write(t, d, "a.txt", "next\n")
	run(t, d, "commit", "-qam", "second")
	_, st = save(t, r, d, "c3", gitws.SaveOptions{})
	if len(st.Bundles) != 2 {
		t.Fatal(len(st.Bundles))
	}

	// Only an annotated tag is added: the tag object can travel only in a bundle.
	run(t, d, "-c", "user.name=a", "-c", "user.email=a@x", "tag", "-a", "v1", "-m", "v1", "HEAD~1")
	id, st := save(t, r, d, "c4", gitws.SaveOptions{})
	if len(st.Bundles) != 3 {
		t.Fatal(len(st.Bundles))
	}
	if st.Bundles[2].Size >= first {
		t.Fatalf("an incremental bundle must not be larger than the full one: %d >= %d", st.Bundles[2].Size, first)
	}
	dst := filepath.Join(t.TempDir(), "r")
	if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
		t.Fatal(err)
	}
	same(t, d, dst)
	if a, b := run(t, d, "rev-parse", "v1"), run(t, dst, "rev-parse", "v1"); a != b {
		t.Fatal(a, b)
	}
}

func TestDetachedHeadCommitSurvives(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	save(t, r, d, "c1", gitws.SaveOptions{})
	run(t, d, "checkout", "-q", "--detach")
	write(t, d, "a.txt", "detached\n")
	run(t, d, "commit", "-qam", "detached")
	id, st := save(t, r, d, "c2", gitws.SaveOptions{})
	if st.Ref != "" {
		t.Fatal(st.Ref)
	}
	dst := filepath.Join(t.TempDir(), "r")
	if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
		t.Fatal(err)
	}
	same(t, d, dst)
}

func TestRewrittenHistory(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	save(t, r, d, "c1", gitws.SaveOptions{})
	run(t, d, "commit", "--amend", "-qm", "rewritten")
	id, _ := save(t, r, d, "c2", gitws.SaveOptions{})
	dst := filepath.Join(t.TempDir(), "r")
	if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
		t.Fatal(err)
	}
	same(t, d, dst)
}

func TestUnbornRepoAndNestedRepo(t *testing.T) {
	r := newRig(t)
	d := t.TempDir()
	run(t, d, "init", "-q", "-b", "trunk")
	write(t, d, "a.txt", "x\n")
	write(t, d, "nested/f.txt", "y\n")
	run(t, filepath.Join(d, "nested"), "init", "-q")
	id, _ := save(t, r, d, "c", gitws.SaveOptions{})
	dst := filepath.Join(t.TempDir(), "r")
	if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dst, "symbolic-ref", "HEAD"); got != "refs/heads/trunk" {
		t.Fatal(got)
	}
	if b, _ := os.ReadFile(filepath.Join(dst, "a.txt")); string(b) != "x\n" {
		t.Fatal(string(b))
	}
}

func TestIncludeIgnoredAndUnignoredEnv(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	write(t, d, ".env", "IGNORED\n")
	write(t, d, "sub/.env.local", "NOT_IGNORED_BUT_SECRET\n")
	write(t, d, ".env.example", "OK\n")
	write(t, d, "sub/.env.EXAMPLE", "NOT_THE_EXAMPLE_NAME\n")
	id, _ := save(t, r, d, "c1", gitws.SaveOptions{})
	dst := filepath.Join(t.TempDir(), "r")
	if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dst, "sub/.env.local")); err == nil {
		t.Fatal("an unignored .env.local must not be saved by default")
	}
	if _, err := os.Stat(filepath.Join(dst, "sub/.env.EXAMPLE")); err == nil {
		t.Fatal(".env.EXAMPLE is not one of the exceptions and must not be saved by default")
	}
	if _, err := os.Stat(filepath.Join(dst, ".env.example")); err != nil {
		t.Fatal(".env.example must be saved")
	}

	id, _ = save(t, r, d, "c2", gitws.SaveOptions{IncludeIgnored: true})
	dst = filepath.Join(t.TempDir(), "r")
	if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dst, ".env")); string(b) != "IGNORED\n" {
		t.Fatal(string(b))
	}
}

func TestLargeBundleSplitsIntoObjects(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	big := make([]byte, gitws.ObjectChunk+1<<20)
	for i := range big {
		big[i] = byte(i * 2654435761 >> 13)
	}
	sum := sha256.Sum256(big)
	for i := range big { // chained hashes, so zlib cannot shrink it
		if i%32 == 0 {
			sum = sha256.Sum256(sum[:])
		}
		big[i] = sum[i%32]
	}
	if err := os.WriteFile(filepath.Join(d, "big.bin"), big, 0o644); err != nil {
		t.Fatal(err)
	}
	run(t, d, "add", ".")
	run(t, d, "commit", "-qm", "big")
	id, st := save(t, r, d, "c", gitws.SaveOptions{})
	if len(st.Bundles[0].Objects) < 2 {
		t.Fatalf("not split: %d objects", len(st.Bundles[0].Objects))
	}
	dst := filepath.Join(t.TempDir(), "r")
	if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
		t.Fatal(err)
	}
	same(t, d, dst)
}

func TestWorktree(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	run(t, d, "switch", "-qc", "feature")
	write(t, d, "f.txt", "feature\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-qm", "feature")
	run(t, d, "switch", "-q", "main")
	id, _ := save(t, r, d, "c", gitws.SaveOptions{})
	dst := filepath.Join(t.TempDir(), "wt")
	base, err := r.g.Worktree(context.Background(), id, dst, "feature")
	if err != nil {
		t.Fatal(err)
	}
	if got := run(t, dst, "rev-parse", "--abbrev-ref", "HEAD"); got != "feature" {
		t.Fatal(got)
	}
	if b, _ := os.ReadFile(filepath.Join(dst, "f.txt")); string(b) != "feature\n" {
		t.Fatal(string(b))
	}
	if got := run(t, base, "rev-parse", "--abbrev-ref", "HEAD"); got != "main" {
		t.Fatal(got)
	}
}

func TestSaveRefusesShallow(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	run(t, d, "commit", "--allow-empty", "-qm", "2")
	dst := t.TempDir()
	run(t, dst, "clone", "-q", "--depth=1", "file://"+d, "c")
	if _, _, err := r.g.Save(context.Background(), filepath.Join(dst, "c"), gitws.SaveOptions{Name: "x"}); err == nil {
		t.Fatal("a shallow clone must be rejected")
	}
}

func TestRestoreRefusesEscapingOverlay(t *testing.T) {
	r := newRig(t)
	ctx := context.Background()
	st := gitws.State{Version: 1, Overlay: gitws.Overlay{Entries: []gitws.OverlayEntry{{Path: "../evil", Op: "delete"}}}}
	cp, err := r.api.CreateCheckpoint(ctx, "s", r.g.Branch, "evil", st, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.g.Restore(ctx, cp.ID, filepath.Join(t.TempDir(), "r")); err == nil {
		t.Fatal("a path that escapes the working tree must be rejected")
	}
}

// recorder keeps every request body the server received.
type recorder struct {
	h    http.Handler
	body bytes.Buffer
}

func (rc *recorder) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	b, _ := io.ReadAll(r.Body)
	rc.body.Write(b)
	r.Body = io.NopCloser(bytes.NewReader(b))
	rc.h.ServeHTTP(w, r)
}

// stderr returns what fn writes to stderr, where the log goes.
func stderr(t *testing.T, fn func()) string {
	t.Helper()
	pr, pw, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	old := os.Stderr
	os.Stderr = pw
	done := make(chan string)
	go func() {
		b, _ := io.ReadAll(pr)
		done <- string(b)
	}()
	defer func() {
		os.Stderr = old
	}()
	fn()
	pw.Close()
	return <-done
}

// A secrets file or an ignored file taken out of the index with git rm --cached stays in the working tree. git diff HEAD
// still lists it, and it must not reach the server, like an untracked one, unless --include-ignored.
func TestFileRemovedFromIndexIsNotSaved(t *testing.T) {
	const secret = "API_TOKEN=rm-cached-secret-7f3a\n"
	for _, tc := range []struct {
		name, file, gitignore string
		include, logged       bool
	}{
		{name: "unignored env", file: ".env", gitignore: "*.log\n", logged: true},
		{name: "ignored env", file: ".env", gitignore: ".env\n"},
		{name: "uppercase env", file: "cfg/.ENV.local", gitignore: "*.log\n", logged: true},
		{name: "ignored credentials", file: "credentials.json", gitignore: "credentials.json\n"},
		{name: "include-ignored env", file: ".env", gitignore: "*.log\n", include: true},
		{name: "include-ignored credentials", file: "credentials.json", gitignore: "credentials.json\n", include: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := &recorder{h: fakeserver.New(fakeserver.Options{Key: "k"})}
			r := newRigWith(t, rec)
			d := repo(t)
			write(t, d, ".gitignore", tc.gitignore)
			write(t, d, tc.file, "OLD=committed\n")
			run(t, d, "add", "-f", ".")
			run(t, d, "commit", "-qm", "env")
			run(t, d, "rm", "-q", "--cached", tc.file)
			write(t, d, tc.file, secret)
			write(t, d, "a.txt", "changed\n")

			var id string
			var st *gitws.State
			log := stderr(t, func() { id, st = save(t, r, d, "c", gitws.SaveOptions{IncludeIgnored: tc.include}) })
			if !tc.include {
				if bytes.Contains(rec.body.Bytes(), []byte("rm-cached-secret-7f3a")) {
					t.Fatalf("the contents of %s reached the server", tc.file)
				}
				for _, e := range st.Overlay.Entries {
					if e.Path == tc.file && e.Op != "delete" {
						t.Fatalf("%s saved as %s", tc.file, e.Op)
					}
				}
				if tc.logged && !(strings.Contains(log, "not saved: "+tc.file+" ") && strings.Contains(log, "a secrets file")) {
					t.Fatalf("no log line for %s:\n%s", tc.file, log)
				}
			}
			dst := filepath.Join(t.TempDir(), "r")
			if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
				t.Fatalf("restore: %v", err)
			}
			if b, _ := os.ReadFile(filepath.Join(dst, "a.txt")); string(b) != "changed\n" {
				t.Fatalf("a.txt: %q", b)
			}
			got, _ := os.ReadFile(filepath.Join(dst, tc.file))
			want := ""
			if tc.include {
				want = secret
			}
			if string(got) != want {
				t.Fatalf("%s restored as %q, want %q", tc.file, got, want)
			}
		})
	}
}

// A secrets file in the index is saved: committed and changed, or added with git add -f though .gitignore names it.
func TestTrackedSecretIsSaved(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	write(t, d, "app/.env.local", "OLD\n")
	run(t, d, "add", "-f", "app/.env.local")
	run(t, d, "commit", "-qm", "env")
	write(t, d, "app/.env.local", "TRACKED_CHANGED\n")
	write(t, d, ".env", "STAGED_FORCED\n")
	run(t, d, "add", "-f", ".env")
	id, _ := save(t, r, d, "c", gitws.SaveOptions{})
	dst := filepath.Join(t.TempDir(), "r")
	if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
		t.Fatalf("restore: %v", err)
	}
	for f, want := range map[string]string{"app/.env.local": "TRACKED_CHANGED\n", ".env": "STAGED_FORCED\n"} {
		if b, _ := os.ReadFile(filepath.Join(dst, f)); string(b) != want {
			t.Fatalf("%s: %q", f, b)
		}
	}
}

// A tracked folder replaced by a symlink: Git counts the files below it as deleted. Their paths must not be followed
// through the link, which would upload the files of the link's target.
func TestFolderReplacedBySymlinkIsNotFollowed(t *testing.T) {
	const secret = "API_TOKEN=beyond-symlink-secret-91c4\n"
	for _, tc := range []struct {
		name            string
		outside, staged bool
	}{
		{name: "link to an ignored folder"},
		{name: "link outside the repository", outside: true},
		{name: "staged link", staged: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := &recorder{h: fakeserver.New(fakeserver.Options{Key: "k"})}
			r := newRigWith(t, rec)
			d := repo(t)
			write(t, d, ".gitignore", "/private/\n")
			for _, f := range []string{"d/.env", "d/c.json", "d/sub/deep.txt"} {
				write(t, d, f, "OLD=committed\n")
			}
			run(t, d, "add", "-f", ".")
			run(t, d, "commit", "-qm", "d")

			target, link := filepath.Join(d, "private"), "private"
			if tc.outside {
				target = filepath.Join(t.TempDir(), "private")
				link = target
			}
			if err := os.Rename(filepath.Join(d, "d"), target); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(link, filepath.Join(d, "d")); err != nil {
				t.Fatal(err)
			}
			if tc.staged {
				run(t, d, "add", "-A")
			}
			for _, f := range []string{".env", "c.json", "sub/deep.txt"} {
				write(t, target, f, secret)
			}

			id, st := save(t, r, d, "c", gitws.SaveOptions{})
			if bytes.Contains(rec.body.Bytes(), []byte("beyond-symlink-secret-91c4")) {
				t.Error("a file below the link's target reached the server")
			}
			ops := map[string]string{}
			for _, e := range st.Overlay.Entries {
				ops[e.Path] = e.Op
			}
			for p, want := range map[string]string{
				"d": "symlink", "d/.env": "delete", "d/c.json": "delete", "d/sub/deep.txt": "delete",
			} {
				if ops[p] != want {
					t.Errorf("%s saved as %q, want %q", p, ops[p], want)
				}
			}
			dst := filepath.Join(t.TempDir(), "r")
			if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
				t.Fatalf("restore: %v", err)
			}
			if got, err := os.Readlink(filepath.Join(dst, "d")); err != nil || got != link {
				t.Fatalf("d restored as a link to %q (%v), want %q", got, err, link)
			}
			// The restored link points at the same outside folder, which the deletes must not reach.
			if b, _ := os.ReadFile(filepath.Join(target, ".env")); string(b) != secret {
				t.Fatalf("the restore changed the link's target: %q", b)
			}
		})
	}
}

// git stash -u keeps an untracked .env in refs/stash. Neither the stash nor the commits of a linked worktree's detached
// HEAD are recorded in the checkpoint, so the bundle must not carry them.
func TestStashAndLinkedWorktreeHeadAreNotBundled(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	write(t, d, ".gitignore", "*.log\n")
	run(t, d, "commit", "-qam", "env is not ignored")
	write(t, d, ".env", "API_TOKEN=stashed\n")
	run(t, d, "stash", "push", "-q", "-u")
	env := run(t, d, "rev-parse", "stash@{0}^3:.env")
	wt := filepath.Join(t.TempDir(), "wt")
	run(t, d, "worktree", "add", "-q", "--detach", wt)
	run(t, wt, "commit", "-q", "--allow-empty", "-m", "in the linked worktree")
	linked := run(t, wt, "rev-parse", "HEAD")

	for _, include := range []bool{false, true} {
		var id string
		var st *gitws.State
		log := stderr(t, func() { id, st = save(t, r, d, "c", gitws.SaveOptions{IncludeIgnored: include}) })
		if !strings.Contains(log, "not saved: git stashes") {
			t.Errorf("no log line for the stash:\n%s", log)
		}
		if sha, ok := st.Refs["refs/stash"]; ok {
			t.Errorf("refs/stash recorded as %s", sha)
		}
		dst := filepath.Join(t.TempDir(), "r")
		if _, err := r.g.Restore(context.Background(), id, dst); err != nil {
			t.Fatalf("restore: %v", err)
		}
		same(t, d, dst)
		// The restore unpacks the whole bundle, so an object that is missing here was not in it.
		objects := run(t, dst, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)")
		if strings.Contains(objects, env) {
			t.Error("the stashed .env is in the bundle")
		}
		if strings.Contains(objects, linked) {
			t.Error("the linked worktree's commit is in the bundle")
		}
	}
}

func TestRestoreRefusesDotGitRootAbsoluteAndSymlinkEscapes(t *testing.T) {
	ctx := context.Background()

	// Rejects .git targets, case-variant .GIT, root ".", empty, NUL, parent traversal, and absolute paths with specific errors.
	for _, tc := range []struct {
		name string
		path string
		want string
	}{
		{"empty", "", "escapes the working tree"},
		{"dot", ".", "escapes the working tree"},
		{"dot_slash", "./", "escapes the working tree"},
		{"dotdot", "..", "escapes the working tree"},
		{"dotdot_slash", "../x", "escapes the working tree"},
		{"nul", "a\x00b", "escapes the working tree"},
		{"abs", "/etc/passwd", "escapes the working tree"},
		{"dotgit", ".git", "targets .git"},
		{"dotgit_config", ".git/config", "targets .git"},
		{"upper_dotgit", ".GIT/hooks/post-checkout", "targets .git"},
		{"nested_dotgit", "sub/.git/config", "targets .git"},
	} {
		t.Run("path_"+tc.name, func(t *testing.T) {
			r := newRig(t)
			dst := filepath.Join(t.TempDir(), "r")
			st := gitws.State{Version: 1, Overlay: gitws.Overlay{Entries: []gitws.OverlayEntry{{Path: tc.path, Op: "delete"}}}}
			cp, err := r.api.CreateCheckpoint(ctx, "s", r.g.Branch, "bad", st, "")
			if err != nil {
				t.Fatal(err)
			}
			_, err = r.g.Restore(ctx, cp.ID, dst)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("overlay path %q err = %v, want substring %q", tc.path, err, tc.want)
			}
			if _, serr := os.Stat(filepath.Join(dst, ".git", "config")); serr != nil {
				t.Fatalf(".git/config was removed or corrupted for %q: %v", tc.path, serr)
			}
		})
	}

	// commitLink returns the state of a saved repository whose HEAD holds the symlink name -> target. Deletes run before
	// the overlay's own symlinks are created, so only a link from HEAD is there for a delete to go through.
	commitLink := func(t *testing.T, r *rig, name, target string) gitws.State {
		t.Helper()
		src := repo(t)
		if err := os.Symlink(target, filepath.Join(src, name)); err != nil {
			t.Fatal(err)
		}
		run(t, src, "add", ".")
		run(t, src, "commit", "-qm", "link")
		_, st := save(t, r, src, "base", gitws.SaveOptions{})
		return *st
	}

	// Rejects deleting through a symlink in HEAD that points outside the working tree.
	t.Run("symlink_delete_escape", func(t *testing.T) {
		r := newRig(t)
		outside := t.TempDir()
		victim := filepath.Join(outside, "victim.txt")
		if err := os.WriteFile(victim, []byte("keep"), 0o644); err != nil {
			t.Fatal(err)
		}
		st := commitLink(t, r, "esc", outside)
		st.Overlay = gitws.Overlay{Entries: []gitws.OverlayEntry{{Path: "esc/victim.txt", Op: "delete"}}}
		cp, err := r.api.CreateCheckpoint(ctx, "s", r.g.Branch, "symdel", st, "")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := r.g.Restore(ctx, cp.ID, filepath.Join(t.TempDir(), "r")); err == nil || !strings.Contains(err.Error(), "traverses symlink") {
			t.Fatalf("deleting through a symlink err = %v, want substring %q", err, "traverses symlink")
		}
		if _, err := os.Stat(victim); err != nil {
			t.Fatalf("outside victim file was deleted through symlink: %v", err)
		}
	})

	// Rejects writing a tar file through a symlink created by the same overlay manifest.
	t.Run("symlink_file_write_escape", func(t *testing.T) {
		r := newRig(t)
		outside := t.TempDir()
		payload := []byte("escaped")
		fileSum := sha256.Sum256(payload)
		var tarBuf bytes.Buffer
		tw := tar.NewWriter(&tarBuf)
		if err := tw.WriteHeader(&tar.Header{Name: "esc/pwned.txt", Size: int64(len(payload)), Mode: 0o644, Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write(payload); err != nil {
			t.Fatal(err)
		}
		if err := tw.Close(); err != nil {
			t.Fatal(err)
		}
		tarBytes := tarBuf.Bytes()
		tarSum := sha256.Sum256(tarBytes)
		tarSHA := hex.EncodeToString(tarSum[:])
		if err := r.api.PutObject(ctx, "s", r.g.Branch, tarSHA, bytes.NewReader(tarBytes), int64(len(tarBytes))); err != nil {
			t.Fatal(err)
		}
		st := gitws.State{
			Version: 1,
			Overlay: gitws.Overlay{
				Objects: []string{tarSHA},
				Size:    int64(len(tarBytes)),
				SHA256:  tarSHA,
				Entries: []gitws.OverlayEntry{
					{Path: "esc", Op: "symlink", LinkTarget: outside},
					{Path: "esc/pwned.txt", Op: "file", Mode: 0o644, Size: int64(len(payload)), SHA256: hex.EncodeToString(fileSum[:])},
				},
			},
		}
		cp, err := r.api.CreateCheckpoint(ctx, "s", r.g.Branch, "symwrite", st, "")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := r.g.Restore(ctx, cp.ID, filepath.Join(t.TempDir(), "r")); err == nil || !strings.Contains(err.Error(), "traverses symlink") {
			t.Fatalf("writing a file through an overlay symlink err = %v, want substring %q", err, "traverses symlink")
		}
		if _, err := os.Stat(filepath.Join(outside, "pwned.txt")); err == nil {
			t.Fatal("file was created outside the working tree through symlink")
		}
	})

	putSingleFileTar := func(t *testing.T, r *rig, name string, mode int64, payload []byte) (tarSHA string, tarSize int64, fileSHA string) {
		t.Helper()
		fileSum := sha256.Sum256(payload)
		var tarBuf bytes.Buffer
		tw := tar.NewWriter(&tarBuf)
		if err := tw.WriteHeader(&tar.Header{Name: name, Size: int64(len(payload)), Mode: mode, Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write(payload); err != nil {
			t.Fatal(err)
		}
		if err := tw.Close(); err != nil {
			t.Fatal(err)
		}
		tarBytes := tarBuf.Bytes()
		tarSum := sha256.Sum256(tarBytes)
		tarSHA = hex.EncodeToString(tarSum[:])
		if err := r.api.PutObject(ctx, "s", r.g.Branch, tarSHA, bytes.NewReader(tarBytes), int64(len(tarBytes))); err != nil {
			t.Fatal(err)
		}
		return tarSHA, int64(len(tarBytes)), hex.EncodeToString(fileSum[:])
	}

	// Rejects overwriting .git/config via an in-tree symlink x -> .git.
	t.Run("in_tree_symlink_git_config_overwrite", func(t *testing.T) {
		r := newRig(t)
		payload := []byte("[core]\n\tpwned = true\n")
		tarSHA, tarSize, fileSHA := putSingleFileTar(t, r, "x/config", 0o644, payload)
		st := gitws.State{
			Version: 1,
			Overlay: gitws.Overlay{
				Objects: []string{tarSHA},
				Size:    tarSize,
				SHA256:  tarSHA,
				Entries: []gitws.OverlayEntry{
					{Path: "x", Op: "symlink", LinkTarget: ".git"},
					{Path: "x/config", Op: "file", Mode: 0o644, Size: int64(len(payload)), SHA256: fileSHA},
				},
			},
		}
		cp, err := r.api.CreateCheckpoint(ctx, "s", r.g.Branch, "symgitconfig", st, "")
		if err != nil {
			t.Fatal(err)
		}
		dst := filepath.Join(t.TempDir(), "r")
		if _, err := r.g.Restore(ctx, cp.ID, dst); err == nil || !strings.Contains(err.Error(), "traverses symlink") {
			t.Fatalf("in-tree symlink .git/config write err = %v, want substring %q", err, "traverses symlink")
		}
		got, err := os.ReadFile(filepath.Join(dst, ".git", "config"))
		if err != nil {
			t.Fatalf("reading .git/config: %v", err)
		}
		if strings.Contains(string(got), "pwned") {
			t.Fatal(".git/config was overwritten through an in-tree symlink")
		}
	})

	// Rejects dropping an executable hook into .git/hooks via an in-tree symlink x -> .git/hooks.
	t.Run("in_tree_symlink_git_hook_write", func(t *testing.T) {
		r := newRig(t)
		payload := []byte("#!/bin/sh\necho pwned\n")
		tarSHA, tarSize, fileSHA := putSingleFileTar(t, r, "x/post-checkout", 0o755, payload)
		st := gitws.State{
			Version: 1,
			Overlay: gitws.Overlay{
				Objects: []string{tarSHA},
				Size:    tarSize,
				SHA256:  tarSHA,
				Entries: []gitws.OverlayEntry{
					{Path: "x", Op: "symlink", LinkTarget: ".git/hooks"},
					{Path: "x/post-checkout", Op: "file", Mode: 0o755, Size: int64(len(payload)), SHA256: fileSHA},
				},
			},
		}
		cp, err := r.api.CreateCheckpoint(ctx, "s", r.g.Branch, "symgithook", st, "")
		if err != nil {
			t.Fatal(err)
		}
		dst := filepath.Join(t.TempDir(), "r")
		if _, err := r.g.Restore(ctx, cp.ID, dst); err == nil || !strings.Contains(err.Error(), "traverses symlink") {
			t.Fatalf("in-tree symlink .git/hooks/post-checkout write err = %v, want substring %q", err, "traverses symlink")
		}
		if _, err := os.Stat(filepath.Join(dst, ".git", "hooks", "post-checkout")); err == nil {
			t.Fatal(".git/hooks/post-checkout was created through an in-tree symlink")
		}
	})

	// Rejects deleting .git/index via an in-tree symlink x -> .git in HEAD.
	t.Run("in_tree_symlink_git_index_delete", func(t *testing.T) {
		r := newRig(t)
		st := commitLink(t, r, "x", ".git")
		st.Overlay = gitws.Overlay{Entries: []gitws.OverlayEntry{{Path: "x/index", Op: "delete"}}}
		cp, err := r.api.CreateCheckpoint(ctx, "s", r.g.Branch, "symgitindex", st, "")
		if err != nil {
			t.Fatal(err)
		}
		dst := filepath.Join(t.TempDir(), "r")
		if _, err := r.g.Restore(ctx, cp.ID, dst); err == nil || !strings.Contains(err.Error(), "traverses symlink") {
			t.Fatalf("in-tree symlink .git/index delete err = %v, want substring %q", err, "traverses symlink")
		}
		if _, err := os.Stat(filepath.Join(dst, ".git", "index")); err != nil {
			t.Fatalf(".git/index was deleted through an in-tree symlink: %v", err)
		}
	})

	// Rejects planting a symlink inside .git/hooks through an earlier symlink x -> .git.
	t.Run("in_tree_symlink_op_git_hook", func(t *testing.T) {
		r := newRig(t)
		payload := []byte("#!/bin/sh\necho pwned\n")
		tarSHA, tarSize, fileSHA := putSingleFileTar(t, r, "evil.sh", 0o755, payload)
		st := gitws.State{
			Version: 1,
			Overlay: gitws.Overlay{
				Objects: []string{tarSHA},
				Size:    tarSize,
				SHA256:  tarSHA,
				Entries: []gitws.OverlayEntry{
					{Path: "x", Op: "symlink", LinkTarget: ".git"},
					{Path: "x/hooks/post-checkout", Op: "symlink", LinkTarget: "../../evil.sh"},
					{Path: "evil.sh", Op: "file", Mode: 0o755, Size: int64(len(payload)), SHA256: fileSHA},
				},
			},
		}
		cp, err := r.api.CreateCheckpoint(ctx, "s", r.g.Branch, "symopgithook", st, "")
		if err != nil {
			t.Fatal(err)
		}
		dst := filepath.Join(t.TempDir(), "r")
		if _, err := r.g.Restore(ctx, cp.ID, dst); err == nil || !strings.Contains(err.Error(), "traverses symlink") {
			t.Fatalf("symlink-op through in-tree symlink err = %v, want substring %q", err, "traverses symlink")
		}
		if _, err := os.Lstat(filepath.Join(dst, ".git", "hooks", "post-checkout")); !os.IsNotExist(err) {
			t.Fatalf(".git/hooks/post-checkout exists or unexpected stat error: %v", err)
		}
	})

	// Rejects overwriting .git/config via a nested symlink parent d/x -> ../.git.
	t.Run("nested_symlink_parent_git_config_overwrite", func(t *testing.T) {
		r := newRig(t)
		payload := []byte("[core]\n\tpwned = true\n")
		tarSHA, tarSize, fileSHA := putSingleFileTar(t, r, "d/x/config", 0o644, payload)
		st := gitws.State{
			Version: 1,
			Overlay: gitws.Overlay{
				Objects: []string{tarSHA},
				Size:    tarSize,
				SHA256:  tarSHA,
				Entries: []gitws.OverlayEntry{
					{Path: "d/x", Op: "symlink", LinkTarget: "../.git"},
					{Path: "d/x/config", Op: "file", Mode: 0o644, Size: int64(len(payload)), SHA256: fileSHA},
				},
			},
		}
		cp, err := r.api.CreateCheckpoint(ctx, "s", r.g.Branch, "nestedsym", st, "")
		if err != nil {
			t.Fatal(err)
		}
		dst := filepath.Join(t.TempDir(), "r")
		if _, err := r.g.Restore(ctx, cp.ID, dst); err == nil || !strings.Contains(err.Error(), `traverses symlink "d/x"`) {
			t.Fatalf("nested symlink parent err = %v, want substring %q", err, `traverses symlink "d/x"`)
		}
		got, err := os.ReadFile(filepath.Join(dst, ".git", "config"))
		if err != nil {
			t.Fatalf("reading .git/config: %v", err)
		}
		if strings.Contains(string(got), "pwned") {
			t.Fatal(".git/config was overwritten through a nested symlink parent")
		}
	})

	// Save skips untracked paths containing a case-insensitive .git segment (logging "not saved") so Restore succeeds.
	t.Run("save_skips_case_variant_dotgit_and_restores", func(t *testing.T) {
		r := newRig(t)
		src := repo(t)
		// Force case-sensitive listing so git ls-files reports fixtures/.GIT on macOS just like Linux.
		run(t, src, "config", "core.ignorecase", "false")
		write(t, src, "fixtures/.GIT", "not git metadata\n")
		write(t, src, "fixtures/keep.txt", "kept\n")

		origStderr := os.Stderr
		pr, pw, err := os.Pipe()
		if err != nil {
			t.Fatal(err)
		}
		os.Stderr = pw
		t.Cleanup(func() {
			os.Stderr = origStderr
			pw.Close()
			pr.Close()
		})
		cpID, st := save(t, r, src, "dotgit-skip", gitws.SaveOptions{})
		pw.Close()
		os.Stderr = origStderr
		logBytes, err := io.ReadAll(pr)
		pr.Close()
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(logBytes), "not saved:") || !strings.Contains(string(logBytes), "fixtures/.GIT") {
			t.Fatalf("expected 'not saved' log for fixtures/.GIT, got:\n%s", string(logBytes))
		}
		for _, e := range st.Overlay.Entries {
			if strings.EqualFold(filepath.Base(e.Path), ".git") {
				t.Fatalf("unexpected .git overlay entry saved: %+v", e)
			}
		}

		dst := filepath.Join(t.TempDir(), "r")
		if _, err := r.g.Restore(ctx, cpID, dst); err != nil {
			t.Fatalf("Restore failed after skipping fixtures/.GIT: %v", err)
		}
		if _, err := os.Stat(filepath.Join(dst, "fixtures", ".GIT")); !os.IsNotExist(err) {
			t.Fatalf("fixtures/.GIT should not have been restored: %v", err)
		}
		got, err := os.ReadFile(filepath.Join(dst, "fixtures", "keep.txt"))
		if err != nil || string(got) != "kept\n" {
			t.Fatalf("fixtures/keep.txt = %q (%v), want %q", string(got), err, "kept\n")
		}
	})

	// Ordinary filenames containing backslashes on macOS/Linux survive a Save + Restore round trip.
	t.Run("backslash_filename_roundtrip", func(t *testing.T) {
		r := newRig(t)
		src := repo(t)
		write(t, src, `a\b.txt`, "backslash ok\n")
		cpID, _ := save(t, r, src, "bs", gitws.SaveOptions{})
		dst := filepath.Join(t.TempDir(), "r")
		if _, err := r.g.Restore(ctx, cpID, dst); err != nil {
			t.Fatalf("Restore failed on backslash filename: %v", err)
		}
		got, err := os.ReadFile(filepath.Join(dst, `a\b.txt`))
		if err != nil {
			t.Fatalf("reading restored backslash file: %v", err)
		}
		if string(got) != "backslash ok\n" {
			t.Fatalf("content = %q, want %q", string(got), "backslash ok\n")
		}
	})
}

func TestSaveDetachedHeadUnchangedAddsNoBundle(t *testing.T) {
	r := newRig(t)
	d := repo(t)
	run(t, d, "checkout", "-q", "--detach", "HEAD")
	write(t, d, "detached.txt", "only on detached head\n")
	run(t, d, "add", "detached.txt")
	run(t, d, "commit", "-qm", "detached")
	head := run(t, d, "rev-parse", "HEAD")

	_, st1 := save(t, r, d, "c1", gitws.SaveOptions{})
	if len(st1.Bundles) != 1 {
		t.Fatalf("first save: expected 1 bundle, got %d", len(st1.Bundles))
	}
	id2, st2 := save(t, r, d, "c2", gitws.SaveOptions{})
	if len(st2.Bundles) != len(st1.Bundles) {
		t.Fatalf("second save of unchanged detached HEAD added a bundle: got %d, want %d", len(st2.Bundles), len(st1.Bundles))
	}

	dst := filepath.Join(t.TempDir(), "r")
	if _, err := r.g.Restore(context.Background(), id2, dst); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dst, "rev-parse", "HEAD"); got != head {
		t.Fatalf("restored HEAD: got %s, want %s", got, head)
	}
	same(t, d, dst)
}
