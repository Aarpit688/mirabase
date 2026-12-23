package web

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/api"
	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/connect"
)

const testAddr = "127.0.0.1:4011"

func testEnv(t *testing.T) *connect.Env {
	t.Helper()
	home := t.TempDir()
	cwd := t.TempDir()
	return &connect.Env{
		Home:   home,
		GOOS:   "darwin",
		Cwd:    cwd,
		Getenv: func(string) string { return "" },
	}
}

func newTestServer(t *testing.T, c *api.Client) *Server {
	t.Helper()
	// Classic: these tests are about the classic dashboard, whether or not this checkout has a built console.
	srv, err := NewServer(Options{Client: c, WorkDir: "/tmp/work", Version: "test-v1", Env: testEnv(t), ListenAddr: testAddr, Classic: true})
	if err != nil {
		t.Fatalf("NewServer: %v", err)
	}
	return srv
}

// request is one request as the dashboard's own page sends it: the right Host and, on /api/, the token. edit changes
// it before it is served.
func request(srv *Server, method, target, body string, edit func(*http.Request)) *httptest.ResponseRecorder {
	var rdr io.Reader
	if body != "" {
		rdr = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, target, rdr)
	req.Host = testAddr
	if strings.HasPrefix(req.URL.Path, "/api/") {
		req.Header.Set(TokenHeader, srv.token)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if edit != nil {
		edit(req)
	}
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	return rec
}

func TestDashboardServesIndexAndMasksKey(t *testing.T) {
	srv := newTestServer(t, api.New("http://127.0.0.1:4010", "mb_live_secret_token_123456"))

	rec := request(srv, http.MethodGet, "/", "", nil)
	page := rec.Body.String()
	if rec.Code != http.StatusOK || !strings.Contains(page, "Mirabase local dashboard") {
		t.Fatalf("GET / failed: status=%d", rec.Code)
	}
	if !strings.Contains(page, `<meta name="mirabase-dashboard-token" content="`+srv.token+`"`) || strings.Contains(page, tokenPlaceholder) {
		t.Fatal("GET / does not carry the dashboard token in its meta element")
	}
	if len(srv.token) != 64 {
		t.Fatalf("token is %d characters, want 64 hex characters of 32 random bytes", len(srv.token))
	}
	if got := rec.Header().Get("Content-Security-Policy"); got != pageCSP {
		t.Fatalf("page CSP = %q", got)
	}
	for name, want := range map[string]string{
		"X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "Cache-Control": "no-store",
	} {
		if got := rec.Header().Get(name); got != want {
			t.Errorf("GET / header %s = %q, want %q", name, got, want)
		}
	}
	for _, banned := range []string{"onclick=", "onload=", "style=\"", "<script>", "https://", "http://"} {
		if strings.Contains(page, banned) {
			t.Errorf("index.html contains %q: no inline handler, inline style, inline script or outside address may be in the page", banned)
		}
	}

	rec = request(srv, http.MethodGet, "/api/status", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/status status=%d", rec.Code)
	}
	body := rec.Body.String()
	if strings.Contains(body, "mb_live_secret_token_123456") {
		t.Fatalf("/api/status leaked full API key: %s", body)
	}
	var st map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil {
		t.Fatalf("decode status: %v", err)
	}
	if st["connected"] != true || st["key_hint"] != "mb_live_secr..." || st["key_prefix"] != "mb_live_secr" {
		t.Fatalf("unexpected status payload: %v", st)
	}
}

func TestAssets(t *testing.T) {
	srv := newTestServer(t, api.New("http://127.0.0.1:4010", ""))
	for name, ctype := range assetTypes {
		rec := request(srv, http.MethodGet, "/assets/"+name, "", nil)
		if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != ctype || rec.Header().Get("Content-Security-Policy") != pageCSP {
			t.Errorf("GET /assets/%s: status=%d type=%q", name, rec.Code, rec.Header().Get("Content-Type"))
		}
	}
	script := request(srv, http.MethodGet, "/assets/app.js", "", nil).Body.String()
	for _, banned := range []string{"innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "onclick", "window.", "localStorage", "sessionStorage", "eval("} {
		if strings.Contains(script, banned) {
			t.Errorf("app.js contains %q: library text must only reach the page as text nodes, and nothing is kept in globals or storage", banned)
		}
	}
	for _, path := range []string{"/assets/", "/assets/index.html", "/assets/nope.js", "/favicon.ico"} {
		if rec := request(srv, http.MethodGet, path, "", nil); rec.Code == http.StatusOK {
			t.Errorf("GET %s = 200, want it refused", path)
		}
	}
	if rec := request(srv, http.MethodPost, "/", "", nil); rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST / = %d, want 405", rec.Code)
	}
}

func TestKeyHintShowsNoMoreThanAPrefix(t *testing.T) {
	cases := []struct{ key, hint, prefix string }{
		{"", "", ""},
		{"mb_live_7Qx2" + strings.Repeat("a", 40), "mb_live_7Qx2...", "mb_live_7Qx2"},
		{"mb_live_short", "set", ""},
		{"a-deployment-secret-chosen-by-hand", "set", ""},
	}
	for _, tc := range cases {
		c := api.New("http://127.0.0.1:4010", tc.key)
		if c.KeyHint() != tc.hint || c.KeyPrefix() != tc.prefix {
			t.Errorf("key of %d characters: hint=%q prefix=%q, want %q and %q", len(tc.key), c.KeyHint(), c.KeyPrefix(), tc.hint, tc.prefix)
		}
	}
}

func TestAgentsScanReturnsAllHosts(t *testing.T) {
	srv := newTestServer(t, api.New("http://127.0.0.1:4010", ""))

	rec := request(srv, http.MethodGet, "/api/agents?tools=lean", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/agents status=%d", rec.Code)
	}
	var resp struct {
		Data []agentStatusItem `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode agents: %v", err)
	}
	if len(resp.Data) != len(connect.Hosts) {
		t.Fatalf("expected %d hosts, got %d", len(connect.Hosts), len(resp.Data))
	}
	for _, item := range resp.Data {
		if item.Status == "error" {
			t.Fatalf("host %s returned error: %+v", item.Host, item.Steps)
		}
	}
}

// An entry that an earlier version wrote for Cursor is not the one written now: the page gets the reason with the status.
func TestAgentsScanSaysWhatWouldChange(t *testing.T) {
	srv := newTestServer(t, api.New("http://127.0.0.1:4010", ""))
	file := filepath.Join(srv.effectiveEnv().Home, ".cursor", "mcp.json")
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	entry := `{"mcpServers": {"mirabase": {"url": "http://127.0.0.1:4010/mcp/lean", "headers": {"Authorization": "Bearer ${env:MIRABASE_API_KEY}"}}}}`
	if err := os.WriteFile(file, []byte(entry), 0o600); err != nil {
		t.Fatal(err)
	}
	var resp struct {
		Data []agentStatusItem `json:"data"`
	}
	if err := json.Unmarshal(request(srv, http.MethodGet, "/api/agents", "", nil).Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	for _, item := range resp.Data {
		if item.Host != "cursor" {
			continue
		}
		if item.Status != "pending" || len(item.Steps) != 1 || item.Steps[0].Change != "names MIRABASE_AUTH in place of MIRABASE_API_KEY" || !strings.Contains(item.Steps[0].Note, "does not pass MIRABASE_API_KEY") {
			t.Fatalf("%+v", item)
		}
		return
	}
	t.Fatal("no Cursor in the list")
}

func TestRequestsFromElsewhereAreRefused(t *testing.T) {
	srv := newTestServer(t, api.New("http://127.0.0.1:4010", "mb_live_secret_token_123456"))
	header := func(name, value string) func(*http.Request) {
		return func(r *http.Request) { r.Header.Set(name, value) }
	}
	host := func(h string) func(*http.Request) { return func(r *http.Request) { r.Host = h } }
	cases := []struct {
		name, method, target string
		edit                 func(*http.Request)
		want                 int
	}{
		{"page with its own host", "GET", "/", nil, 200},
		{"page as localhost", "GET", "/", host("localhost:4011"), 200},
		{"page as IPv6 loopback", "GET", "/", host("[::1]:4011"), 200},
		{"page opened by typing the address", "GET", "/", header("Sec-Fetch-Site", "none"), 200},
		{"page with a rebound name as Host", "GET", "/", host("attacker.example:4011"), 403},
		{"page with a name that only ends in localhost", "GET", "/", host("evil-localhost:4011"), 403},
		{"page with another port", "GET", "/", host("127.0.0.1:4012"), 403},
		{"page without a port", "GET", "/", host("127.0.0.1"), 403},
		{"page with an empty Host", "GET", "/", host(""), 403},
		{"page with a LAN address as Host", "GET", "/", host("192.168.1.20:4011"), 403},
		{"page loaded from another site", "GET", "/", header("Sec-Fetch-Site", "cross-site"), 403},
		{"script loaded from another site", "GET", "/assets/app.js", header("Sec-Fetch-Site", "cross-site"), 403},
		{"script with a rebound name as Host", "GET", "/assets/app.js", host("attacker.example:4011"), 403},

		{"api with host and token", "GET", "/api/status", nil, 200},
		{"api same-origin", "GET", "/api/status", func(r *http.Request) {
			r.Header.Set("Origin", "http://"+testAddr)
			r.Header.Set("Sec-Fetch-Site", "same-origin")
		}, 200},
		{"api with a rebound name as Host", "GET", "/api/status", host("attacker.example:4011"), 403},
		{"api without the token", "GET", "/api/status", func(r *http.Request) { r.Header.Del(TokenHeader) }, 403},
		{"api with a wrong token", "GET", "/api/status", header(TokenHeader, strings.Repeat("0", 64)), 403},
		{"api with a prefix of the token", "GET", "/api/status", func(r *http.Request) { r.Header.Set(TokenHeader, r.Header.Get(TokenHeader)[:63]) }, 403},
		{"api with the token in the URL only", "GET", "/api/status?token=x", func(r *http.Request) {
			r.URL.RawQuery = "token=" + r.Header.Get(TokenHeader)
			r.Header.Del(TokenHeader)
		}, 403},
		{"api from another origin", "GET", "/api/status", header("Origin", "https://attacker.example"), 403},
		{"api from the other loopback name", "GET", "/api/status", header("Origin", "http://localhost:4011"), 403},
		{"api from a null origin", "GET", "/api/status", header("Origin", "null"), 403},
		{"api cross-site", "GET", "/api/status", header("Sec-Fetch-Site", "cross-site"), 403},
		{"api same-site", "GET", "/api/status", header("Sec-Fetch-Site", "same-site"), 403},
		{"api as a navigation", "GET", "/api/status", header("Sec-Fetch-Site", "none"), 403},
		{"proxy with a rebound name as Host", "GET", "/api/mirabase/v2/spaces", host("attacker.example:4011"), 403},
		{"proxy without the token", "GET", "/api/mirabase/v2/spaces", func(r *http.Request) { r.Header.Del(TokenHeader) }, 403},
		{"unknown api path", "GET", "/api/nope", nil, 404},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := request(srv, tc.method, tc.target, "", tc.edit)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %s)", rec.Code, tc.want, rec.Body.String())
			}
			if tc.want == 403 && strings.Contains(rec.Body.String(), srv.token) {
				t.Fatal("a refusal carries the token")
			}
			if rec.Header().Get("X-Content-Type-Options") != "nosniff" || rec.Header().Get("X-Frame-Options") != "DENY" {
				t.Fatal("the response lacks nosniff or X-Frame-Options")
			}
		})
	}
}

func TestOwnEndpointsRequireJSON(t *testing.T) {
	srv := newTestServer(t, api.New("http://127.0.0.1:4010", "mb_live_secret_token_123456"))
	for _, path := range []string{"/api/config", "/api/agents/connect"} {
		for _, ctype := range []string{"", "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"} {
			rec := request(srv, http.MethodPost, path, `{"host":"cursor","base_url":"http://127.0.0.1:4010"}`, func(r *http.Request) {
				if ctype == "" {
					r.Header.Del("Content-Type")
				} else {
					r.Header.Set("Content-Type", ctype)
				}
			})
			if rec.Code != http.StatusUnsupportedMediaType {
				t.Errorf("POST %s as %q = %d, want 415", path, ctype, rec.Code)
			}
		}
	}
	if _, err := connectFiles(srv); err != nil {
		t.Fatal(err)
	}
}

// connectFiles fails when a request that was refused still wrote an agent host's config file.
func connectFiles(srv *Server) (int, error) {
	steps, err := connect.Connect(srv.effectiveEnv(), connect.Options{Host: "cursor", APIURL: "http://127.0.0.1:4010", Tools: "lean", DryRun: true})
	if err != nil {
		return 0, err
	}
	for _, st := range steps {
		if st.Status == connect.Unchanged {
			return 0, fmt.Errorf("a refused request wrote %s", st.File)
		}
	}
	return len(steps), nil
}

func TestConfigKeepsTheKeyOnlyForTheSameEngine(t *testing.T) {
	var mu sync.Mutex
	seen := map[string]string{}
	upstream := func(name string) *httptest.Server {
		ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			seen[name] = r.Header.Get("Authorization")
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		}))
		t.Cleanup(ts.Close)
		return ts
	}
	first, other := upstream("first"), upstream("other")
	srv := newTestServer(t, api.New(first.URL, "mb_live_secret_token_123456"))
	before := srv.getClient()

	cases := []struct {
		name, body string
		want       int
		replaced   bool
	}{
		{"another engine without a key", `{"base_url":"` + other.URL + `"}`, 400, false},
		{"another engine with an empty key", `{"base_url":"` + other.URL + `","api_key":"  "}`, 400, false},
		{"a public http address", `{"base_url":"http://example.com","api_key":"mb_live_other_token_0123456789"}`, 400, false},
		{"not JSON", `{"base_url":`, 400, false},
		{"the same engine without a key", `{"base_url":"` + first.URL + `/"}`, 200, false},
		{"the same engine in capitals", `{"base_url":"` + strings.Replace(first.URL, "http://", "HTTP://", 1) + `"}`, 200, false},
		{"no engine and no key", `{}`, 200, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := request(srv, http.MethodPost, "/api/config", tc.body, nil)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %s)", rec.Code, tc.want, rec.Body.String())
			}
			if (srv.getClient() != before) != tc.replaced {
				t.Fatal("the client was replaced")
			}
			if strings.Contains(rec.Body.String(), "secret_token") {
				t.Fatal("the response carries the key")
			}
		})
	}

	// The key in use still goes to the first engine, and never reached the other one.
	if rec := request(srv, http.MethodGet, "/api/mirabase/health", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("proxy after refused config changes: %d", rec.Code)
	}
	mu.Lock()
	if seen["first"] != "Bearer mb_live_secret_token_123456" || seen["other"] != "" {
		t.Fatalf("Authorization seen: first=%q other=%q", seen["first"], seen["other"])
	}
	mu.Unlock()

	// With its own key in the same request, the other engine is accepted and gets that key only.
	rec := request(srv, http.MethodPost, "/api/config", `{"base_url":"`+other.URL+`","api_key":"mb_live_other_token_0123456789"}`, nil)
	if rec.Code != http.StatusOK || srv.getClient() == before {
		t.Fatalf("config with a key: status=%d", rec.Code)
	}
	request(srv, http.MethodGet, "/api/mirabase/health", "", nil)
	mu.Lock()
	defer mu.Unlock()
	if seen["other"] != "Bearer mb_live_other_token_0123456789" {
		t.Fatalf("the other engine saw %q", seen["other"])
	}
}

