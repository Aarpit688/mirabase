package workspace

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/journal"
	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/logx"
)

// Accepted reports whether the write of p with this journal number is the last one from here the server accepted. It
// also answers for the writes of an earlier process and of drain.
func (w *Workspace) Accepted(p string, seq uint64) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if seq == 0 {
		return false
	}
	if rec := w.state.Own[w.serverPathLocked(p)]; rec != nil && rec.Seq == seq {
		return true
	}
	// The server can show the path under another spelling since; journal numbers are never reused.
	for _, rec := range w.state.Own {
		if rec.Seq == seq {
			return true
		}
	}
	return false
}

// LastAccepted returns the sha256 of the last content of p the server accepted from here, or "".
func (w *Workspace) LastAccepted(p string) string {
	w.mu.Lock()
	defer w.mu.Unlock()
	if rec := w.state.Own[w.serverPathLocked(p)]; rec != nil {
		return rec.SHA
	}
	return ""
}

// ForgetRefused makes the tree what the server has again after it refused writes, so that sync does not take its own
// refused content for the server's. It reports false while writes are still queued: the tree then stays as it is.
func (w *Workspace) ForgetRefused(ctx context.Context) (bool, error) {
	w.mu.Lock()
	refused, queued := w.refused, len(w.queue)
	w.mu.Unlock()
	if !refused || queued > 0 {
		return !refused, nil
	}
	// Change events wait until the listing is in the tree: one applied before it would be undone by it.
	w.feedMu.Lock()
	defer w.feedMu.Unlock()
	nodes, _, err := w.api.ListTree(ctx, w.space, w.brch)
	if err != nil {
		return false, err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if len(w.queue) > 0 {
		return false, nil
	}
	var drop []*Node
	var walk func(n *Node)
	walk = func(n *Node) {
		for _, k := range n.kids {
			switch {
			case k.virtual:
			case k.local():
				drop = append(drop, k)
			case k.Kind == KindDir:
				walk(k)
			}
		}
	}
	walk(w.root)
	for _, n := range drop {
		w.removeLocked(n)
	}
	// Only what the refused writes changed is taken from the listing. The change feed keeps the rest current, and the
	// listing has no ETag for a file unchanged since main: merging it would download each of those again.
	for i := range nodes {
		tn := &nodes[i]
		if n := w.lookupLocked(tn.Path); !isReserved(tn.Path) && (n == nil || !n.Remote) {
			w.upsertLocked(tn)
		}
	}
	w.refused = false
	return true, nil
}

// DropFailures removes the refused writes drop selects from drain's report.
func (w *Workspace) DropFailures(drop func(journal.Failure) bool) {
	w.mu.Lock()
	failed := w.failed
	w.mu.Unlock()
	if failed == 0 {
		return
	}
	dropped, err := w.j.DropFailures(drop)
	if err != nil {
		logx.Printf("writing the failure list failed: %v", err)
	}
	for _, f := range dropped {
		if f.Op.SHA256 != "" {
			w.store.Unpin(f.Op.SHA256)
		}
	}
	w.mu.Lock()
	w.failed = max(0, w.failed-len(dropped))
	w.mu.Unlock()
}

// NotSynced is a local path sync could not bring together with the server, and why.
type NotSynced struct {
	Path   string `json:"path"`
	Reason string `json:"reason"`
}

func notSyncedPath(stateDir string) string { return filepath.Join(stateDir, "not-synced.json") }

// SaveNotSynced replaces the list drain reports, also after a restart.
func (w *Workspace) SaveNotSynced(list []NotSynced) error {
	p := notSyncedPath(w.cfg.StateDir)
	if len(list) == 0 {
		if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	b, err := json.Marshal(list)
	if err != nil {
		return err
	}
	if have, err := os.ReadFile(p); err == nil && bytes.Equal(have, b) {
		return nil
	}
	return atomicWrite(p, b)
}

// ReadNotSynced reads the list the last scan left.
func ReadNotSynced(stateDir string) ([]NotSynced, error) {
	b, err := os.ReadFile(notSyncedPath(stateDir))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out []NotSynced
	return out, json.Unmarshal(b, &out)
}
