package connect

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

const sentinelKey = "mb_test_SENTINEL_KEY_VALUE"

type rig struct {
	t   *testing.T
	env Env
}

func setup(t *testing.T) *rig {
	t.Helper()
	r := &rig{t: t}
	vars := map[string]string{DefaultKeyEnv: sentinelKey}
	r.env = Env{
		Home: filepath.Join(t.TempDir(), "home"), GOOS: "linux", Cwd: filepath.Join(t.TempDir(), "project"),
		Getenv: func(k string) string { return vars[k] },
	}
	os.MkdirAll(r.env.Home, 0o755)
	os.MkdirAll(r.env.Cwd, 0o755)
	return r
}

func (r *rig) connect(o Options) []Step {
	r.t.Helper()
	if o.APIURL == "" {
		o.APIURL = "https://api.mirabase.io"
	}
	steps, err := Connect(r.env, o)
	if err != nil {
		r.t.Fatal(err)
	}
	return steps
}

func (r *rig) one(o Options) Step {
	r.t.Helper()
	steps := r.connect(o)
	if len(steps) != 1 {
		r.t.Fatalf("steps: %+v", steps)
	}
	return steps[0]
}

func readFile(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func parsed(t *testing.T, text string) any {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(text), &v); err != nil {
		t.Fatalf("%v in %s", err, text)
	}
	return v
}

// The key's value reaches no file, whatever host is connected.
func (r *rig) assertNoKeyOnDisk() {
	r.t.Helper()
	for _, root := range []string{r.env.Home, r.env.Cwd} {
		filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() && strings.Contains(readFile(r.t, p), sentinelKey) {
				r.t.Errorf("%s contains the key", p)
			}
			return nil
		})
	}
}

// The shapes written here are the ones integrations/mcp generates into hosts/: a change there must be made here too.
// hosts/ is generated with --key-env AGENT_KEY, and AGENT_AUTH for Cursor (integrations/mcp `pnpm hosts`, as in docs/mcp.md
// and examples/mcp-setup), so the entries are built here with the same key env; the default (MIRABASE_API_KEY) is covered by
// the tests below.
func TestShapesMatchTheTypeScriptInstaller(t *testing.T) {
	hosts := "../../../../integrations/mcp/hosts"
	if _, err := os.Stat(hosts); err != nil {
		t.Skip("integrations/mcp/hosts not found: the test runs outside the repository")
	}
	r, err := resolve(Options{APIURL: "https://api.mirabase.io", KeyEnv: "AGENT_KEY"})
	if err != nil {
		t.Fatal(err)
	}
	cursor := r
	cursor.keyEnv = cursorCopy(r.keyEnv)
	wrap := func(section string, entry json.RawMessage) string {
		return string(object{{section, object{{serverName, entry}}.raw()}}.raw())
	}
	for file, got := range map[string]string{
		"claude-code/.mcp.json":                     wrap("mcpServers", claudeCodeProjectServer(r)),
		"cursor/mcp.json":                           wrap("mcpServers", cursorServer(cursor)),
		"windsurf/mcp_config.json":                  wrap("mcpServers", cursorServer(r)),
		"claude-desktop/claude_desktop_config.json": wrap("mcpServers", claudeDesktopServer(r, desktopKeyHolder)),
		"vscode/.mcp.json":                          wrap("mcpServers", claudeCodeProjectServer(r)),
	} {
		if want := readFile(t, filepath.Join(hosts, file)); !reflect.DeepEqual(parsed(t, got), parsed(t, want)) {
			t.Errorf("%s differs:\n%s\nwant\n%s", file, got, want)
		}
	}
	if got, want := codexTable(r), readFile(t, filepath.Join(hosts, "codex/config.toml")); got != want {
		t.Errorf("codex table:\n%s\nwant\n%s", got, want)
	}
	// The dsh file is the insert item under a few comment lines.
	if got, want := dshInsert(r), readFile(t, filepath.Join(hosts, "deepseek-harness/mirabase.cordis.yml")); !strings.HasSuffix(want, "\n"+got) {
		t.Errorf("dsh insert:\n%s\nwant the end of\n%s", got, want)
	}
	// add.sh adds for the current project; connect adds for the user, as the installer's own step does.
	want := strings.TrimSpace(strings.TrimPrefix(readFile(t, filepath.Join(hosts, "claude-code/add.sh")), "#!/bin/sh"))
	if got := strings.Replace(claudeCodeCommand(r), " --scope user", "", 1); got != want {
		t.Errorf("claude command:\n%s\nwant\n%s", got, want)
	}
}

func TestCursorKeepsEverythingElseAndIsIdempotent(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".cursor", "mcp.json")
	os.MkdirAll(filepath.Dir(file), 0o755)
	before := "{\n    \"zeta\": {\"keep\": [1, 2]},\n    \"mcpServers\": {\n        \"other\": {\"url\": \"https://other.example\"}\n    },\n    \"alpha\": true\n}\n"
	if err := os.WriteFile(file, []byte(before), 0o600); err != nil {
		t.Fatal(err)
	}
	// Set the mode after creation so the process umask cannot change the fixture.
	if err := os.Chmod(file, 0o640); err != nil {
		t.Fatal(err)
	}

	if s := r.one(Options{Host: "cursor", DryRun: true}); s.Status != WouldWrite || readFile(t, file) != before {
		t.Fatalf("dry run: %+v", s)
	}
	if s := r.one(Options{Host: "cursor"}); s.Status != Written || s.File != file {
		t.Fatalf("%+v", s)
	}
	after := readFile(t, file)
	want := "{\n    \"zeta\": {\n        \"keep\": [\n            1,\n            2\n        ]\n    },\n    \"mcpServers\": {\n        \"other\": {\n            \"url\": \"https://other.example\"\n        },\n        \"mirabase\": {\n            \"url\": \"https://api.mirabase.io/mcp/lean\",\n            \"headers\": {\n                \"Authorization\": \"Bearer ${env:MIRABASE_AUTH}\"\n            }\n        }\n    },\n    \"alpha\": true\n}\n"
	if after != want {
		t.Fatalf("file:\n%s", after)
	}
	if readFile(t, file+".mirabase-backup") != before {
		t.Fatal("the backup is not the file as it was")
	}
	if fi, _ := os.Stat(file); fi.Mode().Perm() != 0o640 {
		t.Fatalf("mode changed to %v", fi.Mode().Perm())
	}
	os.Remove(file + ".mirabase-backup")
	if s := r.one(Options{Host: "cursor"}); s.Status != Unchanged || readFile(t, file) != after {
		t.Fatalf("second run: %+v", s)
	}
	if _, err := os.Stat(file + ".mirabase-backup"); err == nil {
		t.Fatal("an unchanged file was backed up again")
	}
	// Another endpoint replaces the entry and nothing else.
	if s := r.one(Options{Host: "cursor", Tools: "full", KeyEnv: "AGENT_KEY"}); s.Status != Written {
		t.Fatalf("%+v", s)
	}
	if got := readFile(t, file); !strings.Contains(got, `"https://api.mirabase.io/mcp"`) || !strings.Contains(got, "${env:AGENT_KEY}") || !strings.Contains(got, "other.example") {
		t.Fatal(got)
	}
	r.assertNoKeyOnDisk()
}