func TestProxyForwardsAuthAndBlocksNonV2Paths(t *testing.T) {
	var mu sync.Mutex
	var paths []string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		paths = append(paths, r.Method+" "+r.URL.RequestURI())
		mu.Unlock()
		if r.Header.Get("Authorization") != "Bearer mb_live_test_123" {
			http.Error(w, "missing auth", http.StatusUnauthorized)
			return
		}
		if r.Header.Get(TokenHeader) != "" || r.Header.Get("Cookie") != "" {
			http.Error(w, "dashboard headers were forwarded", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("ETag", `"ver_1"`)
		w.Header().Set("Set-Cookie", "a=b")
		if r.URL.Path == "/v2/missing" {
			w.WriteHeader(http.StatusNotFound)
		}
		_, _ = w.Write([]byte(`{"ok":true,"path":"` + r.URL.Path + `","if_match":` + jsonString(r.Header.Get("If-Match")) + `,"if_none_match":` + jsonString(r.Header.Get("If-None-Match")) + `}`))
	}))
	defer upstream.Close()
	srv := newTestServer(t, api.New(upstream.URL, "mb_live_test_123"))

	// A /v2/ path is forwarded with the key; the ETag comes back and other response headers do not.
	rec := request(srv, http.MethodGet, "/api/mirabase/v2/queue", "", func(r *http.Request) { r.Header.Set("Cookie", "x=y") })
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"/v2/queue"`) {
		t.Fatalf("proxy /v2/queue failed: status=%d body=%s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("ETag") != `"ver_1"` || rec.Header().Get("Set-Cookie") != "" {
		t.Fatalf("response headers: ETag=%q Set-Cookie=%q", rec.Header().Get("ETag"), rec.Header().Get("Set-Cookie"))
	}

	// The conditions of a file write reach the engine, with the query unchanged.
	rec = request(srv, http.MethodPut, "/api/mirabase/v2/spaces/default/files?path=%2Fnotes%2Fa%20b.md", "text", func(r *http.Request) {
		r.Header.Set("Content-Type", "text/markdown")
		r.Header.Set("If-Match", `"ver_1"`)
	})
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"if_match":"\"ver_1\""`) {
		t.Fatalf("If-Match was not forwarded: %d %s", rec.Code, rec.Body.String())
	}
	rec = request(srv, http.MethodPut, "/api/mirabase/v2/spaces/default/files?path=%2Fnew.md", "text", func(r *http.Request) {
		r.Header.Set("If-None-Match", "*")
	})
	if !strings.Contains(rec.Body.String(), `"if_none_match":"*"`) {
		t.Fatalf("If-None-Match was not forwarded: %s", rec.Body.String())
	}

	// The engine's status is the response's status.
	if rec = request(srv, http.MethodGet, "/api/mirabase/v2/missing", "", nil); rec.Code != http.StatusNotFound {
		t.Fatalf("upstream 404 came back as %d", rec.Code)
	}

	mu.Lock()
	forwarded := len(paths)
	if got := paths[1]; got != "PUT /v2/spaces/default/files?path=%2Fnotes%2Fa%20b.md" {
		t.Fatalf("the engine saw %q", got)
	}
	mu.Unlock()

	// Everything outside /health and /v2/ is refused, and so is every way of leaving /v2/ again.
	refused := []struct {
		target string
		want   int
	}{
		{"/api/mirabase/etc/passwd", 403},
		{"/api/mirabase/metrics", 403},
		{"/api/mirabase/v1/entries", 403},
		{"/api/mirabase/v2", 403},
		{"/api/mirabase/mcp", 403},
		{"/api/mirabase/.well-known/oauth-authorization-server", 403},
		{"/api/mirabase/healthz", 403},
		{"/api/mirabase/health/x", 403},
		{"/api/mirabase/v2/../metrics", 400},
		{"/api/mirabase/v2/../../etc/passwd", 400},
		{"/api/mirabase/v2/spaces/..", 400},
		{"/api/mirabase/v2/./queue", 400},
		{"/api/mirabase/v2//queue", 400},
		{"/api/mirabase/v2/%2e%2e/metrics", 400},
		{"/api/mirabase/v2/%2E%2E%2Fmetrics", 400},
		{"/api/mirabase/v2/spaces%2f..%2f..%2fmetrics", 400},
		{"/api/mirabase/v2/spaces%5c..%5cmetrics", 400},
		{"/api/mirabase/v2/%252e%252e/metrics", 400},
		{"/api/mirabase/v2/spaces/a%00b", 400},
		{"/api/mirabase//v2/queue", 400},
	}
	for _, tc := range refused {
		rec := request(srv, http.MethodGet, tc.target, "", nil)
		if rec.Code != tc.want {
			t.Errorf("GET %s = %d, want %d", tc.target, rec.Code, tc.want)
		}
	}
	if rec := request(srv, "TRACE", "/api/mirabase/v2/queue", "", nil); rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("TRACE = %d, want 405", rec.Code)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(paths) != forwarded {
		t.Fatalf("a refused request reached the engine: %v", paths[forwarded:])
	}
}

