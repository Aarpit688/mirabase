// Package connect adds this server's MCP endpoint to an agent host (Claude Code, Codex, Cursor, VS Code, Devin Desktop,
// Claude Desktop, DeepSeek Harness) by editing the host's own config file. It starts no other program and makes no network request.
//
// It is the Go counterpart of integrations/mcp (src/index.ts and src/install.ts) and follows the same rules: no key
// is written to any file (an entry names the environment variable; Claude Desktop gets a placeholder), only the
// mirabase entry is touched, a file is copied to <file>.mirabase-backup before it changes, a file that is not plain
// JSON is left alone and the snippet is printed instead, and a second run changes nothing.
// Claude Code at user scope is the one case with no file to edit: the claude mcp add command is printed for the
// person to run. The config shapes are the ones in integrations/mcp/hosts/; connect_test.go compares against those
// files so the two cannot drift apart.
package connect

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/api"
)

// Hosts are the agent hosts connect knows, in the order of integrations/mcp.
var Hosts = []string{"claude-code", "codex", "cursor", "windsurf", "vscode", "claude-desktop", "deepseek-harness"}

var hostNames = map[string]string{
	"claude-code": "Claude Code", "codex": "Codex", "cursor": "Cursor", "windsurf": "Devin Desktop (formerly Windsurf)",
	"vscode": "VS Code", "claude-desktop": "Claude Desktop", "deepseek-harness": "DeepSeek Harness",
}

// HostName is the host's name as people write it.
func HostName(host string) string { return hostNames[host] }

// HostID is the host a person typed: an id of Hosts, or devin-desktop, Windsurf's name since June 2026.
func HostID(name string) string {
	if name == "devin-desktop" {
		return "windsurf"
	}
	return name
}

const (
	serverName    = "mirabase"
	DefaultKeyEnv = "MIRABASE_API_KEY"
	// CursorKeyEnv is the variable Cursor's entry names by default. It holds the same key, under a name that Cursor
	// passes on.
	CursorKeyEnv     = "MIRABASE_AUTH"
	mcpRemoteVersion = "0.16.6" // pinned, as in integrations/mcp
	// vscodeInputID is the prompt for the key that earlier versions declared in VS Code's file.
	vscodeInputID    = "mirabase-api-key"
	desktopKeyHolder = "Bearer <your Mirabase API key>"
)

// Options says what to connect and how.
type Options struct {
	Host string
	// APIURL is the server's address; the endpoint is APIURL/mcp/lean, or APIURL/mcp with Tools "full".
	APIURL string
	Tools  string
	KeyEnv string
	// Project writes the project file in the current directory instead of the user-level one.
	Project bool
	DryRun  bool
	// root is the directory a --project run may write in.
	root string
}

type resolved struct {
	url, keyEnv string
	// held is the Authorization value one file keeps, because the person put the key itself there; see devinKey.
	held string
}

var keyEnvPattern = regexp.MustCompile(`^[A-Z_][A-Z0-9_]*$`)

