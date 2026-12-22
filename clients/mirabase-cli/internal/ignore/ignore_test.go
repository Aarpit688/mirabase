package ignore

import (
	"strings"
	"testing"
)

func TestDefaults(t *testing.T) {
	m := New("")
	for _, c := range []struct {
		p     string
		dir   bool
		known bool
		want  bool
	}{
		{"/.git", true, true, true},
		{"/.git", false, false, true}, // a worktree's .git is a pointer file; it matches when the type is unknown
		{"/a/.git/config", false, true, true},
		{"/node_modules/x/y.js", false, true, true},
		{"/pkg/node_modules", true, true, true},
		{"/.venv/bin/python", false, true, true},
		{"/src/__pycache__/m.pyc", false, true, true},
		{"/a/.DS_Store", false, true, true},
		{"/src/main.go", false, true, false},
		{"/node_modules.txt", false, true, false},
		{"/.gitignore", false, true, false},
		// pull's record of what it downloaded is local bookkeeping: sync and mount never upload it.
		{"/.mirabase-pull.json", false, true, true},
		{"/notes/.mirabase-pull.json", false, true, true},
		{"/.mirabase-pull.json.md", false, true, false},
		{"/notes/.mirabase-pull-0a1b2c3d4e5f.tmp", false, true, true},
		{"/.mirabase-pull-notes.md", false, true, false},
		// A notes vault: the app's own state and trash are not notes.
		{"/vault/.obsidian/workspace.json", false, true, true},
		{"/vault/.obsidian", true, true, true},
		{"/vault/.trash/old.md", false, true, true},
		{"/vault/obsidian-tips.md", false, true, false},
		// Temporary, swap, lock and backup files of editors and office programs.
		{"/notes/draft.md.tmp", false, true, true},
		{"/notes/export.temp", false, true, true},
		{"/notes/.plan.md.swp", false, true, true},
		{"/notes/plan.md~", false, true, true},
		{"/notes/.#plan.md", false, true, true},
		{"/reports/~$budget.xlsx", false, true, true},
		{"/reports/.~lock.budget.ods#", false, true, true},
		{"/photos/Thumbs.db", false, true, true},
		{"/photos/desktop.ini", false, true, true},
		{"/notes/template.md", false, true, false},
		{"/notes/tmp/plan.md", false, true, false},
		{"/reports/budget.xlsx", false, true, false},
	} {
		if got := m.Match(c.p, c.dir, c.known); got != c.want {
			t.Errorf("%s: got %v", c.p, got)
		}
	}
}

func TestUserRuleBringsADefaultBack(t *testing.T) {
	m := New("!.obsidian/\n!*.tmp\n")
	for p, want := range map[string]bool{
		"/vault/.obsidian/app.json": false,
		"/notes/draft.md.tmp":       false,
		"/vault/.trash/old.md":      true,
	} {
		if got := m.Match(p, false, true); got != want {
			t.Errorf("%s: got %v", p, got)
		}
	}
}

func TestUserRules(t *testing.T) {
	m := New("*.log\n/build/\n!keep.log\n!node_modules/\ndocs/**/draft.md\n")
	for p, want := range map[string]bool{
		"/a/b.log":             true,
		"/keep.log":            false,
		"/build/out":           true,
		"/src/build/out":       false,
		"/node_modules/a.js":   false,
		"/docs/x/y/draft.md":   true,
		"/docs/draft.md":       true,
		"/other/docs/draft.md": false,
	} {
		if got := m.Match(p, false, true); got != want {
			t.Errorf("%s: got %v", p, got)
		}
	}
}

func TestSecretsIgnoredByDefault(t *testing.T) {
	m := New("")
	for p, want := range map[string]bool{
		"/.env":                        true,
		"/app/.env.local":              true,
		"/.env.production":             true,
		"/.env.example":                false,
		"/app/.env.sample":             false,
		"/certs/server.pem":            true,
		"/talks/deck.key":              false, // Keynote
		"/home/id_ed25519":             true,
		"/home/id_ed25519.pub":         false,
		"/.npmrc":                      true,
		"/.aws/credentials":            true,
		"/gcp/service-account-ci.json": true,
		"/credentials.json":            true,
		"/infra/prod.tfvars":           true,
		"/notes/keys.md":               false,
		"/src/monkey.go":               false,
		"/environment.md":              false,
	} {
		if got := m.Match(p, false, true); got != want {
			t.Errorf("%s: got %v, want %v", p, got, want)
		}
	}
}

func TestSecretsOptIn(t *testing.T) {
	m := New("!.env\n!*.pem\n")
	for p, want := range map[string]bool{
		"/.env":            false,
		"/a/cert.pem":      false,
		"/.env.local":      true,
		"/.env.production": true,
	} {
		if got := m.Match(p, false, true); got != want {
			t.Errorf("%s: got %v, want %v", p, got, want)
		}
	}
}

