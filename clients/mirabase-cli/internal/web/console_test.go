package web

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/api"
)

// testConsole is a console bundle of the shape the build writes: a page, hashed files under assets/, and a font.
func testConsole() fstest.MapFS {
	return fstest.MapFS{
		"index.html":           {Data: []byte(`<!doctype html><html><head><title>Mirabase Console</title><script type="module" src="/assets/index-abc.js"></script></head><body><div id="root"></div></body></html>`)},
		"assets/index-abc.js":  {Data: []byte(`console.log("console")`)},
		"assets/index-abc.css": {Data: []byte(`body{margin:0}`)},
		"fonts/a.woff2":        {Data: []byte("font")},
		"assets/parser.wasm":   {Data: []byte("\x00asm")},
		"notes.html":           {Data: []byte("<script>alert(1)</script>")},
	}
}

func newConsoleServer(t *testing.T, c *api.Client) *Server {
	t.Helper()
	srv, err := NewServer(Options{Client: c, Version: "test-v1", Env: testEnv(t), ListenAddr: testAddr, Console: testConsole()})
	if err != nil {
		t.Fatalf("NewServer: %v", err)
	}
	return srv
}

func TestConsolePageCarriesTheTokenAndTheEngineAddressButNoKey(t *testing.T) {
	key := "mb_live_secret_token_123456"
	srv := newConsoleServer(t, api.New(`http://127.0.0.1:4010/"><x`, key))

	// The page itself, and the console's own addresses, which the page's router reads.
	for _, target := range []string{"/", "/files", "/memory", "/agents", "/activity?view=queue", "/keys", "/files?state=failed"} {
		rec := request(srv, http.MethodGet, target, "", nil)
		page := rec.Body.String()
		if rec.Code != http.StatusOK || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/html") {
			t.Fatalf("GET %s: status=%d type=%q", target, rec.Code, rec.Header().Get("Content-Type"))
		}
		if !strings.Contains(page, `<meta name="mirabase-dashboard-token" content="`+srv.token+`">`) {
			t.Fatalf("GET %s: the page does not carry the token", target)
		}
		if !strings.Contains(page, `<meta name="mirabase-api-url" content="http://127.0.0.1:4010/&#34;&gt;&lt;x">`) {
			t.Fatalf("GET %s: the engine address is missing or not escaped: %s", target, page)
		}
		if strings.Contains(page, key) || strings.Contains(page, "secret_token") {
			t.Fatalf("GET %s: the page carries the API key", target)
		}
		if got := rec.Header().Get("Content-Security-Policy"); got != consoleCSP {
			t.Fatalf("GET %s: CSP = %q", target, got)
		}
		if rec.Header().Get("Set-Cookie") != "" {
			t.Fatalf("GET %s sets a cookie", target)
		}
	}
	// The file preview draws what it read from blob: URLs of its own, and from nowhere else.
	for _, part := range []string{"img-src 'self' data: blob:;", "media-src blob:;", "frame-src blob:;"} {
		if !strings.Contains(consoleCSP, part) {
			t.Fatalf("console CSP lacks %q", part)
		}
	}
	// Script only from the console's own files: no inline script, no eval, no other origin to connect to. The one
	// exception is compiling WebAssembly ('wasm-unsafe-eval'), for the Office viewer's parser, which runs in a worker
	// the page starts from a blob: URL of its own.
	for _, part := range []string{"script-src 'self' 'wasm-unsafe-eval';", "connect-src 'self';", "default-src 'none';", "worker-src 'self' blob:;", "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'"} {
		if !strings.Contains(consoleCSP, part) {
			t.Fatalf("console CSP lacks %q", part)
		}
	}
	script := strings.SplitN(strings.SplitN(consoleCSP, "script-src", 2)[1], ";", 2)[0]
	if strings.Contains(strings.ReplaceAll(script, "'wasm-unsafe-eval'", ""), "unsafe") || strings.Contains(script, "http") || strings.Contains(script, "blob:") || strings.Contains(script, "data:") {
		t.Fatalf("console CSP allows script from elsewhere, or eval: %q", script)
	}
}