// cursorHides is why Cursor does not see a variable that ends in _KEY, and cursorNote what its step says by default;
// integrations/mcp prints the same text (test/install.test.ts).
func cursorHides(name string) string {
	return "Cursor's Agents Window on macOS and Linux does not pass " + name + " to MCP servers, because the name ends in _KEY: the server then answers 401. A fix is announced for Cursor 3.37: https://forum.cursor.com/t/179948/9"
}

var cursorNote = strings.Join([]string{
	"Cursor reads the key from MIRABASE_AUTH. Add this line to your shell profile, below the line that sets MIRABASE_API_KEY (on Windows, set MIRABASE_AUTH as a user variable with the same value):",
	`  export MIRABASE_AUTH="$MIRABASE_API_KEY"`,
	"Then quit Cursor and open it again. Opened from the Dock or a menu, it does not see a variable that is set only in this shell.",
	cursorHides("MIRABASE_API_KEY"),
}, "\n")

// In an entry an earlier version wrote, only the variable's name changes, and nobody else's entry does.
func TestCursorRenamesTheVariableOfAnEarlierEntry(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".cursor", "mcp.json")
	os.MkdirAll(filepath.Dir(file), 0o755)
	// The person's own settings and another header in the entry; before and after it, entries that are not ours.
	const shape = `{
  "mcpServers": {
    "work": {
      "url": "https://work.example/mcp",
      "headers": {
        "Authorization": "Bearer ${env:MIRABASE_API_KEY}"
      }
    },
    "mirabase": {
      "type": "http",
      "url": "https://api.mirabase.io/mcp/lean",
      "headers": {
        "X-Team": "a",
        "Authorization": "Bearer ${env:%s}"
      },
      "disabled": false
    },
    "mirabase-dev": {
      "url": "https://api.mirabase.io/mcp/lean",
      "headers": {
        "Authorization": "Bearer ${env:MIRABASE_API_KEY}"
      }
    }
  }
}
`
	before, after := fmt.Sprintf(shape, "MIRABASE_API_KEY"), fmt.Sprintf(shape, "MIRABASE_AUTH")
	os.WriteFile(file, []byte(before), 0o600)
	want := Step{Host: "cursor", Status: WouldWrite, File: file, Change: "names MIRABASE_AUTH in place of MIRABASE_API_KEY", Note: cursorNote}
	if s := r.one(Options{Host: "cursor", DryRun: true}); s != want || readFile(t, file) != before {
		t.Fatalf("dry run: %+v", s)
	}
	want.Status = Written
	if s := r.one(Options{Host: "cursor"}); s != want || readFile(t, file) != after || readFile(t, file+".mirabase-backup") != before {
		t.Fatalf("%+v\n%s", s, readFile(t, file))
	}
	// Again: nothing to change, and the hint stays, since the entry does not say whether the variable is set.
	want.Status, want.Change = Unchanged, ""
	if s := r.one(Options{Host: "cursor"}); s != want || readFile(t, file) != after {
		t.Fatalf("second run: %+v", s)
	}
	r.assertNoKeyOnDisk()
}

// A name the person chose is written as it is, with a warning. Its copy is taken when they ask for it, and then stays.
func TestCursorKeepsANameThePersonChose(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".cursor", "mcp.json")
	warning := func(name, copied string) string {
		return fmt.Sprintf("%s\nUntil then, add this line to your shell profile, below the line that sets %s (on Windows, set %s as a user variable with the same value):\n  export %s=\"$%s\"\nThen open a new shell and run this again with --key-env %s.", cursorHides(name), name, copied, copied, name, copied)
	}
	copied := strings.NewReplacer("MIRABASE_API_KEY", "AGENT_KEY", "MIRABASE_AUTH", "AGENT_AUTH").Replace(cursorNote)
	for i, run := range []struct {
		o     Options
		want  Step
		path  string
		names string
	}{
		{Options{KeyEnv: "AGENT_KEY"}, Step{Status: Written, Note: warning("AGENT_KEY", "AGENT_AUTH")}, "/mcp/lean", "AGENT_KEY"},
		{Options{KeyEnv: "AGENT_AUTH"}, Step{Status: Written, Change: "names AGENT_AUTH in place of AGENT_KEY"}, "/mcp/lean", "AGENT_AUTH"},
		{Options{KeyEnv: "AGENT_KEY"}, Step{Status: Unchanged, Note: copied}, "/mcp/lean", "AGENT_AUTH"},
		{Options{KeyEnv: "AGENT_KEY", Tools: "full"}, Step{Status: Written, Change: "replaces the current entry", Note: copied}, "/mcp", "AGENT_AUTH"},
		// The usual variable, given by name, is a choice too. The address differs, so the entry is replaced.
		{Options{KeyEnv: "MIRABASE_API_KEY"}, Step{Status: Written, Change: "replaces the current entry", Note: warning("MIRABASE_API_KEY", "MIRABASE_AUTH")}, "/mcp/lean", "MIRABASE_API_KEY"},
	} {
		run.o.Host, run.want.Host, run.want.File = "cursor", "cursor", file
		if s := r.one(run.o); s != run.want {
			t.Fatalf("run %d: %+v", i, s)
		}
		entry := fmt.Sprintf(`{"mcpServers": {"mirabase": {"url": "https://api.mirabase.io%s", "headers": {"Authorization": "Bearer ${env:%s}"}}}}`, run.path, run.names)
		if got := readFile(t, file); !reflect.DeepEqual(parsed(t, got), parsed(t, entry)) {
			t.Fatalf("run %d:\n%s", i, got)
		}
	}
}

// An entry of the same name that does not look like ours stays as it is; one for another Mirabase address is replaced.
func TestCursorLeavesSomebodyElsesEntry(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".cursor", "mcp.json")
	os.MkdirAll(filepath.Dir(file), 0o755)
	const theirs = "This file already has a mirabase entry that does not look like one written here, so it was left as it is. Replace it with the entry below, or add the entry below under another name."
	for _, other := range []string{
		`{"command": "node", "args": ["server.js"], "env": {"KEY": "a"}}`,
		`{"url": "https://mcp.example/mirabase", "headers": {"Authorization": "Bearer ${env:MIRABASE_API_KEY}"}}`,
		`"off"`,
	} {
		before := `{"mcpServers": {"mirabase": ` + other + `}}`
		os.WriteFile(file, []byte(before), 0o600)
		s := r.one(Options{Host: "cursor"})
		if s.Status != Manual || s.Change != "" || s.Note != theirs+"\n"+cursorNote || !strings.Contains(s.Snippet, "${env:MIRABASE_AUTH}") || readFile(t, file) != before {
			t.Fatalf("%s: %+v\n%s", other, s, readFile(t, file))
		}
		if _, err := os.Stat(file + ".mirabase-backup"); err == nil {
			t.Fatal("a file that did not change was backed up")
		}
	}
	// From Mirabase Cloud to a server of one's own, and back.
	for _, url := range []string{"https://api.mirabase.io/mcp", "http://127.0.0.1:4010/mcp/lean", "https://api.mirabase.io/mcp/full"} {
		os.WriteFile(file, []byte(`{"mcpServers": {"mirabase": {"url": "`+url+`"}}}`), 0o600)
		if s := r.one(Options{Host: "cursor"}); s.Status != Written || s.Change != "replaces the current entry" || strings.Count(readFile(t, file), `"url": "https://api.mirabase.io/mcp/lean"`) != 1 {
			t.Fatalf("%s: %+v", url, s)
		}
	}
}