func TestCharacterClassesAndTrailingSlash(t *testing.T) {
	m := New(strings.Join([]string{
		"foo[!0]bar",
		"bar[a/b]baz",
		"range[.-0]end",
		"[]a].txt",
		"x[!]a]y",
		"slash[/]only",
		"esc[a\\-z]",
		"[\\]]x",
		"star[\\*]",
		"q[\\!]r",
		"q[+-/]r",
		"span[/-/]only",
		"[![:digit:]]x",
		"neg[!a\\-z]x",
		"punct[[:punct:]]end",
		"graph[[:graph:]]end",
		"print[[:print:]]end",
		"mix[[:digit:]-z]end",
		"lead[]a[:digit:]]end",
		"hat[^0]bar",
		"negr[!a-c]x",
		"mid[a\\]b]x",
		"unclosed[ab",
	}, "\n") + "\n")
	for p, want := range map[string]bool{
		"/foo1bar":     true,
		"/foo0bar":     false,
		"/foo/bar":     false, // negated character class must not cross '/'
		"/barabaz":     true,
		"/bar/baz":     false, // positive character class must not match '/'
		"/range.end":   true,
		"/range0end":   true,
		"/range/end":   false, // range spanning '.'..'0' must not match '/'
		"/].txt":       true,  // leading ']' in character class
		"/a.txt":       true,
		"/b.txt":       false,
		"/xby":         true, // leading ']' after '!' in negated class
		"/x]y":         false,
		"/xay":         false,
		"/x/y":         false,
		"/slash/only":  false,
		"/esca":        true, // [a\-z] is {a, -, z}, not range \..z
		"/esc-":        true,
		"/escz":        true,
		"/escb":        false,
		"/escm":        false,
		"/esc\\":       false,
		"/]x":          true, // [\]]x matches literal ]x
		"/\\]x":        false,
		"/star*":       true, // [\*] matches literal * only
		"/star\\":      false,
		"/q!r":         true, // [\!] is literal !, not negated
		"/q\\r":        false,
		"/qxr":         false,
		"/q+r":         true, // [+-/] spans +, ,, -, . without /
		"/q,r":         true,
		"/q-r":         true,
		"/q.r":         true,
		"/q/r":         false,
		"/span/only":   false, // [/-/] matches nothing
		"/spanaonly":   false,
		"/ax":          true, // [![:digit:]]x matches non-digit + x, never a]x / ?]x / ]]x
		"/1x":          false,
		"/a]x":         false,
		"/?]x":         false,
		"/]]x":         false,
		"/negbx":       true, // [!a\-z]x excludes a, -, z (not range)
		"/neg-x":       false,
		"/negax":       false,
		"/negzx":       false,
		"/punct.end":   true, // [:punct:] matches '.' and '-' but never '/'
		"/punct-end":   true,
		"/punct/end":   false,
		"/graph.end":   true, // [:graph:] excludes '/' and space
		"/graph/end":   false,
		"/graph end":   false,
		"/print end":   true, // [:print:] includes space, excludes '/'
		"/print/end":   false,
		"/mix5end":     true, // [[:digit:]-z] treats '-' as literal, not range
		"/mix-end":     true,
		"/mixzend":     true,
		"/mixbend":     false,
		"/lead]end":    true, // leading ']' plus POSIX class
		"/leadaend":    true,
		"/lead7end":    true,
		"/leadbend":    false,
		"/hat1bar":     true, // '^' negates class and still excludes '/'
		"/hat0bar":     false,
		"/hat/bar":     false,
		"/negrdx":      true, // negated range [!a-c] excludes a..c and '/'
		"/negrax":      false,
		"/negrbx":      false,
		"/negrcx":      false,
		"/negr/x":      false,
		"/mid]x":       true, // escaped ']' in the middle of a class
		"/midax":       true,
		"/midbx":       true,
		"/mid\\x":      false,
		"/unclosed[ab": true, // unclosed '[' matches literally
		"/uncloseda":   false,
	} {
		if got := m.Match(p, false, true); got != want {
			t.Errorf("%s: got %v, want %v", p, got, want)
		}
	}

	// Trailing slashes on directory paths mark the path as a directory and honor both dir-only and negation rules.
	dirRule := New("foo/\n")
	if !dirRule.Match("/foo/", false, true) {
		t.Error("/foo/: expected trailing-slash path to match directory-only rule foo/")
	}
	negDir := New("*\n!foo/\n!foo/keep/\n")
	if negDir.Match("/foo/keep/", true, true) {
		t.Error("/foo/keep/: expected negated directory with trailing slash not to be ignored")
	}
	if !negDir.Match("/foo/drop/", true, true) {
		t.Error("/foo/drop/: expected non-negated directory with trailing slash to be ignored")
	}

	// Unknown POSIX class names (including empty [::]) drop the rule so it matches nothing, as git does.
	for _, tc := range []struct {
		rule  string
		paths []string
	}{
		{"[![:word:]]x", []string{"/a]x", "/ ]x", "/1]x", "/ax"}},
		{"[[:ascii:]]x", []string{"/ax", "/]x", "/a]x"}},
		{"[[:foo:]]x", []string{"/fx", "/ox", "/]x", "/f]x"}},
		{"[[::]]x", []string{"/:x", "/]x", "/:]x"}},
	} {
		um := New(tc.rule + "\n")
		for _, p := range tc.paths {
			if um.Match(p, false, true) {
				t.Errorf("rule %q unexpectedly matched %s", tc.rule, p)
			}
		}
	}

	// Escaped '[' or ':' inside a class must not turn into a POSIX class or fail to compile.
	for _, rule := range []string{`[\[:digit:]]x`, `[[\:digit:]]x`} {
		em := New(rule + "\n")
		for p, want := range map[string]bool{
			"/[]x": true,
			"/d]x": true,
			"/1x":  false,
			"/[x":  false,
		} {
			if got := em.Match(p, false, true); got != want {
				t.Errorf("rule %q on %s: got %v, want %v", rule, p, got, want)
			}
		}
	}
}
