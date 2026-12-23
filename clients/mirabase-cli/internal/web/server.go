// Package web serves the local Mirabase web interface. A binary built with the console bundle (console.go) serves the
// console: the application Mirabase Cloud serves, without its account system. Without the bundle, or with
// Options.Classic, it serves the classic dashboard in assets/: processing queue and usage, agent hosts and keys, Spaces
// and files, and a page to try retrieval. Both run under the same rules.
//
// The server holds the user's API key in memory and forwards /api/mirabase/v2/* to the engine with it, so whoever can
// make it answer owns the user's library. Three things keep that to the dashboard's own page:
//
//   - It only answers requests whose Host is a loopback name with the listening port. A page on another site whose
//     name was pointed at 127.0.0.1 (DNS rebinding) still sends its own name as Host and is refused.
//   - Every /api/ request carries a token made when the process starts. The token is written into the page the server
//     serves at /; a page from another origin cannot read that page, so it cannot learn the token, and a cross-site form
//     cannot set the header at all. Origin and Sec-Fetch-Site are checked as well.
//   - The page runs under a Content-Security-Policy without inline script, and builds everything it shows from the
//     library (file names, Space names, search hits) as text nodes, so stored text cannot run as script here.
package web

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/api"
	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/connect"
)

//go:embed assets/index.html assets/app.js assets/styles.css
var embeddedAssets embed.FS

const (
	// TokenHeader carries the per-process token on every /api/ request.
	TokenHeader = "X-Mirabase-Dashboard"
	// tokenPlaceholder is replaced by the token when index.html is served.
	tokenPlaceholder = "{{DASHBOARD_TOKEN}}"
	// UpstreamTypeHeader tells the page the media type the engine gave a proxied response, which the proxy itself
	// replaces with a type a browser will not render.
	UpstreamTypeHeader = "X-Mirabase-Upstream-Type"

	pageCSP  = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
	inertCSP = "default-src 'none'; sandbox"

	// proxyBodyMax is the largest request body the proxy forwards: the API's own limit for one file write.
	proxyBodyMax = 16 << 20
)

// assetTypes are the files served under /assets/, and nothing else is.
var assetTypes = map[string]string{
	"app.js":     "text/javascript; charset=utf-8",
	"styles.css": "text/css; charset=utf-8",
}

// Options configures the dashboard server.
type Options struct {
	Client  *api.Client
	WorkDir string
	Version string
	Env     *connect.Env
	// ListenAddr is the address the listener is bound to, as host:port. It must be a loopback address. Requests whose
	// Host header is not a loopback name with this port are refused.
	ListenAddr string
	// Console is the console bundle to serve instead of the one built into the binary (tests).
	Console fs.FS
	// Classic serves the classic dashboard even when the binary carries the console.
	Classic bool
}

// Server handles the dashboard's HTTP requests.
type Server struct {
	mu      sync.RWMutex
	client  *api.Client
	workDir string
	version string
	env     connect.Env
	port    string
	token   string
	index   []byte
	mux     *http.ServeMux
	// console is the console bundle, nil when the classic dashboard is served; consolePage is its index.html as built.
	console     fs.FS
	consolePage []byte
}

// ValidateListenAddr reports why addr cannot be the dashboard's listening address. The dashboard holds an API key and
// has no sign-in, so it listens on this machine only: 127.0.0.1 (or another 127.x address), [::1] or localhost, with a
// port. There is no way to turn this off.
func ValidateListenAddr(addr string) error {
	refuse := func(why string) error {
		return fmt.Errorf("--addr %q %s; the dashboard holds your API key and only listens on this machine, for example 127.0.0.1:4011", addr, why)
	}
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return refuse("is not host:port")
	}
	if host == "" {
		return refuse("names no host, which would listen on every network interface")
	}
	if !validPort(port) {
		return refuse("has no valid port")
	}
	if !loopbackHost(host) {
		return refuse("is not a loopback address")
	}
	return nil
}

func validPort(port string) bool {
	if port == "" || len(port) > 5 {
		return false
	}
	n := 0
	for _, r := range port {
		if r < '0' || r > '9' {
			return false
		}
		n = n*10 + int(r-'0')
	}
	return n <= 65535
}

