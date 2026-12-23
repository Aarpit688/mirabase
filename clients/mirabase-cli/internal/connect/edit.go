package connect

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"slices"
	"strings"
)

// object is a JSON object with its members in the order of the file, so that rewriting a config keeps the order the
// person or the host gave it. Values other than the ones changed are kept byte for byte.
type object []member

type member struct {
	key string
	val json.RawMessage
}

var errNotObject = errors.New("not a JSON object")

func parseObject(b []byte) (object, error) {
	dec := json.NewDecoder(bytes.NewReader(b))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return nil, errNotObject
	}
	o := object{}
	for dec.More() {
		t, err := dec.Token()
		if err != nil {
			return nil, err
		}
		key, ok := t.(string)
		if !ok {
			return nil, errNotObject
		}
		var val json.RawMessage
		if err := dec.Decode(&val); err != nil {
			return nil, err
		}
		o = append(o, member{key, val})
	}
	if _, err := dec.Token(); err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, errNotObject
	}
	return o, nil
}

func (o object) get(key string) (json.RawMessage, bool) {
	for _, m := range o {
		if m.key == key {
			return m.val, true
		}
	}
	return nil, false
}

// child is the object at key, or nil when there is none.
func (o object) child(key string) object {
	raw, _ := o.get(key)
	c, err := parseObject(raw)
	if err != nil {
		return nil
	}
	return c
}

// text is the string at key, or "" when there is none.
func (o object) text(key string) string {
	var s string
	raw, _ := o.get(key)
	if json.Unmarshal(raw, &s) != nil {
		return ""
	}
	return s
}

func (o *object) set(key string, val json.RawMessage) {
	for i, m := range *o {
		if m.key == key {
			(*o)[i].val = val
			return
		}
	}
	*o = append(*o, member{key, val})
}

// del removes key and reports whether it was there.
func (o *object) del(key string) bool {
	n := len(*o)
	*o = slices.DeleteFunc(*o, func(m member) bool { return m.key == key })
	return len(*o) < n
}

func (o object) raw() json.RawMessage {
	var b bytes.Buffer
	b.WriteByte('{')
	for i, m := range o {
		if i > 0 {
			b.WriteByte(',')
		}
		b.Write(encode(m.key))
		b.WriteByte(':')
		b.Write(m.val)
	}
	b.WriteByte('}')
	return b.Bytes()
}

func sameJSON(a, b json.RawMessage) bool {
	var x, y bytes.Buffer
	return json.Compact(&x, a) == nil && json.Compact(&y, b) == nil && bytes.Equal(x.Bytes(), y.Bytes())
}

var indentPattern = regexp.MustCompile(`^\{\r?\n([ \t]+)"`)

// editJSON applies change to the object in text (an empty or missing file is {}). ok is false when the file is not a
// JSON object this code may rewrite (comments, a syntax error). changed is false when change altered nothing; the
// file is then left exactly as it is.
func editJSON(text string, exists bool, change func(root *object) bool) (next string, changed, ok bool) {
	root := object{}
	if strings.TrimSpace(text) != "" {
		var err error
		if root, err = parseObject([]byte(text)); err != nil {
			return "", false, false
		}
	}
	if !change(&root) {
		return text, false, true
	}
	indent := "  "
	if m := indentPattern.FindStringSubmatch(text); exists && m != nil {
		indent = m[1]
	}
	var out bytes.Buffer
	if err := json.Indent(&out, root.raw(), "", indent); err != nil {
		return "", false, false
	}
	return out.String() + "\n", true, true
}

// setEntry sets section.mirabase to entry and reports whether that changed anything. ok is false when the section
// exists and is not an object.
func setEntry(root *object, section string, entry json.RawMessage) (changed, ok bool) {
	servers := object{}
	if raw, has := root.get(section); has {
		var err error
		if servers, err = parseObject(raw); err != nil {
			return false, false
		}
	}
	if old, has := servers.get(serverName); has && sameJSON(old, entry) {
		return false, true
	}
	servers.set(serverName, entry)
	root.set(section, servers.raw())
	return true, true
}

// dropEntry removes section.mirabase and reports whether it was there.
func dropEntry(root *object, section string) bool {
	raw, _ := root.get(section)
	servers, err := parseObject(raw)
	if err != nil || !servers.del(serverName) {
		return false
	}
	root.set(section, servers.raw())
	return true
}

