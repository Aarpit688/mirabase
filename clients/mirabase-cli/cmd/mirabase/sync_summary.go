package main

import (
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/journal"
	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/syncer"
	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/workspace"
)

// syncSummary is what `sync --once` prints after the drain report, on stdout: what reached the branch, and the command
// that merges the branch into the main line when something changed. Writes the drain reports as failed are left out of
// the counts. The paths themselves are not listed: a directory of thousands of files would bury the report.
func syncSummary(st syncer.Stats, res workspace.DrainResult, m *workspace.Meta) []string {
	failed := map[string]bool{}
	for _, f := range res.Failed {
		failed[f.Op.Path] = true
		if f.Op.Kind == journal.OpRename && f.Op.To != "" {
			failed[f.Op.To] = true
		}
	}
	count := func(set map[string]bool) int {
		n := 0
		for p := range set {
			if !failed[p] {
				n++
			}
		}
		return n
	}
	uploaded, deleted := count(st.Uploaded), count(st.Deleted)
	parts := []string{
		fmt.Sprintf("%d uploaded", uploaded),
		fmt.Sprintf("%d unchanged (skipped)", len(st.Unchanged)),
		fmt.Sprintf("%d deleted", deleted),
		fmt.Sprintf("%d downloaded", len(st.Downloaded)),
	}
	if n := notSynced(st, res); n > 0 {
		parts = append(parts, fmt.Sprintf("%d not synced (see above)", n))
	}
	if len(res.Failed) > 0 {
		parts = append(parts, fmt.Sprintf("%d failed", len(res.Failed)))
	}
	lines := []string{"  summary: " + strings.Join(parts, ", ")}
	if uploaded+deleted == 0 {
		return append(lines, fmt.Sprintf("  the branch %s has no new changes from %s", m.Branch, m.Dir))
	}
	msg := "Sync " + filepath.Base(m.Dir)
	return append(lines,
		fmt.Sprintf("  the changes are on branch %s; the main line changes when you merge it:", m.Branch),
		fmt.Sprintf("    mirabase branch merge %s --message %s --space %s", shellQuote(m.Branch), shellQuote(msg), shellQuote(m.Space)),
	)
}

// notSynced counts the paths the drain report names as not synced.
func notSynced(st syncer.Stats, res workspace.DrainResult) int {
	n := len(res.NotSynced)
	for p := range st.Rejected {
		if !slices.ContainsFunc(res.NotSynced, func(x workspace.NotSynced) bool { return x.Path == p }) {
			n++
		}
	}
	return n
}

// shellQuote returns s as one POSIX shell word: unchanged when it has only safe characters, else in single quotes.
func shellQuote(s string) string {
	if s != "" && strings.IndexFunc(s, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || strings.ContainsRune("-_.:/@%+=,", r))
	}) < 0 {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}
