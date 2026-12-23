package connect

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// Env is the machine connect works on. Tests replace it.
type Env struct {
	Home, GOOS, Cwd string
	Getenv          func(string) string
}

// Step statuses.
const (
	Written    = "written"
	Unchanged  = "unchanged"
	WouldWrite = "would-write"
	Manual     = "manual"
	Skipped    = "skipped"
	// Failed: this location could not be read or written; Note says why. Other locations were still handled.
	Failed = "failed"
)

// Step is one file or command of a host.
type Step struct {
	Host   string
	Status string
	// File is the file concerned, when there is one.
	File string
	// Target is where File leads when File is a symbolic link: the file that is changed.
	Target string
	// Note is what is left for the person to do, or why nothing was written.
	Note string
	// Change is what this step does to an entry that is already there, for the plan. Only Cursor's step sets it.
	Change string
	// Snippet is, for Manual, the command to run or the entry to add.
	Snippet string
	// KeyInFile: the entry holds a key the person put in, so the host reads no variable.
	KeyInFile bool
}

// Pending reports whether any step would change something once confirmed.
func Pending(steps []Step) bool {
	return slices.ContainsFunc(steps, func(s Step) bool { return s.Status == WouldWrite })
}

func (e Env) configHome() string {
	switch e.GOOS {
	case "darwin":
		return filepath.Join(e.Home, "Library", "Application Support")
	case "windows":
		if d := e.Getenv("APPDATA"); d != "" {
			return d
		}
		return filepath.Join(e.Home, "AppData", "Roaming")
	}
	return e.xdgConfig()
}

func (e Env) xdgConfig() string {
	if d := e.Getenv("XDG_CONFIG_HOME"); d != "" {
		return d
	}
	return filepath.Join(e.Home, ".config")
}

// userFiles are the user-level files of a host: the first is the one written when none exists yet.
func (e Env) userFiles(host string) []string {
	config := e.configHome()
	switch host {
	case "codex":
		home := e.Getenv("CODEX_HOME")
		if home == "" {
			home = filepath.Join(e.Home, ".codex")
		}
		return []string{filepath.Join(home, "config.toml")}
	case "cursor":
		return []string{filepath.Join(e.Home, ".cursor", "mcp.json")}
	case "windsurf":
		// Devin Desktop has its own file under the config home, and imports the one Windsurf kept under ~/.codeium.
		devin := filepath.Join(e.xdgConfig(), "devin")
		if e.GOOS == "windows" {
			devin = filepath.Join(config, "devin")
		}
		return []string{filepath.Join(devin, "mcp_config.json"), filepath.Join(e.Home, ".codeium", "windsurf", "mcp_config.json")}
	case "vscode":
		// The file VS Code's default agent reads itself, which GitHub Copilot CLI reads too, and the editor's own.
		copilot := e.Getenv("COPILOT_HOME")
		if copilot == "" {
			copilot = filepath.Join(e.Home, ".copilot")
		}
		return []string{filepath.Join(copilot, "mcp-config.json"), filepath.Join(config, "Code", "User", "mcp.json")}
	case "claude-desktop":
		return []string{filepath.Join(config, "Claude", "claude_desktop_config.json")}
	case "deepseek-harness":
		// The home patch layer, which every dsh profile reads.
		home := e.Getenv("DSH_HOME")
		if home == "" {
			home = filepath.Join(e.Home, ".dsh")
		}
		return []string{filepath.Join(home, "cordis.patch.yml")}
	}
	return nil
}

// devinData is Devin Desktop's data folder, which is there once the app has run. The folder of Windsurf under ~/.codeium
// stays in use after the update, so it does not say which of the two is here.
func (e Env) devinData() string { return filepath.Join(e.configHome(), "Devin") }

