// Package ignore implements the default ignore rules and .mirabaseignore, which uses gitignore syntax.
package ignore

import (
	"bufio"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Defaults are the paths ignored by default: version-control and dependency directories, the state that note-taking
// apps, editors and operating systems keep next to the files (an Obsidian vault's .obsidian/ and .trash/, swap, lock
// and backup files, Thumbs.db), and temporary files. None of it is content somebody wrote, and a synced vault would
// otherwise turn plugin settings and half-written temp files into search results and memories. A user rule such as
// !.obsidian/ in .mirabaseignore uploads one again. The last two are mirabase pull's record of what it downloaded
// (pull.ManifestName) and the temporary files it downloads into: local bookkeeping that sync and mount must not upload.
var Defaults = []string{
	".git/", "node_modules/", ".venv/", "__pycache__/", ".DS_Store",
	".obsidian/", ".trash/",
	"*.tmp", "*.temp", "*.swp", "*.swo", "*~", ".#*", "~$*", ".~lock.*#",
	"Thumbs.db", "desktop.ini",
	".mirabase-pull.json", ".mirabase-pull-*.tmp",
}

// DefaultsSummary names the default patterns briefly, for messages.
const DefaultsSummary = ".git/, node_modules/, .venv/, __pycache__/, app and OS state (.obsidian/, .trash/, .DS_Store, Thumbs.db), editor swap, lock and backup files, *.tmp"

// Secrets are files that usually hold credentials, ignored by default after Defaults. The patterns follow common
// .gitignore templates: environment files (but not their committed examples), private keys and certificates bundles,
// and credential files of common tools. A user rule such as !.env in .mirabaseignore uploads one again.
var Secrets = []string{
	".env", ".env.*", "!.env.example", "!.env.sample", "!.env.template", "!.env.dist",
	// Not *.key: Keynote documents use that extension. Add it to .mirabaseignore where it means a private key.
	"*.pem", "*.p12", "*.pfx", "*.jks", "*.keystore",
	"id_rsa", "id_dsa", "id_ecdsa", "id_ed25519",
	".netrc", ".npmrc", ".pypirc", ".git-credentials", ".htpasswd",
	".ssh/", ".aws/", ".gnupg/",
	"credentials.json", "service-account*.json", "*.tfvars", "terraform.tfstate*",
}

// SecretsSummary names the secret patterns briefly, for messages.
const SecretsSummary = ".env and .env.* (not .env.example), private keys (*.pem, *.p12, id_rsa...), credential files (.netrc, .npmrc, .aws/, credentials.json...)"

// FileName is the name of the user's rules file.
const FileName = ".mirabaseignore"

type rule struct {
	re      *regexp.Regexp
	negate  bool
	dirOnly bool
}

// Matcher decides whether a path stays local only.
type Matcher struct {
	rules []rule
}

// New builds a Matcher from the default rules and Secrets, followed by the user's rules, which can negate a default
// with !.
func New(userRules string) *Matcher {
	m := &Matcher{}
	for _, p := range Defaults {
		m.add(p)
	}
	for _, p := range Secrets {
		m.add(p)
	}
	sc := bufio.NewScanner(strings.NewReader(userRules))
	for sc.Scan() {
		m.add(sc.Text())
	}
	return m
}

func (m *Matcher) add(line string) {
	line = strings.TrimRight(line, " \t\r")
	if line == "" || strings.HasPrefix(line, "#") {
		return
	}
	r := rule{}
	if strings.HasPrefix(line, "!") {
		r.negate = true
		line = line[1:]
	} else if strings.HasPrefix(line, `\`) {
		line = line[1:]
	}
	if strings.HasSuffix(line, "/") {
		r.dirOnly = true
		line = strings.TrimRight(line, "/")
	}
	if line == "" {
		return
	}
	anchored := strings.Contains(line, "/")
	line = strings.TrimPrefix(line, "/")
	expr := "^"
	if !anchored {
		expr += "(?:.*/)?"
	}
	body, ok := translate(line)
	if !ok {
		return
	}
	expr += body + "$"
	re, err := regexp.Compile(expr)
	if err != nil {
		return
	}
	r.re = re
	m.rules = append(m.rules, r)
}

func translate(p string) (string, bool) {
	var b strings.Builder
	for i := 0; i < len(p); i++ {
		c := p[i]
		switch c {
		case '*':
			if i+1 < len(p) && p[i+1] == '*' {
				if i+2 < len(p) && p[i+2] == '/' {
					b.WriteString("(?:.*/)?")
					i += 2
				} else {
					b.WriteString(".*")
					i++
				}
			} else {
				b.WriteString("[^/]*")
			}
		case '?':
			b.WriteString("[^/]")
		case '[':
			expr, next, ok := translateCharClass(p, i)
			if !ok {
				return "", false
			}
			b.WriteString(expr)
			i = next
		default:
			b.WriteString(regexp.QuoteMeta(string(c)))
		}
	}
	return b.String(), true
}

func escapeClassRune(r rune) string {
	switch r {
	case '\\', ']', '-', '^', '[':
		return `\` + string(r)
	default:
		return string(r)
	}
}

type classAtom struct {
	r       rune
	escaped bool
	posix   string
}

var posixClasses = map[string]bool{
	"alnum": true, "alpha": true, "blank": true, "cntrl": true,
	"digit": true, "graph": true, "lower": true, "print": true,
	"punct": true, "space": true, "upper": true, "xdigit": true,
}

func posixClassPositive(name string) string {
	switch name {
	case "punct":
		// ASCII [:punct:] without '/' (0x2F).
		return `\x21-\x2e\x3a-\x40\x5b-\x60\x7b-\x7e`
	case "graph":
		// ASCII [:graph:] without '/' (0x2F).
		return `\x21-\x2e\x30-\x7e`
	case "print":
		// ASCII [:print:] without '/' (0x2F).
		return `\x20-\x2e\x30-\x7e`
	default:
		return "[:" + name + ":]"
	}
}

// translateCharClass turns a glob [...] class at p[start] into a regexp expression that never matches '/'.
// A leading ']' (immediately after '[' or '[!' / '[^') is treated as a literal member of the class, a backslash
// escapes the next character (including ']', '-', and '\') both when locating the closing ']' and when parsing ranges,
// and git's POSIX character classes ([:digit:], [:punct:], ...) are kept intact rather than split on their inner ']'.
// An unknown [:name:] class (including empty [::]) returns ok=false so the caller drops the rule, matching git.
func translateCharClass(p string, start int) (string, int, bool) {
	k := start + 1
	neg := false
	if k < len(p) && (p[k] == '!' || p[k] == '^') {
		neg = true
		k++
	}
	var atoms []classAtom
	closeIdx := -1
	for idx := k; idx < len(p); {
		if p[idx] == ']' && len(atoms) > 0 {
			closeIdx = idx
			break
		}
		if p[idx] == '[' && idx+1 < len(p) && p[idx+1] == ':' {
			if end := strings.IndexByte(p[idx+2:], ']'); end > 0 && p[idx+2+end-1] == ':' {
				name := p[idx+2 : idx+2+end-1]
				if !posixClasses[name] {
					return "", 0, false
				}
				atoms = append(atoms, classAtom{posix: name})
				idx += 2 + end + 1
				continue
			}
		}
		if p[idx] == '\\' {
			if idx+1 >= len(p) {
				break
			}
			r, size := utf8.DecodeRuneInString(p[idx+1:])
			atoms = append(atoms, classAtom{r: r, escaped: true})
			idx += 1 + size
			continue
		}
		r, size := utf8.DecodeRuneInString(p[idx:])
		atoms = append(atoms, classAtom{r: r, escaped: false})
		idx += size
	}
	if closeIdx < 0 {
		return `\[`, start, true
	}

	isRangeAt := func(idx int) bool {
		return idx+2 < len(atoms) &&
			atoms[idx].posix == "" &&
			atoms[idx+1].posix == "" && atoms[idx+1].r == '-' && !atoms[idx+1].escaped &&
			atoms[idx+2].posix == ""
	}

	var b strings.Builder
	if neg {
		b.WriteString("[^")
		for idx := 0; idx < len(atoms); idx++ {
			if isRangeAt(idx) {
				b.WriteString(escapeClassRune(atoms[idx].r))
				b.WriteByte('-')
				b.WriteString(escapeClassRune(atoms[idx+2].r))
				idx += 2
				continue
			}
			if atoms[idx].posix != "" {
				b.WriteString("[:")
				b.WriteString(atoms[idx].posix)
				b.WriteString(":]")
				continue
			}
			b.WriteString(escapeClassRune(atoms[idx].r))
		}
		b.WriteString("/]")
		return b.String(), closeIdx, true
	}

	wrote := false
	b.WriteByte('[')
	writeRange := func(lo, hi rune) {
		if lo > hi {
			b.WriteString(escapeClassRune(lo))
			b.WriteByte('-')
			b.WriteString(escapeClassRune(hi))
			wrote = true
			return
		}
		if lo == hi {
			if lo != '/' {
				b.WriteString(escapeClassRune(lo))
				wrote = true
			}
			return
		}
		if lo <= '/' && '/' <= hi {
			if lo < '/' {
				if lo == '/'-1 {
					b.WriteString(escapeClassRune(lo))
				} else {
					b.WriteString(escapeClassRune(lo))
					b.WriteByte('-')
					b.WriteString(escapeClassRune('/' - 1))
				}
				wrote = true
			}
			if hi > '/' {
				if hi == '/'+1 {
					b.WriteString(escapeClassRune(hi))
				} else {
					b.WriteString(escapeClassRune('/' + 1))
					b.WriteByte('-')
					b.WriteString(escapeClassRune(hi))
				}
				wrote = true
			}
			return
		}
		b.WriteString(escapeClassRune(lo))
		b.WriteByte('-')
		b.WriteString(escapeClassRune(hi))
		wrote = true
	}
	for idx := 0; idx < len(atoms); idx++ {
		if isRangeAt(idx) {
			writeRange(atoms[idx].r, atoms[idx+2].r)
			idx += 2
			continue
		}
		if atoms[idx].posix != "" {
			b.WriteString(posixClassPositive(atoms[idx].posix))
			wrote = true
			continue
		}
		if atoms[idx].r == '/' {
			continue
		}
		b.WriteString(escapeClassRune(atoms[idx].r))
		wrote = true
	}
	if !wrote {
		// Class matched only '/', which cannot match inside a path segment.
		return "[^\x00-\U0010ffff]", closeIdx, true
	}
	b.WriteByte(']')
	return b.String(), closeIdx, true
}

func (m *Matcher) one(rel string, isDir bool) (ignored, hit bool) {
	for _, r := range m.rules {
		if r.dirOnly && !isDir {
			continue
		}
		if r.re.MatchString(rel) {
			ignored, hit = !r.negate, true
		}
	}
	return ignored, hit
}

// Match reports whether the absolute path p (starting with /) is ignored. As in git, everything under an ignored
// directory is ignored. Pass known=false when it is unknown whether the last element is a directory: .git can be a
// directory or a worktree pointer file, and both match.
func (m *Matcher) Match(p string, isDir, known bool) bool {
	if len(p) > 1 && strings.HasSuffix(p, "/") {
		isDir = true
		known = true
	}
	rel := strings.TrimRight(strings.TrimPrefix(p, "/"), "/")
	if rel == "" {
		return false
	}
	parts := strings.Split(rel, "/")
	for i := 1; i < len(parts); i++ {
		if ig, _ := m.one(strings.Join(parts[:i], "/"), true); ig {
			return true
		}
	}
	if !known {
		if ig, hit := m.one(rel, true); hit {
			return ig
		}
		ig, _ := m.one(rel, false)
		return ig
	}
	ig, _ := m.one(rel, isDir)
	return ig
}