// loopbackHost reports whether host is localhost or a loopback IP address. Names other than localhost are refused even
// when they resolve to 127.0.0.1 today: what a name resolves to is not this machine's decision.
func loopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// NewServer constructs a dashboard Server.
func NewServer(opts Options) (*Server, error) {
	if err := ValidateListenAddr(opts.ListenAddr); err != nil {
		return nil, err
	}
	_, port, _ := net.SplitHostPort(opts.ListenAddr)
	if opts.Client == nil {
		c, err := api.NewOptionalFromEnv()
		if err != nil {
			return nil, err
		}
		opts.Client = c
	}
	wd := opts.WorkDir
	if wd == "" {
		wd, _ = os.Getwd()
	}
	env := connect.Env{GOOS: runtime.GOOS, Cwd: wd, Getenv: os.Getenv}
	if opts.Env != nil {
		env = *opts.Env
	} else {
		env.Home, _ = os.UserHomeDir()
	}
	if env.Getenv == nil {
		env.Getenv = os.Getenv
	}
	ver := opts.Version
	if ver == "" {
		ver = "dev"
	}
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return nil, fmt.Errorf("make the dashboard token: %w", err)
	}
	token := hex.EncodeToString(raw)
	page, err := embeddedAssets.ReadFile("assets/index.html")
	if err != nil {
		return nil, err
	}
	if strings.Count(string(page), tokenPlaceholder) != 1 {
		return nil, errors.New("the dashboard page has no place for its token")
	}

	bundle := opts.Console
	if bundle == nil {
		bundle = bundledConsole()
	}
	var consolePage []byte
	if opts.Classic {
		bundle = nil
	} else if bundle != nil {
		if consolePage, err = loadConsolePage(bundle); err != nil {
			return nil, err
		}
	}

	s := &Server{
		console:     bundle,
		consolePage: consolePage,
		client:      opts.Client,
		workDir:     wd,
		version:     ver,
		env:         env,
		port:        port,
		token:       token,
		index:       []byte(strings.Replace(string(page), tokenPlaceholder, token, 1)),
		mux:         http.NewServeMux(),
	}
	s.routes()
	return s, nil
}

// Handler returns the HTTP handler for the dashboard: the checks every request must pass, then the routes.
func (s *Server) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.guard(w, r) {
			s.mux.ServeHTTP(w, r)
		}
	})
}

// guard sets the headers every response carries and refuses a request that is not the dashboard's own page talking to
// it. It reports whether the request may go on.
func (s *Server) guard(w http.ResponseWriter, r *http.Request) bool {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("Cache-Control", "no-store")
	isAPI := strings.HasPrefix(r.URL.Path, "/api/")
	if isAPI {
		h.Set("Content-Security-Policy", inertCSP)
	} else if s.console != nil {
		h.Set("Content-Security-Policy", consoleCSP)
	} else {
		h.Set("Content-Security-Policy", pageCSP)
	}

	if !s.hostAllowed(r.Host) {
		writeJSONError(w, http.StatusForbidden, "the Host header is not this dashboard's loopback address")
		return false
	}
	if !plainPath(r.URL) {
		writeJSONError(w, http.StatusBadRequest, "the path contains .., an empty segment or an encoded separator")
		return false
	}
	site := r.Header.Get("Sec-Fetch-Site")
	if !isAPI {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
			return false
		}
		// The page is opened by typing its address or from the CLI (`none`), and loads its own files (`same-origin`).
		// Another site has no reason to load any of it.
		if site != "" && site != "same-origin" && site != "none" {
			writeJSONError(w, http.StatusForbidden, "opened from another site; type or paste the dashboard's address into the address bar instead")
			return false
		}
		return true
	}
	if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+r.Host {
		writeJSONError(w, http.StatusForbidden, "the request comes from another origin")
		return false
	}
	if site != "" && site != "same-origin" {
		writeJSONError(w, http.StatusForbidden, "the request comes from another site")
		return false
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get(TokenHeader)), []byte(s.token)) != 1 {
		writeJSONError(w, http.StatusForbidden, "the dashboard token is missing or wrong; reload the page")
		return false
	}
	return true
}