// claudeDataMoved reports whether Claude Desktop keeps its data in %LOCALAPPDATA%\Claude-Data, as it does on Windows
// since version 5.1231.0 (November 2026). It no longer reads its file under %APPDATA% then, and the folder inside has no
// fixed name.
func (e Env) claudeDataMoved() bool {
	if e.GOOS != "windows" {
		return false
	}
	local := e.Getenv("LOCALAPPDATA")
	if local == "" {
		local = filepath.Join(e.Home, "AppData", "Local")
	}
	return exists(filepath.Join(local, "Claude-Data"))
}

func exists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// read returns a file's text and whether the file exists.
func read(file string) (string, bool, error) {
	b, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		return "", false, nil
	}
	return string(b), err == nil, err
}

// write replaces file with text. The first time, an existing file is copied to <file>.mirabase-backup, which a later
// run does not replace: the backup stays the file as it was before connect touched it. An existing file keeps its
// mode; a new one is readable only by its owner. The text is written to a new file beside it and moved into place, so
// a host reading it never sees half a file. A file that is a symbolic link is changed where the link points, and the
// link stays.
func write(file, text string, existed bool) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	mode := os.FileMode(0o600)
	if existed {
		real, err := filepath.EvalSymlinks(file)
		if err != nil {
			return err
		}
		file = real
		fi, err := os.Stat(file)
		if err != nil {
			return err
		}
		mode = fi.Mode().Perm()
		before, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		if err := writeNew(file+".mirabase-backup", before, mode); err != nil && !errors.Is(err, fs.ErrExist) {
			return err
		}
	}
	// CreateTemp picks a random name and opens it with O_EXCL: a file or link someone left at the name is not followed.
	f, err := os.CreateTemp(filepath.Dir(file), filepath.Base(file)+".mirabase-*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	err = f.Chmod(mode)
	if err == nil {
		_, err = f.WriteString(text)
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp, file)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

// writeNew creates name with data, and fails with fs.ErrExist when something is already there.
func writeNew(name string, data []byte, mode os.FileMode) error {
	f, err := os.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	_, err = f.Write(data)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(name)
	}
	return err
}

// resolvePath follows every symbolic link in p, for a file that may not exist yet: the part that exists is resolved
// and the rest is added back.
func resolvePath(p string) (string, error) {
	rest := ""
	for {
		real, err := filepath.EvalSymlinks(p)
		if err == nil {
			return filepath.Join(real, rest), nil
		}
		parent := filepath.Dir(p)
		if !errors.Is(err, fs.ErrNotExist) || parent == p {
			return "", err
		}
		rest, p = filepath.Join(filepath.Base(p), rest), parent
	}
}

// linkTarget is where file leads when it is a symbolic link, and "" when it is not one.
func linkTarget(file string) string {
	if fi, err := os.Lstat(file); err != nil || fi.Mode()&os.ModeSymlink == 0 {
		return ""
	}
	real, err := filepath.EvalSymlinks(file)
	if err != nil {
		return ""
	}
	return real
}

// outside reports where file really is when that is not under dir.
func outside(dir, file string) (string, bool) {
	root, err := resolvePath(dir)
	if err != nil {
		return file, true
	}
	real, err := resolvePath(file)
	if err != nil {
		return file, true
	}
	rel, err := filepath.Rel(root, real)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return real, true
	}
	return "", false
}

const notPlainJSON = "This file is not plain JSON (comments or a syntax error), or the place for the entry holds something else, so it was left as it is. Add the entry by hand."

const notPatchList = "This file is not a YAML list of patches that can be extended safely, or it already has a mirabase entry that was not written here, so it was left as it is. Add this item to it by hand."

const notSimpleTOML = "This file already defines a mirabase server in a form that cannot be edited safely as text, so it was left as it is. Set these two keys in it by hand."

const unclosedTOML = "This file ends inside an unclosed TOML string, array, or inline table, so it was left as it is. Close it, then run `mirabase connect` again."