func TestCursorWarnsByTheEndingOfTheName(t *testing.T) {
	r := setup(t)
	for name, copied := range map[string]string{
		"AGENT_KEY": "AGENT_AUTH", "CURSOR_TOKEN": "CURSOR_AUTH", "TEAM_SECRET": "TEAM_AUTH",
		"AGENT_AUTH": "", "MONKEY": "", "KEY": "", "TOKEN_FILE": "", "MIRABASE_KEY_2": "",
	} {
		note := r.one(Options{Host: "cursor", KeyEnv: name, DryRun: true}).Note
		if copied == "" && note != "" || copied != "" && !strings.Contains(note, fmt.Sprintf(`  export %s="$%s"`, copied, name)) {
			t.Errorf("%s: %q", name, note)
		}
	}
}

// The ending counts in any case. --key-env takes capitals only, so such a name comes from an entry written by hand.
func TestCursorSeesALowerCaseEnding(t *testing.T) {
	for name, hidden := range map[string]bool{
		"agent_key": true, "cursor_token": true, "Team_Secret": true, "AGENT_key": true,
		"agent_auth": false, "monkey": false, "key": false, "token_file": false,
	} {
		if CursorHides(name) != hidden {
			t.Errorf("CursorHides(%s) = %v", name, !hidden)
		}
	}
	r := setup(t)
	if _, err := Connect(r.env, Options{Host: "cursor", KeyEnv: "agent_key", DryRun: true}); err == nil {
		t.Error("--key-env agent_key was accepted")
	}
	file := filepath.Join(r.env.Home, ".cursor", "mcp.json")
	os.MkdirAll(filepath.Dir(file), 0o755)
	os.WriteFile(file, []byte(`{"mcpServers": {"mirabase": {"url": "https://api.mirabase.io/mcp/lean", "headers": {"Authorization": "Bearer ${env:agent_key}"}}}}`), 0o600)
	want := Step{Host: "cursor", Status: Written, File: file, Change: "names MIRABASE_AUTH in place of agent_key", Note: cursorNote}
	if s := r.one(Options{Host: "cursor"}); s != want || !strings.Contains(readFile(t, file), `"Bearer ${env:MIRABASE_AUTH}"`) {
		t.Fatalf("%+v\n%s", s, readFile(t, file))
	}
}

// A repository's file gets the same entry and hint. When that file is left alone, the entry to add by hand has nothing
// of what the file holds.
func TestCursorProjectFile(t *testing.T) {
	r := setup(t)
	dir := filepath.Join(r.env.Cwd, ".cursor")
	s := r.one(Options{Host: "cursor", Project: true})
	if s.Status != Written || s.Note != "Cursor keeps a repository's server off until you select Enable.\n"+cursorNote || !strings.Contains(readFile(t, s.File), "${env:MIRABASE_AUTH}") {
		t.Fatalf("%+v", s)
	}
	os.RemoveAll(dir)
	elsewhere := filepath.Join(r.env.Home, "cursor")
	os.MkdirAll(elsewhere, 0o755)
	text := `{"mcpServers": {"mirabase": {"url": "https://api.mirabase.io/mcp/lean", "headers": {"X-Other": "private", "Authorization": "Bearer ${env:MIRABASE_API_KEY}"}}}}`
	os.WriteFile(filepath.Join(elsewhere, "mcp.json"), []byte(text), 0o600)
	if err := os.Symlink(elsewhere, dir); err != nil {
		t.Skip(err)
	}
	s = r.one(Options{Host: "cursor", Project: true})
	if s.Status != Manual || !strings.Contains(s.Note, "outside this directory") || !strings.HasSuffix(s.Note, "\n"+cursorNote) || readFile(t, s.File) != text {
		t.Fatalf("%+v", s)
	}
	if !strings.Contains(s.Snippet, "${env:MIRABASE_AUTH}") || strings.Contains(s.Snippet, "private") {
		t.Fatalf("snippet:\n%s", s.Snippet)
	}
}

func TestNewFilesAndProjectFiles(t *testing.T) {
	r := setup(t)
	for host, rel := range map[string]string{"claude-code": ".mcp.json", "cursor": ".cursor/mcp.json", "windsurf": ".devin/mcp_config.json", "codex": ".codex/config.toml"} {
		s := r.one(Options{Host: host, Project: true})
		if s.Status != Written || s.File != filepath.Join(r.env.Cwd, rel) {
			t.Fatalf("%s: %+v", host, s)
		}
		if fi, _ := os.Stat(s.File); fi.Mode().Perm() != 0o600 {
			t.Fatalf("%s: a new file has mode %v", host, fi.Mode().Perm())
		}
		if s = r.one(Options{Host: host, Project: true}); s.Status != Unchanged {
			t.Fatalf("%s second run: %+v", host, s)
		}
	}
	if got := readFile(t, filepath.Join(r.env.Cwd, ".mcp.json")); !strings.Contains(got, `"Bearer ${MIRABASE_API_KEY}"`) || !strings.Contains(got, `"type": "http"`) {
		t.Fatal(got)
	}
	// VS Code reads the file that was just written for Claude Code.
	if s := r.one(Options{Host: "vscode", Project: true}); s.Status != Unchanged || s.File != filepath.Join(r.env.Cwd, ".mcp.json") {
		t.Fatalf("vscode: %+v", s)
	}
	if _, err := os.Stat(filepath.Join(r.env.Cwd, ".vscode")); err == nil {
		t.Fatal("a .vscode folder was written")
	}
	for _, host := range []string{"claude-desktop", "deepseek-harness"} {
		if s := r.one(Options{Host: host, Project: true}); s.Status != Skipped || s.Note == "" {
			t.Fatalf("%s: %+v", host, s)
		}
	}
	r.assertNoKeyOnDisk()
}

func TestFileThatIsNotPlainJSONIsLeftAlone(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".cursor", "mcp.json")
	os.MkdirAll(filepath.Dir(file), 0o755)
	for _, text := range []string{"{\n  // my servers\n  \"mcpServers\": {}\n}\n", "[1]", "{\"mcpServers\": 3}", "{} trailing"} {
		os.WriteFile(file, []byte(text), 0o644)
		s := r.one(Options{Host: "cursor"})
		if s.Status != Manual || !strings.Contains(s.Snippet, `"mirabase"`) || readFile(t, file) != text {
			t.Fatalf("%q: %+v", text, s)
		}
	}
}

const codexWant = "url = \"https://api.mirabase.io/mcp/lean\"\nbearer_token_env_var = \"MIRABASE_API_KEY\"\n"