func resolve(o Options) (resolved, error) {
	if o.Tools != "" && o.Tools != "lean" && o.Tools != "full" {
		return resolved{}, errors.New("--tools is lean (a short tool list for memory and files) or full (every tool)")
	}
	// A user name or password in the URL would be copied into the config; the key goes in the header. Checked before
	// the shared rule, whose message names MIRABASE_API_KEY although --key-env may name another variable.
	if u, err := url.Parse(strings.TrimSpace(o.APIURL)); err == nil && u.User != nil {
		return resolved{}, errors.New("MIRABASE_API_URL must not contain a user name or password; the key stays in the environment")
	}
	// The rule every command applies to MIRABASE_API_URL before the key goes there: no plain http to a public host, and
	// no query or fragment, after which the MCP path appended below would not be part of the path. The host is stricter
	// below.
	if err := api.CheckBaseURL(o.APIURL); err != nil {
		return resolved{}, err
	}
	base := strings.TrimRight(o.APIURL, "/")
	endpoint := base + "/mcp/lean"
	if o.Tools == "full" {
		endpoint = base + "/mcp"
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Hostname() == "" {
		return resolved{}, errors.New("MIRABASE_API_URL is not an address such as https://mirabase.example.com or http://127.0.0.1:4010")
	}
	local := u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost" || u.Hostname() == "::1"
	if u.Scheme != "https" && (u.Scheme != "http" || !local) {
		return resolved{}, errors.New("the MCP address must be https, or http on this machine (127.0.0.1, localhost or ::1): set MIRABASE_API_URL to such an address")
	}
	keyEnv := o.KeyEnv
	if keyEnv == "" {
		keyEnv = DefaultKeyEnv
	}
	if !keyEnvPattern.MatchString(keyEnv) {
		return resolved{}, fmt.Errorf("--key-env takes the name of an environment variable such as %s, not a key", DefaultKeyEnv)
	}
	return resolved{url: endpoint, keyEnv: keyEnv}, nil
}

type headers struct {
	Authorization string `json:"Authorization"`
}

// encode is json.Marshal without HTML escaping: the Claude Desktop placeholder contains < and >.
func encode(v any) json.RawMessage {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	if err := e.Encode(v); err != nil {
		panic(err)
	}
	return bytes.TrimSpace(b.Bytes())
}

// envHeaders names the key's variable as ${env:NAME}, or keeps the value the person put in its place.
func (r resolved) envHeaders() headers {
	if r.held != "" {
		return headers{r.held}
	}
	return headers{"Bearer ${env:" + r.keyEnv + "}"}
}

// cursorServer is Cursor's mcp.json entry: ${env:NAME} is expanded in url and headers. Devin Desktop's mcp_config.json
// takes the same one.
func cursorServer(r resolved) json.RawMessage {
	return encode(struct {
		URL     string  `json:"url"`
		Headers headers `json:"headers"`
	}{r.url, r.envHeaders()})
}

// windsurfServer is the entry for the file Windsurf kept under ~/.codeium, which Devin Desktop imports.
func windsurfServer(r resolved) json.RawMessage {
	return encode(struct {
		ServerURL string  `json:"serverUrl"`
		Headers   headers `json:"headers"`
	}{r.url, r.envHeaders()})
}

type httpServer struct {
	Type    string  `json:"type"`
	URL     string  `json:"url"`
	Headers headers `json:"headers"`
}

// claudeCodeProjectServer is the .mcp.json entry: Claude Code expands ${NAME} from each person's environment. VS Code
// takes the same entry, in .mcp.json and in GitHub Copilot's mcp-config.json.
func claudeCodeProjectServer(r resolved) json.RawMessage {
	return encode(httpServer{"http", r.url, headers{"Bearer ${" + r.keyEnv + "}"}})
}

// claudeDesktopServer starts mcp-remote, which connects with the header. authHeader is the placeholder, or the value
// the person already put in the file.
func claudeDesktopServer(r resolved, authHeader string) json.RawMessage {
	args := []string{"-y", "mcp-remote@" + mcpRemoteVersion, r.url, "--header", "Authorization:${AUTH_HEADER}"}
	if strings.HasPrefix(r.url, "http://") {
		args = append(args, "--allow-http")
	}
	return encode(struct {
		Command string   `json:"command"`
		Args    []string `json:"args"`
		Env     struct {
			AuthHeader string `json:"AUTH_HEADER"`
		} `json:"env"`
	}{"npx", args, struct {
		AuthHeader string `json:"AUTH_HEADER"`
	}{authHeader}})
}

// codexTable is the table for config.toml: Codex reads the key from the variable named in bearer_token_env_var.
func codexTable(r resolved) string {
	return fmt.Sprintf("[mcp_servers.%s]\nurl = %s\nbearer_token_env_var = %s\n", serverName, encode(r.url), encode(r.keyEnv))
}

// dshInsert is the insert item of a Cordis patch for DeepSeek Harness (dsh): one @deepseek-ai/dsh-mcp-client entry.
// The header is a !!js expression dsh evaluates when the entry starts, so the key comes from the environment dsh starts
// in (its .env files included); an unset variable sends "Bearer ", which the server refuses. The URL is a JSON string,
// which is also a YAML double-quoted scalar.
func dshInsert(r resolved) string {
	return "- insert:\n" +
		"    - id: " + serverName + "\n" +
		"      name: \"@deepseek-ai/dsh-mcp-client\"\n" +
		"      config:\n" +
		"        serverName: " + serverName + "\n" +
		"        transport: streamable-http\n" +
		"        url: " + string(encode(r.url)) + "\n" +
		"        headers:\n" +
		"          Authorization: !!js '`Bearer ${process.env." + r.keyEnv + " ?? \"\"}`'\n"
}

var plainShellWord = regexp.MustCompile(`^[A-Za-z0-9_./:%+=,~@-]+$`)

// shellWord is a word for a POSIX shell: as it is when plain, otherwise in single quotes.
func shellWord(s string) string {
	if plainShellWord.MatchString(s) {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'"'"'`) + "'"
}

// claudeCodeCommand is the claude mcp add command for every project of this user. The shell fills in the key.
func claudeCodeCommand(r resolved) string {
	return fmt.Sprintf(`claude mcp add --transport http --scope user %s %s --header "Authorization: Bearer $%s"`, serverName, shellWord(r.url), r.keyEnv)
}