// apply turns an edit into a step, writing the file unless this is a dry run.
func apply(host, file, next string, changed, ok, existed bool, snippet, note string, o Options) (Step, error) {
	target := linkTarget(file)
	if o.root != "" {
		// --project is a promise about this directory: a link that leads out of it is not followed.
		if real, out := outside(o.root, file); out {
			return Step{Host: host, Status: Manual, File: file, Target: target, Snippet: snippet,
				Note: fmt.Sprintf("This path leads to %s, outside this directory, so nothing was written. Add the entry there by hand, or remove the link.", real)}, nil
		}
	}
	switch {
	case !ok:
		return Step{Host: host, Status: Manual, File: file, Target: target, Snippet: snippet, Note: manualNote(file)}, nil
	case !changed:
		return Step{Host: host, Status: Unchanged, File: file, Target: target, Note: note}, nil
	case o.DryRun:
		return Step{Host: host, Status: WouldWrite, File: file, Target: target, Note: note}, nil
	}
	if err := write(file, next, existed); err != nil {
		return Step{}, fmt.Errorf("%s: %w", file, err)
	}
	return Step{Host: host, Status: Written, File: file, Target: target, Note: note}, nil
}

func manualNote(file string) string {
	switch filepath.Ext(file) {
	case ".toml":
		return notSimpleTOML
	case ".yml":
		return notPatchList
	}
	return notPlainJSON
}

func indented(v json.RawMessage) string {
	var out bytes.Buffer
	if err := json.Indent(&out, v, "", "  "); err != nil {
		return string(v)
	}
	return out.String()
}

// jsonStep sets section.mirabase in a JSON config file.
func jsonStep(host, file, section string, entry json.RawMessage, o Options, note string) (Step, error) {
	text, existed, err := read(file)
	if err != nil {
		return Step{}, fmt.Errorf("%s: %w", file, err)
	}
	sectionOK := true
	next, changed, ok := editJSON(text, existed, func(root *object) bool {
		c, valid := setEntry(root, section, entry)
		if !valid {
			sectionOK = false
		}
		return c
	})
	return apply(host, file, next, changed, ok && sectionOK, existed, jsonSnippet(section, entry), note, o)
}

// jsonSnippet is the entry as the person adds it by hand.
func jsonSnippet(section string, entry json.RawMessage) string {
	return indented(object{{section, object{{serverName, entry}}.raw()}}.raw())
}

// vscodeSteps writes the entry into file, which VS Code's default agent reads itself, filling in ${NAME}. From the
// editor's own file (editor) that agent gets no entry that asks for its key, and from the user's one none that names a
// variable. An entry an earlier version wrote into editor is taken out: the older agent reads both files and would list
// the server twice. readers says who reads file.
func vscodeSteps(file, editor string, r resolved, o Options, readers string) ([]Step, error) {
	step, err := jsonStep("vscode", file, "mcpServers", claudeCodeProjectServer(r), o, fmt.Sprintf(
		"VS Code 1.142 or newer reads this file, and so does %s. It takes %s from your login shell when it starts (on Windows, from your user variables): set it there, then quit VS Code and open it again.", readers, r.keyEnv))
	if err != nil {
		return nil, err
	}
	steps := []Step{step}
	text, existed, err := read(editor)
	switch {
	case err != nil:
		return append(steps, Step{Host: "vscode", Status: Failed, File: editor, Note: fmt.Sprintf("%s: %v", editor, err)}), nil
	case !existed || step.Status == Manual:
		// Without the new entry in place, the old one stays.
		return steps, nil
	}
	byHand := func(why string) []Step {
		return append(steps, Step{Host: "vscode", Status: Manual, File: editor, Target: linkTarget(editor),
			Note: fmt.Sprintf("%s, so it was left as it is. If it has a %s entry, delete it: VS Code uses the one in %s.", why, serverName, file)})
	}
	next, changed, ok := editJSON(text, true, func(root *object) bool {
		if !dropEntry(root, "servers") {
			return false
		}
		dropKeyInput(root)
		return true
	})
	if !ok {
		// A file with comments cannot be edited here; if it names the server, the person takes that entry out.
		if strings.Contains(text, `"`+serverName+`"`) {
			return byHand("This file is not plain JSON (comments or a syntax error)"), nil
		}
		return steps, nil
	}
	if !changed {
		return steps, nil
	}
	old, err := apply("vscode", editor, next, true, true, true, "", fmt.Sprintf("The %s entry here is removed: VS Code uses the one in %s.", serverName, file), o)
	switch {
	case err != nil:
		return append(steps, Step{Host: "vscode", Status: Failed, File: editor, Note: err.Error()}), nil
	case old.Status == Manual:
		return byHand("This path leads outside this directory"), nil
	}
	return append(steps, old), nil
}

