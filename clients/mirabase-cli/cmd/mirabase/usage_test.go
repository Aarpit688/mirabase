package main

import (
	"strings"
	"testing"
)

// The sync and mount help say how <dir> maps to the Space and that main changes only on merge.
func TestWorkspaceUsageExplainsRootAndMerge(t *testing.T) {
	for name, usage := range map[string]string{"sync": syncUsage, "mount": mountUsage} {
		flat := strings.Join(strings.Fields(usage), " ")
		for _, want := range []string{
			"<dir> is the root (/) of the Space: <dir>/a/b.md is /a/b.md.",
			"Changes go to the branch; main changes only after mirabase branch merge.",
		} {
			if !strings.Contains(flat, want) {
				t.Errorf("%s usage lacks %q:\n%s", name, want, usage)
			}
		}
		for i, line := range strings.Split(usage, "\n") {
			if len(line) > 120 {
				t.Errorf("%s usage line %d is %d characters", name, i+1, len(line))
			}
		}
	}
}