func TestCodexTable(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".codex", "config.toml")
	os.MkdirAll(filepath.Dir(file), 0o755)
	// One plain table with simple lines: its two keys are set where they stand, and every other line stays.
	os.WriteFile(file, []byte("# mine\nmodel = \"x\"\nnotes = \"\"\"\n[mcp_servers.mirabase]\nnot a table\n\"\"\"\n\n[mcp_servers.mirabase]\n# my comment\nurl = \"https://old.example/mcp\" # old\nstartup_timeout_sec = 20\n\n[mcp_servers.other]\nurl = \"https://mirabase.example\"\n"), 0o644)
	if s := r.one(Options{Host: "codex"}); s.Status != Written {
		t.Fatalf("%+v", s)
	}
	want := "# mine\nmodel = \"x\"\nnotes = \"\"\"\n[mcp_servers.mirabase]\nnot a table\n\"\"\"\n\n[mcp_servers.mirabase]\n# my comment\nurl = \"https://api.mirabase.io/mcp/lean\"\nstartup_timeout_sec = 20\nbearer_token_env_var = \"MIRABASE_API_KEY\"\n\n[mcp_servers.other]\nurl = \"https://mirabase.example\"\n"
	if got := readFile(t, file); got != want {
		t.Fatalf("file:\n%s", got)
	}
	if s := r.one(Options{Host: "codex"}); s.Status != Unchanged {
		t.Fatalf("second run: %+v", s)
	}
	// No mention of a mirabase server (another server with a longer name is not one): the table is added at the end.
	for _, before := range []string{"model = \"x\"\n", "[mcp_servers.mirabase-staging]\nurl = \"https://s.example\"\n", "[mcp_servers]\nother = { url = \"https://mirabase.example\" }\n"} {
		os.WriteFile(file, []byte(before), 0o644)
		r.one(Options{Host: "codex"})
		if got := readFile(t, file); got != before+"\n[mcp_servers.mirabase]\n"+codexWant {
			t.Fatalf("appended:\n%s", got)
		}
		if s := r.one(Options{Host: "codex"}); s.Status != Unchanged {
			t.Fatalf("second run after %q: %+v", before, s)
		}
	}
	r.assertNoKeyOnDisk()
}

// Any other way the file can already define the server is left alone: appending a second table would make a
// duplicate key, which breaks the file, and cutting a table this code cannot parse would lose lines.
func TestCodexFileItCannotEditSafelyIsLeftAlone(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".codex", "config.toml")
	os.MkdirAll(filepath.Dir(file), 0o755)
	for name, text := range map[string]string{
		"comment on the header":   "[mcp_servers.mirabase] # mine\nurl = \"x\"\n",
		"quoted key":              "[mcp_servers.\"mirabase\"]\nurl = \"x\"\n",
		"literal quoted key":      "[mcp_servers.'mirabase']\nurl = \"x\"\n",
		"spaces in the header":    "[ mcp_servers . mirabase ]\nurl = \"x\"\n",
		"inline table":            "[mcp_servers]\nmirabase = { url = \"x\" }\n",
		"dotted key in the table": "[mcp_servers]\nmirabase.url = \"x\"\n",
		"dotted key at the root":  "mcp_servers.mirabase.url = \"x\"\n",
		"inline table at root":    "mcp_servers = { mirabase = { url = \"x\" } }\n",
		"multi-line array":        "[mcp_servers.mirabase]\nurl = \"x\"\nargs = [\n  [\"a\"],\n]\n",
		"multi-line string":       "[mcp_servers.mirabase]\nurl = \"\"\"\nx\"\"\"\n",
		"inline table value":      "[mcp_servers.mirabase]\nenv = { A = \"b\" }\n",
		"sub-table":               "[mcp_servers.mirabase]\nurl = \"x\"\n\n[mcp_servers.mirabase.env]\nA = \"b\"\n",
		"sub-table alone":         "[mcp_servers.mirabase.env]\nA = \"b\"\n",
		"two tables":              "[mcp_servers.mirabase]\nurl = \"x\"\n\n[mcp_servers.mirabase]\nurl = \"y\"\n",
		"array of tables":         "[[mcp_servers.mirabase]]\nurl = \"x\"\n",
	} {
		os.WriteFile(file, []byte(text), 0o644)
		for _, dry := range []bool{true, false} {
			s := r.one(Options{Host: "codex", DryRun: dry})
			if s.Status != Manual || !strings.Contains(s.Snippet, "[mcp_servers.mirabase]\n"+codexWant) || s.Note != notSimpleTOML || readFile(t, file) != text {
				t.Errorf("%s (dry=%v): %+v\n%s", name, dry, s, readFile(t, file))
			}
		}
		if _, err := os.Stat(file + ".mirabase-backup"); err == nil {
			t.Fatalf("%s: a backup was written for a file that was not changed", name)
		}
	}
}

// The backup is the file as it was before connect first changed it: a later change does not replace it. No
// temporary file is left behind.
func TestBackupIsWrittenOnce(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".cursor", "mcp.json")
	os.MkdirAll(filepath.Dir(file), 0o755)
	os.WriteFile(file, []byte("{\"original\": true}\n"), 0o644)
	r.one(Options{Host: "cursor"})
	if s := r.one(Options{Host: "cursor", Tools: "full"}); s.Status != Written {
		t.Fatalf("%+v", s)
	}
	if got := readFile(t, file+".mirabase-backup"); got != "{\"original\": true}\n" {
		t.Fatalf("backup: %s", got)
	}
	ents, _ := os.ReadDir(filepath.Dir(file))
	if len(ents) != 2 {
		t.Fatalf("files left: %v", ents)
	}
}

// A write that fails leaves no temporary file and the config as it was.
func TestFailedWriteLeavesNoTemporaryFile(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root ignores directory permissions")
	}
	r := setup(t)
	dir := filepath.Join(r.env.Home, ".cursor")
	os.MkdirAll(dir, 0o755)
	os.Chmod(dir, 0o555)
	defer os.Chmod(dir, 0o755)
	if _, err := Connect(r.env, Options{Host: "cursor", APIURL: "https://api.mirabase.io"}); err == nil {
		t.Fatal("a write into a read-only directory succeeded")
	}
	if ents, _ := os.ReadDir(dir); len(ents) != 0 {
		t.Fatalf("files left: %v", ents)
	}
}

// --project never writes outside the current directory, whatever a link in it points at.
func TestProjectRefusesALinkOutOfTheDirectory(t *testing.T) {
	r := setup(t)
	outside := filepath.Join(r.env.Home, "elsewhere.json")
	os.WriteFile(outside, []byte("{}\n"), 0o644)
	link := filepath.Join(r.env.Cwd, ".mcp.json")
	if err := os.Symlink(outside, link); err != nil {
		t.Skip(err)
	}
	for _, dry := range []bool{true, false} {
		s := r.one(Options{Host: "claude-code", Project: true, DryRun: dry})
		if s.Status != Manual || !strings.Contains(s.Note, "outside") || !strings.Contains(s.Snippet, `"mirabase"`) || readFile(t, outside) != "{}\n" {
			t.Fatalf("dry=%v: %+v", dry, s)
		}
	}
	// A linked parent directory is the same thing.
	os.MkdirAll(filepath.Join(r.env.Home, "shared-cursor"), 0o755)
	os.Symlink(filepath.Join(r.env.Home, "shared-cursor"), filepath.Join(r.env.Cwd, ".cursor"))
	if s := r.one(Options{Host: "cursor", Project: true}); s.Status != Manual {
		t.Fatalf("%+v", s)
	}
	if ents, _ := os.ReadDir(filepath.Join(r.env.Home, "shared-cursor")); len(ents) != 0 {
		t.Fatalf("written through the linked directory: %v", ents)
	}
	// A link that stays inside the directory is followed, and the plan names where it leads.
	os.Remove(link)
	inside := filepath.Join(r.env.Cwd, "config", "mcp.json")
	os.MkdirAll(filepath.Dir(inside), 0o755)
	os.WriteFile(inside, []byte("{}\n"), 0o644)
	os.Symlink(inside, link)
	s := r.one(Options{Host: "claude-code", Project: true, DryRun: true})
	if s.Status != WouldWrite || filepath.Base(s.Target) != "mcp.json" || filepath.Base(filepath.Dir(s.Target)) != "config" {
		t.Fatalf("%+v", s)
	}
	if s = r.one(Options{Host: "claude-code", Project: true}); s.Status != Written || !strings.Contains(readFile(t, inside), `"mirabase"`) {
		t.Fatalf("%+v", s)
	}
}