// dropKeyInput takes out the prompt for the key that earlier versions declared in VS Code's file, unless a server still
// uses it.
func dropKeyInput(root *object) {
	servers, _ := root.get("servers")
	raw, _ := root.get("inputs")
	var inputs []json.RawMessage
	if json.Unmarshal(raw, &inputs) != nil || bytes.Contains(servers, []byte("${input:"+vscodeInputID+"}")) {
		return
	}
	left := slices.DeleteFunc(slices.Clone(inputs), func(in json.RawMessage) bool {
		var item struct {
			ID string `json:"id"`
		}
		return json.Unmarshal(in, &item) == nil && item.ID == vscodeInputID
	})
	switch {
	case len(left) == len(inputs):
	case len(left) == 0:
		root.del("inputs")
	default:
		root.set("inputs", encode(left))
	}
}

const desktopNote = "Claude Desktop does not read your shell's environment, so this is the one host that always needs the key in a file: open the file, replace the placeholder in AUTH_HEADER with \"Bearer <your key>\", keep the file readable only by you, then restart Claude Desktop."

const desktopMovedNote = "On Windows, Claude Desktop now keeps its file in a folder this command cannot name. In Claude Desktop, choose Edit config in Settings, Developer (newer versions: Settings, Desktop app, Extensions) to find it. Quit Claude Desktop, add this entry, replace the placeholder in AUTH_HEADER with \"Bearer <your key>\", and open it again."

func desktopStep(file string, r resolved, o Options, moved bool) (Step, error) {
	if moved {
		entry := object{{"mcpServers", object{{serverName, claudeDesktopServer(r, desktopKeyHolder)}}.raw()}}
		return Step{Host: "claude-desktop", Status: Manual, Note: desktopMovedNote, Snippet: indented(entry.raw())}, nil
	}
	// A key the person already put in is theirs: it is kept, and the rest of the entry is brought up to date.
	kept := ""
	if text, _, err := read(file); err == nil {
		var cfg struct {
			MCPServers map[string]struct {
				Env struct {
					AuthHeader string `json:"AUTH_HEADER"`
				} `json:"env"`
			} `json:"mcpServers"`
		}
		if json.Unmarshal([]byte(text), &cfg) == nil {
			if h := cfg.MCPServers[serverName].Env.AuthHeader; h != "" && h != desktopKeyHolder {
				kept = h
			}
		}
	}
	if kept != "" {
		return jsonStep("claude-desktop", file, "mcpServers", claudeDesktopServer(r, kept), o, "")
	}
	return jsonStep("claude-desktop", file, "mcpServers", claudeDesktopServer(r, desktopKeyHolder), o, desktopNote)
}

func codexStep(file string, r resolved, o Options, note string) (Step, error) {
	text, existed, err := read(file)
	if err != nil {
		return Step{}, fmt.Errorf("%s: %w", file, err)
	}
	table := codexTable(r)
	next, status := editTOML(text, table)
	step, err := apply("codex", file, next, next != text, status == tomlEdited, existed, table, note, o)
	if err == nil && status == tomlUnclosed && step.Status == Manual && step.Note == notSimpleTOML {
		step.Note = unclosedTOML
	}
	return step, err
}