// The parts of a large upload go to the engine's local object store through the proxy (the console's page may connect
// to this server only): PUT to /local-objects/p/<token> is forwarded with its body and type and the part's ETag comes
// back; any other method, kind of signed URL, deeper path or query is refused before it reaches the engine.
func TestProxyForwardsLocalUploadParts(t *testing.T) {
	var mu sync.Mutex
	var seen []string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		seen = append(seen, r.Method+" "+r.URL.RequestURI()+" "+r.Header.Get("Content-Type")+" "+string(body))
		mu.Unlock()
		w.Header().Set("ETag", `"part-etag"`)
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()
	srv := newTestServer(t, api.New(upstream.URL, "mb_live_test_123"))

	rec := request(srv, http.MethodPut, "/api/mirabase/local-objects/p/eyJrIjoicCJ9.c2ln", "", func(r *http.Request) {
		r.Body = io.NopCloser(strings.NewReader("part-bytes"))
		r.ContentLength = int64(len("part-bytes"))
		r.Header.Set("Content-Type", "application/pdf")
	})
	if rec.Code != http.StatusOK || rec.Header().Get("ETag") != `"part-etag"` {
		t.Fatalf("part PUT: status=%d etag=%q body=%s", rec.Code, rec.Header().Get("ETag"), rec.Body.String())
	}
	refused := []struct{ method, target string }{
		{http.MethodGet, "/api/mirabase/local-objects/p/eyJrIjoicCJ9.c2ln"},
		{http.MethodPost, "/api/mirabase/local-objects/p/eyJrIjoicCJ9.c2ln"},
		{http.MethodPut, "/api/mirabase/local-objects/u/eyJrIjoidSJ9.c2ln"},
		{http.MethodGet, "/api/mirabase/local-objects/d/eyJrIjoiZCJ9.c2ln"},
		{http.MethodPut, "/api/mirabase/local-objects/p/"},
		{http.MethodPut, "/api/mirabase/local-objects/p/a/b"},
		{http.MethodPut, "/api/mirabase/local-objects/p/token?x=1"},
	}
	for _, tc := range refused {
		if rec := request(srv, tc.method, tc.target, "", nil); rec.Code != http.StatusForbidden && rec.Code != http.StatusBadRequest {
			t.Errorf("%s %s = %d, want a refusal", tc.method, tc.target, rec.Code)
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if len(seen) != 1 || seen[0] != "PUT /local-objects/p/eyJrIjoicCJ9.c2ln application/pdf part-bytes" {
		t.Fatalf("the engine saw %q", seen)
	}
}

func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func TestProxyWithoutAKey(t *testing.T) {
	srv := newTestServer(t, api.New("http://127.0.0.1:4010", ""))
	if rec := request(srv, http.MethodGet, "/api/mirabase/v2/spaces", "", nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("proxy without a key = %d, want 401", rec.Code)
	}
}

func TestProxyNeverReturnsARenderableType(t *testing.T) {
	const payload = `<html><script>fetch('/api/status')</script></html>`
	var contentType string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if contentType != "" {
			w.Header().Set("Content-Type", contentType)
		} else {
			w.Header()["Content-Type"] = nil
		}
		_, _ = w.Write([]byte(payload))
	}))
	defer upstream.Close()
	srv := newTestServer(t, api.New(upstream.URL, "mb_live_test_123"))

	cases := []struct{ upstream, want, original string }{
		{"text/html", "text/plain; charset=utf-8", "text/html"},
		{"text/html; charset=UTF-8", "text/plain; charset=utf-8", "text/html"},
		{"TEXT/HTML", "text/plain; charset=utf-8", "text/html"},
		{"application/xhtml+xml", "text/plain; charset=utf-8", "application/xhtml+xml"},
		{"image/svg+xml", "text/plain; charset=utf-8", "image/svg+xml"},
		{"application/xml", "text/plain; charset=utf-8", "application/xml"},
		{"text/xml; charset=gbk", "text/plain; charset=gbk", "text/xml"},
		{"text/markdown; charset=utf-8", "text/plain; charset=utf-8", "text/markdown"},
		{"text/javascript", "text/plain; charset=utf-8", "text/javascript"},
		{"text/plain; charset=\"x y\"", "text/plain; charset=utf-8", "text/plain"},
		{"application/json", "application/json; charset=utf-8", "application/json"},
		{"application/problem+json", "application/json; charset=utf-8", "application/problem+json"},
		{"text/event-stream", "text/event-stream", "text/event-stream"},
		{"application/pdf", "application/octet-stream", "application/pdf"},
		{"image/png", "application/octet-stream", "image/png"},
		{"multipart/x-mixed-replace; boundary=x", "application/octet-stream", "multipart/x-mixed-replace"},
		{"not a type", "application/octet-stream", ""},
		{"", "application/octet-stream", ""},
	}
	for _, tc := range cases {
		contentType = tc.upstream
		rec := request(srv, http.MethodGet, "/api/mirabase/v2/spaces/default/files?path=%2Fclip.html", "", nil)
		if rec.Code != http.StatusOK || rec.Body.String() != payload {
			t.Fatalf("%q: status=%d body=%q", tc.upstream, rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("Content-Type"); got != tc.want {
			t.Errorf("%q came back as %q, want %q", tc.upstream, got, tc.want)
		}
		if got := rec.Header().Get(UpstreamTypeHeader); got != tc.original {
			t.Errorf("%q: %s = %q, want %q", tc.upstream, UpstreamTypeHeader, got, tc.original)
		}
		if rec.Header().Get("Content-Security-Policy") != "default-src 'none'; sandbox" || rec.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("%q: CSP=%q nosniff=%q", tc.upstream, rec.Header().Get("Content-Security-Policy"), rec.Header().Get("X-Content-Type-Options"))
		}
	}
}