// hostAllowed reports whether a Host header names this server: localhost or a loopback IP address, with the listening
// port. A browser sends the name the page was reached by, so a foreign name that resolves here is refused.
func (s *Server) hostAllowed(hostport string) bool {
	host, port, err := net.SplitHostPort(hostport)
	if err != nil {
		// No port in the header: the default one.
		host, port = strings.TrimSuffix(strings.TrimPrefix(hostport, "["), "]"), "80"
	}
	return port == s.port && loopbackHost(host)
}

// plainPath reports whether the request path is one the routes can take literally: no `.` or `..` segment, no empty
// segment, no backslash, and no percent-encoded slash, backslash, dot, percent sign or control character that a server
// behind the proxy could decode into one.
func plainPath(u *url.URL) bool {
	raw := strings.ToLower(u.EscapedPath())
	for _, bad := range []string{"%2f", "%5c", "%2e", "%25", "%00", "%0a", "%0d", "\\"} {
		if strings.Contains(raw, bad) {
			return false
		}
	}
	if u.Path == "/" {
		return true
	}
	for _, seg := range strings.Split(strings.TrimPrefix(u.Path, "/"), "/") {
		if seg == "" || seg == "." || seg == ".." {
			return false
		}
	}
	return strings.HasPrefix(u.Path, "/")
}

func (s *Server) routes() {
	if s.console != nil {
		s.mux.HandleFunc("/", s.handleConsole)
	} else {
		s.mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/" {
				writeJSONError(w, http.StatusNotFound, "not found")
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write(s.index)
		})
		s.mux.HandleFunc("/assets/", func(w http.ResponseWriter, r *http.Request) {
			name := strings.TrimPrefix(r.URL.Path, "/assets/")
			ctype, ok := assetTypes[name]
			if !ok {
				writeJSONError(w, http.StatusNotFound, "not found")
				return
			}
			data, err := embeddedAssets.ReadFile("assets/" + name)
			if err != nil {
				writeJSONError(w, http.StatusInternalServerError, "dashboard asset missing")
				return
			}
			w.Header().Set("Content-Type", ctype)
			_, _ = w.Write(data)
		})
	}
	s.mux.HandleFunc("/api/status", s.handleStatus)
	s.mux.HandleFunc("/api/config", s.handleConfig)
	s.mux.HandleFunc("/api/agents", s.handleAgents)
	s.mux.HandleFunc("/api/agents/connect", s.handleAgentsConnect)
	s.mux.HandleFunc("/api/agent-keys", s.handleAgentKeys)
	s.mux.HandleFunc("/api/mirabase/", s.handleMirabaseProxy)
	s.mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		writeJSONError(w, http.StatusNotFound, "not found")
	})
}

// getClient returns the current client. It is never nil: NewServer makes one, and handleConfig only replaces it.
func (s *Server) getClient() *api.Client {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.client
}

func (s *Server) effectiveEnv() connect.Env {
	c := s.getClient()
	baseEnv := s.env
	return connect.Env{
		Home: baseEnv.Home,
		GOOS: baseEnv.GOOS,
		Cwd:  baseEnv.Cwd,
		Getenv: func(k string) string {
			if k == "MIRABASE_API_URL" && c.BaseURL != "" {
				return c.BaseURL
			}
			return baseEnv.Getenv(k)
		},
	}
}

func statusOf(c *api.Client) map[string]any {
	return map[string]any{
		"connected":  c.HasKey(),
		"base_url":   c.BaseURL,
		"key_hint":   c.KeyHint(),
		"key_prefix": c.KeyPrefix(),
	}
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	st := statusOf(s.getClient())
	st["work_dir"] = s.workDir
	st["cli_version"] = s.version
	writeJSON(w, http.StatusOK, st)
}

// readJSON decodes a small JSON request body into v. The body must be declared as application/json: a form on another
// site cannot send that type without a preflight request, which this server never answers.
func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mt != "application/json" {
		writeJSONError(w, http.StatusUnsupportedMediaType, "Content-Type must be application/json")
		return false
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(v); err != nil {
		writeJSONError(w, http.StatusBadRequest, "the request body is not valid JSON")
		return false
	}
	return true
}