const dshNote = "dsh reads the key from the environment it starts in (or $DSH_HOME/.env). Every profile picks the server up when it next starts."

// dshStep merges the insert item into dsh's home patch layer.
func dshStep(file string, r resolved, o Options) (Step, error) {
	text, existed, err := read(file)
	if err != nil {
		return Step{}, fmt.Errorf("%s: %w", file, err)
	}
	insert := dshInsert(r)
	next, ok := editCordisPatch(text, insert)
	return apply("deepseek-harness", file, next, next != text, ok, existed, insert, dshNote, o)
}

// claudeCodeUserStep is the command to run, and nothing more. Claude Code's user-level servers live in a state file
// the program rewrites itself, and its command stores the key in that file: so the command is left for the person to
// run, it is never run from here, and ~/.claude.json is neither read nor written.
func claudeCodeUserStep(r resolved) Step {
	return Step{
		Host: "claude-code", Status: Manual, Snippet: claudeCodeCommand(r),
		Note: "Run this once yourself: your shell fills in the key, and Claude Code then keeps it in its own file, ~/.claude.json. Or use --project to write .mcp.json here, which holds no key.",
	}
}

// cursorHidden are the endings of the variable names that Cursor does not pass on, in any case.
var cursorHidden = regexp.MustCompile(`(?i)_(?:TOKEN|KEY|SECRET)$`)

// CursorHides reports whether Cursor does not pass this variable on. Its step's note then says what to do next.
func CursorHides(variable string) bool { return cursorHidden.MatchString(variable) }

// cursorCopy is the name for a copy of this variable that Cursor passes on.
func cursorCopy(variable string) string {
	if variable == DefaultKeyEnv {
		return CursorKeyEnv
	}
	return cursorHidden.ReplaceAllString(variable, "_AUTH")
}

// cursorKeyNote is what the person sets so that Cursor finds the key in the variable from, when its entry names named:
// the copy of a variable that Cursor does not pass on, or such a variable itself, because the person chose it. It is ""
// when Cursor passes from on. The installer (integrations/mcp) says the same.
func cursorKeyNote(from, named string) string {
	ending := cursorHidden.FindString(from)
	if ending == "" {
		return ""
	}
	hidden := fmt.Sprintf("Cursor's Agents Window on macOS and Linux does not pass %s to MCP servers, because the name ends in %s: the server then answers 401. A fix is announced for Cursor 3.37: https://forum.cursor.com/t/179948/9", from, ending)
	copied := cursorCopy(from)
	add := fmt.Sprintf("this line to your shell profile, below the line that sets %s (on Windows, set %s as a user variable with the same value)", from, copied)
	line := fmt.Sprintf(`  export %s="$%s"`, copied, from)
	if named == from {
		return fmt.Sprintf("%s\nUntil then, add %s:\n%s\nThen open a new shell and run this again with --key-env %s.", hidden, add, line, copied)
	}
	return fmt.Sprintf("Cursor reads the key from %s. Add %s:\n%s\nThen quit Cursor and open it again. Opened from the Dock or a menu, it does not see a variable that is set only in this shell.\n%s", copied, add, line, hidden)
}

// cursorVariable is an Authorization value that holds a variable and nothing else.
var cursorVariable = regexp.MustCompile(`^Bearer \$\{env:(\w+)\}$`)

// builtAddress is how every address built here, or by the installer, ends.
var builtAddress = regexp.MustCompile(`/mcp(?:/(?:lean|full))?/?$`)

const notOurs = "This file already has a mirabase entry that does not look like one written here, so it was left as it is. Replace it with the entry below, or add the entry below under another name."