// One of Devin Desktop's two locations failing does not hide that the other was written.
func TestDevinDesktopReportsEachLocation(t *testing.T) {
	r := setup(t)
	devin := filepath.Join(r.env.Home, ".config", "devin", "mcp_config.json")
	old := filepath.Join(r.env.Home, ".codeium", "windsurf", "mcp_config.json")
	os.MkdirAll(filepath.Dir(old), 0o755)
	os.MkdirAll(devin, 0o755) // a directory where the file should be: it cannot be read or written
	steps := r.connect(Options{Host: "windsurf"})
	if len(steps) != 2 || steps[0].Status != Failed || steps[0].File != devin || steps[0].Note == "" || steps[1].Status != Written || steps[1].File != old {
		t.Fatalf("%+v", steps)
	}
}

// What version 0.11.8 wrote into the editor's mcp.json, next to a prompt and a server that are not ours.
const vscodeOldEntry = `{
  "inputs": [
    {"id": "theirs", "type": "promptString"},
    {"type": "promptString", "id": "mirabase-api-key", "description": "Mirabase API key", "password": true}
  ],
  "servers": {
    "other": {"type": "http", "url": "https://other.example/mcp"},
    "mirabase": {"type": "http", "url": "https://api.mirabase.io/mcp/lean", "headers": {"Authorization": "Bearer ${input:mirabase-api-key}"}}
  }
}
`

// VS Code's default agent loads no entry from the editor's file that asks for its key, so the entry goes into the file
// that agent reads itself, and the one an earlier version wrote is taken out.
func TestVSCodeMovesTheEntryToTheFileItsAgentReads(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".copilot", "mcp-config.json")
	editor := filepath.Join(r.env.Home, ".config", "Code", "User", "mcp.json")
	os.MkdirAll(filepath.Dir(editor), 0o755)
	os.WriteFile(editor, []byte(vscodeOldEntry), 0o644)
	steps := r.connect(Options{Host: "vscode", DryRun: true})
	if len(steps) != 2 || steps[0].Status != WouldWrite || steps[0].File != file || steps[1].Status != WouldWrite || steps[1].File != editor || readFile(t, editor) != vscodeOldEntry {
		t.Fatalf("dry run: %+v", steps)
	}
	steps = r.connect(Options{Host: "vscode"})
	if len(steps) != 2 || steps[0].Status != Written || !strings.Contains(steps[0].Note, "MIRABASE_API_KEY from your login shell") || steps[1].Status != Written || !strings.Contains(steps[1].Note, file) {
		t.Fatalf("%+v", steps)
	}
	const want = `{"mcpServers":{"mirabase":{"type":"http","url":"https://api.mirabase.io/mcp/lean","headers":{"Authorization":"Bearer ${MIRABASE_API_KEY}"}}}}`
	if got := readFile(t, file); !reflect.DeepEqual(parsed(t, got), parsed(t, want)) {
		t.Fatalf("file:\n%s", got)
	}
	const left = `{"inputs":[{"id":"theirs","type":"promptString"}],"servers":{"other":{"type":"http","url":"https://other.example/mcp"}}}`
	if got := readFile(t, editor); !reflect.DeepEqual(parsed(t, got), parsed(t, left)) {
		t.Fatalf("the editor's file:\n%s", got)
	}
	if readFile(t, editor+".mirabase-backup") != vscodeOldEntry {
		t.Fatal("the backup is not the file as it was")
	}
	if s := r.one(Options{Host: "vscode"}); s.Status != Unchanged || s.File != file {
		t.Fatalf("second run: %+v", s)
	}
	r.assertNoKeyOnDisk()
}

func TestVSCodeNewFileAndCopilotHome(t *testing.T) {
	r := setup(t)
	getenv, home := r.env.Getenv, filepath.Join(r.env.Home, "elsewhere")
	r.env.Getenv = func(k string) string {
		if k == "COPILOT_HOME" {
			return home
		}
		return getenv(k)
	}
	if s := r.one(Options{Host: "vscode"}); s.Status != Written || s.File != filepath.Join(home, "mcp-config.json") {
		t.Fatalf("%+v", s)
	}
	if ents, _ := os.ReadDir(r.env.Home); len(ents) != 1 {
		t.Fatalf("something else was written: %v", ents)
	}
}

// With --project the new entry is in .mcp.json, and the old one leaves .vscode/mcp.json. A key prompt that another
// server still uses stays.
func TestVSCodeProjectMovesTheEntry(t *testing.T) {
	r := setup(t)
	editor := filepath.Join(r.env.Cwd, ".vscode", "mcp.json")
	os.MkdirAll(filepath.Dir(editor), 0o755)
	os.WriteFile(editor, []byte(strings.Replace(vscodeOldEntry, `"https://other.example/mcp"`, `"https://other.example/mcp", "headers": {"X-Key": "${input:mirabase-api-key}"}`, 1)), 0o644)
	steps := r.connect(Options{Host: "vscode", Project: true})
	if len(steps) != 2 || steps[0].File != filepath.Join(r.env.Cwd, ".mcp.json") || steps[0].Status != Written || steps[1].Status != Written || steps[1].File != editor {
		t.Fatalf("%+v", steps)
	}
	if got := readFile(t, editor); strings.Contains(got, `"mirabase"`) || !strings.Contains(got, `"id": "mirabase-api-key"`) || !strings.Contains(got, "other.example") {
		t.Fatal(got)
	}
}

// The old entry stays until the new one is in place, and a file that cannot be edited is left to the person.
func TestVSCodeFilesItCannotEdit(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".copilot", "mcp-config.json")
	editor := filepath.Join(r.env.Home, ".config", "Code", "User", "mcp.json")
	os.MkdirAll(filepath.Dir(file), 0o755)
	os.MkdirAll(filepath.Dir(editor), 0o755)
	os.WriteFile(editor, []byte(vscodeOldEntry), 0o644)
	os.WriteFile(file, []byte("{\n  // mine\n}\n"), 0o644)
	if s := r.one(Options{Host: "vscode"}); s.Status != Manual || !strings.Contains(s.Snippet, `"mcpServers"`) || readFile(t, editor) != vscodeOldEntry {
		t.Fatalf("%+v", s)
	}
	os.Remove(file)
	withComment := "// mine\n" + vscodeOldEntry
	os.WriteFile(editor, []byte(withComment), 0o644)
	steps := r.connect(Options{Host: "vscode"})
	if len(steps) != 2 || steps[0].Status != Written || steps[1].Status != Manual || steps[1].File != editor || !strings.Contains(steps[1].Note, "delete it") || readFile(t, editor) != withComment {
		t.Fatalf("%+v", steps)
	}
	// One that does not name the server needs nothing.
	os.WriteFile(editor, []byte("{\n  // mine\n  \"servers\": {}\n}\n"), 0o644)
	if s := r.one(Options{Host: "vscode"}); s.Status != Unchanged {
		t.Fatalf("%+v", s)
	}
}

