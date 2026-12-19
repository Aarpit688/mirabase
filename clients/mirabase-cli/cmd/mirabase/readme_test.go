package main

import (
	"errors"
	"io/fs"
	"os"
	"strings"
	"testing"
)

// The Commands section of the README is what a reader scans for what the CLI can do. The completion table is kept in
// step with the usage text by TestCompletionTableMatchesUsage; this test keeps the README in step with the table, so a
// new command cannot ship without a mention there.
func TestReadmeCommandsListEveryCommand(t *testing.T) {
	readme, err := os.ReadFile("../../README.md")
	if errors.Is(err, fs.ErrNotExist) {
		// The acceptance run copies only the compiled test binary into a container; the README is not there.
		t.Skip("README.md not found: the test binary runs outside the module")
	}
	if err != nil {
		t.Fatal(err)
	}
	section := string(readme)
	start := strings.Index(section, "\n## Commands\n")
	if start < 0 {
		t.Fatal("README.md has no ## Commands section")
	}
	section = section[start+len("\n## Commands\n"):]
	if end := strings.Index(section, "\n## "); end >= 0 {
		section = section[:end]
	}
	for _, name := range commandNames(nil) {
		if !strings.Contains(section, "`mirabase "+name+"`") &&
			!strings.Contains(section, "`mirabase "+name+" ") &&
			!strings.Contains(section, "`mirabase "+name+"|") {
			t.Errorf("the Commands section of README.md does not mention `mirabase %s`", name)
		}
	}
}
