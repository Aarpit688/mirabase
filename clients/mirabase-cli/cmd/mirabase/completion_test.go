package main

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/connect"
)

// The completion table and the usage text list the same commands and subcommands.
func TestCompletionTableMatchesUsage(t *testing.T) {
	var fromUsage []string
	subs := map[string][]string{}
	for _, line := range strings.Split(usage, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 || fields[0] != "mirabase" || !strings.HasPrefix(line, "  mirabase ") {
			continue
		}
		fromUsage = append(fromUsage, fields[1])
		if fields[1] == "branch" || fields[1] == "git" || fields[1] == "completion" {
			subs[fields[1]] = strings.Split(fields[2], "|")
		}
	}
	fromUsage = append(fromUsage, "help") // printed by mirabase help, not listed in it
	if got := commandNames(nil); !reflect.DeepEqual(got, fromUsage) {
		t.Fatalf("completion commands %v, usage commands %v", got, fromUsage)
	}
	for _, c := range commands {
		want := subs[c.name]
		// connect's hosts are in its own list, not the usage synopsis.
		if c.name == "connect" {
			want = connect.Hosts
		}
		if !reflect.DeepEqual(c.sub, want) {
			t.Errorf("%s: completion offers %v, usage lists %v", c.name, c.sub, want)
		}
		if strings.ContainsAny(c.about, "':") {
			t.Errorf("%s: about line %q holds a quote or a colon", c.name, c.about)
		}
	}
}

func TestCompletionCommandLine(t *testing.T) {
	for _, args := range [][]string{nil, {"bash", "zsh"}, {"tcsh"}} {
		var out bytes.Buffer
		code, err := cmdCompletion(args, &out)
		var usage usageError
		if code != 2 || !errors.As(err, &usage) || out.Len() != 0 {
			t.Errorf("completion %v: code %d, error %v, output %q; want 2 and a usage error", args, code, err, out.String())
		}
	}
	for _, shell := range []string{"bash", "zsh", "fish"} {
		var out bytes.Buffer
		if code, err := cmdCompletion([]string{shell}, &out); code != 0 || err != nil || out.Len() == 0 {
			t.Errorf("completion %s: code %d, error %v, %d bytes", shell, code, err, out.Len())
		}
	}
}

// Every bash on this machine (macOS has bash 3.2 in /bin and often a newer one first in PATH) loads the script and
// completes commands, subcommands and directories with it.
func TestBashCompletionCompletes(t *testing.T) {
	dir := t.TempDir()
	script := filepath.Join(dir, "mirabase.bash")
	if err := os.WriteFile(script, []byte(bashCompletion()), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "sub dir"), 0o700); err != nil {
		t.Fatal(err)
	}
	// A file with the same prefix, which directory arguments do not complete to.
	if err := os.WriteFile(filepath.Join(dir, "sub.txt"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	shells := map[string]bool{}
	if p, err := exec.LookPath("bash"); err == nil {
		shells[p] = true
	}
	if _, err := os.Stat("/bin/bash"); err == nil {
		shells["/bin/bash"] = true
	}
	if len(shells) == 0 {
		t.Skip("no bash on this machine")
	}
	cases := []struct {
		words string
		cword int
		want  []string
	}{
		{"mirabase br", 1, []string{"branch"}},
		{"mirabase co", 1, []string{"connect", "completion"}},
		{"mirabase branch che", 2, []string{"checkpoint", "checkpoints"}},
		{"mirabase connect cl", 2, []string{"claude-code", "claude-desktop"}},
		{"mirabase git w", 2, []string{"worktree"}},
		{"mirabase branch merge x", 3, nil},
		{"mirabase sync " + strings.ReplaceAll(filepath.Join(dir, "sub"), " ", `\ `), 2, []string{filepath.Join(dir, "sub dir")}},
	}
	for shell := range shells {
		if out, err := exec.Command(shell, "-n", script).CombinedOutput(); err != nil {
			t.Fatalf("%s -n: %v\n%s", shell, err, out)
		}
		for _, c := range cases {
			// COMP_WORDS is built by the shell from the quoted words, as readline does.
			prog := `source "$1"; eval "COMP_WORDS=($2)"; COMP_CWORD=$3; _mirabase; printf '%s\n' "${COMPREPLY[@]}"`
			cmd := exec.Command(shell, "-c", prog, "test", script, c.words, strconv.Itoa(c.cword))
			var stdout bytes.Buffer
			cmd.Stdout = &stdout
			if err := cmd.Run(); err != nil {
				t.Fatalf("%s %q: %v", shell, c.words, err)
			}
			var got []string
			for _, l := range strings.Split(stdout.String(), "\n") {
				if l != "" {
					got = append(got, l)
				}
			}
			if !reflect.DeepEqual(got, c.want) {
				t.Errorf("%s %q: completes to %q, want %q", shell, c.words, got, c.want)
			}
		}
	}
}

// zsh and fish check the syntax of their script when they are installed.
func TestOtherShellsParseCompletion(t *testing.T) {
	for _, c := range []struct{ shell, script string }{{"zsh", zshCompletion()}, {"fish", fishCompletion()}} {
		t.Run(c.shell, func(t *testing.T) {
			path, err := exec.LookPath(c.shell)
			if err != nil {
				t.Skipf("%s is not installed", c.shell)
			}
			file := filepath.Join(t.TempDir(), "mirabase."+c.shell)
			if err := os.WriteFile(file, []byte(c.script), 0o600); err != nil {
				t.Fatal(err)
			}
			if out, err := exec.Command(path, "-n", file).CombinedOutput(); err != nil {
				t.Fatalf("%s -n: %v\n%s", c.shell, err, out)
			}
		})
	}
}