// fakeEngine answers the three calls of key issuance and records them.
type fakeEngine struct {
	mu       sync.Mutex
	calls    []string
	bodies   map[string]map[string]any
	keyBody  string
	keyCode  int
	failPath string
}

func (f *fakeEngine) serve(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	call := r.Method + " " + r.URL.EscapedPath()
	f.calls = append(f.calls, call)
	var body map[string]any
	_ = json.NewDecoder(r.Body).Decode(&body)
	if f.bodies == nil {
		f.bodies = map[string]map[string]any{}
	}
	f.bodies[call] = body
	w.Header().Set("Content-Type", "application/json")
	if r.Header.Get("Authorization") != "Bearer mb_live_root_token_0123456789" {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":{"code":"unauthorized","message":"bad key"}}`))
		return
	}
	if f.failPath != "" && strings.HasPrefix(call, f.failPath) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"error":{"code":"forbidden","message":"not the Space owner"}}`))
		return
	}
	switch {
	case call == "POST /v2/principals":
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"id":"prn_1","kind":"agent"}`))
	case strings.HasPrefix(call, "PUT /v2/spaces/col_") && strings.HasSuffix(call, "/members/prn_1"):
		_, _ = w.Write([]byte(`{"principal_id":"prn_1","role":"editor","write_mode":"direct"}`))
	case call == "POST /v2/api-keys":
		w.WriteHeader(f.keyCode)
		_, _ = w.Write([]byte(f.keyBody))
	case strings.HasPrefix(call, "DELETE /v2/api-keys/"):
		_, _ = w.Write([]byte(`{"id":"key_1","revoked_at":"2026-12-09T00:00:00Z"}`))
	case strings.HasPrefix(call, "DELETE /v2/spaces/col_") && strings.HasSuffix(call, "/members/prn_1"):
		w.WriteHeader(http.StatusNoContent)
	default:
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"error":{"code":"not_found","message":"no such route"}}`))
	}
}

func issueThroughDashboard(t *testing.T, f *fakeEngine, body string) (int, map[string]any) {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(upstream.Close)
	srv := newTestServer(t, api.New(upstream.URL, "mb_live_root_token_0123456789"))
	rec := request(srv, http.MethodPost, "/api/agents/connect", body, nil)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestKeyIssuanceOrderAndFields(t *testing.T) {
	f := &fakeEngine{keyCode: 201, keyBody: `{"id":"key_1","prefix":"mb_live_agentkey","token":"mb_live_agentkey_secret_01"}`}
	code, out := issueThroughDashboard(t, f, `{"host":"cursor","role":"editor","space_id":"col_1","key_name":"cursor on laptop"}`)
	if code != http.StatusOK || out["issue_err"] != "" {
		t.Fatalf("status=%d out=%v", code, out)
	}
	want := []string{"POST /v2/principals", "PUT /v2/spaces/col_1/members/prn_1", "POST /v2/api-keys"}
	if strings.Join(f.calls, ", ") != strings.Join(want, ", ") {
		t.Fatalf("calls = %v, want %v", f.calls, want)
	}
	issued, _ := out["issued_key"].(map[string]any)
	if issued["token"] != "mb_live_agentkey_secret_01" || issued["key_id"] != "key_1" || issued["agent_id"] != "prn_1" {
		t.Fatalf("issued_key = %v", issued)
	}
	// Field names of the developer API: schema/developer/identity.tsp and spaces.tsp.
	checks := map[string]string{
		"POST /v2/principals":                `{"grant_capabilities":["knowledge:read","knowledge:write","memory:candidate"],"kind":"agent"}`,
		"PUT /v2/spaces/col_1/members/prn_1": `{"role":"editor","write_mode":"direct"}`,
		"POST /v2/api-keys":                  `{"actor_id":"prn_1","allowed_space_ids":["col_1"],"grant_capabilities":["knowledge:read","knowledge:write","memory:candidate"],"name":"cursor on laptop"}`,
	}
	for call, wantBody := range checks {
		got, _ := json.Marshal(f.bodies[call])
		if string(got) != wantBody {
			t.Errorf("%s body = %s, want %s", call, got, wantBody)
		}
	}
}

func TestKeyIssuanceRevokesAKeyItCannotHandOver(t *testing.T) {
	// The last step fails after the key exists: the response carries its id and no token.
	f := &fakeEngine{keyCode: 201, keyBody: `{"id":"key_1","prefix":"mb_live_agentkey"}`}
	code, out := issueThroughDashboard(t, f, `{"host":"cursor","role":"viewer","space_id":"col_1"}`)
	if code != http.StatusOK || out["issued_key"] != nil {
		t.Fatalf("status=%d out=%v", code, out)
	}
	want := []string{
		"POST /v2/principals", "PUT /v2/spaces/col_1/members/prn_1", "POST /v2/api-keys",
		"DELETE /v2/api-keys/key_1", "DELETE /v2/spaces/col_1/members/prn_1",
	}
	if strings.Join(f.calls, ", ") != strings.Join(want, ", ") {
		t.Fatalf("calls = %v, want %v", f.calls, want)
	}
	msg, _ := out["issue_err"].(string)
	if !strings.Contains(msg, "Key key_1 was revoked") || !strings.Contains(msg, "prn_1") {
		t.Fatalf("issue_err = %q", msg)
	}
}

func TestKeyIssuanceStopsBeforeTheKeyWhenAnEarlierStepFails(t *testing.T) {
	// Membership refused: no key is ever created.
	f := &fakeEngine{keyCode: 201, keyBody: `{"id":"key_1","token":"t"}`, failPath: "PUT /v2/spaces/"}
	_, out := issueThroughDashboard(t, f, `{"host":"cursor","role":"editor_confirm","space_id":"col_1"}`)
	if strings.Join(f.calls, ", ") != "POST /v2/principals, PUT /v2/spaces/col_1/members/prn_1" {
		t.Fatalf("calls = %v", f.calls)
	}
	if msg, _ := out["issue_err"].(string); !strings.Contains(msg, "403 forbidden: not the Space owner") {
		t.Fatalf("issue_err = %q", msg)
	}

	// Key refused: the membership made for it is removed again.
	f = &fakeEngine{keyCode: 409, keyBody: `{"error":{"code":"tenant_limit_reached","message":"too many keys"}}`}
	_, out = issueThroughDashboard(t, f, `{"host":"cursor","role":"editor","space_id":"col_1"}`)
	want := "POST /v2/principals, PUT /v2/spaces/col_1/members/prn_1, POST /v2/api-keys, DELETE /v2/spaces/col_1/members/prn_1"
	if strings.Join(f.calls, ", ") != want {
		t.Fatalf("calls = %v", f.calls)
	}
	if msg, _ := out["issue_err"].(string); !strings.Contains(msg, "409 tenant_limit_reached") || out["issued_key"] != nil {
		t.Fatalf("out = %v", out)
	}
}

func TestReviewRoleWritesAProposalMembership(t *testing.T) {
	f := &fakeEngine{keyCode: 201, keyBody: `{"id":"key_1","prefix":"mb_live_agentkey","token":"mb_live_agentkey_secret_01"}`}
	code, out := issueThroughDashboard(t, f, `{"host":"cursor","role":"editor_review","space_id":"col_1"}`)
	if code != http.StatusOK || out["issue_err"] != "" {
		t.Fatalf("status=%d out=%v", code, out)
	}
	checks := map[string]string{
		"POST /v2/principals":                `{"grant_capabilities":["knowledge:read","knowledge:write","memory:candidate"],"kind":"agent"}`,
		"PUT /v2/spaces/col_1/members/prn_1": `{"role":"editor","write_mode":"proposal"}`,
	}
	for call, wantBody := range checks {
		got, _ := json.Marshal(f.bodies[call])
		if string(got) != wantBody {
			t.Errorf("%s body = %s, want %s", call, got, wantBody)
		}
	}
}

func TestKeyIssuanceForSeveralSpaces(t *testing.T) {
	// One membership per Space, and a key limited to exactly those Spaces. `space_id` and a repeat are merged in.
	f := &fakeEngine{keyCode: 201, keyBody: `{"id":"key_1","prefix":"mb_live_agentkey","token":"mb_live_agentkey_secret_01"}`}
	code, out := issueThroughDashboard(t, f, `{"host":"cursor","role":"editor_review","space_ids":["col_a","col_b","col_a"]}`)
	if code != http.StatusOK || out["issue_err"] != "" {
		t.Fatalf("status=%d out=%v", code, out)
	}
	want := "POST /v2/principals, PUT /v2/spaces/col_a/members/prn_1, PUT /v2/spaces/col_b/members/prn_1, POST /v2/api-keys"
	if strings.Join(f.calls, ", ") != want {
		t.Fatalf("calls = %v", f.calls)
	}
	got, _ := json.Marshal(f.bodies["POST /v2/api-keys"])
	if string(got) != `{"actor_id":"prn_1","allowed_space_ids":["col_a","col_b"],"grant_capabilities":["knowledge:read","knowledge:write","memory:candidate"],"name":"cursor-agent"}` {
		t.Fatalf("key body = %s", got)
	}
	issued, _ := out["issued_key"].(map[string]any)
	ids, _ := json.Marshal(issued["space_ids"])
	if string(ids) != `["col_a","col_b"]` || issued["space_id"] != "col_a" {
		t.Fatalf("issued_key = %v", issued)
	}

	// The second membership is refused: the first is removed again and no key is issued.
	f = &fakeEngine{keyCode: 201, keyBody: `{"id":"key_1","token":"t"}`, failPath: "PUT /v2/spaces/col_b/"}
	_, out = issueThroughDashboard(t, f, `{"host":"cursor","role":"editor","space_ids":["col_a","col_b"]}`)
	want = "POST /v2/principals, PUT /v2/spaces/col_a/members/prn_1, PUT /v2/spaces/col_b/members/prn_1, DELETE /v2/spaces/col_a/members/prn_1"
	if strings.Join(f.calls, ", ") != want {
		t.Fatalf("calls = %v", f.calls)
	}
	msg, _ := out["issue_err"].(string)
	if out["issued_key"] != nil || !strings.Contains(msg, "col_b") || !strings.Contains(msg, "Its Space membership was removed") {
		t.Fatalf("out = %v", out)
	}

	// The key is refused after two memberships: both are removed, newest first.
	f = &fakeEngine{keyCode: 409, keyBody: `{"error":{"code":"tenant_limit_reached","message":"too many keys"}}`}
	_, out = issueThroughDashboard(t, f, `{"host":"cursor","role":"editor","space_ids":["col_a","col_b"]}`)
	want = "POST /v2/principals, PUT /v2/spaces/col_a/members/prn_1, PUT /v2/spaces/col_b/members/prn_1, POST /v2/api-keys, " +
		"DELETE /v2/spaces/col_b/members/prn_1, DELETE /v2/spaces/col_a/members/prn_1"
	if strings.Join(f.calls, ", ") != want {
		t.Fatalf("calls = %v", f.calls)
	}
	if msg, _ := out["issue_err"].(string); !strings.Contains(msg, "Its Space memberships were removed") {
		t.Fatalf("issue_err = %q", msg)
	}
}

func TestConnectRefusesWhatItDoesNotKnow(t *testing.T) {
	cases := []struct{ name, body string }{
		{"an unknown host", `{"host":"../../etc"}`},
		{"no host", `{}`},
		{"an unknown role", `{"host":"cursor","role":"owner","space_id":"col_1"}`},
		{"a role in capitals", `{"host":"cursor","role":"Editor","space_id":"col_1"}`},
		{"issue_key without a role", `{"host":"cursor","issue_key":true,"space_id":"col_1"}`},
		{"a Space id with a slash", `{"host":"cursor","role":"viewer","space_id":"col_1/../../api-keys"}`},
		{"a Space id of dots", `{"host":"cursor","role":"viewer","space_id":".."}`},
		{"a Space id with a query", `{"host":"cursor","role":"viewer","space_id":"col_1?x=1"}`},
		{"a Space id with a space", `{"host":"cursor","role":"viewer","space_id":"col 1"}`},
		{"a Space list with a path", `{"host":"cursor","role":"viewer","space_ids":["col_1","../api-keys"]}`},
		{"a review role in capitals", `{"host":"cursor","role":"Editor_Review","space_id":"col_1"}`},
		{"a key name that is too long", `{"host":"cursor","role":"viewer","space_id":"col_1","key_name":"` + strings.Repeat("n", 257) + `"}`},
		{"unknown tools", `{"host":"cursor","tools":"everything"}`},
		{"a key variable that is not a name", `{"host":"cursor","key_env":"A B"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := &fakeEngine{keyCode: 201, keyBody: `{"id":"key_1","token":"t"}`}
			code, _ := issueThroughDashboard(t, f, tc.body)
			if code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400", code)
			}
			if len(f.calls) != 0 {
				t.Fatalf("the engine was called: %v", f.calls)
			}
		})
	}

	// No role: the host is connected and no key is issued.
	f := &fakeEngine{keyCode: 201, keyBody: `{"id":"key_1","token":"t"}`}
	code, out := issueThroughDashboard(t, f, `{"host":"cursor"}`)
	if code != http.StatusOK || len(f.calls) != 0 || out["issued_key"] != nil || out["status"] != "connected" {
		t.Fatalf("status=%d calls=%v out=%v", code, f.calls, out)
	}
}