func TestConsoleServesOnlyItsOwnKindsOfFile(t *testing.T) {
	srv := newConsoleServer(t, api.New("http://127.0.0.1:4010", ""))
	for target, want := range map[string]string{
		"/assets/index-abc.js":  "text/javascript; charset=utf-8",
		"/assets/index-abc.css": "text/css; charset=utf-8",
		"/fonts/a.woff2":        "font/woff2",
		"/assets/parser.wasm":   "application/wasm",
	} {
		rec := request(srv, http.MethodGet, target, "", nil)
		if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != want {
			t.Fatalf("GET %s: status=%d type=%q", target, rec.Code, rec.Header().Get("Content-Type"))
		}
	}
	// Files named after their content are kept by the browser; the page that names them, and the files of public/
	// (fonts, icons) that keep their names across builds, are not.
	for target, want := range map[string]string{
		"/assets/index-abc.js":  consoleHashedCacheControl,
		"/assets/index-abc.css": consoleHashedCacheControl,
		"/fonts/a.woff2":        "no-store",
		"/":                     "no-store",
		"/files":                "no-store",
	} {
		if got := request(srv, http.MethodGet, target, "", nil).Header().Get("Cache-Control"); got != want {
			t.Fatalf("GET %s: Cache-Control = %q, want %q", target, got, want)
		}
	}
	// A file that is missing, a kind the console does not have (a second page), and the classic dashboard's files.
	for _, target := range []string{"/assets/missing.js", "/notes.html", "/assets/app.js", "/assets/styles.css"} {
		if rec := request(srv, http.MethodGet, target, "", nil); rec.Code != http.StatusNotFound {
			t.Fatalf("GET %s: status=%d, want 404", target, rec.Code)
		}
	}
	if rec := request(srv, http.MethodPost, "/files", "{}", nil); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST /files: status=%d, want 405", rec.Code)
	}
}

func TestConsoleKeepsTheDashboardsChecks(t *testing.T) {
	srv := newConsoleServer(t, api.New("http://127.0.0.1:4010", "mb_live_secret_token_123456"))
	cases := map[string]func(*http.Request){
		"a foreign Host (DNS rebinding)": func(r *http.Request) { r.Host = "evil.example:4011" },
		"another port":                   func(r *http.Request) { r.Host = "127.0.0.1:9999" },
		"no token":                       func(r *http.Request) { r.Header.Del(TokenHeader) },
		"a wrong token":                  func(r *http.Request) { r.Header.Set(TokenHeader, strings.Repeat("0", 64)) },
		"another origin":                 func(r *http.Request) { r.Header.Set("Origin", "http://evil.example") },
		"a cross-site fetch":             func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") },
	}
	for name, edit := range cases {
		for _, target := range []string{"/api/status", "/api/mirabase/v2/whoami", "/api/agent-keys"} {
			if rec := request(srv, http.MethodGet, target, "", edit); rec.Code != http.StatusForbidden {
				t.Fatalf("%s, GET %s: status=%d, want 403", name, target, rec.Code)
			}
		}
	}
	// The page is not loaded into another site either.
	rec := request(srv, http.MethodGet, "/", "", func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") })
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-site GET /: status=%d, want 403", rec.Code)
	}
}