// tomlState is what a line of TOML leaves open for the next one: a multi-line string, or an array or inline table.
type tomlState struct {
	str   string // the delimiter of the open multi-line string, or ""
	depth int
}

func (s *tomlState) open() bool { return s.str != "" || s.depth > 0 }

func (s *tomlState) scan(line string) {
	for i := 0; i < len(line); {
		if s.str != "" {
			j := strings.Index(line[i:], s.str)
			if j < 0 {
				return
			}
			i += j
			slashes := 0
			for k := i - 1; k >= 0 && line[k] == '\\'; k-- {
				slashes++
			}
			if s.str == `"""` && slashes%2 == 1 {
				i++
				continue
			}
			// TOML allows one or two quote characters immediately before the closing triple quote
			// (e.g. """hello"""" or '''hello'''''). Advance past up to two trailing matching quotes
			// so they are not re-parsed as the start of a new string.
			end := i + 3
			for extra := 0; extra < 2 && end < len(line) && line[end] == s.str[0]; extra++ {
				end++
			}
			i = end
			s.str = ""
			continue
		}
		switch c := line[i]; {
		case c == '#':
			return
		case strings.HasPrefix(line[i:], `"""`), strings.HasPrefix(line[i:], `'''`):
			s.str = line[i : i+3]
			i += 3
		case c == '"':
			for i++; i < len(line) && line[i] != '"'; i++ {
				if line[i] == '\\' {
					i++
				}
			}
			i++
		case c == '\'':
			for i++; i < len(line) && line[i] != '\''; i++ {
			}
			i++
		case c == '[' || c == '{':
			s.depth++
			i++
		case (c == ']' || c == '}') && s.depth > 0:
			s.depth--
			i++
		default:
			i++
		}
	}
}

var (
	plainTOMLHeader = regexp.MustCompile(`^\[([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)\]$`)
	simpleTOMLLine  = regexp.MustCompile(`^([A-Za-z0-9_-]+)\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z0-9_+.:-]+)\s*(?:#.*)?$`)
)

type tomlEditStatus int

const (
	tomlEdited tomlEditStatus = iota
	tomlNotSimple
	tomlUnclosed
)

