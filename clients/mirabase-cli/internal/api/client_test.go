package api

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A write whose connection cannot be opened is tried again: nothing was sent.
func TestWriteRetriedWhenConnectionRefused(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	ln.Close() // nothing listens: every dial is refused
	c := New("http://"+addr, "k")
	err = c.json(context.Background(), http.MethodPost, "/v2/x", nil, "idem", map[string]any{}, nil)
	if !notSent(err) {
		t.Fatalf("err = %v, want a dial error", err)
	}
}

func TestNotSent(t *testing.T) {
	if notSent(&Error{Status: 500}) {
		t.Fatal("an API error was sent")
	}
	if !notSent(&net.OpError{Op: "dial", Err: net.ErrClosed}) {
		t.Fatal("a dial error was not recognised")
	}
}

// The key is sent only where it cannot be read on the way: https, or plain http on a host that stays private.
func TestBaseURLRefusesPlainHTTPToAPublicHost(t *testing.T) {
	for _, ok := range []string{
		"https://api.mirabase.io", "https://kb.example.com/prefix", "https://kb.example.com/a%23b",
		"http://127.0.0.1:4010", "http://127.1:4010", "http://0177.1", "http://0x7f.1",
		"http://localhost:4379", "http://[::1]:4010", "http://192.168.1.20:4010", "http://10.0.0.5",
		"http://mirabase:4010", "http://kb.internal",
	} {
		if err := checkBaseURL(ok); err != nil {
			t.Errorf("%s refused: %v", ok, err)
		}
	}
	for _, tc := range []struct {
		raw  string
		want string
	}{
		{"http://kb.example.com", "plain http on a public host"},
		{"http://8.8.8.8:4010", "plain http on a public host"},
		{"http://134744072", "plain http on a public host"},
		{"http://256.1.1.1", "plain http on a public host"},
		{"http://266.0.0.1", "plain http on a public host"},
		{"http://1.16777216", "plain http on a public host"},
		{"http://10.16777216", "plain http on a public host"},
		{"http://127.0.0.1.0", "plain http on a public host"},
		{"ftp://127.0.0.1", "must start with https:// or http://"},
		{"https://user:secret@kb.example.com", "must not contain a user name or password"},
		{"kb.example.com", "is not an address"},
		{"", "is not an address"},
		{"https://api.mirabase.io?foo=bar", "query or fragment"},
		{"https://api.mirabase.io?", "query or fragment"},
		{"https://api.mirabase.io#frag", "query or fragment"},
		{"https://api.mirabase.io#", "query or fragment"},
		{"https://api.mirabase.io/#", "query or fragment"},
		{"https://169.254.169.254", "link-local or unspecified"},
		{"https://169.254.169.254.", "link-local or unspecified"},
		{"https://0251.0376.0251.0376", "link-local or unspecified"},
		{"http://169.254.169.254", "link-local or unspecified"},
		{"https://[fe80::1]", "link-local or unspecified"},
		{"https://[fe80::1%25eth0]", "link-local or unspecified"},
		{"http://[fe80::1%25eth0]", "link-local or unspecified"},
		{"https://[ff02::1]", "link-local or unspecified"},
		{"https://[::ffff:169.254.169.254]", "link-local or unspecified"},
		{"https://0.0.0.0", "link-local or unspecified"},
		{"https://[::]", "link-local or unspecified"},
		{"https://[::ffff:0.0.0.0]", "link-local or unspecified"},
		{"https://2852039166", "link-local or unspecified"},
		{"http://2852039166", "link-local or unspecified"},
		{"https://0xa9.0xfe.0xa9.0xfe", "link-local or unspecified"},
		{"http://0", "link-local or unspecified"},
	} {
		err := checkBaseURL(tc.raw)
		if err == nil {
			t.Errorf("%q accepted", tc.raw)
			continue
		}
		if !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%q error = %q, want substring %q", tc.raw, err.Error(), tc.want)
		}
		if tc.raw != "" && strings.Contains(err.Error(), "secret") {
			t.Errorf("the message repeats the URL: %v", err)
		}
	}
	for _, host := range []string{"bad:host", "bad%zone", "256.1.1.1", "266.0.0.1", "1.16777216", "10.16777216"} {
		if ip := literalIP(host); ip != nil {
			t.Errorf("literalIP(%q) = %v, want nil", host, ip)
		}
		if privateHost(host) {
			t.Errorf("privateHost(%q) = true, want false", host)
		}
	}
	if ip := literalIP("127.1"); ip == nil || !ip.IsLoopback() {
		t.Errorf("literalIP(127.1) = %v, want loopback", ip)
	}
	t.Setenv("MIRABASE_API_KEY", "k")
	t.Setenv("MIRABASE_API_URL", "http://kb.example.com")
	if _, err := FromEnv(); err == nil || !strings.Contains(err.Error(), "plain http on a public host") {
		t.Fatalf("FromEnv = %v, want a refusal", err)
	}
	t.Setenv("MIRABASE_API_URL", "http://127.0.0.1:4010")
	if _, err := FromEnv(); err != nil {
		t.Fatalf("FromEnv refused a loopback address: %v", err)
	}
}