func TestConsoleProxySendsTheKeyAndNothingOfTheBrowsers(t *testing.T) {
	var mu sync.Mutex
	var seen []*http.Request
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.Clone(r.Context()))
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Set-Cookie", "session=1")
		w.Header().Set("Access-Control-Allow-Origin", "*")
		_, _ = io.WriteString(w, `{"features":[]}`)
	}))
	defer upstream.Close()
	srv := newConsoleServer(t, api.New(upstream.URL, "mb_live_secret_token_123456"))

	rec := request(srv, http.MethodPost, "/api/mirabase/v2/retrieval/search", `{"query":"q"}`, func(r *http.Request) {
		r.Header.Set("Cookie", "mb_session=browser")
		r.Header.Set("Authorization", "Bearer from-the-page")
		r.Header.Set("Origin", "http://"+testAddr)
		r.Header.Set("X-Forwarded-For", "10.0.0.1")
		r.Header.Set("Prefer", "respond-async")
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("proxy: status=%d body=%s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Set-Cookie") != "" || rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("the engine's cookie or CORS header reached the page: %v", rec.Header())
	}
	if got := rec.Header().Get("Content-Security-Policy"); got != inertCSP {
		t.Fatalf("API CSP = %q", got)
	}
	// The handshake document is forwarded; nothing else outside /v2 and /health is.
	if rec := request(srv, http.MethodGet, "/api/mirabase/.well-known/mirabase", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("handshake: status=%d", rec.Code)
	}
	for _, target := range []string{"/api/mirabase/.well-known/oauth-protected-resource/mcp", "/api/mirabase/mcp", "/api/mirabase/v1/items", "/api/mirabase/internal/x"} {
		if rec := request(srv, http.MethodGet, target, "", nil); rec.Code != http.StatusForbidden {
			t.Fatalf("GET %s: status=%d, want 403", target, rec.Code)
		}
	}

	mu.Lock()
	defer mu.Unlock()
	if len(seen) != 2 {
		t.Fatalf("the engine saw %d requests, want 2", len(seen))
	}
	got := seen[0]
	if got.URL.Path != "/v2/retrieval/search" || got.Header.Get("Authorization") != "Bearer mb_live_secret_token_123456" {
		t.Fatalf("the engine got %s with Authorization %q", got.URL.Path, got.Header.Get("Authorization"))
	}
	if got.Header.Get("Prefer") != "respond-async" || got.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("Prefer or Content-Type was not forwarded: %v", got.Header)
	}
	for _, name := range []string{"Cookie", "Origin", "X-Forwarded-For", TokenHeader, "Referer"} {
		if got.Header.Get(name) != "" {
			t.Fatalf("the engine got the browser's %s: %q", name, got.Header.Get(name))
		}
	}
	if seen[1].URL.Path != "/.well-known/mirabase" {
		t.Fatalf("handshake went to %s", seen[1].URL.Path)
	}
}