// handleConfig points the dashboard at another engine or gives it another key, for this process only. The key in use
// stays only while the engine URL stays: a new URL needs its key in the same request, or the old key would be sent to
// a server it was never meant for.
func (s *Server) handleConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		BaseURL string `json:"base_url"`
		APIKey  string `json:"api_key"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	base := strings.TrimSpace(req.BaseURL)
	key := strings.TrimSpace(req.APIKey)

	s.mu.Lock()
	current := s.client
	if base == "" {
		base = current.BaseURL
	}
	var problem string
	switch err := api.CheckBaseURL(base); {
	case err != nil:
		problem = strings.Replace(err.Error(), "MIRABASE_API_URL", "The engine URL", 1)
	case key == "" && !api.SameBaseURL(base, current.BaseURL):
		problem = "A different engine URL needs its API key in the same request; the key in use is only sent to the engine it was set for. Nothing was changed."
	case key != "":
		s.client = api.New(base, key)
	}
	c := s.client
	s.mu.Unlock()

	if problem != "" {
		writeJSONError(w, http.StatusBadRequest, problem)
		return
	}
	writeJSON(w, http.StatusOK, statusOf(c))
}

// stepView is one connect.Step as the page reads it.
type stepView struct {
	Host    string `json:"host"`
	Status  string `json:"status"`
	File    string `json:"file,omitempty"`
	Target  string `json:"target,omitempty"`
	Note    string `json:"note,omitempty"`
	Change  string `json:"change,omitempty"`
	Snippet string `json:"snippet,omitempty"`
}

func stepViews(steps []connect.Step) []stepView {
	out := make([]stepView, 0, len(steps))
	for _, st := range steps {
		out = append(out, stepView{Host: st.Host, Status: st.Status, File: st.File, Target: st.Target, Note: st.Note, Change: st.Change, Snippet: st.Snippet})
	}
	return out
}

type agentStatusItem struct {
	Host   string     `json:"host"`
	Name   string     `json:"name"`
	Status string     `json:"status"`
	Steps  []stepView `json:"steps"`
}

func (s *Server) handleAgents(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	q := r.URL.Query()
	project := q.Get("project") == "true" || q.Get("project") == "1"
	tools := q.Get("tools")
	if tools == "" {
		tools = "lean"
	}
	keyEnv := q.Get("key_env")

	env := s.effectiveEnv()
	apiURL := s.getClient().BaseURL
	items := make([]agentStatusItem, 0, len(connect.Hosts))
	for _, host := range connect.Hosts {
		steps, err := connect.Connect(env, connect.Options{
			Host:    host,
			APIURL:  apiURL,
			Project: project,
			Tools:   tools,
			KeyEnv:  keyEnv,
			DryRun:  true,
		})
		var status string
		if err != nil {
			status = "error"
			steps = []connect.Step{{Host: host, Status: connect.Failed, Note: err.Error()}}
		} else {
			status = summarizeSteps(steps)
		}
		items = append(items, agentStatusItem{
			Host:   host,
			Name:   connect.HostName(host),
			Status: status,
			Steps:  stepViews(steps),
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": items})
}

func summarizeSteps(steps []connect.Step) string {
	hasUnchanged := false
	hasPending := false
	hasManual := false
	hasFailed := false
	for _, st := range steps {
		switch st.Status {
		case connect.Unchanged, connect.Written:
			hasUnchanged = true
		case connect.WouldWrite:
			hasPending = true
		case connect.Manual:
			hasManual = true
		case connect.Failed:
			hasFailed = true
		}
	}
	switch {
	case hasFailed:
		return "error"
	case hasPending:
		return "pending"
	case hasUnchanged:
		return "connected"
	case hasManual:
		return "manual"
	default:
		return "skipped"
	}
}

// agentRole is what one choice of role for an agent's key grants: the capabilities of the principal and the key, and
// the role and write mode of the Space membership.
type agentRole struct {
	caps       []string
	memberRole string
	writeMode  string
}

// agentRoles are the roles the dashboard can issue a key for. Anything else is refused.
var agentRoles = map[string]agentRole{
	"viewer":         {caps: []string{"knowledge:read"}, memberRole: "viewer"},
	"editor":         {caps: []string{"knowledge:read", "knowledge:write", "memory:candidate"}, memberRole: "editor", writeMode: "direct"},
	"editor_confirm": {caps: []string{"knowledge:read", "knowledge:write", "memory:candidate", "memory:confirm"}, memberRole: "editor", writeMode: "direct"},
	// Writes wait for review: the membership's write mode is "proposal", so what the agent writes becomes a proposal
	// that a person accepts or rejects. A memory it proposes is a candidate until a person confirms it.
	"editor_review": {caps: []string{"knowledge:read", "knowledge:write", "memory:candidate"}, memberRole: "editor", writeMode: "proposal"},
}

// agentRoleNames is the sentence the refusals use.
const agentRoleNames = "viewer, editor, editor_confirm or editor_review"

// maxAgentSpaces is how many Spaces one key can be limited to (the engine's limit on allowed_space_ids).
const maxAgentSpaces = 100

// agentSpaces merges the two ways a request names Spaces (`space_id`, kept for older pages, and `space_ids`) into one
// list without repeats, in the order given. Every id is checked before it can reach a URL path.
func agentSpaces(spaceID string, spaceIDs []string) ([]string, error) {
	out := make([]string, 0, len(spaceIDs)+1)
	add := func(id string) error {
		if !idPattern.MatchString(id) {
			return errors.New("space_ids must hold Space ids")
		}
		if !slices.Contains(out, id) {
			out = append(out, id)
		}
		return nil
	}
	if spaceID != "" {
		if err := add(spaceID); err != nil {
			return nil, errors.New("space_id is not a Space id")
		}
	}
	for _, id := range spaceIDs {
		if err := add(id); err != nil {
			return nil, err
		}
	}
	if len(out) > maxAgentSpaces {
		return nil, fmt.Errorf("a key can be limited to at most %d Spaces", maxAgentSpaces)
	}
	return out, nil
}

// idPattern is what an id may look like before it goes into a URL path: a Space id or reference (`col_…`, `default`,
// `ext:<external_id>` with a plain external id), a principal id, a key id. It excludes separators and dots at the start.
var idPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$`)