// Every request goes through one transport that keeps connections open and takes the proxy from the environment
// (HTTPS_PROXY, NO_PROXY): a download of many files must not pay a TLS handshake per file.
func TestClientReusesConnectionsAndHonoursProxyEnv(t *testing.T) {
	c := New("https://kb.example.com", "k")
	tr, ok := c.http.Transport.(*http.Transport)
	if !ok {
		t.Fatalf("transport is %T", c.http.Transport)
	}
	if tr.DisableKeepAlives || tr.MaxIdleConnsPerHost < 16 {
		t.Fatalf("keep-alives off or too few idle connections: %v %d", tr.DisableKeepAlives, tr.MaxIdleConnsPerHost)
	}
	// http.DefaultTransport's Proxy is http.ProxyFromEnvironment; a transport built from scratch would have none.
	if tr.Proxy == nil {
		t.Fatal("the transport ignores the proxy settings of the environment")
	}
}

// Paths go into the query string encoded: Chinese names, spaces and characters that mean something in a URL.
func TestQueryEncodesPaths(t *testing.T) {
	var got string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.URL.RawQuery + "|" + r.URL.Query().Get("path")
		w.Write([]byte(`{"data":[],"changes_cursor":"c"}`))
	}))
	defer srv.Close()
	c := New(srv.URL, "k")
	const p = "/笔记/会议 纪要 a&b=c#1+2.md"
	if _, err := c.ListDir(context.Background(), "s", p, false); err != nil {
		t.Fatal(err)
	}
	raw, decoded, _ := strings.Cut(got, "|")
	if decoded != p {
		t.Fatalf("the server read %q, want %q", decoded, p)
	}
	if strings.ContainsAny(raw, " #笔") || !strings.Contains(raw, "limit=100") {
		t.Fatalf("raw query %q", raw)
	}
}

// sync and mount list the tree with the largest page the server gives: 100 nodes a request, not the default 20.
func TestListTreeAsksForTheLargestPage(t *testing.T) {
	var queries []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		queries = append(queries, r.URL.RawQuery)
		if r.URL.Query().Get("cursor") == "" {
			w.Write([]byte(`{"data":[{"path":"/a","name":"a","kind":"file","updated_at":"t"}],"next_cursor":"n1","changes_cursor":"c"}`))
			return
		}
		w.Write([]byte(`{"data":[{"path":"/b","name":"b","kind":"file","updated_at":"t"}],"changes_cursor":"c2"}`))
	}))
	defer srv.Close()
	nodes, cursor, err := New(srv.URL, "k").ListTree(context.Background(), "s", "br_1")
	if err != nil || len(nodes) != 2 || cursor != "c" {
		t.Fatalf("%v %q %v", nodes, cursor, err)
	}
	for _, q := range queries {
		if !strings.Contains(q, "limit=100") || !strings.Contains(q, "recursive=true") || !strings.Contains(q, "branch=br_1") {
			t.Fatalf("query %q", q)
		}
	}
	if len(queries) != 2 || !strings.Contains(queries[1], "cursor=n1") {
		t.Fatalf("queries %v", queries)
	}
}