func TestAgentKeysIssuesAScopedKeyAndValidatesFirst(t *testing.T) {
	f := &fakeEngine{keyCode: 201, keyBody: `{"id":"key_1","prefix":"mb_live_agentkey","token":"mb_live_agentkey_secret_01"}`}
	upstream := httptest.NewServer(http.HandlerFunc(f.serve))
	defer upstream.Close()
	srv := newConsoleServer(t, api.New(upstream.URL, "mb_live_root_token_0123456789"))

	for name, body := range map[string]string{
		"an unknown role":  `{"name":"a","space_id":"col_1","role":"owner"}`,
		"no role":          `{"name":"a","space_id":"col_1"}`,
		"no Space":         `{"name":"a","role":"viewer"}`,
		"a path as Space":  `{"name":"a","space_id":"../x","role":"viewer"}`,
		"an empty list":    `{"name":"a","space_ids":[],"role":"viewer"}`,
		"a path in a list": `{"name":"a","space_ids":["col_1","a/b"],"role":"editor_review"}`,
		"no name":          `{"name":"  ","space_id":"col_1","role":"viewer"}`,
	} {
		if rec := request(srv, http.MethodPost, "/api/agent-keys", body, nil); rec.Code != http.StatusBadRequest {
			t.Fatalf("%s: status=%d, want 400", name, rec.Code)
		}
	}
	if len(f.calls) != 0 {
		t.Fatalf("a refused request reached the engine: %v", f.calls)
	}
	if rec := request(srv, http.MethodGet, "/api/agent-keys", "", nil); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET: status=%d, want 405", rec.Code)
	}

	rec := request(srv, http.MethodPost, "/api/agent-keys", `{"name":"coding-agent","space_id":"col_1","role":"editor"}`, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("issue: status=%d body=%s", rec.Code, rec.Body.String())
	}
	var out issuedAgentKey
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || out.Token == "" || out.SpaceID != "col_1" {
		t.Fatalf("issue: %v %+v", err, out)
	}
	if strings.Join(out.Capabilities, ",") != "knowledge:read,knowledge:write,memory:candidate" {
		t.Fatalf("capabilities = %v", out.Capabilities)
	}
	calls := f.calls
	if len(calls) != 3 || !strings.HasPrefix(calls[0], "POST /v2/principals") || !strings.HasPrefix(calls[1], "PUT /v2/spaces/col_1/members/") || !strings.HasPrefix(calls[2], "POST /v2/api-keys") {
		t.Fatalf("calls = %v", calls)
	}

	// Several Spaces in review mode: one proposal membership each and a key limited to the same list.
	f.calls = nil
	rec = request(srv, http.MethodPost, "/api/agent-keys", `{"name":"reviewed","space_ids":["col_1","col_2"],"role":"editor_review"}`, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("issue for two Spaces: status=%d body=%s", rec.Code, rec.Body.String())
	}
	out = issuedAgentKey{}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || strings.Join(out.SpaceIDs, ",") != "col_1,col_2" {
		t.Fatalf("issue for two Spaces: %v %+v", err, out)
	}
	if got, _ := json.Marshal(f.bodies["PUT /v2/spaces/col_2/members/prn_1"]); string(got) != `{"role":"editor","write_mode":"proposal"}` {
		t.Fatalf("membership body = %s", got)
	}
	if got, _ := json.Marshal(f.bodies["POST /v2/api-keys"]["allowed_space_ids"]); string(got) != `["col_1","col_2"]` {
		t.Fatalf("allowed_space_ids = %s", got)
	}

	// Without a key nothing is attempted.
	bare := newConsoleServer(t, api.New(upstream.URL, ""))
	if rec := request(bare, http.MethodPost, "/api/agent-keys", `{"name":"a","space_id":"col_1","role":"viewer"}`, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no key: status=%d, want 401", rec.Code)
	}
}

func TestClassicDashboardWhenAskedOrWithoutABundle(t *testing.T) {
	classic, err := NewServer(Options{Client: api.New("http://127.0.0.1:4010", ""), Env: testEnv(t), ListenAddr: testAddr, Console: testConsole(), Classic: true})
	if err != nil {
		t.Fatal(err)
	}
	rec := request(classic, http.MethodGet, "/", "", nil)
	if !strings.Contains(rec.Body.String(), "Mirabase local dashboard") || rec.Header().Get("Content-Security-Policy") != pageCSP {
		t.Fatal("--classic does not serve the classic dashboard under its own policy")
	}
	if rec := request(classic, http.MethodGet, "/files", "", nil); rec.Code != http.StatusNotFound {
		t.Fatalf("classic GET /files: status=%d, want 404", rec.Code)
	}
}

func TestConsolePageMustHaveRoomForItsToken(t *testing.T) {
	for name, page := range map[string]string{
		"no head":            `<html><body></body></html>`,
		"two heads":          `<head></head><head></head>`,
		"a token of its own": `<head><meta name="mirabase-dashboard-token" content="x"></head>`,
	} {
		bundle := fstest.MapFS{"index.html": {Data: []byte(page)}}
		if _, err := NewServer(Options{Client: api.New("http://127.0.0.1:4010", ""), Env: testEnv(t), ListenAddr: testAddr, Console: bundle}); err == nil {
			t.Fatalf("%s: NewServer accepted the page", name)
		}
	}
}