// --project takes nothing out of a file that is outside the directory.
func TestVSCodeProjectLeavesALinkedEditorFileAlone(t *testing.T) {
	r := setup(t)
	outside := filepath.Join(r.env.Home, "elsewhere.json")
	os.WriteFile(outside, []byte(vscodeOldEntry), 0o644)
	os.MkdirAll(filepath.Join(r.env.Cwd, ".vscode"), 0o755)
	if err := os.Symlink(outside, filepath.Join(r.env.Cwd, ".vscode", "mcp.json")); err != nil {
		t.Skip(err)
	}
	steps := r.connect(Options{Host: "vscode", Project: true})
	if len(steps) != 2 || steps[0].Status != Written || steps[1].Status != Manual || !strings.Contains(steps[1].Note, "delete it") || readFile(t, outside) != vscodeOldEntry {
		t.Fatalf("%+v", steps)
	}
}

func TestClaudeDesktopKeepsAKeyThePersonPutIn(t *testing.T) {
	r := setup(t)
	r.env.GOOS = "darwin"
	file := filepath.Join(r.env.Home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
	s := r.one(Options{Host: "claude-desktop", APIURL: "http://127.0.0.1:4010"})
	if s.Status != Written || s.File != file || !strings.Contains(s.Note, "replace the placeholder") {
		t.Fatalf("%+v", s)
	}
	got := readFile(t, file)
	if !strings.Contains(got, `"Bearer <your Mirabase API key>"`) || !strings.Contains(got, `"--allow-http"`) || !strings.Contains(got, `"http://127.0.0.1:4010/mcp/lean"`) {
		t.Fatal(got)
	}
	os.WriteFile(file, []byte(strings.Replace(got, "Bearer <your Mirabase API key>", "Bearer theirs", 1)), 0o600)
	s = r.one(Options{Host: "claude-desktop", APIURL: "https://kb.example.com", Tools: "full"})
	if s.Status != Written || s.Note != "" {
		t.Fatalf("%+v", s)
	}
	if got = readFile(t, file); !strings.Contains(got, `"Bearer theirs"`) || strings.Contains(got, "--allow-http") || !strings.Contains(got, `"https://kb.example.com/mcp"`) {
		t.Fatal(got)
	}
}

// Since November 2026 Claude Desktop keeps its data on Windows in a folder whose inside has no fixed name: the entry is
// shown, and the file the app no longer reads is not written.
func TestClaudeDesktopOnWindows(t *testing.T) {
	r := setup(t)
	r.env.GOOS = "windows"
	old := filepath.Join(r.env.Home, "AppData", "Roaming", "Claude", "claude_desktop_config.json")
	if s := r.one(Options{Host: "claude-desktop", DryRun: true}); s.Status != WouldWrite || s.File != old {
		t.Fatalf("an older version: %+v", s)
	}
	os.MkdirAll(filepath.Join(r.env.Home, "AppData", "Local", "Claude-Data"), 0o755)
	if s := r.one(Options{Host: "claude-desktop"}); s.Status != Manual || s.File != "" || !strings.Contains(s.Note, "Edit config") || !strings.Contains(s.Snippet, "mcp-remote") {
		t.Fatalf("%+v", s)
	}
	if exists(old) {
		t.Fatal("the file Claude Desktop no longer reads was written")
	}
}

func TestDevinDesktopWritesEveryLocationThatExists(t *testing.T) {
	r := setup(t)
	devin := filepath.Join(r.env.Home, ".config", "devin", "mcp_config.json")
	old := filepath.Join(r.env.Home, ".codeium", "windsurf", "mcp_config.json")
	// With neither folder, the file Devin Desktop reads.
	if steps := r.connect(Options{Host: "windsurf"}); len(steps) != 1 || steps[0].File != devin || !strings.Contains(steps[0].Note, "401") {
		t.Fatalf("%+v", steps)
	}
	os.MkdirAll(filepath.Dir(old), 0o755)
	steps := r.connect(Options{Host: "windsurf"})
	if len(steps) != 2 || steps[0].Status != Unchanged || steps[1].Status != Written || steps[1].File != old {
		t.Fatalf("%+v", steps)
	}
	if got := readFile(t, devin); !strings.Contains(got, `"url"`) || strings.Contains(got, "serverUrl") {
		t.Fatal(got)
	}
	if got := readFile(t, old); !strings.Contains(got, `"serverUrl"`) {
		t.Fatal(got)
	}
	// An older Windsurf alone keeps its own file, and no folder for Devin Desktop is made.
	os.RemoveAll(filepath.Dir(devin))
	if steps = r.connect(Options{Host: "windsurf"}); len(steps) != 1 || steps[0].Status != Unchanged || steps[0].File != old || exists(devin) {
		t.Fatalf("%+v", steps)
	}
	// Once Devin Desktop has run, its own file is written too: Windsurf's folder stays in use after the update.
	r.env.GOOS = "darwin"
	os.MkdirAll(filepath.Join(r.env.Home, "Library", "Application Support", "Devin"), 0o755)
	if steps = r.connect(Options{Host: "windsurf"}); len(steps) != 2 || steps[0].Status != Written || steps[0].File != devin || steps[1].File != old {
		t.Fatalf("%+v", steps)
	}
	if HostID("devin-desktop") != "windsurf" || HostID("cursor") != "cursor" {
		t.Fatal("devin-desktop is another name for windsurf")
	}
}

// The note says to write the key itself into the file when the app does not fill in the variable: a later run for the
// same server keeps it, in both files.
func TestDevinDesktopKeepsAKeyThePersonPutIn(t *testing.T) {
	r := setup(t)
	devin := filepath.Join(r.env.Home, ".config", "devin", "mcp_config.json")
	old := filepath.Join(r.env.Home, ".codeium", "windsurf", "mcp_config.json")
	os.MkdirAll(filepath.Dir(devin), 0o755)
	os.MkdirAll(filepath.Dir(old), 0o755)
	for _, s := range r.connect(Options{Host: "windsurf"}) {
		if s.Status != Written || s.KeyInFile || !strings.Contains(s.Note, "write the key itself in place of ${env:MIRABASE_API_KEY}") {
			t.Fatalf("%+v", s)
		}
	}
	for _, f := range []string{devin, old} {
		os.WriteFile(f, []byte(strings.Replace(readFile(t, f), "${env:MIRABASE_API_KEY}", "theirs", 1)), 0o600)
	}
	for _, s := range r.connect(Options{Host: "windsurf"}) {
		if s.Status != Unchanged || !s.KeyInFile || !strings.Contains(s.Note, "is kept") {
			t.Fatalf("%+v", s)
		}
	}
	// The rest of the entry is brought up to date.
	r.connect(Options{Host: "windsurf", Tools: "full"})
	for _, f := range []string{devin, old} {
		if got := readFile(t, f); !strings.Contains(got, `"Bearer theirs"`) || !strings.Contains(got, `"https://api.mirabase.io/mcp"`) {
			t.Fatal(got)
		}
	}
	// Another server does not get this key.
	r.connect(Options{Host: "windsurf", APIURL: "http://127.0.0.1:4010"})
	for _, f := range []string{devin, old} {
		if got := readFile(t, f); strings.Contains(got, "theirs") || !strings.Contains(got, `"Bearer ${env:MIRABASE_API_KEY}"`) {
			t.Fatal(got)
		}
	}
}

// At user scope Claude Code is never changed from here: its command stores the key in ~/.claude.json, so the command
// is printed for the person to run, nothing is executed, and ~/.claude.json is not read.
func TestClaudeCodeUserScopePrintsTheCommandOnly(t *testing.T) {
	r := setup(t)
	const cmd = `claude mcp add --transport http --scope user mirabase https://api.mirabase.io/mcp/lean --header "Authorization: Bearer $MIRABASE_API_KEY"`
	state := filepath.Join(r.env.Home, ".claude.json")
	// A state file that already lists the server changes nothing: it is not consulted. Unreadable, it is no error.
	os.WriteFile(state, []byte(`{"mcpServers":{"mirabase":{"type":"http","url":"https://api.mirabase.io/mcp/lean"}}}`), 0o000)
	for _, dry := range []bool{true, false} {
		s := r.one(Options{Host: "claude-code", DryRun: dry})
		if s.Status != Manual || s.Snippet != cmd || s.File != "" || !strings.Contains(s.Note, "--project") {
			t.Fatalf("dry=%v: %+v", dry, s)
		}
	}
	if Pending(r.connect(Options{Host: "claude-code", DryRun: true})) {
		t.Fatal("printing a command is not a pending change")
	}
	if ents, _ := os.ReadDir(r.env.Home); len(ents) != 1 {
		t.Fatalf("something was written: %v", ents)
	}
}

func TestASymlinkedConfigStaysALink(t *testing.T) {
	r := setup(t)
	real := filepath.Join(r.env.Home, "dotfiles", "cursor-mcp.json")
	link := filepath.Join(r.env.Home, ".cursor", "mcp.json")
	os.MkdirAll(filepath.Dir(real), 0o755)
	os.MkdirAll(filepath.Dir(link), 0o755)
	os.WriteFile(real, []byte("{}\n"), 0o644)
	if err := os.Symlink(real, link); err != nil {
		t.Skip(err)
	}
	if s := r.one(Options{Host: "cursor", DryRun: true}); s.Status != WouldWrite || s.File != link || filepath.Base(s.Target) != "cursor-mcp.json" {
		t.Fatalf("the plan does not name the link's target: %+v", s)
	}
	r.one(Options{Host: "cursor"})
	if fi, _ := os.Lstat(link); fi.Mode()&os.ModeSymlink == 0 {
		t.Fatal("the link was replaced by a file")
	}
	if !strings.Contains(readFile(t, real), `"mirabase"`) {
		t.Fatal(readFile(t, real))
	}
}

func TestOptionsAreRefusedBeforeAnythingIsWritten(t *testing.T) {
	r := setup(t)
	for name, o := range map[string]Options{
		"unknown host":        {Host: "emacs", APIURL: "https://api.mirabase.io"},
		"tools":               {Host: "cursor", APIURL: "https://api.mirabase.io", Tools: "all"},
		"a key as --key-env":  {Host: "cursor", APIURL: "https://api.mirabase.io", KeyEnv: "mb_live_abc"},
		"plain http, public":  {Host: "cursor", APIURL: "http://kb.example.com"},
		"password in the URL": {Host: "cursor", APIURL: "https://user:pw@kb.example.com", KeyEnv: "AGENT_KEY"},
		"not an address":      {Host: "cursor", APIURL: "kb.example.com"},
		"a query":             {Host: "cursor", APIURL: "https://kb.example.com/?token=pw@"},
		"a fragment":          {Host: "cursor", APIURL: "https://kb.example.com/#pw@"},
		"an empty query":      {Host: "cursor", APIURL: "https://kb.example.com?"},
		"an empty fragment":   {Host: "cursor", APIURL: "https://kb.example.com#"},
		"plain http, private": {Host: "cursor", APIURL: "http://10.0.0.5:4010"},
	} {
		if _, err := Connect(r.env, o); err == nil {
			t.Errorf("%s: accepted", name)
		} else if strings.Contains(err.Error(), "pw@") || strings.Contains(err.Error(), "mb_live_abc") {
			t.Errorf("%s: the message repeats a secret: %v", name, err)
		} else if o.KeyEnv == "AGENT_KEY" && strings.Contains(err.Error(), "MIRABASE_API_KEY") {
			// The key is read from --key-env here, so a message that sends it to MIRABASE_API_KEY would mislead.
			t.Errorf("%s: the message names MIRABASE_API_KEY, not --key-env: %v", name, err)
		}
	}
	if ents, _ := os.ReadDir(r.env.Home); len(ents) != 0 {
		t.Fatalf("something was written: %v", ents)
	}
}

const dshWant = `- insert:
    - id: mirabase
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: mirabase
        transport: streamable-http
        url: "https://api.mirabase.io/mcp/lean"
        headers:
          Authorization: !!js '` + "`Bearer ${process.env.MIRABASE_API_KEY ?? \"\"}`" + `'
`

// DeepSeek Harness: the item goes into the home patch layer between two marker lines; the person's own patches stay,
// and a second run changes nothing. The marker lines are the ones integrations/mcp writes (src/install.ts).
func TestDeepSeekHarnessHomePatch(t *testing.T) {
	r := setup(t)
	if cordisBegin != "# >>> mirabase: Mirabase MCP server (written by the Mirabase installer, which replaces this block)" || cordisEnd != "# <<< mirabase" {
		t.Fatalf("markers changed: %q %q", cordisBegin, cordisEnd)
	}
	file := filepath.Join(r.env.Home, ".dsh", "cordis.patch.yml")
	s := r.one(Options{Host: "deepseek-harness"})
	if s.Status != Written || s.File != file || !strings.Contains(s.Note, "environment") {
		t.Fatalf("%+v", s)
	}
	block := cordisBegin + "\n" + dshWant + cordisEnd + "\n"
	if got := readFile(t, file); got != block {
		t.Fatalf("file:\n%s", got)
	}
	if fi, _ := os.Stat(file); fi.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v", fi.Mode().Perm())
	}
	if s := r.one(Options{Host: "deepseek-harness"}); s.Status != Unchanged {
		t.Fatalf("second run: %+v", s)
	}
	// The person's patches before and after the block are kept; the block is replaced where it stands.
	before := "# my settings\n- id: web-search\n  disabled: true\n"
	after := "- id: other\n  disabled: true\n"
	os.WriteFile(file, []byte(before+"\n"+block+after), 0o600)
	if s := r.one(Options{Host: "deepseek-harness", Tools: "full"}); s.Status != Written {
		t.Fatalf("%+v", s)
	}
	full := strings.Replace(block, "/mcp/lean", "/mcp", 1)
	if got := readFile(t, file); got != before+"\n"+full+after {
		t.Fatalf("file:\n%s", got)
	}
	// The first run made the file, so the first backup is of the file as the person left it.
	if got := readFile(t, file+".mirabase-backup"); got != before+"\n"+block+after {
		t.Fatalf("backup:\n%s", got)
	}
	// DSH_HOME moves the file; --project has none to write.
	vars := map[string]string{"DSH_HOME": filepath.Join(r.env.Home, "elsewhere")}
	r.env.Getenv = func(k string) string { return vars[k] }
	if s := r.one(Options{Host: "deepseek-harness"}); s.File != filepath.Join(r.env.Home, "elsewhere", "cordis.patch.yml") || s.Status != Written {
		t.Fatalf("DSH_HOME: %+v", s)
	}
	if s := r.one(Options{Host: "deepseek-harness", Project: true}); s.Status != Skipped {
		t.Fatalf("project: %+v", s)
	}
	r.assertNoKeyOnDisk()
}