func TestValidateListenAddr(t *testing.T) {
	for _, addr := range []string{"127.0.0.1:4011", "127.0.0.1:0", "127.8.9.10:80", "localhost:4011", "LOCALHOST:4011", "[::1]:4011"} {
		if err := ValidateListenAddr(addr); err != nil {
			t.Errorf("%s refused: %v", addr, err)
		}
	}
	for _, addr := range []string{
		"", ":4011", "0.0.0.0:4011", "[::]:4011", "192.168.1.20:4011", "10.0.0.5:4011", "169.254.1.1:4011", "203.0.113.9:4011",
		"example.com:4011", "localhost.example.com:4011", "my-localhost:4011", "127.0.0.1", "127.0.0.1:", "127.0.0.1:http",
		"127.0.0.1:70000", "::1:4011", "[fe80::1%lo0]:4011", "http://127.0.0.1:4011",
	} {
		if err := ValidateListenAddr(addr); err == nil {
			t.Errorf("%q accepted", addr)
		}
	}
	if _, err := NewServer(Options{Client: api.New("http://127.0.0.1:4010", ""), Env: testEnv(t), ListenAddr: "0.0.0.0:4011"}); err == nil {
		t.Error("NewServer accepted a server that listens on every interface")
	}
	if _, err := NewServer(Options{Client: api.New("http://127.0.0.1:4010", ""), Env: testEnv(t)}); err == nil {
		t.Error("NewServer accepted a server without a listening address")
	}
}

func TestTokensDifferBetweenServers(t *testing.T) {
	a := newTestServer(t, api.New("http://127.0.0.1:4010", ""))
	b := newTestServer(t, api.New("http://127.0.0.1:4010", ""))
	if a.token == b.token {
		t.Fatal("two servers share a token")
	}
	if rec := request(a, http.MethodGet, "/api/status", "", func(r *http.Request) { r.Header.Set(TokenHeader, b.token) }); rec.Code != http.StatusForbidden {
		t.Fatalf("another server's token was accepted: %d", rec.Code)
	}
}