// cursorStep writes Cursor's entry into file. When the one that is there is for the same address and names a variable,
// only that name changes and the person's settings in it stay: earlier versions named MIRABASE_API_KEY, which Cursor does
// not pass on. An entry that does not look like one written here, such as one that starts a command, may be somebody
// else's and stays as it is. about is what else there is to say about file.
func cursorStep(file string, r resolved, o Options, about string) (Step, error) {
	text, _, err := read(file)
	if err != nil {
		return Step{}, fmt.Errorf("%s: %w", file, err)
	}
	root, _ := parseObject([]byte(text))
	servers := root.child("mcpServers")
	_, there := servers.get(serverName)
	current := servers.child(serverName)
	sent := current.child("headers")
	named := ""
	if m := cursorVariable.FindStringSubmatch(sent.text("Authorization")); m != nil {
		named = m[1]
	}
	// A name the person chose is written as it is, unless the entry already names its copy, as cursorKeyNote asks.
	from := r.keyEnv
	if copied := cursorCopy(from); o.KeyEnv == "" || named == copied {
		r.keyEnv = copied
	}
	shown := cursorServer(r)
	address := current.text("url")
	entry, change := shown, ""
	if named != "" && address == r.url {
		sent.set("Authorization", encode(r.envHeaders().Authorization))
		current.set("headers", sent.raw())
		entry = current.raw()
		if named != r.keyEnv {
			change = fmt.Sprintf("names %s in place of %s", r.keyEnv, named)
		}
	} else if there {
		change = "replaces the current entry"
	}
	var step Step
	if there && address != r.url && !builtAddress.MatchString(address) {
		step = Step{Host: "cursor", Status: Manual, File: file, Target: linkTarget(file), Note: notOurs}
	} else if step, err = jsonStep("cursor", file, "mcpServers", entry, o, about); err != nil {
		return Step{}, err
	} else {
		step.Change = change
	}
	if step.Status == Manual {
		step.Snippet = jsonSnippet("mcpServers", shown)
	}
	if hint := cursorKeyNote(from, r.keyEnv); hint != "" {
		step.Note = strings.TrimPrefix(step.Note+"\n"+hint, "\n")
	}
	return step, nil
}

// devinNote says what to do if Devin Desktop does not fill in the variable: its documentation does not say.
func devinNote(r resolved, instead string) string {
	return fmt.Sprintf("If the server answers 401, start Devin Desktop from a shell where %s is set. If that does not help, %s.", r.keyEnv, instead)
}

var writtenKey = regexp.MustCompile(`(?i)^Bearer\s+[^\s$]+$`)

// devinKey is the Authorization value of the entry in file when that entry is for this server and holds the key itself:
// the person put it there, as devinNote says, so it is kept. Otherwise it is "".
func devinKey(file string, r resolved) string {
	var cfg struct {
		MCPServers map[string]json.RawMessage `json:"mcpServers"`
	}
	var entry struct {
		URL       string  `json:"url"`
		ServerURL string  `json:"serverUrl"`
		Headers   headers `json:"headers"`
	}
	text, _, err := read(file)
	if err != nil || json.Unmarshal([]byte(text), &cfg) != nil || json.Unmarshal(cfg.MCPServers[serverName], &entry) != nil {
		return ""
	}
	u, err := url.Parse(r.url)
	if err != nil {
		return ""
	}
	server := u.Scheme + "://" + u.Host + "/"
	if !strings.HasPrefix(entry.URL, server) && !strings.HasPrefix(entry.ServerURL, server) || !writtenKey.MatchString(entry.Headers.Authorization) {
		return ""
	}
	return entry.Headers.Authorization
}