func (s *Server) handleAgentsConnect(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		Host     string   `json:"host"`
		Project  bool     `json:"project"`
		Tools    string   `json:"tools"`
		KeyEnv   string   `json:"key_env"`
		IssueKey bool     `json:"issue_key"`
		SpaceID  string   `json:"space_id"`
		SpaceIDs []string `json:"space_ids"`
		Role     string   `json:"role"`
		KeyName  string   `json:"key_name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Tools == "" {
		req.Tools = "lean"
	}
	// Everything is checked before anything is written or created.
	if !slices.Contains(connect.Hosts, req.Host) {
		writeJSONError(w, http.StatusBadRequest, "unknown host; the hosts are "+strings.Join(connect.Hosts, ", "))
		return
	}
	role, issue := agentRoles[req.Role]
	if req.Role != "" && !issue {
		writeJSONError(w, http.StatusBadRequest, "role must be "+agentRoleNames)
		return
	}
	if req.IssueKey && !issue {
		writeJSONError(w, http.StatusBadRequest, "a key is only issued for a role: "+agentRoleNames)
		return
	}
	spaces, err := agentSpaces(req.SpaceID, req.SpaceIDs)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	name := strings.TrimSpace(req.KeyName)
	if name == "" {
		name = req.Host + "-agent"
	}
	if len(name) > 256 {
		writeJSONError(w, http.StatusBadRequest, "key_name is longer than 256 characters")
		return
	}

	c := s.getClient()
	steps, err := connect.Connect(s.effectiveEnv(), connect.Options{
		Host:    req.Host,
		APIURL:  c.BaseURL,
		Project: req.Project,
		Tools:   req.Tools,
		KeyEnv:  req.KeyEnv,
		DryRun:  false,
	})
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	var issued *issuedAgentKey
	var issueErr string
	if issue {
		if !c.HasKey() {
			issueErr = "The dashboard has no API key, so no key was issued."
		} else if k, err := issueScopedAgentKey(r.Context(), c, name, spaces, role); err != nil {
			issueErr = err.Error()
		} else {
			issued = k
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"host":       req.Host,
		"name":       connect.HostName(req.Host),
		"status":     summarizeSteps(steps),
		"steps":      stepViews(steps),
		"key_env":    connect.KeyEnv(connect.Options{KeyEnv: req.KeyEnv}),
		"issued_key": issued,
		"issue_err":  issueErr,
	})
}

type issuedAgentKey struct {
	AgentID      string   `json:"agent_id"`
	KeyID        string   `json:"key_id"`
	Prefix       string   `json:"prefix,omitempty"`
	Token        string   `json:"token"`
	Capabilities []string `json:"capabilities"`
	// SpaceID is the first of SpaceIDs: pages written for one Space read it.
	SpaceID  string   `json:"space_id,omitempty"`
	SpaceIDs []string `json:"space_ids,omitempty"`
}

// engineFailure words a response that is not a success: the API's own code and message when the body carries them.
func engineFailure(what string, status int, body []byte) error {
	var env struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(body, &env) == nil && env.Error.Code != "" {
		return fmt.Errorf("%s: %d %s: %s", what, status, env.Error.Code, env.Error.Message)
	}
	return fmt.Errorf("%s: HTTP %d", what, status)
}

// issueScopedAgentKey makes an Agent principal, adds it to each Space given and issues it a key limited to those
// Spaces, in that order: the key is the only step that hands out something usable, so it comes last, and a failure
// before it leaves a principal that nothing can act as. When a membership is refused, the memberships already made are
// removed and no key is issued. When the key's response cannot be used (no token in it), the key is revoked and the
// memberships removed before the error is returned, so no live credential stays behind that nobody holds.
func issueScopedAgentKey(ctx context.Context, c *api.Client, name string, spaceIDs []string, role agentRole) (*issuedAgentKey, error) {
	post := func(method, path string, payload any) (int, []byte, error) {
		b, err := json.Marshal(payload)
		if err != nil {
			return 0, nil, err
		}
		return c.RawRequest(ctx, method, path, b, "application/json")
	}
	// Cleanup must run even when the browser has gone away, which cancels ctx.
	undo := func(method, path string) error {
		cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
		defer cancel()
		st, body, err := c.RawRequest(cctx, method, path, nil, "")
		if err != nil {
			return err
		}
		if st < 200 || st >= 300 {
			return engineFailure("undo", st, body)
		}
		return nil
	}

	st, body, err := post(http.MethodPost, "/v2/principals", map[string]any{"kind": "agent", "grant_capabilities": role.caps})
	if err != nil {
		return nil, fmt.Errorf("create the agent principal: %w", err)
	}
	if st < 200 || st >= 300 {
		return nil, engineFailure("create the agent principal", st, body)
	}
	var prn struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(body, &prn); err != nil || !idPattern.MatchString(prn.ID) {
		return nil, errors.New("create the agent principal: the response has no usable id")
	}
	left := "The agent principal " + prn.ID + " was created and has no key."

	// The memberships made so far, newest last; removeMembers takes them back newest first.
	var memberPaths []string
	removeMembers := func() string {
		if len(memberPaths) == 0 {
			return ""
		}
		var failed []string
		for i := len(memberPaths) - 1; i >= 0; i-- {
			if err := undo(http.MethodDelete, memberPaths[i]); err != nil {
				failed = append(failed, err.Error())
			}
		}
		what := "Its Space membership"
		verb := "was"
		if len(memberPaths) > 1 {
			what, verb = "Its Space memberships", "were"
		}
		if len(failed) > 0 {
			return " " + what + " could not be removed (" + strings.Join(failed, "; ") + ")."
		}
		return " " + what + " " + verb + " removed."
	}
	for _, spaceID := range spaceIDs {
		memberPath := "/v2/spaces/" + url.PathEscape(spaceID) + "/members/" + url.PathEscape(prn.ID)
		member := map[string]any{"role": role.memberRole}
		if role.writeMode != "" {
			member["write_mode"] = role.writeMode
		}
		st, body, err := post(http.MethodPut, memberPath, member)
		if err == nil && (st < 200 || st >= 300) {
			err = engineFailure("add the agent to the Space "+spaceID, st, body)
		} else if err != nil {
			err = fmt.Errorf("add the agent to the Space %s: %w", spaceID, err)
		}
		if err != nil {
			return nil, fmt.Errorf("%w. %s%s", err, left, removeMembers())
		}
		memberPaths = append(memberPaths, memberPath)
	}
	removeMember := removeMembers

	keyReq := map[string]any{"actor_id": prn.ID, "name": name, "grant_capabilities": role.caps}
	if len(spaceIDs) > 0 {
		keyReq["allowed_space_ids"] = spaceIDs
	}
	st, body, err = post(http.MethodPost, "/v2/api-keys", keyReq)
	if err != nil {
		// The request may have reached the server: without a response there is no id to revoke by.
		return nil, fmt.Errorf("create the key: %w. If a key named %q now exists for %s, revoke it. %s%s", err, name, prn.ID, left, removeMember())
	}
	if st < 200 || st >= 300 {
		return nil, fmt.Errorf("%w. %s%s", engineFailure("create the key", st, body), left, removeMember())
	}
	var key struct {
		ID     string `json:"id"`
		Prefix string `json:"prefix"`
		Token  string `json:"token"`
	}
	_ = json.Unmarshal(body, &key)
	if key.Token == "" || !idPattern.MatchString(key.ID) {
		// The key exists and its secret is not in hand: it must not stay live.
		outcome := "The key could not be revoked: its id is not in the response. Revoke the key named \"" + name + "\" by hand."
		if idPattern.MatchString(key.ID) {
			if err := undo(http.MethodDelete, "/v2/api-keys/"+url.PathEscape(key.ID)); err != nil {
				outcome = "Revoking key " + key.ID + " failed (" + err.Error() + "): revoke it by hand."
			} else {
				outcome = "Key " + key.ID + " was revoked."
			}
		}
		return nil, fmt.Errorf("create the key: the response carries no token. %s %s%s", outcome, left, removeMember())
	}

	first := ""
	if len(spaceIDs) > 0 {
		first = spaceIDs[0]
	}
	return &issuedAgentKey{
		AgentID:      prn.ID,
		KeyID:        key.ID,
		Prefix:       key.Prefix,
		Token:        key.Token,
		Capabilities: role.caps,
		SpaceID:      first,
		SpaceIDs:     spaceIDs,
	}, nil
}

// proxyRequestHeaders are the request headers the page may pass to the engine: the body's type, the conditions of a
// file write (If-Match with the ETag the file was opened at, If-None-Match: * for a new file), and how a write wants
// to be run (Prefer: respond-async, Idempotency-Key). Nothing else is forwarded: no Cookie, no Origin, and no
// Authorization, which this process sets itself from the key it holds.
var proxyRequestHeaders = []string{"Content-Type", "If-Match", "If-None-Match", "Accept", "Prefer", "Idempotency-Key"}

// proxyResponseHeaders are the engine's response headers the page gets: a file's ETag and a wait the engine asked for.
var proxyResponseHeaders = []string{"ETag", "Retry-After"}

var proxyMethods = []string{http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete}

// localPartPrefix is where an engine with the local object store takes the parts of a large upload: the signed URLs that
// `POST /v2/uploads/{id}/parts` hands out point at the engine itself (`/local-objects/p/<signed token>`). The console
// cannot send them there (its page may connect to this server only), so it sends them here and this process forwards
// them. The signed token is the whole authority for the part; the engine checks it, its expiry, size and type.
const localPartPrefix = "/local-objects/p/"

// proxyTarget returns the engine path for a dashboard path under /api/mirabase, or false when it is not one the proxy
// forwards: only /health, /v2/…, the handshake document /.well-known/mirabase, which lists the deployment's optional
// features, and the part uploads of the local object store (PUT only, see handleMirabaseProxy). guard has already
// refused `..`, empty segments and encoded separators.
func proxyTarget(u *url.URL) (string, bool) {
	target, ok := strings.CutPrefix(u.EscapedPath(), "/api/mirabase")
	part := strings.HasPrefix(target, localPartPrefix) && len(target) > len(localPartPrefix) && !strings.Contains(target[len(localPartPrefix):], "/")
	if !ok || (target != "/health" && target != "/.well-known/mirabase" && !strings.HasPrefix(target, "/v2/") && !part) {
		return "", false
	}
	if part && u.RawQuery != "" {
		return "", false
	}
	if u.RawQuery != "" {
		target += "?" + u.RawQuery
	}
	return target, true
}

var mediaTypePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$`)

var charsetPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:-]{0,39}$`)

// textLike reports whether a media type is text a person can read as it is, markup and code included.
func textLike(mt string) bool {
	if strings.HasPrefix(mt, "text/") || strings.HasSuffix(mt, "+xml") {
		return true
	}
	switch mt {
	case "application/xml", "application/javascript", "application/ecmascript", "application/x-javascript",
		"application/yaml", "application/x-yaml", "application/toml", "application/x-ndjson", "application/sql",
		"application/x-sh":
		return true
	}
	return false
}

// safeContentType maps the engine's Content-Type to one the browser will not render or run in the dashboard's origin.
// Mirabase stores web clippings and arbitrary files, so a stored page must never come back as a page: JSON and
// server-sent events pass, any other text (HTML, SVG and XML among it) goes out as text/plain, and the rest as
// application/octet-stream. The second result is the engine's own media type, for the page to show and to send back
// on a save; it is empty when the engine sent none that parses.
func safeContentType(upstream string) (safe, original string) {
	mt, params, err := mime.ParseMediaType(upstream)
	if err != nil || !mediaTypePattern.MatchString(mt) {
		return "application/octet-stream", ""
	}
	switch {
	case mt == "application/json" || strings.HasSuffix(mt, "+json"):
		return "application/json; charset=utf-8", mt
	case mt == "text/event-stream":
		return "text/event-stream", mt
	case textLike(mt):
		charset := "utf-8"
		if cs := params["charset"]; charsetPattern.MatchString(cs) {
			charset = strings.ToLower(cs)
		}
		return "text/plain; charset=" + charset, mt
	}
	return "application/octet-stream", mt
}

// handleMirabaseProxy forwards /api/mirabase/health and /api/mirabase/v2/… to the engine with the API key, and returns
// the engine's status and body. The request's context is the upstream request's, so the engine's work is cancelled when
// the browser goes away.
func (s *Server) handleMirabaseProxy(w http.ResponseWriter, r *http.Request) {
	c := s.getClient()
	if !c.HasKey() {
		writeJSONError(w, http.StatusUnauthorized, "The dashboard has no API key. Set MIRABASE_API_KEY before starting it, or enter a key on the Overview page.")
		return
	}
	if !slices.Contains(proxyMethods, r.Method) {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	target, ok := proxyTarget(r.URL)
	if ok && strings.HasPrefix(target, localPartPrefix) {
		// An upload part is only ever written.
		ok = r.Method == http.MethodPut
	} else if ok && !strings.HasPrefix(target, "/v2/") && r.Method != http.MethodGet && r.Method != http.MethodHead {
		// /health and the handshake document are read, never written.
		ok = false
	}
	if !ok {
		writeJSONError(w, http.StatusForbidden, "only /health, /.well-known/mirabase, /v2/ paths and upload parts are forwarded")
		return
	}
	var body io.Reader
	var size int64
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, proxyBodyMax))
		if err != nil {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				writeJSONError(w, http.StatusRequestEntityTooLarge, "the request body is larger than 16 MiB")
			} else {
				writeJSONError(w, http.StatusBadRequest, "the request body could not be read")
			}
			return
		}
		if len(data) > 0 {
			body, size = bytes.NewReader(data), int64(len(data))
		}
	}
	fwd := http.Header{}
	for _, name := range proxyRequestHeaders {
		if v := r.Header.Get(name); v != "" {
			fwd.Set(name, v)
		}
	}
	resp, err := c.Forward(r.Context(), r.Method, target, body, size, fwd)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "the engine could not be reached: "+err.Error())
		return
	}
	defer resp.Body.Close()

	safe, original := safeContentType(resp.Header.Get("Content-Type"))
	h := w.Header()
	h.Set("Content-Type", safe)
	if original != "" {
		h.Set(UpstreamTypeHeader, original)
	}
	for _, name := range proxyResponseHeaders {
		if v := resp.Header.Get(name); v != "" {
			h.Set(name, v)
		}
	}
	w.WriteHeader(resp.StatusCode)
	if r.Method == http.MethodHead {
		return
	}
	if safe != "text/event-stream" {
		_, _ = io.Copy(w, resp.Body)
		return
	}
	// Events go out as they arrive.
	rc := http.NewResponseController(w)
	buf := make([]byte, 16<<10)
	for {
		n, err := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := w.Write(buf[:n]); werr != nil {
				return
			}
			_ = rc.Flush()
		}
		if err != nil {
			return
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"error": msg})
}