// A patch file the block cannot be added to safely is left alone, and the item is given to add by hand.
func TestDeepSeekHarnessFileItCannotEditSafelyIsLeftAlone(t *testing.T) {
	r := setup(t)
	file := filepath.Join(r.env.Home, ".dsh", "cordis.patch.yml")
	os.MkdirAll(filepath.Dir(file), 0o755)
	for name, text := range map[string]string{
		"entry added by hand":  "- insert:\n    - id: mirabase\n      name: x\n",
		"quoted id, commented": "- insert:\n    - name: x\n      id: 'mirabase'  # mine\n",
		"flow list":            "[]\n",
		"mapping":              "insert: []\n",
		"indented list":        "  - id: web-search\n    disabled: true\n",
		"end marker missing":   cordisBegin + "\n- insert: []\n",
	} {
		os.WriteFile(file, []byte(text), 0o600)
		for _, dry := range []bool{true, false} {
			s := r.one(Options{Host: "deepseek-harness", DryRun: dry})
			if s.Status != Manual || s.Snippet != dshWant || !strings.Contains(s.Note, "by hand") || readFile(t, file) != text {
				t.Errorf("%s (dry=%v): %+v\n%s", name, dry, s, readFile(t, file))
			}
		}
	}
	// Another server whose id only starts the same is someone else's, and comments alone are an empty list.
	for _, before := range []string{"- id: mirabase-dev\n  disabled: true\n", "# nothing yet\n"} {
		os.WriteFile(file, []byte(before), 0o600)
		if s := r.one(Options{Host: "deepseek-harness"}); s.Status != Written || readFile(t, file) != before+"\n"+cordisBegin+"\n"+dshWant+cordisEnd+"\n" {
			t.Errorf("%q: %+v\n%s", before, s, readFile(t, file))
		}
	}
}

