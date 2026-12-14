package pathkey

import (
	"strings"
	"testing"

	"golang.org/x/text/unicode/norm"
)

// Sync must preserve the spelling of a file even when two spellings share a comparison key.
func FuzzSyncPath(f *testing.F) {
	f.Add("/", "README.md")
	f.Add("/项目/笔记", "cafe\u0301.md")
	f.Add("/Design notes", "Ｒｅｖｉｅｗ 📁.txt")
	f.Add(strings.Repeat("/d", MaxDepth), "notes.md")
	segment := strings.Repeat("a", MaxNameBytes)
	dir := strings.Repeat("/"+segment, MaxPathBytes/(1+MaxNameBytes)-1)
	f.Add(dir, segment)
	f.Add(dir+"/x", segment)

	f.Fuzz(func(t *testing.T, dir, name string) {
		if len(dir) > MaxPathBytes || len(name) > MaxNameBytes || Validate(dir) != nil || ValidateName(name) != nil {
			return
		}
		p := Join(dir, name)
		if len(p) > MaxPathBytes || strings.Count(p, "/") > MaxDepth {
			if Validate(p) == nil {
				t.Fatal("joined path exceeds the byte or depth limit")
			}
			return
		}
		if err := Validate(p); err != nil {
			t.Fatalf("valid directory and name produced an invalid path %q: %v", p, err)
		}
		if parent, base := Split(p); parent != dir || base != name || !Within(p, dir) {
			t.Fatalf("joining %q and %q gave %q, split into %q and %q", dir, name, p, parent, base)
		}
		if Key(name) != Key(norm.NFC.String(name)) {
			t.Fatalf("canonical Unicode spellings of %q have different comparison keys", name)
		}
	})
}
