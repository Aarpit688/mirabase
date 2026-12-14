package mirabase

import (
	"net/url"
	"strings"
	"testing"
)

func FuzzEncodeComponent(f *testing.F) {
	for _, s := range []string{"", "ext:user 42/x", "项目/会议 纪要.md", "C++ 100%", "a?b=c&d#e", "-_.!~*'()"} {
		f.Add(s)
	}
	// JavaScript's encodeURIComponent differs from query escaping on spaces and these five punctuation marks.
	component := strings.NewReplacer("+", "%20", "%21", "!", "%27", "'", "%28", "(", "%29", ")", "%2A", "*")
	f.Fuzz(func(t *testing.T, s string) {
		if len(s) > 4096 {
			return
		}
		encoded := encodeComponent(s)
		if want := component.Replace(url.QueryEscape(s)); encoded != want {
			t.Fatalf("encodeComponent(%q) = %q, want %q", s, encoded, want)
		}
		if got, err := url.PathUnescape(encoded); err != nil || got != s {
			t.Fatalf("path component %q decoded to %q, want %q: %v", encoded, got, s, err)
		}
	})
}