func TestEditTOMLMultilineQuoteClosersAndUnclosedState(t *testing.T) {
	table := "[mcp_servers.mirabase]\nurl = \"https://api.mirabase.io/mcp/lean\"\nbearer_token_env_var = \"MIRABASE_API_KEY\"\n"

	for name, prefix := range map[string]string{
		"4-quote basic closer":   "arr = [\"\"\"hello\"\"\"\"]\n\n",
		"5-quote basic closer":   "arr = [\"\"\"hello\"\"\"\"\"]\n\n",
		"4-quote literal closer": "arr = ['''hello'''']\n\n",
		"5-quote literal closer": "arr = ['''hello''''']\n\n",
	} {
		t.Run(name, func(t *testing.T) {
			in := prefix + "[mcp_servers.mirabase]\nurl = \"https://old.example/mcp\"\n"
			got, status := editTOML(in, table)
			if status != tomlEdited {
				t.Fatalf("editTOML status = %v, want tomlEdited", status)
			}
			want := prefix + table
			if got != want {
				t.Fatalf("editTOML output mismatch:\ngot:\n%s\nwant:\n%s", got, want)
			}
		})
	}

	unclosedCases := map[string]string{
		"unclosed multiline basic":                          "note = \"\"\"unclosed\n",
		"unclosed multiline literal":                        "note = '''unclosed\n",
		"unclosed array":                                    "arr = [\n  \"a\",\n",
		"unclosed inline table":                             "t = { a = 1,\n",
		"existing mirabase table with unclosed later array": "[mcp_servers.mirabase]\nurl = \"https://old.example/mcp\"\n\n[mcp_servers.other]\ncommand = \"npx\"\nargs = [\n  \"-y\",\n",
	}
	for name, bad := range unclosedCases {
		t.Run(name, func(t *testing.T) {
			if got, status := editTOML(bad, table); status != tomlUnclosed {
				t.Fatalf("editTOML status = %v (got:\n%s), want tomlUnclosed", status, got)
			}
		})
	}

	// End-to-end Connect() on an unclosed config.toml with no mirabase server leaves the file untouched
	// and reports the dedicated unclosed-TOML note rather than claiming a mirabase server already exists.
	r := setup(t)
	file := filepath.Join(r.env.Home, ".codex", "config.toml")
	os.MkdirAll(filepath.Dir(file), 0o755)
	for name, bad := range unclosedCases {
		t.Run("connect_"+name, func(t *testing.T) {
			os.WriteFile(file, []byte(bad), 0o644)
			for _, dry := range []bool{true, false} {
				s := r.one(Options{Host: "codex", DryRun: dry})
				if s.Status != Manual {
					t.Fatalf("dry=%v: status = %v, want Manual", dry, s.Status)
				}
				if s.Note != unclosedTOML {
					t.Fatalf("dry=%v: note = %q, want %q", dry, s.Note, unclosedTOML)
				}
				if !strings.Contains(s.Snippet, "[mcp_servers.mirabase]\n"+codexWant) {
					t.Fatalf("dry=%v: snippet missing mirabase table:\n%s", dry, s.Snippet)
				}
				if got := readFile(t, file); got != bad {
					t.Fatalf("dry=%v: file was modified:\n%s", dry, got)
				}
			}
			if _, err := os.Stat(file + ".mirabase-backup"); err == nil {
				t.Fatalf("a backup was written for an unchanged unclosed TOML file")
			}
		})
	}

	// In --project mode, a symlink pointing outside the project directory keeps its "outside this directory" note
	// even if the target TOML file ends inside an unclosed construct.
	t.Run("connect_project_outside_symlink_unclosed", func(t *testing.T) {
		outsideDir := t.TempDir()
		outsideFile := filepath.Join(outsideDir, "config.toml")
		outsideText := "note = \"\"\"unclosed\n"
		if err := os.WriteFile(outsideFile, []byte(outsideText), 0o644); err != nil {
			t.Fatal(err)
		}
		projFile := filepath.Join(r.env.Cwd, ".codex", "config.toml")
		if err := os.MkdirAll(filepath.Dir(projFile), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(outsideFile, projFile); err != nil {
			t.Fatal(err)
		}
		s := r.one(Options{Host: "codex", Project: true})
		if s.Status != Manual || !strings.Contains(s.Note, "outside this directory") {
			t.Fatalf("expected outside-directory Manual note, got: %+v", s)
		}
		if got := readFile(t, outsideFile); got != outsideText {
			t.Fatalf("outside file was modified:\n%s", got)
		}
	})
}