func (e Env) userSteps(r resolved, o Options) ([]Step, error) {
	files := e.userFiles(o.Host)
	one := func(s Step, err error) ([]Step, error) { return []Step{s}, err }
	switch o.Host {
	case "claude-code":
		return []Step{claudeCodeUserStep(r)}, nil
	case "codex":
		return one(codexStep(files[0], r, o, ""))
	case "cursor":
		return one(cursorStep(files[0], r, o, ""))
	case "windsurf":
		// Every location that is there is written; with none, the first. An older Windsurf alone gets no folder of Devin
		// Desktop's: on Windows that is the app's data folder, and with one there the app does not offer to copy the
		// person's settings from Windsurf.
		var present []string
		for _, f := range files {
			if exists(f) || exists(filepath.Dir(f)) || f == files[0] && exists(e.devinData()) {
				present = append(present, f)
			}
		}
		if len(present) == 0 {
			present = files[:1]
		}
		var steps []Step
		for _, f := range present {
			note := devinNote(r, "write the key itself in place of ${env:"+r.keyEnv+"} and keep this file readable only by you")
			if r.held = devinKey(f, r); r.held != "" {
				note = "The key in this file is kept."
			}
			entry := cursorServer(r)
			if f != files[0] {
				entry = windsurfServer(r)
			}
			s, err := jsonStep(o.Host, f, "mcpServers", entry, o, note)
			if err != nil {
				// The other location is still written and reported.
				s = Step{Host: o.Host, Status: Failed, File: f, Note: err.Error()}
			}
			s.KeyInFile = r.held != ""
			steps = append(steps, s)
		}
		return steps, nil
	case "vscode":
		return vscodeSteps(files[0], files[1], r, o, "GitHub Copilot CLI")
	case "deepseek-harness":
		return one(dshStep(files[0], r, o))
	default:
		return one(desktopStep(files[0], r, o, e.claudeDataMoved()))
	}
}

func (e Env) projectSteps(r resolved, o Options) ([]Step, error) {
	one := func(s Step, err error) ([]Step, error) { return []Step{s}, err }
	switch o.Host {
	case "claude-code":
		return one(jsonStep(o.Host, filepath.Join(e.Cwd, ".mcp.json"), "mcpServers", claudeCodeProjectServer(r), o,
			"Claude Code uses a repository's server only after you start claude in this folder, trust it and approve the server."))
	case "codex":
		return one(codexStep(filepath.Join(e.Cwd, ".codex", "config.toml"), r, o,
			"Codex reads a project's .codex/config.toml only in a project you have marked as trusted."))
	case "cursor":
		return one(cursorStep(filepath.Join(e.Cwd, ".cursor", "mcp.json"), r, o, "Cursor keeps a repository's server off until you select Enable."))
	case "windsurf":
		return one(jsonStep(o.Host, filepath.Join(e.Cwd, ".devin", "mcp_config.json"), "mcpServers", cursorServer(r), o,
			devinNote(r, "add the server to your own configuration instead (without --project)")))
	case "vscode":
		return vscodeSteps(filepath.Join(e.Cwd, ".mcp.json"), filepath.Join(e.Cwd, ".vscode", "mcp.json"), r, o, "Claude Code")
	}
	return []Step{{Host: o.Host, Status: Skipped, Note: HostName(o.Host) + " has no project-level MCP file. Run connect without --project."}}, nil
}

// Connect plans the changes for one host and, unless o.DryRun, makes them. Options that make no sense are refused
// before anything is written.
func Connect(e Env, o Options) ([]Step, error) {
	if !slices.Contains(Hosts, o.Host) {
		return nil, fmt.Errorf("unknown host %q; the hosts are %s", o.Host, strings.Join(Hosts, ", "))
	}
	r, err := resolve(o)
	if err != nil {
		return nil, err
	}
	if o.Project {
		o.root = e.Cwd
		return e.projectSteps(r, o)
	}
	return e.userSteps(r, o)
}

// KeyEnv is the environment variable that holds the key. The entry names it, or for Cursor a copy of it (cursorStep).
func KeyEnv(o Options) string {
	if o.KeyEnv == "" {
		return DefaultKeyEnv
	}
	return o.KeyEnv
}