// editTOML returns config.toml with url and bearer_token_env_var of [mcp_servers.mirabase] set as in table. It is
// edited as text, and only in the two cases that text editing gets right: the file does not define a mirabase server at
// all (the table is added at the end), or it has exactly one plain [mcp_servers.mirabase] header whose lines are single
// key = value lines (the two keys are set where they stand, every other line stays). Anything else (a comment on the
// header, a quoted or dotted key, an inline table, a value over several lines, a sub-table, a stdio server with a
// command) returns tomlNotSimple: appending would define the server twice and cutting would lose lines. A file that
// ends inside an unclosed multiline string, array, or inline table returns tomlUnclosed so the caller can explain that
// the file is incomplete rather than claiming a mirabase server already exists.
func editTOML(text, table string) (next string, status tomlEditStatus) {
	lines := strings.Split(text, "\n")
	const section = "mcp_servers"
	var st tomlState
	current := []string{} // the table the line is in; nil after a header this code does not parse
	start, end, count := -1, -1, 0
	inOwn := func() bool { return len(current) == 2 && current[0] == section && current[1] == serverName }
	seen := map[string]int{}
	for i, line := range lines {
		top := !st.open()
		st.scan(line)
		t := strings.TrimSpace(line)
		if !top || t == "" || strings.HasPrefix(t, "#") {
			continue
		}
		if strings.HasPrefix(t, "[") {
			if inOwn() && end < 0 {
				end = i
			}
			m := plainTOMLHeader.FindStringSubmatch(t)
			if m == nil {
				if strings.Contains(t, serverName) || strings.Contains(t, `\`) {
					return "", tomlNotSimple
				}
				current = nil
				continue
			}
			current = strings.Split(m[1], ".")
			if len(current) >= 2 && current[0] == section && current[1] == serverName {
				if len(current) > 2 {
					return "", tomlNotSimple
				}
				count++
				start = i
			}
			continue
		}
		if inOwn() {
			m := simpleTOMLLine.FindStringSubmatch(t)
			if m == nil || st.open() || m[1] == "command" {
				return "", tomlNotSimple
			}
			if _, dup := seen[m[1]]; dup {
				return "", tomlNotSimple
			}
			seen[m[1]] = i
			continue
		}
		// Outside the table: any other way to define the server from here.
		key, _, _ := strings.Cut(t, "=")
		atRoot := current != nil && len(current) == 0
		inSection := len(current) == 1 && current[0] == section
		if (atRoot || inSection || current == nil) && (strings.Contains(key, serverName) || strings.Contains(key, `\`)) {
			return "", tomlNotSimple
		}
		if (atRoot || current == nil) && strings.Trim(strings.TrimSpace(key), `"'`) == section {
			return "", tomlNotSimple
		}
	}
	if st.open() {
		return "", tomlUnclosed
	}
	if count > 1 {
		return "", tomlNotSimple
	}
	if count == 0 {
		body := strings.TrimRight(text, "\n")
		if body == "" {
			return table, tomlEdited
		}
		return body + "\n\n" + table, tomlEdited
	}
	if end < 0 {
		end = len(lines)
	}
	// New keys go after the table's last line, before the blank lines that separate it from the next table.
	last := end
	for last > start+1 && strings.TrimSpace(lines[last-1]) == "" {
		last--
	}
	out := append([]string{}, lines[:last]...)
	for _, want := range strings.Split(strings.TrimSuffix(table, "\n"), "\n")[1:] {
		m := simpleTOMLLine.FindStringSubmatch(want)
		i, has := seen[m[1]]
		switch {
		case !has:
			out = append(out, want)
		case simpleTOMLLine.FindStringSubmatch(strings.TrimSpace(lines[i]))[2] != m[2]:
			out[i] = want
		}
	}
	out = append(out, lines[last:]...)
	next = strings.Join(out, "\n")
	if !strings.HasSuffix(next, "\n") {
		next += "\n"
	}
	return next, tomlEdited
}

// The comment lines around the block connect owns in a dsh patch file. integrations/mcp writes the same two lines.
const (
	cordisBegin = "# >>> " + serverName + ": Mirabase MCP server (written by the Mirabase installer, which replaces this block)"
	cordisEnd   = "# <<< " + serverName
)

var cordisOwnID = regexp.MustCompile(`^\s*(?:-\s+)?id:\s*["']?` + serverName + `["']?\s*(?:#.*)?$`)

// editCordisPatch sets the mirabase block in a dsh patch file (cordis.patch.yml, a YAML list of patches). It is
// edited as text: the block between the two marker comments is replaced where it stands, or added at the end, and
// every other line stays. ok is false when that cannot be done safely: the file is not a block list starting at the
// first column (a list in flow style, a mapping), the block's end marker is missing, or a mirabase entry was added by
// hand outside the block (a second one would be a duplicate).
func editCordisPatch(text, insert string) (next string, ok bool) {
	block := cordisBegin + "\n" + strings.TrimSuffix(insert, "\n") + "\n" + cordisEnd
	lines := strings.Split(text, "\n")
	start, stop := -1, -1
	for i, line := range lines {
		if start < 0 && strings.TrimRight(line, " \t\r") == cordisBegin {
			start = i
		} else if start >= 0 && strings.TrimRight(line, " \t\r") == cordisEnd {
			stop = i
			break
		}
	}
	if start >= 0 && stop < 0 {
		return "", false
	}
	rest := lines
	if start >= 0 {
		rest = append(append([]string{}, lines[:start]...), lines[stop+1:]...)
	}
	for _, line := range rest {
		if cordisOwnID.MatchString(line) {
			return "", false
		}
	}
	for _, line := range rest {
		t := strings.TrimSpace(line)
		if t == "" || strings.HasPrefix(t, "#") {
			continue
		}
		if strings.TrimRight(line, "\r") != "-" && !strings.HasPrefix(line, "- ") && !strings.HasPrefix(line, "-\t") {
			return "", false
		}
		break
	}
	if start >= 0 {
		out := append(append(append([]string{}, lines[:start]...), block), lines[stop+1:]...)
		next = strings.Join(out, "\n")
		if !strings.HasSuffix(next, "\n") {
			next += "\n"
		}
		return next, true
	}
	body := strings.TrimRight(text, "\n")
	if strings.TrimSpace(body) == "" {
		return block + "\n", true
	}
	return body + "\n\n" + block + "\n", true
}
